/** Small formatting helpers of the inbox screens (S5.6). Times are shown in Addis Ababa, like the rest of the product. */

const TZ = 'Africa/Addis_Ababa';

/** `14:05` for today, `Dec 3` / `ታኅ 3` for another day. */
export function listTime(iso: string, locale: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const sameDay = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d) === new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(now);
  return sameDay
    ? new Intl.DateTimeFormat(locale, { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
    : new Intl.DateTimeFormat(locale, { timeZone: TZ, month: 'short', day: 'numeric' }).format(d);
}

/** The time under a message bubble. */
export function messageTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
}

/** The text of a date separator that is neither today nor yesterday. */
export function dayText(key: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'short', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(`${key}T12:00:00Z`));
}

/** Two letters for an avatar that has no photo. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '')).toUpperCase();
}
