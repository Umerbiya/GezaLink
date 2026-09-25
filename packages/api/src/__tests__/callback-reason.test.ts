import { describe, it, expect } from 'vitest';

// Callback-reason contract (Phase 4 of
// docs/callcenter/sep_25_implementationplan.md §5 Phase 4, §2.6).
//
// Pins the two rules that make this enum worth having over a bare "note" field:
// every reason has a label the scheduling form can render, and "other" cannot be
// a one-click escape from saying anything.

import {
  CALLBACK_REASONS,
  CALLBACK_REASON_LABELS,
  isCallbackReason,
  validateCallbackReason,
} from '../callback-reason';

describe('callback reason vocabulary', () => {
  it('labels every reason', () => {
    for (const r of CALLBACK_REASONS) expect(CALLBACK_REASON_LABELS[r]).toBeTruthy();
    expect(Object.keys(CALLBACK_REASON_LABELS).sort()).toEqual([...CALLBACK_REASONS].sort());
  });

  it('recognises only its own values', () => {
    for (const r of CALLBACK_REASONS) expect(isCallbackReason(r)).toBe(true);
    for (const junk of ['scheduled', 'follow_up', '', null, undefined, 7]) {
      expect(isCallbackReason(junk)).toBe(false);
    }
  });
});

describe('validateCallbackReason', () => {
  it('rejects a missing or unrecognised reason', () => {
    expect(validateCallbackReason(undefined)).toEqual({ ok: false, message: expect.any(String) });
    expect(validateCallbackReason({ reason: 'not_a_reason' })).toEqual({ ok: false, message: expect.any(String) });
  });

  it('accepts every non-"other" reason without a note', () => {
    for (const r of CALLBACK_REASONS.filter((x) => x !== 'other')) {
      expect(validateCallbackReason({ reason: r })).toEqual({ ok: true, reason: r, note: null });
    }
  });

  it('requires a note for "other"', () => {
    expect(validateCallbackReason({ reason: 'other' })).toEqual({ ok: false, message: expect.any(String) });
    expect(validateCallbackReason({ reason: 'other', note: '   ' })).toEqual({ ok: false, message: expect.any(String) });
    expect(validateCallbackReason({ reason: 'other', note: 'Asked to try again next week' })).toEqual({
      ok: true,
      reason: 'other',
      note: 'Asked to try again next week',
    });
  });

  it('trims whitespace from the note', () => {
    expect(validateCallbackReason({ reason: 'missed_call', note: '  called, no pickup  ' })).toEqual({
      ok: true,
      reason: 'missed_call',
      note: 'called, no pickup',
    });
  });
});
