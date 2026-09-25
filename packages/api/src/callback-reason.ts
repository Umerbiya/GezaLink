/**
 * Callback REASON vocabulary (Phase 4 — docs/callcenter/sep_25_implementationplan.md
 * §5 Phase 4, §2.6). Client-safe pure module (NO 'use server'), same posture as
 * call-disposition.ts, lead-closure.ts, customer-identity-keys.ts and
 * find-me-requirement.ts: the scheduling form's options and the server's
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
