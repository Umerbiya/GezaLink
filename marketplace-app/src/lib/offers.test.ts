import { describe, expect, it } from '@jest/globals';

import { etb, groupByListing, isOpen, OFFER_LIMITS, offerAmountBand, STATUS_TONE, todayInAddis, TONE_CLASSES, validateOfferDraft } from '@/lib/offers';
import type { OfferView } from '@/services/api/offers-repo';

const offer = (id: string, listingId: string): OfferView => ({ id, listing: { id: listingId, title: listingId } }) as OfferView;

describe('offer rules (the copy of core-sdk, held equal by a fixture in api-client)', () => {
  it('prices the band at -50% .. +20%', () => {
    expect(offerAmountBand(100_000)).toEqual({ min: 50_000, max: 120_000 });
    expect(validateOfferDraft({ purpose: 'sale', price: 100_000, amount: 49_000, today: '2026-12-04' })).toBe('offer_amount_out_of_range');
    expect(validateOfferDraft({ purpose: 'sale', price: 100_000, amount: 90_000, today: '2026-12-04' })).toBeNull();
    expect(OFFER_LIMITS.leaseMonthsMax).toBe(120);
  });
});

describe('statuses', () => {
  it('only pending and countered are open, and every status has a tone and its classes', () => {
    expect((['pending', 'countered', 'accepted', 'declined', 'withdrawn', 'expired', 'rescinded'] as const).filter(isOpen)).toEqual(['pending', 'countered']);
    for (const tone of Object.values(STATUS_TONE)) expect(TONE_CLASSES[tone].bg).toBeTruthy();
    expect(Object.keys(STATUS_TONE)).toHaveLength(7);
  });
});

describe('formatting and grouping', () => {
  it('groups thousands and drops a whole-birr .00', () => {
    expect(etb('12000.00')).toBe('12,000');
    expect(etb('1150.50')).toBe('1,150.50');
    expect(etb('4500000.00')).toBe('4,500,000');
  });
  it('reads the day in Addis Ababa (UTC+3)', () => {
    expect(todayInAddis(new Date('2026-12-04T22:30:00Z'))).toBe('2026-12-05');
    expect(todayInAddis(new Date('2026-12-04T20:59:00Z'))).toBe('2026-12-04');
  });
  it('groups offers by listing in order of first appearance', () => {
    const groups = groupByListing([offer('a', 'L1'), offer('b', 'L2'), offer('c', 'L1')]);
    expect(groups.map((g) => [g.listing.id, g.offers.map((o) => o.id)])).toEqual([['L1', ['a', 'c']], ['L2', ['b']]]);
  });
});
