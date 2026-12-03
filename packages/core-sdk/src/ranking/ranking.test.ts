import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { fnv1a32, hourBucket, mix32, rotate, rotationPeriodHours, searchKey, splitPremiumStrip } from './index';

const fixture = JSON.parse(
  readFileSync(fileURLToPath(new URL('../__fixtures__/premium-strip.json', import.meta.url)), 'utf8'),
) as {
  fnv: { input: string; hash: number }[];
  mix: { input: number; mixed: number }[];
  keys: { filters: Record<string, unknown>; same_as: Record<string, unknown> }[];
  rotations: { name: string; key: string; slots: number; candidates: string[]; hours: number[]; expected: string[][] }[];
};

const items = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `id-${String(i).padStart(3, '0')}` }));

describe('fnv1a32', () => {
  it('matches the published vectors and the fixture both apps assert', () => {
    expect(fnv1a32('')).toBe(0x811c9dc5);
    expect(fnv1a32('a')).toBe(0xe40c292c);
    expect(fnv1a32('foobar')).toBe(0xbf9cf968);
    for (const f of fixture.fnv) expect(fnv1a32(f.input), f.input).toBe(f.hash);
  });
});

describe('mix32', () => {
  it('matches the fixture both apps assert, and spreads nearby inputs', () => {
    for (const m of fixture.mix) expect(mix32(m.input), String(m.input)).toBe(m.mixed);
    // nearby hashes land far apart: neighbours differ in about half their bits
    const bits = (n: number) => n.toString(2).split('1').length - 1;
    const diffs = Array.from({ length: 64 }, (_, i) => bits((mix32(i) ^ mix32(i + 1)) >>> 0));
    expect(diffs.reduce((a, b) => a + b, 0) / diffs.length).toBeGreaterThan(12);
  });
});

describe('searchKey', () => {
  it('ignores sort and paging, order, case and unset values', () => {
    for (const k of fixture.keys) expect(searchKey(k.filters)).toBe(searchKey(k.same_as));
  });
  it('changes with any filter that narrows the search', () => {
    expect(searchKey({ purpose: 'rent' })).not.toBe(searchKey({ purpose: 'sale' }));
    expect(searchKey({ purpose: 'rent' })).not.toBe(searchKey({ purpose: 'rent', bedrooms: 2 }));
  });
});

describe('hourBucket', () => {
  it('is whole UTC hours since the epoch', () => {
    expect(hourBucket(0)).toBe(0);
    expect(hourBucket(3_599_999)).toBe(0);
    expect(hourBucket(3_600_000)).toBe(1);
    expect(hourBucket(new Date('2026-12-04T10:59:59Z'))).toBe(hourBucket(new Date('2026-12-04T10:00:00Z')));
  });
});

describe('rotate', () => {
  it('reproduces the fixture', () => {
    for (const r of fixture.rotations) {
      const cands = r.candidates.map((id) => ({ id }));
      const got = r.hours.map((h) => rotate(cands, { key: r.key, hour: h, slots: r.slots }).map((c) => c.id));
      expect(got, r.name).toEqual(r.expected);
    }
  });

  it('fairness: every candidate is on show within ceil(m / slots) consecutive hours, from any starting hour', () => {
    for (const [m, slots] of [[10, 3], [7, 4], [3, 3], [12, 5], [1, 3], [20, 1]] as const) {
      const cands = items(m);
      const window = rotationPeriodHours(m, slots);
      for (const from of [0, 1, 17, 491_040]) {
        const seen = new Set<string>();
        for (let h = from; h < from + window; h += 1) for (const c of rotate(cands, { key: 'k', hour: h, slots })) seen.add(c.id);
        expect(seen.size, `m=${m} slots=${slots} from=${from}`).toBe(m);
      }
    }
  });

  it('a strip never holds the same listing twice and never more than the slots', () => {
    const cands = items(9);
    for (let h = 0; h < 50; h += 1) {
      const strip = rotate(cands, { key: 'k', hour: h, slots: 4 });
      expect(strip).toHaveLength(4);
      expect(new Set(strip.map((s) => s.id)).size).toBe(4);
    }
  });

  it('is the same for every request in an hour, and independent of the order the candidates arrive in', () => {
    const cands = items(10);
    const a = rotate(cands, { key: 'k', hour: 5, slots: 3 }).map((c) => c.id);
    const b = rotate([...cands].reverse(), { key: 'k', hour: 5, slots: 3 }).map((c) => c.id);
    expect(b).toEqual(a);
  });

  it('different searches order sequential ids differently (no key keeps the same winner)', () => {
    const cands = items(12);
    const orders = new Set<string>();
    for (const key of ['a', 'b', 'c', 'd', 'e', 'f']) orders.add(rotate(cands, { key, hour: 0, slots: 12 }).map((c) => c.id).join());
    expect(orders.size).toBe(6);
  });

  it('gives different searches different rings, so one listing is not first everywhere', () => {
    const cands = items(12);
    const firsts = new Set<string>();
    for (const key of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) firsts.add(rotate(cands, { key, hour: 0, slots: 1 })[0].id);
    expect(firsts.size).toBeGreaterThan(2);
  });

  it('shows the whole set when it is smaller than the slots, and nothing when it is empty', () => {
    expect(rotate(items(2), { key: 'k', hour: 3, slots: 5 })).toHaveLength(2);
    expect(rotate([], { key: 'k', hour: 3, slots: 5 })).toEqual([]);
    expect(rotate(items(4), { key: 'k', hour: 3, slots: 0 })).toEqual([]);
  });
});

describe('splitPremiumStrip', () => {
  const results = items(10).map((r, i) => ({ ...r, premium: i % 3 === 0 }));

  it('takes the strip out of the organic list, keeps the rest in order, and loses nothing', () => {
    const { strip, organic } = splitPremiumStrip(results, (r) => r.premium, { key: 'k', hour: 2, slots: 2 });
    expect(strip).toHaveLength(2);
    expect(strip.every((s) => s.premium)).toBe(true);
    expect(organic.some((o) => strip.some((s) => s.id === o.id))).toBe(false);
    expect([...strip, ...organic].map((r) => r.id).sort()).toEqual(results.map((r) => r.id).sort());
    expect(organic.map((o) => o.id)).toEqual(results.filter((r) => !strip.includes(r)).map((r) => r.id));
  });

  it('never puts a listing that is not premium in the strip (filter correctness)', () => {
    for (let h = 0; h < 20; h += 1) {
      const { strip } = splitPremiumStrip(results, (r) => r.premium, { key: 'k', hour: h, slots: 3 });
      for (const s of strip) expect(s.premium).toBe(true);
    }
  });

  it('with no premium result, the organic list is the results untouched', () => {
    const none = items(4);
    const { strip, organic } = splitPremiumStrip(none, () => false, { key: 'k', hour: 0, slots: 3 });
    expect(strip).toEqual([]);
    expect(organic).toEqual(none);
  });
});
