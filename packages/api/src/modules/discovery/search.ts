/**
 * The smart search (flag `v2_smart_search`; docs/architecture/search.md): what the portal and the app both call.
 *
 * The order of work for one request:
 *   1. `applyInterpretation` (`@Gezalink/core-sdk/search`) reads beds, price, type and purpose out of the text into the filters the
 *      person left unset; what is left is the text.
 *   2. `_search_rewrite` corrects each word against the vocabulary of live listings and place names ("boel" → "bole").
 *   3. `_listing_search` filters `mobile_listings` (visibility, blurred coordinates and badges are the view's), matches the words,
 *      scores and orders. Every word must match; when that finds nothing and there are several words, any word may match and the
 *      answer says it was relaxed.
 *   4. Page 1 also carries the Premium strip: Premium candidates under the very same filters, rotated (`pickPremium`), and left out of
 *      the organic pages through the cursor, exactly as the legacy search does.
 *
 * `SearchEngine` is the seam: `PostgresSearchEngine` is the only implementation. Everything here takes the client it reads through
 * (`SearchDb`): the caller's `withUser` transaction in apps/api, the service-role client in the portal, the rollback harness in tests.
 * The functions are SECURITY DEFINER and guest-callable, so the answer does not depend on which of those it is.
 */

import { parseListingReference } from '@Gezalink/core-sdk/listing-reference';
import {
  applyInterpretation,
  SEARCH_LIMITS,
  type InterpretedTerm,
  type SearchBounds,
  type SearchQuery,
} from '@Gezalink/core-sdk/search';

import { pickPremium } from './ranking';

/** The one capability the search needs of a client. A Prisma client, a transaction and `withUser`'s `tx` all have it. */
export type SearchDb = { $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T> };

/** What a page of the search answers, before the caller turns ids into cards. */
export interface SmartSearchPage {
  /** The organic results of this page, in order. Never a listing of `premiumIds`. */
  ids: string[];
  /** The Premium strip: page 1 only, every filter matched, rotated hourly. */
  premiumIds: string[];
  /** Every match, the strip included. */
  total: number;
  nextCursor: string | null;
  /** What the text was read as: the filters it set and the words searched. */
  interpretation: SearchInterpretation;
}

export interface SearchInterpretation {
  /** The filters read out of the text (only those the person had not set). */
  terms: InterpretedTerm[];
  /** The words searched, after correction. */
  words: { input: string; term: string }[];
  /** Every word could not match at once, so listings matching any of them are shown. */
  relaxed: boolean;
  /** The search as it ran (the text's filters applied, `q` the words left). */
  query: SearchQuery;
}

export interface SearchEngine {
  rewrite(db: SearchDb, text: string): Promise<{ input: string; term: string }[]>;
  page(db: SearchDb, params: SqlSearchParams, limit: number, offset: number): Promise<{ ids: string[]; total: number }>;
  count(db: SearchDb, params: SqlSearchParams): Promise<number>;
}

/** The jsonb `_listing_search` reads (see the migration's section 5). */
export type SqlSearchParams = Record<string, unknown>;

export function toSqlParams(
  query: SearchQuery,
  words: readonly string[],
  extra: { match?: 'all' | 'any'; boost?: 'premium' | 'featured'; exclude?: readonly string[]; activatedAfter?: Date } = {},
): SqlSearchParams {
  const p: SqlSearchParams = {};
  if (words.length) p.terms = words;
  if (extra.match === 'any') p.match = 'any';
  if (query.purpose) p.purpose = query.purpose;
  if (query.property_type?.length) p.types = query.property_type;
  for (const key of [
    'city_id', 'sub_city_id', 'neighborhood', 'min_price', 'max_price', 'bedrooms', 'bathrooms', 'min_bedrooms', 'min_bathrooms',
    'min_area', 'max_area',
  ] as const) {
    const v = query[key];
    if (v != null && v !== '') p[key] = v;
  }
  for (const key of [
    'has_parking', 'has_generator', 'has_water_tank', 'has_elevator', 'has_security_guard', 'has_balcony_terrace', 'is_furnished',
    'verified_only',
  ] as const) {
    if (query[key]) p[key] = true;
  }
  if (query.bbox) p.bbox = { s: query.bbox.sw.lat, w: query.bbox.sw.lng, n: query.bbox.ne.lat, e: query.bbox.ne.lng };
  if (query.sort && query.sort !== 'relevance') p.sort = query.sort;
  if (extra.boost) p.boost = extra.boost;
  if (extra.exclude?.length) p.exclude = extra.exclude;
  if (extra.activatedAfter) p.activated_after = extra.activatedAfter.toISOString();
  return p;
}

export const PostgresSearchEngine: SearchEngine = {
  async rewrite(db, text) {
    if (!text.trim()) return [];
    return db.$queryRawUnsafe<{ input: string; term: string }[]>(
      `SELECT input, term FROM public._search_rewrite($1)`,
      text.slice(0, SEARCH_LIMITS.queryMaxLength),
    );
  },
  async page(db, params, limit, offset) {
    const rows = await db.$queryRawUnsafe<{ id: string; total: bigint | number }[]>(
      `SELECT id::text AS id, total FROM public._listing_search($1::jsonb, $2::int, $3::int)`,
      JSON.stringify(params),
      limit,
      offset,
    );
    if (rows.length > 0) return { ids: rows.map((r) => r.id), total: Number(rows[0]!.total) };
    // A page past the end has no rows to carry the window count; ask for it.
    return { ids: [], total: offset > 0 ? await PostgresSearchEngine.count(db, params) : 0 };
  },
  async count(db, params) {
    const rows = await db.$queryRawUnsafe<{ n: bigint | number }[]>(`SELECT public._listing_search_count($1::jsonb) AS n`, JSON.stringify(params));
    return Number(rows[0]?.n ?? 0);
  },
};

// ---------------------------------------------------------------------------------------------------------------------------------
// The cursor: an offset (the smart search's order is a score, which a keyset cannot seek), the strip's ids and the relaxed mode, so
// page N+1 is the same search page 1 was.
// ---------------------------------------------------------------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SmartCursor {
  offset: number;
  exclude: string[];
  relaxed: boolean;
}

export function encodeSmartCursor(c: SmartCursor): string {
  return Buffer.from(JSON.stringify({ v: 2, o: c.offset, x: c.exclude, r: c.relaxed ? 1 : 0 }), 'utf8').toString('base64url');
}

/** `null` for a cursor that is not a smart-search cursor (the legacy one included): the caller then answers "the end". */
export function decodeSmartCursor(raw: string): SmartCursor | null {
  if (raw.length > 800) return null;
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { v?: unknown; o?: unknown; x?: unknown; r?: unknown };
    if (v.v !== 2 || typeof v.o !== 'number' || !Number.isInteger(v.o) || v.o < 0 || v.o > SEARCH_LIMITS.maxOffset) return null;
    if (!Array.isArray(v.x) || v.x.length > 10 || !v.x.every((id) => typeof id === 'string' && UUID.test(id))) return null;
    return { offset: v.o, exclude: v.x as string[], relaxed: v.r === 1 };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The search
// ---------------------------------------------------------------------------------------------------------------------------------

/**
 * `system_configuration.premium_slots_per_page` (`_cfg`, guest-callable). Not caught: inside a transaction a failed statement has already
 * aborted it, so a fallback here would only move the error to the next statement.
 */
async function premiumSlots(db: SearchDb): Promise<number> {
  const rows = await db.$queryRawUnsafe<{ n: number }[]>(`SELECT public._cfg('premium_slots_per_page')::integer AS n`);
  return rows[0]?.n ?? 3;
}

/** The Premium candidates the legacy search considers at most (`MAX_PREMIUM_CANDIDATES`). */
const PREMIUM_CANDIDATES = 200;

/** Step 1 and 2: the search a query means, and the words it matches. */
export async function interpretQuery(
  db: SearchDb,
  query: SearchQuery,
  engine: SearchEngine = PostgresSearchEngine,
): Promise<{ query: SearchQuery; terms: InterpretedTerm[]; words: { input: string; term: string }[] }> {
  const { query: effective, terms } = applyInterpretation(query);
  const words = effective.q ? await engine.rewrite(db, effective.q) : [];
  return { query: effective, terms, words };
}

export interface SmartSearchOptions {
  cursor?: string;
  now?: Date;
  pageSize?: number;
  /** Leave the Premium strip out (the map, a count, a "similar listings" rail). */
  noPremium?: boolean;
  engine?: SearchEngine;
}

/** The discoverable listing a typed property reference names (none when it is hidden or does not exist). */
async function idsOfReference(db: SearchDb, reference: string): Promise<string[]> {
  const rows = await db.$queryRawUnsafe<{ id: string }[]>(`SELECT id::text AS id FROM public.mobile_listings WHERE reference_number = $1`, reference);
  return rows.map((r) => r.id);
}

/** What a reference search was read as: no chips and no words. */
const asReference = (query: SearchQuery): SearchInterpretation => ({ terms: [], words: [], relaxed: false, query });

export async function smartSearchPage(db: SearchDb, query: SearchQuery, opts: SmartSearchOptions = {}): Promise<SmartSearchPage> {
  const reference = parseListingReference(query.q);
  if (reference) {
    const ids = opts.cursor ? [] : await idsOfReference(db, reference);
    return { ids, premiumIds: [], total: ids.length, nextCursor: null, interpretation: asReference(query) };
  }

  const engine = opts.engine ?? PostgresSearchEngine;
  const pageSize = Math.min(Math.max(opts.pageSize ?? SEARCH_LIMITS.pageSize, 1), 100);
  const now = opts.now ?? new Date();
  const { query: effective, terms, words } = await interpretQuery(db, query, engine);
  const wordTerms = words.map((w) => w.term);
  const interpretation = (relaxed: boolean): SearchInterpretation => ({ terms, words, relaxed, query: effective });

  const cursor = opts.cursor ? decodeSmartCursor(opts.cursor) : { offset: 0, exclude: [] as string[], relaxed: false };
  if (!cursor) return { ids: [], premiumIds: [], total: 0, nextCursor: null, interpretation: interpretation(false) };
  const first = !opts.cursor;

  // Every word, or (when that is nothing and there were several) any of them. Later pages keep page 1's choice.
  let relaxed = cursor.relaxed;
  if (first && wordTerms.length > 1) {
    const strict = await engine.count(db, toSqlParams(effective, wordTerms));
    relaxed = strict === 0;
  }
  const match = relaxed ? 'any' : 'all';

  let stripIds = cursor.exclude;
  if (first && !opts.noPremium) {
    const [slots, candidates] = await Promise.all([
      premiumSlots(db),
      engine.page(db, toSqlParams(effective, wordTerms, { match, boost: 'premium' }), PREMIUM_CANDIDATES, 0),
    ]);
    // The ring is seeded by the filters (as the legacy strip is), so the same search shows the same strip all hour.
    const ring = [...candidates.ids].sort().map((id) => ({ id }));
    stripIds = pickPremium(ring, { filters: { ...effective }, slots, now }).map((c) => c.id);
  }

  const organic = await engine.page(
    db,
    toSqlParams(effective, wordTerms, { match, exclude: stripIds }),
    pageSize + 1,
    cursor.offset,
  );
  const hasMore = organic.ids.length > pageSize && cursor.offset + pageSize < SEARCH_LIMITS.maxOffset;
  const ids = organic.ids.slice(0, pageSize);
  return {
    ids,
    premiumIds: first ? stripIds : [],
    total: organic.total + stripIds.length,
    nextCursor: hasMore ? encodeSmartCursor({ offset: cursor.offset + pageSize, exclude: stripIds, relaxed }) : null,
    interpretation: interpretation(relaxed),
  };
}

export interface SmartCountOptions {
  engine?: SearchEngine;
  /** Only listings that went live after this (a saved-search alert). */
  activatedAfter?: Date;
  /** Every word must match, never relaxed to any word (an alert must not fire on a looser search than the one saved). */
  strict?: boolean;
}

/** How many listings `query` matches (the filter sheet's "Show 132 homes"), read exactly as the search reads it. */
export async function smartCount(db: SearchDb, query: SearchQuery, opts: SmartCountOptions = {}): Promise<number> {
  const reference = parseListingReference(query.q);
  if (reference) {
    // An alert is for listings that went live after a date; a reference names one the person already knows.
    return opts.activatedAfter ? 0 : (await idsOfReference(db, reference)).length;
  }
  const engine = opts.engine ?? PostgresSearchEngine;
  const { query: effective, words } = await interpretQuery(db, query, engine);
  const wordTerms = words.map((w) => w.term);
  const extra = { activatedAfter: opts.activatedAfter };
  const all = await engine.count(db, toSqlParams(effective, wordTerms, extra));
  if (all > 0 || wordTerms.length < 2 || opts.strict) return all;
  return engine.count(db, toSqlParams(effective, wordTerms, { ...extra, match: 'any' }));
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The map
// ---------------------------------------------------------------------------------------------------------------------------------

export interface MapPinRow {
  id: string;
  /** The coordinates the map may draw: the true pin only when the lister allowed it (`show_map`), else the view's blurred one. */
  lat: number;
  lng: number;
  price: string;
  purpose: string;
  property_type: string;
  title: string;
  show_map: boolean;
  image: string | null;
}

export interface SmartMapResult {
  pins: MapPinRow[];
  /** The listings in the viewport, in the search's order (pins and cards are the same set). */
  ids: string[];
  total: number;
  interpretation: SearchInterpretation;
}

/** The listings in `bounds` (tested against the blurred coordinates), up to `SEARCH_LIMITS.mapPinCap`, with their pins. */
export async function smartMap(
  db: SearchDb,
  query: SearchQuery,
  bounds: SearchBounds,
  engine: SearchEngine = PostgresSearchEngine,
): Promise<SmartMapResult> {
  const reference = parseListingReference(query.q);
  if (reference) {
    const ids = await idsOfReference(db, reference);
    return { pins: ids.length ? await loadPins(db, ids) : [], ids, total: ids.length, interpretation: asReference(query) };
  }
  const { query: effective, terms, words } = await interpretQuery(db, { ...query, bbox: bounds }, engine);
  const wordTerms = words.map((w) => w.term);
  let relaxed = false;
  let page = await engine.page(db, toSqlParams(effective, wordTerms), SEARCH_LIMITS.mapPinCap, 0);
  if (page.total === 0 && wordTerms.length > 1) {
    relaxed = true;
    page = await engine.page(db, toSqlParams(effective, wordTerms, { match: 'any' }), SEARCH_LIMITS.mapPinCap, 0);
  }
  const pins = page.ids.length ? await loadPins(db, page.ids) : [];
  return { pins, ids: page.ids, total: page.total, interpretation: { terms, words, relaxed, query: effective } };
}

/** The pins of `ids`, in that order, read from `mobile_listings` so a coordinate is the one the view lets out. */
export async function loadPins(db: SearchDb, ids: readonly string[]): Promise<MapPinRow[]> {
  const rows = await db.$queryRawUnsafe<
    { id: string; lat: number | null; lng: number | null; price: unknown; purpose: string; property_type: string; title: string; show_map: boolean | null; image: string | null }[]
  >(
    `SELECT m.id::text AS id, m.lat, m.lng, m.price, m.purpose::text AS purpose, m.property_type::text AS property_type, m.title,
            m.show_map,
            (SELECT mm.storage_url FROM public.mobile_listing_media mm
              WHERE mm.listing_id = m.id AND mm.media_type = 'image' ORDER BY mm.is_primary DESC, mm.sort_order LIMIT 1) AS image
       FROM public.mobile_listings m
      WHERE m.id = ANY($1::uuid[]) AND m.lat IS NOT NULL AND m.lng IS NOT NULL`,
    ids as string[],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    if (!r || r.lat == null || r.lng == null) return [];
    return [{
      id: r.id,
      lat: Number(r.lat),
      lng: Number(r.lng),
      price: String(r.price),
      purpose: r.purpose,
      property_type: r.property_type,
      title: r.title,
      show_map: r.show_map === true,
      image: r.image,
    }];
  });
}
