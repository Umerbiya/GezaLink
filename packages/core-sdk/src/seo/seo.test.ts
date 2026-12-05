import { describe, expect, it } from 'vitest';
import {
  CLOSED_LISTING_WINDOW_DAYS,
  allLandingKeys,
  citySlug,
  landingPath,
  landingSegment,
  listingPageState,
  parseLandingSegment,
} from './index';

const NOW = new Date('2026-12-05T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
const facts = (status: string, closed_at: Date | null = null, deleted_at: Date | null = null) => ({ status, closed_at, deleted_at });

describe('listingPageState', () => {
  it('is live for active and under_offer', () => {
    expect(listingPageState(facts('active'), NOW)).toEqual({ kind: 'live' });
    expect(listingPageState(facts('under_offer'), NOW)).toEqual({ kind: 'live' });
  });

  it.each(['rented', 'sold', 'expired'])('keeps a %s listing up for the whole window, then answers gone', (status) => {
    const justClosed = listingPageState(facts(status, daysAgo(0)), NOW);
    expect(justClosed).toMatchObject({ kind: 'closed', daysLeft: CLOSED_LISTING_WINDOW_DAYS });
    expect(listingPageState(facts(status, daysAgo(29.5)), NOW)).toMatchObject({ kind: 'closed', daysLeft: 1 });
    // Exactly 30 days is the end: the page was there for 30 days, not 30 and a bit.
    expect(listingPageState(facts(status, daysAgo(30)), NOW)).toEqual({ kind: 'gone' });
    expect(listingPageState(facts(status, daysAgo(400)), NOW)).toEqual({ kind: 'gone' });
  });

  it('never answers gone for a closed listing whose close time is missing', () => {
    expect(listingPageState(facts('sold', null), NOW)).toEqual({ kind: 'closed', closedAt: null, daysLeft: CLOSED_LISTING_WINDOW_DAYS });
  });

  it('is gone at once for a take-down, a deletion by the lister and a soft delete, whatever the date', () => {
    expect(listingPageState(facts('removed', daysAgo(0)), NOW)).toEqual({ kind: 'gone' });
    expect(listingPageState(facts('archived', daysAgo(1)), NOW)).toEqual({ kind: 'gone' });
    expect(listingPageState(facts('active', null, daysAgo(1)), NOW)).toEqual({ kind: 'gone' });
  });

  it.each(['draft', 'pending_payment', 'pending_review', 'paused', 'rejected'])('is hidden (404) while %s', (status) => {
    expect(listingPageState(facts(status), NOW)).toEqual({ kind: 'hidden' });
  });
});

describe('landing segments', () => {
  it('writes and reads every key, and there are twelve', () => {
    const keys = allLandingKeys();
    expect(keys).toHaveLength(12);
    for (const key of keys) expect(parseLandingSegment(landingSegment(key))).toEqual(key);
    expect(new Set(keys.map(landingSegment)).size).toBe(12);
  });

  it('spells the pages the plan names', () => {
    expect(landingSegment({ type: 'apartment', purpose: 'rent' })).toBe('apartments-for-rent');
    expect(landingSegment({ type: null, purpose: 'sale' })).toBe('properties-for-sale');
    expect(landingPath('addis-ababa', { type: 'house', purpose: 'sale' })).toBe('/addis-ababa/houses-for-sale');
  });

  it.each(['Apartments-for-rent', 'apartments-for-lease', 'apartment-for-rent', 'apartments-for-rent-', 'flats-for-rent', '', 'for-rent', 'apartments--for-rent'])(
    'refuses %j, so one page has one address',
    (segment) => {
      expect(parseLandingSegment(segment)).toBeNull();
    },
  );
});

describe('citySlug', () => {
  it('folds a name to its URL form', () => {
    expect(citySlug('Addis Ababa')).toBe('addis-ababa');
    expect(citySlug('  Dire  Dawa ')).toBe('dire-dawa');
    expect(citySlug('Hawassa (Awasa)')).toBe('hawassa-awasa');
    expect(citySlug('Bahir Dár')).toBe('bahir-dar');
  });

  it('has no slug for a name with no Latin letters, or one that is a static page', () => {
    expect(citySlug('አዲስ አበባ')).toBeNull();
    expect(citySlug('Help')).toBeNull();
    expect(citySlug('')).toBeNull();
  });
});
