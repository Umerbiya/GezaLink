import 'server-only';
import { prisma } from '@Gezalink/database';
import { Prisma } from '@Gezalink/database';
import { unstable_cache } from 'next/cache';
import { checkRateLimit, getSearchApiLimit } from './rate-limit';
import { sanitizeText } from '../sanitize';
import { logger } from '../logger';
import { LISTING_DISCOVERABLE } from '../listing-visibility';
import { loadCardBadges, NO_BADGES, type CardBadges } from './listing-badges';
import * as Sentry from '@sentry/nextjs';
import { getErrorName, getErrorStack } from '../errors';
import {
  decodeCursor,
  DEFAULT_SORT,
  encodeCursor,
  liveBoost,
  MAX_PREMIUM_CANDIDATES,
  organicOrderBy,
  pickFeatured,
  pickPremium,
  type FeaturedScope,
} from '../modules/discovery';
import { smartCount, smartSearchPage, type SearchInterpretation } from '../modules/discovery/search';
import { suggest as runSuggest } from '../modules/discovery/suggest';
import { isEnabled } from '../modules/admin/flags';
import { parseListingReference } from '@Gezalink/core-sdk/listing-reference';
import { clampPageSize, searchQueryToParams, type SearchQuery } from '@Gezalink/core-sdk/search';

// ============================================================================
// TYPES
// ============================================================================

export type SearchPropertyType = 'house' | 'apartment' | 'condo' | 'commercial' | 'land';
export type SearchPurpose = 'sale' | 'rent';
export type SearchSort = 'newest' | 'price_asc' | 'price_desc' | 'relevance';

export interface SearchFilters {
  q?: string;
  property_type?: SearchPropertyType[];
  purpose?: SearchPurpose;
  sub_city_id?: string;
  /** S6.6: every sub-city of one city. The landing pages ask for it; the search contract and the app have no such filter. */
  city_id?: string;
  min_price?: number;
  max_price?: number;
  bedrooms?: number;  // 4 means "4+"
  bathrooms?: number; // 3 means "3+"
  min_area?: number;
  max_area?: number;
  // Amenities
  has_parking?: boolean;
  has_generator?: boolean;
  has_water_tank?: boolean;
  has_elevator?: boolean;
  has_security_guard?: boolean;
  has_balcony_terrace?: boolean;
  // Other
  is_furnished?: boolean;
  sort?: SearchSort;
  // Smart search only (flag `v2_smart_search`; `buildWhere` ignores them, and the UI offers them only with the flag on).
  /** Search the words as written: do not read beds, price or type out of the text. */
  literal?: boolean;
  /** A neighborhood inside `sub_city_id`, as listers name it ("Edna Mall"). */
  neighborhood?: string;
  /** At least this many bedrooms / bathrooms (the app's control, and "2+ bed" in the text). */
  min_bedrooms?: number;
  min_bathrooms?: number;
  /** Only listers with a Verified Owner or Verified Agency badge. */
  verified_only?: boolean;
}

export interface SearchListingResult {
  id: string;
  reference_number: string;
  title: string;
  price: string;
  property_type: string;
  purpose: string;
  // Owner-flagged "open to offers" (card "Open to offers" affordance / parity).
  is_negotiable: boolean;
  // Renewal clock — drives the card freshness label, never activation/creation age (G7).
  last_renewed_at: string | null;
  /** Trust badges a moderator granted the lister (D17, S3.4): `verified_owner`, `verified_agency`. Derived, never stored. */
  trust_badges: string[];
  /** The listing's own badges: `under_offer`, `price_reduced` (`premium` / `featured` with boosts, S4.5). */
  listing_badges: string[];
  sub_city: { id: string; name: string };
  // City name for the "subcity, city" location line (L2); search only selects it here.
  city_name: string;
  primary_image_url: string | null;
  /** Up to 6 image keys (cover first) powering the card's swipeable carousel (L3). */
  image_urls: string[];
  image_count: number;
  bedrooms: number;
  bathrooms: number;
  kitchens: number | null;
  area_sqm: string | null;
  is_furnished: boolean;
  activated_at: string | null;
  status: string;
}

export interface SearchResult {
  /** The organic results of this page, in the order the sort says. Never contains a listing of `premium`. */
  items: SearchListingResult[];
  /** The Premium strip (first page only; empty on every later page): filter-matched, rotated hourly, shown with a "Premium" label (R2). */
  premium: SearchListingResult[];
  nextCursor: string | null;
  /** Every listing that matches, the Premium ones included: `premium` plus all organic pages is `total`. */
  total: number;
  /** Smart search only: what the text was read as (the banner's chips), and the search as it ran in URL form. */
  interpretation?: SearchResultInterpretation;
}

export interface SearchResultInterpretation {
  terms: SearchInterpretation['terms'];
  words: SearchInterpretation['words'];
  relaxed: boolean;
  params: Record<string, string>;
}

// ============================================================================
// SELECT SHAPE
// ============================================================================

export const SEARCH_SELECT = {
  id: true,
  reference_number: true,
  title: true,
  price: true,
  property_type: true,
  purpose: true,
  is_negotiable: true,
  last_renewed_at: true,
  activated_at: true,
  ranked_at: true,
  status: true,
  sub_city: { select: { id: true, name: true, city: { select: { name: true } } } },
  media: {
    where: { media_type: 'image' as const, pending_revision_id: null }, // images only — never a video row, never a photo awaiting review (R3.5)
    select: { watermarked_url: true },
    orderBy: { created_at: 'asc' as const },
    take: 6, // cover + up to 5 more for the card carousel (L3)
  },
  // No `_count: { media }` here (S7.2): Prisma joins it as a count of EVERY listing's media before the sort and the limit, which
  // turned a 25-row page into a scan of the whole media table. `image_count` comes from `loadMediaCounts`, over the page's ids.
  property_metadata: {
    select: {
      bedrooms: true,
      bathrooms: true,
      kitchens: true,
      area_sqm: true,
      is_furnished: true,
    },
  },
} satisfies Prisma.ListingSelect;

type RawSearchListing = Prisma.ListingGetPayload<{ select: typeof SEARCH_SELECT }>;

export function serialize(raw: RawSearchListing, badges: CardBadges = NO_BADGES, mediaCount: number = raw.media.length): SearchListingResult {
  return {
    id: raw.id,
    reference_number: raw.reference_number,
    title: raw.title,
    price: raw.price.toString(),
    property_type: raw.property_type,
    purpose: raw.purpose,
    is_negotiable: raw.is_negotiable,
    last_renewed_at: raw.last_renewed_at?.toISOString() ?? null,
    trust_badges: badges.trust,
    listing_badges: badges.listing,
    sub_city: { id: raw.sub_city.id, name: raw.sub_city.name },
    city_name: raw.sub_city.city.name,
    primary_image_url: raw.media[0]?.watermarked_url ?? null,
    image_urls: raw.media.map((m) => m.watermarked_url).filter((u): u is string => Boolean(u)),
    image_count: mediaCount,
    bedrooms: raw.property_metadata?.bedrooms ?? 0,
    bathrooms: raw.property_metadata?.bathrooms ?? 0,
    kitchens: raw.property_metadata?.kitchens ?? null,
    area_sqm: raw.property_metadata?.area_sqm?.toString() ?? null,
    is_furnished: raw.property_metadata?.is_furnished ?? false,
    activated_at: raw.activated_at?.toISOString() ?? null,
    status: raw.status,
  };
}

/** Every media row of each listing on a page of cards (what `image_count` says): one grouped read over the page's ids. */
export async function loadMediaCounts(ids: readonly string[], db: Pick<SearchDb, '$queryRaw'> = prisma): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (ids.length === 0) return out;
  const rows = await db.$queryRaw<{ id: string; n: number }[]>`
    SELECT listing_id::text AS id, count(*)::integer AS n FROM public.listing_media WHERE listing_id = ANY(${ids as string[]}::uuid[]) AND pending_revision_id IS NULL GROUP BY listing_id`;
  for (const r of rows) out.set(r.id, Number(r.n));
  return out;
}

/** A page of card rows as the cards: the badges and the media counts in two reads over the page's ids, run together. */
export async function serializeCards<T extends RawSearchListing>(rows: readonly T[], db: Pick<SearchDb, '$queryRaw'> = prisma): Promise<SearchListingResult[]> {
  const ids = rows.map((r) => r.id);
  const [badges, counts] = await Promise.all([loadCardBadges(ids, db), loadMediaCounts(ids, db)]);
  return rows.map((r) => serialize(r, badges.get(r.id), counts.get(r.id) ?? 0));
}

// ============================================================================
// BUILD WHERE CLAUSE
// ============================================================================

export function buildWhere(filters: SearchFilters): Prisma.ListingWhereInput {
  const where: Prisma.ListingWhereInput = {
    ...LISTING_DISCOVERABLE,
  };

  // A property reference asks for one listing: the other filters are not applied, and a hidden listing is still not found.
  const reference = parseListingReference(filters.q);
  if (reference) return { ...where, reference_number: reference };

  if (filters.purpose) {
    where.purpose = filters.purpose;
  }

  if (filters.property_type && filters.property_type.length > 0) {
    where.property_type = { in: filters.property_type };
  }

  if (filters.sub_city_id) {
    where.sub_city_id = filters.sub_city_id;
  }

  if (filters.city_id) {
    where.sub_city = { city_id: filters.city_id };
  }

  if (filters.min_price !== undefined || filters.max_price !== undefined) {
    where.price = {
      ...(filters.min_price !== undefined && { gte: filters.min_price }),
      ...(filters.max_price !== undefined && { lte: filters.max_price }),
    };
  }

  // Free-text search. Mirrors mobile `services/listings.ts:30-33`, which matches
  // title + subcity + city + type — web previously only matched title+description
  // (L12), so "Bole" or "apartment" returned nothing. `property_type` is an enum,
  // so it can't take an ILIKE `contains`; instead we match the query against the
  // known type values and filter by `in`.
  if (filters.q) {
    const q = filters.q.trim();
    const qLower = q.toLowerCase();
    const TYPE_VALUES = ['house', 'apartment', 'condo', 'commercial', 'land'] as const;
    const typeMatches = TYPE_VALUES.filter((t) => t.includes(qLower));
    where.OR = [
      { title: { contains: q, mode: 'insensitive' } },
      { description: { contains: q, mode: 'insensitive' } },
      { sub_city: { name: { contains: q, mode: 'insensitive' } } },
      { sub_city: { city: { name: { contains: q, mode: 'insensitive' } } } },
      ...(typeMatches.length > 0 ? [{ property_type: { in: [...typeMatches] } }] : []),
    ];
  }

  // PropertyMetadata filters
  const metaFilters: Prisma.PropertyMetadataWhereInput = {};
  let hasMetaFilter = false;

  if (filters.bedrooms !== undefined) {
    metaFilters.bedrooms =
      filters.bedrooms >= 4 ? { gte: 4 } : filters.bedrooms;
    hasMetaFilter = true;
  }
  if (filters.bathrooms !== undefined) {
    metaFilters.bathrooms =
      filters.bathrooms >= 3 ? { gte: 3 } : filters.bathrooms;
    hasMetaFilter = true;
  }
  if (filters.min_area !== undefined || filters.max_area !== undefined) {
    metaFilters.area_sqm = {
      ...(filters.min_area !== undefined && { gte: filters.min_area }),
      ...(filters.max_area !== undefined && { lte: filters.max_area }),
    };
    hasMetaFilter = true;
  }
  if (filters.is_furnished !== undefined) {
    metaFilters.is_furnished = filters.is_furnished;
    hasMetaFilter = true;
  }
  if (filters.has_parking) { metaFilters.has_parking = true; hasMetaFilter = true; }
  if (filters.has_generator) { metaFilters.has_generator = true; hasMetaFilter = true; }
  if (filters.has_water_tank) { metaFilters.has_water_tank = true; hasMetaFilter = true; }
  if (filters.has_elevator) { metaFilters.has_elevator = true; hasMetaFilter = true; }
  if (filters.has_security_guard) { metaFilters.has_security_guard = true; hasMetaFilter = true; }
  if (filters.has_balcony_terrace) { metaFilters.has_balcony_terrace = true; hasMetaFilter = true; }

  if (hasMetaFilter) {
    where.property_metadata = metaFilters;
  }

  return where;
}

// ============================================================================
// BUILD ORDER BY
// ============================================================================
// Recommended (`relevance`, the default): ranked_at, then quality. Newest: published_at. Price sorts ignore boosts. See modules/discovery/ranking.ts.

export function buildOrderBy(
  sort: SearchSort = DEFAULT_SORT
): Prisma.ListingOrderByWithRelationInput[] {
  return organicOrderBy(sort);
}

// ============================================================================
// MAIN SEARCH FUNCTION
// ============================================================================

const PAGE_SIZE = 24;

/** `system_configuration.premium_slots_per_page` (`_cfg`): the places in the Premium strip. A failed read is the default, never an empty strip. */
async function premiumSlots(db: Pick<SearchDb, '$queryRaw'> = prisma): Promise<number> {
  try {
    const rows = await db.$queryRaw<{ n: number }[]>`SELECT public._cfg('premium_slots_per_page')::integer AS n`;
    return rows[0]?.n ?? 3;
  } catch (err: unknown) {
    logger.warn({ action: 'premiumSlots', error_type: getErrorName(err) });
    return 3;
  }
}

/** `system_configuration.featured_slots_per_city`: the places in a city's Featured carousel. */
async function featuredSlots(db: Pick<SearchDb, '$queryRaw'> = prisma): Promise<number> {
  try {
    const rows = await db.$queryRaw<{ n: number }[]>`SELECT public._cfg('featured_slots_per_city')::integer AS n`;
    return rows[0]?.n ?? 4;
  } catch (err: unknown) {
    logger.warn({ action: 'featuredSlots', error_type: getErrorName(err) });
    return 4;
  }
}

/** What the search reads through: the service-role client in production, a rolled-back transaction in the tests. */
export type SearchDb = Pick<typeof prisma, 'listing' | '$queryRaw'>;

/**
 * The search itself, without the rate limit, the sanitising and the tracing around it. `now` is the moment the rotation and "live" are
 * read at. Page 1 (no cursor) carries the Premium strip; every later page is organic only and leaves out the ids the cursor carries.
 */
export async function runSearch(
  db: SearchDb,
  filters: SearchFilters,
  cursor?: string,
  now: Date = new Date(),
  pageSize: number = PAGE_SIZE,
): Promise<SearchResult> {
  const size = clampPageSize(pageSize, PAGE_SIZE);
  const sort = filters.sort ?? DEFAULT_SORT;
  const orderBy = buildOrderBy(sort);
  const whereNormal = buildWhere(filters);

  // A cursor that is not ours is the end of the list, not an error the visitor can act on.
  const page = cursor ? decodeCursor(cursor) : { after: null, exclude: [] as string[] };
  if (!page) return { items: [], premium: [], nextCursor: null, total: 0 };

  // The Premium strip is the first page only. Its candidates come from the very same `where` as the organic results, so a
  // Premium listing that does not match every filter can never be in it; the cursor then carries the strip's ids so every
  // later page leaves out exactly the listings page 1 showed.
  let stripIds = page.exclude;
  let premiumRows: RawSearchListing[] = [];
  if (!cursor) {
    const [slots, candidates] = await Promise.all([
      premiumSlots(db),
      db.listing.findMany({
        where: { AND: [whereNormal, liveBoost('premium', now)] },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: MAX_PREMIUM_CANDIDATES,
      }),
    ]);
    const picked = pickPremium(candidates, { filters: { ...filters }, slots, now }).map((c) => c.id);
    stripIds = picked;
    if (picked.length > 0) {
      const rows = await db.listing.findMany({ where: { id: { in: picked } }, select: SEARCH_SELECT });
      const byId = new Map(rows.map((r) => [r.id, r]));
      premiumRows = picked.flatMap((id) => byId.get(id) ?? []);
    }
  }

  const organicWhere: Prisma.ListingWhereInput = stripIds.length > 0 ? { AND: [whereNormal, { id: { notIn: stripIds } }] } : whereNormal;
  const [organicRows, total] = await Promise.all([
    db.listing.findMany({
      where: organicWhere,
      select: SEARCH_SELECT,
      orderBy,
      take: size + 1,
      ...(page.after ? { cursor: { id: page.after }, skip: 1 } : {}),
    }),
    db.listing.count({ where: whereNormal }),
  ]);

  const hasMore = organicRows.length > size;
  const pageItems = hasMore ? organicRows.slice(0, size) : organicRows;
  const cards = await serializeCards([...premiumRows, ...pageItems], db);
  return {
    items: cards.slice(premiumRows.length),
    premium: cards.slice(0, premiumRows.length),
    nextCursor: hasMore ? encodeCursor({ after: pageItems[pageItems.length - 1].id, exclude: stripIds }) : null,
    total,
  };
}

// ============================================================================
// SMART SEARCH (flag `v2_smart_search`; docs/architecture/search.md)
// ============================================================================

/**
 * Is the smart search on? Asked as a guest, as apps/api asks it for a public endpoint, so the web and the app flip together. A failed read
 * is off (the legacy search is the safe answer).
 */
export async function smartSearchOn(): Promise<boolean> {
  try {
    return await isEnabled('v2_smart_search', null);
  } catch {
    return false;
  }
}

export function toInterpretationResult(i: SearchInterpretation): SearchResultInterpretation {
  return { terms: i.terms, words: i.words, relaxed: i.relaxed, params: searchQueryToParams(i.query) };
}

/** Cards for `ids`, in that order, through the same select and serializer as the legacy search (a listing hidden since is dropped). */
export async function cardsFor(db: SearchDb, ids: readonly string[]): Promise<SearchListingResult[]> {
  if (ids.length === 0) return [];
  const rows = await db.listing.findMany({ where: { AND: [LISTING_DISCOVERABLE, { id: { in: [...ids] } }] }, select: SEARCH_SELECT });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return serializeCards(ids.flatMap((id) => byId.get(id) ?? []), db);
}

type SmartDb = SearchDb & Pick<typeof prisma, '$queryRawUnsafe'>;

/** The smart search with the legacy result shape: ids and order from SQL, cards from `SEARCH_SELECT`. */
export async function runSmartSearch(
  db: SmartDb,
  filters: SearchFilters,
  cursor?: string,
  now: Date = new Date(),
  pageSize?: number,
): Promise<SearchResult> {
  const page = await smartSearchPage(db, filters as SearchQuery, { cursor, now, ...(pageSize ? { pageSize } : {}) });
  const cards = await cardsFor(db, [...page.premiumIds, ...page.ids]);
  const strip = new Set(page.premiumIds);
  return {
    premium: cards.filter((c) => strip.has(c.id)),
    items: cards.filter((c) => !strip.has(c.id)),
    nextCursor: page.nextCursor,
    total: page.total,
    interpretation: toInterpretationResult(page.interpretation),
  };
}

export async function searchListings(
  filters: SearchFilters,
  cursor?: string,
  /** Listings per page (1 to `SEARCH_LIMITS.pageSizeMax`); leave it out for the default of 24. Keep it the same on every page of one feed. */
  pageSize?: number,
): Promise<SearchResult> {
  const startTime = Date.now();

  // Start Sentry transaction
  return Sentry.startSpan({ name: 'searchListings', op: 'function' }, async () => {
    // Rate limit search requests — 60 per minute per IP (best-effort; falls back gracefully)
    try {
      await checkRateLimit(getSearchApiLimit());
    } catch {
      logger.warn({ action: 'searchListings', error_type: 'RATE_LIMIT' }, 'Search API rate limited');
      return { items: [], premium: [], nextCursor: null, total: 0 };
    }

    // Sanitize the free-text search query
    if (filters.q) {
      filters = { ...filters, q: sanitizeText(filters.q, { maxLength: 200, stripTags: true }) };
    }

    try {
      const smart = await smartSearchOn();
      const result = smart
        ? await runSmartSearch(prisma, filters, cursor, new Date(), pageSize)
        : await runSearch(prisma, filters, cursor, new Date(), pageSize);
      logger.info({
        action: 'searchListings',
        duration_ms: Date.now() - startTime,
        success: true,
        result_count: result.items.length,
        premium_count: result.premium.length,
        engine: smart ? 'smart' : 'legacy',
      });
      return result;
    } catch (err: unknown) {
      logger.error({
        action: 'searchListings',
        error_type: getErrorName(err),
        stack_truncated: getErrorStack(err)?.slice(0, 500)
      });
      Sentry.captureException(err);
      throw err;
    }
  });
}

// ============================================================================
// FILTERED COUNT (filter sheet "Show n homes")
// ============================================================================

/**
 * How many listings `searchListings(filters)` would report as `total` on its
 * first page, so the filter sheet's "Show n homes" matches what Apply shows.
 * Returns `null` when rate limited or on a database error: the caller then shows
 * the plain "Show results" label rather than a wrong number.
 */
export async function countListings(filters: SearchFilters): Promise<number | null> {
  try {
    await checkRateLimit(getSearchApiLimit());
  } catch {
    return null;
  }
  if (filters.q) {
    filters = { ...filters, q: sanitizeText(filters.q, { maxLength: 200, stripTags: true }) };
  }
  try {
    if (await smartSearchOn()) return await smartCount(prisma, filters as SearchQuery);
    return await prisma.listing.count({ where: buildWhere(filters) });
  } catch (err: unknown) {
    logger.error({ action: 'countListings', error_type: getErrorName(err) });
    return null;
  }
}

// ============================================================================
// FEATURED (home-page hero feed)
// ============================================================================

/**
 * The Featured carousel (S4.5): live Featured listings only, so the label is true, rotated by hour and capped. The home page asks for
 * `limit` places across the marketplace; a city's page asks for its own `featured_slots_per_city` (leave `limit` out) among the
 * listings in that city. Returns [] when nothing is Featured: the page says so rather than filling the carousel with listings that
 * did not pay for the place.
 */
export async function getFeaturedListings(
  limit = 8,
  scope: FeaturedScope = { kind: 'home' },
  match?: SearchFilters,
): Promise<SearchListingResult[]> {
  return runFeatured(prisma, limit, scope, new Date(), match);
}

/**
 * `getFeaturedListings` against any client, at any moment: the rotation and "live" are read at `now`. `match` narrows the candidates the
 * way a search's filters do (a landing page for apartments for rent shows only Featured apartments for rent); the ring is still the
 * scope's, so a listing's place in it does not depend on which page asks.
 */
export async function runFeatured(
  db: SearchDb,
  limit: number,
  scope: FeaturedScope = { kind: 'home' },
  now: Date = new Date(),
  match?: SearchFilters,
): Promise<SearchListingResult[]> {
  const candidates = await db.listing.findMany({
    where: {
      AND: [
        match ? buildWhere(match) : { ...LISTING_DISCOVERABLE },
        liveBoost('featured', now),
        ...(scope.kind === 'city' ? [{ sub_city: { city_id: scope.cityId } }] : []),
      ],
    },
    select: { id: true },
    orderBy: { id: 'asc' },
    take: 500,
  });
  const slots = scope.kind === 'city' ? await featuredSlots(db) : limit;
  const picked = pickFeatured(candidates, { scope, slots, now }).map((c) => c.id);
  if (picked.length === 0) return [];
  const rows = await db.listing.findMany({ where: { id: { in: picked } }, select: SEARCH_SELECT });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ordered = picked.flatMap((id) => byId.get(id) ?? []);
  return serializeCards(ordered, db);
}

/**
 * The newest listings (by `published_at`, which a Refresh cannot move): what the home page shows under its own, honest heading
 * while nothing is Featured, so the page is never an empty box before the first boost is sold.
 */
export async function getLatestListings(limit = 8): Promise<SearchListingResult[]> {
  const rows = await prisma.listing.findMany({
    where: { ...LISTING_DISCOVERABLE },
    select: SEARCH_SELECT,
    orderBy: organicOrderBy('newest'),
    take: limit,
  });
  return serializeCards(rows);
}

/**
 * "Recently reduced" (S6.3): discoverable listings that carry the `price_reduced` badge, the one that cards and the listing page show.
 * The badge is derived once, in SQL (`mobile_listings.listing_badges`: a cut of at least 5 % in the last 14 days that still holds), so
 * this reads that column instead of restating the rule; the order is the newest cut first. Visibility is asked again on the listing
 * rows, so a listing that closed between the two reads is left out rather than shown.
 */
export async function getRecentlyReducedListings(limit = 8, db: SearchDb = prisma): Promise<SearchListingResult[]> {
  const ids = await db.$queryRaw<{ id: string }[]>`
    SELECT m.id
      FROM public.mobile_listings m
     WHERE 'price_reduced' = ANY (m.listing_badges)
     ORDER BY (SELECT max(h.changed_at) FROM public.listing_price_history h WHERE h.listing_id = m.id) DESC NULLS LAST, m.id
     LIMIT ${limit}`;
  if (ids.length === 0) return [];
  const rows = await db.listing.findMany({
    where: { ...LISTING_DISCOVERABLE, id: { in: ids.map((r) => r.id) } },
    select: SEARCH_SELECT,
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ordered = ids.flatMap((r) => byId.get(r.id) ?? []);
  return serializeCards(ordered, db);
}

// ============================================================================
// MARKETPLACE STATS (home-page trust strip)
// ============================================================================

export interface MarketplaceStats {
  /** Discoverable listings right now. */
  activeListings: number;
  /** Of those, how many are listed by someone with a Verified Owner or Verified Agency badge. */
  verifiedListings: number;
  /** Distinct sub-cities with at least one discoverable listing. */
  subCities: number;
}

/**
 * Real, aggregate figures for the public home page, replacing hard-coded
 * placeholders (docs/oct_21/audit.md A1). Uses `LISTING_DISCOVERABLE`, so the
 * counts match exactly what a visitor can browse. Cached for 10 minutes; on a
 * database error returns `null` and the page simply omits the strip.
 */
export const getMarketplaceStats = unstable_cache(
  async (): Promise<MarketplaceStats | null> => {
    try {
      const [activeListings, verifiedListings, subCityRows] = await Promise.all([
        prisma.listing.count({ where: LISTING_DISCOVERABLE }),
        // Listings whose lister holds a document badge today, by the same derivation the cards use.
        prisma
          .$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM public.mobile_listings WHERE cardinality(trust_badges) > 0`
          .then((rows) => Number(rows[0]?.n ?? 0)),
        prisma.listing.findMany({
          where: LISTING_DISCOVERABLE,
          select: { sub_city_id: true },
          distinct: ['sub_city_id'],
        }),
      ]);
      return { activeListings, verifiedListings, subCities: subCityRows.length };
    } catch (error: unknown) {
      logger.error({ action: 'getMarketplaceStats', error_type: getErrorName(error) });
      return null;
    }
  },
  ['public-marketplace-stats'],
  { revalidate: 600 },
);

// ============================================================================
// PUBLIC SUB-CITIES (for filter dropdown, no auth required)
// ============================================================================

export const getPublicSubCities = unstable_cache(
  async (): Promise<{ id: string; name: string }[]> => {
    const rows = await prisma.subCity.findMany({
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    return rows;
  },
  ['public-sub-cities'],
  { revalidate: 3600 }
);

/**
 * Cities with their sub-cities, for the listing wizard's two selects. Inactive rows are returned with their flag, not filtered out:
 * the edit screen still has to show the sub-city a listing was saved with (`cityOptions` in the portal hides the rest).
 */
export const getPublicCitiesWithSubCities = unstable_cache(
  async (): Promise<{ id: string; name: string; is_active: boolean; sub_cities: { id: string; name: string; is_active: boolean }[] }[]> =>
    prisma.city.findMany({
      select: {
        id: true,
        name: true,
        is_active: true,
        sub_cities: { select: { id: true, name: true, is_active: true }, orderBy: { name: 'asc' } },
      },
      orderBy: { name: 'asc' },
    }),
  ['public-cities-with-sub-cities'],
  { revalidate: 3600 }
);

// ============================================================================
// HOME FACETS (browse by type / popular areas)
// ============================================================================

export interface HomeFacets {
  types: { type: SearchPropertyType; count: number }[];
  areas: { id: string; name: string; count: number }[];
}

/**
 * Discoverable-listing counts per property type and the busiest sub-cities, for
 * the home page's "Browse by type" and "Popular areas" tiles. Built on
 * `LISTING_DISCOVERABLE`, so a tile's count matches what its link then shows.
 * Cached for 10 minutes; `null` on a database error and the home page omits both
 * sections.
 */
export const getHomeFacets = unstable_cache(
  async (): Promise<HomeFacets | null> => {
    try {
      const [byType, bySubCity] = await Promise.all([
        prisma.listing.groupBy({ by: ['property_type'], where: LISTING_DISCOVERABLE, _count: { _all: true } }),
        prisma.listing.groupBy({
          by: ['sub_city_id'],
          where: LISTING_DISCOVERABLE,
          _count: { _all: true },
          orderBy: { _count: { sub_city_id: 'desc' } },
          take: 6,
        }),
      ]);
      const names = await prisma.subCity.findMany({
        where: { id: { in: bySubCity.map((r) => r.sub_city_id) } },
        select: { id: true, name: true },
      });
      const nameById = new Map(names.map((n) => [n.id, n.name]));
      return {
        types: byType.map((r) => ({ type: r.property_type as SearchPropertyType, count: r._count._all })),
        areas: bySubCity.flatMap((r) => {
          const name = nameById.get(r.sub_city_id);
          return name ? [{ id: r.sub_city_id, name, count: r._count._all }] : [];
        }),
      };
    } catch (error: unknown) {
      logger.error({ action: 'getHomeFacets', error_type: getErrorName(error) });
      return null;
    }
  },
  ['public-home-facets'],
  { revalidate: 600 },
);

// ============================================================================
// AUTOCOMPLETE SEARCH
// ============================================================================

export async function searchAutocomplete(q: string) {
  const empty = { listings: [], subCities: [] };
  if (!q || q.length < 2) return empty;

  try {
    await checkRateLimit(getSearchApiLimit());
  } catch {
    return empty;
  }

  const query = sanitizeText(q, { maxLength: 100, stripTags: true }).trim();
  if (query.length < 2) return empty;

  // Search listings using search_vector_tokens fallback to ILIKE
  const listings = await prisma.listing.findMany({
    where: {
      ...LISTING_DISCOVERABLE,
      OR: [
        { title: { contains: query, mode: 'insensitive' } },
        { description: { contains: query, mode: 'insensitive' } }
      ]
    },
    select: {
      id: true,
      title: true,
      sub_city: { select: { name: true } }
    },
    orderBy: { activated_at: 'desc' },
    take: 5
  });

  const subCities = await prisma.subCity.findMany({
    where: {
      name: { contains: query, mode: 'insensitive' }
    },
    select: { id: true, name: true },
    take: 3
  });

  return { listings, subCities };
}

// ============================================================================
// SMART SUGGESTIONS (flag `v2_smart_search`): `GET /api/search/suggest`
// ============================================================================

export type SmartSuggestion =
  | { kind: 'place'; place: 'city' | 'sub_city' | 'neighborhood'; id: string | null; label: string; label_am: string | null; parent: string | null; listings: number; params: Record<string, string> }
  | { kind: 'search'; place: { label: string; label_am: string | null } | null; listings: number; params: Record<string, string> }
  | { kind: 'listing'; id: string; title: string; parent: string | null; image: string | null; price: string; purpose: string };

export interface SmartSuggestResult {
  /** `false` while the flag is off: the box then keeps the legacy suggestions. */
  enabled: boolean;
  text: string;
  suggestions: SmartSuggestion[];
}

/** What the search box offers for `text`. Rate limited and sanitized as the legacy autocomplete is; any failure is no suggestions. */
export async function smartSuggest(text: string): Promise<SmartSuggestResult> {
  if (!(await smartSearchOn())) return { enabled: false, text: '', suggestions: [] };
  try {
    await checkRateLimit(getSearchApiLimit());
  } catch {
    return { enabled: true, text: '', suggestions: [] };
  }
  const clean = sanitizeText(text ?? '', { maxLength: 100, stripTags: true });
  try {
    const r = await runSuggest(prisma, clean);
    return {
      enabled: true,
      text: r.text,
      suggestions: r.suggestions.map((x) => {
        if (x.kind === 'listing') return x;
        const { query, ...rest } = x;
        return { ...rest, params: searchQueryToParams(query) };
      }),
    };
  } catch (err: unknown) {
    logger.error({ action: 'smartSuggest', error_type: getErrorName(err) });
    return { enabled: true, text: '', suggestions: [] };
  }
}
