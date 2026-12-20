/**
 * The smart-search contracts (`discovery.*`) through the real server.
 *
 * Without a database: the four endpoints are guest GETs, an unknown key is a 422 before the database, and a map search needs a box.
 * With one: off, every endpoint is 403 `feature_disabled` (the app keeps the legacy feed); on, a guest searches with a typo and natural
 * language, reads the map's pins, the suggestions and the count, and a hidden listing shows in none of them. The flag row and the rows
 * made here are put back afterwards (files run one at a time when a database is attached).
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { CONTRACT_NAMES, contracts } from '@Gezalink/core-sdk/contracts';
import { prisma } from '@Gezalink/database';
import { resetFlagCache } from '@Gezalink/api/modules/admin';

const hasDatabase = Boolean(process.env.DATABASE_URL);
const DISCOVERY = CONTRACT_NAMES.filter((n) => n.startsWith('discovery.'));

let app: FastifyInstance;

beforeAll(async () => {
  process.env.CRON_SECRET ??= 'test-cron-secret';
  process.env.BETTER_AUTH_SECRET ??= 'test-better-auth-secret-at-least-32-chars';
  const { build } = await import('../server.ts');
  app = build();
  await app.ready();
});
afterAll(async () => {
  await app?.close();
});

type Res = { status: number; body: { data: any; error: string | null } };
const get = async (url: string): Promise<Res> => {
  const res = await app.inject({ method: 'GET', url: `/v1${url}` });
  return { status: res.statusCode, body: res.json() };
};

describe('discovery contracts (no database)', () => {
  it('declares four guest GETs', () => {
    expect(DISCOVERY.map((n) => `${contracts[n].method} ${contracts[n].path} ${contracts[n].auth}`).sort()).toEqual([
      'GET /search public',
      'GET /search/count public',
      'GET /search/map public',
      'GET /search/suggest public',
    ]);
  });

  it('refuses an unknown key and a map search without a box with 422, before the database', async () => {
    for (const url of ['/search?tier=gold', '/search/count?status=draft', '/search/map', '/search/suggest', '/search/suggest?q=a&x=1']) {
      const res = await get(url);
      expect(res.status, url).toBe(422);
      expect(res.body.error, url).toBe('invalid_input');
    }
  });
});

describe.skipIf(!hasDatabase)('discovery contracts over HTTP (database)', () => {
  let was: { enabled: boolean; audience: unknown } | null = null;
  const made = { owner: '', city: '', listings: [] as string[] };

  const setFlag = async (enabled: boolean) => {
    await prisma.$executeRawUnsafe(`UPDATE feature_flags SET enabled = $1, audience = '{}'::jsonb WHERE key = 'v2_smart_search'`, enabled);
    resetFlagCache();
  };

  beforeAll(async () => {
    const rows = await prisma.$queryRawUnsafe<{ enabled: boolean; audience: unknown }[]>(
      `SELECT enabled, audience FROM feature_flags WHERE key = 'v2_smart_search'`);
    was = rows[0] ?? null;

    const owner = await prisma.profile.create({ data: { id: crypto.randomUUID(), full_name: 'HTTP Search', role: 'user', status: 'active' } });
    made.owner = owner.id;
    const c = await prisma.$queryRawUnsafe<{ id: string }[]>(`INSERT INTO cities (name) VALUES ('HTTP Search ' || gen_random_uuid()) RETURNING id`);
    made.city = c[0]!.id;
    const s = await prisma.$queryRawUnsafe<{ id: string }[]>(
      `INSERT INTO sub_cities (city_id, name, name_am) VALUES ($1::uuid, 'Bole', 'ቦሌ') RETURNING id`, made.city);
    for (const [title, status, beds, price] of [
      ['Two bedroom apartment with garden', 'active', 2, 25000],
      ['Three bedroom apartment', 'active', 3, 60000],
      ['Hidden draft apartment', 'draft', 2, 25000],
    ] as const) {
      const r = await prisma.$queryRawUnsafe<{ id: string }[]>(
        `INSERT INTO listings (title, description, price, property_type, purpose, sub_city_id, owner_id, status, updated_at, published_at, ranked_at, lat, lng, show_map)
         VALUES ($1, $2, $3, 'apartment', 'rent', $4::uuid, $5::uuid, $6::"ListingStatus", now(), now(), now(), 9.0, 38.75, false) RETURNING id`,
        title, 'd'.repeat(100), price, s[0]!.id, owner.id, status);
      await prisma.$executeRawUnsafe(`INSERT INTO property_metadata (id, bedrooms) VALUES ($1::uuid, $2)`, r[0]!.id, beds);
      made.listings.push(r[0]!.id);
    }
  });

  afterAll(async () => {
    if (was) {
      await prisma.$executeRawUnsafe(`UPDATE feature_flags SET enabled = $1, audience = $2::jsonb WHERE key = 'v2_smart_search'`,
        was.enabled, JSON.stringify(was.audience ?? {}));
    }
    resetFlagCache();
    if (made.listings.length) await prisma.$executeRawUnsafe(`DELETE FROM listings WHERE id = ANY($1::uuid[])`, made.listings);
    if (made.city) {
      await prisma.$executeRawUnsafe(`DELETE FROM sub_cities WHERE city_id = $1::uuid`, made.city);
      await prisma.$executeRawUnsafe(`DELETE FROM cities WHERE id = $1::uuid`, made.city);
    }
    if (made.owner) await prisma.profile.delete({ where: { id: made.owner } }).catch(() => undefined);
  });

  it('answers 403 feature_disabled while the flag is off', async () => {
    await setFlag(false);
    for (const url of [`/search?city_id=${made.city}`, '/search/count', '/search/suggest?q=bole', '/search/map?bbox=8,38,10,39']) {
      const res = await get(url);
      expect(res.status, url).toBe(403);
      expect(res.body.error, url).toBe('feature_disabled');
    }
  });

  it('with the flag on, `limit` sets the page size, the cursor continues it, and a size out of range is clamped', async () => {
    await setFlag(true);
    const [live2, live3] = made.listings as [string, string];
    const first = await get(`/search?city_id=${made.city}&limit=1`);
    expect(first.status).toBe(200);
    expect(first.body.data.items).toHaveLength(1);
    expect(typeof first.body.data.next_cursor).toBe('string');
    const second = await get(`/search?city_id=${made.city}&limit=1&cursor=${first.body.data.next_cursor}`);
    expect(second.body.data.items).toHaveLength(1);
    expect(second.body.data.next_cursor).toBeNull(); // two live listings: that was the last
    const ids = [first.body.data.items[0].id, second.body.data.items[0].id];
    expect(ids.sort()).toEqual([live2, live3].sort());
    // not a number, zero, negative, or far too large: the default (24) or the maximum (48), never an error (more than 3 characters is a 422)
    for (const limit of ['abc', '0', '-3', '999']) {
      const res = await get(`/search?city_id=${made.city}&limit=${limit}`);
      expect(res.status, limit).toBe(200);
      expect(res.body.data.items, limit).toHaveLength(2);
    }
  });

  it('with the flag on, a guest searches, maps, counts and gets suggestions, and never sees the draft', async () => {
    await setFlag(true);
    const [live2, live3, draft] = made.listings as [string, string, string];

    const s = await get(`/search?city_id=${made.city}&q=${encodeURIComponent('2 bed apartmnt in boel under 30k')}`);
    expect(s.status).toBe(200);
    expect(s.body.data.items.map((r: { id: string }) => r.id)).toEqual([live2]);
    // The parser reads what it knows (2 bed, under 30k); the misspelt words stay text and SQL corrects them.
    expect(s.body.data.interpretation.params).toMatchObject({ bedrooms: '2', max_price: '30000', q: 'apartmnt boel' });
    expect(s.body.data.interpretation.words).toEqual([{ input: 'apartmnt', term: 'apartment' }, { input: 'boel', term: 'bole' }]);

    const all = await get(`/search?city_id=${made.city}`);
    expect(all.body.data.items.map((r: { id: string }) => r.id).sort()).toEqual([live2, live3].sort());
    expect(all.body.data.total).toBe(2);

    const count = await get(`/search/count?city_id=${made.city}&q=${encodeURIComponent('ቦሌ')}`);
    expect(count.body.data).toEqual({ total: 2 });

    const map = await get(`/search/map?city_id=${made.city}&bbox=8.5,38.5,9.5,39`);
    expect(map.status).toBe(200);
    const pins = map.body.data.pins as Array<{ id: string; lat: number; show_map: boolean }>;
    expect(pins.map((p) => p.id).sort()).toEqual([live2, live3].sort());
    // show_map is off: the pin is the blurred point, never the stored one.
    expect(pins.every((p) => p.show_map === false && p.lat !== 9.0)).toBe(true);

    const sug = await get(`/search/suggest?q=${encodeURIComponent('hidden draft')}`);
    expect(sug.status).toBe(200);
    expect(JSON.stringify(sug.body.data)).not.toContain(draft);
    const titles = await get(`/search/suggest?q=${encodeURIComponent('garden apartment')}`);
    expect(titles.body.data.suggestions.filter((x: { kind: string }) => x.kind === 'listing').map((x: { id: string }) => x.id)).toContain(live2);
  });
});
