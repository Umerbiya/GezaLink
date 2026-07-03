import { describe, expect, it } from '@jest/globals';
import {
  countActiveFilters,
  describeFilters,
  emptyFilters,
  filtersAreEmpty,
  suggestSearchName,
} from '@/types/search';

describe('countActiveFilters', () => {
  it('is 0 for empty filters', () => {
    expect(countActiveFilters(emptyFilters())).toBe(0);
  });
  it('counts each structured constraint (excludes free text)', () => {
    expect(
      countActiveFilters({
        text: 'ignored',
        types: ['House'],
        purpose: 'rent',
        priceMin: 1000,
        areaMin: 50,
        minBeds: 2,
        minBaths: 1,
        subcity: 'Bole',
      }),
    ).toBe(7);
  });
  it('counts an area range once from either bound', () => {
    expect(countActiveFilters({ ...emptyFilters(), areaMax: 200 })).toBe(1);
  });
});

describe('filtersAreEmpty', () => {
  it('true only when there are no filters and no text', () => {
    expect(filtersAreEmpty(emptyFilters())).toBe(true);
    expect(filtersAreEmpty({ ...emptyFilters(), text: 'bole' })).toBe(false);
    expect(filtersAreEmpty({ ...emptyFilters(), types: ['Land'] })).toBe(false);
  });
});

describe('describeFilters', () => {
  it('summarizes an empty set', () => expect(describeFilters(emptyFilters())).toBe('All listings'));
  it('includes purpose and type', () => {
    const s = describeFilters({ text: '', types: ['Apartment'], purpose: 'rent', minBeds: 2 });
    expect(s).toContain('For rent');
    expect(s).toContain('Apartment');
    expect(s).toContain('2+ bed');
  });
});

describe('suggestSearchName', () => {
  it('prefers "Type in Subcity"', () =>
    expect(suggestSearchName({ text: '', types: ['House'], subcity: 'Bole' })).toBe('House in Bole'));
  it('falls back to All listings', () =>
    expect(suggestSearchName(emptyFilters())).toBe('All listings'));
});
