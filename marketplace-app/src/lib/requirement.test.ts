import { describe, expect, it } from '@jest/globals';

import {
  isRequirementOpen,
  requirementCounts,
  requirementStatusKeys,
  sortRequirements,
  summarizeRequirement,
  type Translate,
} from '@/lib/requirement';
import { messages } from '@/i18n/messages';
import type { Requirement, RequirementStatus } from '@/types/requirement';

const mk = (over: Partial<Requirement> = {}): Requirement => ({
  id: 'r1',
  status: 'active',
  purpose: 'rent',
  propertyTypes: [],
  cityName: 'Addis Ababa',
  budgetMin: null,
  budgetMax: null,
  bedroomsMin: null,
  areas: [],
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-02T00:00:00Z',
  advisor: null,
  openShowings: 0,
  totalShowings: 0,
  openOffers: 0,
  totalOffers: 0,
  shortlistedListings: 0,
  ...over,
});

/** Renders with the real English catalog, so the test reads the copy a customer sees. */
const t: Translate = (key, params) =>
  messages.en[key].replace(/\{(\w+)\}/g, (m, name: string) => (params && name in params ? String(params[name]) : m));

const ALL: RequirementStatus[] = ['new', 'qualifying', 'active', 'paused', 'fulfilled', 'cancelled', 'expired'];

describe('isRequirementOpen', () => {
  it('is true for the four live statuses and false for the three terminal ones', () => {
    expect(ALL.filter(isRequirementOpen)).toEqual(['new', 'qualifying', 'active', 'paused']);
  });
});

describe('requirementStatusKeys', () => {
  it('has a label and a hint in both languages for every status', () => {
    for (const s of ALL) {
      const { label, hint } = requirementStatusKeys(s);
      for (const key of [label, hint]) {
        expect(messages.en[key]).toBeTruthy();
        expect(messages.am[key]).toBeTruthy();
      }
    }
  });
});

describe('sortRequirements', () => {
  it('puts open requests first without reordering within each group', () => {
    const list = [
      mk({ id: 'old-cancelled', status: 'cancelled' }),
      mk({ id: 'new-1', status: 'new' }),
      mk({ id: 'done', status: 'fulfilled' }),
      mk({ id: 'active-1', status: 'active' }),
    ];
    expect(sortRequirements(list).map((r) => r.id)).toEqual(['new-1', 'active-1', 'old-cancelled', 'done']);
  });
});

describe('summarizeRequirement', () => {
  it('describes a fully specified brief', () => {
    const s = summarizeRequirement(
      mk({
        purpose: 'rent',
        areas: [
          { id: 'a', name: 'Bole' },
          { id: 'b', name: 'Kirkos' },
        ],
        bedroomsMin: 3,
        budgetMin: '20000.00',
        budgetMax: '40000.00',
      }),
      t,
    );
    expect(s.headline).toBe('Looking to rent');
    expect(s.details).toEqual(['in Bole, Kirkos', '3+ beds', 'Budget 20,000–40,000 ETB']);
  });

  it('says only what is known: no purpose, no areas, no budget', () => {
    const s = summarizeRequirement(mk({ purpose: null }), t);
    expect(s.headline).toBe('Looking for a property');
    // Falls back to the city when no sub-city was chosen.
    expect(s.details).toEqual(['in Addis Ababa']);
  });

  it('handles one-sided budgets and never rounds money through a number', () => {
    expect(summarizeRequirement(mk({ budgetMax: '8500000.00' }), t).details).toContain('Budget up to 8,500,000 ETB');
    expect(summarizeRequirement(mk({ budgetMin: '15000' }), t).details).toContain('Budget from 15,000 ETB');
    expect(summarizeRequirement(mk({ budgetMin: '30000', budgetMax: '30000' }), t).details).toContain(
      'Budget 30,000 ETB',
    );
  });

  it('uses the purchase wording for a sale', () => {
    expect(summarizeRequirement(mk({ purpose: 'sale' }), t).headline).toBe('Looking to buy');
  });
});

describe('requirementCounts', () => {
  it('lists only non-zero counts, singular and plural', () => {
    expect(requirementCounts(mk(), t)).toEqual([]);
    expect(
      requirementCounts(mk({ totalShowings: 1, totalOffers: 2, shortlistedListings: 3 }), t).map((c) => c.label),
    ).toEqual(['1 viewing', '2 offers', '3 saved places']);
  });

  it('counts a requirement’s whole history, not just its open items', () => {
    const [showings] = requirementCounts(mk({ openShowings: 0, totalShowings: 2 }), t);
    expect(showings.label).toBe('2 viewings');
  });
});
