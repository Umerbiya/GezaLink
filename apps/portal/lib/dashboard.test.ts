import { describe, expect, it } from 'vitest';

import { BULK_FROM as SERVICE_BULK_FROM } from '@Gezalink/api/modules/listings';
import { BULK_FROM, bulkEligibility, filterCount, parseFilter, STATUS_FILTERS, FILTER_STATUSES } from './dashboard';
import { LISTING_STATUSES } from './owner-listing-status';

describe('filters', () => {
  it('parses a query value and falls back to all', () => {
    expect(parseFilter('draft')).toBe('draft');
    expect(parseFilter(['paused', 'x'])).toBe('paused');
    expect(parseFilter('nonsense')).toBe('all');
    expect(parseFilter(undefined)).toBe('all');
  });

  it('covers every status except the archived one with some chip', () => {
    const covered = new Set(STATUS_FILTERS.flatMap((f) => FILTER_STATUSES[f]));
    for (const s of LISTING_STATUSES) if (s !== 'archived' && s !== 'removed') expect(covered.has(s), s).toBe(true);
  });

  it('counts a chip from the per-status counts', () => {
    const counts = { active: 2, under_offer: 1, draft: 3, rented: 1, sold: 2 };
    expect(filterCount('all', counts)).toBe(9);
    expect(filterCount('active', counts)).toBe(3);
    expect(filterCount('closed', counts)).toBe(3);
    expect(filterCount('paused', counts)).toBe(0);
  });
});

describe('bulkEligibility', () => {
  it('lists, per action, the selected rows in a status it can move', () => {
    const rows = [
      { id: 'a', status: 'active' }, { id: 'p', status: 'paused' }, { id: 'e', status: 'expired' }, { id: 'd', status: 'draft' }, { id: 'r', status: 'rented' },
    ];
    expect(bulkEligibility(rows)).toEqual({
      pause: ['a'], resume: ['p'], renew: ['e'], archive: ['a', 'p', 'e', 'd'],
    });
    expect(bulkEligibility([])).toEqual({ pause: [], resume: [], renew: [], archive: [] });
  });
});

describe('BULK_FROM', () => {
  it('is the service’s table', () => {
    expect(BULK_FROM).toEqual(SERVICE_BULK_FROM);
  });
});
