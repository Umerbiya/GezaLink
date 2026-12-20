/**
 * PERF-001 / BUG-008: the feed's page size is a per-client contract and `/listings/media` is bounded.
 * An unmarked request (an installed build) keeps the 1000-row default; a request with `x-app-feed: 2` or
 * `?v=2` defaults to 50, is capped at 100 and an `offset` of 5,000. The database is replaced by a fake
 * transaction that records the LIMIT / OFFSET it was asked for; the route and its validation are the real ones.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

const state = vi.hoisted(() => ({ calls: [] as Array<{ sql: string; args: unknown[] }>, rows: [] as unknown[] }));

vi.mock('@Gezalink/api/rpc-core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@Gezalink/api/rpc-core')>();
  const tx = {
    $queryRawUnsafe: async (sql: string, ...args: unknown[]) => {
      state.calls.push({ sql, args });
      return state.rows;
    },
  };
  return { ...actual, withUser: async (_identity: unknown, fn: (tx: unknown) => unknown) => fn(tx) };
});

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

beforeEach(() => {
  state.calls = [];
  state.rows = [];
});

const feed = (url: string, headers: Record<string, string> = {}) => app.inject({ method: 'GET', url, headers });
const ids = (n: number) =>
  Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`).join(',');

describe('GET /v1/listings paging', () => {
  it('an unmarked request keeps the 1000-row default and the 1000 maximum', async () => {
    expect((await feed('/v1/listings')).statusCode).toBe(200);
    expect(state.calls[0].args).toEqual([1000, 0]);
    expect((await feed('/v1/listings?limit=1000&offset=9000')).statusCode).toBe(200);
    expect(state.calls[1].args).toEqual([1000, 9000]);
    expect((await feed('/v1/listings?limit=1001')).statusCode).toBe(422);
  });

  it.each([
    ['x-app-feed header', '/v1/listings', { 'x-app-feed': '2' }],
    ['?v=2', '/v1/listings?v=2', {}],
  ])('a request marked with the %s defaults to 50', async (_name, url, headers) => {
    expect((await feed(url, headers)).statusCode).toBe(200);
    expect(state.calls[0].args).toEqual([50, 0]);
  });

  it('a marked request may ask for 100 and not 101, and an offset up to 5000 and not beyond', async () => {
    const h = { 'x-app-feed': '2' };
    expect((await feed('/v1/listings?limit=100&offset=5000', h)).statusCode).toBe(200);
    expect(state.calls[0].args).toEqual([100, 5000]);

    const over = await feed('/v1/listings?limit=101', h);
    expect(over.statusCode).toBe(422);
    expect(over.json()).toMatchObject({ data: null, error: 'invalid_input' });
    expect((await feed('/v1/listings?v=2&limit=101')).statusCode).toBe(422);
    expect((await feed('/v1/listings?offset=5001', h)).statusCode).toBe(422);
    expect(state.calls).toHaveLength(1);
  });

  it('any other marker value is not the marker', async () => {
    expect((await feed('/v1/listings', { 'x-app-feed': '1' })).statusCode).toBe(200);
    expect(state.calls[0].args).toEqual([1000, 0]);
  });

  it('keeps the total order on all four columns', async () => {
    await feed('/v1/listings', { 'x-app-feed': '2' });
    expect(state.calls[0].sql).toContain('ORDER BY ranked_at DESC NULLS LAST, quality_score DESC, created_at DESC, id');
  });
});

describe('GET /v1/listings filters (the app no longer filters on the phone)', () => {
  const h = { 'x-app-feed': '2' };

  it('no filter is the unfiltered query, with the same order', async () => {
    await feed('/v1/listings', h);
    expect(state.calls[0].sql).not.toContain('WHERE');
    expect(state.calls[0].args).toEqual([50, 0]);
  });

  it('binds every value as a parameter, never into the SQL text', async () => {
    const res = await feed(
      "/v1/listings?city=Addis&type=apartment,house&purpose=rent&price_min=1000&price_max=50000&min_beds=2&q=bole'%3B--",
      h,
    );
    expect(res.statusCode).toBe(200);
    const { sql, args } = state.calls[0];
    expect(sql).not.toMatch(/Addis|bole|--/);
    expect(sql).toContain('property_type::text = ANY($');
    expect(args).toContain('%Addis%');
    expect(args).toContainEqual(['apartment', 'house']);
    expect(args).toContain('rent');
    expect(args).toContain(1000);
    expect(args).toContain(2);
    expect(args).toContain("%bole';--%");
    expect(sql).toContain("(title || ' ' || subcity_name || ' ' || city_name || ' ' || property_type::text) ILIKE $");
    expect(args.slice(-2)).toEqual([50, 0]);
  });

  it('escapes LIKE wildcards in the text', async () => {
    await feed('/v1/listings?subcity=100%25_off', h);
    expect(state.calls[0].args).toContain('%100\\%\\_off%');
  });

  it('every word of the text must match, as the app\'s own filter did', async () => {
    await feed('/v1/listings?q=bole%20apartment', h);
    expect(state.calls[0].args).toEqual(['%bole%', '%apartment%', 50, 0]);
  });

  it('newest sorts by first publish', async () => {
    await feed('/v1/listings?sort=newest', h);
    expect(state.calls[0].sql).toContain('ORDER BY published_at DESC NULLS LAST, created_at DESC, id');
  });

  it.each(['type=castle', 'purpose=swap', 'min_beds=-1', 'price_min=abc', 'sort=oldest'])('refuses %s', async (qs) => {
    expect((await feed(`/v1/listings?${qs}`, h)).statusCode).toBe(422);
    expect(state.calls).toHaveLength(0);
  });
});

describe('GET /v1/listings/media bound', () => {
  it('a marked request is refused above 100 ids and served at 100', async () => {
    const h = { 'x-app-feed': '2' };
    const refused = await feed(`/v1/listings/media?ids=${ids(101)}`, h);
    expect(refused.statusCode).toBe(422);
    expect(refused.json()).toMatchObject({ data: null, error: 'invalid_input' });
    expect(state.calls).toHaveLength(0);

    expect((await feed(`/v1/listings/media?ids=${ids(100)}`, h)).statusCode).toBe(200);
    expect(state.calls).toHaveLength(1);
  });

  it('?v=2 marks the request too', async () => {
    expect((await feed(`/v1/listings/media?v=2&ids=${ids(101)}`)).statusCode).toBe(422);
  });

  it('an unmarked request keeps working up to the old feed size of 1000', async () => {
    expect((await feed(`/v1/listings/media?ids=${ids(1000)}`)).statusCode).toBe(200);
    expect((await feed(`/v1/listings/media?ids=${ids(1001)}`)).statusCode).toBe(422);
  });
});

describe('GET /v1/listings?v=3 (the keyset cursor)', () => {
  const key = (n: number) => ['2026-12-20 10:00:00.123456+00', n, '2026-12-19 09:00:00+00', `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`];
  const rowsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `row-${i}`, __k: key(i) }));

  async function withRows(rows: unknown[], url: string) {
    // The fake transaction answers every query of this call with `rows`.
    state.rows = rows;
    return feed(url);
  }

  it('asks for one row more than the page, has no OFFSET, and binds the limit', async () => {
    await feed('/v1/listings?v=3&limit=10');
    const { sql, args } = state.calls[0];
    expect(sql).toContain('LIMIT $1');
    expect(sql).not.toContain('OFFSET');
    expect(sql).toContain('jsonb_build_array(ranked_at::text, quality_score, created_at::text, id::text) AS __k');
    expect(args).toEqual([11]);
  });

  it('the x-app-feed: 3 header marks it too, and the default is 50 like v=2', async () => {
    await feed('/v1/listings', { 'x-app-feed': '3' });
    expect(state.calls[0].args).toEqual([51]);
  });

  it('ignores an offset (a cursor is the only way forward)', async () => {
    expect((await feed('/v1/listings?v=3&limit=10&offset=40')).statusCode).toBe(200);
    expect(state.calls[0].args).toEqual([11]);
  });

  it('a page of exactly `limit` rows has no next_cursor; one more row gives the last row its own', async () => {
    const exact = await withRows(rowsOf(10), '/v1/listings?v=3&limit=10');
    const exactRows = exact.json().data as Array<Record<string, unknown>>;
    expect(exactRows).toHaveLength(10);
    expect(exactRows.some((r) => 'next_cursor' in r)).toBe(false);

    const more = await withRows(rowsOf(11), '/v1/listings?v=3&limit=10');
    const page = more.json().data as Array<Record<string, unknown>>;
    expect(page).toHaveLength(10);
    expect(page.some((r) => '__k' in r)).toBe(false);
    expect(page.slice(0, 9).some((r) => 'next_cursor' in r)).toBe(false);
    expect(typeof page[9].next_cursor).toBe('string');
  });

  it('the cursor it hands out is the one it accepts, and continues strictly after that row', async () => {
    const first = await withRows(rowsOf(4), '/v1/listings?v=3&limit=3');
    const cursor = (first.json().data as Array<{ next_cursor?: string }>)[2].next_cursor!;
    state.calls = [];
    expect((await feed(`/v1/listings?v=3&limit=3&cursor=${cursor}`)).statusCode).toBe(200);
    const { sql, args } = state.calls[0];
    expect(sql).toContain('WHERE (((ranked_at < $1::timestamptz OR ranked_at IS NULL))');
    expect(args.slice(0, 4)).toEqual(key(2));
    expect(args.at(-1)).toBe(4);
  });

  it('the filters and the cursor combine, and every value is still a bound parameter', async () => {
    const first = await withRows(rowsOf(4), '/v1/listings?v=3&limit=3');
    const cursor = (first.json().data as Array<{ next_cursor?: string }>)[2].next_cursor!;
    state.calls = [];
    await feed(`/v1/listings?v=3&limit=3&purpose=rent&type=apartment&cursor=${cursor}`);
    const { sql } = state.calls[0];
    expect(sql).toMatch(/property_type::text = ANY\(\$1::text\[\]\) AND purpose::text = \$2 AND \(\(\(ranked_at/);
    expect(sql).not.toContain(cursor);
  });

  it('refuses a cursor that is not ours, is for the other sort, or is not a cursor at all, without a query', async () => {
    const first = await withRows(rowsOf(4), '/v1/listings?v=3&limit=3');
    const cursor = (first.json().data as Array<{ next_cursor?: string }>)[2].next_cursor!;
    state.calls = [];
    for (const url of [
      `/v1/listings?v=3&cursor=${cursor}&sort=newest`,
      '/v1/listings?v=3&cursor=garbage!',
      '/v1/listings?v=3&cursor=eyJzIjoicmVjb21tZW5kZWQiLCJrIjpbXX0',
      `/v1/listings?v=3&cursor=${'a'.repeat(401)}`,
    ]) {
      const res = await feed(url);
      expect(res.statusCode, url).toBe(422);
      expect(res.json()).toMatchObject({ data: null, error: 'invalid_input' });
    }
    expect(state.calls).toHaveLength(0);
  });

  it('a cursor on a v=2 request is not read (the offset feed is unchanged)', async () => {
    await feed('/v1/listings?v=2&cursor=garbage');
    expect(state.calls[0].args).toEqual([50, 0]);
    expect(state.calls[0].sql).not.toContain('__k');
  });

  it('/listings/media treats v=3 as paged (100 ids at most)', async () => {
    expect((await feed(`/v1/listings/media?v=3&ids=${ids(101)}`)).statusCode).toBe(422);
    expect((await feed(`/v1/listings/media?v=3&ids=${ids(100)}`)).statusCode).toBe(200);
  });

  it('newest pages by first publish, with its own three-column key', async () => {
    await feed('/v1/listings?v=3&limit=5&sort=newest');
    expect(state.calls[0].sql).toContain('ORDER BY published_at DESC NULLS LAST, created_at DESC, id');
    expect(state.calls[0].sql).toContain('jsonb_build_array(published_at::text, created_at::text, id::text)');
  });
});
