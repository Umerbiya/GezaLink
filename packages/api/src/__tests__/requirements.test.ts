/**
 * Phase 2.4's no-database half: the contracts that would break silently.
 *
 * 1. **The close-reason contract.** `lead-closure.ts` is replaced by the
 *    reason surface in `domain/requirements.ts`, and `RequirementCloseReason`
 *    is a *different enum* from `LeadClosureReason` — three values are gone and
 *    one is renamed. A form that still offered the old list would post a value
 *    Postgres rejects, and a close button that silently failed is the worst
 *    kind of failure here: the agent believes the case is shut.
 * 2. **`merged` is not an operator reason.** It is stamped by
 *    `mergeRequirements`, which also sets `merged_into_id`. An operator picking
 *    it by hand would record a merge that never happened —
 *    `ck_req_merged` constrains the other direction only, so the database would
 *    accept it.
 * 3. **`isAwaitingAdvisor` is the only thing distinguishing a failed
 *    qualification from a started one.** `qualifyRequirement` commits twice on
 *    purpose so that a `no_advisor_available` leaves visible state; if this
 *    predicate drifts, that state becomes invisible again and the whole reason
 *    for the two commits is gone.
 *
 * The lifecycle itself — the transitions, the cascade, the merge, the
 * concurrency — is in `requirements.db.test.ts`: it lives in Postgres, and
 * asserting it against a mock would only pin the mock.
 */

import { describe, it, expect } from 'vitest';
import type { RequirementCloseReason } from '@Gezalink/database';

import {
  CLOSE_REASON_HINTS,
  CLOSE_REASON_LABELS,
  CLOSED_STATUSES,
  CRITERIA_KEYS,
  INTAKE_STATUSES,
  OPEN_STATUSES,
  OPERATOR_CLOSE_REASONS,
  SYSTEM_CLOSE_REASONS,
  describeClosure,
  isAwaitingAdvisor,
  isCloseReason,
  isOperatorCloseReason,
  requirementScopeOf,
  validateClosure,
  type RequirementFacts,
} from '../domain/requirements';
import { can, type Actor } from '../domain/permissions';

// ---------------------------------------------------------------------------
// Close reasons
// ---------------------------------------------------------------------------

/** Every value of the database enum, written out so a schema change shows up here. */
const ALL_REASONS: RequirementCloseReason[] = [
  'found_elsewhere',
  'budget_mismatch',
  'no_longer_looking',
  'could_not_contact',
  'customer_cancelled',
  'merged',
  'other',
];

describe('close reasons', () => {
  it('labels every value of RequirementCloseReason', () => {
    // A missing label renders as `undefined` in a dropdown, which is how an
    // agent ends up closing a case with the wrong reason.
    expect(Object.keys(CLOSE_REASON_LABELS).sort()).toEqual([...ALL_REASONS].sort());
  });

  it('splits operator-picked from system-stamped, with nothing in both or neither', () => {
    expect([...OPERATOR_CLOSE_REASONS, ...SYSTEM_CLOSE_REASONS].sort()).toEqual([...ALL_REASONS].sort());
    const overlap = OPERATOR_CLOSE_REASONS.filter((r) => (SYSTEM_CLOSE_REASONS as readonly string[]).includes(r));
    expect(overlap).toEqual([]);
  });

  it('keeps `merged` out of the operator list', () => {
    expect(isCloseReason('merged')).toBe(true);
    expect(isOperatorCloseReason('merged')).toBe(false);
  });

  it('hints every operator option', () => {
    expect(Object.keys(CLOSE_REASON_HINTS).sort()).toEqual([...OPERATOR_CLOSE_REASONS].sort());
  });

  it('drops the three LeadClosureReason values that have no counterpart', () => {
    // budget_too_low -> budget_mismatch (same meaning, the enum's spelling);
    // requirements_changed is an amendment, not a death (updateRequirementCriteria);
    // property_unavailable / not_interested were per-LISTING facts and belong to
    // the shortlist row, not to the brief.
    for (const gone of ['budget_too_low', 'requirements_changed', 'property_unavailable', 'not_interested']) {
      expect(isCloseReason(gone)).toBe(false);
    }
    expect(isCloseReason('budget_mismatch')).toBe(true);
  });
});

describe('validateClosure', () => {
  it('rejects a missing or unknown reason', () => {
    expect(validateClosure(undefined).ok).toBe(false);
    expect(validateClosure({ reason: 'nope' as RequirementCloseReason }).ok).toBe(false);
  });

  it('refuses `merged` with a message that points at the merge', () => {
    const r = validateClosure({ reason: 'merged' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/merging/i);
  });

  it('requires a note for `other`, and trims it', () => {
    expect(validateClosure({ reason: 'other' }).ok).toBe(false);
    expect(validateClosure({ reason: 'other', note: '   ' }).ok).toBe(false);
    const ok = validateClosure({ reason: 'other', note: '  went quiet  ' });
    expect(ok).toEqual({ ok: true, reason: 'other', note: 'went quiet' });
  });

  it('normalizes a blank note on a reason that does not need one', () => {
    expect(validateClosure({ reason: 'found_elsewhere', note: '  ' })).toEqual({
      ok: true,
      reason: 'found_elsewhere',
      note: null,
    });
  });
});

describe('describeClosure', () => {
  it('renders the label alone, or the label with the note', () => {
    expect(describeClosure(null)).toBeNull();
    expect(describeClosure('could_not_contact')).toBe('Could not contact');
    expect(describeClosure('other', 'moved abroad')).toBe('Other — moved abroad');
    expect(describeClosure('other', '   ')).toBe('Other');
  });
});

// ---------------------------------------------------------------------------
// Status sets
// ---------------------------------------------------------------------------

describe('status sets', () => {
  it('partition RequirementStatus into open and closed', () => {
    expect([...OPEN_STATUSES, ...CLOSED_STATUSES].sort()).toEqual(
      ['active', 'cancelled', 'expired', 'fulfilled', 'new', 'paused', 'qualifying'].sort(),
    );
  });

  it('names intake’s two as the leading edge of the open set', () => {
    // These are the statuses the matrix's `scope while new/qualifying` cells
    // key on, and the ones the intake inbox lists.
    expect([...INTAKE_STATUSES]).toEqual(['new', 'qualifying']);
    expect(INTAKE_STATUSES.every((s) => OPEN_STATUSES.includes(s))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Scope
// ---------------------------------------------------------------------------

const CITY = 'c1';
const SUB_CITY = 's1';
const ADVISOR = 'advisor-1';

function facts(over: Partial<RequirementFacts> = {}): RequirementFacts {
  return {
    id: 'r1',
    customerId: 'cu1',
    status: 'new',
    cityId: CITY,
    subCityId: SUB_CITY,
    currentAdvisorId: null,
    purpose: 'rent',
    qualifiedAt: null,
    mergedIntoId: null,
    customerProfileId: null,
    ...over,
  };
}

const intake: Actor = { id: 'a1', role: 'intake_agent', assignmentStatus: 'active', cityIds: [CITY] };
const advisor: Actor = {
  id: ADVISOR,
  role: 'advisor',
  assignmentStatus: 'active',
  cityIds: [CITY],
  subCityIds: [SUB_CITY],
};

describe('requirementScopeOf', () => {
  it('carries requirementStatus, which the status-qualified cells need', () => {
    // The Phase 2.3 defect, in one assertion: `requirement.update_criteria` is
    // "scope while new/qualifying" for intake, so a scope without a status
    // makes can() fail-closed and denies the entire role the cell exists for.
    const scope = requirementScopeOf(facts());
    expect(scope.requirementStatus).toBe('new');
    expect(can(intake, 'requirement.update_criteria', scope)).toBe(true);
    expect(can(intake, 'requirement.update_criteria', { ...scope, requirementStatus: null })).toBe(false);
  });

  it('hands intake the brief while it is theirs and takes it away once it is active', () => {
    expect(can(intake, 'requirement.update_criteria', requirementScopeOf(facts({ status: 'qualifying' })))).toBe(true);
    expect(
      can(intake, 'requirement.update_criteria', requirementScopeOf(facts({ status: 'active', currentAdvisorId: ADVISOR }))),
    ).toBe(false);
  });

  it('hands the owning advisor the brief once it is live, and not before', () => {
    const live = requirementScopeOf(facts({ status: 'active', currentAdvisorId: ADVISOR }));
    expect(can(advisor, 'requirement.update_criteria', live)).toBe(true);
    const notYet = requirementScopeOf(facts({ status: 'new', currentAdvisorId: ADVISOR }));
    expect(can(advisor, 'requirement.update_criteria', notYet)).toBe(false);
  });

  it('carries customerProfileId, so the customer’s own cancel cell can apply', () => {
    const mine = requirementScopeOf(facts({ customerProfileId: 'me' }));
    const me: Actor = { id: 'me', role: 'tenant', assignmentStatus: 'active' };
    expect(can(me, 'requirement.cancel', mine)).toBe(true);
    expect(can(me, 'requirement.cancel', { ...mine, customerProfileId: 'someone-else' })).toBe(false);
    // And it is only the cancel row: a customer never edits the brief directly.
    expect(can(me, 'requirement.update_criteria', mine)).toBe(false);
  });

  it('denies an out-of-city intake agent whatever the status', () => {
    const elsewhere = requirementScopeOf(facts({ cityId: 'other-city', subCityId: 'other-sub' }));
    expect(can(intake, 'requirement.qualify', elsewhere)).toBe(false);
    expect(can(intake, 'requirement.cancel', elsewhere)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// isAwaitingAdvisor
// ---------------------------------------------------------------------------

describe('isAwaitingAdvisor', () => {
  it('is true only for a qualified requirement with no advisor', () => {
    const at = new Date();
    expect(isAwaitingAdvisor({ status: 'qualifying', qualifiedAt: at, currentAdvisorId: null })).toBe(true);
  });

  it('is false for "someone clicked start" — the state it has to be told apart from', () => {
    expect(isAwaitingAdvisor({ status: 'qualifying', qualifiedAt: null, currentAdvisorId: null })).toBe(false);
  });

  it('is false once an advisor is on it, and false for every other status', () => {
    const at = new Date();
    expect(isAwaitingAdvisor({ status: 'qualifying', qualifiedAt: at, currentAdvisorId: ADVISOR })).toBe(false);
    expect(isAwaitingAdvisor({ status: 'new', qualifiedAt: at, currentAdvisorId: null })).toBe(false);
    expect(isAwaitingAdvisor({ status: 'active', qualifiedAt: at, currentAdvisorId: ADVISOR })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Criteria keys
// ---------------------------------------------------------------------------

describe('CRITERIA_KEYS', () => {
  it('matches the keys _normalize_requirement_criteria returns', () => {
    // The SQL returns these plus `city_id`, which is derived from `sub_city_id`
    // and is never something a caller sets. A key added to the TypeScript type
    // but not to the SQL would be silently dropped on the way through.
    expect([...CRITERIA_KEYS].sort()).toEqual(
      [
        'area_max',
        'area_min',
        'bathrooms_min',
        'bedrooms_min',
        'budget_max',
        'budget_min',
        'move_in_from',
        'move_in_to',
        'notes',
        'occupant_count',
        'property_types',
        'purpose',
        'sub_city_id',
      ].sort(),
    );
  });
});
