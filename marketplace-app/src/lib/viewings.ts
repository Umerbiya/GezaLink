import { viewings as rules } from '@Gezalink/api-client';

import { toISODate } from '@/lib/date';
import type { ViewingSlot, ViewingView } from '@/services/api/viewings-repo';

/**
 * The pure side of the viewing screens (S5.3). The slot rules are the ones the server and the web picker apply
 * (`packages/api-client/src/shared/viewings.ts`, a copy of `@Gezalink/core-sdk/viewings` held equal by a fixture); the buttons a card shows
 * are the server's own answer (`viewing.can`), never worked out here.
 *
 * Every time on screen is an Addis Ababa time (UTC+3, no daylight saving), whatever the device clock says: the lister and the seeker agree on
 * a time in the city of the property. The offset is arithmetic rather than `Intl` because Hermes does not reliably support `timeZone`.
 */

export const { validateViewingSlots, VIEWING_LIMITS, isLocationRevealed } = rules;
export type ViewingStatus = ViewingView['status'];

export const OPEN_STATUSES: readonly ViewingStatus[] = ['requested', 'rescheduled', 'confirmed'];
export const isOpen = (status: ViewingStatus): boolean => OPEN_STATUSES.includes(status);

export type ViewingTone = 'info' | 'success' | 'neutral' | 'danger';

export const STATUS_TONE: Record<ViewingStatus, ViewingTone> = {
  requested: 'info',
  rescheduled: 'info',
  confirmed: 'success',
  declined: 'danger',
  cancelled: 'neutral',
  completed: 'success',
  no_show: 'danger',
  expired: 'neutral',
};

/** The Tailwind classes of a status chip: background and text. */
export const TONE_CLASSES: Record<ViewingTone, { bg: string; text: string }> = {
  info: { bg: 'bg-gold-bg', text: 'text-gold-text' },
  success: { bg: 'bg-brand-tint', text: 'text-brand-dark' },
  neutral: { bg: 'bg-card-border', text: 'text-ink-secondary' },
  danger: { bg: 'bg-danger-bg', text: 'text-danger' },
};

/** The half-hours a viewing may start at, in Addis time: 07:00 to 20:30. */
export const TIME_OPTIONS: readonly string[] = Array.from({ length: 28 }, (_, i) => {
  const minutes = 7 * 60 + i * 30;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
});

const ADDIS_MS = 3 * 3_600_000;

const DAYS = {
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  am: ['እሑድ', 'ሰኞ', 'ማክሰኞ', 'ረቡዕ', 'ሐሙስ', 'አርብ', 'ቅዳሜ'],
} as const;
const MONTHS = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  am: ['ጃንዋሪ', 'ፌብሩዋሪ', 'ማርች', 'ኤፕሪል', 'ሜይ', 'ጁን', 'ጁላይ', 'ኦገስት', 'ሴፕቴምበር', 'ኦክቶበር', 'ኖቬምበር', 'ዲሴምበር'],
} as const;

type Locale = 'en' | 'am';

const addis = (iso: string | number | Date): Date => new Date(new Date(iso).getTime() + ADDIS_MS);

/** `YYYY-MM-DD` of a moment in Addis Ababa. */
export const addisDate = (iso: string | number | Date): string => addis(iso).toISOString().slice(0, 10);

/** "10:00" (24-hour). */
export function formatTime(iso: string, _locale?: Locale): string {
  const d = addis(iso);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

/** "Mon 8 Dec". */
export function formatDay(iso: string, locale: Locale = 'en'): string {
  const d = addis(iso);
  return `${DAYS[locale][d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[locale][d.getUTCMonth()]}`;
}

/** "Mon 8 Dec, 10:00 – 10:30". */
export function formatSlot(slot: ViewingSlot, locale: Locale = 'en'): string {
  return `${formatDay(slot.starts_at, locale)}, ${formatTime(slot.starts_at)} – ${formatTime(slot.ends_at)}`;
}

/** A slot from a day picked on the calendar (a local `Date`) and an Addis start time, 30 minutes long. */
export function slotFromPick(day: Date | null, time: string | null, minutes: number = VIEWING_LIMITS.slotDefaultMinutes): ViewingSlot | null {
  if (!day || !time || !/^\d{2}:\d{2}$/.test(time)) return null;
  const start = new Date(`${toISODate(day)}T${time}:00+03:00`);
  if (Number.isNaN(start.getTime())) return null;
  return { starts_at: start.toISOString(), ends_at: new Date(start.getTime() + minutes * 60_000).toISOString() };
}

/** The moment a list groups a viewing under: the confirmed time, else the first of the times on the table. */
export const firstSlot = (v: Pick<ViewingView, 'confirmed_slot' | 'slots'>): ViewingSlot | undefined => v.confirmed_slot ?? v.slots[0];

/** Groups the open viewings by the Addis day of their (next) time, in the order the server sent them (soonest first). */
export function groupByDay(items: ViewingView[]): { day: string; iso: string; viewings: ViewingView[] }[] {
  const map = new Map<string, { day: string; iso: string; viewings: ViewingView[] }>();
  for (const v of items) {
    const first = firstSlot(v);
    if (!first) continue;
    const day = addisDate(first.starts_at);
    const g = map.get(day) ?? { day, iso: first.starts_at, viewings: [] };
    g.viewings.push(v);
    map.set(day, g);
  }
  return [...map.values()];
}

/** Where to open an exact pin. */
export const mapsUrl = (lat: number, lng: number): string => `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;
