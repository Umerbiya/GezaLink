import { describe, expect, it } from '@jest/globals';

import { addisDate, firstSlot, formatDay, formatSlot, formatTime, groupByDay, mapsUrl, slotFromPick, TIME_OPTIONS, validateViewingSlots } from '@/lib/viewings';
import type { ViewingView } from '@/services/api/viewings-repo';

const slot = (starts: string, mins = 30) => ({ starts_at: starts, ends_at: new Date(Date.parse(starts) + mins * 60_000).toISOString() });
const view = (over: Partial<ViewingView>) => ({ confirmed_slot: null, slots: [], ...over }) as unknown as ViewingView;

describe('Addis time', () => {
  it('reads the day and the hour in UTC+3, whatever the device clock says', () => {
    expect(addisDate('2026-12-04T22:30:00Z')).toBe('2026-12-05');
    expect(addisDate('2026-12-04T20:59:00Z')).toBe('2026-12-04');
    expect(formatTime('2026-12-08T07:00:00Z')).toBe('10:00');
    expect(formatTime('2026-12-08T21:30:00Z')).toBe('00:30');
  });
  it('formats a day and a slot in English and Amharic', () => {
    expect(formatDay('2026-12-08T07:00:00Z', 'en')).toBe('Tue 8 Dec');
    expect(formatDay('2026-12-08T07:00:00Z', 'am')).toBe('ማክሰኞ 8 ዲሴምበር');
    expect(formatSlot(slot('2026-12-08T07:00:00Z'), 'en')).toBe('Tue 8 Dec, 10:00 – 10:30');
  });
  it('offers half-hours from 07:00 to 20:30', () => {
    expect(TIME_OPTIONS[0]).toBe('07:00');
    expect(TIME_OPTIONS.at(-1)).toBe('20:30');
  });
});

describe('slotFromPick', () => {
  it('builds a 30-minute UTC slot from a calendar day and an Addis time', () => {
    expect(slotFromPick(new Date(2026, 11, 8), '10:00')).toEqual({ starts_at: '2026-12-08T07:00:00.000Z', ends_at: '2026-12-08T07:30:00.000Z' });
  });
  it('is null until both are picked', () => {
    expect(slotFromPick(null, '10:00')).toBeNull();
    expect(slotFromPick(new Date(2026, 11, 8), null)).toBeNull();
  });
});

describe('the shared slot rule', () => {
  it('is the server rule: two hours of notice, thirty days of horizon', () => {
    const now = new Date('2026-12-04T09:00:00Z');
    expect(validateViewingSlots([slot('2026-12-04T10:59:59Z')], now)).toBe('viewing_slot_too_soon');
    expect(validateViewingSlots([slot('2026-12-04T11:00:00Z')], now)).toBeNull();
    expect(validateViewingSlots([slot('2027-01-03T09:00:01Z')], now)).toBe('viewing_slot_too_far');
    expect(validateViewingSlots([], now)).toBe('viewing_slots_invalid');
  });
});

describe('grouping and the pin', () => {
  it('groups the open list by the Addis day of its next time, keeping the server order', () => {
    const a = view({ id: 'a', confirmed_slot: slot('2026-12-08T07:00:00Z') } as Partial<ViewingView>);
    const b = view({ id: 'b', slots: [slot('2026-12-08T10:00:00Z')] } as Partial<ViewingView>);
    const c = view({ id: 'c', slots: [slot('2026-12-09T22:00:00Z')] } as Partial<ViewingView>);
    const groups = groupByDay([a, b, c]);
    expect(groups.map((g) => [g.day, g.viewings.map((v) => (v as unknown as { id: string }).id)])).toEqual([
      ['2026-12-08', ['a', 'b']],
      ['2026-12-10', ['c']],
    ]);
    expect(firstSlot(a)?.starts_at).toBe('2026-12-08T07:00:00Z');
  });
  it('opens an exact pin in maps', () => {
    expect(mapsUrl(9.0123456, 38.7654321)).toBe('https://www.google.com/maps/search/?api=1&query=9.012346,38.765432');
  });
});
