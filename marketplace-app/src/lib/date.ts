const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const pad = (n: number) => n.toString().padStart(2, '0');

export function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/** yyyy-mm-dd in local time. */
export function toISODate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parseISODate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

/** "Sat, Jul 5" */
export function formatShortDate(iso: string): string {
  const d = parseISODate(iso);
  return `${WEEKDAYS_SHORT[d.getDay()]}, ${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}`;
}

/** "Today" / "Tomorrow" / weekday name for date-chip labels. */
export function relativeDayLabel(date: Date): string {
  const today = new Date();
  const diffDays = Math.round(
    (new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() -
      new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) /
      86_400_000,
  );
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Tomorrow';
  return WEEKDAYS[date.getDay()];
}

/** "Today" / "Tomorrow" / "Sat, Jul 5" — compact date label for an appointment card. */
export function formatAppointmentDate(epochMs: number): string {
  const d = new Date(epochMs);
  const day = relativeDayLabel(d);
  if (day === 'Today' || day === 'Tomorrow') return day;
  return `${WEEKDAYS_SHORT[d.getDay()]}, ${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}`;
}

/** "Today" / "Tomorrow" / "Saturday, Jul 5" — full date label for a detail-page hero. */
export function formatAppointmentDateLong(epochMs: number): string {
  const d = new Date(epochMs);
  const day = relativeDayLabel(d);
  if (day === 'Today' || day === 'Tomorrow') return day;
  return `${WEEKDAYS[d.getDay()]}, ${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}`;
}

/**
 * True when `epochMs` falls on a calendar day strictly before today (local time).
 * Date-only on purpose: an appointment scheduled for today is never "past", even if
 * its time has elapsed, because the tenant may still arrive late.
 */
export function isBeforeToday(epochMs: number): boolean {
  const d = new Date(epochMs);
  const now = new Date();
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return day < today;
}

/** "3:00 PM" in local time, without relying on Intl (Hermes-safe). */
export function formatAppointmentTime(epochMs: number): string {
  const d = new Date(epochMs);
  const hours24 = d.getHours();
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  const period = hours24 < 12 ? 'AM' : 'PM';
  return `${hours12}:${pad(d.getMinutes())} ${period}`;
}

type DateLocale = 'en' | 'am';

const MONTHS_AM = ['ጃንዋሪ', 'ፌብሩዋሪ', 'ማርች', 'ኤፕሪል', 'ሜይ', 'ጁን', 'ጁላይ', 'ኦገስት', 'ሴፕቴምበር', 'ኦክቶበር', 'ኖቬምበር', 'ዲሴምበር'];
const monthName = (month: number, locale: DateLocale) => (locale === 'am' ? MONTHS_AM : MONTHS_SHORT)[month];

/** "just now" / "5m ago" / "3h ago" / "2d ago" / "Jul 5" */
export function formatRelativeTime(epochMs: number, locale: DateLocale = 'en'): string {
  const am = locale === 'am';
  const seconds = Math.floor((Date.now() - epochMs) / 1000);
  if (seconds < 45) return am ? 'አሁን' : 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return am ? `ከ${minutes} ደቂቃ በፊት` : `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return am ? `ከ${hours} ሰዓት በፊት` : `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return am ? `ከ${days} ቀን በፊት` : `${days}d ago`;
  const d = new Date(epochMs);
  return `${monthName(d.getMonth(), locale)} ${d.getDate()}`;
}

/** "Jul 5, 2026" — absolute date label, Hermes-safe (no Intl). */
export function formatDateLong(epochMs: number, locale: DateLocale = 'en'): string {
  const d = new Date(epochMs);
  return `${monthName(d.getMonth(), locale)} ${d.getDate()}, ${d.getFullYear()}`;
}

// Africa/Addis_Ababa is a fixed UTC+3 offset (no DST), so "today"/"yesterday"
// can be computed without a timezone database — just shift the epoch before
// taking the calendar day, instead of using the device's local time zone.
const ADDIS_OFFSET_MS = 3 * 60 * 60 * 1000;

function addisCalendarDayIndex(epochMs: number): number {
  return Math.floor((epochMs + ADDIS_OFFSET_MS) / 86_400_000);
}

/**
 * Whole Addis Ababa calendar days between `iso` and now (0 = today, 1 =
 * yesterday, ...). Used for the listing "freshness" label — deliberately
 * pinned to Addis Ababa's fixed offset rather than device-local time, so the
 * day boundary is consistent regardless of where the tenant's phone thinks it
 * is (e.g. diaspora users).
 */
export function daysAgoAddis(iso: string): number {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return 0;
  return Math.max(0, addisCalendarDayIndex(Date.now()) - addisCalendarDayIndex(ts));
}
