/**
 * S4.4: what the buyer sees after checkout, as the real roles, rolled back: the payment instructions (reference, the active bank
 * accounts, the listing the order is for) and the receipt upload slot (a key minted server-side under `receipts/<order>/`).
 * Allow and deny for the matrix key `payment.submit_receipt`.
 */
import { describe, expect, it, vi } from 'vitest';

import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { checkout } from '../orders';
import { getPaymentInstructions, requestReceiptUpload, type ReceiptDeps } from '../payment';
import { openPostingOrder, postingFeeOptions, previewListingSlot } from '../posting-fee';

// dec-8 M6: every seeded flag row is off, and these tests are about what happens behind the billing gate (`flag-gate.db.test.ts` is the
// one that proves the gate). The evaluator is the only thing replaced; the permission checks and the database are real.
vi.mock('../../admin/flags', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../admin/flags')>()),
  isEnabled: async () => true,
}));

const d = describe.skipIf(!hasDatabase);

const deps: ReceiptDeps = {
  uuid: () => '11111111-2222-4333-8444-555555555555',
  presignPut: async (key, type, ttl) => `https://r2.test/${key}?type=${encodeURIComponent(type)}&ttl=${ttl}`,
};

async function onSale(w: World, code: string, amount = '1150.00'): Promise<string> {
  await w.asService();
  const p = await w.one<{ id: string }>(`SELECT id FROM catalog_products WHERE code = $1`, code);
  await w.rows(`INSERT INTO catalog_prices (product_id, amount) VALUES ($1::uuid, $2::numeric)`, p.id, amount);
  await w.rows(`UPDATE catalog_products SET is_active = true WHERE id = $1::uuid`, p.id);
  return p.id;
}

async function orderFor(w: World, owner: string): Promise<{ order: string; listing: string }> {
  const product = await onSale(w, 'posting_fee_rent_residential_30d');
  await w.asService();
  const listing = await w.listing(owner, { status: 'draft', photos: 3 });
  const actor = await w.asUser(owner);
  const order = await checkout(w.tx, actor, { items: [{ product_id: product, target_listing_id: listing, meta: { trigger: 'submit' } }] });
  return { order: order.id, listing };
}

async function bank(w: World, name: string, active: boolean, sort: number): Promise<void> {
  await w.asService();
  await w.rows(
    `INSERT INTO company_bank_accounts (bank_name, account_name, account_number, kind, is_active, sort_order)
     VALUES ($1, 'Gezalink PLC', $2, 'bank', $3, $4)`, name, `1000${sort}`, active, sort);
}

d('getPaymentInstructions', () => {
  it('gives the reference, the ACTIVE accounts in sort order, and the listing the order is for', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      await bank(w, 'Bank B', true, 2);
      await bank(w, 'Bank A', true, 1);
      await bank(w, 'Bank Closed', false, 0);
      const { order, listing } = await orderFor(w, owner);
      const instructions = await getPaymentInstructions(w.tx, await w.asUser(owner), { id: order });
      expect(instructions.reference).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
      expect(instructions.reference).toBe(instructions.order.reference);
      expect(instructions.accounts.map((a) => a.bank_name)).toEqual(['Bank A', 'Bank B']);
      expect(instructions.listing).toMatchObject({ id: listing, status: 'draft' });
      expect(instructions.receipt_uploaded).toBe(false);
    }));

  it("is the buyer's alone: a stranger's id reads back nothing", () =>
    inWorld(async (w) => {
      const [owner, stranger] = [await w.lister(), await w.lister()];
      const { order } = await orderFor(w, owner);
      const actor = await w.asUser(stranger);
      expect(await w.refusal(() => getPaymentInstructions(w.tx, actor, { id: order }))).toBe('order_not_found');
    }));
});

d('requestReceiptUpload', () => {
  it('mints the key under receipts/<order>/ and signs exactly that key (allow)', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const { order } = await orderFor(w, owner);
      const slot = await requestReceiptUpload(w.tx, await w.asUser(owner), { order_id: order, content_type: 'image/png', size_bytes: 1_000_000 }, deps);
      expect(slot.key).toBe(`receipts/${order}/11111111-2222-4333-8444-555555555555.png`);
      expect(slot.upload_url).toContain(slot.key);
      expect(slot.expires_in).toBe(300);
    }));

  it('refuses a stranger, a suspended buyer, staff, another file type, a file over 8 MB, an empty file and an order that no longer takes a receipt (deny)', () =>
    inWorld(async (w) => {
      const [owner, stranger, finance] = [await w.lister(), await w.lister(), await w.profile('finance')];
      const { order } = await orderFor(w, owner);
      const input = { order_id: order, content_type: 'image/jpeg', size_bytes: 500 };
      const ask = (patch: Partial<typeof input> = {}) => requestReceiptUpload(w.tx, actorNow, { ...input, ...patch }, deps);

      let actorNow = await w.asUser(stranger);
      expect(await w.refusal(() => ask())).toBe('order_not_found');
      actorNow = await w.asUser(finance);
      expect(await w.refusal(() => ask())).toBe('order_not_found'); // staff read only their own orders; confirmation is not an upload
      actorNow = await w.asUser(owner);
      expect(await w.refusal(() => ask({ content_type: 'image/gif' }))).toBe('unsupported_format');
      expect(await w.refusal(() => ask({ size_bytes: 8 * 1024 * 1024 + 1 }))).toBe('file_too_large');
      expect(await w.refusal(() => ask({ size_bytes: 0 }))).toBe('file_too_large');

      await w.asService();
      await w.rows(`UPDATE profiles SET status = 'suspended' WHERE id = $1::uuid`, owner);
      actorNow = await w.asUser(owner);
      expect(await w.refusal(() => ask())).toBe('account_suspended');
      await w.asService();
      await w.rows(`UPDATE profiles SET status = 'active' WHERE id = $1::uuid`, owner);

      // an order that is cancelled takes no receipt
      actorNow = await w.asUser(owner);
      await w.rows(`SELECT public._move_order($1::uuid, 'cancelled'::"OrderStatus")`, order);
      expect(await w.refusal(() => ask())).toBe('invalid_status');
    }));
});

d('the posting-fee helpers', () => {
  it('postingFeeOptions lists only what is on sale for the category and purpose; openPostingOrder refuses the rest', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      await onSale(w, 'posting_fee_rent_residential_30d', '1000.00');
      await w.asService();
      const listing = await w.listing(owner, { status: 'draft', photos: 3 });
      const actor = await w.asUser(owner);
      const options = await postingFeeOptions(w.tx, { category: 'residential', purpose: 'rent' });
      expect(options.map((o) => o.duration_days)).toEqual([30]);
      expect(await postingFeeOptions(w.tx, { category: 'land', purpose: 'sale' })).toEqual([]);

      const ref = { id: listing, category: 'residential', purpose: 'rent' } as const;
      expect(await w.refusal(() => openPostingOrder(w.tx, actor, { listing: ref, duration_days: undefined, trigger: 'submit' }))).toBe('duration_required');
      expect(await w.refusal(() => openPostingOrder(w.tx, actor, { listing: ref, duration_days: 60, trigger: 'submit' }))).toBe('invalid_duration');
      expect(await w.refusal(() => openPostingOrder(w.tx, actor, { listing: { ...ref, category: 'land', purpose: 'sale' }, duration_days: 30, trigger: 'submit' }))).toBe('posting_fee_unavailable');
      const order = await openPostingOrder(w.tx, actor, { listing: ref, duration_days: 30, trigger: 'submit' });
      expect(order.total).toBe('1000.00');
      expect(order.items[0]).toMatchObject({ target_listing_id: listing, meta: { trigger: 'submit', duration_days: 30 } });
    }));

  it("previewListingSlot is the pick consumeListingSlot makes, and answers for a listing that is not the caller's with not_found", () =>
    inWorld(async (w) => {
      const [owner, stranger] = [await w.lister(), await w.lister()];
      await w.asService();
      const listing = await w.listing(owner, { status: 'draft', photos: 3 });
      await w.rows(`INSERT INTO entitlements (user_id, kind, duration_days, source, valid_until) VALUES ($1::uuid, 'listing_slot', 90, 'order', now() + interval '10 days')`, owner);
      await w.rows(`INSERT INTO entitlements (user_id, kind, duration_days, source, valid_until) VALUES ($1::uuid, 'listing_slot', 30, 'order', now() + interval '2 days')`, owner);
      await w.asUser(owner);
      // the row that runs out first goes first, as in S4.3
      expect(await previewListingSlot(w.tx, listing)).toMatchObject({ mode: 'slot', source: 'order', duration_days: 30 });
      await w.asUser(stranger);
      expect(await w.refusal(() => previewListingSlot(w.tx, listing))).toMatch(/not_found|forbidden/);
    }));
});
