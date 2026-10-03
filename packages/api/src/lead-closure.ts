/**
 * Lead CLOSURE reasons (Phase 5 — third-order review §17 Phase 5; second-order
 * audit §11 Phase 5; first audit stage C4). Client-safe pure module (NO
 * 'use server'), same posture as customer-identity-keys.ts and
 * domain/requirement-criteria.ts: the portal's close forms import the option list and the
 * label map directly, so the operator's choices and the server's validation can
 * never drift into two different lists.
 *
 * WHAT THE PHASE IS. `LeadStatus.archived` says a case is dead and nothing about
 * why. Before this, the three paths that archive a lead each dropped their reason:
 * the legacy Archive button recorded none at all, Stage 5 "property unavailable"
 * buried its UnavailableReason in an audit note, and a `not_interested` showing
 * outcome left only the showing row. "Lost on price" and "never reached them" are
 * opposite operational problems that looked identical in every report.
 *
 * OPERATOR-PICKED vs SYSTEM-STAMPED. The six customer-side reasons are what a
 * human chooses when they close a case. `property_unavailable` and
 * `not_interested` are stamped by the pipeline steps that own those outcomes and
 * are deliberately NOT offered in any close form: an operator reaching for them is
 * recording the wrong thing in the wrong place — the availability step and the
 * showing outcome each already exist, already archive the lead, and now stamp
 * their own reason. Kept in the same enum rather than a second column because the
 * question being answered ("why did this case die") is one question, and a report
 * that had to union two columns would answer it wrong the first time someone
 * forgot the second one.
 */

import type { LeadClosureReason } from '@Gezalink/database';

export type { LeadClosureReason };

/** Reasons an operator may choose when closing a case by hand. */
export const OPERATOR_CLOSURE_REASONS = [
  'found_elsewhere',
  'budget_too_low',
  'no_longer_looking',
  'requirements_changed',
  'could_not_contact',
  'customer_cancelled',
  'other',
] as const satisfies readonly LeadClosureReason[];

export type OperatorClosureReason = (typeof OPERATOR_CLOSURE_REASONS)[number];

/**
 * Reasons only the pipeline writes. Listed so readers can render them and so the
 * close action can REFUSE them — an operator picking "property unavailable" here
 * would archive the lead without ever touching the listing's status, which is the
 * half of that outcome that actually matters.
 */
export const SYSTEM_CLOSURE_REASONS = [
  'property_unavailable',
  'not_interested',
] as const satisfies readonly LeadClosureReason[];

export const CLOSURE_REASON_LABELS: Record<LeadClosureReason, string> = {
  found_elsewhere: 'Found somewhere else',
  budget_too_low: 'Budget too low',
  no_longer_looking: 'No longer looking',
  requirements_changed: 'Requirements changed',
  could_not_contact: 'Could not contact',
  customer_cancelled: 'Customer cancelled',
  property_unavailable: 'Property unavailable',
  not_interested: 'Not interested after showing',
  other: 'Other',
};

/** One line of operator-facing help per option, for the close form. */
export const CLOSURE_REASON_HINTS: Record<OperatorClosureReason, string> = {
  found_elsewhere: 'They have taken another property, ours or someone else’s.',
  budget_too_low: 'They cannot afford this price band — the search itself is still live elsewhere.',
  no_longer_looking: 'They have called the search off entirely.',
  requirements_changed: 'Still looking, but for something different from what we have been showing.',
  could_not_contact: 'Unreachable after repeated attempts — nobody said no, we just never got them.',
  customer_cancelled: 'They explicitly asked us to stop.',
  other: 'None of the above — say what happened in the note.',
};

export function isLeadClosureReason(v: unknown): v is LeadClosureReason {
  return typeof v === 'string' && v in CLOSURE_REASON_LABELS;
}

export function isOperatorClosureReason(v: unknown): v is OperatorClosureReason {
  return (OPERATOR_CLOSURE_REASONS as readonly string[]).includes(v as string);
}

export interface LeadClosureInput {
  reason: LeadClosureReason;
  note?: string | null;
}

/**
 * Shared validation for every hand-entered close. Returns the normalized closure
 * or a message to hand back as a VALIDATION_ERROR.
 *
 * `other` REQUIRES a note. Without that rule it becomes the path of least
 * resistance — one click, no typing — and the column degrades into exactly the
 * unstructured `archived` it was added to replace.
 */
export function validateClosure(
  input: LeadClosureInput | null | undefined,
): { ok: true; reason: LeadClosureReason; note: string | null } | { ok: false; message: string } {
  const reason = input?.reason;
  if (!isLeadClosureReason(reason)) {
    return { ok: false, message: 'Choose why this case is being closed.' };
  }
  if (!isOperatorClosureReason(reason)) {
    return {
      ok: false,
      message:
        reason === 'property_unavailable'
          ? 'Record this on the availability step so the listing’s status is updated too.'
          : 'Record this as the showing’s outcome — it closes the lead itself.',
    };
  }
  const note = input?.note?.trim() || null;
  if (reason === 'other' && !note) {
    return { ok: false, message: 'Describe what happened — “Other” needs a note.' };
  }
  return { ok: true, reason, note };
}

/** One-line rendering of a recorded closure, for read-only surfaces. */
export function describeClosure(
  reason: LeadClosureReason | null | undefined,
  note?: string | null,
): string | null {
  if (!reason) return null;
  const label = CLOSURE_REASON_LABELS[reason];
  const trimmed = note?.trim();
  return trimmed ? `${label} — ${trimmed}` : label;
}
