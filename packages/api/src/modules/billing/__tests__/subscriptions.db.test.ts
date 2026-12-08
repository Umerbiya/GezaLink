/**
 * S4.6: subscriptions against a real database, as the real roles (`authenticated` with the caller's claims, so row security, column
 * grants, the status guard and the SQL doors are all in play), every test rolled back. Needs `DATABASE_URL` pointed at a database
 * built from the migrations through `20261204200000_v2_subscriptions`.
 *
 * **The clock.** A transaction has one `now()`, so time is moved the way S4.5's tests move it: `shift()` slides every date a user's
 * subscription, stock, listings and orders hold into the past, then the cron runs. A month passes by shifting 31 days and calling the
 * same `processSubscriptionCycleCron` the scheduler calls (with the renewal orders opened as their owner, as in production).
 *
 * Proved here: subscribe -> Finance's confirmation -> an active plan with its slots and its first month of credits; a listing that
 * takes a plan slot is dated to the period end; a rejected listing gives its place back with no credit; a rented one frees it; the
 * T-7 and T-1 renewal orders and reminders (each once); a paid renewal extends from the old end with no gap; the next month's
 * credits arrive and last month's do not roll over; an unpaid period goes past_due with the listings live to the grace end and the
 * badge gone, then lapsed with the overflow listings paused newest-ranked first (and a single slot rescuing the oldest); paying in
 * grace restores everything; an upgrade starts at once and credits the rest of the old period; a downgrade waits for the period end
 * and trims the overflow; cancelling stops the renewal and ends the plan at the period end; a refund ends the plan; one live plan
 * per user; nobody but a door writes a subscription. The guard graph is asserted with `assertTransitionGuarded` at the bottom.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { processSubscriptionCycleCron } from '../../../cron/subscription-cycle';
import { assertTransitionGuarded, closeRolledBackTx, hasDatabase as hasDb, id as idOf, keep, openRolledBackTx, type Tx } from '../../../__tests__/db-harness';
import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { approveListing, rejectListing, submitListing } from '../../listings/transitions';
import { consumeListingSlot, hasActiveSubscription } from '../entitlements';
import { checkout, confirmPayment, refundOrder } from '../orders';
import {
  cancelSubscription,
  downgradeSubscription,
  ensureRenewalOrder,
  getMyPlan,
  getPricing,
  subscribe,
  upgradeSubscription,
} from '../subscriptions';

// dec-8 M6: every seeded flag row is off, and these tests are about what happens behind the billing gate (`flag-gate.db.test.ts` is the
// one that proves the gate). The evaluator is the only thing replaced; the permission checks and the database are real.
vi.mock('../../admin/flags', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../admin/flags')>()),
  isEnabled: async () => true,
}));

const d = describe.skipIf(!hasDatabase);
const DAY = 86_400_000;

// ---------------------------------------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------------------------------------

type PlanCode = 'basic' | 'pro' | 'agency';

/** Puts a plan on sale: terms filled in, both periods priced and active. Leaves the role as service. */
async function sellPlan(
  w: World,
  code: PlanCode,
  o: { quota?: number; credits?: { premium: number; featured: number; refresh: number }; monthly?: string; yearly?: string; accounts?: string[] } = {},
): Promise<string> {
  await w.asService();
  const credits = o.credits ?? { premium: 2, featured: 1, refresh: 3 };
  const plan = await w.one<{ id: string }>(
    `UPDATE plans SET listing_quota = $2, monthly_boost_credits = $3::jsonb, max_listing_duration_days = 90, is_active = true,
            allowed_account_types = $4::text[]::"AccountType"[]
      WHERE code = $1 RETURNING id`,
    code, o.quota ?? 3, JSON.stringify(credits), o.accounts ?? ['individual', 'agency'],
  );
  for (const [period, amount] of [['monthly', o.monthly ?? '1000.00'], ['yearly', o.yearly ?? '10000.00']] as const) {
    const p = await w.one<{ id: string }>(`SELECT id FROM catalog_products WHERE code = $1`, `subscription_${code}_${period}`);
    await w.rows(`INSERT INTO catalog_prices (product_id, amount) VALUES ($1::uuid, $2::numeric)`, p.id, amount);
    await w.rows(`UPDATE catalog_products SET is_active = true WHERE id = $1::uuid`, p.id);
  }
  return plan.id;
}

/** A lister with a verified phone and an account type (a plan is for individuals or agencies). */
async function buyer(w: World, type: 'individual' | 'agency' = 'individual'): Promise<string> {
  const id = await w.lister();
  await w.rows(`UPDATE profiles SET account_type = $2::"AccountType" WHERE id = $1::uuid`, id, type);
  return id;
}

/** The order waits with Finance, who confirms it: what the receipt step and the console do in production. */
async function pay(w: World, orderId: string, financeId?: string): Promise<void> {
  await w.asService();
  await w.rows(`SELECT set_config('gezalink.transition', 'order', true)`);
  await w.rows(`UPDATE orders SET status = 'payment_submitted' WHERE id = $1::uuid`, orderId);
  await w.rows(`SELECT set_config('gezalink.transition', '', true)`);
  const finance = await w.asUser(financeId ?? (await w.profile('finance')));
  await confirmPayment(w.tx, finance, { order_id: orderId });
  await w.asService();
}

interface SubRow {
  id: string;
  plan_code: string;
  status: string;
  billing_period: string;
  current_period_start: Date;
  current_period_end: Date;
  grace_until: Date | null;
  cancel_at_period_end: boolean;
  pending_plan_id: string | null;
  end_reason: string | null;
}

async function subOf(w: World, user: string): Promise<SubRow> {
  await w.asService();
  return w.one<SubRow>(
    `SELECT s.id, pl.code AS plan_code, s.status::text, s.billing_period::text, s.current_period_start, s.current_period_end, s.grace_until,
            s.cancel_at_period_end, s.pending_plan_id, s.end_reason
       FROM subscriptions s JOIN plans pl ON pl.id = s.plan_id WHERE s.user_id = $1::uuid ORDER BY s.created_at DESC, s.id LIMIT 1`,
    user,
  );
}

/** Subscribes `user` to `plan` and has Finance confirm it. */
async function start(w: World, user: string, plan: PlanCode, period: 'monthly' | 'yearly' = 'monthly'): Promise<SubRow> {
  await w.asService();
  const planId = (await w.one<{ id: string }>(`SELECT id FROM plans WHERE code = $1`, plan)).id;
  const actor = await w.asUser(user);
  const order = await subscribe(w.tx, actor, { plan_id: planId, billing_period: period });
  await pay(w, order.id);
  return subOf(w, user);
}

/** Moves the clock forward by sliding every date the user holds back by `days` (fractions allowed). */
async function shift(w: World, user: string, days: number): Promise<void> {
  await w.asService();
  const secs = days * 86400;
  await w.rows(
    `UPDATE subscriptions SET current_period_start = current_period_start - make_interval(secs => $2::float8),
            current_period_end = current_period_end - make_interval(secs => $2::float8),
            credits_window_end = credits_window_end - make_interval(secs => $2::float8),
            grace_until = grace_until - make_interval(secs => $2::float8),
            pending_plan_at = pending_plan_at - make_interval(secs => $2::float8),
            renewal_notified_7d_for = renewal_notified_7d_for - make_interval(secs => $2::float8),
            renewal_notified_1d_for = renewal_notified_1d_for - make_interval(secs => $2::float8)
      WHERE user_id = $1::uuid`,
    user, secs,
  );
  await w.rows(`UPDATE entitlements SET valid_until = valid_until - make_interval(secs => $2::float8) WHERE user_id = $1::uuid AND valid_until IS NOT NULL`, user, secs);
  await w.rows(`UPDATE listings SET expires_at = expires_at - make_interval(secs => $2::float8) WHERE owner_id = $1::uuid AND expires_at IS NOT NULL`, user, secs);
  await w.rows(`UPDATE orders SET expires_at = expires_at - make_interval(secs => $2::float8) WHERE user_id = $1::uuid`, user, secs);
}

/**
 * Moves the clock so the live subscription's paid period ends `days` from now (negative: that long ago). A month is 28 to 31 days, so
 * the tests name the moment they want (`6.9` is inside the T-7 window, `0.9` inside T-1, `-0.5` just past the end), never a fixed shift.
 */
async function untilEnd(w: World, user: string, days: number): Promise<void> {
  await w.asService();
  const row = await w.one<{ left: number }>(
    `SELECT extract(epoch FROM (current_period_end - now()))::float8 AS left FROM subscriptions
      WHERE user_id = $1::uuid AND status IN ('active', 'past_due') ORDER BY created_at DESC LIMIT 1`, user);
  await shift(w, user, row.left / 86400 - days);
}

/** The cron the scheduler runs, with the renewal orders opened as their owners. Leaves the role as service. */
async function cycle(w: World) {
  await w.asService();
  const result = await processSubscriptionCycleCron(new Date(), {
    db: w.tx as never,
    openRenewal: async (due) => {
      const actor = await w.asUser(due.user_id);
      await ensureRenewalOrder(w.tx, actor, due.subscription_id);
      await w.asService();
    },
  });
  await w.asService();
  return result;
}

/** A listing taken through the real doors: submitted by its owner (which takes a slot), approved by a moderator if the checks did not publish it. */
async function liveListing(w: World, owner: string, o: { rankedDaysAgo?: number } = {}): Promise<string> {
  await w.asService();
  const id = await w.listing(owner, { status: 'draft', photos: 3 });
  const moderator = await w.profile('moderator');
  const result = await submitListing(w.tx, await w.asUser(owner), { id });
  if (result.status === 'pending_review') await approveListing(w.tx, await w.asUser(moderator), { id });
  await w.asService();
  if (o.rankedDaysAgo !== undefined) {
    await w.rows(`UPDATE listings SET ranked_at = now() - make_interval(days => $2::int) WHERE id = $1::uuid`, id, o.rankedDaysAgo);
  }
  return id;
}

async function listingRow(w: World, id: string) {
  await w.asService();
  return w.one<{ status: string; expires_at: Date | null }>(`SELECT status::text, expires_at FROM listings WHERE id = $1::uuid`, id);
}

async function stockCounts(w: World, user: string) {
  await w.asService();
  const rows = await w.rows<{ kind: string; source: string; n: number }>(
    `SELECT kind::text, source::text, count(*)::int AS n FROM entitlements
      WHERE user_id = $1::uuid AND status = 'available' AND (valid_until IS NULL OR valid_until > now()) GROUP BY 1, 2`, user);
  const get = (kind: string, source?: string) => rows.filter((r) => r.kind === kind && (!source || r.source === source)).reduce((a, r) => a + r.n, 0);
  return { slots: get('listing_slot', 'subscription'), premium: get('boost_premium', 'subscription'), featured: get('boost_featured', 'subscription'), refresh: get('refresh', 'subscription'), get };
}

async function jobs(w: World, key: string) {
  await w.asService();
  return (await w.rows<{ payload: { recipient_id: string; entity_id: string; vars: Record<string, unknown> } }>(
    `SELECT payload FROM job_outbox WHERE kind = 'notification.send' AND payload->>'key' = $1 ORDER BY id`, key)).map((r) => r.payload);
}

async function badges(w: World, user: string): Promise<string[]> {
  await w.asUser(user);
  const row = await w.one<{ status_badges: string[] }>(`SELECT status_badges FROM profile_badges WHERE profile_id = $1::uuid`, user);
  await w.asService();
  return row.status_badges;
}

const addMonth = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()));
const sameInstant = (a: Date, b: Date) => Math.abs(a.getTime() - b.getTime()) < 1000;

// ---------------------------------------------------------------------------------------------------------------------
// Starting
// ---------------------------------------------------------------------------------------------------------------------

d('starting a subscription', () => {
  it('Finance’s confirmation starts it: a month, the plan’s slots, the first month of credits, the member badge, the payment on record', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro', { quota: 3, credits: { premium: 2, featured: 1, refresh: 3 } });
      const user = await buyer(w);
      expect(await badges(w, user)).not.toContain('pro_member');
      const sub = await start(w, user, 'pro');

      expect(sub).toMatchObject({ plan_code: 'pro', status: 'active', billing_period: 'monthly', cancel_at_period_end: false });
      expect(sameInstant(sub.current_period_end, addMonth(sub.current_period_start))).toBe(true);
      const stock = await stockCounts(w, user);
      expect(stock).toMatchObject({ slots: 3, premium: 2, featured: 1, refresh: 3 });
      // slots and credits last to the end of the period, and credits are 7-day boosts
      await w.asService();
      const slot = await w.one<{ valid_until: Date; source: string }>(`SELECT valid_until, source::text FROM entitlements WHERE user_id = $1::uuid AND kind = 'listing_slot' LIMIT 1`, user);
      expect(sameInstant(slot.valid_until, sub.current_period_end)).toBe(true);
      expect((await w.one<{ duration_days: number }>(`SELECT duration_days FROM entitlements WHERE user_id = $1::uuid AND kind = 'boost_premium' LIMIT 1`, user)).duration_days).toBe(7);

      expect(await badges(w, user)).toContain('pro_member');
      const plan = await getMyPlan(w.tx, await w.asUser(user));
      expect(plan.subscription).toMatchObject({ status: 'active', plan: { code: 'pro' } });
      expect(plan.usage).toMatchObject({ listings_used: 0, listing_quota: 3, slots_available: 3 });
      expect(plan.usage?.credits).toMatchObject({ premium: { count: 2 }, featured: { count: 1 }, refresh: { count: 3 } });
      expect(plan.payments).toHaveLength(1);
      expect(plan.payments[0]).toMatchObject({ action: 'start', status: 'confirmed', total: '1000.00' });
      expect(await hasActiveSubscription(w.tx, user)).toBe(true);
    }));

  it('a yearly plan is a year, with only the first month of credits', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro');
      const user = await buyer(w);
      const sub = await start(w, user, 'pro', 'yearly');
      expect(sameInstant(sub.current_period_end, new Date(Date.UTC(sub.current_period_start.getUTCFullYear() + 1, sub.current_period_start.getUTCMonth(), sub.current_period_start.getUTCDate(), sub.current_period_start.getUTCHours(), sub.current_period_start.getUTCMinutes(), sub.current_period_start.getUTCSeconds(), sub.current_period_start.getUTCMilliseconds())))).toBe(true);
      expect((await stockCounts(w, user)).premium).toBe(2);
      await w.asService();
      const credit = await w.one<{ valid_until: Date }>(`SELECT valid_until FROM entitlements WHERE user_id = $1::uuid AND kind = 'boost_premium' LIMIT 1`, user);
      expect(sameInstant(credit.valid_until, addMonth(sub.current_period_start))).toBe(true);
    }));

  it('one live plan per user: a second subscribe is refused, and so is a second row in the database', () =>
    inWorld(async (w) => {
      const pro = await sellPlan(w, 'pro');
      const user = await buyer(w);
      const sub = await start(w, user, 'pro');
      const actor = await w.asUser(user);
      expect(await w.refusal(() => subscribe(w.tx, actor, { plan_id: pro, billing_period: 'monthly' }))).toBe('subscription_already_active');
      await w.asService();
      expect(
        await w.refusal(() =>
          w.rows(`INSERT INTO subscriptions (user_id, plan_id, billing_period, current_period_start, current_period_end, credits_window_end)
                  VALUES ($1::uuid, $2::uuid, 'monthly', now(), now() + interval '1 month', now())`, user, pro)),
      ).toMatch(/subscriptions_one_live_per_user|duplicate key/);
      expect(sub.status).toBe('active');
    }));

  it('asking twice returns the order that waits, not a second one', () =>
    inWorld(async (w) => {
      const pro = await sellPlan(w, 'pro');
      const user = await buyer(w);
      const actor = await w.asUser(user);
      const first = await subscribe(w.tx, actor, { plan_id: pro, billing_period: 'monthly' });
      const second = await subscribe(w.tx, actor, { plan_id: pro, billing_period: 'monthly' });
      expect(second.id).toBe(first.id);
    }));

  it('refuses a plan that is not on sale, one the account type cannot have, and a staff member', () =>
    inWorld(async (w) => {
      const pro = await sellPlan(w, 'pro');
      const agency = await sellPlan(w, 'agency', { accounts: ['agency'] });
      await w.asService();
      const basic = (await w.one<{ id: string }>(`SELECT id FROM plans WHERE code = 'basic'`)).id; // seeded inactive
      const personId = await buyer(w, 'individual');
      const suspendedId = await w.lister({ status: 'suspended' });
      const financeId = await w.profile('finance');
      const person = await w.asUser(personId);
      expect(await w.refusal(() => subscribe(w.tx, person, { plan_id: basic, billing_period: 'monthly' }))).toBe('plan_not_available');
      expect(await w.refusal(() => subscribe(w.tx, person, { plan_id: agency, billing_period: 'monthly' }))).toBe('plan_not_allowed_for_account');
      expect(await w.refusal(() => subscribe(w.tx, person, { plan_id: '00000000-0000-0000-0000-000000000000', billing_period: 'monthly' }))).toMatch(/plan_not_found/);
      const staff = await w.asUser(financeId);
      expect(await w.refusal(() => subscribe(w.tx, staff, { plan_id: pro, billing_period: 'monthly' }))).toBe('forbidden');
      const suspended = await w.asUser(suspendedId);
      expect(await w.refusal(() => subscribe(w.tx, suspended, { plan_id: pro, billing_period: 'monthly' }))).toBe('account_suspended');
    }));

  it('a plan whose price is not set cannot be bought (decision Q1), and the public sheet shows what is on sale with its prices', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro');
      await w.asService();
      await w.rows(`UPDATE catalog_products SET is_active = false WHERE code = 'subscription_pro_yearly'`);
      const pricing = await getPricing(w.tx);
      const pro = pricing.plans.find((p) => p.code === 'pro');
      expect(pro).toMatchObject({ listing_quota: 3, prices: { monthly: { amount: '1000.00' }, yearly: null } });
      expect(pricing.plans.map((p) => p.code)).not.toContain('basic');
      const user = await buyer(w);
      const actor = await w.asUser(user);
      expect(await w.refusal(() => subscribe(w.tx, actor, { plan_id: pro!.id, billing_period: 'yearly' }))).toBe('product_not_available');
    }));

  it('an order line that claims to renew or upgrade somebody else’s plan, or a cheaper one, fails at confirmation and starts nothing', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro');
      await sellPlan(w, 'basic', { quota: 1 });
      const [owner, stranger] = [await buyer(w), await buyer(w)];
      const sub = await start(w, owner, 'pro');
      const basicProduct = (await w.one<{ id: string }>(`SELECT id FROM catalog_products WHERE code = 'subscription_basic_monthly'`)).id;

      const forged = await w.asUser(stranger);
      const order = await checkout(w.tx, forged, { items: [{ product_id: basicProduct, meta: { action: 'upgrade', subscription_id: sub.id } }] });
      // not their subscription: it is read as a start, which is fine for the stranger (they have none) and leaves the owner’s alone
      await pay(w, order.id);
      expect((await subOf(w, owner)).id).toBe(sub.id);
      expect((await subOf(w, stranger)).plan_code).toBe('basic');

      const cheaper = await w.asUser(owner);
      const down = await checkout(w.tx, cheaper, { items: [{ product_id: basicProduct, meta: { action: 'upgrade', subscription_id: sub.id } }] });
      expect(await w.refusal(() => pay(w, down.id))).toMatch(/subscription_not_upgradable/);
      expect((await subOf(w, owner)).plan_code).toBe('pro');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// Quota-backed listings
// ---------------------------------------------------------------------------------------------------------------------

d('listings on the plan', () => {
  it('a listing takes a plan slot and is dated to the period end, not to a count of days', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro', { quota: 2 });
      const user = await buyer(w);
      const sub = await start(w, user, 'pro');
      await shift(w, user, 0);
      const id = await liveListing(w, user);
      const row = await listingRow(w, id);
      expect(row.status).toBe('active');
      expect(sameInstant(row.expires_at!, sub.current_period_end)).toBe(true);
      expect((await stockCounts(w, user)).slots).toBe(1);
      const plan = await getMyPlan(w.tx, await w.asUser(user));
      expect(plan.usage).toMatchObject({ listings_used: 1, slots_available: 1 });
    }));

  it('beyond the quota the lister needs a posting fee: with billing on and nothing else in stock, the next slot is unavailable', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro', { quota: 1 });
      await w.rows(`INSERT INTO system_configuration (id, billing_enforce, created_at) VALUES (gen_random_uuid()::text, true, clock_timestamp())`);
      const user = await buyer(w);
      await start(w, user, 'pro');
      await liveListing(w, user);
      await w.asService();
      const second = await w.listing(user, { status: 'draft', photos: 3 });
      const actor = await w.asUser(user);
      expect(await w.refusal(() => consumeListingSlot(w.tx, { id: second, owner_id: user, purpose: 'rent' }))).toBe('listing_slot_unavailable');
      void actor;
    }));

  it('a listing that leaves the marketplace gives its place back: rented, expired, archived or removed', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro', { quota: 1 });
      const user = await buyer(w);
      await start(w, user, 'pro');
      const id = await liveListing(w, user);
      expect((await stockCounts(w, user)).slots).toBe(0);
      await w.asService();
      await w.rows(`SELECT set_config('gezalink.transition', 'listing', true)`);
      await w.rows(`UPDATE listings SET status = 'rented' WHERE id = $1::uuid`, id);
      await w.rows(`SELECT set_config('gezalink.transition', '', true)`);
      expect((await stockCounts(w, user)).slots).toBe(1);
      // a pause is not leaving: the place stays taken
      const other = await liveListing(w, user);
      expect((await stockCounts(w, user)).slots).toBe(0);
      await w.rows(`SELECT set_config('gezalink.transition', 'listing', true)`);
      await w.rows(`UPDATE listings SET status = 'paused' WHERE id = $1::uuid`, other);
      await w.rows(`SELECT set_config('gezalink.transition', '', true)`);
      expect((await stockCounts(w, user)).slots).toBe(0);
    }));

  it('a rejected listing hands its place back and earns no credit on top (the quota is the refund)', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro', { quota: 1 });
      const user = await buyer(w);
      await start(w, user, 'pro');
      await w.asService();
      const id = await w.listing(user, { status: 'draft', photos: 3 });
      const moderator = await w.profile('moderator');
      const submitted = await submitListing(w.tx, await w.asUser(user), { id });
      // the checks may publish it; either way the moderator takes it down through the rejection door only from review, so force review
      await w.asService();
      if (submitted.status !== 'pending_review') {
        await w.rows(`SELECT set_config('gezalink.transition', 'listing', true)`);
        await w.rows(`UPDATE listings SET status = 'pending_review' WHERE id = $1::uuid`, id);
        await w.rows(`SELECT set_config('gezalink.transition', '', true)`);
      }
      expect((await stockCounts(w, user)).slots).toBe(0);
      await rejectListing(w.tx, await w.asUser(moderator), { id, reason_code: 'poor_photos' });
      await w.asService();
      expect((await stockCounts(w, user)).slots).toBe(1);
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM entitlements WHERE user_id = $1::uuid AND source = 'credit'`, user)).n).toBe(0);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// The renewal
// ---------------------------------------------------------------------------------------------------------------------

d('renewing', () => {
  it('opens the renewal order at T-7 and again at T-1 if it expired, reminds once each, and a payment extends from the old end with no gap', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro', { quota: 2 });
      const user = await buyer(w);
      const sub = await start(w, user, 'pro');
      const id = await liveListing(w, user);

      // 20 days left: nothing is due
      await untilEnd(w, user, 20);
      let r = await cycle(w);
      expect(r).toMatchObject({ renewal_orders_opened: 0, renewal_notices: 0, past_due: 0 });

      // T-7: an order and the first reminder, once
      await untilEnd(w, user, 6.9);
      r = await cycle(w);
      expect(r).toMatchObject({ renewal_orders_opened: 1, renewal_notices: 1 });
      expect((await jobs(w, 'subscription.renewal_due')).map((j) => j.vars)).toEqual([{ days: 7 }]);
      await w.asService();
      const order = await w.one<{ id: string; status: string; total: string }>(
        `SELECT o.id, o.status::text, o.total::text FROM orders o JOIN order_items oi ON oi.order_id = o.id
          WHERE o.user_id = $1::uuid AND oi.meta->>'action' = 'renew'`, user);
      expect(order).toMatchObject({ status: 'awaiting_payment', total: '1000.00' });
      r = await cycle(w);
      expect(r).toMatchObject({ renewal_orders_opened: 0, renewal_notices: 0 });

      // T-1, the order gone: a fresh one and the second reminder
      await untilEnd(w, user, 0.9);
      await w.rows(`SELECT set_config('gezalink.transition', 'order', true)`);
      await w.rows(`UPDATE orders SET status = 'expired' WHERE id = $1::uuid`, order.id);
      await w.rows(`SELECT set_config('gezalink.transition', '', true)`);
      r = await cycle(w);
      expect(r).toMatchObject({ renewal_orders_opened: 1, renewal_notices: 1 });
      expect((await jobs(w, 'subscription.renewal_due')).map((j) => j.vars)).toEqual([{ days: 7 }, { days: 1 }]);
      r = await cycle(w);
      expect(r).toMatchObject({ renewal_orders_opened: 0, renewal_notices: 0 });

      // the owner sees it and pays; Finance confirms: the period runs on from the OLD end
      const plan = await getMyPlan(w.tx, await w.asUser(user));
      expect(plan.renewal_order).toMatchObject({ status: 'awaiting_payment', action: 'renew' });
      const before = await subOf(w, user);
      await pay(w, plan.renewal_order!.id);
      const after = await subOf(w, user);
      expect(after.id).toBe(sub.id);
      expect(sameInstant(after.current_period_end, addMonth(before.current_period_end))).toBe(true);
      expect(after.status).toBe('active');
      // the listing follows the paid-through date
      expect(sameInstant((await listingRow(w, id)).expires_at!, after.current_period_end)).toBe(true);
      // the stock follows too
      await w.asService();
      const slot = await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM entitlements WHERE user_id = $1::uuid AND kind = 'listing_slot' AND abs(extract(epoch FROM (valid_until - $2::timestamptz))) < 1`, user, after.current_period_end);
      expect(slot.n).toBeGreaterThan(0);
      expect((await getMyPlan(w.tx, await w.asUser(user))).payments.map((p) => p.action)).toEqual(['renew', 'start']);
    }));

  it('the owner can open the renewal order any time, and asking again returns the same one', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro');
      const user = await buyer(w);
      await start(w, user, 'pro');
      const actor = await w.asUser(user);
      const first = await ensureRenewalOrder(w.tx, actor);
      const again = await ensureRenewalOrder(w.tx, actor);
      expect(again.id).toBe(first.id);
      expect(first.total).toBe('1000.00');
    }));

  it('next month’s credits arrive when the month does, and the unspent ones of last month do not roll over', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro', { credits: { premium: 2, featured: 1, refresh: 3 } });
      const user = await buyer(w);
      await start(w, user, 'pro');
      // the renewal is paid early (T-7), so the period reaches two months
      await untilEnd(w, user, 6.9);
      await cycle(w);
      const plan = await getMyPlan(w.tx, await w.asUser(user));
      await pay(w, plan.renewal_order!.id);
      expect((await stockCounts(w, user)).premium).toBe(2);

      // the month turns: last month's credits have run out, this month's are minted by the cron
      await shift(w, user, 7);
      await w.asService();
      expect((await stockCounts(w, user)).premium).toBe(0);
      const r = await cycle(w);
      expect(r.credit_windows).toBe(1);
      expect(await stockCounts(w, user)).toMatchObject({ premium: 2, featured: 1, refresh: 3 });
      // and only once
      expect((await cycle(w)).credit_windows).toBe(0);
      expect((await stockCounts(w, user)).premium).toBe(2);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// Not paying
// ---------------------------------------------------------------------------------------------------------------------

d('an unpaid period', () => {
  it('goes past_due: the listings stay live to the grace end, nothing new takes a slot, the badge is hidden, the owner is told', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro', { quota: 2 });
      const user = await buyer(w);
      await start(w, user, 'pro');
      const id = await liveListing(w, user);
      await untilEnd(w, user, -0.5);
      const r = await cycle(w);
      expect(r.past_due).toBe(1);

      const sub = await subOf(w, user);
      expect(sub.status).toBe('past_due');
      expect(sameInstant(sub.grace_until!, new Date(sub.current_period_end.getTime() + 7 * DAY))).toBe(true);
      const row = await listingRow(w, id);
      expect(row.status).toBe('active');
      expect(sameInstant(row.expires_at!, sub.grace_until!)).toBe(true);
      expect((await stockCounts(w, user)).slots).toBe(0);
      expect(await badges(w, user)).not.toContain('pro_member');
      expect(await hasActiveSubscription(w.tx, user)).toBe(false);
      expect((await jobs(w, 'subscription.past_due')).map((j) => j.vars)).toEqual([{ grace_days: 7 }]);
      // the listings are not touched by the daily expiry while grace runs, and the next pass does nothing more
      expect(await cycle(w)).toMatchObject({ past_due: 0, lapsed: 0 });
    }));

  it('paying inside the grace restores everything: active again, the listing dated to the new end, a slot free, the badge back', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro', { quota: 2 });
      const user = await buyer(w);
      await start(w, user, 'pro');
      const id = await liveListing(w, user);
      await untilEnd(w, user, -0.5);
      await cycle(w); // past due, and a renewal order because the old one is long gone
      const plan = await getMyPlan(w.tx, await w.asUser(user));
      expect(plan.subscription?.status).toBe('past_due');
      expect(plan.renewal_order).not.toBeNull();
      const old = await subOf(w, user);
      await pay(w, plan.renewal_order!.id);

      const sub = await subOf(w, user);
      expect(sub).toMatchObject({ id: old.id, status: 'active', grace_until: null });
      expect(sameInstant(sub.current_period_end, addMonth(old.current_period_end))).toBe(true);
      expect(sameInstant((await listingRow(w, id)).expires_at!, sub.current_period_end)).toBe(true);
      expect((await stockCounts(w, user)).slots).toBe(1);
      expect(await badges(w, user)).toContain('pro_member');
    }));

  it('lapses when the grace ends: the listings no single slot covers are paused, newest-ranked first, and a single slot rescues the oldest', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro', { quota: 3 });
      const user = await buyer(w);
      await start(w, user, 'pro');
      const [oldest, middle, newest] = [
        await liveListing(w, user, { rankedDaysAgo: 30 }),
        await liveListing(w, user, { rankedDaysAgo: 10 }),
        await liveListing(w, user, { rankedDaysAgo: 1 }),
      ];
      // the lister also bought one single posting slot
      await w.asService();
      await w.rows(`INSERT INTO entitlements (user_id, kind, duration_days, source) VALUES ($1::uuid, 'listing_slot', 30, 'order')`, user);

      await untilEnd(w, user, -0.5);
      await cycle(w); // past due
      await shift(w, user, 8);
      const r = await cycle(w);
      expect(r).toMatchObject({ lapsed: 1, listings_paused: 2 });

      expect((await subOf(w, user)).status).toBe('lapsed');
      const [a, b, c] = [await listingRow(w, oldest), await listingRow(w, middle), await listingRow(w, newest)];
      expect(a.status).toBe('active');
      expect(a.expires_at!.getTime()).toBeGreaterThan(Date.now() + 25 * DAY); // dated by the single slot now
      expect([b.status, c.status]).toEqual(['paused', 'paused']);
      // the overflow is dated now, so the daily expiry moves it on and the lister renews it
      expect(b.expires_at!.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
      expect((await jobs(w, 'subscription.lapsed')).map((j) => j.vars)).toEqual([{ paused: 2 }]);
      expect((await stockCounts(w, user)).slots).toBe(0);
      expect(await badges(w, user)).not.toContain('pro_member');
      await w.asService();
      expect((await w.rows(`SELECT 1 FROM audit_logs WHERE action = 'listing_paused_by_plan' AND entity_id = ANY($1::uuid[])`, [middle, newest]))).toHaveLength(2);
    }));

  it('with no single slot at all, every active listing is paused; a listing in review keeps its place', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro', { quota: 3 });
      const user = await buyer(w);
      await start(w, user, 'pro');
      const a = await liveListing(w, user, { rankedDaysAgo: 5 });
      // one still in review, backed by a plan slot
      await w.asService();
      const review = await w.listing(user, { status: 'draft', photos: 3 });
      await w.asUser(user);
      await consumeListingSlot(w.tx, { id: review, owner_id: user, purpose: 'rent' });
      await w.asService();
      await w.rows(`SELECT set_config('gezalink.transition', 'listing', true)`);
      await w.rows(`UPDATE listings SET status = 'pending_review' WHERE id = $1::uuid`, review);
      await w.rows(`SELECT set_config('gezalink.transition', '', true)`);
      await untilEnd(w, user, -0.5);
      await cycle(w);
      await shift(w, user, 8);
      const r = await cycle(w);
      expect(r.lapsed).toBe(1);
      expect((await listingRow(w, a)).status).toBe('paused');
      expect((await listingRow(w, review)).status).toBe('pending_review');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// Changing plan
// ---------------------------------------------------------------------------------------------------------------------

d('upgrading', () => {
  it('starts the bigger plan at once at full price, keeps the listings live on it, and credits the unexpired share of the old period', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'basic', { quota: 10, credits: { premium: 4, featured: 2, refresh: 6 }, monthly: '300.00' });
      const agency = await sellPlan(w, 'agency', { quota: 20, credits: { premium: 10, featured: 5, refresh: 10 }, monthly: '2000.00' });
      const user = await buyer(w);
      const old = await start(w, user, 'basic');
      const a = await liveListing(w, user);
      const b = await liveListing(w, user);
      await shift(w, user, 15); // about half the month is left

      const actor = await w.asUser(user);
      const order = await upgradeSubscription(w.tx, actor, { plan_id: agency });
      expect(order.total).toBe('2000.00');
      await pay(w, order.id);

      await w.asService();
      const rows = await w.rows<SubRow & { ended_at: Date | null }>(
        `SELECT s.id, pl.code AS plan_code, s.status::text, s.billing_period::text, s.current_period_start, s.current_period_end, s.grace_until,
                s.cancel_at_period_end, s.pending_plan_id, s.end_reason, s.ended_at
           FROM subscriptions s JOIN plans pl ON pl.id = s.plan_id WHERE s.user_id = $1::uuid ORDER BY s.created_at, s.id`, user);
      expect(rows.map((r) => [r.plan_code, r.status, r.end_reason])).toEqual([['basic', 'cancelled', 'upgraded'], ['agency', 'active', null]]);
      const now = rows[1]!;
      expect(rows[0]!.id).toBe(old.id);
      expect(sameInstant(now.current_period_end, addMonth(now.current_period_start))).toBe(true);

      // the listings stay live, dated to the new end; the new plan's slots are its quota less the two in use
      expect((await listingRow(w, a)).status).toBe('active');
      expect(sameInstant((await listingRow(w, a)).expires_at!, now.current_period_end)).toBe(true);
      expect(sameInstant((await listingRow(w, b)).expires_at!, now.current_period_end)).toBe(true);
      const stock = await stockCounts(w, user);
      expect(stock.slots).toBe(18);
      // the credit: about half of the old quota as listing slots, and every boost the old month left unspent, carried over
      const credit = async (kind: string) => (await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM entitlements WHERE user_id = $1::uuid AND kind = $2::"EntitlementKind" AND source = 'credit' AND status = 'available'`, user, kind)).n;
      expect(await credit('listing_slot')).toBeGreaterThanOrEqual(4);
      expect(await credit('listing_slot')).toBeLessThanOrEqual(5);
      expect(await credit('boost_premium')).toBe(4);
      expect(await credit('boost_featured')).toBe(2);
      expect(await credit('refresh')).toBe(6);
      // the agency plan's own first month is separate
      expect(stock.premium).toBe(10);
      expect(await badges(w, user)).toContain('agency_member');
      expect(await badges(w, user)).not.toContain('pro_member');
    }));

  it('only a bigger plan, of the same period, with nothing for Finance already waiting', () =>
    inWorld(async (w) => {
      const basic = await sellPlan(w, 'basic', { quota: 10 });
      const agency = await sellPlan(w, 'agency', { quota: 20 });
      const user = await buyer(w);
      await start(w, user, 'agency');
      const actor = await w.asUser(user);
      expect(await w.refusal(() => upgradeSubscription(w.tx, actor, { plan_id: basic }))).toBe('subscription_not_upgradable');
      expect(await w.refusal(() => upgradeSubscription(w.tx, actor, { plan_id: agency }))).toBe('subscription_not_upgradable');
      await w.asService();
      const nobodyId = await buyer(w);
      const nobody = await w.asUser(nobodyId);
      expect(await w.refusal(() => upgradeSubscription(w.tx, nobody, { plan_id: agency }))).toBe('subscription_not_found');
    }));
});

d('downgrading', () => {
  it('waits for the period end, then the smaller plan applies and the listings beyond its quota are paused', () =>
    inWorld(async (w) => {
      const basic = await sellPlan(w, 'basic', { quota: 1, credits: { premium: 1, featured: 0, refresh: 1 }, monthly: '300.00' });
      await sellPlan(w, 'pro', { quota: 3 });
      const user = await buyer(w);
      await start(w, user, 'pro');
      const [oldest, , newest] = [
        await liveListing(w, user, { rankedDaysAgo: 20 }),
        await liveListing(w, user, { rankedDaysAgo: 10 }),
        await liveListing(w, user, { rankedDaysAgo: 1 }),
      ];
      const before = await subOf(w, user);
      const actor = await w.asUser(user);
      await downgradeSubscription(w.tx, actor, { plan_id: basic });
      // nothing changed yet
      expect(await subOf(w, user)).toMatchObject({ plan_code: 'pro', status: 'active' });
      const plan = await getMyPlan(w.tx, await w.asUser(user));
      expect(plan.subscription?.pending_plan).toMatchObject({ code: 'basic' });
      expect(sameInstant(new Date(plan.subscription!.pending_plan!.at), before.current_period_end)).toBe(true);

      // T-7: the renewal order is for the cheaper plan
      await untilEnd(w, user, 6.9);
      await cycle(w);
      const renewal = (await getMyPlan(w.tx, await w.asUser(user))).renewal_order!;
      expect(renewal.total).toBe('300.00');
      await pay(w, renewal.id);

      // the period end of the pro plan comes
      await shift(w, user, 7);
      const r = await cycle(w);
      expect(r).toMatchObject({ plan_changes: 1, listings_paused: 2 });
      expect(await subOf(w, user)).toMatchObject({ plan_code: 'basic', status: 'active', pending_plan_id: null });
      expect((await listingRow(w, oldest)).status).toBe('active');
      expect((await listingRow(w, newest)).status).toBe('paused');
      expect((await stockCounts(w, user)).slots).toBe(0);
    }));

  it('can be taken back, only to a smaller plan, and replaces the renewal order that waits', () =>
    inWorld(async (w) => {
      const basic = await sellPlan(w, 'basic', { quota: 1, monthly: '300.00' });
      const pro = await sellPlan(w, 'pro', { quota: 3 });
      const user = await buyer(w);
      await start(w, user, 'pro');
      const actor = await w.asUser(user);
      expect(await w.refusal(() => downgradeSubscription(w.tx, actor, { plan_id: pro }))).toBe('subscription_not_downgradable');
      const first = await ensureRenewalOrder(w.tx, actor);
      expect(first.total).toBe('1000.00');
      await downgradeSubscription(w.tx, actor, { plan_id: basic });
      await w.asService();
      expect((await w.one<{ status: string }>(`SELECT status::text FROM orders WHERE id = $1::uuid`, first.id)).status).toBe('cancelled');
      const actor2 = await w.asUser(user);
      expect((await ensureRenewalOrder(w.tx, actor2)).total).toBe('300.00');
      await downgradeSubscription(w.tx, actor2, { plan_id: null });
      expect((await getMyPlan(w.tx, actor2)).subscription?.pending_plan).toBeNull();
    }));
});

d('cancelling', () => {
  it('stops the renewal and ends the plan at the period end: no past_due, the listings run to their own end, the slots go', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro', { quota: 2 });
      const user = await buyer(w);
      const sub = await start(w, user, 'pro');
      const id = await liveListing(w, user);
      const actor = await w.asUser(user);
      const waiting = await ensureRenewalOrder(w.tx, actor);
      expect(await cancelSubscription(w.tx, actor, { cancel: true })).toEqual({ cancel_at_period_end: true });
      await w.asService();
      expect((await w.one<{ status: string }>(`SELECT status::text FROM orders WHERE id = $1::uuid`, waiting.id)).status).toBe('cancelled');
      expect((await subOf(w, user)).cancel_at_period_end).toBe(true);

      // no renewal order and no reminder while it is set
      await untilEnd(w, user, 6.9);
      expect(await cycle(w)).toMatchObject({ renewal_orders_opened: 0, renewal_notices: 0 });

      await shift(w, user, 7);
      const r = await cycle(w);
      expect(r).toMatchObject({ cancelled: 1, past_due: 0, lapsed: 0 });
      const ended = await subOf(w, user);
      expect(ended).toMatchObject({ id: sub.id, status: 'cancelled', end_reason: 'cancelled' });
      expect((await listingRow(w, id)).status).toBe('active');
      expect(sameInstant((await listingRow(w, id)).expires_at!, ended.current_period_end)).toBe(true);
      expect((await stockCounts(w, user)).slots).toBe(0);
      expect((await jobs(w, 'subscription.cancelled')).map((j) => j.recipient_id)).toEqual([user]);
      expect(await badges(w, user)).not.toContain('pro_member');
    }));

  it('can be taken back before the end, and the reminders start again', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro');
      const user = await buyer(w);
      await start(w, user, 'pro');
      const actor = await w.asUser(user);
      await cancelSubscription(w.tx, actor, { cancel: true });
      await cancelSubscription(w.tx, actor, { cancel: false });
      expect((await subOf(w, user)).cancel_at_period_end).toBe(false);
      await untilEnd(w, user, 6.9);
      expect(await cycle(w)).toMatchObject({ renewal_orders_opened: 1, renewal_notices: 1 });
    }));

  it('only the subscriber can: another user finds no plan, and the door itself answers forbidden', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro');
      const [owner, other] = [await buyer(w), await buyer(w)];
      const sub = await start(w, owner, 'pro');
      const stranger = await w.asUser(other);
      expect(await w.refusal(() => cancelSubscription(w.tx, stranger, { cancel: true }))).toBe('subscription_not_found');
      expect(await w.refusal(() => w.rows(`SELECT public._cancel_my_subscription($1::uuid, true)`, sub.id))).toMatch(/forbidden/);
      expect(await w.refusal(() => w.rows(`SELECT public._downgrade_my_subscription($1::uuid, NULL)`, sub.id))).toMatch(/forbidden/);
    }));
});

d('a refund', () => {
  it('ends the subscription the order started: cancelled as refunded, its unspent stock gone, the listings it backed dealt with', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro', { quota: 2 });
      const user = await buyer(w);
      await w.asService();
      const finance = await w.profile('finance');
      const planId = (await w.one<{ id: string }>(`SELECT id FROM plans WHERE code = 'pro'`)).id;
      const order = await subscribe(w.tx, await w.asUser(user), { plan_id: planId, billing_period: 'monthly' });
      await pay(w, order.id, finance);
      const id = await liveListing(w, user);
      await refundOrder(w.tx, await w.asUser(finance), { order_id: order.id, reason: 'duplicate payment' } as never);
      await w.asService();
      expect(await subOf(w, user)).toMatchObject({ status: 'cancelled', end_reason: 'refunded' });
      const stock = await stockCounts(w, user);
      expect(stock).toMatchObject({ slots: 0, premium: 0, featured: 0, refresh: 0 });
      expect((await listingRow(w, id)).status).toBe('paused');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// Walls
// ---------------------------------------------------------------------------------------------------------------------

d('who can write what', () => {
  it('nobody but a door writes a subscription, and the cron and the internals are not callable by a request role', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro');
      const user = await buyer(w);
      const sub = await start(w, user, 'pro');
      await w.asUser(user);
      for (const sql of [
        `UPDATE subscriptions SET status = 'lapsed' WHERE id = '${sub.id}'`,
        `UPDATE subscriptions SET current_period_end = now() + interval '5 years' WHERE id = '${sub.id}'`,
        `DELETE FROM subscriptions WHERE id = '${sub.id}'`,
        `INSERT INTO subscription_payments (subscription_id, order_item_id, action, period_from, period_to) SELECT '${sub.id}', id, 'renew', now(), now() FROM order_items LIMIT 1`,
        `SELECT public._subscription_tick()`,
        `SELECT public._subscription_renewals_due()`,
        `SELECT public._sub_sync_slots('${sub.id}')`,
        `SELECT public._sub_end('${sub.id}', 'lapsed', 'x', true)`,
        `SELECT public._apply_order_subscriptions(gen_random_uuid(), gen_random_uuid())`,
      ]) {
        expect(await w.refusal(() => w.rows(sql)), sql).toMatch(/permission denied/);
      }
      // a subscriber reads their own row and nobody else's
      const mine = await w.rows(`SELECT id FROM subscriptions`);
      expect(mine).toHaveLength(1);
    }));

  it('another user cannot read the plan, and Finance and Admin can (the user detail page)', () =>
    inWorld(async (w) => {
      await sellPlan(w, 'pro');
      const [owner, other] = [await buyer(w), await buyer(w)];
      await start(w, owner, 'pro');
      await w.asService();
      const [finance, moderator] = [await w.profile('finance'), await w.profile('moderator')];
      await w.asUser(other);
      expect(await w.rows(`SELECT id FROM subscriptions`)).toHaveLength(0);
      await w.asUser(finance);
      expect((await w.rows(`SELECT id FROM subscriptions`)).length).toBeGreaterThan(0);
      await w.asUser(moderator);
      expect(await w.rows(`SELECT id FROM subscriptions`)).toHaveLength(0);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// The status guard
// ---------------------------------------------------------------------------------------------------------------------

describe.skipIf(!hasDb)('subscription status guard (S0.4 assertTransitionGuarded)', () => {
  let tx: Tx;
  let user: string;
  let plan: string;

  beforeAll(async () => {
    tx = await openRolledBackTx();
    await keep(tx, async () => {
      user = await idOf(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T sub guard', 'user') RETURNING id`);
      plan = await idOf(tx, `SELECT id FROM plans WHERE code = 'pro'`);
    });
  });
  afterAll(() => closeRolledBackTx(tx));

  let n = 0;
  const rowIn = async (from: string) => {
    n += 1;
    return idOf(
      tx,
      `INSERT INTO subscriptions (user_id, plan_id, billing_period, status, current_period_start, current_period_end, credits_window_end)
       VALUES ($1::uuid, $2::uuid, 'monthly', $3::"SubscriptionStatus", now() - interval '40 days', now() - interval '10 days', now() - interval '10 days')
       RETURNING id`,
      [user, plan, from],
    );
  };

  it.each([
    ['active', 'past_due'],
    ['active', 'cancelled'],
    ['past_due', 'active'],
    ['past_due', 'lapsed'],
    ['past_due', 'cancelled'],
  ])('subscription: %s -> %s', async (from, to) => {
    await assertTransitionGuarded(tx, 'subscriptions', from, to, rowIn);
    expect(n).toBeGreaterThan(0);
  });

  it.each([
    ['active', 'lapsed'],
    ['lapsed', 'active'],
    ['lapsed', 'past_due'],
    ['lapsed', 'cancelled'],
    ['cancelled', 'active'],
    ['cancelled', 'past_due'],
  ])('subscription: %s -> %s is refused', async (from, to) => {
    await assertTransitionGuarded(tx, 'subscriptions', from, to, rowIn);
  });

  it('the graph is exactly the five edges, in enforce mode', async () => {
    const { rows } = await tx.query<{ f: string; t: string }>(`SELECT from_status AS f, to_status AS t FROM workflow_transitions WHERE entity = 'subscription' ORDER BY 1, 2`);
    expect(rows).toEqual([
      { f: 'active', t: 'cancelled' },
      { f: 'active', t: 'past_due' },
      { f: 'past_due', t: 'active' },
      { f: 'past_due', t: 'cancelled' },
      { f: 'past_due', t: 'lapsed' },
    ]);
    const { rows: mode } = await tx.query<{ mode: string }>(`SELECT mode FROM workflow_guard_mode WHERE entity = 'subscription'`);
    expect(mode).toEqual([{ mode: 'enforce' }]);
  });
});
