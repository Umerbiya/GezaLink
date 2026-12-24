import { describe, expect, it } from 'vitest';
import type { SubscriptionView } from '@Gezalink/api/modules/billing';
import { changeKind, daysLeft, planErrorKey, planState, PLAN_ERROR_CODES, usagePercent, yearlySavingPercent, pricingWords } from './plan';
import en from '../messages/en.json';
import am from '../messages/am.json';

const sub = (over: Partial<SubscriptionView>): SubscriptionView => ({
  id: 's', status: 'active', plan: { id: 'p', code: 'pro', name_en: 'Pro', name_am: 'ፕሮ', listing_quota: 25, monthly_boost_credits: null, badge: 'pro_member' },
  billing_period: 'monthly', current_period_start: '2026-12-01T00:00:00Z', current_period_end: '2027-01-01T00:00:00Z', grace_until: null,
  cancel_at_period_end: false, pending_plan: null, ended_at: null, end_reason: null, ...over,
});

describe('planState', () => {
  it('names each situation once', () => {
    expect(planState(null)).toBe('none');
    expect(planState(sub({}))).toBe('active');
    expect(planState(sub({ cancel_at_period_end: true }))).toBe('cancelling');
    expect(planState(sub({ status: 'past_due', grace_until: '2027-01-08T00:00:00Z' }))).toBe('past_due');
    expect(planState(sub({ status: 'lapsed' }))).toBe('ended');
    expect(planState(sub({ status: 'cancelled' }))).toBe('ended');
  });
});

describe('numbers', () => {
  it('usagePercent clamps and never divides by zero', () => {
    expect(usagePercent(0, 0)).toBe(0);
    expect(usagePercent(3, 0)).toBe(0);
    expect(usagePercent(5, 25)).toBe(20);
    expect(usagePercent(30, 25)).toBe(100);
    expect(usagePercent(-1, 25)).toBe(0);
  });
  it('daysLeft rounds up and stops at zero', () => {
    const now = new Date('2026-12-01T00:00:00Z');
    expect(daysLeft('2026-12-08T00:00:00Z', now)).toBe(7);
    expect(daysLeft('2026-12-01T01:00:00Z', now)).toBe(1);
    expect(daysLeft('2026-11-01T00:00:00Z', now)).toBe(0);
  });
  it('yearlySavingPercent is the discount against twelve months, or null', () => {
    expect(yearlySavingPercent('1000.00', '10000.00')).toBe(17);
    expect(yearlySavingPercent('1000.00', '12000.00')).toBeNull();
    expect(yearlySavingPercent('1000.00', null)).toBeNull();
    expect(yearlySavingPercent(null, '10000.00')).toBeNull();
  });
});

describe('changeKind', () => {
  it('compares quotas', () => {
    const cur = { plan: { code: 'pro', listing_quota: 25 } };
    expect(changeKind(null, { code: 'pro', listing_quota: 25 })).toBeNull();
    expect(changeKind(cur, { code: 'pro', listing_quota: 25 })).toBe('current');
    expect(changeKind(cur, { code: 'agency', listing_quota: 100 })).toBe('upgrade');
    expect(changeKind(cur, { code: 'basic', listing_quota: 5 })).toBe('downgrade');
  });
});

describe('error copy', () => {
  it('maps a known code and falls back to generic', () => {
    expect(planErrorKey({ message: 'plan_not_allowed_for_account' })).toBe('errors.plan_not_allowed_for_account');
    expect(planErrorKey({ message: 'weird' })).toBe('errors.generic');
    expect(planErrorKey({ code: 'UNAUTHENTICATED' })).toBe('errors.UNAUTHENTICATED');
    expect(planErrorKey(null)).toBe('errors.generic');
  });
  it.each(['pricing', 'plan'] as const)('every code has a sentence in %s, in both languages', (ns) => {
    for (const messages of [en, am]) {
      const errors = messages[ns].errors as Record<string, string>;
      for (const code of [...PLAN_ERROR_CODES, 'UNAUTHENTICATED', 'generic']) {
        expect(typeof errors[code], `${ns}.errors.${code}`).toBe('string');
        expect(errors[code]!.length).toBeGreaterThanOrEqual(8);
      }
    }
  });
});

describe('pricingWords (dec-23 4.3)', () => {
  it('mentions a posting fee only when posting is charged', () => {
    expect(pricingWords(true)).toEqual({ subtitleExtra: 'subtitlePostingFee', emptyBody: 'emptyBody' });
    expect(pricingWords(false)).toEqual({ subtitleExtra: null, emptyBody: 'emptyBodyFree' });
  });
});
