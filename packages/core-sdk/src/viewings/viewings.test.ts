import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  buildViewingIcs,
  isLocationRevealed,
  isViewingOpen,
  slotFromStart,
  sortSlots,
  validateViewingSlots,
  VIEWING_LIMITS,
  type ViewingSlot,
  type ViewingSlotError,
  type ViewingStatus,
} from './index';

const fixture = JSON.parse(readFileSync(join(__dirname, '../__fixtures__/viewings.json'), 'utf8')) as {
  now: string;
  slots: Array<{ name: string; slots: ViewingSlot[]; error: ViewingSlotError | null }>;
  ics: { input: Record<string, unknown> & { now: string }; expected: string };
};

describe('viewing slot validation (spec engagement §3)', () => {
  it.each(fixture.slots.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(validateViewingSlots(c.slots, new Date(fixture.now))).toBe(c.error);
  });
});

describe('viewing helpers', () => {
  it('a slot from a start is 30 minutes long by default', () => {
    expect(slotFromStart(new Date('2026-12-06T08:00:00Z'))).toEqual({ starts_at: '2026-12-06T08:00:00.000Z', ends_at: '2026-12-06T08:30:00.000Z' });
    expect(VIEWING_LIMITS.slotDefaultMinutes).toBe(30);
  });
  it('sorts by start', () => {
    const a = { starts_at: '2026-12-07T08:00:00Z', ends_at: '2026-12-07T08:30:00Z' };
    const b = { starts_at: '2026-12-06T08:00:00Z', ends_at: '2026-12-06T08:30:00Z' };
    expect(sortSlots([a, b])).toEqual([b, a]);
  });
  it('open and revealed statuses', () => {
    const all: ViewingStatus[] = ['requested', 'rescheduled', 'confirmed', 'declined', 'cancelled', 'completed', 'no_show', 'expired'];
    expect(all.filter(isViewingOpen)).toEqual(['requested', 'rescheduled', 'confirmed']);
    expect(all.filter(isLocationRevealed)).toEqual(['confirmed', 'completed']);
  });
});

describe('calendar file', () => {
  const input = fixture.ics.input as unknown as Parameters<typeof buildViewingIcs>[0] & { now: string };
  it('matches the fixture byte for byte (the Expo copy is held to the same string)', () => {
    expect(buildViewingIcs({ ...input, now: new Date(input.now) })).toBe(fixture.ics.expected);
  });
  it('uses CRLF and never lets a line pass 75 octets', () => {
    const out = buildViewingIcs({ ...input, now: new Date(input.now), title: 'ባለ ሁለት መኝታ ቤት በቦሌ '.repeat(8) });
    expect(out.endsWith('\r\n')).toBe(true);
    for (const line of out.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });
  it('escapes a title that tries to inject a property', () => {
    const out = buildViewingIcs({ ...input, now: new Date(input.now), title: 'x\r\nATTENDEE:mailto:a@b.c' });
    expect(out).not.toMatch(/^ATTENDEE:/m);
    expect(out).toContain('Viewing: x\\nATTENDEE:mailto:a@b.c');
  });
  it('leaves out the place it was not given', () => {
    const out = buildViewingIcs({ uid: 'u', title: 't', startsAt: '2026-12-08T07:00:00Z', endsAt: '2026-12-08T07:30:00Z', now: new Date(input.now) });
    expect(out).not.toContain('LOCATION');
    expect(out).not.toContain('GEO');
    expect(out).not.toContain('URL');
  });
});
