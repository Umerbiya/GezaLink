/**
 * Phase 2.5's no-database half for `domain/shortlist.ts` and
 * `domain/listing-availability.ts`: the matching translation and the
 * vocabularies. The writes are in `advisor-ops.db.test.ts`.
 */

import { describe, it, expect } from 'vitest';

import {
  MATCH_LIMIT,
  SETTABLE_SHORTLIST_STATUSES,
  SHORTLIST_STATUS_LABELS,
  buildMatchWhere,
  isSettableShortlistStatus,
  type MatchCriteria,
} from '../domain/shortlist';
import {
  REASON_TO_LISTING_STATUS,
  UNAVAILABLE_REASONS,
  UNAVAILABLE_REASON_LABELS,
  isUnavailableReason,
} from '../domain/listing-availability';

const none: MatchCriteria = {
  purpose: null,
  propertyTypes: [],
  subCityIds: [],
  cityId: 'city-1',
  budgetMin: null,
  budgetMax: null,
  bedroomsMin: null,
};

describe('buildMatchWhere', () => {
  it('always carries the visibility triple and the managed flag', () => {
    const w = buildMatchWhere(none, []);
    expect(w).toMatchObject({ status: 'active', is_public: true, deleted_at: null, is_high_value: true });
  });

  it('falls back to the requirement’s city, never to everywhere, when no area is set', () => {
    expect(buildMatchWhere(none, [])).toMatchObject({ sub_city: { city_id: 'city-1' } });
    expect(buildMatchWhere(none, []).sub_city_id).toBeUndefined();
  });

  it('uses the whole area set — primary plus extras — when there is one', () => {
    const w = buildMatchWhere({ ...none, subCityIds: ['a', 'b'] }, []);
    expect(w.sub_city_id).toEqual({ in: ['a', 'b'] });
    expect(w.sub_city).toBeUndefined();
  });

  it('is additive: a brief with only a budget filters on budget alone', () => {
    const w = buildMatchWhere({ ...none, budgetMax: 50_000 }, []);
    expect(w.price).toEqual({ lte: 50_000 });
    expect(w.purpose).toBeUndefined();
    expect(w.property_type).toBeUndefined();
    expect(w.property_metadata).toBeUndefined();
  });

  it('applies both ends of a band, and 0 is a real bound, not "unset"', () => {
    expect(buildMatchWhere({ ...none, budgetMin: 10, budgetMax: 20 }, []).price).toEqual({ gte: 10, lte: 20 });
    expect(buildMatchWhere({ ...none, budgetMin: 0 }, []).price).toEqual({ gte: 0 });
  });

  it('treats bedrooms as a MINIMUM — the defect that rules out public/search.ts#buildWhere', () => {
    // buildWhere would match `bedrooms = 2` here and hide every 3-bedroom flat.
    expect(buildMatchWhere({ ...none, bedroomsMin: 2 }, []).property_metadata).toEqual({ bedrooms: { gte: 2 } });
    expect(buildMatchWhere({ ...none, bedroomsMin: 0 }, []).property_metadata).toBeUndefined();
  });

  it('filters on purpose and property types when given', () => {
    const w = buildMatchWhere({ ...none, purpose: 'rent', propertyTypes: ['apartment', 'condo'] }, []);
    expect(w.purpose).toBe('rent');
    expect(w.property_type).toEqual({ in: ['apartment', 'condo'] });
  });

  it('excludes what is already on the shortlist, in any status', () => {
    expect(buildMatchWhere(none, ['x', 'y']).id).toEqual({ notIn: ['x', 'y'] });
    expect(buildMatchWhere(none, []).id).toBeUndefined();
  });

  it('is a short list, not a search page', () => {
    expect(MATCH_LIMIT).toBeLessThanOrEqual(50);
  });
});

describe('shortlist vocabulary', () => {
  it('lets a human set a verdict, never the entry state', () => {
    expect([...SETTABLE_SHORTLIST_STATUSES].sort()).toEqual(['interested', 'rejected', 'unavailable']);
    expect(isSettableShortlistStatus('suggested')).toBe(false);
    for (const s of SETTABLE_SHORTLIST_STATUSES) expect(isSettableShortlistStatus(s)).toBe(true);
    for (const junk of ['', null, undefined, 'toString']) expect(isSettableShortlistStatus(junk)).toBe(false);
  });

  it('labels every database status', () => {
    expect(Object.keys(SHORTLIST_STATUS_LABELS).sort()).toEqual(['interested', 'rejected', 'suggested', 'unavailable']);
  });
});

describe('listing availability vocabulary', () => {
  it('labels and maps every unavailable reason, and only those', () => {
    for (const r of UNAVAILABLE_REASONS) {
      expect(UNAVAILABLE_REASON_LABELS[r]).toBeTruthy();
      expect(r in REASON_TO_LISTING_STATUS).toBe(true);
      expect(isUnavailableReason(r)).toBe(true);
    }
    expect(Object.keys(REASON_TO_LISTING_STATUS).sort()).toEqual([...UNAVAILABLE_REASONS].sort());
    for (const junk of ['', null, undefined, 'toString']) expect(isUnavailableReason(junk)).toBe(false);
  });

  it('keeps the leakage indicators and leaves a price change active', () => {
    expect(REASON_TO_LISTING_STATUS.already_rented).toBe('rented_outside_platform');
    expect(REASON_TO_LISTING_STATUS.already_sold).toBe('sold_outside_platform');
    expect(REASON_TO_LISTING_STATUS.owner_changed_mind).toBe('unavailable');
    expect(REASON_TO_LISTING_STATUS.temporarily_unavailable).toBe('temporarily_closed');
    expect(REASON_TO_LISTING_STATUS.price_changed).toBeNull();
  });
});
