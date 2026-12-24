import { describe, expect, it } from '@jest/globals';

import { billingRecordsOpen, boostOffered, plansOpen } from '@/lib/app-flags';

const flags = (on: string[]) => (key: string) => on.includes(key);

describe('flag rules, the same as the web (dec-23 APP-01, ACC-06)', () => {
  it('opens plans only with billing and subscriptions both on', () => {
    expect(plansOpen(flags(['v2_billing', 'v2_subscriptions']))).toBe(true);
    expect(plansOpen(flags(['v2_subscriptions']))).toBe(false);
    expect(plansOpen(flags(['v2_billing']))).toBe(false);
    expect(plansOpen(flags([]))).toBe(false);
  });

  it('offers Boost only with billing and boosts both on', () => {
    expect(boostOffered(flags(['v2_billing', 'v2_boosts']))).toBe(true);
    expect(boostOffered(flags(['v2_boosts']))).toBe(false);
    expect(boostOffered(flags(['v2_billing']))).toBe(false);
  });

  it('keeps orders and invoices open to anyone who already has an order, billing on or off', () => {
    expect(billingRecordsOpen(flags(['v2_billing']), 0)).toBe(true);
    expect(billingRecordsOpen(flags([]), 2)).toBe(true);
    expect(billingRecordsOpen(flags([]), 0)).toBe(false);
  });
});
