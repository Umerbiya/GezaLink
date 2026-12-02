import { describe, expect, it } from '@jest/globals';
import {
  buildDiscountSections,
  discountPercent,
  featuredFrom,
  filterListings,
  findListing,
  isDiscountActive,
} from '@/services/listings';
import type { Property } from '@/types/property';

const mk = (over: Partial<Property>): Property => ({
  id: '1',
  title: 'Test',
  price: 50000,
  priceUnit: 'month',
  type: 'Apartment',
  beds: 2,
  baths: 1,
  areaSqm: 80,
  subcity: 'Bole',
  city: 'Addis Ababa',
  coverImage: 'x',
  lastRenewedAt: new Date().toISOString(),
  ...over,
});

const data: Property[] = [
  mk({ id: 'a', type: 'Apartment', price: 50000, priceUnit: 'month', beds: 3, baths: 2, subcity: 'Bole', boosted: true }),
  mk({ id: 'b', type: 'House', price: 180000, priceUnit: 'month', beds: 5, baths: 4, subcity: 'Nifas Silk Lafto', boosted: false }),
  mk({ id: 'c', type: 'Land', price: 8500000, priceUnit: 'sale', beds: 0, baths: 0, subcity: 'Yeka', boosted: true, isDemoted: true }),
];

const ids = (list: Property[]) => list.map((p) => p.id);

describe('filterListings', () => {
  it('filters by type', () => expect(ids(filterListings(data, { types: ['House'] }))).toEqual(['b']));
  it('filters by text across title/subcity/city/type', () =>
    expect(ids(filterListings(data, { text: 'nifas' }))).toEqual(['b']));
  it('filters by purpose', () => {
    expect(ids(filterListings(data, { purpose: 'sale' }))).toEqual(['c']);
    expect(ids(filterListings(data, { purpose: 'rent' }))).toEqual(['a', 'b']);
  });
  it('filters by price range', () =>
    expect(ids(filterListings(data, { priceMin: 100000, priceMax: 200000 }))).toEqual(['b']));
  it('filters by area range', () => {
    const sized = [mk({ id: 's', areaSqm: 40 }), mk({ id: 'm', areaSqm: 90 }), mk({ id: 'l', areaSqm: 160 })];
    expect(ids(filterListings(sized, { areaMin: 80, areaMax: 120 }))).toEqual(['m']);
    expect(ids(filterListings(sized, { areaMin: 100 }))).toEqual(['l']);
  });
  it('filters by min beds and baths', () => {
    expect(ids(filterListings(data, { minBeds: 4 }))).toEqual(['b']);
    expect(ids(filterListings(data, { minBaths: 3 }))).toEqual(['b']);
  });
  it('filters by sub-city substring (case-insensitive)', () =>
    expect(ids(filterListings(data, { subcity: 'bole' }))).toEqual(['a']));
  it('combines constraints (AND)', () =>
    expect(ids(filterListings(data, { purpose: 'rent', minBeds: 4 }))).toEqual(['b']));
  it('returns everything for an empty query', () =>
    expect(filterListings(data, {}).length).toBe(3));
});

describe('featuredFrom', () => {
  it('returns boosted listings but excludes demoted ones', () =>
    expect(ids(featuredFrom(data))).toEqual(['a']));
});

describe('findListing', () => {
  it('finds by id', () => expect(findListing(data, 'b')?.id).toBe('b'));
  it('returns undefined when missing', () => expect(findListing(data, 'z')).toBeUndefined());
});

const NOW = new Date('2026-08-06T00:00:00Z').getTime();
const inHours = (h: number) => new Date(NOW + h * 60 * 60 * 1000).toISOString();

describe('isDiscountActive', () => {
  it('is false when there is no discount price/expiry', () => expect(isDiscountActive(mk({}), NOW)).toBe(false));
  it('is true while the expiry is in the future', () =>
    expect(isDiscountActive(mk({ discountPrice: 40000, discountExpiresAt: inHours(1) }), NOW)).toBe(true));
  it('is false once the expiry has passed', () =>
    expect(isDiscountActive(mk({ discountPrice: 40000, discountExpiresAt: inHours(-1) }), NOW)).toBe(false));
});

describe('discountPercent', () => {
  it('computes the percentage off for an active discount', () =>
    expect(discountPercent(mk({ price: 50000, discountPrice: 40000, discountExpiresAt: inHours(1) }), NOW)).toBe(20));
  it('is undefined when there is no active discount', () => expect(discountPercent(mk({}), NOW)).toBeUndefined());
});

describe('buildDiscountSections', () => {
  it('splits active discounts into endingSoon (<=24h) and priceDrops (>24h), sections in order', () => {
    const soon = mk({ id: 'soon', price: 50000, discountPrice: 45000, discountExpiresAt: inHours(2) });
    const later = mk({ id: 'later', price: 50000, discountPrice: 25000, discountExpiresAt: inHours(72) });
    const negotiable = mk({ id: 'neg', isNegotiable: true });
    const sections = buildDiscountSections([soon, later, negotiable], NOW);
    expect(sections.map((s) => s.key)).toEqual(['endingSoon', 'priceDrops']);
    expect(ids(sections[0].data)).toEqual(['soon']);
    expect(ids(sections[1].data)).toEqual(['later']);
  });

  it('excludes listings that are merely negotiable, boosted, or verified without an active discount', () => {
    const negotiable = mk({ id: 'neg', isNegotiable: true });
    const boosted = mk({ id: 'boost', boosted: true });
    const verified = mk({ id: 'ver', trustBadges: ['verified_owner'] });
    expect(buildDiscountSections([negotiable, boosted, verified], NOW)).toEqual([]);
  });

  it('excludes demoted listings even with an active discount', () => {
    const demoted = mk({ id: 'd', price: 50000, discountPrice: 45000, discountExpiresAt: inHours(1), isDemoted: true });
    expect(buildDiscountSections([demoted], NOW)).toEqual([]);
  });
});
