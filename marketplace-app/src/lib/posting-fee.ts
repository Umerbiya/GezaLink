import type { SubmitPlan } from '@/services/api/my-listings-repo';
import type { MessageKey } from '@/i18n/messages';

/**
 * The posting-fee screens' pure rules (S4.4), the app's copy of the portal's `lib/posting-fee.ts`: which words explain a plan, how
 * an amount reads, which duration is preselected. No React and no I/O, so `posting-fee.test.ts` can walk every case.
 */

export type PlanMode = SubmitPlan['mode'];
export type SlotSource = NonNullable<SubmitPlan['source']>;
export const SLOT_SOURCES: readonly SlotSource[] = ['order', 'subscription', 'grant', 'migration', 'credit'];

/** The message key that says what a plan will do for the lister. */
export function planMessageKey(mode: PlanMode, source: SlotSource | null): MessageKey {
  if (mode === 'slot') return `posting.slot.${source ?? 'order'}` as MessageKey;
  if (mode === 'free_window') return 'posting.free';
  if (mode === 'payment') return 'posting.pay';
  return 'posting.awaiting';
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

export const ORDER_STATUSES = ['awaiting_payment', 'payment_submitted', 'confirmed', 'rejected', 'expired', 'cancelled', 'refunded'] as const;
export const REJECTION_CODES = ['amount_mismatch', 'reference_missing', 'unreadable_receipt', 'not_received', 'duplicate_receipt', 'other'] as const;

/** `YYYY-MM-DD` of `now` on the device's own clock: what the receipt's date field starts with. */
export function todayText(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * The instant a person means by what they typed in the receipt's date field: `YYYY-MM-DD`, or `YYYY-MM-DD HH:mm` on their own
 * clock. A date alone means noon that day, except today, which means now (noon may not have come yet). `null` when it is not a
 * real date or is in the future: the server refuses both (`invalid_paid_at`), and it is cheaper to say so on the screen.
 */
export function parsePaidAt(text: string, now: Date = new Date()): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(text.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  const day = new Date(Number(y), Number(mo) - 1, Number(d), h === undefined ? 12 : Number(h), h === undefined ? 0 : Number(mi));
  if (Number.isNaN(day.getTime()) || day.getMonth() !== Number(mo) - 1 || day.getDate() !== Number(d)) return null;
  const at = h === undefined && todayText(now) === `${y}-${mo}-${d}` ? now : day;
  return at.getTime() > now.getTime() + 60_000 ? null : at.toISOString();
}
