/**
 * The posting-fee screens' pure rules (S4.4): which words explain a plan, and how an amount reads. No React, no I/O, so the
 * dashboard, the wizard's step 7 and the payment page agree, and a test can walk every case against both message files.
 */

export type PlanMode = 'slot' | 'free_window' | 'payment' | 'awaiting_payment';
export type SlotSource = 'order' | 'subscription' | 'grant' | 'migration' | 'credit';

export const SLOT_SOURCES: readonly SlotSource[] = ['order', 'subscription', 'grant', 'migration', 'credit'];

/** The message key (under `posting.`) that says what a plan will do for the lister. */
export function planMessageKey(mode: PlanMode, source: SlotSource | null): string {
  if (mode === 'slot') return `slot.${source ?? 'order'}`;
  if (mode === 'free_window') return 'free';
  if (mode === 'payment') return 'pay';
  return 'awaiting';
}

/** `'1150.00'` -> `1,150`, `'1150.50'` -> `1,150.50`: the amount without the `.00` a whole-birr price carries. */
export function birr(amount: string): string {
  const [whole = '0', frac = '00'] = amount.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac === '00' ? grouped : `${grouped}.${frac}`;
}

/** The duration to preselect: the shortest on offer (the cheapest). `null` when nothing is on sale. */
export function defaultDuration(options: readonly { duration_days: number }[]): number | null {
  return options.length ? Math.min(...options.map((o) => o.duration_days)) : null;
}

/** Order statuses a buyer can still pay or replace a receipt on. */
export const PAYABLE_STATUSES = ['awaiting_payment', 'payment_submitted', 'rejected'] as const;

export const RECEIPT_ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf';
export const RECEIPT_MAX_BYTES = 8 * 1024 * 1024;

/** Codes the posting-fee screens can see, each with copy under `posting.errors` / `payment.errors` in both message files. */
export const POSTING_ERROR_CODES = [
  'duration_required', 'invalid_duration', 'posting_fee_unavailable', 'payment_under_review', 'phone_not_verified',
  'incomplete_listing', 'invalid_status', 'forbidden', 'account_suspended', 'not_found', 'order_not_found',
  'product_not_found', 'product_not_available', 'price_not_set', 'reference_exhausted',
] as const;

export const PAYMENT_ERROR_CODES = [
  'invalid_input', 'file_too_large', 'unsupported_format', 'upload_failed', 'receipt_not_uploaded', 'receipt_key_mismatch', 'invalid_sha256',
  'invalid_payer_name', 'invalid_paid_at', 'invalid_status', 'order_not_found', 'forbidden', 'account_suspended',
] as const;

export function errorCopyKey(namespace: 'posting' | 'payment', error: { code?: string; message?: string } | null | undefined): string {
  const known: readonly string[] = namespace === 'posting' ? [...POSTING_ERROR_CODES, 'UNAUTHENTICATED'] : [...PAYMENT_ERROR_CODES, 'UNAUTHENTICATED'];
  const code = error?.code === 'UNAUTHENTICATED' ? 'UNAUTHENTICATED' : error?.message ?? '';
  return `errors.${known.includes(code) ? code : 'generic'}`;
}
