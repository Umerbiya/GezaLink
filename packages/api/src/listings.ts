'use server';
import { z } from 'zod';
import { err, appError, maybeErrorMessage } from './errors';

import { prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import { Prisma } from '@Gezalink/database';
import { notifyInApp } from './notify-core';
import { blockedWriteError } from './write-guard';
import { transitionListing } from './listing-transition';
import { authorizeListing } from './domain/authorize';
import { isStaffRole } from '@Gezalink/core-sdk/roles';

/**
 * The admin side of listings, v2 (S2.3).
 *
 * Staff cannot list (roles-and-permissions §1), so the v1 admin create / edit / publish / boost / close / reclassify actions are gone
 * with the broker and tier model they served. What the console keeps is reading every listing and the three moderation decisions of
 * the matrix: `listing.approve`, `listing.reject` and `listing.remove`. The lister's own lifecycle (submit, pause, renew, archive) is
 * the module in `modules/listings` (S3.1); until it lands, the owner RPCs and `public/owner-listings.ts` serve it. Every status change
 * goes through `transitionListing` (the SQL door; the guard trigger is in enforce mode).
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ListingListItem {
  id: string;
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
      ...(filters?.search && { title: { contains: filters.search, mode: 'insensitive' } }),
    };

    const [listings, total] = await Promise.all([
      prisma.listing.findMany({
        where,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : { skip: (page - 1) * pageSize }),
        take: pageSize,
        orderBy: { created_at: 'desc' },
        select: {
          id: true,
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

// ---------------------------------------------------------------------------
// Moderation (matrix: listing.approve, listing.reject, listing.remove; admin and moderator)
// ---------------------------------------------------------------------------

/** pending_review → active. Sets published_at, ranked_at and expires_at (30 days until S3.1 reads the slot's duration). */
export async function approveListing(listingId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeListing('listing.approve', listingId);
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    const notify = await prisma.$transaction(async (tx) => {
      const existing = await tx.listing.findUnique({
        where: { id: listingId },
        select: { status: true, title: true, owner_id: true },
      });
      if (!existing || existing.status !== 'pending_review') {
        throw new Error('NOT_PENDING');
      }

      await transitionListing(tx, listingId, 'active', 'pending_review');
      const now = new Date();
      await tx.listing.update({
        where: { id: listingId },
        data: {
          activated_at: now,
          published_at: now,
          ranked_at: now,
          last_renewed_at: now,
          expires_at: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
          rejection_reason: null,
        },
      });

      await tx.auditLog.create({
        data: {
          action: 'listing_approved',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: actor.id,
          old_value: { status: existing.status } as Prisma.InputJsonValue,
          new_value: { status: 'active' } as Prisma.InputJsonValue,
        },
      });
      return { ownerId: existing.owner_id, title: existing.title };
    });

    // Fired after commit so it only reflects a successful approval; best-effort.
    await notifyInApp({
      recipientId: notify.ownerId,
      template: 'listing_approved',
      title: 'Listing Approved',
      body: `Your listing "${notify.title}" is now live and visible to prospects.`,
      deepLink: `/listing/${listingId}`,
      entityType: 'listing',
      entityId: listingId,
      payload: { listing_title: notify.title },
    });

    revalidatePath('/admin/listings');
    return { data: { id: listingId }, error: null };
  } catch (e: unknown) {
    if (maybeErrorMessage(e) === 'NOT_PENDING') {
      return err('CONFLICT', 'This listing is no longer pending review.');
    }
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

/** pending_review → rejected, with a reason the lister sees. The lister edits and resubmits. */
export async function rejectListing(listingId: string, reason: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeListing('listing.reject', listingId);
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    const notify = await prisma.$transaction(async (tx) => {
      const existing = await tx.listing.findUnique({
        where: { id: listingId },
        select: { status: true, title: true, owner_id: true },
      });
      if (!existing || existing.status !== 'pending_review') throw new Error('NOT_PENDING');

      await transitionListing(tx, listingId, 'rejected', 'pending_review');
      await tx.listing.update({ where: { id: listingId }, data: { rejection_reason: reason } });

      await tx.auditLog.create({
        data: {
          action: 'listing_rejected',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: actor.id,
          old_value: { status: existing.status } as Prisma.InputJsonValue,
          new_value: { status: 'rejected' } as Prisma.InputJsonValue,
          note: reason,
        },
      });
      return { ownerId: existing.owner_id, title: existing.title };
    });

    await notifyInApp({
      recipientId: notify.ownerId,
      template: 'listing_rejected',
      title: 'Listing Needs Changes',
      body: `Your listing "${notify.title}" was not approved. Reason: ${reason}. Update it and resubmit.`,
      deepLink: '/owner',
      entityType: 'listing',
      entityId: listingId,
      payload: { listing_title: notify.title, reason },
    });

    revalidatePath('/admin/listings');
    return { data: { id: listingId }, error: null };
  } catch (e: unknown) {
    if (maybeErrorMessage(e) === 'NOT_PENDING') {
      return err('CONFLICT', 'This listing is no longer pending review.');
    }
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

/** Any non-terminal state → removed (a take-down: the slot is not refunded, the lister is told). */
export async function removeListing(listingId: string, reason: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeListing('listing.remove', listingId);
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    const notify = await prisma.$transaction(async (tx) => {
      const existing = await tx.listing.findUnique({
        where: { id: listingId },
        select: { status: true, title: true, owner_id: true },
      });
      if (!existing) throw new Error('NOT_FOUND');

      await transitionListing(tx, listingId, 'removed');
      await tx.listing.update({ where: { id: listingId }, data: { rejection_reason: reason } });

      await tx.auditLog.create({
        data: {
          action: 'listing_removed',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: actor.id,
          old_value: { status: existing.status } as Prisma.InputJsonValue,
          new_value: { status: 'removed' } as Prisma.InputJsonValue,
          note: reason,
        },
      });
      return { ownerId: existing.owner_id, title: existing.title };
    });

    await notifyInApp({
      recipientId: notify.ownerId,
      template: 'listing_removed',
      title: 'Listing Removed',
      body: `Your listing "${notify.title}" was taken down by a moderator. Reason: ${reason}.`,
      deepLink: '/owner',
      entityType: 'listing',
      entityId: listingId,
      payload: { listing_title: notify.title, reason },
    });

    revalidatePath('/admin/listings');
    return { data: { id: listingId }, error: null };
  } catch (e: unknown) {
    const msg = maybeErrorMessage(e) ?? '';
    if (msg === 'NOT_FOUND') return err('NOT_FOUND', 'Listing not found.');
    if (msg.includes('illegal_transition')) return err('CONFLICT', 'This listing can no longer be removed.');
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
