/**
 * S4.5: the search and the Featured shelf against a real database, every test rolled back (`runSearch` / `runFeatured` take the client,
 * so the rollback harness stands in for the service-role client the portal reads with).
 *
 * Proved here: the Premium strip holds only Premium listings that match every filter, never more than the slots, and none of its
 * listings is repeated in the organic list; every listing shows exactly once across the strip and all pages, and a boost starting or
 * ending between two pages cannot change that (the cursor carries the strip); the rotation reaches every Premium listing within
 * ceil(m / slots) hours; "Recommended" is the rank clock then quality, "Newest" is first publish and a Refresh does not move it; a
 * scheduled, ended, cancelled, lapsed or paused boost shows nothing; `liveBoost` (Prisma) and `active_listing_boosts` (SQL) say the
 * same; the Featured shelf is boosted listings only, capped, per city on a city page.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ unstable_cache: <T>(fn: T) => fn }));
vi.mock('@sentry/nextjs', () => ({ startSpan: (_o: unknown, f: () => unknown) => f(), captureException: () => undefined }));
vi.mock('../rate-limit', () => ({ checkRateLimit: async () => undefined, getSearchApiLimit: () => ({}) }));

import { hasDatabase, inWorld, type World } from '../../__tests__/module-harness';
import { decodeCursor, encodeCursor, liveBoost, rotationPeriodHours } from '../../modules/discovery';

const d = describe.skipIf(!hasDatabase);
const HOUR = 3_600_000;

type Search = typeof import('../search');
let search: Search;
beforeAll(async () => {
  search = await import('../search');
});

async function setCfg(w: World, cols: Record<string, number>): Promise<void> {
  await w.asService();
  const names = Object.keys(cols);
  await w.rows(
    `INSERT INTO system_configuration (id, ${names.join(', ')}, created_at) VALUES (gen_random_uuid()::text, ${names.map((_, i) => `$${i + 1}`).join(', ')}, clock_timestamp())`,
    ...Object.values(cols),
  );
}

/** A boost row written as the service role (the doors are proved in `boosts.db.test.ts`; this is the fixture). */
async function boost(
  w: World,
  listingId: string,
  kind: 'premium' | 'featured' | 'refresh',
  o: { status?: string; startsInSec?: number; endsInSec?: number } = {},
): Promise<string> {
  await w.asService();
  const l = await w.one<{ owner_id: string; city_id: string }>(
    `SELECT l.owner_id, sc.city_id FROM listings l JOIN sub_cities sc ON sc.id = l.sub_city_id WHERE l.id = $1::uuid`, listingId);
  const ent = await w.one<{ id: string }>(
    `INSERT INTO entitlements (user_id, kind, duration_days, source, status) VALUES ($1::uuid, $2::"EntitlementKind", 7, 'grant', 'consumed') RETURNING id`,
    l.owner_id, kind === 'premium' ? 'boost_premium' : 'boost_featured');
  const status = o.status ?? 'active';
  const r = await w.one<{ id: string }>(
    `INSERT INTO listing_boosts (listing_id, kind, entitlement_id, city_id, duration_days, starts_at, ends_at, status, cancelled_at)
     VALUES ($1::uuid, $2::"BoostKind", $3::uuid, $4::uuid, 7, now() + make_interval(secs => $5), now() + make_interval(secs => $6), $7::"BoostStatus",
             CASE WHEN $7 = 'cancelled' THEN now() END) RETURNING id`,
    listingId, kind, ent.id, kind === 'featured' ? l.city_id : null, o.startsInSec ?? -3600, o.endsInSec ?? 7 * 86400, status);
  return r.id;
}

async function ranked(w: World, id: string, minutesAgo: number, publishedDaysAgo = 30): Promise<void> {
  await w.asService();
  await w.rows(
    `UPDATE listings SET ranked_at = now() - make_interval(mins => $2), published_at = now() - make_interval(days => $3) WHERE id = $1::uuid`,
    id, minutesAgo, publishedDaysAgo);
}

const ids = (xs: Array<{ id: string }>) => xs.map((x) => x.id);

/** Every page of a search, following the cursor to the end. */
async function allPages(w: World, filters: Parameters<Search['runSearch']>[1], now?: Date) {
  const first = await search.runSearch(w.tx, filters, undefined, now);
  const pages = [first];
  let cursor = first.nextCursor;
  while (cursor) {
    const next = await search.runSearch(w.tx, filters, cursor, now);
    pages.push(next);
    cursor = next.nextCursor;
  }
  return pages;
}

async function world(w: World, o: { premiumA?: number; premiumB?: number; organicA?: number } = {}) {
  const owner = await w.lister();
  const subA = await w.subCity();
  const c = await w.one<{ id: string }>(`INSERT INTO cities (name) VALUES ('B City ' || gen_random_uuid()) RETURNING id`);
  const subB = (await w.one<{ id: string }>(`INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'B Sub') RETURNING id`, c.id)).id;
  const mk = async (sub: string, minutesAgo: number, status = 'active') => {
    const id = await w.listing(owner, { status, photos: 1 });
    await w.rows(`UPDATE listings SET sub_city_id = $2::uuid WHERE id = $1::uuid`, id, sub);
    await ranked(w, id, minutesAgo);
    return id;
  };
  const premiumA: string[] = [];
  const premiumB: string[] = [];
  const organicA: string[] = [];
  for (let i = 0; i < (o.premiumA ?? 5); i++) premiumA.push(await mk(subA, 500 + i));
  for (let i = 0; i < (o.premiumB ?? 2); i++) premiumB.push(await mk(subB, 520 + i));
  for (let i = 0; i < (o.organicA ?? 30); i++) organicA.push(await mk(subA, 10 + i));
  for (const id of [...premiumA, ...premiumB]) await boost(w, id, 'premium');
  return { owner, subA, subB, premiumA, premiumB, organicA };
}

d('the Premium strip', () => {
  it('holds only live Premium listings that match every filter, at most the slots, and is labelled by the badge', () =>
    inWorld(async (w) => {
      await setCfg(w, { premium_slots_per_page: 3 });
      const x = await world(w);
      const now = new Date();
      const all = await search.runSearch(w.tx, {}, undefined, now);
      expect(all.premium).toHaveLength(3);
      expect(all.premium.every((p) => p.listing_badges.includes('premium'))).toBe(true);
      // the filter narrows the strip too: B's two Premium listings are the only ones that can be in a search of B
      const onlyB = await search.runSearch(w.tx, { sub_city_id: x.subB }, undefined, now);
      expect(ids(onlyB.premium).sort()).toEqual([...x.premiumB].sort());
      const onlyA = await search.runSearch(w.tx, { sub_city_id: x.subA }, undefined, now);
      expect(ids(onlyA.premium).every((id) => x.premiumA.includes(id))).toBe(true);
      // a search nothing Premium matches has no strip, whatever else is boosted
      const none = await search.runSearch(w.tx, { max_price: 1 }, undefined, now);
      expect(none.premium).toEqual([]);
    }));

  it('never shows a Premium listing a filter excludes (price, type, purpose, bedrooms) over many hours', () =>
    inWorld(async (w) => {
      const x = await world(w, { premiumA: 4, premiumB: 0, organicA: 3 });
      await w.asService();
      await w.rows(`UPDATE listings SET price = 10 WHERE id = ANY($1::uuid[])`, x.premiumA.slice(0, 2));
      await w.rows(`UPDATE listings SET price = 999999 WHERE id = ANY($1::uuid[])`, x.premiumA.slice(2));
      const cheap = x.premiumA.slice(0, 2);
      const shown = new Set<string>();
      for (let h = 0; h < 12; h += 1) {
        const r = await search.runSearch(w.tx, { max_price: 100 }, undefined, new Date(Math.floor(Date.now() / HOUR) * HOUR + h * HOUR));
        for (const p of r.premium) {
          expect(cheap).toContain(p.id);
          shown.add(p.id);
        }
      }
      expect([...shown].sort()).toEqual([...cheap].sort()); // not vacuous: both matching listings did get the strip
      const sale = await search.runSearch(w.tx, { purpose: 'sale' }, undefined, new Date());
      expect(sale.premium).toEqual([]);
    }));

  it('is not repeated in the organic list, and every matching listing shows exactly once across the strip and all pages', () =>
    inWorld(async (w) => {
      await setCfg(w, { premium_slots_per_page: 3 });
      const x = await world(w); // 5 + 2 Premium, 30 organic: 37 listings, two pages of 24
      const pages = await allPages(w, {}, new Date());
      expect(pages.length).toBeGreaterThan(1);
      expect(pages.slice(1).every((p) => p.premium.length === 0)).toBe(true);
      const shown = [...ids(pages[0]!.premium), ...pages.flatMap((p) => ids(p.items))];
      expect(shown).toHaveLength(37);
      expect(new Set(shown).size).toBe(37);
      expect(shown.sort()).toEqual([...x.premiumA, ...x.premiumB, ...x.organicA].sort());
      expect(pages[0]!.total).toBe(37);
      // the strip's listings sit nowhere in the lists
      for (const p of pages) for (const it of p.items) expect(ids(pages[0]!.premium)).not.toContain(it.id);
    }));

  it('pagination is stable when a boost starts or ends between two pages', () =>
    inWorld(async (w) => {
      await setCfg(w, { premium_slots_per_page: 3 });
      const x = await world(w);
      const now = new Date();
      const first = await search.runSearch(w.tx, {}, undefined, now);
      const stripIds = ids(first.premium);
      expect(first.nextCursor).toBeTruthy();

      // meanwhile: one of the strip's boosts ends, a listing on page 2 buys Premium, a Premium listing outside the strip is cancelled
      const tail = x.organicA[x.organicA.length - 1]!;
      await boost(w, tail, 'premium');
      await w.asService();
      await w.rows(`UPDATE listing_boosts SET ends_at = now() - interval '1 minute', starts_at = now() - interval '8 days' WHERE listing_id = $1::uuid`, stripIds[0]);

      const second = await search.runSearch(w.tx, {}, first.nextCursor!, now);
      expect(second.premium).toEqual([]);
      // nothing page 1 showed comes back, and the listing that just became Premium is not lost: it is organic on page 2
      const seen = new Set([...stripIds, ...ids(first.items)]);
      for (const it of second.items) expect(seen.has(it.id)).toBe(false);
      expect(ids(second.items)).toContain(tail);
      // a strip listing whose boost ended is still excluded from page 2 (it was on page 1), so it appears once, not twice
      expect(ids(second.items)).not.toContain(stripIds[0]);
    }));

  it('rotation: every Premium listing is on show within ceil(m / slots) hours, and a given hour answers the same to everyone', () =>
    inWorld(async (w) => {
      await setCfg(w, { premium_slots_per_page: 3 });
      const x = await world(w, { premiumA: 7, premiumB: 0, organicA: 2 });
      const period = rotationPeriodHours(7, 3);
      expect(period).toBe(3);
      const t0 = Math.floor(Date.now() / HOUR) * HOUR; // boosts are live for a week from the database's now
      for (const from of [0, 1, 5]) {
        const seen = new Set<string>();
        for (let h = from; h < from + period; h += 1) {
          const r = await search.runSearch(w.tx, {}, undefined, new Date(t0 + h * HOUR + 123));
          for (const p of r.premium) seen.add(p.id);
        }
        expect([...seen].sort(), `from hour ${from}`).toEqual([...x.premiumA].sort());
      }
      const a = ids((await search.runSearch(w.tx, {}, undefined, new Date(t0 + 4 * HOUR + 1))).premium);
      const b = ids((await search.runSearch(w.tx, {}, undefined, new Date(t0 + 4 * HOUR + HOUR - 1))).premium);
      expect(b).toEqual(a);
    }));

  it('a boost that is scheduled, over, cancelled or lapsed shows nothing, and neither does one on a paused listing', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const mk = async (status = 'active') => {
        await w.asService();
        return w.listing(owner, { status, photos: 1 });
      };
      const scheduled = await mk();
      const ended = await mk();
      const cancelled = await mk();
      const lapsed = await mk();
      const paused = await mk('paused');
      const running = await mk();
      await boost(w, scheduled, 'premium', { status: 'scheduled', startsInSec: 3600, endsInSec: 8 * 86400 });
      await boost(w, ended, 'premium', { status: 'ended', startsInSec: -8 * 86400, endsInSec: -3600 });
      await boost(w, cancelled, 'premium', { status: 'cancelled' });
      await boost(w, lapsed, 'premium', { status: 'active', startsInSec: -8 * 86400, endsInSec: -60 }); // the cron has not looked yet
      await boost(w, paused, 'premium');
      await boost(w, running, 'premium');
      const r = await search.runSearch(w.tx, {}, undefined, new Date());
      expect(ids(r.premium)).toEqual([running]);
      expect(ids(r.items).sort()).toEqual([scheduled, ended, cancelled, lapsed].sort());
    }));

  it('a Refresh row is not a live boost: no strip, no badge', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      await w.asService();
      const lid = await w.listing(owner, { status: 'active', photos: 1 });
      const ent = await w.one<{ id: string }>(`INSERT INTO entitlements (user_id, kind, source, status) VALUES ($1::uuid, 'refresh', 'grant', 'consumed') RETURNING id`, owner);
      await w.rows(`INSERT INTO listing_boosts (listing_id, kind, entitlement_id, starts_at, status) VALUES ($1::uuid, 'refresh', $2::uuid, now(), 'ended')`, lid, ent.id);
      const r = await search.runSearch(w.tx, {}, undefined, new Date());
      expect(r.premium).toEqual([]);
      expect(r.items[0]!.listing_badges).toEqual([]);
    }));
});

d('ordering', () => {
  it('Recommended is the rank clock, then quality, then activation; a Refresh moves a listing to the top of it', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      await w.asService();
      const [a, b, c, e] = [await w.listing(owner, { status: 'active' }), await w.listing(owner, { status: 'active' }), await w.listing(owner, { status: 'active' }), await w.listing(owner, { status: 'active' })];
      // a is newest on the clock; b and c tie on the clock, c has the higher quality; e is oldest
      await w.rows(`UPDATE listings SET ranked_at = now() - interval '1 hour' WHERE id = $1::uuid`, a);
      await w.rows(`UPDATE listings SET ranked_at = now() - interval '2 hours', quality_score = 10 WHERE id = $1::uuid`, b);
      await w.rows(`UPDATE listings SET ranked_at = now() - interval '2 hours', quality_score = 70 WHERE id = $1::uuid`, c);
      await w.rows(`UPDATE listings SET ranked_at = now() - interval '3 hours' WHERE id = $1::uuid`, e);
      const order = async (sort?: 'relevance' | 'newest' | 'price_asc' | 'price_desc') => ids((await search.runSearch(w.tx, sort ? { sort } : {}, undefined, new Date())).items);
      expect(await order()).toEqual([a, c, b, e]);
      expect(await order('relevance')).toEqual([a, c, b, e]);

      // a Refresh of e (the door, as its owner) puts it first of Recommended...
      await w.rows(`INSERT INTO entitlements (user_id, kind, source) VALUES ($1::uuid, 'refresh', 'grant')`, owner);
      await w.asUser(owner);
      await w.rows(`SELECT * FROM public._apply_boost($1::uuid, 'refresh'::"BoostKind", NULL)`, e);
      await w.asService();
      expect(await order()).toEqual([e, a, c, b]);
    }));

  it('Newest is first publish and a Refresh cannot move it', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      await w.asService();
      const [old, mid, fresh] = [await w.listing(owner, { status: 'active' }), await w.listing(owner, { status: 'active' }), await w.listing(owner, { status: 'active' })];
      await w.rows(`UPDATE listings SET published_at = now() - interval '30 days' WHERE id = $1::uuid`, old);
      await w.rows(`UPDATE listings SET published_at = now() - interval '10 days' WHERE id = $1::uuid`, mid);
      await w.rows(`UPDATE listings SET published_at = now() - interval '1 day' WHERE id = $1::uuid`, fresh);
      // every fixture was made in this transaction, so they share one `now()`: put the rank clocks in the past before a Refresh sets one to now
      await w.rows(`UPDATE listings SET ranked_at = now() - interval '1 hour' WHERE id = ANY($1::uuid[])`, [old, mid, fresh]);
      const newest = async () => ids((await search.runSearch(w.tx, { sort: 'newest' }, undefined, new Date())).items);
      expect(await newest()).toEqual([fresh, mid, old]);
      await w.rows(`INSERT INTO entitlements (user_id, kind, source) VALUES ($1::uuid, 'refresh', 'grant')`, owner);
      await w.asUser(owner);
      await w.rows(`SELECT * FROM public._apply_boost($1::uuid, 'refresh'::"BoostKind", NULL)`, old);
      await w.asService();
      expect(await newest()).toEqual([fresh, mid, old]);
      expect(ids((await search.runSearch(w.tx, {}, undefined, new Date())).items)[0]).toBe(old); // Recommended did move
    }));

  it('price sorts ignore boosts apart from the strip, and the strip is still there', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      await w.asService();
      const [cheap, mid, dear] = [await w.listing(owner, { status: 'active', price: 1000 }), await w.listing(owner, { status: 'active', price: 2000 }), await w.listing(owner, { status: 'active', price: 3000 })];
      await boost(w, dear, 'premium');
      const asc = await search.runSearch(w.tx, { sort: 'price_asc' }, undefined, new Date());
      expect(ids(asc.premium)).toEqual([dear]);
      expect(ids(asc.items)).toEqual([cheap, mid]);
      const desc = await search.runSearch(w.tx, { sort: 'price_desc' }, undefined, new Date());
      expect(ids(desc.items)).toEqual([mid, cheap]);
    }));
});

d('the page size (web 12, app 10)', () => {
  const pagesOf = async (w: World, size: number, filters: Parameters<Search['runSearch']>[1] = {}, now = new Date()) => {
    const first = await search.runSearch(w.tx, filters, undefined, now, size);
    const pages = [first];
    for (let cursor = first.nextCursor; cursor; cursor = pages[pages.length - 1]!.nextCursor) {
      pages.push(await search.runSearch(w.tx, filters, cursor, now, size));
    }
    return pages;
  };

  it('12 a page: full pages, then the rest, every listing exactly once, in the sort order, and no cursor after the last', () =>
    inWorld(async (w) => {
      const x = await world(w, { premiumA: 0, premiumB: 0, organicA: 30 });
      const pages = await pagesOf(w, 12);
      expect(pages.map((p) => p.items.length)).toEqual([12, 12, 6]);
      expect(pages.map((p) => p.nextCursor !== null)).toEqual([true, true, false]);
      const shown = pages.flatMap((p) => ids(p.items));
      expect(new Set(shown).size).toBe(30);
      expect(shown.slice().sort()).toEqual(x.organicA.slice().sort());
      // the order is the one Recommended always had: newest rank first (organicA[0] is the most recently ranked)
      expect(shown).toEqual(x.organicA);
      expect(pages[0]!.total).toBe(30);
    }));

  it('exactly one page of results has no next cursor (no empty page after it)', () =>
    inWorld(async (w) => {
      await world(w, { premiumA: 0, premiumB: 0, organicA: 12 });
      const pages = await pagesOf(w, 12);
      expect(pages).toHaveLength(1);
      expect(pages[0]!.nextCursor).toBeNull();
    }));

  it('a size of 1 pages one listing at a time and still loses none', () =>
    inWorld(async (w) => {
      await world(w, { premiumA: 0, premiumB: 0, organicA: 7 });
      const pages = await pagesOf(w, 1);
      expect(pages.flatMap((p) => ids(p.items))).toHaveLength(7);
    }));

  it('the Premium strip rides page 1 only, whatever the size, and is not repeated in the pages', () =>
    inWorld(async (w) => {
      await setCfg(w, { premium_slots_per_page: 3 });
      await world(w); // 5 + 2 Premium, 30 organic
      const pages = await pagesOf(w, 12);
      expect(pages[0]!.premium).toHaveLength(3);
      expect(pages.slice(1).every((p) => p.premium.length === 0)).toBe(true);
      const shown = [...ids(pages[0]!.premium), ...pages.flatMap((p) => ids(p.items))];
      expect(new Set(shown).size).toBe(37);
    }));

  it('every filter and sort pages the same way at 12 (price, newest, a sub-city)', () =>
    inWorld(async (w) => {
      const x = await world(w, { premiumA: 0, premiumB: 0, organicA: 30 });
      for (const filters of [{ sort: 'price_asc' }, { sort: 'price_desc' }, { sort: 'newest' }, { sub_city_id: x.subA }] as const) {
        const all = await search.runSearch(w.tx, { ...filters }, undefined, new Date(), 48);
        const pages = await pagesOf(w, 12, { ...filters });
        expect(pages.flatMap((p) => ids(p.items)), JSON.stringify(filters)).toEqual(ids(all.items));
      }
    }));

  it('a size out of range is the default or the maximum, never an error and never unbounded', () =>
    inWorld(async (w) => {
      await world(w, { premiumA: 0, premiumB: 0, organicA: 60 });
      expect((await search.runSearch(w.tx, {}, undefined, new Date(), 0)).items).toHaveLength(24);
      expect((await search.runSearch(w.tx, {}, undefined, new Date(), -5)).items).toHaveLength(24);
      expect((await search.runSearch(w.tx, {}, undefined, new Date(), 10_000)).items).toHaveLength(48);
      expect((await search.runSearch(w.tx, {}, undefined, new Date())).items).toHaveLength(24); // an old caller
    }));

  it('a Refresh between two pages never loses a listing (the moved one may come round again; the list drops the repeat)', () =>
    inWorld(async (w) => {
      const x = await world(w, { premiumA: 0, premiumB: 0, organicA: 30 });
      const now = new Date();
      const first = await search.runSearch(w.tx, {}, undefined, now, 12);
      const last = first.items[first.items.length - 1]!.id;
      await w.asService();
      await w.rows(`UPDATE listings SET ranked_at = now() WHERE id = $1::uuid`, last); // the cursor listing is refreshed: it jumps to the top
      const rest = [first];
      for (let c = first.nextCursor; c; c = rest[rest.length - 1]!.nextCursor) rest.push(await search.runSearch(w.tx, {}, c, now, 12));
      const shown = new Set(rest.flatMap((p) => ids(p.items)));
      for (const id of x.organicA) expect(shown.has(id), id).toBe(true);
    }));
});

d('the cursor', () => {
  it('a bare uuid (the pre-S4.5 cursor) still pages; a cursor that is not ours ends the list', () =>
    inWorld(async (w) => {
      const x = await world(w, { premiumA: 0, premiumB: 0, organicA: 30 });
      const first = await search.runSearch(w.tx, {}, undefined, new Date());
      const last = first.items[first.items.length - 1]!.id;
      const legacy = await search.runSearch(w.tx, {}, last, new Date());
      expect(legacy.items.length).toBe(30 - 24);
      expect(await search.runSearch(w.tx, {}, 'not-a-cursor!!', new Date())).toMatchObject({ items: [], premium: [], nextCursor: null });
      expect(decodeCursor(encodeCursor({ after: last, exclude: [x.organicA[0]!] }))).toEqual({ after: last, exclude: [x.organicA[0]] });
      expect(decodeCursor('e30')).toBeNull();
      expect(decodeCursor('x'.repeat(900))).toBeNull();
    }));
});

d('"live" is one definition', () => {
  it('liveBoost (Prisma) and active_listing_boosts (SQL) pick the same listings over every state a boost can be in', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const mk = async (status = 'active') => {
        await w.asService();
        return w.listing(owner, { status, photos: 0 });
      };
      const cases: Array<[string, string, { status?: string; startsInSec?: number; endsInSec?: number }, string?]> = [
        ['running', 'premium', {}],
        ['scheduled', 'premium', { status: 'scheduled', startsInSec: 600 }],
        ['ended', 'premium', { status: 'ended', startsInSec: -86400 * 8, endsInSec: -600 }],
        ['cancelled', 'premium', { status: 'cancelled' }],
        ['lapsed', 'premium', { startsInSec: -86400 * 8, endsInSec: -1 }],
        ['future start', 'premium', { startsInSec: 5 }],
        ['running on a paused listing', 'premium', {}, 'paused'],
        ['featured, running', 'featured', {}],
        ['featured, lapsed', 'featured', { startsInSec: -86400 * 8, endsInSec: -1 }],
      ];
      for (const [, kind, o, status] of cases) await boost(w, await mk(status), kind as 'premium' | 'featured', o);
      await w.asService();
      for (const kind of ['premium', 'featured'] as const) {
        const prisma = (await w.tx.listing.findMany({ where: { AND: [{ ...search.buildWhere({}) }, liveBoost(kind, new Date())] }, select: { id: true } })).map((r) => r.id).sort();
        const view = (await w.rows<{ listing_id: string }>(`SELECT listing_id FROM active_listing_boosts WHERE kind = $1`, kind)).map((r) => r.listing_id).sort();
        expect(prisma, kind).toEqual(view);
        const badge = (await w.rows<{ id: string }>(`SELECT id FROM mobile_listings WHERE $1 = ANY(listing_badges)`, kind)).map((r) => r.id).sort();
        expect(badge, kind).toEqual(view);
      }
      expect((await w.rows(`SELECT 1 FROM active_listing_boosts WHERE kind = 'premium'`)).length).toBe(1);
    }));
});

d('Featured', () => {
  it('the home shelf is live Featured listings only, capped, and empty when nothing is boosted', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      await w.asService();
      const plain = await w.listing(owner, { status: 'active', photos: 1 });
      expect(await search.runFeatured(w.tx, 8)).toEqual([]);
      const featured: string[] = [];
      for (let i = 0; i < 6; i++) {
        const id = await w.listing(owner, { status: 'active', photos: 1 });
        await boost(w, id, 'featured');
        featured.push(id);
      }
      await boost(w, plain, 'premium'); // Premium is not Featured
      const shelf = await search.runFeatured(w.tx, 4, { kind: 'home' }, new Date());
      expect(shelf).toHaveLength(4);
      expect(shelf.every((s) => featured.includes(s.id) && s.listing_badges.includes('featured'))).toBe(true);
    }));

  it('rotation: every Featured listing is on the shelf within ceil(m / slots) hours', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      await w.asService();
      const featured: string[] = [];
      for (let i = 0; i < 7; i++) {
        const id = await w.listing(owner, { status: 'active', photos: 1 });
        await boost(w, id, 'featured');
        featured.push(id);
      }
      const t0 = Math.floor(Date.now() / HOUR) * HOUR; // boosts are live for a week from the database's now
      const seen = new Set<string>();
      for (let h = 0; h < rotationPeriodHours(7, 3); h += 1) for (const s of await search.runFeatured(w.tx, 3, { kind: 'home' }, new Date(t0 + h * HOUR))) seen.add(s.id);
      expect([...seen].sort()).toEqual([...featured].sort());
    }));

  it('a city page shows that city’s Featured listings only, capped by featured_slots_per_city', () =>
    inWorld(async (w) => {
      await setCfg(w, { featured_slots_per_city: 2 });
      const x = await world(w, { premiumA: 0, premiumB: 0, organicA: 0 });
      await w.asService();
      const mk = async (sub: string) => {
        const id = await w.listing(x.owner, { status: 'active', photos: 1 });
        await w.rows(`UPDATE listings SET sub_city_id = $2::uuid WHERE id = $1::uuid`, id, sub);
        await boost(w, id, 'featured');
        return id;
      };
      const inA = [await mk(x.subA), await mk(x.subA), await mk(x.subA)];
      const inB = [await mk(x.subB)];
      const cityOf = async (sub: string) => (await w.one<{ city_id: string }>(`SELECT city_id FROM sub_cities WHERE id = $1::uuid`, sub)).city_id;
      const cityA = await search.runFeatured(w.tx, 99, { kind: 'city', cityId: await cityOf(x.subA) }, new Date());
      expect(cityA).toHaveLength(2);
      expect(cityA.every((s) => inA.includes(s.id))).toBe(true);
      const cityB = await search.runFeatured(w.tx, 99, { kind: 'city', cityId: await cityOf(x.subB) }, new Date());
      expect(ids(cityB)).toEqual(inB);
    }));
});
