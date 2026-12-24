/**
 * `billing` — orders, payments and receipts (S4.2, spec monetization §2).
 *
 * A purchase is one `orders` row with `order_items` lines, each pinned to the `catalog_prices` version `quote()`
 * (`catalog.ts`) priced it at, so a later price change never rewrites a past order (spec §1). Only `manual_bank` ships
 * (decision D6, `providers/manual-bank.ts`): the buyer uploads a bank-transfer receipt, Finance confirms or rejects it
 * by hand, and `fulfilOrder` is the one function that moves an order to `confirmed` — provider-agnostic, so a future
 * webhook calls exactly what the Finance "Confirm" button calls today.
 *
 * **S4.2 does not create `entitlements` or `invoices`** (S4.3, S4.7 — neither table exists yet). `fulfilOrder` only
 * moves the order and stamps `confirmed_at` / `confirmed_by`; the SQL door (`_move_order`, in the migration) marks
 * exactly where S4.3 adds the entitlement inserts, in the same transaction, with no other change to this file's shape.
 *
 * Every status move after the order is created goes through `_move_order` (buyer: `payment_submitted`, `cancelled`;
 * finance/admin: `confirmed`, `rejected`, `refunded`) or the `order-expiry` cron's `_expire_orders()`. Finance cannot
 * act on their own order: `_move_order` raises `forbidden` for it (the SQL wall) and `ck_orders_confirmer_not_self`
 * raises the same failure a second, independent way if the first is ever bypassed; `assertCan`'s separation-of-duties
 * rule is the TypeScript wall before either SQL check runs.
 *
 * Refusals: `empty_quote` / `too_many_items` / `invalid_quantity` / `product_not_found` / `product_not_available` /
 * `price_not_set` (from `quote()`), `order_not_found`, `invalid_status`, `receipt_key_mismatch`, `receipt_not_uploaded`, `file_too_large`,
 * `invalid_sha256`, `invalid_payer_name`, `invalid_paid_at`, `reason_required`, `forbidden`, `account_suspended`.
 */

import { DomainError } from '../../core/errors';
import { assertCan, assertCouldAct, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { extractPgMessage } from '../../rpc-error';
import { deleteStorageObjects, storageObjectSize } from '../../storage';
import { checkUploadedObjects } from '../../storage/upload-size';
import { quote, type CatalogKind, type QuoteItemInput } from './catalog';
import { assertBillingOpen } from './flag-gate';
import { fromMinor, toMinor } from './money';
import { generateOrderReference, isUniqueViolation, REFERENCE_PATTERN } from './reference';
import { slaState, type SlaState } from './rules';

// ---------------------------------------------------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------------------------------------------------

export type OrderStatusValue = 'awaiting_payment' | 'payment_submitted' | 'confirmed' | 'rejected' | 'expired' | 'cancelled' | 'refunded';
export type PaymentStatusValue = 'pending' | 'succeeded' | 'failed' | 'refunded';

export interface OrderItemView {
  id: string;
  price_id: string;
  product_kind: CatalogKind;
  quantity: number;
  unit_amount: string;
  target_listing_id: string | null;
  target_plan_id: string | null;
  meta: Record<string, unknown>;
}

export interface OrderView {
  id: string;
  reference: string;
  status: OrderStatusValue;
  subtotal: string;
  vat_amount: string;
  total: string;
  currency: string;
  provider: string;
  expires_at: string;
  confirmed_at: string | null;
  rejected_at: string | null;
  rejection_reason: string | null;
  cancelled_at: string | null;
  refunded_at: string | null;
  created_at: string;
  items: OrderItemView[];
}

export interface CheckoutLineInput {
  product_id: string;
  quantity?: number;
  target_listing_id?: string | null;
  target_plan_id?: string | null;
  /**
   * What the line is for, written by server code only (the REST contract has no such field): S4.4 puts `{ trigger: 'submit' |
   * 'resubmit' | 'renew' }` on a posting fee, which `_attach_order_listings` reads when the payment is confirmed.
   */
  meta?: Record<string, unknown>;
}

/** How long an `awaiting_payment` order waits for a receipt before the cron expires it (spec §2 default). */
export const ORDER_PAYMENT_WINDOW_HOURS = 72;
const MAX_CHECKOUT_RETRIES = 5;

interface OrderRow {
  id: string;
  reference: string;
  status: OrderStatusValue;
  subtotal: string;
  vat_amount: string;
  total: string;
  currency: string;
  provider: string;
  expires_at: Date;
  confirmed_at: Date | null;
  rejected_at: Date | null;
  rejection_reason: string | null;
  cancelled_at: Date | null;
  refunded_at: Date | null;
  created_at: Date;
}

interface OrderItemRow {
  id: string;
  order_id: string;
  price_id: string;
  product_kind: CatalogKind;
  quantity: number;
  unit_amount: string;
  target_listing_id: string | null;
  target_plan_id: string | null;
  meta: unknown;
}

const ORDER_COLUMNS = `id, reference, status::text AS status, subtotal::text AS subtotal, vat_amount::text AS vat_amount,
  total::text AS total, currency, provider, expires_at, confirmed_at, rejected_at, rejection_reason, cancelled_at,
  refunded_at, created_at`;

async function itemsOf(tx: Tx, orderIds: string[]): Promise<Map<string, OrderItemView[]>> {
  if (orderIds.length === 0) return new Map();
  const rows = await tx.$queryRaw<OrderItemRow[]>`
    SELECT id, order_id, price_id, product_kind::text AS product_kind, quantity, unit_amount::text AS unit_amount,
           target_listing_id, target_plan_id, meta
      FROM public.order_items WHERE order_id = ANY (${orderIds}::uuid[]) ORDER BY id`;
  const map = new Map<string, OrderItemView[]>();
  for (const r of rows) {
    const list = map.get(r.order_id) ?? [];
    list.push({
      id: r.id,
      price_id: r.price_id,
      product_kind: r.product_kind,
      quantity: r.quantity,
      unit_amount: r.unit_amount,
      target_listing_id: r.target_listing_id,
      target_plan_id: r.target_plan_id,
      meta: (r.meta ?? {}) as Record<string, unknown>,
    });
    map.set(r.order_id, list);
  }
  return map;
}

function viewOf(r: OrderRow, items: OrderItemView[]): OrderView {
  return {
    id: r.id,
    reference: r.reference,
    status: r.status,
    subtotal: r.subtotal,
    vat_amount: r.vat_amount,
    total: r.total,
    currency: r.currency,
    provider: r.provider,
    expires_at: r.expires_at.toISOString(),
    confirmed_at: r.confirmed_at?.toISOString() ?? null,
    rejected_at: r.rejected_at?.toISOString() ?? null,
    rejection_reason: r.rejection_reason,
    cancelled_at: r.cancelled_at?.toISOString() ?? null,
    refunded_at: r.refunded_at?.toISOString() ?? null,
    created_at: r.created_at.toISOString(),
    items,
  };
}

/** Loads an order the RLS policy already restricted to the caller's own row; `null` means not found or not theirs. */
export async function findOwnOrder(tx: Tx, id: string): Promise<OrderRow | null> {
  const rows = await tx.$queryRawUnsafe<OrderRow[]>(`SELECT ${ORDER_COLUMNS} FROM public.orders WHERE id = $1::uuid`, id);
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------------------------------------------------
// checkout
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Quotes `input.items` (reusing `catalog.ts`'s `quote()`, so VAT math and price pinning are one implementation) and
 * writes the order and its lines in `awaiting_payment`. The reference is generated and retried on a unique-violation
 * (`23505`) rather than checked for uniqueness up front, because only the database can answer that without a race.
 */
export async function checkout(
  tx: Tx,
  actor: Actor,
  input: { items: CheckoutLineInput[] },
  /** Injectable for `reference generation/collision retry` tests; defaults to the real random generator. */
  makeReference: () => string = generateOrderReference,
): Promise<OrderView> {
  assertCan(actor, 'order.create', { ownerId: actor.id });
  // The one door every purchase goes through: with `v2_billing` off nothing is sold (dec-8 M6).
  await assertBillingOpen(tx, actor);

  // R6.1: the line's price must be the one in force at the order's `created_at` (trigger `fn_order_items_price_matches`), and the
  // order's `created_at` is the database's `now()`. So the quote is taken at the DATABASE's clock, not the app's: a skewed app clock
  // cannot make the quote and the guard disagree. A JS Date carries whole milliseconds, so it is rounded UP (a price that started
  // in the same transaction, as a fixture or a just-saved price does, is then in force); the one thing left is a price that starts
  // in the microseconds between this transaction's start and that rounding, which the guard refuses (`price_mismatch`) and a retry clears.
  const [{ at_ms }] = await tx.$queryRaw<{ at_ms: bigint }[]>`SELECT ceil(extract(epoch FROM now()) * 1000)::bigint AS at_ms`;
  const quotedAt = new Date(Number(at_ms));
  const quoteInput: QuoteItemInput[] = input.items.map((i) => ({ product_id: i.product_id, quantity: i.quantity ?? 1 }));
  const priced = await quote(tx, null, { items: quoteInput, at: quotedAt });

  // quote() merges lines of the same product; re-derive the per-request lines (with their own target_*) against the
  // merged price, so two different target listings bought in one checkout each keep their own order_items row.
  const byProduct = new Map(priced.lines.map((l) => [l.product_id, l]));
  const expiresAt = new Date(Date.now() + ORDER_PAYMENT_WINDOW_HOURS * 60 * 60 * 1000);

  for (let attempt = 0; attempt < MAX_CHECKOUT_RETRIES; attempt++) {
    const reference = makeReference();
    // A unique-violation aborts the whole Postgres transaction, not just the INSERT — a SAVEPOINT is what lets the
    // retry below issue another statement on the same connection (the same reason `fulfilOrder` needs one).
    const sp = `sp_checkout_${attempt}`;
    await tx.$executeRawUnsafe(`SAVEPOINT ${sp}`);
    try {
      const orderRows = await tx.$queryRawUnsafe<OrderRow[]>(
        `INSERT INTO public.orders (user_id, reference, subtotal, vat_amount, total, expires_at)
         VALUES ($1::uuid, $2, $3::numeric, $4::numeric, $5::numeric, $6::timestamptz)
         RETURNING ${ORDER_COLUMNS}`,
        actor.id, reference, priced.subtotal, priced.vat_amount, priced.total, expiresAt,
      );
      const order = orderRows[0]!;

      const items: OrderItemView[] = [];
      for (const line of input.items) {
        const quantity = line.quantity ?? 1;
        const q = byProduct.get(line.product_id);
        if (!q) throw new DomainError('product_not_found');
        const rows = await tx.$queryRawUnsafe<OrderItemRow[]>(
          `INSERT INTO public.order_items (order_id, price_id, product_kind, quantity, unit_amount, target_listing_id, target_plan_id, meta)
           VALUES ($1::uuid, $2::uuid, $3::"CatalogProductKind", $4::int, $5::numeric, $6::uuid, $7::uuid, $8::jsonb)
           RETURNING id, order_id, price_id, product_kind::text AS product_kind, quantity, unit_amount::text AS unit_amount,
                     target_listing_id, target_plan_id, meta`,
          order.id, q.price_id, q.kind, quantity, q.unit_amount, line.target_listing_id ?? null, line.target_plan_id ?? null,
          JSON.stringify(line.meta ?? {}),
        );
        const r = rows[0]!;
        items.push({
          id: r.id,
          price_id: r.price_id,
          product_kind: r.product_kind,
          quantity: r.quantity,
          unit_amount: r.unit_amount,
          target_listing_id: r.target_listing_id,
          target_plan_id: r.target_plan_id,
          meta: line.meta ?? {},
        });
      }
      await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${sp}`);
      return viewOf(order, items);
    } catch (e) {
      await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${sp}`);
      await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${sp}`);
      if (isUniqueViolation(e) && attempt < MAX_CHECKOUT_RETRIES - 1) continue;
      throw e;
    }
  }
  throw new DomainError('reference_exhausted');
}

// ---------------------------------------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------------------------------------

export async function getOrder(tx: Tx, actor: Actor, input: { id: string }): Promise<OrderView> {
  // permissions: n/a — RLS already restricts the SELECT to the caller's own order; a stranger's id reads back nothing.
  void actor;
  const order = await findOwnOrder(tx, input.id);
  if (!order) throw new DomainError('order_not_found');
  const items = (await itemsOf(tx, [order.id])).get(order.id) ?? [];
  return viewOf(order, items);
}

export async function listMyOrders(tx: Tx, actor: Actor): Promise<OrderView[]> {
  // permissions: n/a — RLS already restricts the SELECT to the caller's own orders.
  void actor;
  const rows = await tx.$queryRawUnsafe<OrderRow[]>(`SELECT ${ORDER_COLUMNS} FROM public.orders ORDER BY created_at DESC LIMIT 100`);
  const items = await itemsOf(tx, rows.map((r) => r.id));
  return rows.map((r) => viewOf(r, items.get(r.id) ?? []));
}

/** An order with what the member's list says about it (dec-23 4.1): the listing or plan it is for, and its invoice once one exists. */
export interface MyOrderRow extends OrderView {
  listing_reference: string | null;
  listing_title: string | null;
  plan_name_en: string | null;
  plan_name_am: string | null;
  invoice: { id: string; number: string } | null;
}

export async function listMyOrdersWithSubjects(tx: Tx, actor: Actor): Promise<MyOrderRow[]> {
  // permissions: n/a — the orders, listings and invoices read here are the caller's own (row security and the `user_id` filter).
  const orders = await listMyOrders(tx, actor);
  if (orders.length === 0) return [];
  const items = orders.flatMap((o) => o.items);
  const listingIds = items.flatMap((i) => (i.target_listing_id ? [i.target_listing_id] : []));
  const planIds = items.flatMap((i) => (i.target_plan_id ? [i.target_plan_id] : []));
  const listings = await tx.$queryRaw<{ id: string; title: string; reference_number: string }[]>`
    SELECT l.id, l.title, l.reference_number FROM public.listings l WHERE l.id = ANY (${listingIds}::uuid[])`;
  const plans = await tx.$queryRaw<{ id: string; name_en: string; name_am: string }[]>`
    SELECT p.id, p.name_en, p.name_am FROM public.plans p WHERE p.id = ANY (${planIds}::uuid[])`;
  const invoices = await tx.$queryRaw<{ id: string; number: string; order_id: string }[]>`
    SELECT i.id, i.number, i.order_id FROM public.invoices i
     WHERE i.user_id = ${actor.id}::uuid AND i.order_id = ANY (${orders.map((o) => o.id)}::uuid[])`;

  return orders.map((o) => {
    const listingId = o.items.find((i) => i.target_listing_id)?.target_listing_id;
    const plan = plans.find((p) => p.id === o.items.find((i) => i.target_plan_id)?.target_plan_id);
    const invoice = invoices.find((i) => i.order_id === o.id);
    return {
      ...o,
      listing_reference: listings.find((l) => l.id === listingId)?.reference_number ?? null,
      listing_title: listings.find((l) => l.id === listingId)?.title ?? null,
      plan_name_en: plan?.name_en ?? null,
      plan_name_am: plan?.name_am ?? null,
      invoice: invoice ? { id: invoice.id, number: invoice.number } : null,
    };
  });
}

/** Has the member ever opened an order? The Orders and Invoices pages stay open to them while billing is off: money may have been sent. */
export async function hasMyOrders(tx: Tx, actor: Actor): Promise<boolean> {
  // permissions: n/a — RLS already restricts the SELECT to the caller's own orders.
  void actor;
  const rows = await tx.$queryRaw<{ one: number }[]>`SELECT 1 AS one FROM public.orders LIMIT 1`;
  return rows.length > 0;
}

// ---------------------------------------------------------------------------------------------------------------------
// The buyer's doors
// ---------------------------------------------------------------------------------------------------------------------

const RECEIPT_PATH_RE = /^receipts\/[0-9a-f-]{36}\/[A-Za-z0-9_.-]+$/;

/** The cap of one receipt file (DEC-10): a photo or a PDF. `requestReceiptUpload` refuses a bigger declared size, `submitReceipt` a bigger stored object. */
export const MAX_RECEIPT_BYTES = 8 * 1024 * 1024;

/** The storage calls `submitReceipt` makes, injectable so a unit test can use a fake bucket. */
export interface ReceiptStorageDeps {
  /** Fail-closed: `null` is absent or unreadable. */
  objectSize(key: string): Promise<number | null>;
  deleteObjects(keys: string[]): Promise<void>;
}

export const defaultReceiptStorage: ReceiptStorageDeps = {
  objectSize: (key) => storageObjectSize(key, 'docs'),
  deleteObjects: (keys) => deleteStorageObjects(keys),
};

export interface SubmitReceiptInput {
  order_id: string;
  storage_key: string;
  sha256: string;
  payer_name: string;
  payer_bank?: string | null;
  paid_at: string;
  bank_reference?: string | null;
}

/**
 * Attaches a new `payments` + `payment_receipts` row to the order (a fresh attempt every time, so a rejected one stays
 * in the history) and, when the order was `awaiting_payment` or `rejected`, moves it to `payment_submitted`. Replacing
 * a receipt while already `payment_submitted` inserts the new rows without a status move (the status does not change,
 * so the guard trigger never fires — spec §2's "can replace the receipt until Finance acts").
 *
 * The object must already be in the private bucket under `receipts/<order_id>/…` (checked fail-closed, the same
 * pattern `modules/identity/verification.ts` uses for evidence) — never trusted from the client, and measured: an object over
 * `MAX_RECEIPT_BYTES` is `file_too_large` and deleted (R2.3). `sha256` is the hash
 * of the uploaded bytes the caller computed client-side after the PUT and reports back here; S4.2 does not add a
 * server-side re-hash of the object (R2 has no cheap "give me the SHA-256" call), so a client that lies about the hash
 * only defeats its own duplicate flag, never Finance's view of the actual bytes (they still open the real file).
 */
export async function submitReceipt(
  tx: Tx,
  actor: Actor,
  input: SubmitReceiptInput,
  storage: ReceiptStorageDeps = defaultReceiptStorage,
): Promise<OrderView> {
  const order = await findOwnOrder(tx, input.order_id);
  if (!order) throw new DomainError('order_not_found');
  assertCan(actor, 'payment.submit_receipt', { ownerId: actor.id });
  if (!['awaiting_payment', 'payment_submitted', 'rejected'].includes(order.status)) throw new DomainError('invalid_status');

  const key = (input.storage_key ?? '').trim();
  if (!RECEIPT_PATH_RE.test(key) || !key.startsWith(`receipts/${order.id}/`)) throw new DomainError('receipt_key_mismatch');
  if (!/^[0-9a-f]{64}$/.test(input.sha256 ?? '')) throw new DomainError('invalid_sha256');
  const payerName = (input.payer_name ?? '').trim();
  if (payerName === '' || payerName.length > 160) throw new DomainError('invalid_payer_name');
  const paidAt = new Date(input.paid_at);
  if (!Number.isFinite(paidAt.getTime()) || paidAt.getTime() > Date.now() + 60_000) throw new DomainError('invalid_paid_at');

  // The size a client declared when it asked for the slot proves nothing (a presigned PUT cannot cap Content-Length), so the stored
  // object is measured now (R2.3, AUD-030): over the cap, it is refused and removed; unreadable counts as not uploaded.
  const verdict = await checkUploadedObjects([key], { maxBytes: MAX_RECEIPT_BYTES, size: storage.objectSize, remove: storage.deleteObjects });
  if (verdict === 'file_too_large') throw new DomainError('file_too_large');
  if (verdict === 'missing') throw new DomainError('receipt_not_uploaded');

  const dupRows = await tx.$queryRaw<{ id: string }[]>`
    SELECT r.id FROM public.payment_receipts r WHERE r.sha256 = ${input.sha256} LIMIT 1`;
  const flagged = dupRows.length > 0;

  const paymentRows = await tx.$queryRawUnsafe<{ id: string }[]>(
    `INSERT INTO public.payments (order_id, provider, amount, status) VALUES ($1::uuid, 'manual_bank', $2::numeric, 'pending')
     RETURNING id`,
    order.id, order.total,
  );
  const paymentId = paymentRows[0]!.id;

  await tx.$queryRawUnsafe(
    `INSERT INTO public.payment_receipts (payment_id, storage_key, sha256, payer_name, payer_bank, paid_at, bank_reference, flagged_duplicate)
     VALUES ($1::uuid, $2, $3, $4, $5, $6::timestamptz, $7, $8)`,
    paymentId, key, input.sha256, payerName, input.payer_bank ?? null, paidAt, input.bank_reference ?? null, flagged,
  );

  if (order.status === 'awaiting_payment' || order.status === 'rejected') {
    await tx.$queryRaw<{ moved: boolean }[]>`SELECT public._move_order(${order.id}::uuid, 'payment_submitted'::"OrderStatus") AS moved`;
  }

  return getOrder(tx, actor, { id: order.id });
}

/**
 * The open posting-fee order of a listing (S4.4): the newest one for this listing still awaiting payment, waiting on Finance, or
 * rejected and open to a new receipt. Row security narrows it to the caller's own orders, so for anyone else it is `null`.
 */
export async function findOpenListingOrder(tx: Tx, listingId: string): Promise<OrderView | null> {
  // permissions: n/a — RLS already restricts the SELECT to the caller's own orders.
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT o.id FROM public.orders o
      JOIN public.order_items oi ON oi.order_id = o.id
     WHERE oi.target_listing_id = ${listingId}::uuid AND oi.product_kind = 'posting_fee'
       AND o.status IN ('awaiting_payment', 'payment_submitted', 'rejected')
     ORDER BY o.created_at DESC LIMIT 1`;
  const id = rows[0]?.id;
  if (!id) return null;
  const order = await findOwnOrder(tx, id);
  if (!order) return null;
  const items = (await itemsOf(tx, [order.id])).get(order.id) ?? [];
  return viewOf(order, items);
}

/**
 * The order for this listing and product that is still open (dec-23 4.2), so a second purchase gives it back instead of opening
 * another: unpaid inside its payment window, waiting on Finance, or rejected and open to a new receipt. The listing row is locked
 * first and stays locked until the caller commits, so two simultaneous clicks queue and the second one sees the first one's order.
 * The caller has already checked that the listing is the actor's own (row security lets nobody else lock it).
 */
export async function lockAndFindOpenOrder(tx: Tx, input: { listingId: string; productId: string }): Promise<OrderView | null> {
  // permissions: n/a — internal seam, called after the caller's own assertCan; RLS restricts the orders to the caller's.
  await tx.$queryRaw`SELECT l.id FROM public.listings l WHERE l.id = ${input.listingId}::uuid FOR NO KEY UPDATE`;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT o.id FROM public.orders o
      JOIN public.order_items oi ON oi.order_id = o.id
      JOIN public.catalog_prices cp ON cp.id = oi.price_id
     WHERE oi.target_listing_id = ${input.listingId}::uuid AND cp.product_id = ${input.productId}::uuid
       AND (o.status IN ('payment_submitted', 'rejected') OR (o.status = 'awaiting_payment' AND o.expires_at > now()))
     ORDER BY o.created_at DESC LIMIT 1`;
  const id = rows[0]?.id;
  if (!id) return null;
  const order = await findOwnOrder(tx, id);
  if (!order) return null;
  const items = (await itemsOf(tx, [order.id])).get(order.id) ?? [];
  return viewOf(order, items);
}

export async function cancelOrder(tx: Tx, actor: Actor, input: { order_id: string }): Promise<OrderView> {
  const order = await findOwnOrder(tx, input.order_id);
  if (!order) throw new DomainError('order_not_found');
  assertCan(actor, 'order.cancel', { ownerId: actor.id });
  if (order.status !== 'awaiting_payment') throw new DomainError('invalid_status');
  await tx.$queryRaw<{ moved: boolean }[]>`SELECT public._move_order(${order.id}::uuid, 'cancelled'::"OrderStatus") AS moved`;
  return getOrder(tx, actor, { id: order.id });
}

// ---------------------------------------------------------------------------------------------------------------------
// Finance's doors
// ---------------------------------------------------------------------------------------------------------------------

interface FinanceDetailRow {
  order_id: string;
  reference: string;
  status: string;
  user_id: string;
  user_name: string;
  subtotal: string;
  vat_amount: string;
  total: string;
  currency: string;
  provider: string;
  expires_at: Date;
  confirmed_at: Date | null;
  rejected_at: Date | null;
  rejection_reason: string | null;
  cancelled_at: Date | null;
  refunded_at: Date | null;
  created_at: Date;
}

/** Staff cannot plain-SELECT another buyer's order (RLS is "my own row"), so Finance reads through this function. */
async function financeDetail(tx: Tx, orderId: string): Promise<FinanceDetailRow> {
  const rows = await tx.$queryRaw<FinanceDetailRow[]>`SELECT * FROM public._finance_order_detail(${orderId}::uuid)`;
  const row = rows[0];
  if (!row) throw new DomainError('order_not_found');
  return row;
}

interface FinanceItemRow {
  item_id: string;
  price_id: string;
  product_kind: CatalogKind;
  quantity: number;
  unit_amount: string;
  target_listing_id: string | null;
  target_plan_id: string | null;
  meta: unknown;
}

/**
 * The order as Finance sees it. Ordinary RLS on `orders` / `order_items` is "my own row", so a staff member who is
 * not the buyer reads through the two staff-only SECURITY DEFINER functions rather than a plain SELECT (the same
 * shape `verification_subject` uses so a moderator can see a lister's evidence).
 */
export async function staffOrderView(tx: Tx, orderId: string): Promise<OrderView> {
  const d = await financeDetail(tx, orderId);
  const itemRows = await tx.$queryRaw<FinanceItemRow[]>`SELECT * FROM public._finance_order_items(${orderId}::uuid)`;
  const items: OrderItemView[] = itemRows.map((r) => ({
    id: r.item_id,
    price_id: r.price_id,
    product_kind: r.product_kind,
    quantity: r.quantity,
    unit_amount: r.unit_amount,
    target_listing_id: r.target_listing_id,
    target_plan_id: r.target_plan_id,
    meta: (r.meta ?? {}) as Record<string, unknown>,
  }));
  return viewOf(
    {
      id: d.order_id,
      reference: d.reference,
      status: d.status as OrderStatusValue,
      subtotal: d.subtotal,
      vat_amount: d.vat_amount,
      total: d.total,
      currency: d.currency,
      provider: d.provider,
      expires_at: d.expires_at,
      confirmed_at: d.confirmed_at,
      rejected_at: d.rejected_at,
      rejection_reason: d.rejection_reason,
      cancelled_at: d.cancelled_at,
      refunded_at: d.refunded_at,
      created_at: d.created_at,
    },
    items,
  );
}

/**
 * Moves `payment_submitted -> confirmed`. **Idempotent**: a second concurrent call (a double click) finds the row
 * already `confirmed` by the time its row lock clears, `_move_order` raises `illegal_transition`, and this function
 * swallows exactly that case and returns the (unchanged) confirmed order rather than erroring — so two Finance tabs
 * confirming the same order at once never run the confirm side-effects twice. SEAM (S4.3): entitlement creation joins
 * `_move_order`'s SQL, not this function; nothing here changes shape when that lands.
 */
let fulfilAttempts = 0;

export async function fulfilOrder(tx: Tx, orderId: string): Promise<OrderView> {
  // A Postgres error aborts the whole transaction at the server, not just the statement that raised it — catching it
  // in JS does not un-abort the connection. A SAVEPOINT is what lets the catch below run another query afterwards.
  const sp = `sp_fulfil_order_${fulfilAttempts++}`;
  await tx.$executeRawUnsafe(`SAVEPOINT ${sp}`);
  try {
    await tx.$queryRaw<{ moved: boolean }[]>`SELECT public._move_order(${orderId}::uuid, 'confirmed'::"OrderStatus") AS moved`;
    await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${sp}`);
  } catch (e) {
    await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${sp}`);
    await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${sp}`);
    const message = e instanceof DomainError ? e.code : extractPgMessage(e);
    if (message !== 'illegal_transition') throw e;
    const after = await financeDetail(tx, orderId);
    if (after.status !== 'confirmed') throw e;
  }
  return staffOrderView(tx, orderId);
}

export async function confirmPayment(tx: Tx, actor: Actor, input: { order_id: string }): Promise<OrderView> {
  const detail = await financeDetail(tx, input.order_id);
  assertCan(actor, 'payment.confirm', { ownerId: detail.user_id });
  if (detail.status !== 'payment_submitted') throw new DomainError('invalid_status');
  return fulfilOrder(tx, input.order_id);
}

export async function rejectPayment(tx: Tx, actor: Actor, input: { order_id: string; reason_code: string; note?: string }): Promise<OrderView> {
  const detail = await financeDetail(tx, input.order_id);
  assertCan(actor, 'payment.reject', { ownerId: detail.user_id });
  if (detail.status !== 'payment_submitted') throw new DomainError('invalid_status');
  const reason = (input.reason_code ?? '').trim();
  if (reason === '') throw new DomainError('reason_required');
  await tx.$queryRaw<{ moved: boolean }[]>`
    SELECT public._move_order(${input.order_id}::uuid, 'rejected'::"OrderStatus", ${reason}, ${input.note ?? null}) AS moved`;
  return staffOrderView(tx, input.order_id);
}

export async function refundOrder(tx: Tx, actor: Actor, input: { order_id: string; note?: string }): Promise<OrderView> {
  const detail = await financeDetail(tx, input.order_id);
  assertCan(actor, 'payment.refund', { ownerId: detail.user_id });
  if (detail.status !== 'confirmed') throw new DomainError('invalid_status');
  await tx.$queryRaw<{ moved: boolean }[]>`
    SELECT public._move_order(${input.order_id}::uuid, 'refunded'::"OrderStatus", NULL, ${input.note ?? null}) AS moved`;
  return staffOrderView(tx, input.order_id);
}

/** Finance queue: `payment_submitted` orders, the longest-waiting receipt first (spec §8). */
export interface FinanceQueueRow {
  order_id: string;
  reference: string;
  status: string;
  user_id: string;
  user_name: string;
  total: string;
  currency: string;
  created_at: string;
  latest_receipt_id: string | null;
  latest_receipt_flagged: boolean;
  /** Minutes since the newest receipt arrived (since the order was opened, for an order with none). */
  waiting_minutes: number;
  /** When the newest receipt arrived (S4.7). */
  submitted_at: string;
  /** What the order buys, in words (S4.7): "Posting fee · Rent · Residential · 30 days, Premium boost · 7 days x2". */
  items_summary: string | null;
  sla: SlaState;
}

export interface FinanceQueuePage {
  rows: FinanceQueueRow[];
  total: number;
}

export async function listFinanceQueuePage(
  tx: Tx,
  actor: Actor,
  input: { status?: OrderStatusValue; limit?: number; offset?: number } = {},
): Promise<FinanceQueuePage> {
  assertCouldAct(actor, 'payment.confirm', 'read the finance queue');
  const rows = await tx.$queryRaw<
    {
      order_id: string;
      reference: string;
      status: string;
      user_id: string;
      user_name: string;
      total: string;
      currency: string;
      created_at: Date;
      latest_receipt_id: string | null;
      latest_receipt_flagged: boolean | null;
      waiting_minutes: number;
      total_count: bigint;
      submitted_at: Date;
      items_summary: string | null;
    }[]
  >`SELECT * FROM public._finance_orders_queue(${input.status ?? 'payment_submitted'}, ${input.limit ?? 25}::int, ${input.offset ?? 0}::int)`;
  return {
    total: rows[0] ? Number(rows[0].total_count) : 0,
    rows: rows.map((r) => ({
      order_id: r.order_id,
      reference: r.reference,
      status: r.status,
      user_id: r.user_id,
      user_name: r.user_name,
      total: r.total,
      currency: r.currency,
      created_at: r.created_at.toISOString(),
      latest_receipt_id: r.latest_receipt_id,
      latest_receipt_flagged: r.latest_receipt_flagged ?? false,
      waiting_minutes: r.waiting_minutes,
      submitted_at: r.submitted_at.toISOString(),
      items_summary: r.items_summary,
      sla: slaState(r.waiting_minutes),
    })),
  };
}

export async function listFinanceQueue(
  tx: Tx,
  actor: Actor,
  input: { status?: OrderStatusValue; limit?: number; offset?: number } = {},
): Promise<FinanceQueueRow[]> {
  return (await listFinanceQueuePage(tx, actor, input)).rows;
}

export { REFERENCE_PATTERN, fromMinor, toMinor };
