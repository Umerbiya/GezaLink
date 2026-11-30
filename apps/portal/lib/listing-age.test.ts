import { describe, expect, it } from 'vitest';
import { isNewListing, NEW_LISTING_DAYS } from './listing-age';

const NOW = Date.parse('2026-11-29T12:00:00Z');
const daysAgo = (d: number) => new Date(NOW - d * 24 * 60 * 60 * 1000).toISOString();

describe('isNewListing', () => {
  it('is new on the day it goes live and up to the seventh day', () => {
    expect(isNewListing(daysAgo(0), NOW)).toBe(true);
    expect(isNewListing(daysAgo(NEW_LISTING_DAYS), NOW)).toBe(true);
  });

  it('is not new after a week', () => {
    expect(isNewListing(daysAgo(NEW_LISTING_DAYS + 0.01), NOW)).toBe(false);
    expect(isNewListing(daysAgo(30), NOW)).toBe(false);
  });

  it('treats missing, malformed and future timestamps as not new', () => {
    expect(isNewListing(null, NOW)).toBe(false);
    expect(isNewListing(undefined, NOW)).toBe(false);
    expect(isNewListing('not a date', NOW)).toBe(false);
    expect(isNewListing(new Date(NOW + 60_000).toISOString(), NOW)).toBe(false);
  });
});
