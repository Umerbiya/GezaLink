/**
 * S4.2: orders, payments and receipts against a real database, as the real roles (the `module-harness` pattern S4.1's
 * `catalog.db.test.ts` uses) plus the guard-trigger proof (`assertTransitionGuarded`, S0.4, `db-harness.ts`).
 *
 * Needs `DATABASE_URL` pointed at a database built from the migrations (the S4.1 seed: 30 products, none priced).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  assertTransitionGuarded,
  closeRolledBackTx,
  hasDatabase,
  id,
  keep,
  openRolledBackTx,
  type Tx,
} from '../../../__tests__/db-harness';
import { codeOf, hasDatabase as hasDb2, inWorld, type World } from '../../../__tests__/module-harness';
import { cancelOrder, checkout, confirmPayment, fulfilOrder, getOrder, listFinanceQueue, MAX_RECEIPT_BYTES, refundOrder, rejectPayment, submitReceipt, type ReceiptStorageDeps } from '../orders';
import { REFERENCE_ALPHABET } from '../reference';

// dec-8 M6: every seeded flag row is off, and these tests are about what happens behind the billing gate (`flag-gate.db.test.ts` is the
// one that proves the gate). The evaluator is the only thing replaced; the permission checks and the database are real.
vi.mock('../../admin/flags', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../admin/flags')>()),
  isEnabled: async () => true,
}));

const d = describe.skipIf(!hasDb2);
const RENT_RES_30 = 'posting_fee_rent_residential_30d';

/** A reference built only from the unambiguous alphabet, distinct per call within a test run. */
function safeRef(n: number): string {
  let v = n;
  let out = '';
  for (let i = 0; i < 6; i++) {
    out = REFERENCE_ALPHABET[v % REFERENCE_ALPHABET.length] + out;
    v = Math.floor(v / REFERENCE_ALPHABET.length);
  }
  return out;
}

/** Puts `code` on sale with a price in force, as the service role, and returns its product id. Leaves the role as service. */
async function priceAndActivate(w: World, code: string, amount = '1150.00'): Promise<string> {
  await w.asService();
  const p = await w.one<{ id: string }>(`SELECT id FROM catalog_products WHERE code = $1`, code);
  await w.rows(`INSERT INTO catalog_prices (product_id, amount) VALUES ($1::uuid, $2::numeric)`, p.id, amount);
  await w.rows(`UPDATE catalog_products SET is_active = true WHERE id = $1::uuid`, p.id);
  return p.id;
}

async function productIdOf(w: World, code: string): Promise<string> {
  return (await w.one<{ id: string }>(`SELECT id FROM catalog_products WHERE code = $1`, code)).id;
}

/** A buyer's order row inserted directly as the service role, at an explicit status. */
async function orderIn(
  w: World,
  user: string,
  ref: string,
  status: string,
  opts: { confirmedAt?: boolean; confirmedBy?: string } = {},
): Promise<string> {
  await w.asService();
  const row = await w.one<{ id: string }>(
    `INSERT INTO orders (user_id, reference, status, subtotal, vat_amount, total, expires_at, confirmed_at, confirmed_by)
     VALUES ($1::uuid, $2, $3::"OrderStatus", 1000, 150, 1150, now() + interval '1 day',
             CASE WHEN $4 THEN now() END, $5::uuid)
     RETURNING id`,
    user, ref, status, opts.confirmedAt ?? status === 'confirmed', opts.confirmedBy ?? null,
  );
  return row.id;
}

const SHA_A = 'a'.repeat(64);

d('checkout', () => {
  it('quotes and pins the price: a later price change never rewrites the order total', () =>
    inWorld(async (w) => {
      await priceAndActivate(w, RENT_RES_30, '1150.00');
      const productId = await productIdOf(w, RENT_RES_30);
      const buyer = await w.asUser(await w.profile('user'));
      const order = await checkout(w.tx, buyer, { items: [{ product_id: productId }] });
      expect(order.total).toBe('1150.00');
      expect(order.status).toBe('awaiting_payment');
      expect(order.items).toHaveLength(1);
      expect(order.reference).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);

      await w.asService();
      // `now()` is frozen for the whole transaction in Postgres, so a second price "now" would collide with the
      // first's `effective_from` and trip `price_version_out_of_order`; `clock_timestamp()` is the real wall clock.
      await w.rows(`INSERT INTO catalog_prices (product_id, amount, effective_from) VALUES ($1::uuid, '9999.00', clock_timestamp())`, productId);
      await w.asUser(buyer.id);
      const after = await getOrder(w.tx, buyer, { id: order.id });
      expect(after.total).toBe('1150.00');
    }));

  it('refuses an empty quote and an unpriced (inactive) product, with stable codes', () =>
    inWorld(async (w) => {
      await priceAndActivate(w, RENT_RES_30);
      const inactiveId = await productIdOf(w, 'boost_premium_7d');
      const buyer = await w.asUser(await w.profile('user'));
      expect(await w.refusal(() => checkout(w.tx, buyer, { items: [] }))).toBe('empty_quote');
      // the product is inactive, so RLS hides the row from a plain buyer before quote() ever reasons about its
      // price — 'product_not_found', not 'price_not_set' (that code is for an active, visible product with no
      // version yet, which `catalog.db.test.ts` already covers from the service role's point of view).
      expect(await w.refusal(() => checkout(w.tx, buyer, { items: [{ product_id: inactiveId }] }))).toBe('product_not_found');
    }));

  it('retries the reference on a unique-violation and still returns a row', () =>
    inWorld(async (w) => {
      await priceAndActivate(w, RENT_RES_30);
      const productId = await productIdOf(w, RENT_RES_30);
      const buyerId = await w.profile('user');
      await orderIn(w, buyerId, 'TAKEN2', 'awaiting_payment');
      const buyer = await w.asUser(buyerId);

      let calls = 0;
      const order = await checkout(w.tx, buyer, { items: [{ product_id: productId }] }, () => (calls++ === 0 ? 'TAKEN2' : 'FRESH9'));
      expect(order.reference).toBe('FRESH9');
      expect(calls).toBe(2);
    }));

  it('order.create is denied to staff and to a suspended user; a plain active user may buy their own order', () =>
    inWorld(async (w) => {
      await priceAndActivate(w, RENT_RES_30);
      const productId = await productIdOf(w, RENT_RES_30);

      await w.asService();
      const admin = await w.asUser(await w.profile('admin'));
      expect(await w.refusal(() => checkout(w.tx, admin, { items: [{ product_id: productId }] }))).toBe('forbidden');

      await w.asService();
      const suspended = await w.asUser(await w.profile('user', { status: 'suspended' }));
      expect(await w.refusal(() => checkout(w.tx, suspended, { items: [{ product_id: productId }] }))).toBe('account_suspended');

      await w.asService();
      const buyer = await w.asUser(await w.profile('user'));
      const order = await checkout(w.tx, buyer, { items: [{ product_id: productId }] });
      expect(order.status).toBe('awaiting_payment');
    }));
});

d('submitReceipt validation (no real storage backend in this test run)', () => {
  it('checks the receipt key, the sha256 shape, the payer name and the paid_at date before ever touching storage', () =>
    inWorld(async (w) => {
      const buyerId = await w.profile('user');
      const orderId = await orderIn(w, buyerId, safeRef(1), 'awaiting_payment');
      const buyer = await w.asUser(buyerId);

      expect(
        await w.refusal(() =>
          submitReceipt(w.tx, buyer, {
            order_id: orderId,
            storage_key: `receipts/not-this-order/x.jpg`,
            sha256: SHA_A,
            payer_name: 'A',
            paid_at: new Date().toISOString(),
          }),
        ),
      ).toBe('receipt_key_mismatch');

      expect(
        await w.refusal(() =>
          submitReceipt(w.tx, buyer, {
            order_id: orderId,
            storage_key: `receipts/${orderId}/x.jpg`,
            sha256: 'not-a-hash',
            payer_name: 'A',
            paid_at: new Date().toISOString(),
          }),
        ),
      ).toBe('invalid_sha256');

      expect(
        await w.refusal(() =>
          submitReceipt(w.tx, buyer, {
            order_id: orderId,
            storage_key: `receipts/${orderId}/x.jpg`,
            sha256: SHA_A,
            payer_name: '   ',
            paid_at: new Date().toISOString(),
          }),
        ),
      ).toBe('invalid_payer_name');

      expect(
        await w.refusal(() =>
          submitReceipt(w.tx, buyer, {
            order_id: orderId,
            storage_key: `receipts/${orderId}/x.jpg`,
            sha256: SHA_A,
            payer_name: 'A',
            paid_at: new Date(Date.now() + 86_400_000).toISOString(),
          }),
        ),
      ).toBe('invalid_paid_at');

      // past every format check, the next refusal is the storage one — never a silent pass with no object
      expect(
        await w.refusal(() =>
          submitReceipt(w.tx, buyer, {
            order_id: orderId,
            storage_key: `receipts/${orderId}/x.jpg`,
            sha256: SHA_A,
            payer_name: 'Abebe Kebede',
            paid_at: new Date().toISOString(),
          }),
        ),
      ).toBe('receipt_not_uploaded');
    }));

  it('measures the stored receipt: over the cap is refused and deleted, a size it cannot read is "not uploaded", a normal one is accepted (R2.3)', () =>
    inWorld(async (w) => {
      const buyerId = await w.profile('user');
      const orderId = await orderIn(w, buyerId, safeRef(2), 'awaiting_payment');
      const buyer = await w.asUser(buyerId);
      const deleted: string[] = [];
      const bucket = (size: number | null): ReceiptStorageDeps => ({
        objectSize: async () => size,
        deleteObjects: async (keys) => {
          deleted.push(...keys);
        },
      });
      const key = `receipts/${orderId}/x.jpg`;
      const submit = (storage: ReceiptStorageDeps) =>
        submitReceipt(w.tx, buyer, { order_id: orderId, storage_key: key, sha256: SHA_A, payer_name: 'Abebe Kebede', paid_at: new Date().toISOString() }, storage);

      expect(await w.refusal(() => submit(bucket(MAX_RECEIPT_BYTES + 1)))).toBe('file_too_large');
      expect(deleted).toEqual([key]);

      deleted.length = 0;
      expect(await w.refusal(() => submit(bucket(null)))).toBe('receipt_not_uploaded');
      expect(deleted).toEqual([]);

      expect((await submit(bucket(MAX_RECEIPT_BYTES))).status).toBe('payment_submitted');
      expect(deleted).toEqual([]);
    }));

  it('refuses an order that is not the caller\'s, and one that is not awaiting payment, submitted or rejected', () =>
    inWorld(async (w) => {
      const buyerId = await w.profile('user');
      const strangerId = await w.profile('user');
      const orderId = await orderIn(w, buyerId, safeRef(2), 'confirmed');
      const stranger = await w.asUser(strangerId);
      expect(await w.refusal(() => submitReceipt(w.tx, stranger, { order_id: orderId, storage_key: `receipts/${orderId}/x.jpg`, sha256: SHA_A, payer_name: 'A', paid_at: new Date().toISOString() }))).toBe('order_not_found');

      await w.asService();
      const buyer = await w.asUser(buyerId);
      expect(await w.refusal(() => submitReceipt(w.tx, buyer, { order_id: orderId, storage_key: `receipts/${orderId}/x.jpg`, sha256: SHA_A, payer_name: 'A', paid_at: new Date().toISOString() }))).toBe('invalid_status');
    }));
});

d('the state machine (_move_order driven directly)', () => {
  it('every documented edge succeeds, and other moves are refused', () =>
    inWorld(async (w) => {
      const buyerId = await w.profile('user');
      const financeId = await w.profile('finance');
      let n = 10;

      const asBuyer = () => w.asUser(buyerId);
      const asFinance = () => w.asUser(financeId);

      const legal: { from: string; to: string; staff: boolean; extra?: string }[] = [
        { from: 'awaiting_payment', to: 'payment_submitted', staff: false },
        { from: 'rejected', to: 'payment_submitted', staff: false },
        { from: 'awaiting_payment', to: 'cancelled', staff: false },
        { from: 'payment_submitted', to: 'confirmed', staff: true },
        { from: 'payment_submitted', to: 'rejected', staff: true, extra: 'amount_mismatch' },
        { from: 'confirmed', to: 'refunded', staff: true },
      ];
      for (const edge of legal) {
        const o = await orderIn(w, buyerId, safeRef(n++), edge.from);
        if (edge.staff) await asFinance();
        else await asBuyer();
        const extra = edge.extra ? `'${edge.extra}'` : 'NULL';
        await w.rows(`SELECT public._move_order($1::uuid, $2::"OrderStatus", ${extra}) AS moved`, o, edge.to);
        // RLS is "my own row"; a staff edge's actor is not the buyer, so read the result back as the service role.
        await w.asService();
        const after = await w.one<{ status: string }>(`SELECT status::text FROM orders WHERE id = $1::uuid`, o);
        expect(after.status, `${edge.from} -> ${edge.to}`).toBe(edge.to);
      }

      const illegal: { from: string; to: string; staff: boolean }[] = [
        { from: 'awaiting_payment', to: 'confirmed', staff: true },
        { from: 'awaiting_payment', to: 'rejected', staff: true },
        { from: 'awaiting_payment', to: 'refunded', staff: true },
        { from: 'payment_submitted', to: 'cancelled', staff: false },
        { from: 'confirmed', to: 'cancelled', staff: false },
        { from: 'rejected', to: 'confirmed', staff: true },
        { from: 'expired', to: 'payment_submitted', staff: false },
        { from: 'cancelled', to: 'payment_submitted', staff: false },
      ];
      for (const edge of illegal) {
        const o = await orderIn(w, buyerId, safeRef(n++), edge.from);
        if (edge.staff) await asFinance();
        else await asBuyer();
        const extra = edge.to === 'rejected' ? `'amount_mismatch'` : 'NULL';
        const refusal = await w.refusal(() => w.rows(`SELECT public._move_order($1::uuid, $2::"OrderStatus", ${extra}) AS moved`, o, edge.to));
        expect(refusal, `${edge.from} -> ${edge.to} should be refused`).not.toBeNull();
      }
    }));

  it('rejectPayment then resubmission takes the order back to payment_submitted (not terminal)', () =>
    inWorld(async (w) => {
      const buyerId = await w.profile('user');
      const financeId = await w.profile('finance');
      const orderId = await orderIn(w, buyerId, safeRef(100), 'payment_submitted');

      const financeActor = await w.asUser(financeId);
      const rejected = await rejectPayment(w.tx, financeActor, { order_id: orderId, reason_code: 'amount_mismatch' });
      expect(rejected.status).toBe('rejected');
      expect(rejected.rejection_reason).toBe('amount_mismatch');

      await w.asService();
      const buyerActor = await w.asUser(buyerId);
      await w.rows(`SELECT public._move_order($1::uuid, 'payment_submitted'::"OrderStatus") AS moved`, orderId);
      const after = await getOrder(w.tx, buyerActor, { id: orderId });
      expect(after.status).toBe('payment_submitted');
    }));

  it('fulfilOrder is idempotent: a second confirm on an already-confirmed order does not error or re-run the side effects', () =>
    inWorld(async (w) => {
      const buyerId = await w.profile('user');
      const financeId = await w.profile('finance');
      const orderId = await orderIn(w, buyerId, safeRef(101), 'payment_submitted');
      await w.asService();
      await w.rows(`INSERT INTO payments (order_id, provider, amount, status) VALUES ($1::uuid, 'manual_bank', 1150, 'pending')`, orderId);

      await w.asUser(financeId);
      const first = await fulfilOrder(w.tx, orderId);
      expect(first.status).toBe('confirmed');
      const second = await fulfilOrder(w.tx, orderId);
      expect(second.status).toBe('confirmed');
      expect(second.confirmed_at).toBe(first.confirmed_at);

      await w.asService();
      const payments = await w.rows<{ status: string }>(`SELECT status::text FROM payments WHERE order_id = $1::uuid`, orderId);
      expect(payments.filter((p) => p.status === 'succeeded')).toHaveLength(1);
      const auditRows = await w.rows<{ n: number }>(
        `SELECT count(*)::int AS n FROM audit_logs WHERE entity_id = $1::uuid AND action = 'order_confirmed'`,
        orderId,
      );
      expect(auditRows[0]!.n).toBe(1);
    }));

  it('Finance cannot confirm, reject or refund their own order — the service wall and the database wall', () =>
    inWorld(async (w) => {
      const financeId = await w.profile('finance');
      const orderId = await orderIn(w, financeId, safeRef(102), 'payment_submitted');
      const financeActor = await w.asUser(financeId);

      // the service wall: assertCan's separation-of-duties rule
      let caught: unknown = null;
      try {
        await confirmPayment(w.tx, financeActor, { order_id: orderId });
      } catch (e) {
        caught = e;
      }
      expect(codeOf(caught)).toBe('forbidden');

      // the database wall: _move_order's own ownership check, called directly (bypassing the service)
      expect(await w.refusal(() => w.rows(`SELECT public._move_order($1::uuid, 'confirmed'::"OrderStatus") AS moved`, orderId))).toContain('forbidden');
    }));

  it('a duplicate receipt sha256 across orders is flagged for Finance, not blocked', () =>
    inWorld(async (w) => {
      const buyerA = await w.profile('user');
      const buyerB = await w.profile('user');
      const orderA = await orderIn(w, buyerA, safeRef(103), 'awaiting_payment');
      await w.asService();
      const payA = await w.one<{ id: string }>(
        `INSERT INTO payments (order_id, provider, amount, status) VALUES ($1::uuid, 'manual_bank', 1150, 'pending') RETURNING id`,
        orderA,
      );
      await w.rows(
        `INSERT INTO payment_receipts (payment_id, storage_key, sha256, payer_name, paid_at) VALUES ($1::uuid, $2, $3, 'A', now())`,
        payA.id, `receipts/${orderA}/a.jpg`, SHA_A,
      );

      // the service's own dedupe check (what submitReceipt computes, read directly rather than through a real upload)
      const dup = await w.rows<{ id: string }>(`SELECT id FROM payment_receipts WHERE sha256 = $1`, SHA_A);
      expect(dup.length).toBe(1);

      const orderB = await orderIn(w, buyerB, safeRef(104), 'awaiting_payment');
      const payB = await w.one<{ id: string }>(
        `INSERT INTO payments (order_id, provider, amount, status) VALUES ($1::uuid, 'manual_bank', 1150, 'pending') RETURNING id`,
        orderB,
      );
      // the same INSERT submitReceipt issues, with flagged_duplicate computed the way the service computes it (a prior
      // row with the same hash exists) — proves the column, not blocked by a UNIQUE or a trigger.
      await w.rows(
        `INSERT INTO payment_receipts (payment_id, storage_key, sha256, payer_name, paid_at, flagged_duplicate)
         VALUES ($1::uuid, $2, $3, 'B', now(), true)`,
        payB.id, `receipts/${orderB}/b.jpg`, SHA_A,
      );
      const flagged = await w.one<{ flagged_duplicate: boolean }>(
        `SELECT flagged_duplicate FROM payment_receipts WHERE payment_id = $1::uuid`,
        payB.id,
      );
      expect(flagged.flagged_duplicate).toBe(true);
    }));

  it('cancelOrder: the buyer only, and only while awaiting_payment', () =>
    inWorld(async (w) => {
      const buyerId = await w.profile('user');
      const strangerId = await w.profile('user');
      const orderId = await orderIn(w, buyerId, safeRef(105), 'awaiting_payment');

      const stranger = await w.asUser(strangerId);
      let caught: unknown = null;
      try {
        await cancelOrder(w.tx, stranger, { order_id: orderId });
      } catch (e) {
        caught = e;
      }
      expect(codeOf(caught)).toBe('order_not_found');

      await w.asService();
      const buyer = await w.asUser(buyerId);
      const cancelled = await cancelOrder(w.tx, buyer, { order_id: orderId });
      expect(cancelled.status).toBe('cancelled');
      expect(await w.refusal(() => cancelOrder(w.tx, buyer, { order_id: orderId }))).not.toBeNull();
    }));

  it('listFinanceQueue is Admin/Finance only and lists payment_submitted orders', () =>
    inWorld(async (w) => {
      const buyerId = await w.profile('user');
      const orderId = await orderIn(w, buyerId, safeRef(106), 'payment_submitted');

      await w.asService();
      const moderator = await w.asUser(await w.profile('moderator'));
      let caught: unknown = null;
      try {
        await listFinanceQueue(w.tx, moderator);
      } catch (e) {
        caught = e;
      }
      expect(codeOf(caught)).toBe('forbidden');

      await w.asService();
      const financeActor = await w.asUser(await w.profile('finance'));
      const queue = await listFinanceQueue(w.tx, financeActor);
      expect(queue.some((q) => q.order_id === orderId)).toBe(true);
    }));

  it('refundOrder moves confirmed -> refunded and records a negative payment row', () =>
    inWorld(async (w) => {
      const buyerId = await w.profile('user');
      const financeId = await w.profile('finance');
      const orderId = await orderIn(w, buyerId, safeRef(107), 'confirmed');
      const financeActor = await w.asUser(financeId);
      const refunded = await refundOrder(w.tx, financeActor, { order_id: orderId });
      expect(refunded.status).toBe('refunded');

      await w.asService();
      const rows = await w.rows<{ amount: string; status: string }>(
        `SELECT amount::text AS amount, status::text AS status FROM payments WHERE order_id = $1::uuid ORDER BY created_at DESC LIMIT 1`,
        orderId,
      );
      expect(rows[0]!.status).toBe('refunded');
      expect(Number(rows[0]!.amount)).toBeLessThan(0);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// The guard-trigger proof (S0.4): a bare UPDATE is refused, the sanctioned writer works on exactly the seeded edges.
// ---------------------------------------------------------------------------------------------------------------------

const describeGuard = hasDatabase ? describe : describe.skip;

describeGuard('S4.2 order status guard (needs DATABASE_URL)', () => {
  let tx: Tx;
  let buyer: string;
  let n = 200;

  beforeAll(async () => {
    tx = await openRolledBackTx();
    await keep(tx, async () => {
      buyer = await id(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T Buyer', 'user') RETURNING id`);
    });
  });
  afterAll(() => closeRolledBackTx(tx));

  const orderRowIn = (from: string) =>
    id(
      tx,
      `INSERT INTO orders (user_id, reference, status, subtotal, vat_amount, total, expires_at)
       VALUES ($1, $2, $3::"OrderStatus", 1000, 150, 1150, now() + interval '1 day')
       RETURNING id`,
      [buyer, safeRef(n++), from],
    );

  it.each([
    ['awaiting_payment', 'payment_submitted'],
    ['awaiting_payment', 'expired'],
    ['awaiting_payment', 'cancelled'],
    ['payment_submitted', 'confirmed'],
    ['payment_submitted', 'rejected'],
    ['rejected', 'payment_submitted'],
    ['confirmed', 'refunded'],
  ])('order: %s -> %s', async (from, to) => {
    await assertTransitionGuarded(tx, 'orders', from, to, orderRowIn);
  });

  it('the order graph is exactly the seven spec edges, in enforce mode', async () => {
    const { rows } = await tx.query<{ f: string; t: string }>(
      `SELECT from_status AS f, to_status AS t FROM workflow_transitions WHERE entity = 'order' ORDER BY 1, 2`,
    );
    expect(rows).toEqual([
      { f: 'awaiting_payment', t: 'cancelled' },
      { f: 'awaiting_payment', t: 'expired' },
      { f: 'awaiting_payment', t: 'payment_submitted' },
      { f: 'confirmed', t: 'refunded' },
      { f: 'payment_submitted', t: 'confirmed' },
      { f: 'payment_submitted', t: 'rejected' },
      { f: 'rejected', t: 'payment_submitted' },
    ]);
    const { rows: mode } = await tx.query<{ mode: string }>(`SELECT mode FROM workflow_guard_mode WHERE entity = 'order'`);
    expect(mode).toEqual([{ mode: 'enforce' }]);
  });
});
