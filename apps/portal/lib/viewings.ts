/**
 * Viewing helpers for the portal's screens (S5.3): the key of the copy that explains a failed call, and the small pure rules the picker and
 * the cards share. A service or action carries the bare snake_case code in `error.message`; a code with no copy of its own falls back to the
 * generic line. Pure, so `viewings.test.ts` can walk every code the viewing contracts can answer against both message files. The strings are
 * `viewings.errors.*`.
 *
 * Times are Addis Ababa times (UTC+3, no daylight saving): the picker builds a slot from a date and a time in that zone, and every time shown
 * is read in it, whatever the visitor's device says.
 */

import { VIEWING_LIMITS, type ViewingSlot, type ViewingStatus } from '@Gezalink/core-sdk/viewings';

export function viewingErrorKey(error: { code?: string; message?: string } | null | undefined): string {
  const code = error?.code === 'UNAUTHENTICATED' ? 'unauthenticated' : (error?.message ?? '').trim();
  return `viewings.errors.${VIEWING_ERROR_CODES.includes(code) ? code : 'generic'}`;
}

/** Every code with its own line. Held to the contracts' error lists by `viewings.test.ts`. */
export const VIEWING_ERROR_CODES: readonly string[] = [
  'forbidden', 'account_suspended', 'viewing_not_found', 'viewing_not_open', 'viewing_not_your_turn', 'viewing_already_open',
  'viewing_slots_invalid', 'viewing_slot_too_soon', 'viewing_slot_too_far', 'viewing_slot_not_offered', 'viewing_slot_passed',
  'viewing_not_over', 'viewing_not_confirmed', 'invalid_viewing', 'listing_not_found', 'listing_unavailable', 'cannot_view_own_listing',
  'phone_not_verified', 'conversation_blocked', 'conversation_limit_reached', 'rate_limited', 'network_error', 'unauthenticated',
];

/** The contracts the copy above covers: every `engagement.*` endpoint about viewings. */
export const VIEWING_CONTRACT_NAME = /^engagement\.\w*Viewings?(Calendar|NoShow)?$/;

export type ViewingTone = 'info' | 'success' | 'neutral' | 'danger';

/** The colour family of a status chip. */
export const VIEWING_STATUS_TONE: Record<ViewingStatus, ViewingTone> = {
  requested: 'info',
  rescheduled: 'info',
  confirmed: 'success',
  declined: 'danger',
  cancelled: 'neutral',
  completed: 'success',
  no_show: 'danger',
  expired: 'neutral',
};

export const ADDIS_OFFSET = '+03:00';

/** The half-hours a viewing may start at, in Addis time: 07:00 to 20:30. */
export const TIME_OPTIONS: readonly string[] = Array.from({ length: 28 }, (_, i) => {
  const minutes = 7 * 60 + i * 30;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
});

const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` of a moment in Addis Ababa. */
export function addisDate(iso: string | Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Addis_Ababa', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

/** The earliest and latest day the picker offers: today (the notice time is the server's rule) to thirty days ahead. */
export function pickerDays(now: Date = new Date()): { min: string; max: string } {
  return { min: addisDate(now), max: addisDate(new Date(now.getTime() + VIEWING_LIMITS.maxAheadDays * DAY_MS)) };
}

export interface PickerRow {
  /** `YYYY-MM-DD`, an Addis day. */
  date: string;
  /** `HH:MM`, an Addis time. */
  time: string;
}

/** A slot from a picked day and time, `minutes` long. `null` for a row that is not filled in. */
export function slotFromRow(row: PickerRow, minutes: number = VIEWING_LIMITS.slotDefaultMinutes): ViewingSlot | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !/^\d{2}:\d{2}$/.test(row.time)) return null;
  const start = new Date(`${row.date}T${row.time}:00${ADDIS_OFFSET}`);
  if (Number.isNaN(start.getTime())) return null;
  return { starts_at: start.toISOString(), ends_at: new Date(start.getTime() + minutes * 60_000).toISOString() };
}

export function slotsFromRows(rows: readonly PickerRow[]): ViewingSlot[] {
  return rows.map((r) => slotFromRow(r)).filter((s): s is ViewingSlot => s !== null);
}

/** "Mon, 8 Dec" in the visitor's language, read in Addis. */
export function formatDay(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Africa/Addis_Ababa' }).format(new Date(iso));
}

/** "10:00" (24-hour), read in Addis. */
export function formatTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Africa/Addis_Ababa' }).format(new Date(iso));
}

/** "Mon, 8 Dec, 10:00 – 10:30". */
export function formatSlot(slot: ViewingSlot, locale: string): string {
  return `${formatDay(slot.starts_at, locale)}, ${formatTime(slot.starts_at, locale)} – ${formatTime(slot.ends_at, locale)}`;
}

/** Where to open an exact pin. */
export function mapsHref(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

/** The moment a list groups a viewing under: the confirmed time, else the first of the times on the table. */
export function groupKey(v: { confirmed_slot: ViewingSlot | null; slots: ViewingSlot[] }): string {
  const first = v.confirmed_slot ?? v.slots[0];
  return first ? addisDate(first.starts_at) : '';
}
