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
