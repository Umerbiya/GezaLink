import 'server-only';
import { prisma } from '@Gezalink/database';
import { z } from 'zod';
import { logger } from '../logger';
import { LISTING_DISCOVERABLE } from '../listing-visibility';
import { resolveMediaUrl } from '../media-url';
import { jitterCoord } from '../geo-obfuscation';
import { loadCardBadges } from './listing-badges';
import * as Sentry from '@sentry/nextjs';

export interface PublicListingDetail {
  id: string;
  title: string;
  description: string | null;
  price: string;
  property_type: string;
  purpose: string;
  status: string;
  // Owner-flagged "open to offers". Gates the "N people negotiating" signal (O8)
  // — the Send Offer CTA itself is driven by managed-marketplace (high-value)
  // status, mirroring mobile `listing/[id].tsx`.
  is_negotiable: boolean;
  // Readiness state (off_plan | under_construction | ready_to_move) — shown as a
  // detail row (W53), mirroring mobile `listing/[id].tsx:343-352`.
  construction_status: string;
  // Renewal clock — the tenant-facing "Posted N days ago" freshness label is
  // driven by this, NOT activation/creation age (G7, mobile `listing/[id].tsx:304-312`).
  last_renewed_at: string | null;
  /** Trust badges a moderator granted the lister (D17, S3.4): `verified_owner`, `verified_agency`. Derived, never stored. */
  trust_badges: string[];
  /** The listing's own badges: `under_offer`, `price_reduced` (`premium` / `featured` with boosts, S4.5). */
  listing_badges: string[];
  sub_city: { id: string; name: string };
  city_name: string;
  lat: number | null;
  lng: number | null;
  // When false, `lat`/`lng` are deterministically jittered (never the true pin)
  // and the detail map must render a generalized-area circle, not an exact marker.
  show_map: boolean;
  activated_at: string | null;

  property_metadata: {
    bedrooms: number;
    bathrooms: number;
    kitchens: number | null;
    area_sqm: string | null;
    floor_count: number;
    is_furnished: boolean;
    woreda: string | null;
    karta_id: string | null;
    // Nearby facility names, one-time owner-entered (empty arrays when none).
    nearby_schools: string[];
    nearby_hospitals: string[];
    nearby_markets: string[];
    has_parking: boolean;
    has_generator: boolean;
    has_water_tank: boolean;
    has_elevator: boolean;
    has_security_guard: boolean;
    has_balcony_terrace: boolean;
  } | null;

  media: {
    id: string;
    watermarked_url: string | null;
    is_primary: boolean;
  }[];

  // Resolved playable URL of the listing's single video (owner/broker upload),
  // or null when none exists. Kept separate from `media` because video rows
  // carry an R2 object key in `storage_url` (not a renderable image URL).
  video_url: string | null;
  // ISO upload timestamp of that video, for VideoObject structured data.
  video_uploaded_at: string | null;

  show_direct_contact: boolean;
  whatsapp_link: string | null;
  telegram_link: string | null;
  // Raw owner phone (E.164/local) for a `tel:` dial link on below-threshold
  // listings. Null when direct contact is gated or the owner has no phone.
  direct_phone: string | null;
  has_active_showing: boolean;
}

export interface SimilarListing {
  id: string;
  title: string;
  price: string;
  property_type: string;
  purpose: string;
  sub_city: { id: string; name: string };
  primary_image_url: string | null;
  bedrooms: number;
  bathrooms: number;
  area_sqm: string | null;
  is_furnished: boolean;
}

import { getServerSession } from '../auth';
import { getErrorName, getErrorStack } from '../errors';

export async function getListingDetail(id: string, options?: { skipSession?: boolean }): Promise<PublicListingDetail | null> {
  const startTime = Date.now();

  if (!z.string().uuid().safeParse(id).success) {
    return null;
  }

  return Sentry.startSpan({ name: 'getListingDetail', op: 'function' }, async () => {
    try {
      let user = null;
      if (!options?.skipSession) {
        const sessionResult = await getServerSession();
        user = sessionResult.data.user;
      }

      const [listing, videoMedia] = await Promise.all([
        prisma.listing.findUnique({
          where: { id },
          select: {
            id: true,
            title: true,
            description: true,
            price: true,
            property_type: true,
            purpose: true,
            is_negotiable: true,
            construction_status: true,
            last_renewed_at: true,
            status: true,
            deleted_at: true,
            lat: true,
            lng: true,
            show_map: true,
            activated_at: true,
            sub_city_id: true,
            // Owner phone powers the below-threshold direct-contact affordances
            // (C5): the tenant reaches the owner directly when the listing is not
            // routed through the managed marketplace.
            owner: {
              select: {
                phone_number: true,
              },
            },
            sub_city: {
              select: {
                id: true,
                name: true,
                city: { select: { name: true } },
              }
            },
            property_metadata: {
              select: {
                bedrooms: true,
                bathrooms: true,
                kitchens: true,
                area_sqm: true,
                floor_count: true,
                is_furnished: true,
                woreda: true,
                karta_id: true,
                nearby_schools: true,
                nearby_hospitals: true,
                nearby_markets: true,
                has_parking: true,
                has_generator: true,
                has_water_tank: true,
                has_elevator: true,
                has_security_guard: true,
                has_balcony_terrace: true,
              }
            },
            media: {
              // Photos only — a video row's watermarked_url is an R2 key, not a
              // renderable image, and must not leak into the detail gallery.
              where: { media_type: 'image' },
              select: {
                id: true,
                watermarked_url: true,
                is_primary: true,
              },
              orderBy: { created_at: 'asc' }
            }
          }
        }),
        // The listing's single video (owner/broker upload). Only `ready` rows are
        // playable — a `pending`/`failed` R2 upload must never reach the gallery.
        prisma.listingMedia.findFirst({
          where: { listing_id: id, media_type: 'video', status: 'ready' },
          select: { storage_url: true, created_at: true },
          orderBy: { created_at: 'asc' }
        })
      ]);

      if (!listing || !['active', 'under_offer', 'rented', 'sold'].includes(listing.status) || listing.deleted_at !== null) {
        return null;
      }

      // Direct contact: the managed-marketplace gate (anti-leakage, high-value routing) is gone, so every listing shows the
      // lister's phone until S5.4 replaces it with the gated per-listing reveal (D13).
      const show_direct_contact = true;

      let whatsapp_link: string | null = null;
      let telegram_link: string | null = null;
      let direct_phone: string | null = null;

      if (show_direct_contact && listing.owner?.phone_number) {
        direct_phone = listing.owner.phone_number;
        const cleanPhone = listing.owner.phone_number.replace(/[^0-9]/g, '');
        const encodedTitle = encodeURIComponent(`I'm interested in: ${listing.title}`);
        whatsapp_link = `https://wa.me/${cleanPhone}?text=${encodedTitle}`;
        telegram_link = `https://t.me/${cleanPhone}`;
      }

      // The Karta ID is always masked: there are no listing tiers in v2.
      const maskedKartaId = listing.property_metadata?.karta_id ? `K${'•'.repeat(5)}` : null;

      // The same badges the mobile app reads (`mobile_listings`): a listing that is not discoverable has none.
      const badges = (await loadCardBadges([listing.id])).get(listing.id) ?? { trust: [], listing: [] };

      // ANTI-LEAKAGE geolocation gate. The exact pin only leaves the server when
      // `show_map = true` (an explicit City/Super admin decision). Otherwise emit a
      // deterministically-jittered center — the detail map draws a generalized-area
      // circle — so a free/protected listing never exposes its true coordinate.
      // (Gated on `show_map` alone.)
      let lat: number | null = null;
      let lng: number | null = null;
      if (listing.lat != null && listing.lng != null) {
        const exactLat = Number(listing.lat);
        const exactLng = Number(listing.lng);
        if (listing.show_map) {
          lat = exactLat;
          lng = exactLng;
        } else {
          const jittered = jitterCoord(listing.id, exactLat, exactLng);
          lat = jittered.lat;
          lng = jittered.lng;
        }
      }

      logger.info({
        action: 'getListingDetail',
        duration_ms: Date.now() - startTime,
        success: true,
        listing_id: listing.id
      });

      return {
        id: listing.id,
        title: listing.title,
        description: listing.description,
        price: listing.price.toString(),
        property_type: listing.property_type,
        purpose: listing.purpose,
        status: listing.status,
        is_negotiable: listing.is_negotiable,
        construction_status: listing.construction_status,
        last_renewed_at: listing.last_renewed_at?.toISOString() ?? null,
        trust_badges: badges.trust,
        listing_badges: badges.listing,
        sub_city: { id: listing.sub_city.id, name: listing.sub_city.name },
        city_name: listing.sub_city.city.name,
        lat,
        lng,
        show_map: listing.show_map,
        activated_at: listing.activated_at?.toISOString() ?? null,

        property_metadata: listing.property_metadata ? {
          ...listing.property_metadata,
          area_sqm: listing.property_metadata.area_sqm?.toString() ?? null,
          karta_id: maskedKartaId,
        } : null,

        // Resolve bare object keys to full display URLs at the API boundary so
        // page components can render them directly. Legacy full URLs pass through.
        media: listing.media.map((m) => ({
          ...m,
          watermarked_url: resolveMediaUrl(m.watermarked_url),
        })),

        // Video rows store an R2 object key in `storage_url`; resolve it the same
        // way as images so the page can render it directly.
        video_url: resolveMediaUrl(videoMedia?.storage_url),
        video_uploaded_at: videoMedia?.created_at?.toISOString() ?? null,

        show_direct_contact,
        whatsapp_link,
        telegram_link,
        direct_phone,
        has_active_showing: false, // v1 showings are archived; viewings return in S5.3
      };
    } catch (err: unknown) {
      logger.error({
        action: 'getListingDetail',
        error_type: getErrorName(err),
        stack_truncated: getErrorStack(err)?.slice(0, 500)
      });
      Sentry.captureException(err);
      throw err;
    }
  });
}

export async function getSimilarListings(listingId: string): Promise<SimilarListing[]> {
  if (!z.string().uuid().safeParse(listingId).success) {
    return [];
  }

  const currentListing = await prisma.listing.findUnique({
    where: { id: listingId },
    select: { property_type: true, purpose: true, sub_city_id: true }
  });

  if (!currentListing) return [];

  const similarRows = await prisma.listing.findMany({
    where: {
      id: { not: listingId },
      property_type: currentListing.property_type,
      purpose: currentListing.purpose,
      sub_city_id: currentListing.sub_city_id,
      ...LISTING_DISCOVERABLE,
    },
    select: {
      id: true,
      title: true,
      price: true,
      property_type: true,
      purpose: true,
      sub_city: { select: { id: true, name: true } },
      media: {
        where: { media_type: 'image' }, // cover thumbnail — never a video row
        select: { watermarked_url: true },
        orderBy: { created_at: 'asc' },
        take: 1,
      },
      property_metadata: {
        select: {
          bedrooms: true,
          bathrooms: true,
          area_sqm: true,
          is_furnished: true,
        }
      }
    },
    orderBy: [{ ranked_at: { sort: 'desc', nulls: 'last' } }, { activated_at: 'desc' }],
    take: 6,
  });

  return similarRows.map((row: (typeof similarRows)[number]) => ({
    id: row.id,
    title: row.title,
    price: row.price.toString(),
    property_type: row.property_type,
    purpose: row.purpose,
    sub_city: row.sub_city,
    primary_image_url: resolveMediaUrl(row.media[0]?.watermarked_url),
    bedrooms: row.property_metadata?.bedrooms ?? 0,
    bathrooms: row.property_metadata?.bathrooms ?? 0,
    area_sqm: row.property_metadata?.area_sqm?.toString() ?? null,
    is_furnished: row.property_metadata?.is_furnished ?? false,
  }));
}

/**
 * Batch card projection for a set of listing IDs, preserving the caller's order
 * and silently dropping IDs that are no longer active/public (e.g. a guest
 * favorited a listing that has since closed). Powers the guest Favorites and
 * Recently-viewed surfaces which hold only IDs client-side.
 */
export async function getListingCardsByIds(ids: string[]): Promise<SimilarListing[]> {
  const validIds = ids.filter((id) => z.string().uuid().safeParse(id).success);
  if (validIds.length === 0) return [];

  const rows = await prisma.listing.findMany({
    where: {
      id: { in: validIds },
      ...LISTING_DISCOVERABLE,
    },
    select: {
      id: true,
      title: true,
      price: true,
      property_type: true,
      purpose: true,
      sub_city: { select: { id: true, name: true } },
      media: {
        where: { media_type: 'image' }, // cover thumbnail — never a video row
        select: { watermarked_url: true },
        orderBy: { created_at: 'asc' },
        take: 1,
      },
      property_metadata: {
        select: { bedrooms: true, bathrooms: true, area_sqm: true, is_furnished: true },
      },
    },
  });

  const byId = new Map(rows.map((r) => [r.id, r]));
  return validIds
    .map((id) => byId.get(id))
    .filter((row): row is NonNullable<typeof row> => Boolean(row))
    .map((row) => ({
      id: row.id,
      title: row.title,
      price: row.price.toString(),
      property_type: row.property_type,
      purpose: row.purpose,
      sub_city: row.sub_city,
      primary_image_url: resolveMediaUrl(row.media[0]?.watermarked_url),
      bedrooms: row.property_metadata?.bedrooms ?? 0,
      bathrooms: row.property_metadata?.bathrooms ?? 0,
      area_sqm: row.property_metadata?.area_sqm?.toString() ?? null,
      is_furnished: row.property_metadata?.is_furnished ?? false,
    }));
}

export async function getAllActiveListingIds() {
  return await prisma.listing.findMany({
    where: { ...LISTING_DISCOVERABLE },
    select: { id: true, updated_at: true },
  });
}
