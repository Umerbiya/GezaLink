import { describe, expect, it } from 'vitest';

import am from '../messages/am.json';
import en from '../messages/en.json';
import {
  birr, BOOST_BLOCKER_CODES, BOOST_ERROR_CODES, BOOST_KINDS, blockerCopyKey, blockerOf, errorCopyKey, optionsOf, stockOf,
  type BlockerLine, type OptionLine, type StockLine,
} from './boost';

const MESSAGES = { en, am } as const;
const at = (obj: unknown, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj);
const placeholders = (s: unknown) => (typeof s === 'string' ? [...s.matchAll(/\{(\w+)(?=[,}])/g)].map((m) => m[1]).sort() : []);

describe('stock, options and blockers', () => {
  const stock: StockLine[] = [
    { kind: 'premium', duration_days: 30, count: 1 },
    { kind: 'premium', duration_days: 7, count: 2 },
    { kind: 'refresh', duration_days: null, count: 0 },
    { kind: 'refresh', duration_days: null, count: 3 },
  ];
  it('lists the stock of a kind with something in it, shortest duration first', () => {
    expect(stockOf(stock, 'premium').map((s) => s.duration_days)).toEqual([7, 30]);
    expect(stockOf(stock, 'refresh')).toEqual([{ kind: 'refresh', duration_days: null, count: 3 }]);
    expect(stockOf(stock, 'featured')).toEqual([]);
  });
  it('lists the products of a kind, shortest first (a pack by its size)', () => {
    const options = [
      { product_id: 'a', kind: 'refresh', duration_days: null, pack_size: 10 },
      { product_id: 'b', kind: 'refresh', duration_days: null, pack_size: 1 },
      { product_id: 'c', kind: 'premium', duration_days: 30, pack_size: null },
      { product_id: 'd', kind: 'premium', duration_days: 7, pack_size: null },
    ] as OptionLine[];
    expect(optionsOf(options, 'refresh').map((o) => o.product_id)).toEqual(['b', 'a']);
    expect(optionsOf(options, 'premium').map((o) => o.product_id)).toEqual(['d', 'c']);
  });
  it('a blocker is the one with a reason; a kind that can be applied has none', () => {
    const blockers: BlockerLine[] = [
      { kind: 'premium', blocker: null, next_at: null },
      { kind: 'refresh', blocker: 'refresh_too_soon', next_at: '2026-12-05T10:00:00Z' },
    ];
    expect(blockerOf(blockers, 'premium')).toBeNull();
    expect(blockerOf(blockers, 'refresh')?.blocker).toBe('refresh_too_soon');
    expect(blockerOf(blockers, 'featured')).toBeNull();
  });
});

describe('copy', () => {
  it('explains each product in both languages: a name, what it does and where it shows', () => {
    for (const lang of ['en', 'am'] as const) {
      for (const kind of BOOST_KINDS) {
        for (const part of ['name', 'what', 'example']) expect(typeof at(MESSAGES[lang].boost, `${kind}.${part}`), `${lang} boost.${kind}.${part}`).toBe('string');
      }
    }
  });

  it('has a line for every blocker and every error code, in both languages with the same placeholders', () => {
    for (const lang of ['en', 'am'] as const) {
      for (const code of BOOST_BLOCKER_CODES) {
        expect(typeof at(MESSAGES[lang].boost, `blocked.${code}`)).toBe('string');
        expect(placeholders(at(MESSAGES[lang].boost, `blocked.${code}`)), `blocked.${code}`).toEqual(placeholders(at(MESSAGES.en.boost, `blocked.${code}`)));
      }
      for (const code of [...BOOST_ERROR_CODES, 'generic', 'UNAUTHENTICATED']) {
        expect(typeof at(MESSAGES[lang].boost, `errors.${code}`), `${lang} boost.errors.${code}`).toBe('string');
      }
    }
  });

  it('every boost string exists in both languages with the same placeholders', () => {
    const flat = (o: unknown, prefix = ''): string[] =>
      o && typeof o === 'object' ? Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => flat(v, `${prefix}${k}.`)) : [prefix.slice(0, -1)];
    const keys = flat(en.boost);
    expect(flat(am.boost).sort()).toEqual(keys.sort());
    for (const k of keys) expect(placeholders(at(am.boost, k)), k).toEqual(placeholders(at(en.boost, k)));
  });

  it('the badges and the strip say nothing of verification (D17)', () => {
    for (const lang of ['en', 'am'] as const) {
      for (const text of [at(MESSAGES[lang].card, 'premium'), at(MESSAGES[lang].card, 'featured'), at(MESSAGES[lang].listings, 'premiumStripTitle')] as string[]) {
        expect(text).not.toMatch(/verif|የተረጋገጠ/iu);
      }
    }
  });

  it('falls back to the generic line for a code with no copy of its own', () => {
    expect(errorCopyKey({ code: 'CONFLICT', message: 'refresh_too_soon' })).toBe('errors.refresh_too_soon');
    expect(errorCopyKey({ code: 'CONFLICT', message: 'something_new' })).toBe('errors.generic');
    expect(errorCopyKey({ code: 'UNAUTHENTICATED' })).toBe('errors.UNAUTHENTICATED');
    expect(errorCopyKey(null)).toBe('errors.generic');
    expect(blockerCopyKey('refresh_too_soon')).toBe('blocked.refresh_too_soon');
    expect(blockerCopyKey('something_new')).toBe('blocked.listing_not_boostable');
  });

  it.each([['300.00', '300'], ['1150.50', '1,150.50'], ['99999.00', '99,999']])('prices read plainly: %s -> %s', (a, b) => {
    expect(birr(a)).toBe(b);
  });
});
