/**
 * The Finance console's vocabulary as pure data and functions (S4.7), so `finance.test.ts` can pin it and the components stay layout
 * only: order status wording, the reasons Finance rejects a receipt with, how long a receipt has waited, money text, the filters of
 * the orders table and the range of the revenue report.
 *
 * Client components cannot import a module's index (it is server code), so what the screens need from the service is restated here
 * and the test holds each copy to the service: the reason codes, the SLA.
 */
import type { OrderStatusValue, SlaState } from '@Gezalink/api/modules/billing';

// ---------------------------------------------------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------------------------------------------------

export const ORDER_STATUSES: readonly OrderStatusValue[] = [
  'awaiting_payment',
  'payment_submitted',
  'confirmed',
  'rejected',
  'expired',
  'cancelled',
  'refunded',
];

export const ORDER_STATUS_LABEL: Record<OrderStatusValue, string> = {
  awaiting_payment: 'Awaiting payment',
  payment_submitted: 'Receipt to check',
  confirmed: 'Confirmed',
  rejected: 'Receipt rejected',
  expired: 'Expired',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
};

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export const ORDER_STATUS_TONE: Record<OrderStatusValue, Tone> = {
  awaiting_payment: 'neutral',
  payment_submitted: 'info',
  confirmed: 'success',
  rejected: 'danger',
  expired: 'neutral',
  cancelled: 'neutral',
  refunded: 'warning',
};

export function parseOrderStatus(value: string | string[] | undefined): OrderStatusValue | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return ORDER_STATUSES.find((s) => s === v);
}

export function parsePage(value: string | string[] | undefined): number {
  const n = Number(Array.isArray(value) ? value[0] : value);
  return Number.isInteger(n) && n >= 1 && n <= 10_000 ? n : 1;
}

export const PAGE_SIZE = 25;

// ---------------------------------------------------------------------------------------------------------------------
// Rejecting a receipt (spec monetization §2)
// ---------------------------------------------------------------------------------------------------------------------

export const REJECT_REASONS = [
  { code: 'amount_mismatch', label: 'The amount does not match the order', needsNote: false },
  { code: 'reference_missing', label: 'The order reference is missing from the transfer', needsNote: false },
  { code: 'unreadable_receipt', label: 'The receipt cannot be read: ask for a clearer one', needsNote: false },
  { code: 'not_received', label: 'The transfer has not arrived in the account', needsNote: false },
  { code: 'duplicate_receipt', label: 'This receipt was already used for another order', needsNote: false },
  { code: 'other', label: 'Another reason (explain in the note)', needsNote: true },
] as const;
export type RejectReason = (typeof REJECT_REASONS)[number]['code'];

export const NOTE_MAX = 500;

/** `null` when the pick is acceptable; otherwise the bare code the service would refuse it with. */
export function rejectProblem(code: string, note: string): string | null {
  const reason = REJECT_REASONS.find((r) => r.code === code);
  if (!reason) return 'reason_required';
  if (reason.needsNote && note.trim() === '') return 'reason_required';
  if (note.length > NOTE_MAX) return 'reason_required';
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// The clock
// ---------------------------------------------------------------------------------------------------------------------

export const SLA_LABEL: Record<SlaState, string> = { ok: 'Within the SLA', due_soon: 'Due soon', late: 'Late' };
export const SLA_TONE: Record<SlaState, Tone> = { ok: 'neutral', due_soon: 'warning', late: 'danger' };

/** `5` → `5 min`, `130` → `2 h 10 min`, `3000` → `2 d 2 h`. */
export function waitingText(minutes: number): string {
  const m = Math.max(0, Math.floor(minutes));
  if (m < 60) return `${m} min`;
  if (m < 60 * 24) return m % 60 === 0 ? `${m / 60} h` : `${Math.floor(m / 60)} h ${m % 60} min`;
  const days = Math.floor(m / (60 * 24));
  const hours = Math.floor((m % (60 * 24)) / 60);
  return hours === 0 ? `${days} d` : `${days} d ${hours} h`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Money and dates
// ---------------------------------------------------------------------------------------------------------------------

/** `'1150'` → `1,150.00`, `'-575.5'` → `-575.50`. A value that is not a plain decimal is shown as it came. */
export function money(amount: string | null | undefined): string {
  if (amount == null) return '—';
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!m) return amount;
  return `${m[1]}${m[2]!.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${(m[3] ?? '').padEnd(2, '0').slice(0, 2)}`;
}

/** `a - b` for two decimal strings, exact to the cent (no floats), printed like `money`. */
export function minus(a: string, b: string): string {
  const minor = (v: string): bigint => {
    const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(v.trim());
    if (!m) return BigInt(0);
    const n = BigInt(m[2]!) * BigInt(100) + BigInt((m[3] ?? '').padEnd(2, '0').slice(0, 2) || '0');
    return m[1] ? -n : n;
  };
  const d = minor(a) - minor(b);
  const abs = d < BigInt(0) ? -d : d;
  return money(`${d < BigInt(0) ? '-' : ''}${abs / BigInt(100)}.${String(abs % BigInt(100)).padStart(2, '0')}`);
}

/** `'0.1500'` → `15%`, `'0.0725'` → `7.25%`. */
export function ratePercent(rate: string): string {
  const n = Math.round(Number(rate) * 10_000) / 100;
  return `${Number.isFinite(n) ? n : rate}%`;
}

const ADDIS: Intl.DateTimeFormatOptions = { timeZone: 'Africa/Addis_Ababa', dateStyle: 'medium', timeStyle: 'short' };

/** The staff console shows Addis Ababa time, whatever the staff member's laptop says. */
export function when(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-GB', ADDIS).format(new Date(iso));
}

export function day(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Addis_Ababa', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

// ---------------------------------------------------------------------------------------------------------------------
// The revenue range
// ---------------------------------------------------------------------------------------------------------------------

export type Bucket = 'day' | 'month' | 'all';

export function parseBucket(value: string | string[] | undefined): Bucket {
  const v = Array.isArray(value) ? value[0] : value;
  return v === 'day' || v === 'all' ? v : 'month';
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ADDIS_OFFSET = '+03:00';

/** `'2026-12-04'` → the instant that day starts in Addis Ababa; `null` for anything that is not a real date. */
export function addisStart(dateText: string): string | null {
  if (!DAY.test(dateText)) return null;
  const d = new Date(`${dateText}T00:00:00${ADDIS_OFFSET}`);
  return Number.isNaN(d.getTime()) || day(d.toISOString()) !== dateText ? null : d.toISOString();
}

/** The report's range from the page's `from` / `to` day fields (both inclusive days); defaults to the last 30 days. Pure given `now`. */
export function revenueRange(from: string | undefined, to: string | undefined, now: Date = new Date()): { from: string; to: string; fromDay: string; toDay: string } {
  const todayDay = day(now.toISOString());
  const toDay = to && addisStart(to) ? to : todayDay;
  const fromDefault = day(new Date(now.getTime() - 29 * 86_400_000).toISOString());
  const fromDay = from && addisStart(from) ? from : fromDefault;
  const start = addisStart(fromDay)!;
  // `to` is inclusive on the page and exclusive in the service: the start of the next day
  const end = new Date(new Date(addisStart(toDay)!).getTime() + 86_400_000).toISOString();
  return { from: start, to: end, fromDay, toDay };
}
