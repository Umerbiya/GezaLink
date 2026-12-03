/**
 * S4.5: the pure ranking rules of `modules/discovery/ranking.ts`: the organic orders, the live-boost predicate, the page cursor and the
 * strip selection. The database halves (filter correctness, pagination across a boost change, rotation through a real search) are in
 * `public/__tests__/search-ranking.db.test.ts`.
 */
import { describe, expect, it } from 'vitest';

import {
  decodeCursor,
  DEFAULT_SORT,
  encodeCursor,
  featuredKey,
  liveBoost,
  MAX_CURSOR_LENGTH,
  organicOrderBy,
  pickFeatured,
  pickPremium,
  rotationPeriodHours,
  type PageCursor,
} from '../ranking';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const items = (n: number) => Array.from({ length: n }, (_, i) => ({ id: uuid(i + 1) }));

describe('organicOrderBy', () => {
  it('Recommended is the default: rank clock, quality, activation, then id so the order is total', () => {
    expect(DEFAULT_SORT).toBe('relevance');
    expect(organicOrderBy()).toEqual(organicOrderBy('relevance'));
    expect(organicOrderBy('relevance')).toEqual([
      { ranked_at: { sort: 'desc', nulls: 'last' } },
      { quality_score: 'desc' },
      { activated_at: { sort: 'desc', nulls: 'last' } },
      { id: 'asc' },
    ]);
  });
  it('Newest is first publish, never the rank clock a Refresh moves', () => {
    expect(organicOrderBy('newest')).toEqual([{ published_at: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }]);
    expect(JSON.stringify(organicOrderBy('newest'))).not.toContain('ranked_at');
  });
  it('price sorts carry no boost term and end in id', () => {
    for (const sort of ['price_asc', 'price_desc'] as const) {
      const by = organicOrderBy(sort);
      expect(by[0]).toEqual({ price: sort === 'price_asc' ? 'asc' : 'desc' });
      expect(by[by.length - 1]).toEqual({ id: 'asc' });
      expect(JSON.stringify(by)).not.toMatch(/boost|ranked_at|quality/);
    }
  });
  it('every order ends in id (a cursor is exact: two listings never tie)', () => {
    for (const sort of ['relevance', 'newest', 'price_asc', 'price_desc'] as const) expect(organicOrderBy(sort).at(-1)).toEqual({ id: 'asc' });
  });
});

describe('liveBoost', () => {
  it('says "running at this moment": active, started, not ended, of the kind', () => {
    const now = new Date('2026-12-04T10:00:00Z');
    expect(liveBoost('premium', now)).toEqual({ boosts: { some: { kind: 'premium', status: 'active', starts_at: { lte: now }, ends_at: { gt: now } } } });
    expect(liveBoost('featured', now)).toMatchObject({ boosts: { some: { kind: 'featured' } } });
  });
});

describe('the page cursor', () => {
  const cursor: PageCursor = { after: uuid(9), exclude: [uuid(1), uuid(2), uuid(3)] };
  it('round-trips, and is short enough for any slot count the setting allows (10)', () => {
    expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
    const big = encodeCursor({ after: uuid(9), exclude: items(10).map((i) => i.id) });
    expect(big.length).toBeLessThan(MAX_CURSOR_LENGTH);
    expect(decodeCursor(big)?.exclude).toHaveLength(10);
  });
  it('reads the pre-S4.5 cursor, a bare uuid, as "after this one, exclude nothing"', () => {
    expect(decodeCursor(uuid(5))).toEqual({ after: uuid(5), exclude: [] });
  });
  it.each([
    ['not base64 json', '%%%'],
    ['json without the fields', Buffer.from('{}').toString('base64url')],
    ['an id that is not a uuid', Buffer.from(JSON.stringify({ a: 'x', x: [] })).toString('base64url')],
    ['an exclusion that is not a uuid', Buffer.from(JSON.stringify({ a: uuid(1), x: ['nope'] })).toString('base64url')],
    ['too many exclusions', Buffer.from(JSON.stringify({ a: uuid(1), x: items(11).map((i) => i.id) })).toString('base64url')],
    ['over the length cap', 'a'.repeat(MAX_CURSOR_LENGTH + 1)],
  ])('refuses %s', (_name, raw) => {
    expect(decodeCursor(raw)).toBeNull();
  });
});

describe('strip selection', () => {
  const now = new Date('2026-12-04T10:20:00Z');
  const later = new Date(now.getTime() + 60 * 60 * 1000);

  it('the same search in the same hour is the same strip; the next hour moves on; filters seed their own ring', () => {
    const c = items(9);
    const a = pickPremium(c, { filters: { purpose: 'rent' }, slots: 3, now }).map((x) => x.id);
    expect(pickPremium(c, { filters: { purpose: 'rent' }, slots: 3, now: new Date(now.getTime() + 600_000) }).map((x) => x.id)).toEqual(a);
    expect(pickPremium(c, { filters: { purpose: 'rent' }, slots: 3, now: later }).map((x) => x.id)).not.toEqual(a);
    // sort and paging are not part of a search's identity, so the strip does not change when the visitor re-sorts
    expect(pickPremium(c, { filters: { purpose: 'rent', sort: 'price_asc' }, slots: 3, now }).map((x) => x.id)).toEqual(a);
  });

  it('fairness over the period the setting implies', () => {
    const c = items(10);
    const seen = new Set<string>();
    for (let h = 0; h < rotationPeriodHours(10, 3); h += 1) {
      for (const p of pickPremium(c, { filters: {}, slots: 3, now: new Date(now.getTime() + h * 3_600_000) })) seen.add(p.id);
    }
    expect(seen.size).toBe(10);
  });

  it('Premium and Featured rotate on separate rings, and a city page on its own', () => {
    const c = items(8);
    expect(featuredKey({ kind: 'home' })).not.toBe(featuredKey({ kind: 'city', cityId: 'x' }));
    const home = pickFeatured(c, { scope: { kind: 'home' }, slots: 3, now }).map((x) => x.id);
    const city = pickFeatured(c, { scope: { kind: 'city', cityId: 'c1' }, slots: 3, now }).map((x) => x.id);
    const premium = pickPremium(c, { filters: {}, slots: 3, now }).map((x) => x.id);
    expect(new Set([home.join(), city.join(), premium.join()]).size).toBeGreaterThan(1);
  });

  it('with fewer candidates than slots it shows them all, and with none it shows nothing', () => {
    expect(pickPremium(items(2), { filters: {}, slots: 5, now })).toHaveLength(2);
    expect(pickFeatured([], { scope: { kind: 'home' }, slots: 5, now })).toEqual([]);
  });
});
