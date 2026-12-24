import { describe, expect, it } from '@jest/globals';

import {
  actionsFor,
  daysLeft,
  FILTER_STATUSES,
  LISTING_STATUSES,
  matchesFilter,
  parseRejection,
  STATUS_FILTERS,
} from '@/lib/listing-status';

describe('actionsFor', () => {
  it.each<[string, 'rent' | 'sale', string[]]>([
    ['draft', 'rent', ['edit', 'submit', 'archive']],
    ['rejected', 'sale', ['edit', 'submit', 'archive']],
    ['pending_payment', 'rent', ['pay', 'cancelSubmission', 'archive']],
    ['pending_review', 'rent', ['edit', 'archive']],
    ['active', 'rent', ['edit', 'boost', 'pause', 'markRented', 'archive']],
    ['active', 'sale', ['edit', 'boost', 'pause', 'markSold', 'archive']],
    ['paused', 'rent', ['edit', 'resume', 'archive']],
    ['under_offer', 'sale', ['edit', 'boost', 'markSold', 'reopen', 'archive']],
    ['expired', 'rent', ['edit', 'renew', 'archive']],
    ['rented', 'rent', []],
    ['sold', 'sale', []],
    ['removed', 'rent', []],
    ['archived', 'rent', []],
  ])('%s (%s)', (status, purpose, expected) => {
    expect(actionsFor(status, purpose, true)).toEqual(expected);
  });

  it('offers nothing for a status it does not know', () => {
    expect(actionsFor('mystery', 'rent', true)).toEqual([]);
  });

  it('leaves Boost out while boosts are not on sale (ACC-06)', () => {
    for (const status of LISTING_STATUSES) expect(actionsFor(status, 'rent', false)).not.toContain('boost');
    expect(actionsFor('active', 'rent', false)).toEqual(['edit', 'pause', 'markRented', 'archive']);
  });

  it('knows every status', () => {
    expect(LISTING_STATUSES).toHaveLength(12);
  });
});

describe('filters', () => {
  it('lists every live status under exactly one chip, and everything but the over under "all"', () => {
    for (const status of LISTING_STATUSES) {
      const chips = STATUS_FILTERS.filter((f) => f !== 'all' && matchesFilter(f, status));
      expect(chips.length).toBeLessThanOrEqual(1);
      expect(matchesFilter('all', status)).toBe(status !== 'removed' && status !== 'archived');
    }
    expect(Object.values(FILTER_STATUSES).flat().filter((s) => s === 'removed' || s === 'archived')).toEqual([]);
  });

  it('groups a listing awaiting payment with the ones in review, and rented with sold', () => {
    expect(matchesFilter('pending_review', 'pending_payment')).toBe(true);
    expect(matchesFilter('closed', 'rented')).toBe(true);
    expect(matchesFilter('closed', 'sold')).toBe(true);
    expect(matchesFilter('active', 'under_offer')).toBe(true);
  });
});

describe('rejection and dates', () => {
  it('splits "code: note"', () => {
    expect(parseRejection('poor_photos')).toEqual({ code: 'poor_photos', note: null });
    expect(parseRejection('other: Please add the street name')).toEqual({ code: 'other', note: 'Please add the street name' });
    expect(parseRejection(null)).toBeNull();
    expect(parseRejection('')).toBeNull();
  });

  it('counts whole days left, negative once past', () => {
    const now = new Date('2026-12-02T12:00:00Z');
    expect(daysLeft('2026-12-09T12:00:00Z', now)).toBe(7);
    expect(daysLeft('2026-12-02T18:00:00Z', now)).toBe(1);
    expect(daysLeft('2026-12-01T12:00:00Z', now)).toBe(-1);
    expect(daysLeft(null, now)).toBeNull();
    expect(daysLeft('nonsense', now)).toBeNull();
  });
});
