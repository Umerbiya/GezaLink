import { describe, expect, it } from '@jest/globals';
import { getRenewalState } from '@/lib/renewal';
import type { MyListing } from '@/types/listing-management';

const DAY_MS = 24 * 60 * 60 * 1000;

function listing(overrides: Partial<MyListing> = {}): MyListing {
  return {
    id: '1',
    title: 'Test listing',
    price: 10000,
    purpose: 'rent',
    propertyType: 'apartment',
    status: 'active',
    isPublic: true,
    isBoosted: false,
    isDemoted: false,
    createdAt: new Date().toISOString(),
    subcityName: 'Bole',
    ...overrides,
  };
}

const daysAgo = (n: number) => new Date(Date.now() - n * DAY_MS).toISOString();

describe('getRenewalState', () => {
  it('returns ok with no action for non-active listings', () => {
    const s = getRenewalState(listing({ status: 'draft', lastRenewedAt: daysAgo(90) }));
    expect(s.level).toBe('ok');
    expect(s.needsRenewal).toBe(false);
  });

  it('is ok for a freshly renewed active listing', () => {
    const s = getRenewalState(listing({ lastRenewedAt: daysAgo(5) }));
    expect(s.level).toBe('ok');
    expect(s.needsRenewal).toBe(false);
  });

  it('warns from day 25 (approaching demotion)', () => {
    const s = getRenewalState(listing({ lastRenewedAt: daysAgo(26) }));
    expect(s.level).toBe('warn');
    expect(s.needsRenewal).toBe(true);
  });

  it('escalates to danger past day 30', () => {
    const s = getRenewalState(listing({ lastRenewedAt: daysAgo(45) }));
    expect(s.level).toBe('danger');
    expect(s.needsRenewal).toBe(true);
    expect(s.messageParams?.days).toBe(15); // 60 - 45 days left before removal
  });

  it('treats an already-demoted listing as danger regardless of date', () => {
    const s = getRenewalState(listing({ isDemoted: true, lastRenewedAt: daysAgo(10) }));
    expect(s.level).toBe('danger');
    expect(s.needsRenewal).toBe(true);
  });

  it('falls back to activated/created date when never renewed', () => {
    const s = getRenewalState(listing({ lastRenewedAt: undefined, activatedAt: daysAgo(40) }));
    expect(s.level).toBe('danger');
  });
});
