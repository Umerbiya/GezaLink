import { describe, it, expect } from 'vitest';
import {
  requirementFromSearchFilters,
  requirementIsEmpty,
  describeRequirement,
} from '../domain/requirement-criteria';

// Find-Me-Property requirement shaping (Phase 4 of
// doc/crm_domain_architecture_third_order_review_sep23.md §10, §17 Phase 4).
//
// These pin the property that makes §10's "extract at write time" actually safe:
// the mapper never throws on a filter blob it doesn't recognise, because that blob
// is untyped `Json` written by two clients with different shapes, and a saved
// search can outlive the build that wrote it.

describe('requirementFromSearchFilters', () => {
  it('maps the portal filter shape onto the typed columns', () => {
    expect(
      requirementFromSearchFilters({
        purpose: 'rent',
        property_type: ['apartment', 'condo'],
        sub_city_id: '11111111-1111-1111-1111-111111111111',
        min_price: 20000,
        max_price: 45000,
        bedrooms: 2,
        bathrooms: 1,
        min_area: 60,
        max_area: 120,
      }),
    ).toEqual({
      purpose: 'rent',
      property_types: ['apartment', 'condo'],
      sub_city_id: '11111111-1111-1111-1111-111111111111',
      budget_min: 20000,
      budget_max: 45000,
      bedrooms_min: 2,
      bathrooms_min: 1,
      area_min: 60,
      area_max: 120,
    });
  });

  it('survives a blob written by an older or other client instead of throwing', () => {
    // The mobile shape, fed in whole. Nothing maps, but a brief with free-text
    // notes is still worth taking — rejecting it would lose the customer.
    const req = requirementFromSearchFilters({
      text: 'bole 2 bed',
      types: ['apartment'],
      priceMin: 20000,
      minBeds: 2,
    } as never);
    expect(requirementIsEmpty(req)).toBe(true);
  });

  it('treats null/undefined/empty filters as an empty requirement', () => {
    expect(requirementIsEmpty(requirementFromSearchFilters(null))).toBe(true);
    expect(requirementIsEmpty(requirementFromSearchFilters(undefined))).toBe(true);
    expect(requirementIsEmpty(requirementFromSearchFilters({}))).toBe(true);
  });

  it('drops unrecognised property types rather than failing the whole brief', () => {
    const req = requirementFromSearchFilters({
      property_type: ['apartment', 'castle', 'land'] as never,
    });
    expect(req.property_types).toEqual(['apartment', 'land']);
  });

  it('de-duplicates repeated property types', () => {
    const req = requirementFromSearchFilters({ property_type: ['house', 'house', 'condo'] });
    expect(req.property_types).toEqual(['house', 'condo']);
  });

  it('rejects non-finite and negative numbers instead of storing NaN', () => {
    const req = requirementFromSearchFilters({
      min_price: Number.NaN,
      max_price: Number.POSITIVE_INFINITY,
      bedrooms: -3,
      min_area: 'sixty' as never,
    });
    expect(req.budget_min).toBeNull();
    expect(req.budget_max).toBeNull();
    expect(req.bedrooms_min).toBeNull();
    expect(req.area_min).toBeNull();
  });

  it('swaps an inverted band rather than storing a brief that can never match', () => {
    const req = requirementFromSearchFilters({ min_price: 90000, max_price: 30000, min_area: 200, max_area: 50 });
    expect(req.budget_min).toBe(30000);
    expect(req.budget_max).toBe(90000);
    expect(req.area_min).toBe(50);
    expect(req.area_max).toBe(200);
  });

  it('ignores an invalid purpose', () => {
    expect(requirementFromSearchFilters({ purpose: 'lease' as never }).purpose).toBeNull();
  });

  it('does not map free text into a column — notes carry the customer words', () => {
    const req = requirementFromSearchFilters({ q: 'near the German school' });
    expect(requirementIsEmpty(req)).toBe(true);
  });

  it('treats a one-sided band as a real constraint', () => {
    const req = requirementFromSearchFilters({ max_price: 30000 });
    expect(requirementIsEmpty(req)).toBe(false);
    expect(req.budget_min).toBeNull();
    expect(req.budget_max).toBe(30000);
  });
});

describe('describeRequirement', () => {
  const base = requirementFromSearchFilters({
    purpose: 'rent',
    property_type: ['apartment'],
    min_price: 20000,
    max_price: 45000,
    bedrooms: 2,
  });

  it('renders a brief an operator can read at a glance', () => {
    const s = describeRequirement(base, { subCityName: 'Bole', occupantCount: 3 });
    expect(s).toContain('For rent');
    expect(s).toContain('apartment');
    expect(s).toContain('2+ bed');
    expect(s).toContain('20,000–45,000 ETB');
    expect(s).toContain('in Bole');
    expect(s).toContain('3 occupants');
  });

  it('says "any" for an open-ended band rather than printing a bare number', () => {
    const open = requirementFromSearchFilters({ min_price: 20000 });
    expect(describeRequirement(open)).toContain('20,000–any ETB');
  });

  it('renders each move-in window shape distinctly', () => {
    expect(describeRequirement(base, { moveInFrom: '2026-10-01', moveInTo: '2026-11-01' }))
      .toContain('move-in 2026-10-01 to 2026-11-01');
    expect(describeRequirement(base, { moveInFrom: '2026-10-01' })).toContain('move-in from 2026-10-01');
    expect(describeRequirement(base, { moveInTo: '2026-11-01' })).toContain('move-in by 2026-11-01');
  });

  it('ignores an unparseable date instead of rendering "Invalid Date"', () => {
    expect(describeRequirement(base, { moveInFrom: 'whenever' })).not.toContain('Invalid');
    expect(describeRequirement(base, { moveInFrom: 'whenever' })).not.toContain('move-in');
  });

  it('never returns an empty string, so a queue row always says something', () => {
    expect(describeRequirement(requirementFromSearchFilters({}))).toBe('No specific requirements given');
  });

  it('uses the singular for a single occupant', () => {
    const one = describeRequirement(base, { occupantCount: 1 });
    expect(one).toContain('1 occupant');
    expect(one).not.toContain('1 occupants');
  });
});
