import { formatCents, parseMoneyCents } from './money';

/**
 * Group thousands without relying on Intl (RN Hermes-safe). String-first: an ETB
 * amount is parsed to integer cents and formatted from the digits, so a
 * Decimal(15,2) value keeps its cents instead of being Math.round-ed away (audit B1).
 */
export function groupThousands(value: number | string): string {
  return formatCents(parseMoneyCents(value) ?? 0);
}

/** ETB currency, e.g. "ETB 25,000", "ETB 25,000.50" or "ETB 25,000 / month". */
export function formatEtb(amount: number | string | null | undefined, perMonth = false): string {
  // null/undefined has always rendered as "ETB 0"; only an unparseable value is "—".
  const cents = amount === null || amount === undefined ? 0 : parseMoneyCents(amount);
  if (cents === null) return 'ETB —';
  return `ETB ${formatCents(cents)}${perMonth ? ' / month' : ''}`;
}

/** "Jul 8, 2026" */
export function formatDate(d: Date | string | null | undefined): string {
  if (!d) return '—';
  const date = typeof d === 'string' ? new Date(d) : d;
  if (Number.isNaN(date.getTime())) return '—';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
}

/** "09:14 AM" */
export function formatTime(d: Date | string | null | undefined): string {
  if (!d) return '—';
  const date = typeof d === 'string' ? new Date(d) : d;
  if (Number.isNaN(date.getTime())) return '—';
  let h = date.getHours();
  const m = date.getMinutes().toString().padStart(2, '0');
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m} ${ampm}`;
}
