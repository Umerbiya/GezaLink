/**
 * The keyset cursor of `GET /v1/listings?v=3` (the Expo app's feed).
 *
 * `v=2` pages by `OFFSET`, which the view cannot seek: page 40 reads the 39 before it, and a listing published between two requests
 * shifts every later page by one (a row twice, or never). `v=3` asks for the rows AFTER the last one the client saw, by the same total
 * order the feed already sorts by, so a listing that arrives in between cannot move a page.
 *
 * Cost, measured on the real `mobile_listings` view with 100,000 active listings, page 5,000 deep: OFFSET 1,573 ms (the view's badge
 * subqueries run for every skipped row), this predicate 27 ms (the index is walked in order and the rows before the cursor are
 * filtered out, so it still grows with depth, but the select list runs for the page's rows only). A variant that makes the first
 * column an index range (one arm for `ranked_at <= cursor`, one for the NULL tail) was 7.7 ms and does not grow; it was left out until
 * a feed is deep enough to need it, because the predicate below is one expression the tests can walk against `ORDER BY`.
 *
 * The cursor carries the last row's sort values, not its id: the row may have been renewed, closed or hidden since, and a cursor
 * that pointed at it would then be lost. Timestamps travel as the text Postgres printed (`ranked_at::text`, microseconds and offset
 * included): a JavaScript `Date` keeps milliseconds, and `<` against a rounded value skips the rows between the two. Pure, so every
 * rule here is tested without a database.
 */

export type FeedSort = 'recommended' | 'newest';

interface KeyColumn {
  /** The SQL expression on `mobile_listings`. */
  expr: string;
  /** What a bound value is cast to. */
  cast: 'timestamptz' | 'int' | 'uuid';
  direction: 'asc' | 'desc';
  /** `desc NULLS LAST`: a NULL sorts after every value. (A NOT NULL column never holds one.) */
  nullsLast: boolean;
}

/** The feed's order, column by column: the same as `ORDER BY` in `buildFeedQuery` (a test pins the two). `id` makes it total. */
export const FEED_KEYS: Record<FeedSort, readonly KeyColumn[]> = {
  recommended: [
    { expr: 'ranked_at', cast: 'timestamptz', direction: 'desc', nullsLast: true },
    { expr: 'quality_score', cast: 'int', direction: 'desc', nullsLast: false },
    { expr: 'created_at', cast: 'timestamptz', direction: 'desc', nullsLast: false },
    { expr: 'id', cast: 'uuid', direction: 'asc', nullsLast: false },
  ],
  newest: [
    { expr: 'published_at', cast: 'timestamptz', direction: 'desc', nullsLast: true },
    { expr: 'created_at', cast: 'timestamptz', direction: 'desc', nullsLast: false },
    { expr: 'id', cast: 'uuid', direction: 'asc', nullsLast: false },
  ],
};

export const FEED_ORDER_BY: Record<FeedSort, string> = {
  recommended: 'ranked_at DESC NULLS LAST, quality_score DESC, created_at DESC, id',
  newest: 'published_at DESC NULLS LAST, created_at DESC, id',
};

/** The one column that holds the last row's key as an array of text, read back to build the next cursor. */
export const KEY_COLUMN = '__k';

export function keySelect(sort: FeedSort): string {
  const parts = FEED_KEYS[sort].map((c) => (c.cast === 'int' ? c.expr : `${c.expr}::text`));
  return `jsonb_build_array(${parts.join(', ')}) AS ${KEY_COLUMN}`;
}

/** What a cursor holds: one value per key column, `null` only where the column may be NULL. */
export type KeyValues = Array<string | number | null>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** What `timestamptz::text` prints: `2026-12-20 10:00:00.123456+00` (or `+03:00`); `T` and `Z` are accepted too. */
const TIMESTAMPTZ = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)$/;
export const MAX_FEED_CURSOR_LENGTH = 400;

function valid(column: KeyColumn, value: unknown): boolean {
  if (value === null) return column.nullsLast;
  if (column.cast === 'int') return typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) < 2 ** 31;
  if (typeof value !== 'string') return false;
  return column.cast === 'uuid' ? UUID.test(value) : TIMESTAMPTZ.test(value);
}

export function encodeFeedCursor(sort: FeedSort, key: KeyValues): string {
  return Buffer.from(JSON.stringify({ s: sort, k: key }), 'utf8').toString('base64url');
}

/** The key a cursor holds, or `null` when it is not ours, is for the other sort, or is malformed. Never throws. */
export function decodeFeedCursor(raw: string, sort: FeedSort): KeyValues | null {
  if (raw.length === 0 || raw.length > MAX_FEED_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { s?: unknown; k?: unknown };
    const columns = FEED_KEYS[sort];
    if (v.s !== sort || !Array.isArray(v.k) || v.k.length !== columns.length) return null;
    return v.k.every((value, i) => valid(columns[i], value)) ? (v.k as KeyValues) : null;
  } catch {
    return null;
  }
}

/**
 * `WHERE` for "every row after `key` in the feed's order", as one OR of ANDs: row `i` is after the key when all columns before `i` tie
 * and column `i` is strictly later. NULLs are handled where the order puts them (last), and a tie on a nullable column is
 * `IS NOT DISTINCT FROM`, because `NULL = NULL` is not true. `bind` pushes a value and returns its `$n`.
 */
export function keysetPredicate(sort: FeedSort, key: KeyValues, bind: (value: unknown) => string): string {
  const columns = FEED_KEYS[sort];
  const ref = columns.map((c, i) => `${bind(key[i])}::${c.cast}`);
  const terms: string[] = [];
  for (let i = 0; i < columns.length; i++) {
    const c = columns[i];
    const v = key[i];
    let later: string;
    if (c.nullsLast) {
      // A NULL is the last value there is: nothing is after it, and its ties go on to the next column.
      later = v === null ? '' : `(${c.expr} < ${ref[i]} OR ${c.expr} IS NULL)`;
    } else {
      later = `${c.expr} ${c.direction === 'desc' ? '<' : '>'} ${ref[i]}`;
    }
    if (!later) continue;
    const ties = columns.slice(0, i).map((p, j) => (p.nullsLast ? `${p.expr} IS NOT DISTINCT FROM ${ref[j]}` : `${p.expr} = ${ref[j]}`));
    terms.push(`(${[...ties, later].join(' AND ')})`);
  }
  return `(${terms.join(' OR ')})`;
}
