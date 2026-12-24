/**
 * dec-8 M6 (GAP-003): the billing release flags against a real database, as the real roles, every test rolled back.
 *
 * The flags are flipped the way an operator flips them, through `setFlag` -> `_set_feature_flag` as an Admin (so the audience check,
 * the audit trigger and the evaluator's cache reset are all in play), and then each purchase entry point is called as the buyer:
 * with the flag off it refuses `feature_disabled` and writes nothing; with it on it behaves as before. What is not a new purchase
 * stays open with the flag off: reading, cancelling an order, the receipt step, and Finance's confirmation.
 */
import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { setFlag } from '../../admin/flag-admin';
import { resetFlagCache } from '../../admin/flags';
import { applyBoost, getBoostPlan, openBoostOrder } from '../boosts';
import { cancelOrder, checkout, confirmPayment, getOrder, listFinanceQueue, submitReceipt } from '../orders';
import { openPostingOrder, postingPlan } from '../posting-fee';
import { cancelSubscription, ensureRenewalOrder, getPricing, subscribe, upgradeSubscription } from '../subscriptions';

const d = describe.skipIf(!hasDatabase);

const POSTING = 'posting_fee_rent_residential_30d';
const BOOST = 'boost_premium_7d';
type FlagName = 'v2_billing' | 'v2_boosts' | 'v2_subscriptions';

/** Flips a flag as an Admin, through the door the console uses. */
async function flip(w: World, key: FlagName, enabled: boolean): Promise<void> {
  await w.asService();
  const admin = await w.asUser(await w.profile('admin'));
  await setFlag(w.tx, admin, { key, enabled });
  await w.asService();
}

async function allOn(w: World): Promise<void> {
  for (const key of ['v2_billing', 'v2_boosts', 'v2_subscriptions'] as const) await flip(w, key, true);
}

async function sell(w: World, code: string, amount = '1150.00'): Promise<string> {
  await w.asService();
  const p = await w.one<{ id: string }>(`SELECT id FROM catalog_products WHERE code = $1`, code);
  await w.rows(`INSERT INTO catalog_prices (product_id, amount) VALUES ($1::uuid, $2::numeric)`, p.id, amount);
  await w.rows(`UPDATE catalog_products SET is_active = true WHERE id = $1::uuid`, p.id);
  return p.id;
}

async function sellPlan(w: World, code: 'pro'): Promise<string> {
  await w.asService();
  const plan = await w.one<{ id: string }>(
    `UPDATE plans SET listing_quota = 3, monthly_boost_credits = '{"premium":1,"featured":0,"refresh":1}'::jsonb, max_listing_duration_days = 90,
            is_active = true, allowed_account_types = ARRAY['individual','agency']::"AccountType"[]
      WHERE code = $1 RETURNING id`,
    code,
  );
  for (const [period, amount] of [['monthly', '1000.00'], ['yearly', '10000.00']] as const) {
    const p = await w.one<{ id: string }>(`SELECT id FROM catalog_products WHERE code = $1`, `subscription_${code}_${period}`);
    await w.rows(`INSERT INTO catalog_prices (product_id, amount) VALUES ($1::uuid, $2::numeric)`, p.id, amount);
    await w.rows(`UPDATE catalog_products SET is_active = true WHERE id = $1::uuid`, p.id);
  }
  return plan.id;
}

async function lister(w: World): Promise<string> {
  await w.asService();
  const id = await w.lister();
  await w.rows(`UPDATE profiles SET account_type = 'individual'::"AccountType" WHERE id = $1::uuid`, id);
  return id;
}

async function orderCount(w: World, userId: string): Promise<number> {
  await w.asService();
  return Number((await w.one<{ n: string }>(`SELECT count(*)::text AS n FROM orders WHERE user_id = $1::uuid`, userId)).n);
}

d('v2_billing is the kill switch of every purchase', () => {
  it('checkout refuses feature_disabled and writes no order with the flag off, then works once an Admin turns it on', () =>
    inWorld(async (w) => {
      const productId = await sell(w, POSTING);
      const userId = await lister(w);
      await flip(w, 'v2_billing', false);

      const buyer = await w.asUser(userId);
      expect(await w.refusal(() => checkout(w.tx, buyer, { items: [{ product_id: productId }] }))).toBe('feature_disabled');
      expect(await orderCount(w, userId)).toBe(0);

      await flip(w, 'v2_billing', true);
      const again = await w.asUser(userId);
      const order = await checkout(w.tx, again, { items: [{ product_id: productId }] });
      expect(order.status).toBe('awaiting_payment');

      await flip(w, 'v2_billing', false);
      const off = await w.asUser(userId);
      expect(await w.refusal(() => checkout(w.tx, off, { items: [{ product_id: productId }] }))).toBe('feature_disabled');
    }));

  it('an unseeded or off flag fails closed: an absent row sells nothing', () =>
    inWorld(async (w) => {
      const productId = await sell(w, POSTING);
      const userId = await lister(w);
      await w.rows(`DELETE FROM feature_flags WHERE key = 'v2_billing'`);
      resetFlagCache();
      const buyer = await w.asUser(userId);
      expect(await w.refusal(() => checkout(w.tx, buyer, { items: [{ product_id: productId }] }))).toBe('feature_disabled');
    }));

  it('the permission check still comes first: staff and a suspended user get their own refusal, not feature_disabled', () =>
    inWorld(async (w) => {
      const productId = await sell(w, POSTING);
      await flip(w, 'v2_billing', false);
      const admin = await w.asUser(await w.profile('admin'));
      expect(await w.refusal(() => checkout(w.tx, admin, { items: [{ product_id: productId }] }))).toBe('forbidden');
      await w.asService();
      const suspended = await w.asUser(await w.profile('user', { status: 'suspended' }));
      expect(await w.refusal(() => checkout(w.tx, suspended, { items: [{ product_id: productId }] }))).toBe('account_suspended');
    }));

  it('the posting-fee order (billing_enforce on) refuses with the flag off and opens with it on', () =>
    inWorld(async (w) => {
      await sell(w, POSTING);
      const userId = await lister(w);
      const listingId = await w.listing(userId, { status: 'draft', photos: 3 });
      const listing = await w.one<{ id: string; category: string; purpose: string }>(`SELECT id, category::text, purpose::text FROM listings WHERE id = $1::uuid`, listingId);
      const posting = { id: listing.id, category: listing.category, purpose: listing.purpose } as Parameters<typeof openPostingOrder>[2]['listing'];

      await flip(w, 'v2_billing', false);
      const buyer = await w.asUser(userId);
      expect(await w.refusal(() => openPostingOrder(w.tx, buyer, { listing: posting, duration_days: 30, trigger: 'submit' }))).toBe('feature_disabled');

      await flip(w, 'v2_billing', true);
      const on = await w.asUser(userId);
      const code = await w.refusal(() => openPostingOrder(w.tx, on, { listing: posting, duration_days: 30, trigger: 'submit' }));
      expect(code, 'with the flag on the old behaviour returns, whatever it is').not.toBe('feature_disabled');
    }));

  it('what is not a new purchase stays open with the flag off: read, cancel, the receipt step, Finance', () =>
    inWorld(async (w) => {
      const productId = await sell(w, POSTING);
      const userId = await lister(w);
      await flip(w, 'v2_billing', true);
      const buyer = await w.asUser(userId);
      const order = await checkout(w.tx, buyer, { items: [{ product_id: productId }] });
      const second = await checkout(w.tx, buyer, { items: [{ product_id: productId }] });

      await flip(w, 'v2_billing', false);
      const off = await w.asUser(userId);
      expect((await getOrder(w.tx, off, { id: order.id })).id).toBe(order.id);

      // the receipt step is validation here (no storage backend in the test run): the point is that the flag is not what refuses it
      const receipt = await w.refusal(() =>
        submitReceipt(w.tx, off, { order_id: order.id, storage_key: 'x', sha256: 'nope', payer_name: 'A B', paid_at: new Date().toISOString() }),
      );
      expect(receipt).not.toBe('feature_disabled');

      expect((await cancelOrder(w.tx, off, { order_id: second.id })).status).toBe('cancelled');

      // Finance reads the queue and confirms money that was already sent
      await w.asService();
      await w.rows(`SELECT set_config('gezalink.transition', 'order', true)`);
      await w.rows(`UPDATE orders SET status = 'payment_submitted' WHERE id = $1::uuid`, order.id);
      await w.rows(`SELECT set_config('gezalink.transition', '', true)`);
      const finance = await w.asUser(await w.profile('finance'));
      const queue = await listFinanceQueue(w.tx, finance, { status: 'payment_submitted' });
      expect(queue.map((o) => o.order_id)).toContain(order.id);
      expect((await confirmPayment(w.tx, finance, { order_id: order.id })).status).toBe('confirmed');
    }));
});

d('v2_boosts narrows the boost entry points', () => {
  it('applyBoost and openBoostOrder refuse feature_disabled when either flag is off, and behave as before when both are on', () =>
    inWorld(async (w) => {
      const productId = await sell(w, BOOST, '300.00');
      const owner = await lister(w);
      const listingId = await w.listing(owner, { status: 'active', photos: 3 });

      await flip(w, 'v2_billing', true);
      await flip(w, 'v2_boosts', false);
      const a = await w.asUser(owner);
      expect(await w.refusal(() => applyBoost(w.tx, a, { listing_id: listingId, kind: 'premium', duration_days: 7 }))).toBe('feature_disabled');
      expect(await w.refusal(() => openBoostOrder(w.tx, a, { listing_id: listingId, product_id: productId }))).toBe('feature_disabled');

      await flip(w, 'v2_boosts', true);
      await flip(w, 'v2_billing', false);
      const b = await w.asUser(owner);
      expect(await w.refusal(() => applyBoost(w.tx, b, { listing_id: listingId, kind: 'premium', duration_days: 7 }))).toBe('feature_disabled');
      expect(await w.refusal(() => openBoostOrder(w.tx, b, { listing_id: listingId, product_id: productId }))).toBe('feature_disabled');

      await allOn(w);
      const c = await w.asUser(owner);
      // no stock: the old refusal, not the flag's
      expect(await w.refusal(() => applyBoost(w.tx, c, { listing_id: listingId, kind: 'premium', duration_days: 7 }))).toBe('boost_unavailable');
      const order = await openBoostOrder(w.tx, c, { listing_id: listingId, product_id: productId });
      expect(order.status).toBe('awaiting_payment');
    }));

  it('the permission check still comes first: a suspended owner gets account_suspended, not feature_disabled', () =>
    inWorld(async (w) => {
      const owner = await lister(w);
      const listingId = await w.listing(owner, { status: 'active', photos: 3 });
      await flip(w, 'v2_boosts', false);
      await w.asService();
      await w.rows(`UPDATE profiles SET status = 'suspended'::"ProfileStatus" WHERE id = $1::uuid`, owner);
      const suspended = await w.asUser(owner);
      expect(await w.refusal(() => applyBoost(w.tx, suspended, { listing_id: listingId, kind: 'refresh' }))).toBe('account_suspended');
    }));
});

d('v2_subscriptions narrows the plan purchases', () => {
  it('subscribe, renew and upgrade refuse feature_disabled when either flag is off; cancel and downgrade stay open', () =>
    inWorld(async (w) => {
      const pro = await sellPlan(w, 'pro');
      const userId = await lister(w);

      await flip(w, 'v2_billing', true);
      await flip(w, 'v2_subscriptions', false);
      const a = await w.asUser(userId);
      expect(await w.refusal(() => subscribe(w.tx, a, { plan_id: pro, billing_period: 'monthly' }))).toBe('feature_disabled');
      expect(await w.refusal(() => ensureRenewalOrder(w.tx, a))).toBe('feature_disabled');
      expect(await w.refusal(() => upgradeSubscription(w.tx, a, { plan_id: pro }))).toBe('feature_disabled');
      // not a purchase: refused for want of a subscription, not for the flag
      expect(await w.refusal(() => cancelSubscription(w.tx, a, { cancel: true }))).toBe('subscription_not_found');

      await flip(w, 'v2_subscriptions', true);
      await flip(w, 'v2_billing', false);
      const b = await w.asUser(userId);
      expect(await w.refusal(() => subscribe(w.tx, b, { plan_id: pro, billing_period: 'monthly' }))).toBe('feature_disabled');
      expect(await orderCount(w, userId)).toBe(0);

      await allOn(w);
      const c = await w.asUser(userId);
      const order = await subscribe(w.tx, c, { plan_id: pro, billing_period: 'monthly' });
      expect(order.status).toBe('awaiting_payment');
      expect(await w.refusal(() => ensureRenewalOrder(w.tx, c))).toBe('subscription_not_found');
    }));
});

/** The reads follow the same switches as the purchases: what cannot be bought is not priced either. */
d('paid prices are not exposed while their flags are off', () => {
  it('getPricing lists no plan unless v2_billing and v2_subscriptions are both on', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro');
      for (const [billing, subscriptions] of [[false, false], [true, false], [false, true]] as const) {
        await flip(w, 'v2_billing', billing);
        await flip(w, 'v2_subscriptions', subscriptions);
        expect((await getPricing(w.tx)).plans, `billing ${billing}, subscriptions ${subscriptions}`).toEqual([]);
      }
      await allOn(w);
      const pro = (await getPricing(w.tx)).plans.find((p) => p.code === 'pro');
      expect(pro?.prices.monthly?.amount).toBe('1000.00');
    }));

  it('getPricing is evaluated for the caller, so a test-account audience sees the plans and a guest does not', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro');
      const tester = await lister(w);
      await allOn(w);
      const admin = await w.asUser(await w.profile('admin'));
      await setFlag(w.tx, admin, { key: 'v2_billing', enabled: true, audience: { profile_ids: [tester] } });
      await w.asService();

      expect((await getPricing(w.tx, null)).plans).toEqual([]);
      await w.asUser(tester);
      expect((await getPricing(w.tx, tester)).plans.map((p) => p.code)).toContain('pro');
    }));

  it('getBoostPlan offers no price and no stock to spend with either flag off', () =>
    inWorld(async (w) => {
      await sell(w, BOOST, '300.00');
      const owner = await lister(w);
      const listingId = await w.listing(owner, { status: 'active', photos: 3 });
      await w.rows(`INSERT INTO entitlements (user_id, kind, duration_days, source) VALUES ($1::uuid, 'boost_premium', 7, 'credit')`, owner);

      for (const [billing, boosts] of [[false, false], [true, false], [false, true]] as const) {
        await flip(w, 'v2_billing', billing);
        await flip(w, 'v2_boosts', boosts);
        const off = await getBoostPlan(w.tx, await w.asUser(owner), { listing_id: listingId });
        expect({ options: off.options, stock: off.stock }, `billing ${billing}, boosts ${boosts}`).toEqual({ options: [], stock: [] });
      }
      await allOn(w);
      const on = await getBoostPlan(w.tx, await w.asUser(owner), { listing_id: listingId });
      expect(on.options.map((o) => o.total)).toEqual(['300.00']);
      expect(on.stock).toEqual([{ kind: 'premium', duration_days: 7, count: 1 }]);
    }));

  it('the posting-fee step has no price list with v2_billing off', () =>
    inWorld(async (w) => {
      await sell(w, POSTING);
      const userId = await lister(w);
      const listingId = await w.listing(userId, { status: 'draft', photos: 3 });
      const listing = await w.one<{ id: string; category: string; purpose: string }>(`SELECT id, category::text, purpose::text FROM listings WHERE id = $1::uuid`, listingId);
      const posting = { id: listing.id, category: listing.category, purpose: listing.purpose } as Parameters<typeof postingPlan>[2];
      await w.rows(`INSERT INTO system_configuration (id, billing_enforce, created_at) VALUES (gen_random_uuid()::text, true, clock_timestamp())`);

      await flip(w, 'v2_billing', false);
      expect(await postingPlan(w.tx, await w.asUser(userId), posting)).toMatchObject({ preview: { mode: 'payment' }, options: [] });
      await allOn(w);
      expect((await postingPlan(w.tx, await w.asUser(userId), posting)).options.map((o) => o.total)).toEqual(['1150.00']);
    }));
});
