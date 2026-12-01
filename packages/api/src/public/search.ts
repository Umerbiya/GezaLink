import 'server-only';
import { prisma } from '@Gezalink/database';
import { Prisma } from '@Gezalink/database';
import { unstable_cache } from 'next/cache';
import { checkRateLimit, getSearchApiLimit } from './rate-limit';
import { sanitizeText } from '../sanitize';
import { logger } from '../logger';
import { LISTING_DISCOVERABLE } from '../listing-visibility';
import * as Sentry from '@sentry/nextjs';
import { getErrorName, getErrorStack } from '../errors';

// ============================================================================
// TYPES
// ============================================================================

export type SearchPropertyType = 'house' | 'apartment' | 'condo' | 'commercial' | 'land';
export type SearchPurpose = 'sale' | 'rent';
export type SearchSort = 'newest' | 'price_asc' | 'price_desc' | 'relevance';
export type SearchTier = 'all' | 'free' | 'premium';

export interface SearchFilters {
  q?: string;
  property_type?: SearchPropertyType[];
  purpose?: SearchPurpose;
  sub_city_id?: string;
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
  tier?: SearchTier;
  sort?: SearchSort;
}

export interface SearchListingResult {
  id: string;
  title: string;
  price: string;
  property_type: string;
  purpose: string;
  listing_tier: string;
  is_boosted: boolean;
  is_demoted: boolean;
  // Owner-flagged "open to offers" (card "Open to offers" affordance / parity).
  is_negotiable: boolean;
  // Owner-set, time-limited price drop (G9). Decimal string / ISO; both null unless
  // a deal is active. The card evaluates (deal_price, deal_expires_at) vs now at
  // read time — no cron flips them — for the struck-price + countdown treatment.
  deal_price: string | null;
  deal_expires_at: string | null;
  // Renewal clock — drives the card freshness label, never activation/creation age (G7).
  last_renewed_at: string | null;
  // Karta / ownership verification state — powers the card "Verified" badge (L1).
  ownership_verification_status: string;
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
  items: SearchListingResult[];
  nextCursor: string | null;
  total: number;
  hadDemoted: boolean;
}

// ============================================================================
// SELECT SHAPE
// ============================================================================

export const SEARCH_SELECT = {
  id: true,
  title: true,
  price: true,
  property_type: true,
  purpose: true,
  is_negotiable: true,
  last_renewed_at: true,
  // The "Verified" badge is derived from the lister's approved identity verification, never stored on the listing.
  owner: { select: { verifications: { where: { kind: 'identity' as const, status: 'approved' as const }, select: { id: true }, take: 1 } } },
  activated_at: true,
  ranked_at: true,
  status: true,
  sub_city: { select: { id: true, name: true, city: { select: { name: true } } } },
  media: {
    where: { media_type: 'image' as const }, // images only — never a video row
    select: { watermarked_url: true },
    orderBy: { created_at: 'asc' as const },
    take: 6, // cover + up to 5 more for the card carousel (L3)
  },
  _count: {
    select: { media: true },
  },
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

export function serialize(raw: RawSearchListing): SearchListingResult {
  return {
    id: raw.id,
    title: raw.title,
    price: raw.price.toString(),
    property_type: raw.property_type,
    purpose: raw.purpose,
    // Inert until S2.4 removes them from the result and the cards: v2 has no tier, boost flag or owner price drop on a listing.
    listing_tier: 'tier_1_free',
    is_boosted: false,
    is_demoted: false,
    is_negotiable: raw.is_negotiable,
    deal_price: null,
    deal_expires_at: null,
    last_renewed_at: raw.last_renewed_at?.toISOString() ?? null,
    ownership_verification_status: raw.owner.verifications.length > 0 ? 'verified' : 'unverified',
    sub_city: { id: raw.sub_city.id, name: raw.sub_city.name },
    city_name: raw.sub_city.city.name,
    primary_image_url: raw.media[0]?.watermarked_url ?? null,
    image_urls: raw.media.map((m) => m.watermarked_url).filter((u): u is string => Boolean(u)),
    image_count: raw._count.media,
    bedrooms: raw.property_metadata?.bedrooms ?? 0,
    bathrooms: raw.property_metadata?.bathrooms ?? 0,
    kitchens: raw.property_metadata?.kitchens ?? null,
    area_sqm: raw.property_metadata?.area_sqm?.toString() ?? null,
    is_furnished: raw.property_metadata?.is_furnished ?? false,
    activated_at: raw.activated_at?.toISOString() ?? null,
    status: raw.status,
  };
}

// ============================================================================
// BUILD WHERE CLAUSE
// ============================================================================

export function buildWhere(
  filters: SearchFilters,
  _includeDemoted?: boolean, // kept for the callers until S2.4: v2 has no demoted listings
): Prisma.ListingWhereInput {
  void _includeDemoted;
  const where: Prisma.ListingWhereInput = {
    ...LISTING_DISCOVERABLE,
  };

  if (filters.purpose) {
    where.purpose = filters.purpose;
  }

  if (filters.property_type && filters.property_type.length > 0) {
    where.property_type = { in: filters.property_type };
  }

  if (filters.sub_city_id) {
    where.sub_city_id = filters.sub_city_id;
  }

  if (filters.min_price !== undefined || filters.max_price !== undefined) {
    where.price = {
      ...(filters.min_price !== undefined && { gte: filters.min_price }),
      ...(filters.max_price !== undefined && { lte: filters.max_price }),
    };
  }

  // `filters.tier` is accepted and ignored: there are no tiers in v2 (S2.4 removes the filter from the UI).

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

export function buildOrderBy(
  sort: SearchSort = 'newest'
): Prisma.ListingOrderByWithRelationInput[] {
  switch (sort) {
    case 'price_asc':
      return [{ price: 'asc' }, { activated_at: 'desc' }];
    case 'price_desc':
      return [{ price: 'desc' }, { activated_at: 'desc' }];
    case 'relevance':
    case 'newest':
    default:
      // Recommended / newest: the rank clock (set at publish, renew and Refresh), then newest activation.
      // Boost placement returns with S4.5.
      return [{ ranked_at: { sort: 'desc', nulls: 'last' } }, { activated_at: 'desc' }];
  }
}

// ============================================================================
// MAIN SEARCH FUNCTION
// ============================================================================

const PAGE_SIZE = 24;

export async function searchListings(
  filters: SearchFilters,
  cursor?: string
): Promise<SearchResult> {
  const startTime = Date.now();

  // Start Sentry transaction
  return Sentry.startSpan({ name: 'searchListings', op: 'function' }, async () => {
    // Rate limit search requests — 60 per minute per IP (best-effort; falls back gracefully)
    try {
      await checkRateLimit(getSearchApiLimit());
    } catch {
      logger.warn({ action: 'searchListings', error_type: 'RATE_LIMIT' }, 'Search API rate limited');
      return { items: [], nextCursor: null, total: 0, hadDemoted: false };
    }

    // Sanitize the free-text search query
    if (filters.q) {
      filters = { ...filters, q: sanitizeText(filters.q, { maxLength: 200, stripTags: true }) };
    }

    const sort = filters.sort ?? 'newest';
    const orderBy = buildOrderBy(sort);

    const whereNormal = buildWhere(filters);

    try {
      const [normalRows, normalTotal] = await Promise.all([
        cursor
          ? prisma.listing.findMany({
            where: whereNormal,
            select: SEARCH_SELECT,
            orderBy,
            take: PAGE_SIZE + 1,
            cursor: { id: cursor },
            skip: 1,
          })
          : prisma.listing.findMany({
            where: whereNormal,
            select: SEARCH_SELECT,
            orderBy,
            take: PAGE_SIZE + 1,
          }),
        prisma.listing.count({ where: whereNormal }),
      ]);

      const hadDemoted = false;
      const rows = normalRows;
      const total = normalTotal;

      const hasMore = rows.length > PAGE_SIZE;
      const pageItems = hasMore ? rows.slice(0, PAGE_SIZE) : rows;
      const items = pageItems.map(serialize);

      logger.info({
        action: 'searchListings',
        duration_ms: Date.now() - startTime,
        success: true,
        result_count: items.length
      });

      return {
        items,
        nextCursor: hasMore ? pageItems[pageItems.length - 1].id : null,
        total,
        hadDemoted,
      };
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
 * Home-page "Featured" feed: the newest ranked discoverable listings. Boosted placement returns with S4.5 (`listing_boosts`),
 * so until then the strip is simply the top of the default order. Returns [] only when nothing is discoverable.
 */
export async function getFeaturedListings(limit = 8): Promise<SearchListingResult[]> {
  const rows = await prisma.listing.findMany({
    where: { ...LISTING_DISCOVERABLE },
    select: SEARCH_SELECT,
    orderBy: buildOrderBy('newest'),
    take: limit,
  });
  return rows.map(serialize);
}

// ============================================================================
// MARKETPLACE STATS (home-page trust strip)
// ============================================================================

export interface MarketplaceStats {
  /** Discoverable listings right now. */
  activeListings: number;
  /** Of those, how many carry a verified ownership check. */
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
        prisma.listing.count({
          where: { ...LISTING_DISCOVERABLE, owner: { verifications: { some: { kind: 'identity', status: 'approved' } } } },
        }),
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
