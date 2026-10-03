/**
 * Phase 2.5's no-database half for `domain/advisor-queues.ts`.
 *
 * `deriveNextAction` is the one thing in that module that can be wrong without
 * an error: a requirement filed under the wrong next action is simply worked
 * late. The cases below pin the ranking, because the order **is** the product —
 * a promise to a customer before a quiet property side before a draft.
 */

import { describe, it, expect } from 'vitest';

import {
  NEXT_ACTIONS,
  NEXT_ACTION_LABELS,
  NEXT_ACTION_RANK,
  deriveNextAction,
  isNextAction,
  type NextActionFacts,
} from '../domain/advisor-queues';
import { DUE_NOW_MINUTES } from '../domain/follow-ups';

const NOW = new Date('2026-10-03T10:00:00Z');

/** A brief with nothing wrong: contacted, shortlisted, no children in flight. */
const quiet: NextActionFacts = {
  status: 'active',
  nextFollowUpDueAt: null,
  offers: [],
  showings: [],
  hasContact: true,
  shortlistLive: 2,
};
const f = (over: Partial<NextActionFacts>): NextActionFacts => ({ ...quiet, ...over });

describe('next-action vocabulary', () => {
  it('has a label and a rank for every action, ranked in declaration order', () => {
    for (const a of NEXT_ACTIONS) {
      expect(NEXT_ACTION_LABELS[a]).toBeTruthy();
      expect(NEXT_ACTION_RANK[a]).toBe(NEXT_ACTIONS.indexOf(a));
    }
    expect(Object.keys(NEXT_ACTION_LABELS).sort()).toEqual([...NEXT_ACTIONS].sort());
  });

  it('puts follow_up_due first and monitoring last', () => {
    expect(NEXT_ACTIONS[0]).toBe('follow_up_due');
    expect(NEXT_ACTIONS[NEXT_ACTIONS.length - 1]).toBe('monitoring');
  });

  it('recognises only its own values', () => {
    for (const a of NEXT_ACTIONS) expect(isNextAction(a)).toBe(true);
    for (const junk of ['', null, undefined, 3, 'toString']) expect(isNextAction(junk)).toBe(false);
  });
});

describe('deriveNextAction', () => {
  it('is monitoring when nothing needs a person', () => {
    expect(deriveNextAction(quiet, NOW)).toBe('monitoring');
  });

  it('needs first contact before anything else the advisor controls, and then matching', () => {
    expect(deriveNextAction(f({ hasContact: false }), NOW)).toBe('needs_first_contact');
    expect(deriveNextAction(f({ hasContact: false, shortlistLive: 0 }), NOW)).toBe('needs_first_contact');
    expect(deriveNextAction(f({ shortlistLive: 0 }), NOW)).toBe('needs_matching');
  });

  it('flags a showing as upcoming only while it is still ahead of or in a visit', () => {
    for (const s of ['requested', 'confirmed', 'in_progress'] as const) {
      expect(deriveNextAction(f({ showings: [{ status: s }] }), NOW)).toBe('showing_upcoming');
    }
    for (const s of ['completed', 'cancelled', 'no_show', null] as const) {
      expect(deriveNextAction(f({ showings: [{ status: s }] }), NOW)).toBe('monitoring');
    }
  });

  it('reads whose turn an offer is from its status, and ghost from ghost_at', () => {
    expect(deriveNextAction(f({ offers: [{ status: 'submitted', ghost: false }] }), NOW)).toBe('offer_awaiting_property');
    expect(deriveNextAction(f({ offers: [{ status: 'countered', ghost: false }] }), NOW)).toBe('offer_awaiting_customer');
    expect(deriveNextAction(f({ offers: [{ status: 'draft', ghost: false }] }), NOW)).toBe('offer_awaiting_customer');
    expect(deriveNextAction(f({ offers: [{ status: 'submitted', ghost: true }] }), NOW)).toBe('offer_ghost');
    expect(deriveNextAction(f({ offers: [{ status: 'countered', ghost: true }] }), NOW)).toBe('offer_ghost');
  });

  it('ignores offers that are no longer a negotiation', () => {
    for (const s of ['accepted', 'rejected', 'withdrawn', 'expired', 'fell_through', null] as const) {
      expect(deriveNextAction(f({ offers: [{ status: s, ghost: true }] }), NOW)).toBe('monitoring');
    }
  });

  it('ranks by urgency when several apply', () => {
    const everything = f({
      hasContact: false,
      shortlistLive: 0,
      showings: [{ status: 'confirmed' }],
      offers: [
        { status: 'draft', ghost: false },
        { status: 'submitted', ghost: false },
        { status: 'submitted', ghost: true },
      ],
    });
    expect(deriveNextAction(everything, NOW)).toBe('offer_ghost');
    expect(deriveNextAction({ ...everything, offers: everything.offers.slice(0, 2) }, NOW)).toBe('offer_awaiting_property');
    expect(deriveNextAction({ ...everything, offers: everything.offers.slice(0, 1) }, NOW)).toBe('offer_awaiting_customer');
    expect(deriveNextAction({ ...everything, offers: [] }, NOW)).toBe('showing_upcoming');
    expect(deriveNextAction({ ...everything, offers: [], showings: [] }, NOW)).toBe('needs_first_contact');
  });

  it('puts a due follow-up above everything, including a ghost offer', () => {
    const due = new Date(NOW.getTime() + DUE_NOW_MINUTES * 60_000);
    expect(deriveNextAction(f({ nextFollowUpDueAt: due, offers: [{ status: 'submitted', ghost: true }] }), NOW)).toBe(
      'follow_up_due',
    );
    // An overdue one counts too.
    expect(deriveNextAction(f({ nextFollowUpDueAt: new Date(NOW.getTime() - 86_400_000) }), NOW)).toBe('follow_up_due');
  });

  it('does not call a follow-up due until it is inside the window', () => {
    const later = new Date(NOW.getTime() + (DUE_NOW_MINUTES + 1) * 60_000);
    expect(deriveNextAction(f({ nextFollowUpDueAt: later }), NOW)).toBe('monitoring');
  });

  it('never shouts about a paused brief, whatever its children say', () => {
    const noisy = f({
      status: 'paused',
      hasContact: false,
      shortlistLive: 0,
      nextFollowUpDueAt: new Date(NOW.getTime() - 1),
      offers: [{ status: 'submitted', ghost: true }],
      showings: [{ status: 'confirmed' }],
    });
    expect(deriveNextAction(noisy, NOW)).toBe('monitoring');
  });
});
