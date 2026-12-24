import 'server-only';
import { prisma } from '@Gezalink/database';
import { z } from 'zod';
import { logger } from '../logger';
import { LISTING_DISCOVERABLE } from '../listing-visibility';
import { resolveMediaUrl } from '../media-url';
import { posterKeyForVideo } from '../storage/keys';
import { jitterCoord } from '../geo-obfuscation';
import { loadCardBadges } from './listing-badges';
import { getListingLister, type ListingLister } from './lister-profile';
import { listingPageState, type ListingPageState } from '@Gezalink/core-sdk/seo';
import * as Sentry from '@sentry/nextjs';

export interface PublicListingDetail {
  id: string;
  reference_number: string;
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
  /** Who is behind the listing (S6.3): name, badges, a link to their page. `null` when the owner has no public face. */
  lister: ListingLister | null;
  /**
   * Which contact channels the lister offers (`phone`, `whatsapp`, `telegram`): names only, never a number or a username (those come from
   * `revealPhone`). `null` when the read failed, so the page offers the button and lets the reveal decide. Empty: chat only.
   */
  contact_channels: Array<'phone' | 'whatsapp' | 'telegram'> | null;
  /**
   * S6.6: set when the listing is rented, sold or expired and its page is still up (30 days from `closed_at`); the page then says "No longer
   * available" and offers no way to contact, offer or book. `null` for a live listing. Past the window there is no detail at all (the address
   * answers 410, see `getListingAvailability`).
   */
  closed: { closed_at: string | null; days_left: number; outcome: 'rented' | 'sold' | 'expired' } | null;
  /** End of the slot, for the Offer's `priceValidUntil`. */
  expires_at: string | null;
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
  // The still the app uploads beside the video (`storage/keys.ts` `posterKeyForVideo`: the same key swap the app and the presign
  // route use), or null when there is no video. The upload is best effort, so the object may not exist: the page falls back to a
  // photo, then to a frame of the video, when it fails to load.
  video_poster_url: string | null;
  // ISO upload timestamp of that video, for VideoObject structured data.
  video_uploaded_at: string | null;

  // No phone number, no WhatsApp or Telegram link: the lister's number is in no listing read (S5.4, decision D13). The page asks
  // `revealPhone` for it, which needs a signed-in, phone-verified member and is logged and limited.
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
            reference_number: true,
            title: true,
            description: true,
            price: true,
            property_type: true,
            purpose: true,
            is_negotiable: true,
            construction_status: true,
            last_renewed_at: true,
            status: true,
            owner_id: true,
            deleted_at: true,
            closed_at: true,
            expires_at: true,
            lat: true,
            lng: true,
            show_map: true,
            activated_at: true,
            sub_city_id: true,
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
              // A photo that waits for review (R3.5) is not part of the page.
              where: { media_type: 'image', pending_revision_id: null },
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
        // playable — a `pending`/`failed` R2 upload must never reach the gallery. A video that waits for review (a
        // video of a published listing, video audit dec-20) is hidden like a photo that waits (R3.5).
        prisma.listingMedia.findFirst({
          where: { listing_id: id, media_type: 'video', status: 'ready', pending_revision_id: null },
          select: { storage_url: true, created_at: true },
          orderBy: { created_at: 'asc' }
        })
      ]);

      if (!listing) return null;
      // Live, or closed within the 30-day window: the page exists. Paused, not yet public, taken down, deleted and past the window: it does not.
      const state = listingPageState(listing);
      if (state.kind !== 'live' && state.kind !== 'closed') return null;

      // The Karta ID is always masked: there are no listing tiers in v2.
      const maskedKartaId = listing.property_metadata?.karta_id ? `K${'•'.repeat(5)}` : null;

      // The same badges the mobile app reads (`mobile_listings`): a listing that is not discoverable has none.
      // The lister card is a nicety: a failed read leaves the card out rather than taking the listing page down.
      const [badgeMap, contactChannels, lister] = await Promise.all([
        loadCardBadges([listing.id]),
        prisma
          .$queryRaw<Array<{ channels: Array<'phone' | 'whatsapp' | 'telegram'> | null }>>`SELECT public._listing_contact_channels(${listing.id}::uuid) AS channels`
          .then((rows) => rows[0]?.channels ?? [])
          .catch((err: unknown) => {
            Sentry.captureException(err);
            return null;
          }),
        getListingLister(listing.owner_id).catch((err: unknown) => {
          Sentry.captureException(err);
          return null;
        }),
      ]);
      const badges = badgeMap.get(listing.id) ?? { trust: [], listing: [] };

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
        reference_number: listing.reference_number,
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
        lister: state.kind === 'closed' ? null : lister,
        contact_channels: state.kind === 'closed' ? [] : contactChannels,
        closed:
          state.kind === 'closed'
            ? { closed_at: state.closedAt?.toISOString() ?? null, days_left: state.daysLeft, outcome: listing.status as 'rented' | 'sold' | 'expired' }
            : null,
        expires_at: listing.expires_at?.toISOString() ?? null,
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
        video_poster_url: videoMedia ? resolveMediaUrl(posterKeyForVideo(videoMedia.storage_url)) : null,
        video_uploaded_at: videoMedia?.created_at?.toISOString() ?? null,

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

/**
 * What the address of a listing answers, without reading the listing: `live`, `closed` (page up with the note), `gone` (410), `hidden` or
 * `missing` (both 404). The proxy asks for it (through `/api/listing-availability/<id>`) so a gone listing gets a real 410 status, which
 * a Next page cannot set for itself. Reads only the three columns the rule needs.
 */
export async function getListingAvailability(id: string): Promise<ListingPageState | { kind: 'missing' }> {
  if (!z.string().uuid().safeParse(id).success) return { kind: 'missing' };
  const row = await prisma.listing.findUnique({ where: { id }, select: { status: true, deleted_at: true, closed_at: true } });
  return row ? listingPageState(row) : { kind: 'missing' };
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
        where: { media_type: 'image', pending_revision_id: null }, // cover thumbnail — never a video row, never a photo awaiting review (R3.5)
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
        where: { media_type: 'image', pending_revision_id: null }, // cover thumbnail — never a video row, never a photo awaiting review (R3.5)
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

/** A sitemap file holds at most 50,000 URLs; the listings take 45,000 of them (newest first), the rest is for pages, agencies and landing pages. */
export const SITEMAP_LISTING_LIMIT = 45_000;

/** The listings the sitemap offers a crawler: the discoverable ones only (a paused or closed listing is not in it), most recently changed first. */
export async function getAllActiveListingIds() {
  return await prisma.listing.findMany({
    where: { ...LISTING_DISCOVERABLE },
    select: { id: true, updated_at: true },
    orderBy: [{ updated_at: 'desc' }, { id: 'asc' }],
    take: SITEMAP_LISTING_LIMIT,
  });
}
