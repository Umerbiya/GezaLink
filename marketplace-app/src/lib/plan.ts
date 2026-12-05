import type { MyPlan, PricingPlan, BillingPeriod } from '@/services/api/plan-repo';

/**
 * What the Plan & billing screen shows and offers, from the server's `MyPlan` (S6.4). Pure. The server owns every rule (the doors refuse
 * what the status does not allow); these only choose which buttons to draw, the way `listing-status.ts` does for a listing.
 */

export type PlanState = 'none' | 'active' | 'past_due' | 'ended';

export function planState(plan: MyPlan | null): PlanState {
  const s = plan?.subscription;
  if (!s) return 'none';
  if (s.status === 'active') return 'active';
  if (s.status === 'past_due') return 'past_due';
  return 'ended';
}

export interface PlanActions {
  /** Pick a plan to start (no live plan). */
  canSubscribe: boolean;
  /** Pay for the next period (a live plan, no renewal order is open or one is). */
  canRenew: boolean;
  canUpgrade: boolean;
  canDowngrade: boolean;
  /** `cancel` turns renewal off; `resume` turns it back on. */
  cancelAction: 'cancel' | 'resume' | null;
}

export function planActions(plan: MyPlan | null): PlanActions {
  const state = planState(plan);
  const s = plan?.subscription;
  const live = state === 'active' || state === 'past_due';
  return {
    canSubscribe: state === 'none' || state === 'ended',
    canRenew: live,
    canUpgrade: state === 'active' && !plan?.open_order,
    canDowngrade: state === 'active',
    cancelAction: !s || !live ? null : s.cancel_at_period_end ? 'resume' : 'cancel',
  };
}

/** Whole days from `now` to `iso`, rounded up, never below zero. */
export function daysUntil(iso: string, now: number = Date.now()): number {
  const ms = Date.parse(iso) - now;
  return Number.isFinite(ms) ? Math.max(0, Math.ceil(ms / 86_400_000)) : 0;
}

/** The plans the caller may start or move to: on sale at a price for the period, and open to their account type. */
export function buyablePlans(plans: PricingPlan[], period: BillingPeriod, accountType: 'individual' | 'agency' | 'none'): PricingPlan[] {
  return plans.filter((p) => p.prices[period] !== null && (accountType === 'none' || p.allowed_account_types.includes(accountType)));
}

/** A plan bigger than `current` (by listing quota): what an upgrade can reach. */
export function upgradeTargets(plans: PricingPlan[], currentQuota: number): PricingPlan[] {
  return plans.filter((p) => p.listing_quota > currentQuota);
}
