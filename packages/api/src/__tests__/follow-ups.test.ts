/**
 * Phase 2.5's no-database half for `domain/follow-ups.ts`: the vocabulary and
 * the pure derivations. `callback-reason.test.ts` becomes this file when
 * `callbacks.ts` / `callback-reason.ts` are removed (stage-2.md §2.5 "Tests");
 * until then both ship, because `callback-reason.ts` still has live callers.
 */

import { describe, it, expect } from 'vitest';

import {
  DUE_NOW_MINUTES,
  FOLLOW_UP_REASONS,
  FOLLOW_UP_REASON_LABELS,
  deriveFollowUpCategory,
  followUpBucket,
  isFollowUpReason,
  validateFollowUpReason,
} from '../domain/follow-ups';

describe('follow-up reason vocabulary', () => {
  it('labels every reason, and only those', () => {
    for (const r of FOLLOW_UP_REASONS) expect(FOLLOW_UP_REASON_LABELS[r]).toBeTruthy();
    expect(Object.keys(FOLLOW_UP_REASON_LABELS).sort()).toEqual([...FOLLOW_UP_REASONS].sort());
  });

  it('recognises only its own values', () => {
    for (const r of FOLLOW_UP_REASONS) expect(isFollowUpReason(r)).toBe(true);
    for (const junk of ['scheduled', 'callback', '', null, undefined, 7, 'toString', '__proto__']) {
      expect(isFollowUpReason(junk)).toBe(false);
    }
  });
});

describe('validateFollowUpReason', () => {
  it('rejects a missing or unrecognised reason', () => {
    expect(validateFollowUpReason(undefined)).toEqual({ ok: false, message: expect.any(String) });
    expect(validateFollowUpReason({ reason: 'nope' })).toEqual({ ok: false, message: expect.any(String) });
  });

  it('accepts every non-"other" reason without a note', () => {
    for (const r of FOLLOW_UP_REASONS.filter((x) => x !== 'other')) {
      expect(validateFollowUpReason({ reason: r })).toEqual({ ok: true, reason: r, note: null });
    }
  });

  it('requires a note for "other" (ck_follow_up_other_note), and trims it', () => {
    expect(validateFollowUpReason({ reason: 'other' }).ok).toBe(false);
    expect(validateFollowUpReason({ reason: 'other', note: '   ' }).ok).toBe(false);
    expect(validateFollowUpReason({ reason: 'other', note: '  next week  ' })).toEqual({
      ok: true,
      reason: 'other',
      note: 'next week',
    });
  });
});

describe('deriveFollowUpCategory', () => {
  it('keeps the plain label for every reason but internal_follow_up', () => {
    for (const r of FOLLOW_UP_REASONS.filter((x) => x !== 'internal_follow_up')) {
      expect(deriveFollowUpCategory(r, 'requirement', 'offer')).toBe(FOLLOW_UP_REASON_LABELS[r]);
      expect(deriveFollowUpCategory(r, 'inquiry')).toBe(FOLLOW_UP_REASON_LABELS[r]);
    }
  });

  it('derives the internal follow-up label from the stage, not from a status column', () => {
    expect(deriveFollowUpCategory('internal_follow_up', 'requirement', 'matching')).toBe('Confirm showing');
    expect(deriveFollowUpCategory('internal_follow_up', 'requirement', 'showing')).toBe('Showing follow-up');
    expect(deriveFollowUpCategory('internal_follow_up', 'requirement', 'offer')).toBe('Offer / negotiation follow-up');
    expect(deriveFollowUpCategory('internal_follow_up', 'requirement')).toBe('Case follow-up');
    expect(deriveFollowUpCategory('internal_follow_up', 'requirement', 'closed')).toBe('Case follow-up');
    expect(deriveFollowUpCategory('internal_follow_up', 'inquiry', 'offer')).toBe('Availability / lister follow-up');
  });
});

describe('followUpBucket', () => {
  const now = new Date('2026-10-03T10:00:00');

  it('is overdue strictly before now', () => {
    expect(followUpBucket(new Date(now.getTime() - 1), now)).toBe('overdue');
  });

  it('is due_now from now through the due-now window, inclusive', () => {
    expect(followUpBucket(new Date(now), now)).toBe('due_now');
    expect(followUpBucket(new Date(now.getTime() + DUE_NOW_MINUTES * 60_000), now)).toBe('due_now');
  });

  it('is today after the window, and upcoming after midnight', () => {
    expect(followUpBucket(new Date(now.getTime() + (DUE_NOW_MINUTES + 1) * 60_000), now)).toBe('today');
    expect(followUpBucket(new Date('2026-10-03T23:59:59'), now)).toBe('today');
    expect(followUpBucket(new Date('2026-10-04T00:00:00'), now)).toBe('upcoming');
  });
});
