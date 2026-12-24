/**
 * `listings` — read models.
 *
 * Everything here runs inside `withUser` as `authenticated`, so row security (migration `20261201160000_v2_listing_lifecycle`)
 * is what narrows the result: a lister sees their own rows, admin and moderator see all, nobody else sees any. A listing that
 * is not the caller's therefore comes back as `null`, the same as one that does not exist, and the service answers `not_found`
 * for both so the id of someone else's draft is never confirmed.
 */

import { parseListingReference } from '@Gezalink/core-sdk/listing-reference';
import type { Prisma } from '@Gezalink/database';

import type { Tx } from '../../core/tx';

export type ListingRecord = Prisma.ListingGetPayload<{ include: { property_metadata: true } }>;
export type RevisionRecord = Prisma.ListingRevisionGetPayload<Record<string, never>>;
export type MediaRecord = Prisma.ListingMediaGetPayload<Record<string, never>>;

export async function findListing(tx: Tx, id: string): Promise<ListingRecord | null> {
  return tx.listing.findFirst({ where: { id }, include: { property_metadata: true } });
}

export async function countPhotos(tx: Tx, listingId: string): Promise<number> {
  return tx.listingMedia.count({ where: { listing_id: listingId, media_type: 'image' } });
}

/** Phone verification is recorded by the OTP hook (S3.4, `_record_phone_verification`): an approved `phone` row. */
export async function hasVerifiedPhone(tx: Tx, profileId: string): Promise<boolean> {
  const n = await tx.verification.count({ where: { profile_id: profileId, kind: 'phone', status: 'approved' } });
  return n > 0;
}

/**
 * May this person submit and renew listings? A verified phone, or a verified email (the app takes only Ethiopian numbers, so an owner
 * abroad could never verify a phone). SQL `_my_contact_verified` answers for the caller only, so `profileId` must be the caller.
 */
export async function hasVerifiedContact(tx: Tx, profileId: string): Promise<boolean> {
  if (await hasVerifiedPhone(tx, profileId)) return true;
  const rows = await tx.$queryRaw<{ ok: boolean }[]>`SELECT public._my_contact_verified(${profileId}::uuid) AS ok`;
  return rows[0]?.ok === true;
}

export async function findPendingRevision(tx: Tx, listingId: string): Promise<RevisionRecord | null> {
  return tx.listingRevision.findFirst({ where: { listing_id: listingId, status: 'pending' } });
}

export async function findRevision(tx: Tx, id: string): Promise<RevisionRecord | null> {
  return tx.listingRevision.findFirst({ where: { id } });
}

/** Is the listing's reviewed content hash still its current content? (renewal skips re-review when it is) */
export async function contentUnchangedSinceReview(tx: Tx, listingId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ same: boolean }[]>`
    SELECT (l.reviewed_hash IS NOT NULL AND l.reviewed_hash = public._listing_content_hash(l)) AS same
      FROM public.listings l WHERE l.id = ${listingId}::uuid`;
  return rows[0]?.same === true;
}

export type MyListingRow = {
  id: string;
  reference_number: string;
  title: string;
  price: string;
  purpose: string;
  property_type: string;
  status: string;
  sub_city_id: string;
  subcity_name: string | null;
  city_name: string | null;
  rejection_reason: string | null;
  published_at: Date | null;
  expires_at: Date | null;
  created_at: Date;
  updated_at: Date;
  cover_url: string | null;
  photo_count: number;
  pending_revision_id: string | null;
};

/**
 * The caller's own listings, newest first. Soft-deleted rows (`deleted_at`) are not shown. `status` narrows to one status.
 * Written as SQL because the sub-city name comes from `mobile_sub_cities` (the one view `authenticated` can read for it) and the
 * cover and photo count are one pass each.
 */
export async function listOwned(
  tx: Tx,
  ownerId: string,
  opts: { status?: string; q?: string; limit: number; offset: number },
): Promise<MyListingRow[]> {
  const typed = parseListingReference(opts.q) ?? opts.q?.trim();
  const q = typed ? `%${typed.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  return tx.$queryRaw<MyListingRow[]>`
    SELECT l.id, l.reference_number, l.title, l.price::text AS price, l.purpose::text AS purpose, l.property_type::text AS property_type,
           l.status::text AS status, l.sub_city_id, sc.subcity_name, sc.city_name, l.rejection_reason,
           l.published_at, l.expires_at, l.created_at, l.updated_at,
           (SELECT m.storage_url FROM public.listing_media m WHERE m.listing_id = l.id AND m.media_type = 'image'
             ORDER BY m.is_primary DESC, m.sort_order ASC, m.created_at ASC LIMIT 1) AS cover_url,
           (SELECT count(*)::int FROM public.listing_media m WHERE m.listing_id = l.id AND m.media_type = 'image') AS photo_count,
           (SELECT r.id FROM public.listing_revisions r WHERE r.listing_id = l.id AND r.status = 'pending') AS pending_revision_id
      FROM public.listings l
      LEFT JOIN public.mobile_sub_cities sc ON sc.id = l.sub_city_id
     WHERE l.owner_id = ${ownerId}::uuid AND l.deleted_at IS NULL
       AND (${opts.status ?? null}::text IS NULL OR l.status::text = ${opts.status ?? null}::text)
       AND (${q}::text IS NULL OR l.title ILIKE ${q}::text OR l.reference_number ILIKE ${q}::text)
     ORDER BY l.created_at DESC, l.id
     LIMIT ${opts.limit} OFFSET ${opts.offset}`;
}

export async function mediaOf(tx: Tx, listingId: string, type?: 'image' | 'video'): Promise<MediaRecord[]> {
  return tx.listingMedia.findMany({
    where: { listing_id: listingId, ...(type ? { media_type: type } : {}) },
    orderBy: [{ is_primary: 'desc' }, { sort_order: 'asc' }, { created_at: 'asc' }],
  });
}

export async function mediaById(tx: Tx, mediaId: string): Promise<MediaRecord | null> {
  return tx.listingMedia.findFirst({ where: { id: mediaId } });
}
