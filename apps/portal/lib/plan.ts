/**
 * The vocabulary of the Pricing page and "My plan" (S4.6), as pure data and functions so `plan.test.ts` can pin it and the components
 * stay layout only. Client components cannot import a module's index (it is server code), so the shapes come in as types only.
 */
import type { MyPlan, PricingPlan, SubscriptionView } from '@Gezalink/api/modules/billing';

export type PlanState = 'none' | 'active' | 'cancelling' | 'past_due' | 'ended';

/** What the page says about the subscription, in one word. `cancelling` is an active plan that will not renew. */
export function planState(sub: SubscriptionView | null): PlanState {
  if (!sub) return 'none';
  if (sub.status === 'past_due') return 'past_due';
  if (sub.status === 'lapsed' || sub.status === 'cancelled') return 'ended';
  return sub.cancel_at_period_end ? 'cancelling' : 'active';
}

/** The refusals a subscriber can meet, each with a sentence in `pricing.errors` and `plan.errors`. */
export const PLAN_ERROR_CODES = [
  'subscription_already_active',
  'subscription_not_found',
  'subscription_not_active',
  'subscription_not_upgradable',
  'subscription_not_downgradable',
  'subscription_plan_mismatch',
  'subscription_order_open',
  'plan_not_found',
  'plan_not_available',
  'plan_not_allowed_for_account',
  'product_not_available',
  'account_suspended',
  'forbidden',
  'feature_disabled',
] as const;

/** `errors.<code>` for a code the screens have a sentence for, else `errors.generic`. The code travels in `message` (bare, stable). */
export function planErrorKey(error: { code?: string; message?: string } | null | undefined): string {
  if (error?.code === 'UNAUTHENTICATED') return 'errors.UNAUTHENTICATED';
  const code = error?.message ?? '';
  return `errors.${(PLAN_ERROR_CODES as readonly string[]).includes(code) ? code : 'generic'}`;
}

/**
 * The Pricing page's sentences about a single posting fee, which only exists while posting is charged (`billing_enforce`, dec-23 4.3).
 * Keys under `pricing`.
 */
export function pricingWords(feesCharged: boolean): { subtitleExtra: 'subtitlePostingFee' | null; emptyBody: 'emptyBody' | 'emptyBodyFree' } {
  return feesCharged ? { subtitleExtra: 'subtitlePostingFee', emptyBody: 'emptyBody' } : { subtitleExtra: null, emptyBody: 'emptyBodyFree' };
}

/** 0 to 100, for a usage bar. A quota of nothing is an empty bar, not a division by zero. */
export function usagePercent(used: number, quota: number): number {
  if (!(quota > 0) || !(used > 0)) return 0;
  return Math.min(100, Math.round((used / quota) * 100));
}

/** Whole days from `now` to `iso`, rounded up, never below zero. */
export function daysLeft(iso: string, now: Date = new Date()): number {
  return Math.max(0, Math.ceil((new Date(iso).getTime() - now.getTime()) / 86_400_000));
}

/** What a year costs less than twelve months, as a whole percent; `null` when either price is missing or the year is not cheaper. */
export function yearlySavingPercent(monthly: string | null | undefined, yearly: string | null | undefined): number | null {
  if (!monthly || !yearly) return null;
  const m = Number(monthly) * 12;
  const y = Number(yearly);
  if (!(m > 0) || !(y > 0) || y >= m) return null;
  return Math.round(((m - y) / m) * 100);
}

export type ChangeKind = 'current' | 'upgrade' | 'downgrade';

/** How a plan relates to the one the user is on: the bigger quota is the upgrade. */
export function changeKind(current: { plan: { code: string; listing_quota: number | null } } | null, plan: Pick<PricingPlan, 'code' | 'listing_quota'>): ChangeKind | null {
  if (!current) return null;
  if (current.plan.code === plan.code) return 'current';
  return plan.listing_quota > (current.plan.listing_quota ?? 0) ? 'upgrade' : 'downgrade';
}

/** Which action the plan page offers for an order that is open: pay it. */
export function hasOpenOrder(plan: MyPlan): boolean {
  return Boolean(plan.open_order || plan.renewal_order);
}

/** The badge a plan confers, as the key under `badges` the UI already has. A status badge: never "verified". */
export const MEMBER_BADGE_LABEL: Record<'pro_member' | 'agency_member', string> = {
  pro_member: 'Pro member',
  agency_member: 'Agency member',
};
