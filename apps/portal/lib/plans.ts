/**
 * The plan editor's form state as pure functions (S4.1), so `billing.test.ts` can pin it: a plan as text fields, the "is it complete"
 * rule that mirrors the database CHECK `plans_active_needs_terms`, and the patch the action takes. A field left empty is TBD
 * (decision Q1) and becomes `null`.
 */
import type { AccountTypeValue, Plan, PlanPatch } from '@Gezalink/api/modules/billing';

export interface PlanDraft {
  name_en: string;
  name_am: string;
  listing_quota: string;
  max_listing_duration_days: string;
  premium: string;
  featured: string;
  refresh: string;
  analytics: boolean;
  priority_support: boolean;
  allowed_account_types: AccountTypeValue[];
  is_active: boolean;
  sort_order: string;
}

/** The badge a plan confers, in the words an admin reads. It is a status badge, so it never says "verified" (decision D17). */
export const BADGE_WORDING: Record<string, string> = {
  pro_member: 'Members show a Pro member badge while the plan is paid. It is hidden the moment the plan lapses.',
  agency_member: 'Members show an Agency member badge while the plan is paid. It is hidden the moment the plan lapses.',
};

const text = (n: number | null | undefined): string => (n === null || n === undefined ? '' : String(n));

export function planDraft(plan: Plan): PlanDraft {
  return {
    name_en: plan.name_en,
    name_am: plan.name_am,
    listing_quota: text(plan.listing_quota),
    max_listing_duration_days: text(plan.max_listing_duration_days),
    premium: text(plan.monthly_boost_credits?.premium),
    featured: text(plan.monthly_boost_credits?.featured),
    refresh: text(plan.monthly_boost_credits?.refresh),
    analytics: plan.analytics,
    priority_support: plan.priority_support,
    allowed_account_types: [...plan.allowed_account_types],
    is_active: plan.is_active,
    sort_order: String(plan.sort_order),
  };
}

const blank = (s: string) => s.trim() === '';

/** Every term filled in: the rule a plan needs before it can be on sale. */
export function planTermsComplete(d: PlanDraft): boolean {
  return ![d.listing_quota, d.max_listing_duration_days, d.premium, d.featured, d.refresh].some(blank);
}

const WHOLE = /^\d{1,6}$/;

/** The patch for the action, or the bare code of what is wrong with the form (a key of `BILLING_ERRORS`). */
export function planPatchFromDraft(d: PlanDraft): { patch: PlanPatch } | { error: string } {
  const count = (s: string, min: number, max: number, code: string): number | null | { error: string } => {
    if (blank(s)) return null;
    if (!WHOLE.test(s.trim())) return { error: code };
    const n = Number(s.trim());
    return n < min || n > max ? { error: code } : n;
  };
  const quota = count(d.listing_quota, 0, 100000, 'invalid_listing_quota');
  const duration = count(d.max_listing_duration_days, 1, 366, 'invalid_listing_duration');
  const premium = count(d.premium, 0, 9999, 'invalid_boost_credits');
  const featured = count(d.featured, 0, 9999, 'invalid_boost_credits');
  const refresh = count(d.refresh, 0, 9999, 'invalid_boost_credits');
  const order = count(d.sort_order, 0, 10000, 'invalid_sort_order');
  for (const v of [quota, duration, premium, featured, refresh, order]) if (v !== null && typeof v === 'object') return v;
  if (order === null) return { error: 'invalid_sort_order' };

  const credits = [premium, featured, refresh];
  const some = credits.some((c) => c !== null);
  if (some && credits.some((c) => c === null)) return { error: 'invalid_boost_credits' };

  if (d.name_en.trim() === '' || d.name_en.trim().length > 60 || d.name_am.trim() === '' || d.name_am.trim().length > 60) return { error: 'invalid_plan_name' };
  if (d.allowed_account_types.length === 0) return { error: 'invalid_account_types' };
  if (d.is_active && !planTermsComplete(d)) return { error: 'plan_incomplete' };

  return {
    patch: {
      name_en: d.name_en.trim(),
      name_am: d.name_am.trim(),
      listing_quota: quota as number | null,
      max_listing_duration_days: duration as number | null,
      monthly_boost_credits: some ? { premium: premium as number, featured: featured as number, refresh: refresh as number } : null,
      analytics: d.analytics,
      priority_support: d.priority_support,
      allowed_account_types: d.allowed_account_types,
      is_active: d.is_active,
      sort_order: order as number,
    },
  };
}
