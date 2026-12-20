/**
 * `GET /v1/listings?v=3`: the keyset cursor (`routes/v1/feed-keyset.ts`).
 *
 * The pure half (encode / decode / the predicate's shape) always runs. The half that matters, "walking the pages by cursor visits every
 * row once, in exactly the order `ORDER BY` gives", needs a database and skips itself without `DATABASE_URL`; it builds a TEMP table
 * full of the awkward cases (NULLs, ties on every leading column, microsecond timestamps that a JavaScript Date would round) and
 * never touches a real table.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';

import { keysetPage } from '../routes/v1/direct-reads.ts';
import {
  decodeFeedCursor,
  encodeFeedCursor,
  FEED_KEYS,
  FEED_ORDER_BY,
  keySelect,
  keysetPredicate,
  type FeedSort,
  type KeyValues,
} from '../routes/v1/feed-keyset.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const TS = '2026-12-20 10:00:00.123456+00';
const recommendedKey: KeyValues = [TS, 3, TS, ID];

describe('the cursor', () => {
  it.each<[FeedSort, KeyValues]>([
    ['recommended', recommendedKey],
    ['recommended', [null, 0, TS, ID]],
    ['newest', [TS, TS, ID]],
    ['newest', [null, TS, ID]],
  ])('round-trips a %s key', (sort, key) => {
    expect(decodeFeedCursor(encodeFeedCursor(sort, key), sort)).toEqual(key);
  });

  it('is URL safe and short', () => {
    const c = encodeFeedCursor('recommended', recommendedKey);
    expect(c).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(c.length).toBeLessThan(200);
  });

  it('keeps the microseconds a Date would round away', () => {
    const decoded = decodeFeedCursor(encodeFeedCursor('newest', [TS, TS, ID]), 'newest');
    expect(decoded?.[0]).toBe(TS);
    expect(new Date(TS).toISOString()).toBe('2026-12-20T10:00:00.123Z'); // the loss the text form avoids
  });

  it('is refused for the other sort', () => {
    expect(decodeFeedCursor(encodeFeedCursor('recommended', recommendedKey), 'newest')).toBeNull();
  });

  const forge = (v: unknown) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64url');
  it.each([
    ['empty', ''],
    ['not base64url', 'not a cursor!'],
    ['not json', Buffer.from('nope').toString('base64url')],
    ['too long', 'a'.repeat(401)],
    ['a bare uuid (the offset feed has no such cursor)', ID],
    ['wrong length', forge({ s: 'recommended', k: [TS, 1, ID] })],
    ['a NULL in a NOT NULL column', forge({ s: 'recommended', k: [TS, null, TS, ID] })],
    ['a NULL id', forge({ s: 'recommended', k: [TS, 1, TS, null] })],
    ['SQL in a timestamp', forge({ s: 'recommended', k: ["2026-01-01'; DROP TABLE listings;--", 1, TS, ID] })],
    ['SQL in the id', forge({ s: 'recommended', k: [TS, 1, TS, "x' OR 1=1"] })],
    ['a fractional score', forge({ s: 'recommended', k: [TS, 1.5, TS, ID] })],
    ['a string score', forge({ s: 'recommended', k: [TS, '1', TS, ID] })],
  ])('is refused when it is %s', (_name, raw) => {
    expect(decodeFeedCursor(raw, 'recommended')).toBeNull();
  });
});

describe('the predicate', () => {
  const bound = () => {
    const args: unknown[] = [];
    return { args, bind: (v: unknown) => `$${args.push(v)}` };
  };

  it('binds every value (once each) and never writes one into the SQL', () => {
    const { args, bind } = bound();
    const sql = keysetPredicate('recommended', recommendedKey, bind);
    expect(args).toEqual(recommendedKey);
    expect(sql).not.toContain(TS);
    expect(sql).not.toContain(ID);
    expect(sql).toContain('ranked_at < $1::timestamptz OR ranked_at IS NULL');
    expect(sql).toContain('id > $4::uuid');
  });

  it('after a row with no rank, only its ties go on (a NULL is the last value there is)', () => {
    const { bind } = bound();
    const sql = keysetPredicate('recommended', [null, 2, TS, ID], bind);
    expect(sql).not.toContain('ranked_at <');
    expect(sql).toContain('ranked_at IS NOT DISTINCT FROM $1::timestamptz');
  });

  it('is built from the same columns, in the same order, as the ORDER BY', () => {
    for (const sort of ['recommended', 'newest'] as const) {
      const fromKeys = FEED_KEYS[sort].map((c) => c.expr + (c.direction === 'desc' ? ' DESC' : '') + (c.nullsLast ? ' NULLS LAST' : ''));
      // `ORDER BY` leaves the ascending `id` bare and the NOT NULL columns without `NULLS LAST`; the columns and their order are the same.
      expect(FEED_ORDER_BY[sort].split(', ')).toEqual(fromKeys.map((k) => k.replace(/^(\w+) ASC$/, '$1')));
    }
  });

  it('selects the key as text for the timestamps', () => {
    expect(keySelect('recommended')).toBe('jsonb_build_array(ranked_at::text, quality_score, created_at::text, id::text) AS __k');
    expect(keySelect('newest')).toBe('jsonb_build_array(published_at::text, created_at::text, id::text) AS __k');
  });
});

describe('keysetPage', () => {
  const row = (n: number) => ({ id: `id-${n}`, __k: [TS, n, TS, `${ID.slice(0, -1)}${n}`] });

  it('the last page has no next_cursor', () => {
    const page = keysetPage([row(1), row(2)], 3, 'recommended');
    expect(page).toHaveLength(2);
    expect(page.every((r) => !('next_cursor' in r))).toBe(true);
  });

  it('exactly `limit` rows is the end too (no empty page after it)', () => {
    expect(keysetPage([row(1), row(2), row(3)], 3, 'recommended').some((r) => 'next_cursor' in r)).toBe(false);
  });

  it('a row beyond the limit gives the last row of the page the cursor, and the extra row is not returned', () => {
    const page = keysetPage([row(1), row(2), row(3), row(4)], 3, 'recommended');
    expect(page.map((r) => r.id)).toEqual(['id-1', 'id-2', 'id-3']);
    expect(page.slice(0, 2).every((r) => !('next_cursor' in r))).toBe(true);
    // the cursor is the LAST RETURNED row's key, not the extra row's
    expect(decodeFeedCursor(page[2].next_cursor as string, 'recommended')?.[1]).toBe(3);
  });

  it('never leaks the key column', () => {
    expect(keysetPage([row(1), row(2)], 1, 'recommended').every((r) => !('__k' in r))).toBe(true);
  });
});

const db = process.env.DATABASE_URL ? describe : describe.skip;

db('walking the pages by cursor (real Postgres, TEMP table)', () => {
  let client: Client;
  afterAll(async () => {
    await client?.end();
  });

  async function setup(): Promise<void> {
    client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    // Same column names and types as the part of `mobile_listings` the order reads. Few distinct values per column, so ties on every
    // leading column are the rule, and a third of the rank and publish values are NULL.
    await client.query(`
      CREATE TEMP TABLE feed_probe (
        id uuid PRIMARY KEY, ranked_at timestamptz, published_at timestamptz, quality_score smallint NOT NULL, created_at timestamptz NOT NULL
      ) ON COMMIT PRESERVE ROWS`);
    await client.query(`
      INSERT INTO feed_probe
      SELECT gen_random_uuid(),
             CASE WHEN g % 3 = 0 THEN NULL ELSE timestamptz '2026-12-01 00:00:00.000001+00' + ((g % 5) || ' hours')::interval + ((g % 7) || ' microseconds')::interval END,
             CASE WHEN g % 4 = 0 THEN NULL ELSE timestamptz '2026-11-01 00:00:00.000001+00' + ((g % 6) || ' days')::interval + ((g % 3) || ' microseconds')::interval END,
             (g % 3)::smallint,
             timestamptz '2026-10-01 00:00:00+00' + ((g % 4) || ' seconds')::interval + ((g % 5) || ' microseconds')::interval
        FROM generate_series(1, 400) g`);
  }

  async function walk(sort: FeedSort, pageSize: number): Promise<string[]> {
    const seen: string[] = [];
    let after: KeyValues | null = null;
    for (let guard = 0; guard < 1000; guard++) {
      const args: unknown[] = [];
      const bind = (v: unknown) => `$${args.push(v)}`;
      const where = after ? ` WHERE ${keysetPredicate(sort, after, bind)}` : '';
      const sql = `SELECT id::text, ${keySelect(sort)} FROM feed_probe${where} ORDER BY ${FEED_ORDER_BY[sort]} LIMIT ${bind(pageSize + 1)}`;
      const { rows } = await client.query<{ id: string; __k: KeyValues }>(sql, args as never[]);
      const page = keysetPage(rows, pageSize, sort);
      seen.push(...page.map((r) => r.id as string));
      const cursor = page[page.length - 1]?.next_cursor as string | undefined;
      if (!cursor) return seen;
      after = decodeFeedCursor(cursor, sort);
      if (!after) throw new Error('our own cursor did not decode');
    }
    throw new Error('the walk did not end');
  }

  it.each([
    ['recommended', 1],
    ['recommended', 10],
    ['recommended', 37],
    ['newest', 1],
    ['newest', 10],
    ['newest', 37],
  ] as const)('%s, %i a page: every row once, in the order ORDER BY gives', async (sort, size) => {
    if (!client) await setup();
    const { rows } = await client.query<{ id: string }>(`SELECT id::text FROM feed_probe ORDER BY ${FEED_ORDER_BY[sort]}`);
    const walked = await walk(sort, size);
    expect(new Set(walked).size).toBe(walked.length); // none twice
    expect(walked).toEqual(rows.map((r) => r.id)); // none lost, same order
  });

  it('a listing published between two pages does not move the next one (offset paging would repeat a row)', async () => {
    if (!client) await setup();
    const first = (
      await client.query<{ id: string; __k: KeyValues }>(
        `SELECT id::text, ${keySelect('recommended')} FROM feed_probe ORDER BY ${FEED_ORDER_BY.recommended} LIMIT 11`,
      )
    ).rows;
    const page1 = keysetPage(first, 10, 'recommended');
    const cursor = decodeFeedCursor(page1[9].next_cursor as string, 'recommended')!;
    // a brand new listing, ranked above everything, arrives
    await client.query(`INSERT INTO feed_probe VALUES (gen_random_uuid(), now(), now(), 100, now())`);
    const args: unknown[] = [];
    const bind = (v: unknown) => `$${args.push(v)}`;
    const next = await client.query<{ id: string }>(
      `SELECT id::text FROM feed_probe WHERE ${keysetPredicate('recommended', cursor, bind)} ORDER BY ${FEED_ORDER_BY.recommended} LIMIT 10`,
      args as never[],
    );
    const shown = new Set(page1.map((r) => r.id as string));
    expect(next.rows.some((r) => shown.has(r.id))).toBe(false);
    expect(next.rows).toHaveLength(10);
  });
});
