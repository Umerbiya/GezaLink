import { describe, expect, it } from '@jest/globals';

import { boostOffered, plansOpen } from '@/lib/app-flags';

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
});
