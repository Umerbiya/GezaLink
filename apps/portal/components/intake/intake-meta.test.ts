import { describe, it, expect } from 'vitest';
import {
  INBOX_VIEWS, describeError, filtersForView, parseInboxView, relativeAge, summarizeRequirement,
} from './intake-meta';
import { EMPTY_CRITERIA_DRAFT, criteriaFromDraft, draftFromCriteria } from './criteria-draft';

describe('inbox views', () => {
  it('an unknown or missing ?view= is the whole inbox, never an error', () => {
    expect(parseInboxView(undefined)).toBe('all');
    expect(parseInboxView('nonsense')).toBe('all');
    expect(parseInboxView(['qualifying', 'new'])).toBe('qualifying');
  });

  it('every view maps to filters the server understands, and `all` narrows nothing', () => {
    expect(filtersForView('all')).toEqual({});
    expect(filtersForView('inquiries')).toEqual({ kinds: ['inquiry'] });
    expect(filtersForView('new')).toEqual({ requirementStatuses: ['new'] });
    expect(filtersForView('qualifying')).toEqual({ requirementStatuses: ['qualifying'] });
    expect(filtersForView('overdue')).toEqual({ sla: ['breached'] });
    expect(filtersForView('no_advisor')).toEqual({ awaitingAdvisor: true });
    for (const v of INBOX_VIEWS) expect(() => filtersForView(v)).not.toThrow();
  });
});

describe('describeError', () => {
  it('gives the codes an intake agent can reach words, and shows an unknown code as itself', () => {
    expect(describeError({ code: 'CONFLICT', message: 'inquiry_already_handled' })).toMatch(/already handled/i);
    expect(describeError({ code: 'VALIDATION_ERROR', message: 'customer_name_required' })).toMatch(/name/i);
    expect(describeError({ code: 'CONFLICT', message: 'some_new_code' })).toBe('some_new_code');
  });

  it('keeps no_advisor_available honest: the work was saved', () => {
    expect(describeError({ code: 'CONFLICT', message: 'no_advisor_available' })).toMatch(/qualified/i);
  });

  it('falls back to the error code, then to a generic line', () => {
    expect(describeError({ code: 'ASSIGNMENT_BLOCKED', message: 'whatever' })).toMatch(/blocked/i);
    expect(describeError(null)).toBe('Something went wrong.');
  });
});

describe('formatting', () => {
  it('ages read at the right grain', () => {
    expect(relativeAge(0)).toBe('just now');
    expect(relativeAge(45)).toBe('45m');
    expect(relativeAge(180)).toBe('3h');
    expect(relativeAge(60 * 49)).toBe('2d');
  });

  it('summarises a brief on one line, and says so when it has no criteria', () => {
    expect(
      summarizeRequirement({ purpose: 'rent', propertyTypes: ['apartment'], subCity: 'Bole', budgetMax: '25000', bedroomsMin: 2 }),
    ).toBe('2BR apartment rent · Bole · up to 25,000 ETB');
    expect(summarizeRequirement({ purpose: null, propertyTypes: [], subCity: null, budgetMax: null, bedroomsMin: null })).toBe('No criteria yet');
  });
});

describe('criteria draft', () => {
  it('an empty form clears every field — an explicit null, never a missing key or a zero', () => {
    expect(criteriaFromDraft(EMPTY_CRITERIA_DRAFT)).toEqual({
      purpose: null,
      property_types: [],
      sub_city_id: null,
      budget_min: null,
      budget_max: null,
      bedrooms_min: null,
      move_in_from: null,
      occupant_count: null,
      notes: null,
    });
  });

  it('turns typed text into the typed patch', () => {
    const out = criteriaFromDraft({
      ...EMPTY_CRITERIA_DRAFT,
      purpose: 'rent',
      propertyTypes: ['apartment'],
      budgetMax: ' 25000 ',
      bedroomsMin: '2',
      occupantCount: '3.7',
      notes: '  parking ',
    });
    expect(out).toMatchObject({ purpose: 'rent', budget_max: '25000', bedrooms_min: 2, occupant_count: 3, notes: 'parking' });
  });

  it('round-trips what a requirement already holds', () => {
    const draft = draftFromCriteria({
      purpose: 'sale', propertyTypes: ['house'], subCityId: 'sc1', budgetMin: '1000000.00', budgetMax: '2500000.00',
      bedroomsMin: 3, moveInFrom: '2026-11-01', occupantCount: 4, notes: 'garden',
    });
    expect(draft).toMatchObject({ budgetMin: '1000000', budgetMax: '2500000', bedroomsMin: '3', moveInFrom: '2026-11-01' });
    expect(criteriaFromDraft(draft)).toMatchObject({ purpose: 'sale', budget_min: '1000000', bedrooms_min: 3, notes: 'garden' });
  });
});
