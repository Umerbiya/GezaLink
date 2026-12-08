/**
 * S4.4: the posting fee in the listing flow, end to end through the real doors as the real roles, rolled back.
 *
 * With `billing_enforce` on and nothing in stock, `submitListing` and `renewListing` open an order and the listing waits in
 * `pending_payment`; Finance's confirmation (`confirmPayment`, SQL `_attach_order_listings`) attaches the slot that order bought and
 * moves the listing to `pending_review` in its own transaction, and queues the `listing.review` job whose body is
 * `onOrderConfirmed` (the checks run after the fee, as the lister). The tests drive that job's body directly, as the lister.
 *
 * What is proved here: the plan (a preview that spends nothing), the order a submit opens, the confirm half, its idempotence, the
 * orders that must not move a listing (a listing that left `pending_payment` first), cancel and expiry (the S4.2 flag defect), the
 * renewal path (new slot, old slot closed out, unchanged content straight to `active`), the reminders (once per expiry date).
 */
import { describe, expect, it, vi } from 'vitest';

import { confirmPayment, fulfilOrder } from '../../billing/orders';
import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { getSubmitPlan } from '../plan';
import { archiveListing, approveListing, cancelSubmission, onOrderConfirmed, rejectListing, renewListing, submitListing } from '../transitions';

// dec-8 M6: every seeded flag row is off, and these tests are about what happens behind the billing gate (`flag-gate.db.test.ts` is the
// one that proves the gate). The evaluator is the only thing replaced; the permission checks and the database are real.
vi.mock('../../admin/flags', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../admin/flags')>()),
  isEnabled: async () => true,
}));

const d = describe.skipIf(!hasDatabase);
const DAY = 86_400_000;

async function setBilling(w: World, enforce: boolean, days = 30): Promise<void> {
  await w.asService();
  await w.rows(
    `INSERT INTO system_configuration (id, billing_enforce, free_window_duration_days, created_at) VALUES (gen_random_uuid()::text, $1, $2, clock_timestamp())`,
    enforce, days,
  );
}

/** Puts a posting fee on sale (price in force, switched on) and returns its product id. Leaves the role as service. */
async function onSale(w: World, code: string, amount = '1150.00'): Promise<string> {
  await w.asService();
  const p = await w.one<{ id: string }>(`SELECT id FROM catalog_products WHERE code = $1`, code);
  await w.rows(`INSERT INTO catalog_prices (product_id, amount) VALUES ($1::uuid, $2::numeric)`, p.id, amount);
  await w.rows(`UPDATE catalog_products SET is_active = true WHERE id = $1::uuid`, p.id);
  return p.id;
}

/** The three residential rent durations on sale: 30 d for 1,150, 60 d for 2,000, 90 d for 2,760. */
async function priceSheet(w: World): Promise<void> {
  await onSale(w, 'posting_fee_rent_residential_30d', '1150.00');
  await onSale(w, 'posting_fee_rent_residential_60d', '2000.00');
  await onSale(w, 'posting_fee_rent_residential_90d', '2760.00');
}

const readyDraft = async (w: World, owner: string, o: Parameters<World['listing']>[1] = {}): Promise<string> => {
  await w.asService();
  return w.listing(owner, { status: 'draft', photos: 3, ...o });
};

const statusOf = async (w: World, id: string): Promise<string> => {
  await w.asService();
  return (await w.one<{ status: string }>(`SELECT status::text FROM listings WHERE id = $1::uuid`, id)).status;
};

const slotRows = async (w: World, owner: string) => {
  await w.asService();
  return w.rows<{ source: string; status: string; duration_days: number; consumed_by_listing_id: string | null }>(
    `SELECT source::text, status::text, duration_days, consumed_by_listing_id FROM entitlements
      WHERE user_id = $1::uuid AND kind = 'listing_slot' ORDER BY created_at, id`, owner,
  );
};

const jobsFor = async (w: World, kind: string, listingId: string) => {
  await w.asService();
  return w.rows<{ payload: Record<string, unknown> }>(
    `SELECT payload FROM job_outbox WHERE kind = $1 AND payload->>'listing_id' = $2 ORDER BY id`, kind, listingId,
  );
};

/** The buyer's receipt is "with Finance": the door the buyer walks, without a file (the storage check is `submitReceipt`'s). */
async function receiptIn(w: World, buyer: string, orderId: string): Promise<void> {
  await w.asUser(buyer);
  await w.rows(`SELECT public._move_order($1::uuid, 'payment_submitted'::"OrderStatus")`, orderId);
}

const expiresInDays = async (w: World, id: string): Promise<number> => {
  await w.asService();
  const r = await w.one<{ expires_at: Date | null }>(`SELECT expires_at FROM listings WHERE id = $1::uuid`, id);
  return Math.round(((r.expires_at as Date).getTime() - Date.now()) / DAY);
};

/** Submits a ready draft with billing on and no stock: the listing is `pending_payment` with an order for `days`. */
async function waiting(w: World, owner: string, days = 60, listingOpts: Parameters<World['listing']>[1] = {}) {
  const id = await readyDraft(w, owner, listingOpts);
  const result = await submitListing(w.tx, await w.asUser(owner), { id, duration_days: days });
  return { id, order: result.order!, result };
}

d('the plan for step 7 (a preview that spends nothing)', () => {
  it('slot: stock covers it, says whose, and the stock is still available afterwards', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const owner = await w.lister();
      const id = await readyDraft(w, owner);
      await w.asService();
      await w.rows(`INSERT INTO entitlements (user_id, kind, duration_days, source) VALUES ($1::uuid, 'listing_slot', 45, 'credit')`, owner);
      const plan = await getSubmitPlan(w.tx, await w.asUser(owner), { id });
      expect(plan).toMatchObject({ kind: 'submit', mode: 'slot', source: 'credit', duration_days: 45, options: [], order: null });
      expect(await slotRows(w, owner)).toMatchObject([{ status: 'available' }]);
    }));

  it('free window: billing off and nothing in stock; the plan mints nothing', () =>
    inWorld(async (w) => {
      await setBilling(w, false, 40);
      const owner = await w.lister();
      const id = await readyDraft(w, owner);
      const plan = await getSubmitPlan(w.tx, await w.asUser(owner), { id });
      expect(plan).toMatchObject({ mode: 'free_window', duration_days: 40, source: null, options: [] });
      expect(await slotRows(w, owner)).toEqual([]);
    }));

  it('payment: a price for each duration on sale, VAT included, cheapest duration first; a rejected listing is a resubmit', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const owner = await w.lister();
      const id = await readyDraft(w, owner);
      const plan = await getSubmitPlan(w.tx, await w.asUser(owner), { id });
      expect(plan.mode).toBe('payment');
      expect(plan.options.map((o) => [o.duration_days, o.total])).toEqual([[30, '1150.00'], [60, '2000.00'], [90, '2760.00']]);
      expect(plan.options[0]).toMatchObject({ currency: 'ETB', vat_amount: '150.00', subtotal: '1000.00' });
      await w.asService();
      const rejected = await w.listing(owner, { status: 'rejected', photos: 3 });
      expect((await getSubmitPlan(w.tx, await w.asUser(owner), { id: rejected })).kind).toBe('resubmit');
    }));

  it('payment with nothing on sale has no options (the screen says so), and a listing of another category sees only its own prices', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await onSale(w, 'posting_fee_sale_commercial_30d', '5000.00');
      const owner = await w.lister();
      const house = await readyDraft(w, owner);
      expect((await getSubmitPlan(w.tx, await w.asUser(owner), { id: house })).options).toEqual([]);
      const shop = await readyDraft(w, owner, { type: 'commercial', purpose: 'sale' });
      const plan = await getSubmitPlan(w.tx, await w.asUser(owner), { id: shop });
      expect(plan.options.map((o) => [o.duration_days, o.total])).toEqual([[30, '5000.00']]);
    }));

  it('awaiting_payment carries the open order; a live listing has no plan; a stranger cannot see one', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const [owner, stranger] = [await w.lister(), await w.lister()];
      const { id, order } = await waiting(w, owner, 30);
      const plan = await getSubmitPlan(w.tx, await w.asUser(owner), { id });
      expect(plan).toMatchObject({ mode: 'awaiting_payment', order: { id: order.id, reference: order.reference, status: 'awaiting_payment' } });
      await w.asService();
      const live = await w.listing(owner, { status: 'active', photos: 3 });
      const actor = await w.asUser(owner);
      expect(await w.refusal(() => getSubmitPlan(w.tx, actor, { id: live }))).toBe('invalid_status');
      const other = await w.asUser(stranger);
      expect(await w.refusal(() => getSubmitPlan(w.tx, other, { id }))).toBe('not_found');
    }));
});

d('submit with billing on and no stock opens an order', () => {
  it('the listing waits in pending_payment, the order is for the chosen duration and targets the listing, and no slot is spent', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const owner = await w.lister();
      const { id, order, result } = await waiting(w, owner, 60);
      expect(result.status).toBe('pending_payment');
      expect(order).toMatchObject({ status: 'awaiting_payment', total: '2000.00', currency: 'ETB' });
      expect(order.reference).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
      expect(await statusOf(w, id)).toBe('pending_payment');
      expect(await slotRows(w, owner)).toEqual([]);
      await w.asService();
      const item = await w.one<{ product_kind: string; target_listing_id: string; meta: { trigger: string; duration_days: number } }>(
        `SELECT product_kind::text, target_listing_id, meta FROM order_items WHERE order_id = $1::uuid`, order.id,
      );
      expect(item).toMatchObject({ product_kind: 'posting_fee', target_listing_id: id, meta: { trigger: 'submit', duration_days: 60 } });
    }));

  it('a missing or unsold duration is refused and the listing stays a draft', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await onSale(w, 'posting_fee_rent_residential_30d');
      const owner = await w.lister();
      const id = await readyDraft(w, owner);
      const lister = await w.asUser(owner);
      expect(await w.refusal(() => submitListing(w.tx, lister, { id }))).toBe('duration_required');
      expect(await w.refusal(() => submitListing(w.tx, lister, { id, duration_days: 90 }))).toBe('invalid_duration');
      expect(await statusOf(w, id)).toBe('draft');
      await w.asUser(owner);
      expect((await submitListing(w.tx, lister, { id, duration_days: 30 })).status).toBe('pending_payment');
    }));

  it('stock beats a payment: with a credit in hand a submit goes straight to review and opens no order', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const owner = await w.lister();
      const id = await readyDraft(w, owner);
      await w.asService();
      await w.rows(`INSERT INTO entitlements (user_id, kind, duration_days, source) VALUES ($1::uuid, 'listing_slot', 30, 'credit')`, owner);
      const result = await submitListing(w.tx, await w.asUser(owner), { id, duration_days: 90 });
      expect(result.status).toBe('pending_review');
      expect(result.order).toBeUndefined();
      await w.asService();
      expect(await w.rows(`SELECT 1 FROM orders WHERE user_id = $1::uuid`, owner)).toEqual([]);
    }));

  it('a rejected listing whose credit was spent elsewhere resubmits into a payment (the new rejected -> pending_payment edge)', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const owner = await w.lister();
      await w.asService();
      const id = await w.listing(owner, { status: 'rejected', photos: 3 });
      const result = await submitListing(w.tx, await w.asUser(owner), { id, duration_days: 30 });
      expect(result.status).toBe('pending_payment');
      await w.asService();
      const item = await w.one<{ meta: { trigger: string } }>(`SELECT meta FROM order_items WHERE order_id = $1::uuid`, result.order!.id);
      expect(item.meta.trigger).toBe('resubmit');
    }));

  it('billing off opens no order even with a price sheet (the free window is unchanged)', () =>
    inWorld(async (w) => {
      await setBilling(w, false, 30);
      await priceSheet(w);
      const owner = await w.lister();
      const id = await readyDraft(w, owner);
      const result = await submitListing(w.tx, await w.asUser(owner), { id });
      expect(result.status).toBe('pending_review');
      expect(result.order).toBeUndefined();
    }));
});

d("Finance's confirmation puts the listing in review, with the slot the order bought", () => {
  it('attaches the slot, moves pending_payment -> pending_review, audits it, and queues the review job', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const [owner, finance] = [await w.lister(), await w.profile('finance')];
      const { id, order } = await waiting(w, owner, 60);
      await receiptIn(w, owner, order.id);
      await confirmPayment(w.tx, await w.asUser(finance), { order_id: order.id });

      expect(await statusOf(w, id)).toBe('pending_review');
      expect(await slotRows(w, owner)).toEqual([{ source: 'order', status: 'consumed', duration_days: 60, consumed_by_listing_id: id }]);
      await w.asService();
      const audit = await w.rows<{ action: string; note: string }>(
        `SELECT action, note FROM audit_logs WHERE entity_type = 'listing' AND entity_id = $1::uuid AND action = 'listing_payment_confirmed'`, id);
      expect(audit).toEqual([{ action: 'listing_payment_confirmed', note: order.reference }]);
      const jobs = await jobsFor(w, 'listing.review', id);
      expect(jobs).toHaveLength(1);
      expect(jobs[0]!.payload).toMatchObject({ listing_id: id, owner_id: owner, order_id: order.id, trigger: 'submit' });
    }));

  it('the review job (onOrderConfirmed, as the lister) runs the six checks; the moderator then approves and the listing is dated by the PAID duration', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const [owner, finance, modId] = [await w.lister(), await w.profile('finance'), await w.profile('moderator')];
      const { id, order } = await waiting(w, owner, 60);
      await receiptIn(w, owner, order.id);
      await confirmPayment(w.tx, await w.asUser(finance), { order_id: order.id });

      await w.asUser(owner);
      const reviewed = await onOrderConfirmed(w.tx, { id, trigger: 'submit' });
      expect(reviewed.checks).toBeDefined();
      expect(reviewed.checks!.pass + reviewed.checks!.warn + reviewed.checks!.fail).toBe(6);
      expect(reviewed.status).toBe('pending_review'); // no trust badge, no plan: the moderator's queue

      await approveListing(w.tx, await w.asUser(modId), { id });
      expect(await expiresInDays(w, id)).toBe(60);
    }));

  it('running the job again does not review twice (a listing that is not in review is handed back as it is)', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const [owner, finance, modId] = [await w.lister(), await w.profile('finance'), await w.profile('moderator')];
      const { id, order } = await waiting(w, owner, 30);
      await receiptIn(w, owner, order.id);
      await confirmPayment(w.tx, await w.asUser(finance), { order_id: order.id });
      await approveListing(w.tx, await w.asUser(modId), { id });
      await w.asUser(owner);
      const again = await onOrderConfirmed(w.tx, { id, trigger: 'submit' });
      expect(again.status).toBe('active');
      expect(again.checks).toBeUndefined();
    }));

  it('a second confirm (a double click) neither mints nor attaches twice', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const [owner, finance] = [await w.lister(), await w.profile('finance')];
      const { id, order } = await waiting(w, owner, 30);
      await receiptIn(w, owner, order.id);
      const actor = await w.asUser(finance);
      await confirmPayment(w.tx, actor, { order_id: order.id });
      await fulfilOrder(w.tx, order.id);
      expect(await slotRows(w, owner)).toHaveLength(1);
      expect(await jobsFor(w, 'listing.review', id)).toHaveLength(1);
    }));

  it('an order whose listing left pending_payment first leaves the slot in stock: it is the buyer\'s, a later submit spends it', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const [owner, finance] = [await w.lister(), await w.profile('finance')];
      const { id, order } = await waiting(w, owner, 30);
      await receiptIn(w, owner, order.id);
      await archiveListing(w.tx, await w.asUser(owner), { id });
      await confirmPayment(w.tx, await w.asUser(finance), { order_id: order.id });
      expect(await statusOf(w, id)).toBe('archived');
      expect(await slotRows(w, owner)).toEqual([{ source: 'order', status: 'available', duration_days: 30, consumed_by_listing_id: null }]);
      expect(await jobsFor(w, 'listing.review', id)).toEqual([]);

      // and it is spent by the next listing, with no payment
      const next = await readyDraft(w, owner);
      expect((await submitListing(w.tx, await w.asUser(owner), { id: next })).status).toBe('pending_review');
    }));

  it('a rejected receipt leaves the listing waiting, and a new receipt then confirmation carries on', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const [owner, finance] = [await w.lister(), await w.profile('finance')];
      const { id, order } = await waiting(w, owner, 30);
      await receiptIn(w, owner, order.id);
      await w.asUser(finance);
      await w.rows(`SELECT public._move_order($1::uuid, 'rejected'::"OrderStatus", 'unreadable_receipt', NULL)`, order.id);
      expect(await statusOf(w, id)).toBe('pending_payment');
      await receiptIn(w, owner, order.id);
      await confirmPayment(w.tx, await w.asUser(finance), { order_id: order.id });
      expect(await statusOf(w, id)).toBe('pending_review');
    }));

  it('the lister cannot confirm their own order (a staff edge), and a refused confirm moves nothing', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const owner = await w.lister();
      const { id, order } = await waiting(w, owner, 30);
      await receiptIn(w, owner, order.id);
      await w.asUser(owner);
      expect(await w.refusal(() => w.rows(`SELECT public._move_order($1::uuid, 'confirmed'::"OrderStatus")`, order.id))).toMatch(/forbidden/);
      expect(await statusOf(w, id)).toBe('pending_payment');
      expect(await slotRows(w, owner)).toEqual([]);
    }));
});

d('cancel and expiry', () => {
  it('cancelSubmission cancels the awaiting order and the listing is a draft again', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const owner = await w.lister();
      const { id, order } = await waiting(w, owner, 30);
      const result = await cancelSubmission(w.tx, await w.asUser(owner), { id });
      expect(result.status).toBe('draft');
      await w.asService();
      expect((await w.one<{ status: string }>(`SELECT status::text FROM orders WHERE id = $1::uuid`, order.id)).status).toBe('cancelled');
    }));

  it('cancelSubmission is payment_under_review once a receipt is with Finance, and the listing stays put', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const owner = await w.lister();
      const { id, order } = await waiting(w, owner, 30);
      await receiptIn(w, owner, order.id);
      const actor = await w.asUser(owner);
      expect(await w.refusal(() => cancelSubmission(w.tx, actor, { id }))).toBe('payment_under_review');
      expect(await statusOf(w, id)).toBe('pending_payment');
    }));

  it('cancelSubmission after a rejected receipt walks away: the listing is a draft, the order stays rejected', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const [owner, finance] = [await w.lister(), await w.profile('finance')];
      const { id, order } = await waiting(w, owner, 30);
      await receiptIn(w, owner, order.id);
      await w.asUser(finance);
      await w.rows(`SELECT public._move_order($1::uuid, 'rejected'::"OrderStatus", 'not_received', NULL)`, order.id);
      expect((await cancelSubmission(w.tx, await w.asUser(owner), { id })).status).toBe('draft');
      await w.asService();
      expect((await w.one<{ status: string }>(`SELECT status::text FROM orders WHERE id = $1::uuid`, order.id)).status).toBe('rejected');
    }));

  it('the order-expiry cron sends the waiting listing back to draft (the S4.2 flag defect: it set the order flag for a listing write)', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const owner = await w.lister();
      const { id, order } = await waiting(w, owner, 30);
      await w.asService();
      await w.rows(`UPDATE orders SET expires_at = now() - interval '1 minute' WHERE id = $1::uuid`, order.id);
      const n = await w.one<{ n: number }>(`SELECT public._expire_orders() AS n`);
      expect(n.n).toBe(1);
      expect(await statusOf(w, id)).toBe('draft');
      expect((await w.one<{ status: string }>(`SELECT status::text FROM orders WHERE id = $1::uuid`, order.id)).status).toBe('expired');
    }));

  it('an expired order does not touch a listing another open order still waits on', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const owner = await w.lister();
      const { id, order } = await waiting(w, owner, 30);
      await receiptIn(w, owner, order.id);
      // a second open order for the same listing (a buyer who paid and also opened another)
      await w.asService();
      const second = await w.one<{ id: string }>(
        `INSERT INTO orders (user_id, reference, subtotal, vat_amount, total, expires_at) VALUES ($1::uuid, 'ZZZZZZ', 1000, 150, 1150, now() - interval '1 minute') RETURNING id`, owner);
      await w.rows(
        `INSERT INTO order_items (order_id, price_id, product_kind, quantity, unit_amount, target_listing_id)
         SELECT $1::uuid, price_id, product_kind, 1, unit_amount, target_listing_id FROM order_items WHERE order_id = $2::uuid`, second.id, order.id);
      await w.rows(`SELECT public._expire_orders()`);
      expect(await statusOf(w, id)).toBe('pending_payment');
    }));
});

d('renewal', () => {
  /** An expired listing whose content a moderator approved, that ran on a 30-day slot. */
  async function expiredListing(w: World, owner: string): Promise<string> {
    await w.asService();
    const id = await w.listing(owner, { status: 'expired', photos: 3 });
    await w.rows(
      `INSERT INTO entitlements (user_id, kind, duration_days, source, status, consumed_by_listing_id, consumed_at)
       VALUES ($1::uuid, 'listing_slot', 30, 'order', 'consumed', $2::uuid, now() - interval '40 days')`, owner, id);
    return id;
  }

  it('a renewal needs a NEW slot: with none in stock it opens an order and waits in pending_payment, the old slot untouched', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const owner = await w.lister();
      const id = await expiredListing(w, owner);
      const result = await renewListing(w.tx, await w.asUser(owner), { id, duration_days: 90 });
      expect(result).toMatchObject({ status: 'pending_payment', order: { total: '2760.00' } });
      expect(await slotRows(w, owner)).toEqual([{ source: 'order', status: 'consumed', duration_days: 30, consumed_by_listing_id: id }]);
      expect((await getSubmitPlan(w.tx, await w.asUser(owner), { id })).mode).toBe('awaiting_payment');
    }));

  it('confirmed and unchanged: the old slot is closed out, the new one attached, and the job publishes it straight back to active, dated by the new slot', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const [owner, finance] = [await w.lister(), await w.profile('finance')];
      const id = await expiredListing(w, owner);
      const { order } = await (async () => ({ order: (await renewListing(w.tx, await w.asUser(owner), { id, duration_days: 90 })).order! }))();
      await receiptIn(w, owner, order.id);
      await confirmPayment(w.tx, await w.asUser(finance), { order_id: order.id });
      expect(await statusOf(w, id)).toBe('pending_review');
      expect((await jobsFor(w, 'listing.review', id))[0]!.payload).toMatchObject({ trigger: 'renew' });

      await w.asUser(owner);
      const done = await onOrderConfirmed(w.tx, { id, trigger: 'renew' });
      expect(done.status).toBe('active');
      expect(done.checks).toBeUndefined(); // no re-review of content a moderator already approved
      expect(await expiresInDays(w, id)).toBe(90);
      expect(await slotRows(w, owner)).toEqual([
        { source: 'order', status: 'expired', duration_days: 30, consumed_by_listing_id: id },
        { source: 'order', status: 'consumed', duration_days: 90, consumed_by_listing_id: id },
      ]);
      await w.asService();
      const audit = await w.rows(`SELECT 1 FROM audit_logs WHERE entity_id = $1::uuid AND action = 'listing_renewed'`, id);
      expect(audit).toHaveLength(1);
    }));

  it('confirmed with CHANGED content: it is reviewed like a first submit, not published unseen', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const [owner, finance] = [await w.lister(), await w.profile('finance')];
      const id = await expiredListing(w, owner);
      await w.asService();
      await w.rows(`UPDATE listings SET description = $2 WHERE id = $1::uuid`, id, 'A completely different description. '.repeat(5));
      const order = (await renewListing(w.tx, await w.asUser(owner), { id, duration_days: 30 })).order!;
      await receiptIn(w, owner, order.id);
      await confirmPayment(w.tx, await w.asUser(finance), { order_id: order.id });
      await w.asUser(owner);
      const done = await onOrderConfirmed(w.tx, { id, trigger: 'renew' });
      expect(done.status).toBe('pending_review');
      expect(done.checks).toBeDefined();
    }));

  it('a renewal with stock in hand opens no order', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const owner = await w.lister();
      const id = await expiredListing(w, owner);
      await w.asService();
      await w.rows(`INSERT INTO entitlements (user_id, kind, duration_days, source) VALUES ($1::uuid, 'listing_slot', 60, 'grant')`, owner);
      const result = await renewListing(w.tx, await w.asUser(owner), { id });
      expect(result.status).toBe('active');
      expect(result.order).toBeUndefined();
    }));

  it('a moderator rejection of a paid listing hands the paid slot back as a credit', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      await priceSheet(w);
      const [owner, finance, modId] = [await w.lister(), await w.profile('finance'), await w.profile('moderator')];
      const { id, order } = await waiting(w, owner, 30);
      await receiptIn(w, owner, order.id);
      await confirmPayment(w.tx, await w.asUser(finance), { order_id: order.id });
      await rejectListing(w.tx, await w.asUser(modId), { id, reason_code: 'poor_photos' });
      expect(await slotRows(w, owner)).toEqual([
        { source: 'order', status: 'revoked', duration_days: 30, consumed_by_listing_id: id },
        { source: 'credit', status: 'available', duration_days: 30, consumed_by_listing_id: null },
      ]);
    }));
});

d('expiry reminders (T-7d and T-1d)', () => {
  const remind = async (w: World, days: number): Promise<number> => {
    await w.asService();
    return (await w.one<{ n: number }>(`SELECT public._remind_listing_expiry($1::int) AS n`, days)).n;
  };
  const expiringNotices = async (w: World, id: string) => {
    await w.asService();
    return w.rows<{ payload: { vars: { days: number; listing_title: string } } }>(
      `SELECT payload FROM job_outbox WHERE kind = 'notification.send' AND payload->>'key' = 'listing.slot_expiring' AND payload->>'entity_id' = $1 ORDER BY id`, id);
  };

  it('7 days: a live listing inside the window is told once, for every live status, and a second run sends nothing', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      await w.asService();
      const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
      const active = await w.listing(owner, { status: 'active', expiresAt: at(6.5 * 24) });
      const paused = await w.listing(owner, { status: 'paused', expiresAt: at(6.5 * 24) });
      const far = await w.listing(owner, { status: 'active', expiresAt: at(20 * 24) });
      const draft = await w.listing(owner, { status: 'draft', expiresAt: at(6.5 * 24) });
      expect(await remind(w, 7)).toBe(2);
      expect(await remind(w, 7)).toBe(0);
      expect((await expiringNotices(w, active))[0]!.payload.vars).toMatchObject({ days: 7 });
      expect(await expiringNotices(w, paused)).toHaveLength(1);
      expect(await expiringNotices(w, far)).toEqual([]);
      expect(await expiringNotices(w, draft)).toEqual([]);
    }));

  it('1 day: the last day is told once; a renewal is a new expiry date and is told again', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      await w.asService();
      const id = await w.listing(owner, { status: 'active', expiresAt: new Date(Date.now() + 12 * 3_600_000).toISOString() });
      expect(await remind(w, 1)).toBe(1);
      expect(await remind(w, 1)).toBe(0);
      await w.rows(`UPDATE listings SET expires_at = now() + interval '10 hours' WHERE id = $1::uuid`, id);
      expect(await remind(w, 1)).toBe(1);
      expect((await expiringNotices(w, id)).map((n) => n.payload.vars.days)).toEqual([1, 1]);
    }));

  it('refuses a window that is not 7 or 1', () =>
    inWorld(async (w) => {
      await w.asService();
      expect(await w.refusal(() => w.rows(`SELECT public._remind_listing_expiry(3)`))).toMatch(/invalid_input/);
    }));
});
