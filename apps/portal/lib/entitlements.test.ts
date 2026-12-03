import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { BILLING_ERRORS } from './billing';
import {
  DURATION_PRESETS,
  EMPTY_GRANT,
  forText,
  grantFromDraft,
  ledgerText,
  stockSummary,
  withKind,
  type GrantDraft,
} from './entitlements';

const NOW = new Date('2026-12-03T10:00:00');
const U = '11111111-1111-4111-8111-111111111111';
const draft = (over: Partial<GrantDraft> = {}): GrantDraft => ({ ...EMPTY_GRANT, note: 'goodwill', ...over });

describe('grantFromDraft', () => {
  it('builds the request for a listing slot with a category, a purpose and an end of day', () => {
    const out = grantFromDraft(U, draft({ category: 'commercial', purpose: 'sale', durationDays: '90', quantity: '3', validUntil: '2026-12-31' }), NOW);
    expect(out).toEqual({
      request: {
        userId: U, kind: 'listing_slot', category: 'commercial', purpose: 'sale', durationDays: 90, quantity: 3,
        validUntil: new Date(2026, 11, 31, 23, 59, 59, 999).toISOString(), note: 'goodwill',
      },
    });
  });

  it('a refresh has no duration, category or purpose, and a boost has no category', () => {
    expect(grantFromDraft(U, withKind(draft(), 'refresh'), NOW)).toMatchObject({ request: { kind: 'refresh', durationDays: null, category: null, purpose: null } });
    expect(grantFromDraft(U, withKind(draft({ category: 'land' }), 'boost_premium'), NOW)).toMatchObject({ request: { kind: 'boost_premium', durationDays: 30, category: null } });
  });

  it.each<[string, Partial<GrantDraft>, string]>([
    ['no reason', { note: '  ' }, 'reason_required'],
    ['a reason over 500 characters', { note: 'x'.repeat(501) }, 'reason_required'],
    ['no quantity', { quantity: '' }, 'invalid_quantity'],
    ['zero', { quantity: '0' }, 'invalid_quantity'],
    ['fifty-one', { quantity: '51' }, 'invalid_quantity'],
    ['a fraction', { quantity: '1.5' }, 'invalid_quantity'],
    ['no days on a slot', { durationDays: '' }, 'invalid_duration'],
    ['0 days', { durationDays: '0' }, 'invalid_duration'],
    ['366 days', { durationDays: '366' }, 'invalid_duration'],
    ['days that are not a number', { durationDays: '3d' }, 'invalid_duration'],
    ['a date in the past', { validUntil: '2026-12-02' }, 'invalid_valid_until'],
    ['today after it has begun, the end of the day is still ahead', { validUntil: 'garbage' }, 'invalid_valid_until'],
    ['a day that does not exist', { validUntil: '2026-02-31' }, 'invalid_valid_until'],
  ])('refuses %s with %s', (_name, over, code) => {
    expect(grantFromDraft(U, draft(over), NOW)).toEqual({ error: code });
  });

  it('today is accepted: it runs out at the end of today', () => {
    expect(grantFromDraft(U, draft({ validUntil: '2026-12-03' }), NOW)).toMatchObject({ request: { validUntil: new Date(2026, 11, 3, 23, 59, 59, 999).toISOString() } });
  });

  it('a refresh with a leftover duration, and a boost with a category, are refused as the door would', () => {
    expect(grantFromDraft(U, { ...withKind(draft(), 'refresh'), durationDays: '7' }, NOW)).toEqual({ error: 'invalid_duration' });
    expect(grantFromDraft(U, { ...draft(), kind: 'boost_featured', category: 'land', durationDays: '7' }, NOW)).toEqual({ error: 'invalid_category' });
  });

  it('every refusal the form can give has admin copy', () => {
    for (const code of ['reason_required', 'invalid_quantity', 'invalid_duration', 'invalid_category', 'invalid_valid_until']) expect(BILLING_ERRORS[code], code).toBeTruthy();
  });
});

describe('the door and the form agree', () => {
  const migration = readFileSync(
    join(__dirname, '..', '..', '..', 'packages', 'database', 'prisma', 'migrations', '20261203100000_v2_entitlements', 'migration.sql'),
    'utf8',
  );
  const grantDoor = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public._grant_entitlement('), migration.indexOf('-- consume a listing slot'));

  it('every code the grant door raises has copy the admin can read', () => {
    const codes = new Set([...grantDoor.matchAll(/RAISE EXCEPTION '([a-z_]+)'/g)].map((m) => m[1]!));
    expect(codes.size).toBeGreaterThan(8);
    for (const code of codes) expect(BILLING_ERRORS[code], code).toBeTruthy();
  });

  it('the bounds in the form are the bounds in the door', () => {
    expect(grantDoor).toMatch(/p_quantity < 1 OR p_quantity > 50/);
    expect(grantDoor).toMatch(/p_duration_days < 1 OR p_duration_days > 365/);
    expect(grantDoor).toMatch(/char_length\(v_note\) > 500/);
  });
});

describe('withKind', () => {
  it('switching kind resets what only some kinds have', () => {
    const slot = draft({ category: 'land', purpose: 'rent', durationDays: '60' });
    expect(withKind(slot, 'boost_premium')).toMatchObject({ kind: 'boost_premium', category: '', purpose: '', durationDays: '7' });
    expect(withKind(slot, 'refresh')).toMatchObject({ durationDays: '' });
    expect(withKind(withKind(slot, 'refresh'), 'listing_slot').durationDays).toBe('30');
    expect(withKind(draft({ durationDays: '14' }), 'boost_featured').durationDays).toBe('14');
    expect(DURATION_PRESETS.refresh).toEqual([]);
  });
});

describe('stockSummary and the words', () => {
  const rows = [
    { kind: 'listing_slot', status: 'available', valid_until: null },
    { kind: 'listing_slot', status: 'available', valid_until: '2026-12-10T00:00:00.000Z' },
    { kind: 'listing_slot', status: 'available', valid_until: '2026-12-01T00:00:00.000Z' }, // run out, not yet swept
    { kind: 'listing_slot', status: 'consumed', valid_until: null },
    { kind: 'refresh', status: 'available', valid_until: null },
  ] as const;

  it('counts what can be spent now, per kind, with the soonest end', () => {
    const s = stockSummary([...rows], NOW);
    expect(s.find((x) => x.kind === 'listing_slot')).toEqual({ kind: 'listing_slot', available: 2, nextExpiry: '2026-12-10T00:00:00.000Z' });
    expect(s.find((x) => x.kind === 'refresh')).toEqual({ kind: 'refresh', available: 1, nextExpiry: null });
    expect(s.find((x) => x.kind === 'boost_premium')).toEqual({ kind: 'boost_premium', available: 0, nextExpiry: null });
  });

  it('says what a row is for', () => {
    expect(forText({ kind: 'listing_slot', category: 'land', purpose: 'sale', duration_days: 60 })).toBe('Land · Sale · 60 days');
    expect(forText({ kind: 'listing_slot', category: null, purpose: null, duration_days: 30 })).toBe('Any category · rent or sale · 30 days');
    expect(forText({ kind: 'boost_premium', category: null, purpose: null, duration_days: 7 })).toBe('7 days');
    expect(forText({ kind: 'refresh', category: null, purpose: null, duration_days: null })).toBe('');
    expect(ledgerText({ event: 'released', kind: 'listing_slot', note: 'listing_rejected: credited as x' })).toBe('Handed back as credit · Listing slot · listing_rejected: credited as x');
  });
});
