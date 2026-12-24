/**
 * `billing` — subscriptions (S4.6, spec monetization §5, decision D9).
 *
 * A plan (S4.1) a user pays for by the month or the year. What it gives is stock like anything else paid (S4.3): `listing_quota`
 * listing slots that last to the end of the paid period, and the plan's boost credits month by month. The listing and boost code never
 * look at a subscription; they ask for a slot or a boost.
 *
 * | Function | Who | What |
 * |---|---|---|
 * | `getPricing` | anyone | the active plans with their monthly and yearly prices (the public Pricing page) |
 * | `getMyPlan` | the subscriber | the plan, usage (listings used of quota, credits left), the renewal, the open order, the payments |
 * | `subscribe` | a user with no live subscription | opens the order for a plan; Finance's confirmation starts the subscription |
 * | `renewSubscription` | the subscriber | the renewal order (also opened at T-7 and T-1 by the cron) |
 * | `upgradeSubscription` | the subscriber | the order for a bigger plan at full price; it starts at once and the rest of the old period comes back as credits |
 * | `downgradeSubscription` | the subscriber | a smaller plan from the end of the paid period (or take it back with `null`) |
 * | `cancelSubscription` | the subscriber | stop renewing at the end of the paid period (or take it back) |
 *
 * Every state change is SQL (`20261204200000_v2_subscriptions`): the doors check who the caller is, the guard entity `subscription`
 * checks each edge, and the cron body is `_subscription_tick`. This file asks the matrix (`order.create` to buy,
 * `subscription.manage` for what follows), maps a door's refusal to its bare code, and opens the orders (it needs `checkout`'s quote
 * and reference generator, which is why the renewal orders are made here and not in SQL).
 *
 * Refusals: `subscription_not_found`, `subscription_not_active`, `subscription_already_active`, `subscription_not_upgradable`,
 * `subscription_not_downgradable`, `subscription_plan_mismatch`, `subscription_order_open`, `plan_not_found`, `plan_not_available`,
 * `plan_not_allowed_for_account`, `product_not_available`.
 */

import { DomainError } from '../../core/errors';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { getPriceSheet, type BillingPeriodValue } from './catalog';
import { door } from './entitlements';
import { assertBillingOpen, isBillingOpen } from './flag-gate';
import { flagActorFor } from '../admin/flags';
import { checkout, getOrder, type OrderView } from './orders';
import type { AccountTypeValue, BoostCredits } from './plans';

export type SubscriptionStatusValue = 'active' | 'past_due' | 'lapsed' | 'cancelled';
export type MemberBadge = 'pro_member' | 'agency_member';

/** What a plan card needs, public. */
export interface PricingPlan {
  id: string;
  code: 'basic' | 'pro' | 'agency';
  name_en: string;
  name_am: string;
  listing_quota: number;
  monthly_boost_credits: BoostCredits;
  max_listing_duration_days: number;
  analytics: boolean;
  priority_support: boolean;
  badge: MemberBadge | null;
  allowed_account_types: AccountTypeValue[];
  /** `null`: the plan has no price in force for that period (decision Q1), so it cannot be bought that way yet. */
  prices: Record<BillingPeriodValue, { product_id: string; amount: string } | null>;
}

export interface Pricing {
  currency: 'ETB';
  vat_inclusive: true;
  plans: PricingPlan[];
}

interface PlanRow {
  id: string;
  code: PricingPlan['code'];
  name_en: string;
  name_am: string;
  listing_quota: number;
  monthly_boost_credits: BoostCredits;
  max_listing_duration_days: number;
  analytics: boolean;
  priority_support: boolean;
  badge: MemberBadge | null;
  allowed_account_types: string[];
}

/**
 * The plans that are on sale, with the price of each period. Public: a visitor sees what a plan costs before signing up. A plan with
 * a TBD term is never active (database CHECK), so every card here is complete. No plan while `v2_billing` or `v2_subscriptions` is off
 * for the caller (`identityId`, absent for a guest).
 */
export async function getPricing(tx: Tx, identityId?: string | null): Promise<Pricing> {
  // permissions: n/a — the plans and the price sheet are public by design (row security shows an anonymous caller only active plans).
  if (!(await isBillingOpen(tx, await flagActorFor(tx, identityId), 'v2_subscriptions'))) {
    return { currency: 'ETB', vat_inclusive: true, plans: [] };
  }
  const [plans, sheet] = await Promise.all([
    tx.$queryRaw<PlanRow[]>`
      SELECT id, code, name_en, name_am, listing_quota, monthly_boost_credits, max_listing_duration_days, analytics, priority_support,
             badge, allowed_account_types::text[] AS allowed_account_types
        FROM public.plans WHERE is_active ORDER BY sort_order, code`,
    getPriceSheet(tx, null),
  ]);
  const price = new Map<string, { product_id: string; amount: string }>();
  for (const item of sheet.items) {
    if (item.kind === 'subscription' && item.plan_id && item.billing_period) {
      price.set(`${item.plan_id}:${item.billing_period}`, { product_id: item.product_id, amount: item.amount });
    }
  }
  return {
    currency: 'ETB',
    vat_inclusive: true,
    plans: plans.map((p) => ({
      ...p,
      allowed_account_types: p.allowed_account_types as AccountTypeValue[],
      prices: { monthly: price.get(`${p.id}:monthly`) ?? null, yearly: price.get(`${p.id}:yearly`) ?? null },
    })),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// My plan
// ---------------------------------------------------------------------------------------------------------------------

export interface PlanRef {
  id: string;
  code: 'basic' | 'pro' | 'agency';
  name_en: string;
  name_am: string;
  listing_quota: number | null;
}

export interface SubscriptionView {
  id: string;
  status: SubscriptionStatusValue;
  plan: PlanRef & { monthly_boost_credits: BoostCredits | null; badge: MemberBadge | null };
  billing_period: BillingPeriodValue;
  current_period_start: string;
  current_period_end: string;
  /** Set while `past_due`: the last day the listings stay live without a payment. */
  grace_until: string | null;
  cancel_at_period_end: boolean;
  /** A downgrade waiting for the end of the paid period. */
  pending_plan: (PlanRef & { at: string }) | null;
  ended_at: string | null;
  end_reason: string | null;
}

export interface CreditStock {
  count: number;
  /** The earliest moment one of them runs out (monthly credits do not roll over); `null` when none expires. */
  expires_at: string | null;
}

export interface PlanUsage {
  /** Live listings (in review, live, paused, under offer) that hold one of the plan's slots. */
  listings_used: number;
  listing_quota: number;
  slots_available: number;
  credits: { premium: CreditStock; featured: CreditStock; refresh: CreditStock };
}

export interface PlanOrder {
  id: string;
  reference: string;
  status: string;
  total: string;
  expires_at: string;
  /** `start`, `renew` or `upgrade`. */
  action: string;
}

export interface PlanPayment {
  action: 'start' | 'renew' | 'upgrade';
  period_from: string;
  period_to: string;
  order_id: string;
  reference: string;
  status: string;
  total: string;
  confirmed_at: string | null;
}

export interface MyPlan {
  /** The live subscription (active or past due), else the latest one that ended, else `null`. */
  subscription: SubscriptionView | null;
  usage: PlanUsage | null;
  /** The renewal order that is open, if any. */
  renewal_order: PlanOrder | null;
  /** A start or upgrade order that is waiting for payment or for Finance. */
  open_order: PlanOrder | null;
  payments: PlanPayment[];
}

interface SubRow {
  id: string;
  status: SubscriptionStatusValue;
  billing_period: BillingPeriodValue;
  current_period_start: Date;
  current_period_end: Date;
  grace_until: Date | null;
  cancel_at_period_end: boolean;
  pending_plan_at: Date | null;
  ended_at: Date | null;
  end_reason: string | null;
  plan_id: string;
  plan_code: PlanRef['code'];
  plan_name_en: string;
  plan_name_am: string;
  plan_quota: number | null;
  plan_credits: BoostCredits | null;
  plan_badge: MemberBadge | null;
  pending_id: string | null;
  pending_code: PlanRef['code'] | null;
  pending_name_en: string | null;
  pending_name_am: string | null;
  pending_quota: number | null;
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

const OPEN_ORDER = `('awaiting_payment', 'payment_submitted', 'rejected')`;

/** The caller's subscription, what they have used of it, what is waiting on payment, and what they paid. Their own rows only (RLS). */
export async function getMyPlan(tx: Tx, actor: Actor): Promise<MyPlan> {
  // permissions: n/a — row security restricts every read below to the caller's own rows, and the filter says so too.
  const subs = await tx.$queryRaw<SubRow[]>`
    SELECT s.id, s.status::text AS status, s.billing_period::text AS billing_period, s.current_period_start, s.current_period_end,
           s.grace_until, s.cancel_at_period_end, s.pending_plan_at, s.ended_at, s.end_reason,
           pl.id AS plan_id, pl.code AS plan_code, pl.name_en AS plan_name_en, pl.name_am AS plan_name_am, pl.listing_quota AS plan_quota,
           pl.monthly_boost_credits AS plan_credits, pl.badge AS plan_badge,
           pp.id AS pending_id, pp.code AS pending_code, pp.name_en AS pending_name_en, pp.name_am AS pending_name_am,
           pp.listing_quota AS pending_quota
      FROM public.subscriptions s
      JOIN public.plans pl ON pl.id = s.plan_id
      LEFT JOIN public.plans pp ON pp.id = s.pending_plan_id
     WHERE s.user_id = ${actor.id}::uuid
     ORDER BY (s.status IN ('active', 'past_due')) DESC, s.created_at DESC
     LIMIT 1`;
  const s = subs[0];
  const payments = await tx.$queryRaw<
    { action: PlanPayment['action']; period_from: Date; period_to: Date; order_id: string; reference: string; status: string; total: string; confirmed_at: Date | null }[]
  >`
    SELECT sp.action, sp.period_from, sp.period_to, o.id AS order_id, o.reference, o.status::text AS status, o.total::text AS total, o.confirmed_at
      FROM public.subscription_payments sp
      JOIN public.subscriptions x ON x.id = sp.subscription_id
      JOIN public.order_items oi ON oi.id = sp.order_item_id
      JOIN public.orders o ON o.id = oi.order_id
     WHERE x.user_id = ${actor.id}::uuid
     ORDER BY sp.created_at DESC LIMIT 50`;

  const openOrders = await tx.$queryRawUnsafe<
    { id: string; reference: string; status: string; total: string; expires_at: Date; action: string; subscription_id: string | null }[]
  >(
    `SELECT o.id, o.reference, o.status::text AS status, o.total::text AS total, o.expires_at,
            coalesce(oi.meta ->> 'action', 'start') AS action, oi.meta ->> 'subscription_id' AS subscription_id
       FROM public.orders o
       JOIN public.order_items oi ON oi.order_id = o.id AND oi.product_kind = 'subscription'
      WHERE o.user_id = $1::uuid AND o.status IN ${OPEN_ORDER}
      ORDER BY o.created_at DESC LIMIT 5`,
    actor.id,
  );
  const asOrder = (o: (typeof openOrders)[number]): PlanOrder => ({
    id: o.id, reference: o.reference, status: o.status, total: o.total, expires_at: o.expires_at.toISOString(), action: o.action,
  });
  const renewal = openOrders.find((o) => o.action === 'renew' && o.subscription_id === s?.id);
  const open = openOrders.find((o) => o.action !== 'renew');

  const view = s
    ? ({
        id: s.id,
        status: s.status,
        plan: { id: s.plan_id, code: s.plan_code, name_en: s.plan_name_en, name_am: s.plan_name_am, listing_quota: s.plan_quota, monthly_boost_credits: s.plan_credits, badge: s.plan_badge },
        billing_period: s.billing_period,
        current_period_start: s.current_period_start.toISOString(),
        current_period_end: s.current_period_end.toISOString(),
        grace_until: iso(s.grace_until),
        cancel_at_period_end: s.cancel_at_period_end,
        pending_plan:
          s.pending_id && s.pending_code && s.pending_name_en && s.pending_name_am && s.pending_plan_at
            ? { id: s.pending_id, code: s.pending_code, name_en: s.pending_name_en, name_am: s.pending_name_am, listing_quota: s.pending_quota, at: s.pending_plan_at.toISOString() }
            : null,
        ended_at: iso(s.ended_at),
        end_reason: s.end_reason,
      } satisfies SubscriptionView)
    : null;

  return {
    subscription: view,
    usage: s && (s.status === 'active' || s.status === 'past_due') ? await usageOf(tx, actor.id, s) : null,
    renewal_order: renewal ? asOrder(renewal) : null,
    open_order: open ? asOrder(open) : null,
    payments: payments.map((p) => ({
      action: p.action,
      period_from: p.period_from.toISOString(),
      period_to: p.period_to.toISOString(),
      order_id: p.order_id,
      reference: p.reference,
      status: p.status,
      total: p.total,
      confirmed_at: iso(p.confirmed_at),
    })),
  };
}

async function usageOf(tx: Tx, userId: string, s: SubRow): Promise<PlanUsage> {
  const used = await tx.$queryRaw<{ used: number; available: number }[]>`
    SELECT count(*) FILTER (WHERE e.status = 'consumed' AND l.id IS NOT NULL
                              AND l.status IN ('pending_review', 'active', 'paused', 'under_offer'))::integer AS used,
           count(*) FILTER (WHERE e.status = 'available' AND (e.valid_until IS NULL OR e.valid_until > now()))::integer AS available
      FROM public.entitlements e
      LEFT JOIN public.listings l ON l.id = e.consumed_by_listing_id AND l.deleted_at IS NULL
     WHERE e.subscription_id = ${s.id}::uuid AND e.kind = 'listing_slot'`;
  const stock = await tx.$queryRaw<{ kind: string; n: number; expires_at: Date | null }[]>`
    SELECT e.kind::text AS kind, count(*)::integer AS n, min(e.valid_until) AS expires_at
      FROM public.entitlements e
     WHERE e.user_id = ${userId}::uuid AND e.status = 'available' AND e.source IN ('subscription', 'credit')
       AND e.kind IN ('boost_premium', 'boost_featured', 'refresh') AND (e.valid_until IS NULL OR e.valid_until > now())
     GROUP BY e.kind`;
  const credit = (kind: string): CreditStock => {
    const r = stock.find((x) => x.kind === kind);
    return { count: r?.n ?? 0, expires_at: iso(r?.expires_at ?? null) };
  };
  return {
    listings_used: used[0]?.used ?? 0,
    listing_quota: s.plan_quota ?? 0,
    slots_available: used[0]?.available ?? 0,
    credits: { premium: credit('boost_premium'), featured: credit('boost_featured'), refresh: credit('refresh') },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The orders
// ---------------------------------------------------------------------------------------------------------------------

async function peekProduct(tx: Tx, planId: string, period: BillingPeriodValue, action: 'start' | 'upgrade'): Promise<string> {
  return door(tx, async () => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT public._peek_subscription_product(${planId}::uuid, ${period}::"BillingPeriod", ${action}::text) AS id`;
    const id = rows[0]?.id;
    if (!id) throw new DomainError('product_not_available');
    return id;
  });
}

interface LiveSub {
  id: string;
  plan_id: string;
  pending_plan_id: string | null;
  billing_period: BillingPeriodValue;
  status: SubscriptionStatusValue;
  cancel_at_period_end: boolean;
}

async function liveSubscription(tx: Tx, userId: string): Promise<LiveSub | null> {
  const rows = await tx.$queryRaw<LiveSub[]>`
    SELECT id, plan_id, pending_plan_id, billing_period::text AS billing_period, status::text AS status, cancel_at_period_end
      FROM public.subscriptions WHERE user_id = ${userId}::uuid AND status IN ('active', 'past_due')`;
  return rows[0] ?? null;
}

/** An order of this user that is still open and holds a subscription line of this kind, or `null`. */
async function openOrderFor(tx: Tx, userId: string, action: 'start' | 'upgrade' | 'renew', subscriptionId: string | null): Promise<string | null> {
  const rows = await tx.$queryRawUnsafe<{ id: string }[]>(
    `SELECT o.id FROM public.orders o
      WHERE o.user_id = $1::uuid AND o.status IN ${OPEN_ORDER}
        AND EXISTS (SELECT 1 FROM public.order_items oi
                     WHERE oi.order_id = o.id AND oi.product_kind = 'subscription' AND coalesce(oi.meta ->> 'action', 'start') = $2
                       AND ($3::text IS NULL OR oi.meta ->> 'subscription_id' = $3))
      ORDER BY o.created_at DESC LIMIT 1`,
    userId, action, subscriptionId,
  );
  return rows[0]?.id ?? null;
}

/** Opens the order that, once Finance confirms it, starts a subscription. An order already waiting for that plan is handed back, not doubled. */
export async function subscribe(tx: Tx, actor: Actor, input: { plan_id: string; billing_period: BillingPeriodValue }): Promise<OrderView> {
  assertCan(actor, 'order.create', { ownerId: actor.id });
  await assertBillingOpen(tx, actor, 'v2_subscriptions');
  const productId = await peekProduct(tx, input.plan_id, input.billing_period, 'start');
  const waiting = await openOrderFor(tx, actor.id, 'start', null);
  if (waiting) {
    const order = await getOrder(tx, actor, { id: waiting });
    if (order.items.some((i) => i.target_plan_id === input.plan_id)) return order;
    throw new DomainError('subscription_order_open');
  }
  return checkout(tx, actor, {
    items: [{ product_id: productId, quantity: 1, target_plan_id: input.plan_id, meta: { action: 'start' } }],
  });
}

/**
 * The renewal order of the caller's subscription: the open one if there is, else a new one for the plan the next period is on (a
 * downgrade that waits prices the order that comes after it). `product_not_available` when that plan is not on sale at a price.
 * Also what the cron opens at T-7 and T-1, as the subscriber, so the quote, the reference and the audit trail are the ordinary ones.
 */
export async function ensureRenewalOrder(tx: Tx, actor: Actor, subscriptionId?: string): Promise<OrderView> {
  assertCan(actor, 'subscription.manage', { ownerId: actor.id });
  await assertBillingOpen(tx, actor, 'v2_subscriptions');
  const sub = await liveSubscription(tx, actor.id);
  if (!sub || (subscriptionId && sub.id !== subscriptionId)) throw new DomainError('subscription_not_found');
  const waiting = await openOrderFor(tx, actor.id, 'renew', sub.id);
  if (waiting) return getOrder(tx, actor, { id: waiting });

  const planId = sub.pending_plan_id ?? sub.plan_id;
  const products = await tx.$queryRaw<{ id: string }[]>`
    SELECT cp.id FROM public.catalog_products cp
     WHERE cp.kind = 'subscription' AND cp.plan_id = ${planId}::uuid AND cp.billing_period = ${sub.billing_period}::"BillingPeriod" AND cp.is_active`;
  const product = products[0];
  if (!product) throw new DomainError('product_not_available');
  return checkout(tx, actor, {
    items: [{ product_id: product.id, quantity: 1, target_plan_id: planId, meta: { action: 'renew', subscription_id: sub.id } }],
  });
}

export const renewSubscription = ensureRenewalOrder;

/**
 * The order for a bigger plan at its full price (same billing period). Finance's confirmation starts it at once: the old subscription
 * ends, the listings it backed stay live on the new one, and the unexpired share of the old period is credited as listing slots and
 * boost credits (`_sub_prorata_credits`). A renewal that is already with Finance must be settled first.
 */
export async function upgradeSubscription(tx: Tx, actor: Actor, input: { plan_id: string }): Promise<OrderView> {
  assertCan(actor, 'subscription.manage', { ownerId: actor.id });
  await assertBillingOpen(tx, actor, 'v2_subscriptions');
  const sub = await liveSubscription(tx, actor.id);
  if (!sub) throw new DomainError('subscription_not_found');
  if (sub.status !== 'active') throw new DomainError('subscription_not_upgradable');
  const productId = await peekProduct(tx, input.plan_id, sub.billing_period, 'upgrade');
  const submitted = await tx.$queryRaw<{ id: string }[]>`
    SELECT o.id FROM public.orders o
     WHERE o.user_id = ${actor.id}::uuid AND o.status = 'payment_submitted'
       AND EXISTS (SELECT 1 FROM public.order_items oi WHERE oi.order_id = o.id AND oi.meta ->> 'subscription_id' = ${sub.id}::text)
     LIMIT 1`;
  if (submitted.length > 0) throw new DomainError('subscription_order_open');

  const waiting = await openOrderFor(tx, actor.id, 'upgrade', sub.id);
  if (waiting) {
    const order = await getOrder(tx, actor, { id: waiting });
    if (order.items.some((i) => i.target_plan_id === input.plan_id)) return order;
    throw new DomainError('subscription_order_open');
  }
  return checkout(tx, actor, {
    items: [{ product_id: productId, quantity: 1, target_plan_id: input.plan_id, meta: { action: 'upgrade', subscription_id: sub.id } }],
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The subscriber's doors
// ---------------------------------------------------------------------------------------------------------------------

/** A downgrade from the end of the paid period; `plan_id: null` takes a waiting one back. The renewal order that waits is replaced. */
export async function downgradeSubscription(tx: Tx, actor: Actor, input: { plan_id: string | null }): Promise<{ ok: true }> {
  assertCan(actor, 'subscription.manage', { ownerId: actor.id });
  const sub = await liveSubscription(tx, actor.id);
  if (!sub) throw new DomainError('subscription_not_found');
  await door(tx, async () => {
    await tx.$queryRaw`SELECT public._downgrade_my_subscription(${sub.id}::uuid, ${input.plan_id}::uuid)`;
  });
  return { ok: true };
}

/** Stop renewing at the end of the paid period (`cancel: true`), or take that back. Nothing is refunded and nothing ends early. */
export async function cancelSubscription(tx: Tx, actor: Actor, input: { cancel: boolean }): Promise<{ cancel_at_period_end: boolean }> {
  assertCan(actor, 'subscription.manage', { ownerId: actor.id });
  const sub = await liveSubscription(tx, actor.id);
  if (!sub) throw new DomainError('subscription_not_found');
  await door(tx, async () => {
    await tx.$queryRaw`SELECT public._cancel_my_subscription(${sub.id}::uuid, ${input.cancel}::boolean)`;
  });
  return { cancel_at_period_end: input.cancel };
}

// ---------------------------------------------------------------------------------------------------------------------
// The cron
// ---------------------------------------------------------------------------------------------------------------------

export interface SubscriptionTickResult {
  past_due: number;
  lapsed: number;
  cancelled: number;
  plan_changes: number;
  credit_windows: number;
  listings_paused: number;
}

/**
 * One pass of the `subscription-cycle` cron (service role): periods that ended (past due, or cancelled when it was asked), grace that
 * ran out (lapsed, the overflow listings paused), downgrades that fell due, and the next month's credits. One statement, one
 * transaction.
 */
export async function runSubscriptionTick(db: Pick<Tx, '$queryRaw'>): Promise<SubscriptionTickResult> {
  // permissions: n/a — the cron connects as the service role; no request role can run `_subscription_tick`.
  const rows = await db.$queryRaw<SubscriptionTickResult[]>`
    SELECT past_due, lapsed, cancelled, plan_changes, credit_windows, listings_paused FROM public._subscription_tick()`;
  const r = rows[0];
  return {
    past_due: r?.past_due ?? 0,
    lapsed: r?.lapsed ?? 0,
    cancelled: r?.cancelled ?? 0,
    plan_changes: r?.plan_changes ?? 0,
    credit_windows: r?.credit_windows ?? 0,
    listings_paused: r?.listings_paused ?? 0,
  };
}

export interface RenewalDue {
  subscription_id: string;
  user_id: string;
  plan_id: string;
  billing_period: BillingPeriodValue;
  current_period_end: Date;
  /** `7d`, `1d` (a reminder is due and an order should be open) or `past_due` (only an order is due). */
  due_window: '7d' | '1d' | 'past_due';
  open_order_id: string | null;
}

export async function listRenewalsDue(db: Pick<Tx, '$queryRaw'>): Promise<RenewalDue[]> {
  // permissions: n/a — the cron connects as the service role; no request role can run `_subscription_renewals_due`.
  return db.$queryRaw<RenewalDue[]>`
    SELECT subscription_id, user_id, plan_id, billing_period::text AS billing_period, current_period_end, due_window, open_order_id
      FROM public._subscription_renewals_due()`;
}

/** Marks a T-7 / T-1 window handled and queues its reminder. Call it after the order is open, so a failed order is tried again. */
export async function markRenewalNotified(db: Pick<Tx, '$queryRaw'>, subscriptionId: string, window: '7d' | '1d'): Promise<void> {
  // permissions: n/a — the cron connects as the service role.
  await db.$queryRaw`SELECT public._mark_subscription_renewal(${subscriptionId}::uuid, ${window}::text)`;
}
