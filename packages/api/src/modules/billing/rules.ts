/**
 * `billing` — pure rules (S4.4). No database, no I/O: the notices and both apps' copy maps read these.
 */

/** Spec monetization §2: why Finance rejects a receipt. The buyer sees the clause for it (`notifications/templates.ts`). */
export const ORDER_REJECTION_REASONS = [
  'amount_mismatch',
  'reference_missing',
  'unreadable_receipt',
  'not_received',
  'duplicate_receipt',
  'other',
] as const;
export type OrderRejectionReason = (typeof ORDER_REJECTION_REASONS)[number];

/**
 * S4.7: how long a receipt may wait for Finance before the queue marks it late (spec monetization §8, "how long it has waited against
 * the SLA"). A constant, not a setting: nothing in the plan asks for it to be edited, and the runbook (docs/ops/payments.md) quotes it.
 */
export const PAYMENT_SLA_HOURS = 24;

export type SlaState = 'ok' | 'due_soon' | 'late';

/** `ok` under 75 % of the SLA, `due_soon` up to it, `late` past it. Pure, so the queue and its test read the same thing. */
export function slaState(waitingMinutes: number, slaHours: number = PAYMENT_SLA_HOURS): SlaState {
  const limit = slaHours * 60;
  if (waitingMinutes >= limit) return 'late';
  return waitingMinutes >= limit * 0.75 ? 'due_soon' : 'ok';
}
