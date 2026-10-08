import { describe, it, expect } from 'vitest';
import {
  isRequirementOpen,
  mapMyRequirement,
  requirementBucket,
  sortRequirements,
  summarizeRequirement,
  type MyRequirementRow,
} from '../public/requirements-core';

function row(over: Partial<MyRequirementRow> = {}): MyRequirementRow {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    status: 'active',
    purpose: 'rent',
    property_types: ['apartment'],
    city_name: 'Addis Ababa',
    budget_min: null,
    budget_max: '25000.00',
    bedrooms_min: 2,
    bathrooms_min: null,
    areas: [{ id: 'a', name: 'Bole' }],
    move_in_from: null,
    move_in_to: null,
    occupant_count: null,
    notes: null,
    close_reason: null,
    closed_at: null,
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-10-02T00:00:00Z',
    advisor: null,
    open_showings: 0,
    total_showings: 0,
    open_offers: 0,
    total_offers: 0,
    shortlisted_listings: 0,
    ...over,
  };
}

describe('mapMyRequirement', () => {
  it('maps the RPC row and keeps money as a decimal string', () => {
    const r = mapMyRequirement(
      row({ advisor: { id: 'adv', name: 'Sara T', phone: '+251911000000', avatar_url: null }, total_offers: 2, open_offers: 1 }),
    );
    expect(r.budgetMax).toBe('25000.00');
    expect(typeof r.budgetMax).toBe('string');
    expect(r.advisor).toEqual({ id: 'adv', name: 'Sara T', phone: '+251911000000', avatarUrl: null });
    expect(r.openOffers).toBe(1);
  });

  it('tolerates null arrays from the RPC', () => {
    const r = mapMyRequirement(row({ property_types: null, areas: null }));
    expect(r.propertyTypes).toEqual([]);
    expect(r.areas).toEqual([]);
  });
});

describe('open vs closed', () => {
  it('mirrors cancel_my_requirement’s guard: fulfilled, cancelled and expired are closed', () => {
    for (const s of ['new', 'qualifying', 'active', 'paused'] as const) {
      expect(isRequirementOpen(s)).toBe(true);
      expect(requirementBucket(s)).toBe('open');
    }
    for (const s of ['fulfilled', 'cancelled', 'expired'] as const) {
      expect(isRequirementOpen(s)).toBe(false);
      expect(requirementBucket(s)).toBe('closed');
    }
  });

  it('lists open requests first, newest-touched first, then closed ones', () => {
    const a = mapMyRequirement(row({ id: 'a', status: 'cancelled', updated_at: '2026-10-09T00:00:00Z' }));
    const b = mapMyRequirement(row({ id: 'b', status: 'active', updated_at: '2026-10-01T00:00:00Z' }));
    const c = mapMyRequirement(row({ id: 'c', status: 'paused', updated_at: '2026-10-05T00:00:00Z' }));
    expect(sortRequirements([a, b, c]).map((r) => r.id)).toEqual(['c', 'b', 'a']);
  });
});

describe('summarizeRequirement', () => {
  it('uses the chosen areas, and the city only when there are none', () => {
    expect(summarizeRequirement(mapMyRequirement(row())).places).toEqual(['Bole']);
    expect(summarizeRequirement(mapMyRequirement(row({ areas: [] }))).places).toEqual(['Addis Ababa']);
  });

  it('names a property type only when exactly one was asked for', () => {
    expect(summarizeRequirement(mapMyRequirement(row())).propertyType).toBe('apartment');
    expect(summarizeRequirement(mapMyRequirement(row({ property_types: ['house', 'apartment'] }))).propertyType).toBeNull();
  });

  it('has no budget part when neither bound is set', () => {
    expect(summarizeRequirement(mapMyRequirement(row({ budget_max: null }))).budget).toBeNull();
    expect(summarizeRequirement(mapMyRequirement(row())).budget).toEqual({ min: null, max: '25000.00' });
  });
});
