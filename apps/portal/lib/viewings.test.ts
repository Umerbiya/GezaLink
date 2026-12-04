import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTRACT_NAMES, contracts } from '@Gezalink/core-sdk/contracts';
import { describe, expect, it } from 'vitest';

import {
  addisDate,
  formatSlot,
  groupKey,
  mapsHref,
  pickerDays,
  slotFromRow,
  slotsFromRows,
  TIME_OPTIONS,
  VIEWING_CONTRACT_NAME,
  VIEWING_ERROR_CODES,
  viewingErrorKey,
} from './viewings';

const msgs = (l: string) => JSON.parse(readFileSync(join(__dirname, '..', 'messages', `${l}.json`), 'utf8'));
const VIEWINGS = CONTRACT_NAMES.filter((n) => VIEWING_CONTRACT_NAME.test(n));
const GENERIC = new Set(['invalid_input', 'internal_error']);

describe('viewingErrorKey', () => {
  it('maps a known code to its own copy and anything else to the generic line', () => {
    expect(viewingErrorKey({ code: 'CONFLICT', message: 'viewing_not_your_turn' })).toBe('viewings.errors.viewing_not_your_turn');
    expect(viewingErrorKey({ code: 'UNAUTHENTICATED', message: 'You are not signed in.' })).toBe('viewings.errors.unauthenticated');
    expect(viewingErrorKey({ code: 'INTERNAL', message: 'boom' })).toBe('viewings.errors.generic');
    expect(viewingErrorKey(null)).toBe('viewings.errors.generic');
  });

  it('covers the ten viewing contracts, and no other', () => {
    expect([...VIEWINGS].sort()).toEqual([
      'engagement.cancelViewing', 'engagement.completeViewing', 'engagement.confirmViewing', 'engagement.declineViewing', 'engagement.getViewing',
      'engagement.getViewingCalendar', 'engagement.listViewings', 'engagement.markViewingNoShow', 'engagement.requestViewing', 'engagement.rescheduleViewing',
    ]);
  });

  it('names every code a viewing contract can answer', () => {
    const codes = [...new Set(VIEWINGS.flatMap((n) => [...contracts[n as keyof typeof contracts].errors]))].filter((c) => !GENERIC.has(c));
    expect(codes.filter((c) => !VIEWING_ERROR_CODES.includes(c))).toEqual([]);
  });

  it.each(['en', 'am'])('has copy in %s for every code, and the copy guidelines hold (no exclamation mark, no emoji)', (l) => {
    const errors = msgs(l).viewings.errors as Record<string, string>;
    for (const c of [...VIEWING_ERROR_CODES, 'generic']) {
      expect(errors[c], c).toBeTruthy();
      expect(errors[c], c).not.toMatch(/!/);
      expect(errors[c], c).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });

  it('has the same keys in English and Amharic, and no exclamation mark or emoji in either', () => {
    const flat = (o: unknown, prefix = ''): string[] =>
      o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => flat(v, `${prefix}${k}.`)) : [prefix.slice(0, -1)];
    expect(flat(msgs('am').viewings).sort()).toEqual(flat(msgs('en').viewings).sort());
    for (const l of ['en', 'am']) {
      const text = JSON.stringify(msgs(l).viewings);
      expect(text).not.toMatch(/!/);
      expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });
});

describe('the picker', () => {
  it('reads the day in Addis Ababa (UTC+3), not in UTC', () => {
    expect(addisDate('2026-12-04T22:30:00Z')).toBe('2026-12-05');
    expect(addisDate('2026-12-04T20:59:00Z')).toBe('2026-12-04');
  });

  it('offers today to thirty days ahead', () => {
    expect(pickerDays(new Date('2026-12-04T09:00:00Z'))).toEqual({ min: '2026-12-04', max: '2027-01-03' });
  });

  it('offers half-hours from 07:00 to 20:30', () => {
    expect(TIME_OPTIONS[0]).toBe('07:00');
    expect(TIME_OPTIONS.at(-1)).toBe('20:30');
    expect(TIME_OPTIONS).toHaveLength(28);
  });

  it('a row in Addis time becomes a 30-minute UTC slot, and an unfilled row becomes nothing', () => {
    expect(slotFromRow({ date: '2026-12-08', time: '10:00' })).toEqual({ starts_at: '2026-12-08T07:00:00.000Z', ends_at: '2026-12-08T07:30:00.000Z' });
    expect(slotFromRow({ date: '', time: '10:00' })).toBeNull();
    expect(slotFromRow({ date: '2026-12-08', time: '' })).toBeNull();
    expect(slotsFromRows([{ date: '2026-12-08', time: '10:00' }, { date: '', time: '' }])).toHaveLength(1);
  });

  it('formats a slot in Addis time, 24-hour', () => {
    const s = formatSlot({ starts_at: '2026-12-08T07:00:00.000Z', ends_at: '2026-12-08T07:30:00.000Z' }, 'en');
    expect(s).toContain('10:00');
    expect(s).toContain('10:30');
  });

  it('groups a viewing under its confirmed day, else the first proposed day', () => {
    const slot = (iso: string) => ({ starts_at: iso, ends_at: iso });
    expect(groupKey({ confirmed_slot: slot('2026-12-08T07:00:00Z'), slots: [slot('2026-12-20T07:00:00Z')] })).toBe('2026-12-08');
    expect(groupKey({ confirmed_slot: null, slots: [slot('2026-12-20T22:00:00Z')] })).toBe('2026-12-21');
  });

  it('opens an exact pin in maps', () => {
    expect(mapsHref(9.0123456, 38.7654321)).toBe('https://www.google.com/maps/search/?api=1&query=9.012346,38.765432');
  });
});
