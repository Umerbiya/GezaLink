// ============================================================================
// PUBLIC LISTINGS DATA LAYER — src/lib/public-listings.ts
// ============================================================================
//
// 'server-only' MUST be the first import. This causes Next.js to throw a
// hard compile error if this module is ever imported by a Client Component,
// preventing the entire pg/prisma module graph from leaking into the browser.
//
// All functions enforce the following anti-leak rules:
//   • watermarked_url is the ONLY image URL returned (storage_url NEVER returned)
//   • owner_id, local_broker_id, sourcing_admin_id, listing_source NEVER returned
//   • is_public = false listings NEVER surfaced (enforced in every WHERE clause)
//   • Internal financial fields NEVER returned
//
// These are plain async functions — NOT 'use server' — called from Server
// Components only. They are cached with unstable_cache for ISR compatibility.
// ============================================================================

import 'server-only';

import prisma from '@Gezalink/database/client';
import { unstable_cache } from 'next/cache';
import { Prisma } from '@Gezalink/database';
import { PUBLIC_CACHE_TAGS } from '@Gezalink/api/cache-tags';
import { resolveMediaUrl } from '@Gezalink/api/media-url';

// Re-export types from zero-dep file so page.tsx has a single import
export type {
  PublicListing,
  PaginatedResult,
  SubCityCount,
  PlatformStats,
  PropertyType,
  ListingPurpose,
  ListingTier,
} from './public-types';

import type {
  PublicListing,
  PropertyType,
  ListingPurpose,
  ListingTier,
  PaginatedResult,
  SubCityCount,
  PlatformStats,
} from './public-types';

// ============================================================================
// PRISMA SELECT — field-level security single source of truth
// NEVER add storage_url, owner_id, local_broker_id, sourcing_admin_id here.
// ============================================================================

const PUBLIC_LISTING_SELECT = {
  id: true,
  title: true,
  price: true,
  property_type: true,
  purpose: true,
  listing_tier: true,
  is_boosted: true,
  activated_at: true,
  sub_city: {
    select: {
      id: true,
      name: true,
      // city, city_admins — deliberately NOT selected
    },
  },
  media: {
    where: { is_primary: true },
    select: {
      watermarked_url: true,
      // storage_url — deliberately NOT selected
    },
    take: 1,
  },
  property_metadata: {
    select: {
      bedrooms: true,
      bathrooms: true,
      area_sqm: true,
    },
  },
  // owner_id, local_broker_id, sourcing_admin_id, listing_source — NOT selected
} satisfies Prisma.ListingSelect;

type RawPublicListing = Prisma.ListingGetPayload<{ select: typeof PUBLIC_LISTING_SELECT }>;

// ============================================================================
// SERIALIZER — Prisma row → PublicListing
// ============================================================================

function serialize(raw: RawPublicListing): PublicListing {
  return {
    id: raw.id,
    title: raw.title,
    price: raw.price.toString(),
    property_type: raw.property_type as PropertyType,
    purpose: raw.purpose as ListingPurpose,
    listing_tier: raw.listing_tier as ListingTier,
    is_boosted: raw.is_boosted,
    sub_city: { id: raw.sub_city.id, name: raw.sub_city.name },
    // Only watermarked_url — storage_url never leaves this module. Resolved
    // through the media-url helper so bare keys are turned into full URLs
    // (post-2026-07-18 canonical storage_url format).
    primary_image_url: resolveMediaUrl(raw.media[0]?.watermarked_url),
    bedrooms: raw.property_metadata?.bedrooms ?? 0,
    bathrooms: raw.property_metadata?.bathrooms ?? 0,
    area_sqm: raw.property_metadata?.area_sqm?.toString() ?? null,
    activated_at: raw.activated_at?.toISOString() ?? null,
  };
}

// ============================================================================
// PUBLIC DATA FETCHERS
// ============================================================================

/**
 * Featured listings: boosted, active, is_public=true, non-deleted.
 * Ordered by most recently boosted. ISR cache: 5 min.
 */
export const getFeaturedListings = unstable_cache(
  async (): Promise<PublicListing[]> => {
    const rows = await prisma.listing.findMany({
      where: {
        is_boosted: true,
        status: 'active',
        is_public: true,
        deleted_at: null,
      },
      select: PUBLIC_LISTING_SELECT,
      orderBy: { boosted_at: 'desc' },
      take: 12,
    });
    return rows.map(serialize);
  },
  ['public-featured-listings'],
  { revalidate: 300, tags: [PUBLIC_CACHE_TAGS.listings, PUBLIC_CACHE_TAGS.featured] }
);

/**
 * Latest non-demoted active public listings.
 * Cursor-based pagination for homepage "New on Market" grid.
 */
export async function getLatestListings(cursor?: string): Promise<PaginatedResult<PublicListing>> {
  const PAGE_SIZE = 24;

  const [rows, total] = await Promise.all([
    prisma.listing.findMany({
      where: { status: 'active', is_public: true, is_demoted: false, deleted_at: null },
      select: PUBLIC_LISTING_SELECT,
      orderBy: { activated_at: 'desc' },
      take: PAGE_SIZE + 1,
      ...(cursor && { cursor: { id: cursor }, skip: 1 }),
    }),
    prisma.listing.count({
      where: { status: 'active', is_public: true, is_demoted: false, deleted_at: null },
    }),
  ]);

  const hasMore = rows.length > PAGE_SIZE;
  const items = hasMore ? rows.slice(0, PAGE_SIZE) : rows;
  return {
    items: items.map(serialize),
    nextCursor: hasMore ? items[items.length - 1].id : null,
    total,
  };
}

/**
 * Sub-city listing counts. Raw SQL GROUP BY for performance.
 * ISR cache: 10 min.
 */
export const getSubCityListingCounts = unstable_cache(
  async (): Promise<SubCityCount[]> => {
    const result = await prisma.$queryRaw<
      { id: string; name: string; listing_count: bigint }[]
    >`
      SELECT
        sc.id,
        sc.name,
        COUNT(l.id) AS listing_count
      FROM public.sub_cities sc
      LEFT JOIN public.listings l
        ON l.sub_city_id = sc.id
        AND l.status = 'active'
        AND l.is_public = true
        AND l.deleted_at IS NULL
      GROUP BY sc.id, sc.name
      ORDER BY listing_count DESC, sc.name ASC
    `;

    return result.map((r) => ({
      id: r.id,
      name: r.name,
      listing_count: Number(r.listing_count),
    }));
  },
  ['public-subcity-listing-counts'],
  { revalidate: 600, tags: [PUBLIC_CACHE_TAGS.listings] }
);

/**
 * Platform-wide stats for trust strip.
 * ISR cache: 1 hour — these are social proof impressions, not real-time data.
 */
export const getPlatformStats = unstable_cache(
  async (): Promise<PlatformStats> => {
    const [activeListings, closedDeals, registeredBrokers] = await Promise.all([
      prisma.listing.count({ where: { status: 'active', is_public: true, deleted_at: null } }),
      prisma.listing.count({ where: { status: 'closed', deleted_at: null } }),
      prisma.localBrokerProfile.count({ where: { is_active: true } }),
    ]);
    return {
      active_listings: activeListings,
      closed_deals: closedDeals,
      registered_brokers: registeredBrokers,
    };
  },
  ['public-platform-stats'],
  { revalidate: 3600, tags: [PUBLIC_CACHE_TAGS.listings] }
);

/**
 * Anti-leakage threshold — SERVER-SIDE ONLY.
 * The raw threshold value MUST NEVER be passed to a client component.
 * Used in Phase 7 to compute per-listing boolean flags before page render.
 */
export const getSystemConfig = unstable_cache(
  async (): Promise<{ anti_leakage_threshold_etb: number }> => {
    const config = await prisma.systemConfiguration.findFirst({
      orderBy: { created_at: 'desc' },
      select: { anti_leakage_threshold_etb: true },
    });
    return {
      anti_leakage_threshold_etb: config ? Number(config.anti_leakage_threshold_etb) : 30_000,
    };
  },
  ['public-system-config'],
  { revalidate: 600, tags: [PUBLIC_CACHE_TAGS.config] }
);
