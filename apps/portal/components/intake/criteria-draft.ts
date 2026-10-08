/**
 * The criteria form's data half (stage-3.md Phase 3.2): the draft the inputs hold
 * while an agent types, and the two conversions between it and the typed
 * `RequirementCriteriaInput` the server takes.
 *
 * Plain TypeScript, no React, so the conversions — the part with real rules —
 * can be unit-tested without a DOM. `RequirementCriteriaFields.tsx` is the form
 * and re-exports these for the screens that use it.
 */

import type { RequirementCriteriaInput } from '@Gezalink/api/domain/requirements';

export interface CriteriaDraft {
  purpose: string;
  propertyTypes: string[];
  subCityId: string;
  budgetMin: string;
  budgetMax: string;
  bedroomsMin: string;
  moveInFrom: string;
  occupantCount: string;
  notes: string;
}

export const EMPTY_CRITERIA_DRAFT: CriteriaDraft = {
  purpose: '',
  propertyTypes: [],
  subCityId: '',
  budgetMin: '',
  budgetMax: '',
  bedroomsMin: '',
  moveInFrom: '',
  occupantCount: '',
  notes: '',
};

/** What a requirement already holds, in the shape the draft starts from. */
export interface CriteriaSource {
  purpose: string | null;
  propertyTypes: string[];
  subCityId: string | null;
  budgetMin: string | null;
  budgetMax: string | null;
  bedroomsMin: number | null;
  moveInFrom: string | null;
  occupantCount: number | null;
  notes: string | null;
}

export function draftFromCriteria(c: CriteriaSource): CriteriaDraft {
  return {
    purpose: c.purpose ?? '',
    propertyTypes: c.propertyTypes,
    subCityId: c.subCityId ?? '',
    budgetMin: c.budgetMin ? String(Math.round(Number(c.budgetMin))) : '',
    budgetMax: c.budgetMax ? String(Math.round(Number(c.budgetMax))) : '',
    bedroomsMin: c.bedroomsMin != null ? String(c.bedroomsMin) : '',
    moveInFrom: c.moveInFrom ?? '',
    occupantCount: c.occupantCount != null ? String(c.occupantCount) : '',
    notes: c.notes ?? '',
  };
}

const intOrNull = (v: string): number | null => {
  const t = v.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.trunc(n) : null;
};

/**
 * The typed patch. Every key is always present: for `updateRequirementCriteria`
 * and `qualifyRequirement`, an explicit `null` **clears** a field and an absent
 * key leaves it, so a form that sent only what it changed could never let an
 * agent empty a wrong budget.
 */
export function criteriaFromDraft(d: CriteriaDraft): RequirementCriteriaInput {
  return {
    purpose: (d.purpose || null) as RequirementCriteriaInput['purpose'],
    property_types: d.propertyTypes,
    sub_city_id: d.subCityId || null,
    budget_min: d.budgetMin.trim() ? d.budgetMin.trim() : null,
    budget_max: d.budgetMax.trim() ? d.budgetMax.trim() : null,
    bedrooms_min: intOrNull(d.bedroomsMin),
    move_in_from: d.moveInFrom || null,
    occupant_count: intOrNull(d.occupantCount),
    notes: d.notes.trim() || null,
  };
}
