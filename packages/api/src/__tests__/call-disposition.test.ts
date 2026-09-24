import { describe, it, expect } from 'vitest';

// Call-disposition contract (Phase 6 of
// doc/crm_domain_architecture_third_order_review_sep23.md §17 Phase 6; first
// audit C5.2).
//
// These pin the three rules that make logging a dial worth doing: an unanswered
// call can be logged in one tap (no mandatory sentence, which is what stopped
// agents logging at all), a connected call cannot be logged without saying what
// was agreed, and whatever is written lands non-empty in columns that are NOT
// NULL.

import {
  CALL_DISPOSITIONS,
  CALL_DISPOSITION_LABELS,
  isCallDisposition,
  isReached,
  dispositionToActionOutcome,
  describeCall,
  validateCallLog,
} from '../call-disposition';

describe('disposition vocabulary', () => {
  it('labels every disposition', () => {
    for (const d of CALL_DISPOSITIONS) expect(CALL_DISPOSITION_LABELS[d]).toBeTruthy();
    expect(Object.keys(CALL_DISPOSITION_LABELS).sort()).toEqual([...CALL_DISPOSITIONS].sort());
  });

  it('recognises only its own values', () => {
    for (const d of CALL_DISPOSITIONS) expect(isCallDisposition(d)).toBe(true);
    for (const junk of ['reached_continuing', 'answered', '', null, undefined, 7]) {
      expect(isCallDisposition(junk)).toBe(false);
    }
  });

  it('treats exactly one disposition as having reached the party', () => {
    expect(CALL_DISPOSITIONS.filter(isReached)).toEqual(['connected']);
  });
});

describe('mapping onto the existing CallCenterActionOutcome enum', () => {
  it('collapses every unreachable disposition to unreachable_documented', () => {
    expect(dispositionToActionOutcome('no_answer')).toBe('unreachable_documented');
    expect(dispositionToActionOutcome('busy')).toBe('unreachable_documented');
    expect(dispositionToActionOutcome('voicemail')).toBe('unreachable_documented');
  });

  it('maps a connected call to reached_continuing', () => {
    expect(dispositionToActionOutcome('connected')).toBe('reached_continuing');
  });
});

describe('describeCall', () => {
  it('is never empty, because the columns it feeds are NOT NULL', () => {
    for (const d of CALL_DISPOSITIONS) {
      expect(describeCall(d)).toBe(CALL_DISPOSITION_LABELS[d]);
      expect(describeCall(d, '   ')).toBe(CALL_DISPOSITION_LABELS[d]);
      expect(describeCall(d, null).length).toBeGreaterThan(0);
    }
  });

  it('keeps the operator note alongside the label', () => {
    expect(describeCall('connected', 'Owner confirms it is still free')).toBe(
      'Connected — Owner confirms it is still free',
    );
  });
});

describe('validateCallLog', () => {
  it('accepts an unanswered dial with no note at all — the one-tap case', () => {
    const res = validateCallLog({ disposition: 'no_answer' });
    expect(res).toEqual({
      ok: true,
      disposition: 'no_answer',
      note: null,
      description: 'No answer',
    });
  });

  it('refuses a connected call with nothing recorded', () => {
    expect(validateCallLog({ disposition: 'connected' })).toEqual({
      ok: false,
      message: 'Say what was agreed on the call.',
    });
    expect(validateCallLog({ disposition: 'connected', note: '   ' }).ok).toBe(false);
  });

  it('refuses a disposition it does not recognise rather than guessing one', () => {
    expect(validateCallLog({ disposition: 'unreachable_documented' }).ok).toBe(false);
    expect(validateCallLog({ disposition: undefined }).ok).toBe(false);
  });

  it('trims the note it hands back', () => {
    const res = validateCallLog({ disposition: 'connected', note: '  will call back Monday  ' });
    expect(res).toMatchObject({ ok: true, note: 'will call back Monday' });
  });
});
