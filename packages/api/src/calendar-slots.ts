/**
 * Availability-calendar grid (pr.md Stage 6) — the single source of truth for the
 * fixed daily slots shared by the Call Center scheduler and the SubCity/City field
 * flow. The partner-app mirrors this same grid (appConfig.daySlots + DB _slot_bounds).
 *
 * Availability is IMPLICIT: a slot with no `calendar_slots` row is 🟢 available.
 * Only blocks (personal_time/company_activity) and booked showings (showing_scheduled)
 * ever materialize a row. Nothing creates 🟢 rows — the scheduler synthesizes them.
 *
 * Plain server-side module (no 'use server') so it can export pure sync helpers.
 */

export const DAY_SLOTS = [
  { index: 1, start: '06:00', end: '09:00' },
  { index: 2, start: '09:00', end: '12:00' },
  { index: 3, start: '14:00', end: '17:00' },
  { index: 4, start: '17:00', end: '20:00' },
] as const;

export type SlotIndex = 1 | 2 | 3 | 4;

export const SLOT_INDEXES: readonly SlotIndex[] = [1, 2, 3, 4];

/** UTC-anchored bounds for a given calendar date (YYYY-MM-DD) + fixed slot index. */
export function slotBounds(date: string, index: SlotIndex): { start: Date; end: Date } {
  const s = DAY_SLOTS.find((x) => x.index === index);
  if (!s) throw new Error('INVALID_SLOT');
  return { start: new Date(`${date}T${s.start}:00Z`), end: new Date(`${date}T${s.end}:00Z`) };
}

/**
 * Which fixed slot contains a timestamp (range-based, so a scheduled_at that isn't
 * perfectly slot-aligned still maps to its containing slot). 0 = outside the grid.
 */
export function slotIndexOf(d: Date): SlotIndex | 0 {
  const h = d.getUTCHours();
  if (h >= 6 && h < 9) return 1;
  if (h >= 9 && h < 12) return 2;
  if (h >= 14 && h < 17) return 3;
  if (h >= 17 && h < 20) return 4;
  return 0;
}

/** Stable identity for a synthesized available slot: "YYYY-MM-DD#index". */
export function encodeSlotKey(date: string, index: SlotIndex): string {
  return `${date}#${index}`;
}

/** Parse a slot key back into its date + index, or null if malformed. */
export function decodeSlotKey(key: string): { date: string; index: SlotIndex } | null {
  const m = /^(\d{4}-\d{2}-\d{2})#([1-4])$/.exec(key ?? '');
  if (!m) return null;
  return { date: m[1], index: Number(m[2]) as SlotIndex };
}
