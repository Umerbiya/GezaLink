'use server';
import { z } from 'zod';
import { parseListingReference } from '@Gezalink/core-sdk/listing-reference';
import { err, appError } from './errors';

import { prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { Prisma } from '@Gezalink/database';
import { isStaffRole } from '@Gezalink/core-sdk/roles';

/**
 * The admin side of listings, v2 (S2.3).
 *
 * Staff cannot list (roles-and-permissions §1), so the v1 admin create / edit / publish / boost / close / reclassify actions are gone
 * with the broker and tier model they served. What the console keeps here is reading every listing. The three moderation decisions
 * (`listing.approve`, `listing.reject`, `listing.remove`) are the doors in `modules/listings/transitions.ts` and their Server Actions
 * in `modules/listings/actions.ts` (S3.3): the old copies that lived in this file moved a status without notifying the lister and
 * without the side effects of the S3.1 door, so they were deleted rather than left as a second way in. The lister's own lifecycle
 * (submit, pause, renew, archive) is the same module.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ListingListItem {
  id: string;
  reference_number: string;
  title: string;
  price: string; // serialized Decimal as string
  status: string;
  category: string | null;
  property_type: string;
  purpose: string;
  created_at: Date;
  published_at: Date | null;
  expires_at: Date | null;
  sub_city: { name: string; city: { name: string } };
  owner: { id: string; full_name: string; account_type: string | null } | null;
  // Anti-leakage: exposed so the admin table can reflect the current state.
  show_map: boolean;
}

export interface ListingStats {
  total: number;
  active: number;
  pendingReview: number;
  expiringSoon: number;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** The signed-in staff member (admin or moderator read every listing; finance reads too). Throws when it is not staff. */
export async function ensureListingActor() {
  const { data: profile, error } = await getMyProfile();
  if (error || !profile) throw new Error('Unauthorized');
  if (!isStaffRole(profile.role)) {
    throw new Error('Forbidden: insufficient role to manage listings');
  }
  return profile;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

// permissions: n/a — read-only console list; ensureListingActor admits the three staff roles (no geographic scope in v2)
export async function listListings(filters?: {
  search?: string;
  status?: string;
  sub_city_id?: string;
  category?: string;
  expiringSoon?: boolean;
  cursor?: string;
  page?: number;
  pageSize?: number;
}) {
  const actor = await ensureListingActor().catch(() => null);
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized'), total: 0 };

  const cursor = filters?.cursor;
  const page = filters?.page ?? 1;
  const pageSize = filters?.pageSize ?? 20;

  try {
    const where: Prisma.ListingWhereInput = {
      deleted_at: null,
      ...(filters?.status && { status: filters.status as Prisma.EnumListingStatusFilter['equals'] }),
      ...(filters?.category && { category: filters.category as Prisma.EnumListingCategoryNullableFilter['equals'] }),
      ...(filters?.sub_city_id && { sub_city_id: filters.sub_city_id }),
      ...(filters?.expiringSoon && { expires_at: { not: null, lte: new Date(Date.now() + WEEK_MS) } }),
      // The reference in any spelling (`gz2026000125`), or a part of it: staff see every status.
      ...(filters?.search && {
        OR: [
          { title: { contains: filters.search, mode: 'insensitive' } },
          { reference_number: { contains: parseListingReference(filters.search) ?? filters.search.trim(), mode: 'insensitive' } },
        ],
      }),
    };

    const [listings, total] = await Promise.all([
      prisma.listing.findMany({
        where,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : { skip: (page - 1) * pageSize }),
        take: pageSize,
        orderBy: { created_at: 'desc' },
        select: {
          id: true,
          reference_number: true,
          title: true,
          price: true,
          status: true,
          category: true,
          property_type: true,
          purpose: true,
          created_at: true,
          published_at: true,
          expires_at: true,
          show_map: true,
          sub_city: { select: { name: true, city: { select: { name: true } } } },
          owner: { select: { id: true, full_name: true, account_type: true } },
        },
      }),
      prisma.listing.count({ where }),
    ]);

    // Serialize Decimal → string to safely cross the server→client boundary
    const serialized = listings.map((l) => ({ ...l, price: l.price.toString() }));
    return { data: serialized as ListingListItem[], error: null, total };
  } catch (e: unknown) {
    console.error('[listListings]', e);
    return { data: null, error: appError('INTERNAL', 'An unexpected error occurred'), total: 0 };
  }
}

// permissions: n/a — read-only console counts for the stat tiles; same staff gate as listListings
export async function getListingStats() {
  const actor = await ensureListingActor().catch(() => null);
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

  try {
    const base = { deleted_at: null } satisfies Prisma.ListingWhereInput;
    const [total, active, pendingReview, expiringSoon] = await Promise.all([
      prisma.listing.count({ where: base }),
      prisma.listing.count({ where: { ...base, status: 'active' } }),
      prisma.listing.count({ where: { ...base, status: 'pending_review' } }),
      prisma.listing.count({ where: { ...base, expires_at: { not: null, lte: new Date(Date.now() + WEEK_MS) } } }),
    ]);
    return { data: { total, active, pendingReview, expiringSoon } satisfies ListingStats, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// permissions: n/a — read-only console detail; same staff gate as listListings
export async function getListingDetail(listingId: string) {
  const actor = await ensureListingActor().catch(() => null);
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

  // Guard against non-UUID route params (e.g. a stray "*.webp" image request resolving against
  // /admin/listings/[listingId]): the id and the audit entity_id are uuid columns, a bad value throws P2007.
  if (!z.string().uuid().safeParse(listingId).success) {
    return { data: null, error: appError('NOT_FOUND', 'Listing not found') };
  }

  try {
    const [listing, auditLogs] = await Promise.all([
      prisma.listing.findUnique({
        where: { id: listingId },
        include: {
          sub_city: { include: { city: true } },
          property_metadata: true,
          owner: { select: { id: true, full_name: true, phone_number: true, account_type: true } },
          media: { where: { media_type: 'image' }, orderBy: [{ sort_order: 'asc' }, { created_at: 'asc' }] },
          price_history: { orderBy: { changed_at: 'desc' }, take: 10 },
          _count: { select: { user_favorites: true } },
        },
      }),
      prisma.auditLog.findMany({
        where: { entity_type: 'listing', entity_id: listingId },
        orderBy: { created_at: 'desc' },
        take: 20,
      }),
    ]);

    if (!listing) return { data: null, error: appError('NOT_FOUND', 'Listing not found') };

    return {
      data: {
        ...listing,
        price: listing.price.toString(),
        lat: listing.lat?.toString() ?? null,
        lng: listing.lng?.toString() ?? null,
        property_metadata: listing.property_metadata
          ? { ...listing.property_metadata, area_sqm: listing.property_metadata.area_sqm?.toString() ?? null }
          : null,
        price_history: listing.price_history.map((h) => ({
          ...h,
          old_price: h.old_price.toString(),
          new_price: h.new_price.toString(),
        })),
        auditLogs,
      },
      error: null,
    };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
