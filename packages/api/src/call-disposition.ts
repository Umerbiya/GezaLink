/**
 * Call DISPOSITION vocabulary (Phase 6 — third-order review §17 Phase 6; first
 * audit stage C5.2; Sep-22 audit §D.2 "Call Outcome Logging Bar"). Client-safe
 * pure module (NO 'use server'), the same posture as lead-closure.ts,
 * customer-identity-keys.ts and domain/requirement-criteria.ts: the dial button's four
 * options and the server's validation come from one list, so they cannot drift.
 *
 * WHAT THE PHASE FIXES. Every phone number an operator works from was a bare
 * `tel:` anchor. The call happened outside the system entirely: an agent who rang
 * a lister and got voicemail had nowhere to say so, so "we have tried this owner
 * three times" and "nobody has ever dialled" looked identical on the screen and in
 * every report.
 *
 * HOW A DISPOSITION IS PERSISTED TODAY. Every place this vocabulary is used
 * already persists a dial — the ghost ladder counts
 * `CallCenterOnBehalfAction(ghost_call_attempt)` rows, the lister chase increments
 * `ListerVerificationTask.attempt_count`, and both already write an AuditLog row.
 * So a disposition is mapped onto the EXISTING `CallCenterActionOutcome` enum for
 * the ladder's own accounting, and recorded verbatim in the audit row's structured
 * `new_value` JSON for reporting.
 *
 * THE DATABASE ENUM. The workflow rewrite (docs/new/implementation_plan/stage-1.md
 * Phase 1.1) added a `CallDisposition` Postgres enum because `activities.disposition`
 * will store it. This list is type-bound to that enum below, so the dial bar, the
 * server validation and the column share one vocabulary.
 *
 * WHY `connected` IS THE ONLY ONE THAT REQUIRES A NOTE. The three unreachable
 * dispositions describe themselves completely — "no answer" is the whole fact, and
 * forcing a sentence to accompany it is what made operators skip logging in the
 * first place (the old forms required free text for every attempt). A connected
 * call is the opposite: the disposition says nothing about what was actually
 * agreed, so the note is the record. `describeCall` guarantees a non-empty string
 * either way, because the columns these land in are NOT NULL.
 */

import type { CallCenterActionOutcome, CallDisposition } from '@Gezalink/database';

export type { CallDisposition };

// The list is now the database enum `CallDisposition` (workflow rewrite Phase 1.1),
// because `activities.disposition` stores it. Type-only binding keeps this module
// client-safe: `satisfies` rejects a value the enum lacks, and the
// `Record<CallDisposition, …>` labels below reject an enum value missing here.
export const CALL_DISPOSITIONS = [
  'connected',
  'no_answer',
  'busy',
  'voicemail',
] as const satisfies readonly CallDisposition[];

export const CALL_DISPOSITION_LABELS: Record<CallDisposition, string> = {
  connected: 'Connected',
  no_answer: 'No answer',
  busy: 'Busy',
  voicemail: 'Left voicemail',
};

/** The one disposition that means we actually spoke to the party. */
export function isReached(disposition: CallDisposition): boolean {
  return disposition === 'connected';
}

export function isCallDisposition(value: unknown): value is CallDisposition {
  return typeof value === 'string' && (CALL_DISPOSITIONS as readonly string[]).includes(value);
}

/**
 * Map onto the existing `CallCenterActionOutcome` enum — the column the ghost
 * ladder's own accounting reads. The three unreachable dispositions all collapse
 * to `unreachable_documented`, which is exactly what that value means; the
 * finer-grained fact survives in the audit row rather than being lost.
 */
export function dispositionToActionOutcome(disposition: CallDisposition): CallCenterActionOutcome {
  return disposition === 'connected' ? 'reached_continuing' : 'unreachable_documented';
}

/**
 * The human line stored in the NOT NULL note columns
 * (`CallCenterOnBehalfAction.verbal_consent_note`, the audit note). Always
 * non-empty: the label alone is a complete record of an unanswered dial.
 */
export function describeCall(disposition: CallDisposition, note?: string | null): string {
  const label = CALL_DISPOSITION_LABELS[disposition];
  const trimmed = note?.trim();
  return trimmed ? `${label} — ${trimmed}` : label;
}

export type CallLogValidation =
  | { ok: true; disposition: CallDisposition; note: string | null; description: string }
  | { ok: false; message: string };

/**
 * Shared gate for every "log this dial" action. Callers pass the raw form values;
 * what comes back is what gets written, so no call site re-derives the note.
 */
export function validateCallLog(input: { disposition: unknown; note?: string | null }): CallLogValidation {
  if (!isCallDisposition(input.disposition)) {
    return { ok: false, message: 'Choose how the call went.' };
  }
  const note = input.note?.trim() || null;
  if (input.disposition === 'connected' && !note) {
    return { ok: false, message: 'Say what was agreed on the call.' };
  }
  return {
    ok: true,
    disposition: input.disposition,
    note,
    description: describeCall(input.disposition, note),
  };
}
