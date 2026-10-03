/**
 * One SLA vocabulary for the call center (Phase 5 — docs/callcenter/
 * sep_25_implementationplan.md §5 Phase 5 / §2.7).
 *
 * Client-safe, no 'use server' — same posture as call-disposition.ts,
 * lead-closure.ts and domain/requirement-criteria.ts. §2.7 catalogued five separate,
 * independently-declared SLA mechanisms scattered across call-center-hub.ts,
 * offers.ts, contact-attempts.ts and property-requests.ts, all producing the
 * SAME three-value shape (normal/warning/breached) with no shared name for it.
 * Every threshold that used to be redeclared per-file now lives here once;
 * those files import it instead. `grep -rn "BREACH_HOURS\|AGING_HOURS\|
 * EXPIRY_WARNING" packages/api/src` must return only this file.
 *
 * MECHANISM 4 (ListerVerificationTask.sla_due_at) is a persisted per-row
 * column, not a literal to delete — `listerChaseSlaState` below READS it
 * rather than recomputing a threshold.
 *
 * MECHANISM 5 (Lead.sla_due_at / sla_breached / escalated_at) is deliberately
 * READ-ONLY here. `runSlaBreachCron` (cron/sla-breach.ts) stays the sole
 * writer — `leadSlaState` only maps those already-computed fields onto this
 * shared vocabulary for display (the call-center dashboard's "My Active
 * Intake"). It never writes `sla_breached` and must not become a second
 * writer of it.
 *
 * GHOST OFFERS have no entry here on purpose. Their "SLA" is a 3-attempt call
 * ladder (GHOST_EXIT_ATTEMPTS in ghost-offers.ts), not a time threshold — the
 * dashboard's SLA matrix reads that queue's own per-row `attempts_remaining`
 * rather than importing a number from this file, because there isn't one.
 */

export type SlaState = 'normal' | 'warning' | 'breached';

// ── Thresholds — the single declaration of every number this module replaces ──

/**
 * Was ATTEMPT_EXPIRY_WARNING_MINUTES in call-center-hub.ts and
 * call-center-inbox.ts, and an inline `30 * 60 * 1000` in
 * contact-attempts.ts's getContactAttemptStats.
 */
export const ATTEMPT_EXPIRY_WARNING_MINUTES = 30;

/**
 * Was REQUEST_AGING_HOURS in call-center-hub.ts / call-center-inbox.ts, and
 * AGING_HOURS in property-requests.ts.
 */
export const REQUEST_AGING_HOURS = 24;

/** Was SLA_OVERDUE_HOURS in offers.ts — the 12h auto-SMS mark. */
export const OFFER_WARNING_HOURS = 12;
/**
 * Was SLA_BREACHED_HOURS in offers.ts and OFFER_BREACH_HOURS in
 * call-center-hub.ts — the 48h ghost mark.
 */
export const OFFER_BREACH_HOURS = 48;

/**
 * How soon a callback counts as "coming up" rather than merely scheduled.
 * Distinct from callbacks.ts's own DUE_NOW_MINUTES, which buckets the
 * callback QUEUE screen into due-now/today/upcoming sections — a display
 * grouping, not an SLA state. Both happen to be 30 minutes; that is a
 * coincidence of the current UX, not a dependency between the two files.
 */
export const CALLBACK_WARNING_MINUTES = 30;

/**
 * Mirrors the "critical" window in
 * apps/portal/components/leads/lead-meta.tsx's own `slaState` — that file is
 * a UI-only presentational helper the plan says must stay unchanged (§2.7),
 * so this is a second, deliberately-parallel declaration for the
 * call-center-side read, not a shared import.
 */
export const LEAD_WARNING_MINUTES = 30;

// ── Cutoff helpers — Date boundaries for Prisma predicates ──────────────────

export function attemptExpiryWarningCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() + ATTEMPT_EXPIRY_WARNING_MINUTES * 60_000);
}

export function requestAgingCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - REQUEST_AGING_HOURS * 60 * 60_000);
}

export function offerWarningCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - OFFER_WARNING_HOURS * 60 * 60_000);
}

export function offerBreachCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - OFFER_BREACH_HOURS * 60 * 60_000);
}

export function callbackWarningCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() + CALLBACK_WARNING_MINUTES * 60_000);
}

// ── Per-kind state derivation — the one vocabulary row-level UI reads through ──

/** Mechanism 2. Attempts never reach `breached` — the expiry cron sweeps a
 *  pending row straight to `expired` (or an agent marks it `unreachable`)
 *  before there is a second SLA state to occupy. */
export function attemptSlaState(expiresAt: Date, now: Date = new Date()): SlaState {
  return expiresAt.getTime() <= attemptExpiryWarningCutoff(now).getTime() ? 'warning' : 'normal';
}

/** Mechanism 3. Find-me briefs have no TTL by design (§7 Find-Me), so aging
 *  is the only starvation signal — there is no further "breached" state past
 *  it. */
export function requestSlaState(createdAt: Date, now: Date = new Date()): SlaState {
  return createdAt.getTime() <= requestAgingCutoff(now).getTime() ? 'warning' : 'normal';
}

/**
 * Mechanism 1. Offers already compute their own weighted priority bucket
 * (`computeOfferPriority` in offers.ts, `breached | overdue | fresh |
 * buyer_turn`) — this collapses that four-value bucket onto the shared
 * three-value vocabulary rather than re-deriving `hoursWaiting` from
 * `status`/`updated_at` a second time.
 */
export function offerSlaStateFromBucket(
  bucket: 'ghost' | 'breached' | 'overdue' | 'fresh' | 'buyer_turn',
): SlaState {
  // A ghosted offer is, by definition, already past the breach threshold —
  // that's what flips its status (Phase 4 — getAdvisorOfferQueue now includes
  // ghost offers so an advisor can reach their detail page from this queue).
  if (bucket === 'ghost' || bucket === 'breached') return 'breached';
  if (bucket === 'overdue') return 'warning';
  return 'normal';
}

/**
 * Mechanism 4 — the persisted per-row truth. Reads `sla_due_at`, never
 * recomputes it. `attemptCount` distinguishes "not yet chased" from "chased
 * and still waiting" within the same not-yet-overdue window, matching what
 * call-center-inbox.ts's `fromLister` already did before this module existed.
 */
export function listerChaseSlaState(
  slaDueAt: Date,
  attemptCount: number,
  now: Date = new Date(),
): SlaState {
  if (slaDueAt.getTime() < now.getTime()) return 'breached';
  return attemptCount > 0 ? 'warning' : 'normal';
}

/** The callback SLA that shipped after §2.7's table was written (Phase 4) —
 *  folded into the same vocabulary here so "one vocabulary... cover[s] all
 *  six queues" (§5 Phase 5's own dependency note). */
export function callbackSlaState(dueAt: Date, now: Date = new Date()): SlaState {
  if (dueAt.getTime() < now.getTime()) return 'breached';
  return dueAt.getTime() <= callbackWarningCutoff(now).getTime() ? 'warning' : 'normal';
}

/**
 * Mechanism 5 — READ-ONLY (see file header). A lead with no `sla_due_at`
 * (not yet at the qualification gate the cron tracks) reads as `normal`
 * rather than breached-by-absence.
 */
export function leadSlaState(
  lead: { sla_due_at: Date | null; sla_breached: boolean },
  now: Date = new Date(),
): SlaState {
  if (lead.sla_breached) return 'breached';
  if (!lead.sla_due_at) return 'normal';
  const diff = lead.sla_due_at.getTime() - now.getTime();
  if (diff <= 0) return 'breached';
  return diff <= LEAD_WARNING_MINUTES * 60_000 ? 'warning' : 'normal';
}
