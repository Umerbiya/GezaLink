/**
 * PERF-001 / BUG-008: the feed's page size is a per-client contract and `/listings/media` is bounded.
 * An unmarked request (an installed build) keeps the 1000-row default; a request with `x-app-feed: 2` or
 * `?v=2` defaults to 50, is capped at 100 and an `offset` of 5,000. The database is replaced by a fake
 * transaction that records the LIMIT / OFFSET it was asked for; the route and its validation are the real ones.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

const state = vi.hoisted(() => ({ calls: [] as Array<{ sql: string; args: unknown[] }> }));

vi.mock('@Gezalink/api/rpc-core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@Gezalink/api/rpc-core')>();
  const tx = {
    $queryRawUnsafe: async (sql: string, ...args: unknown[]) => {
      state.calls.push({ sql, args });
      return [];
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
