import { describe, it, expect } from 'vitest';

// Closure-reason contract (Phase 5 of
// doc/crm_domain_architecture_third_order_review_sep23.md §17 Phase 5).
//
// These pin the two rules that make the column worth having: `other` cannot be a
// one-click escape from saying anything, and the two system-stamped reasons can
// never be picked by hand — each belongs to a pipeline step that archives the lead
// itself and does the other half of the work (updating the listing's status,
// recording the showing's outcome).

import {
  OPERATOR_CLOSURE_REASONS,
  SYSTEM_CLOSURE_REASONS,
  CLOSURE_REASON_LABELS,
  CLOSURE_REASON_HINTS,
  isLeadClosureReason,
  isOperatorClosureReason,
  validateClosure,
  describeClosure,
} from '../lead-closure';

describe('closure reason sets', () => {
  it('splits every reason into exactly one of operator-picked or system-stamped', () => {
    const all = [...OPERATOR_CLOSURE_REASONS, ...SYSTEM_CLOSURE_REASONS].sort();
    expect(all).toEqual(Object.keys(CLOSURE_REASON_LABELS).sort());
    expect(OPERATOR_CLOSURE_REASONS.filter((r) => (SYSTEM_CLOSURE_REASONS as readonly string[]).includes(r))).toEqual([]);
  });

  it('gives every operator-pickable reason a label and a hint', () => {
    for (const r of OPERATOR_CLOSURE_REASONS) {
      expect(CLOSURE_REASON_LABELS[r]).toBeTruthy();
      expect(CLOSURE_REASON_HINTS[r]).toBeTruthy();
    }
  });

  it('recognises system reasons as valid values but not as operator choices', () => {
    for (const r of SYSTEM_CLOSURE_REASONS) {
      expect(isLeadClosureReason(r)).toBe(true);
      expect(isOperatorClosureReason(r)).toBe(false);
    }
  });

  it('rejects unknown strings', () => {
    expect(isLeadClosureReason('archived')).toBe(false);
    expect(isLeadClosureReason(undefined)).toBe(false);
    expect(isLeadClosureReason('')).toBe(false);
  });
});

describe('validateClosure', () => {
  it('requires a reason at all — an unexplained close is what the phase removes', () => {
    const res = validateClosure(undefined);
    expect(res.ok).toBe(false);
  });

  it('accepts an operator reason with no note and normalizes the empty note to null', () => {
    const res = validateClosure({ reason: 'found_elsewhere', note: '   ' });
    expect(res).toEqual({ ok: true, reason: 'found_elsewhere', note: null });
  });

  it('trims a supplied note rather than storing the operator’s whitespace', () => {
    const res = validateClosure({ reason: 'budget_too_low', note: '  asked for 20k  ' });
    expect(res).toEqual({ ok: true, reason: 'budget_too_low', note: 'asked for 20k' });
  });

  it('refuses `other` without a note — otherwise it becomes the silent default', () => {
    expect(validateClosure({ reason: 'other' }).ok).toBe(false);
    expect(validateClosure({ reason: 'other', note: '  ' }).ok).toBe(false);
    expect(validateClosure({ reason: 'other', note: 'moved cities' })).toEqual({
      ok: true, reason: 'other', note: 'moved cities',
    });
  });

  it('refuses the system reasons and points at the step that owns each', () => {
    const unavailable = validateClosure({ reason: 'property_unavailable' });
    expect(unavailable.ok).toBe(false);
    expect(unavailable.ok === false && unavailable.message).toMatch(/availability/i);

    const notInterested = validateClosure({ reason: 'not_interested' });
    expect(notInterested.ok).toBe(false);
    expect(notInterested.ok === false && notInterested.message).toMatch(/showing/i);
  });
});

describe('describeClosure', () => {
  it('returns null for a lead with no reason on file, never a fabricated label', () => {
    expect(describeClosure(null)).toBeNull();
    expect(describeClosure(undefined, 'a note with no reason')).toBeNull();
  });

  it('appends the note when there is one', () => {
    expect(describeClosure('could_not_contact')).toBe('Could not contact');
    expect(describeClosure('could_not_contact', 'four calls, no answer')).toBe(
      'Could not contact — four calls, no answer',
    );
  });
});
