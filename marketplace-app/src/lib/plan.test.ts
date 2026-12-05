import { describe, expect, it } from '@jest/globals';

import { buyablePlans, daysUntil, planActions, planState, upgradeTargets } from '@/lib/plan';
import type { MyPlan, PricingPlan } from '@/services/api/plan-repo';

const ref = { id: 'p1', code: 'pro' as const, name_en: 'Pro', name_am: 'ፕሮ', listing_quota: 10 };
const sub = (over: Partial<NonNullable<MyPlan['subscription']>> = {}): NonNullable<MyPlan['subscription']> => ({
  id: 's1',
  status: 'active',
  plan: { ...ref, monthly_boost_credits: null, badge: 'pro_member' },
  billing_period: 'monthly',
  current_period_start: '2026-12-01T00:00:00.000Z',
  current_period_end: '2027-01-01T00:00:00.000Z',
  grace_until: null,
  cancel_at_period_end: false,
  pending_plan: null,
  ended_at: null,
  end_reason: null,
  ...over,
});
const planOf = (subscription: MyPlan['subscription'], over: Partial<MyPlan> = {}): MyPlan => ({
  subscription,
  usage: null,
  renewal_order: null,
  open_order: null,
  payments: [],
  ...over,
});

describe('planState and planActions', () => {
  it('a member with no plan can only subscribe', () => {
    expect(planState(planOf(null))).toBe('none');
    expect(planActions(planOf(null))).toEqual({ canSubscribe: true, canRenew: false, canUpgrade: false, canDowngrade: false, cancelAction: null });
  });

  it('an active plan can renew, upgrade, move down and stop renewing', () => {
    expect(planActions(planOf(sub()))).toEqual({ canSubscribe: false, canRenew: true, canUpgrade: true, canDowngrade: true, cancelAction: 'cancel' });
  });

  it('a plan that will not renew offers to keep renewing', () => {
    expect(planActions(planOf(sub({ cancel_at_period_end: true }))).cancelAction).toBe('resume');
  });

  it('an order waiting on payment closes the upgrade door, as the server does', () => {
    const open = { id: 'o1', reference: 'GZ-1', status: 'awaiting_payment', total: '100.00', expires_at: '2026-12-09T00:00:00.000Z', action: 'upgrade' };
    expect(planActions(planOf(sub(), { open_order: open })).canUpgrade).toBe(false);
  });

  it('a past-due plan can be renewed but not upgraded or moved down', () => {
    const a = planActions(planOf(sub({ status: 'past_due' })));
    expect(planState(planOf(sub({ status: 'past_due' })))).toBe('past_due');
    expect([a.canRenew, a.canUpgrade, a.canDowngrade, a.canSubscribe]).toEqual([true, false, false, false]);
  });

  it('an ended plan starts over', () => {
    for (const status of ['lapsed', 'cancelled'] as const) {
      const p = planOf(sub({ status }));
      expect([status, planState(p), planActions(p).canSubscribe, planActions(p).canRenew, planActions(p).cancelAction]).toEqual([status, 'ended', true, false, null]);
    }
  });
});

describe('daysUntil', () => {
  const now = Date.parse('2026-12-05T12:00:00.000Z');
  it('rounds up and never goes below zero', () => {
    expect(daysUntil('2026-12-06T00:00:00.000Z', now)).toBe(1);
    expect(daysUntil('2026-12-05T12:00:01.000Z', now)).toBe(1);
    expect(daysUntil('2026-12-04T00:00:00.000Z', now)).toBe(0);
    expect(daysUntil('not a date', now)).toBe(0);
  });
});

describe('the plan lists', () => {
  const plan = (id: string, quota: number, monthly: string | null, types: ('individual' | 'agency')[]): PricingPlan => ({
    id,
    code: 'basic',
    name_en: id,
    name_am: id,
    listing_quota: quota,
    monthly_boost_credits: { premium: 0, featured: 0, refresh: 0 },
    max_listing_duration_days: 60,
    analytics: false,
    priority_support: false,
    badge: null,
    allowed_account_types: types,
    prices: { monthly: monthly ? { product_id: `${id}-m`, amount: monthly } : null, yearly: null },
  });
  const plans = [plan('basic', 3, '500.00', ['individual']), plan('pro', 10, '1500.00', ['individual', 'agency']), plan('agency', 50, null, ['agency'])];

  it('offers only plans with a price for the period and open to the account type', () => {
    expect(buyablePlans(plans, 'monthly', 'individual').map((p) => p.id)).toEqual(['basic', 'pro']);
    expect(buyablePlans(plans, 'monthly', 'agency').map((p) => p.id)).toEqual(['pro']);
    expect(buyablePlans(plans, 'yearly', 'individual')).toEqual([]);
  });

  it('upgrades only to a bigger quota', () => {
    expect(upgradeTargets(plans, 10).map((p) => p.id)).toEqual(['agency']);
    expect(upgradeTargets(plans, 50)).toEqual([]);
  });
});
