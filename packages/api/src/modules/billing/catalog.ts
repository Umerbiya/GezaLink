/**
 * `billing` — the catalog (S4.1, spec monetization §1).
 *
 * Everything that can be sold is a `catalog_products` row (one per variant) with versioned, append-only `catalog_prices`
 * rows. A version is in force from its `effective_from` until the next one, so "the price at time T" is the newest version
 * not after T; an order line (S4.2) keeps the `price_id` it was bought at, so editing a price here can never rewrite an
 * order. A new price is therefore always an INSERT (`setPrice`), and the database refuses an UPDATE, a DELETE and an
 * out-of-order version (`price_immutable`, `price_version_out_of_order`).
 *
 * Three kinds of caller:
 *   - the public (`getPriceSheet`, `quote`): active products with a price in force, nothing else. Row security already
 *     hides inactive products and scheduled prices from a guest; the queries also ask for them explicitly, so a staff
 *     caller gets the same answer here and the staff-only read is a separate function.
 *   - staff reads (`getCatalogAdmin`): Admin and Finance see every product and every version. No new matrix key: the read is
 *     asked as `payment.confirm`, the job that needs the sheet (Finance checks a transfer against its price).
 *   - Admin writes (`setPrice`, `setProductActive`): `catalog.manage`.
 *
 * Refusals are bare codes (`DomainError`): `invalid_amount`, `invalid_effective_from`, `product_not_found`,
 * `price_unchanged`, `price_not_set` (the database raises it when a product with no price in force is switched on),
 * `price_version_out_of_order`, and for a quote `empty_quote`, `too_many_items`, `invalid_quantity`,
 * `product_not_available`.
 */

import { DomainError } from '../../core/errors';
import { assertCan, assertCouldAct, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { MAX_PRICE_MINOR, fromMinor, fromRateScaled, toMinor, toRateScaled, totalsOf } from './money';

// ---------------------------------------------------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------------------------------------------------

export type CatalogKind = 'posting_fee' | 'boost_premium' | 'boost_featured' | 'boost_refresh' | 'subscription';
export type PriceCategory = 'residential' | 'commercial' | 'land';
export type ListingPurposeValue = 'rent' | 'sale';
export type BillingPeriodValue = 'monthly' | 'yearly';

/** What identifies a product besides its kind: the variant dimensions. Only the ones that apply to the kind are set. */
export interface ProductDimensions {
  purpose: ListingPurposeValue | null;
  category: PriceCategory | null;
  duration_days: number | null;
  pack_size: number | null;
  plan_id: string | null;
  plan_code: string | null;
  billing_period: BillingPeriodValue | null;
}

export interface ProductIdentity extends ProductDimensions {
  product_id: string;
  code: string;
  kind: CatalogKind;
  name_en: string;
  name_am: string;
  sort_order: number;
}

/** One priced, active variant of the public price sheet. `amount` is VAT-inclusive ETB as a decimal string. */
export interface PriceSheetItem extends ProductIdentity {
  price_id: string;
  amount: string;
  effective_from: string;
}

export interface PriceSheet {
  currency: 'ETB';
  /** Prices include VAT. */
  vat_inclusive: true;
  /** The VAT rate the quote extracts, as a fraction (`'0.1500'`). */
  vat_rate: string;
  /** The moment the sheet was read at. */
  at: string;
  items: PriceSheetItem[];
}

export interface PriceVersion {
  price_id: string;
  amount: string;
  effective_from: string;
  created_by: string | null;
  created_at: string;
}

/** A product as the staff editor sees it. */
export interface CatalogAdminProduct extends ProductIdentity {
  is_active: boolean;
  /** The version in force now, or `null` while the price is TBD (decision Q1). */
  current: PriceVersion | null;
  /** The next version, when one is scheduled. */
  scheduled: PriceVersion | null;
  /** Every version, newest first. */
  versions: PriceVersion[];
}

export interface CatalogAdmin {
  currency: 'ETB';
  vat_rate: string;
  products: CatalogAdminProduct[];
}

export interface QuoteItemInput {
  product_id: string;
  quantity: number;
}

export interface QuoteLine {
  product_id: string;
  code: string;
  kind: CatalogKind;
  name_en: string;
  name_am: string;
  /** The version the line is priced at. S4.2's `order_items.price_id`. */
  price_id: string;
  unit_amount: string;
  quantity: number;
  line_total: string;
}

export interface Quote {
  currency: 'ETB';
  vat_inclusive: true;
  vat_rate: string;
  at: string;
  lines: QuoteLine[];
  /** The total without VAT. */
  subtotal: string;
  vat_amount: string;
  /** What the buyer pays. `subtotal + vat_amount`. */
  total: string;
}

/** Items in one quote, and units of one product: a request over either is a mistake or abuse. */
export const MAX_QUOTE_ITEMS = 20;
export const MAX_QUOTE_QUANTITY = 50;

// ---------------------------------------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------------------------------------

interface ProductRow {
  product_id: string;
  code: string;
  kind: CatalogKind;
  purpose: ListingPurposeValue | null;
  category: PriceCategory | null;
  duration_days: number | null;
  pack_size: number | null;
  plan_id: string | null;
  plan_code: string | null;
  billing_period: BillingPeriodValue | null;
  name_en: string;
  name_am: string;
  sort_order: number;
  is_active: boolean;
}

interface PricedRow extends ProductRow {
  price_id: string | null;
  amount: string | null;
  effective_from: Date | null;
}

const identity = (r: ProductRow): ProductIdentity => ({
  product_id: r.product_id,
  code: r.code,
  kind: r.kind,
  purpose: r.purpose,
  category: r.category,
  duration_days: r.duration_days,
  pack_size: r.pack_size,
  plan_id: r.plan_id,
  plan_code: r.plan_code,
  billing_period: r.billing_period,
  name_en: r.name_en,
  name_am: r.name_am,
  sort_order: r.sort_order,
});

/** The VAT rate in force, as a scaled integer. `_cfg` reads the newest `system_configuration` row (default 0.15). */
async function currentVatRate(tx: Tx): Promise<bigint> {
  const rows = await tx.$queryRaw<{ rate: string }[]>`SELECT public._cfg('vat_rate')::text AS rate`;
  return toRateScaled(rows[0]?.rate ?? '0.15');
}

/**
 * Every product with the version in force at `at` (LEFT JOIN: an unpriced product comes back with null price columns).
 * `ids` narrows to some products; `null` is all of them.
 */
async function pricedProducts(tx: Tx, at: Date, ids: string[] | null): Promise<PricedRow[]> {
  return tx.$queryRaw<PricedRow[]>`
    SELECT p.id AS product_id, p.code, p.kind::text AS kind, p.purpose::text AS purpose, p.category::text AS category,
           p.duration_days, p.pack_size, p.plan_id, pl.code AS plan_code, p.billing_period::text AS billing_period,
           p.name_en, p.name_am, p.sort_order, p.is_active,
           pr.id AS price_id, pr.amount::text AS amount, pr.effective_from
      FROM public.catalog_products p
      LEFT JOIN public.plans pl ON pl.id = p.plan_id
      LEFT JOIN LATERAL (
        SELECT c.id, c.amount, c.effective_from FROM public.catalog_prices c
         WHERE c.product_id = p.id AND c.effective_from <= ${at}
         ORDER BY c.effective_from DESC LIMIT 1) pr ON true
     WHERE (${ids}::uuid[] IS NULL OR p.id = ANY (${ids}::uuid[]))
     ORDER BY p.kind, p.sort_order, p.code`;
}

/**
 * The public price sheet: every ACTIVE product that has a price in force at `at` (default: now), with its VAT-inclusive
 * amount. A product on a plan that is not for sale is left out. TBD cells (decision Q1) are not on it.
 */
export async function getPriceSheet(tx: Tx, _actor: Actor | null, input: { at?: Date } = {}): Promise<PriceSheet> {
  // permissions: n/a — the price list is public by design: a seeker sees what a posting costs before they sign up.
  const at = input.at ?? new Date();
  const [rows, rate, planActive] = await Promise.all([
    pricedProducts(tx, at, null),
    currentVatRate(tx),
    tx.$queryRaw<{ id: string }[]>`SELECT id FROM public.plans WHERE is_active`,
  ]);
  const livePlans = new Set(planActive.map((p) => p.id));
  const items: PriceSheetItem[] = [];
  for (const r of rows) {
    if (!r.is_active || !r.price_id || r.amount === null || !r.effective_from) continue;
    if (r.plan_id && !livePlans.has(r.plan_id)) continue;
    items.push({ ...identity(r), price_id: r.price_id, amount: r.amount, effective_from: r.effective_from.toISOString() });
  }
  return { currency: 'ETB', vat_inclusive: true, vat_rate: fromRateScaled(rate), at: at.toISOString(), items };
}

/**
 * Prices `items` at `at` (default: now) and extracts the VAT. Lines for the same product are merged (quantities add). A product
 * that is not for sale, or has no price in force, refuses the whole quote: a total with a hole in it must never be shown.
 *
 * VAT is computed once, on the total (`money.ts`), so the lines always add up to it.
 */
export async function quote(tx: Tx, _actor: Actor | null, input: { items: QuoteItemInput[]; at?: Date }): Promise<Quote> {
  // permissions: n/a — a quote is arithmetic on the public price sheet; it reads nothing the sheet does not show.
  if (!Array.isArray(input.items) || input.items.length === 0) throw new DomainError('empty_quote');
  if (input.items.length > MAX_QUOTE_ITEMS) throw new DomainError('too_many_items');

  const wanted = new Map<string, number>();
  for (const item of input.items) {
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_QUOTE_QUANTITY) throw new DomainError('invalid_quantity');
    wanted.set(item.product_id, (wanted.get(item.product_id) ?? 0) + item.quantity);
  }
  for (const quantity of wanted.values()) if (quantity > MAX_QUOTE_QUANTITY) throw new DomainError('invalid_quantity');

  const at = input.at ?? new Date();
  const [rows, rate] = await Promise.all([pricedProducts(tx, at, [...wanted.keys()]), currentVatRate(tx)]);
  const byId = new Map(rows.map((r) => [r.product_id, r]));

  const lines: QuoteLine[] = [];
  const priced: { unit: bigint; quantity: number }[] = [];
  for (const [productId, quantity] of wanted) {
    const row = byId.get(productId);
    if (!row) throw new DomainError('product_not_found');
    if (!row.is_active) throw new DomainError('product_not_available');
    if (!row.price_id || row.amount === null) throw new DomainError('price_not_set');
    const unit = toMinor(row.amount);
    priced.push({ unit, quantity });
    lines.push({
      product_id: row.product_id,
      code: row.code,
      kind: row.kind,
      name_en: row.name_en,
      name_am: row.name_am,
      price_id: row.price_id,
      unit_amount: fromMinor(unit),
      quantity,
      line_total: fromMinor(unit * BigInt(quantity)),
    });
  }

  const totals = totalsOf(priced, rate);
  return {
    currency: 'ETB',
    vat_inclusive: true,
    vat_rate: fromRateScaled(rate),
    at: at.toISOString(),
    lines,
    subtotal: fromMinor(totals.subtotal),
    vat_amount: fromMinor(totals.vat),
    total: fromMinor(totals.total),
  };
}

/**
 * Admin and Finance read the sheet as the editor shows it: every product, switched on or not, with every price version.
 * A suspended or non-staff caller is refused (`forbidden`, `account_suspended`).
 */
export async function getCatalogAdmin(tx: Tx, actor: Actor): Promise<CatalogAdmin> {
  assertCouldAct(actor, 'payment.confirm', 'read the catalog');
  const now = new Date();
  const [products, versions, rate] = await Promise.all([
    pricedProducts(tx, now, null),
    tx.$queryRaw<(PriceVersionRow & { product_id: string })[]>`
      SELECT id AS price_id, product_id, amount::text AS amount, effective_from, created_by, created_at
        FROM public.catalog_prices ORDER BY product_id, effective_from DESC`,
    currentVatRate(tx),
  ]);

  const byProduct = new Map<string, PriceVersion[]>();
  for (const v of versions) {
    const list = byProduct.get(v.product_id) ?? [];
    list.push(versionOf(v));
    byProduct.set(v.product_id, list);
  }

  return {
    currency: 'ETB',
    vat_rate: fromRateScaled(rate),
    products: products.map((r) => {
      const all = byProduct.get(r.product_id) ?? [];
      const nowMs = now.getTime();
      return {
        ...identity(r),
        is_active: r.is_active,
        current: all.find((v) => Date.parse(v.effective_from) <= nowMs) ?? null,
        // newest first, so the nearest future version is the last one still after now
        scheduled: [...all].reverse().find((v) => Date.parse(v.effective_from) > nowMs) ?? null,
        versions: all,
      };
    }),
  };
}

interface PriceVersionRow {
  price_id: string;
  amount: string;
  effective_from: Date;
  created_by: string | null;
  created_at: Date;
}

const versionOf = (v: PriceVersionRow): PriceVersion => ({
  price_id: v.price_id,
  amount: v.amount,
  effective_from: v.effective_from.toISOString(),
  created_by: v.created_by,
  created_at: v.created_at.toISOString(),
});

// ---------------------------------------------------------------------------------------------------------------------
// Admin writes
// ---------------------------------------------------------------------------------------------------------------------

/** How far back an effective date may be (clock skew between the editor's browser and the server). */
const EFFECTIVE_SKEW_MS = 60_000;

/**
 * Sets a new price for a product: inserts a NEW version (never an update). Default effective moment is now; a later date
 * schedules the change. Refuses an amount equal to the one it would replace (`price_unchanged`), a date in the past, and a
 * date not after the newest existing version (`price_version_out_of_order`, raised by the database).
 */
export async function setPrice(
  tx: Tx,
  actor: Actor,
  input: { productId: string; amount: string; effectiveFrom?: Date },
): Promise<PriceVersion> {
  assertCan(actor, 'catalog.manage');
  const minor = toMinor(input.amount);
  if (minor > MAX_PRICE_MINOR) throw new DomainError('invalid_amount');
  if (input.effectiveFrom !== undefined) {
    const t = input.effectiveFrom.getTime();
    if (!Number.isFinite(t) || t < Date.now() - EFFECTIVE_SKEW_MS) throw new DomainError('invalid_effective_from');
  }

  const product = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM public.catalog_products WHERE id = ${input.productId}::uuid`;
  if (product.length === 0) throw new DomainError('product_not_found');

  const latest = await tx.$queryRaw<{ amount: string }[]>`
    SELECT amount::text AS amount FROM public.catalog_prices WHERE product_id = ${input.productId}::uuid
     ORDER BY effective_from DESC LIMIT 1`;
  if (latest[0] && toMinor(latest[0].amount) === minor) throw new DomainError('price_unchanged');

  const amount = fromMinor(minor);
  const rows =
    input.effectiveFrom === undefined
      ? await tx.$queryRaw<PriceVersionRow[]>`
          INSERT INTO public.catalog_prices (product_id, amount) VALUES (${input.productId}::uuid, ${amount}::numeric)
          RETURNING id AS price_id, amount::text AS amount, effective_from, created_by, created_at`
      : await tx.$queryRaw<PriceVersionRow[]>`
          INSERT INTO public.catalog_prices (product_id, amount, effective_from)
          VALUES (${input.productId}::uuid, ${amount}::numeric, ${input.effectiveFrom})
          RETURNING id AS price_id, amount::text AS amount, effective_from, created_by, created_at`;
  return versionOf(rows[0]!);
}

/**
 * Puts a product on sale or takes it off. Putting it on needs a price in force (`price_not_set`, raised by the database, so a
 * TBD cell can never be sold). Taking it off does not touch its prices or any order that bought it.
 */
export async function setProductActive(tx: Tx, actor: Actor, input: { productId: string; active: boolean }): Promise<{ product_id: string; is_active: boolean }> {
  assertCan(actor, 'catalog.manage');
  const rows = await tx.$queryRaw<{ id: string; is_active: boolean }[]>`
    UPDATE public.catalog_products SET is_active = ${input.active} WHERE id = ${input.productId}::uuid
    RETURNING id, is_active`;
  if (rows.length === 0) throw new DomainError('product_not_found');
  return { product_id: rows[0]!.id, is_active: rows[0]!.is_active };
}
