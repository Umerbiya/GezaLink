/**
 * Viewing rules shared by the server, the portal's slot picker and (copied, held equal by a fixture) the Expo app (spec `engagement.md` §3).
 *
 * Pure and dependency free. `packages/api-client/src/shared/viewings.ts` carries the same functions for React Native, and
 * `__fixtures__/viewings.json` holds both suites to the same answers. The SQL doors (`_request_viewing`, `_reschedule_viewing`) are the
 * authority (`_viewing_build_slots` raises the same three codes); this is what lets a picker say "pick a later time" before the round trip.
 *
 * The calendar file (`buildViewingIcs`) lives here too: the portal's download route and the app's "Add to calendar" share one writer.
 */

export const VIEWING_LIMITS = {
  /** A request or a reschedule proposes one to three times. */
  maxSlots: 3,
  slotMinMinutes: 15,
  slotMaxMinutes: 180,
  /** What the picker proposes when the person picks only a start. */
  slotDefaultMinutes: 30,
  /** A slot starts at least this long from now ... */
  minLeadMinutes: 120,
  /** ... and at most this many days ahead. */
  maxAheadDays: 30,
  noteMax: 500,
  meetingNoteMax: 300,
  reasonMax: 300,
  /** The system closes a confirmed viewing with no recorded outcome this many days after its slot ended. */
  outcomeGraceDays: 7,
} as const;

export type ViewingStatus = 'requested' | 'rescheduled' | 'confirmed' | 'declined' | 'cancelled' | 'completed' | 'no_show' | 'expired';
export type ViewingEventKind = ViewingStatus;

export const VIEWING_OPEN_STATUSES = ['requested', 'rescheduled', 'confirmed'] as const satisfies readonly ViewingStatus[];
export const VIEWING_TERMINAL_STATUSES = ['declined', 'cancelled', 'completed', 'no_show', 'expired'] as const satisfies readonly ViewingStatus[];

export const isViewingOpen = (status: ViewingStatus): boolean => status === 'requested' || status === 'rescheduled' || status === 'confirmed';

/** The exact pin and the lister's meeting note are shown only in these statuses (spec §3: "after confirmation"). */
export const isLocationRevealed = (status: ViewingStatus): boolean => status === 'confirmed' || status === 'completed';

export interface ViewingSlot {
  /** ISO 8601 with an offset. */
  starts_at: string;
  ends_at: string;
}

export type ViewingSlotError = 'viewing_slots_invalid' | 'viewing_slot_too_soon' | 'viewing_slot_too_far';

const MINUTE = 60_000;
const DAY = 86_400_000;

/**
 * The first thing wrong with a set of slots, as the error code the door would raise, or `null`. `now` is passed in so the rule stays pure.
 * The order is the SQL's: the shape first (count, valid dates, 15 minutes to 3 hours, no overlap), then the notice time, then the horizon.
 */
export function validateViewingSlots(slots: readonly ViewingSlot[], now: Date): ViewingSlotError | null {
  if (!Array.isArray(slots) || slots.length < 1 || slots.length > VIEWING_LIMITS.maxSlots) return 'viewing_slots_invalid';
  const spans: Array<[number, number]> = [];
  for (const s of slots) {
    const a = Date.parse(s?.starts_at);
    const b = Date.parse(s?.ends_at);
    if (Number.isNaN(a) || Number.isNaN(b)) return 'viewing_slots_invalid';
    const minutes = (b - a) / MINUTE;
    if (minutes < VIEWING_LIMITS.slotMinMinutes || minutes > VIEWING_LIMITS.slotMaxMinutes) return 'viewing_slots_invalid';
    spans.push([a, b]);
  }
  for (let i = 0; i < spans.length; i++) {
    for (let j = i + 1; j < spans.length; j++) {
      // half-open ranges: one that starts the moment another ends does not overlap it
      if (spans[i]![0] < spans[j]![1] && spans[j]![0] < spans[i]![1]) return 'viewing_slots_invalid';
    }
  }
  const t = now.getTime();
  if (spans.some(([a]) => a < t + VIEWING_LIMITS.minLeadMinutes * MINUTE)) return 'viewing_slot_too_soon';
  if (spans.some(([a]) => a > t + VIEWING_LIMITS.maxAheadDays * DAY)) return 'viewing_slot_too_far';
  return null;
}

/** The slot a picker builds from a start alone. */
export function slotFromStart(startsAt: Date, minutes: number = VIEWING_LIMITS.slotDefaultMinutes): ViewingSlot {
  return { starts_at: startsAt.toISOString(), ends_at: new Date(startsAt.getTime() + minutes * MINUTE).toISOString() };
}

/** Sorted by start, the order the server stores them in. */
export const sortSlots = <T extends ViewingSlot>(slots: readonly T[]): T[] => [...slots].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));

// ---------------------------------------------------------------------------------------------
// Calendar file (RFC 5545)
// ---------------------------------------------------------------------------------------------

export interface ViewingIcsInput {
  /** The viewing's id; the file's UID, so a second download updates the same calendar entry. */
  uid: string;
  title: string;
  startsAt: string | Date;
  endsAt: string | Date;
  /** The area ("Bole, Addis Ababa"). */
  area?: string | null;
  /** The exact pin, for a confirmed viewing. */
  geo?: { lat: number; lng: number } | null;
  /** The lister's meeting note. */
  meetingNote?: string | null;
  /** The listing's public address on the web. */
  url?: string | null;
  /** When the file was made, so a test can pin it. */
  now?: Date;
}

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

/** `20261208T093000Z` */
function icsDate(d: Date): string {
  return `${pad(d.getUTCFullYear(), 4)}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

/** RFC 5545 §3.3.11: backslash, semicolon, comma and newlines. */
function icsText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, String.raw`\;`).replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
}

/** UTF-8 octets of one code point (no `TextEncoder`: Hermes and the React Native type libraries do not all have it). */
const utf8Length = (cp: number): number => (cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4);

/** RFC 5545 §3.1: lines are at most 75 octets, continued on the next line after CRLF and a space. Folds on code points, never inside one. */
function foldLine(line: string): string {
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const n = utf8Length(ch.codePointAt(0) as number);
    if (bytes + n > limit) {
      out.push(cur);
      cur = ' ';
      bytes = 1;
      limit = 75;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join('\r\n');
}

/** An `.ics` file with one `VEVENT`: the viewing's slot, its place and a reminder an hour before. CRLF line ends, as the RFC requires. */
export function buildViewingIcs(input: ViewingIcsInput): string {
  const starts = new Date(input.startsAt);
  const ends = new Date(input.endsAt);
  const stamp = input.now ?? new Date();
  const description: string[] = [];
  if (input.meetingNote?.trim()) description.push(input.meetingNote.trim());
  if (input.url) description.push(input.url);
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Gezalink//Viewings//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${input.uid}@gezalink.com`,
    `DTSTAMP:${icsDate(stamp)}`,
    `DTSTART:${icsDate(starts)}`,
    `DTEND:${icsDate(ends)}`,
    `SUMMARY:${icsText(`Viewing: ${input.title}`)}`,
  ];
  if (input.area) lines.push(`LOCATION:${icsText(input.area)}`);
  if (input.geo && Number.isFinite(input.geo.lat) && Number.isFinite(input.geo.lng)) lines.push(`GEO:${input.geo.lat.toFixed(6)};${input.geo.lng.toFixed(6)}`);
  if (description.length) lines.push(`DESCRIPTION:${icsText(description.join('\n'))}`);
  if (input.url) lines.push(`URL:${input.url}`);
  lines.push(
    'STATUS:CONFIRMED',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsText(`Viewing: ${input.title}`)}`,
    'TRIGGER:-PT1H',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  );
  return lines.map(foldLine).join('\r\n') + '\r\n';
}
