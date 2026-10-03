/**
 * Callback REASON vocabulary (Phase 4 — docs/callcenter/sep_25_implementationplan.md
 * §5 Phase 4, §2.6). Client-safe pure module (NO 'use server'), same posture as
 * call-disposition.ts, lead-closure.ts, customer-identity-keys.ts and
 * domain/requirement-criteria.ts: the scheduling form's options and the server's
 * validation come from one list, so they cannot drift.
 *
 * WHY A CLOSED ENUM, NOT A CONFIG TABLE. §14 of the Sep-25 proposal asked for
 * configurable call outcomes and callback reasons; §2.6 rejects both for the
 * reasoning call-disposition.ts already documents at length — a table would mean
 * a migration plus a mobile SQL mirror for what stays the lowest-priority phase
 * in the roadmap, and a drifting client/server option list is worse than a fixed
 * one. The same rejection applies here.
 *
 * `other` REQUIRES A NOTE, mirroring lead-closure.ts's own rule — without it,
 * "other" becomes the path of least resistance and the column degrades into an
 * unstructured free-for-all.
 */

import type { CallbackReason } from '@Gezalink/database';

export type { CallbackReason };

export const CALLBACK_REASONS = [
  'customer_requested',
  'missed_call',
  'needs_time_to_decide',
  'awaiting_document',
  'internal_follow_up',
  'other',
] as const satisfies readonly CallbackReason[];

export const CALLBACK_REASON_LABELS: Record<CallbackReason, string> = {
  customer_requested: 'Customer asked to be called back',
  missed_call: 'We tried them just now, no answer',
  needs_time_to_decide: 'They need time to decide',
  awaiting_document: 'Waiting on ID / payment / paperwork',
  internal_follow_up: 'Our own follow-up (check in on a case)',
  other: 'Other',
};

export function isCallbackReason(v: unknown): v is CallbackReason {
  return typeof v === 'string' && v in CALLBACK_REASON_LABELS;
}

/**
 * Display category for the Callbacks queue and the advisor Follow-ups screen
 * (Phase 3 — docs/advisor/sep_25_implementationplan.md §2.11, §4 Phase 3: "derive
 * display categories from (reason, context FK, lead.status) rather than new enum
 * values"). §2.11 rejected eight new CallbackReason values — six of the spec's
 * follow-up categories are `internal_follow_up` with a different context FK
 * (which interaction the callback grows out of) and lead stage, not a distinct
 * reason, so this reads a label off those three things instead of a stored column.
 *
 * Listing-context `internal_follow_up` covers both the spec's "Confirm
 * availability" and "Lister follow-up" — they collapse onto the exact same
 * predicate (a bare listing, no lead to read a stage off), so they render as one
 * category on purpose rather than guessing which one a given row means.
 */
export function deriveFollowUpCategory(
  reason: CallbackReason,
  contextKind: 'attempt' | 'lead' | 'request' | 'listing',
  leadStatus?: string | null,
): string {
  if (reason !== 'internal_follow_up') return CALLBACK_REASON_LABELS[reason];
  if (contextKind === 'listing') return 'Availability / lister follow-up';
  if (contextKind !== 'lead') return CALLBACK_REASON_LABELS[reason];
  switch (leadStatus) {
    case 'qualified':
    case 'availability_confirmed':
      return 'Confirm showing';
    case 'showing_scheduled':
      return 'Showing follow-up';
    case 'negotiating':
      return 'Offer / negotiation follow-up';
    default:
      return 'Case follow-up';
  }
}

export interface CallbackScheduleInput {
  reason: unknown;
  note?: string | null;
}

/** Shared gate for every "schedule a callback" form. */
export function validateCallbackReason(
  input: CallbackScheduleInput | null | undefined,
): { ok: true; reason: CallbackReason; note: string | null } | { ok: false; message: string } {
  const reason = input?.reason;
  if (!isCallbackReason(reason)) {
    return { ok: false, message: 'Choose why you’re scheduling this callback.' };
  }
  const note = input?.note?.trim() || null;
  if (reason === 'other' && !note) {
    return { ok: false, message: 'Describe why — “Other” needs a note.' };
  }
  return { ok: true, reason, note };
}
