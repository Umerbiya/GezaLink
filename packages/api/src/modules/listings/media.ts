/**
 * `listings` — the photo and video rows of a listing. These replace the `owner_*_media` RPCs (which stay registered for shipped
 * builds, S3.1) with the same operations as service functions.
 *
 * What is NOT here: the bytes. A client uploads straight to R2 through the presigned URLs of `/v1/media/*` (`apps/api`), which
 * mint the object key server-side; this file only records and arranges the rows, and refuses a key that is not under the
 * listing's own `listings/<id>/` prefix, so a lister cannot attach another listing's object.
 *
 * Open (S3.2 / S3.5): "more than half of the photos replaced is a material edit" (spec §1) is implemented in
 * `assessMaterialChange` (`photosReplacedRatio`) but not fed from here yet: a photo added to or removed from a live listing
 * applies at once. The wizard's photo step (S3.5) is where replacement is first expressible, and S3.2's duplicate-photo check
 * is what catches a swapped gallery in the meantime.
 */

import { DomainError } from '../../core/errors';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { deleteStorageObjects, storageObjectSize } from '../../storage';
import { checkUploadedObjects } from '../../storage/upload-size';
import { findListing, mediaById, mediaOf, type ListingRecord, type MediaRecord } from './queries';
import { EDITABLE_STATUSES, MAX_PHOTOS, type ListingStatus } from './rules';

export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
/** The cap of one listing photo (DEC-10). Enforced on the stored object by `addMedia`, and by the analyze job before it downloads. */
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const VIDEO_TYPES = ['video/mp4', 'video/webm'] as const;

export interface MediaItem {
  id: string;
  storage_url: string;
  is_primary: boolean;
  sort_order: number;
  media_type: 'image' | 'video';
  status: 'pending' | 'ready' | 'failed';
  created_at: string;
}

const toItem = (m: MediaRecord): MediaItem => ({
  id: m.id,
  storage_url: m.storage_url,
  is_primary: m.is_primary,
  sort_order: m.sort_order,
  media_type: m.media_type,
  status: m.status,
  created_at: m.created_at.toISOString(),
});

async function loadEditable(tx: Tx, actor: Actor, listingId: string): Promise<ListingRecord> {
  const listing = await findListing(tx, listingId);
  if (!listing || listing.deleted_at) throw new DomainError('not_found');
  assertCan(actor, 'listing.update', { listingOwnerId: listing.owner_id });
  if (!EDITABLE_STATUSES.includes(listing.status as ListingStatus)) throw new DomainError('invalid_status');
  return listing;
}

/** Media of a listing the caller can see: photos first by cover and order, the video last. */
export async function listMedia(tx: Tx, actor: Actor, input: { listing_id: string }): Promise<MediaItem[]> {
  // permissions: n/a — owner-scoped read: row security returns the media only of a listing the caller may see.
  void actor;
  const listing = await findListing(tx, input.listing_id);
  if (!listing) throw new DomainError('not_found');
  return (await mediaOf(tx, input.listing_id)).map(toItem);
}

/** The storage calls `addMedia` makes, injectable so a unit test can use a fake bucket. */
export interface MediaStorageDeps {
  /** Fail-closed: `null` is absent or unreadable. */
  objectSize(key: string): Promise<number | null>;
  deleteObjects(keys: string[]): Promise<void>;
}

export const defaultMediaStorage: MediaStorageDeps = {
  objectSize: (key) => storageObjectSize(key),
  deleteObjects: (keys) => deleteStorageObjects(keys),
};

/**
 * Records an uploaded photo. The first photo of a listing becomes its cover. The stored object is measured first (R2.3, AUD-030): a
 * photo over `MAX_PHOTO_BYTES` is `file_too_large` and deleted, one that is absent or cannot be read is `invalid_media_key` (the object the key names is not there).
 */
export async function addMedia(
  tx: Tx,
  actor: Actor,
  input: { listing_id: string; storage_url: string; is_primary?: boolean; sort_order?: number },
  storage: MediaStorageDeps = defaultMediaStorage,
): Promise<MediaItem> {
  const listing = await loadEditable(tx, actor, input.listing_id);
  if (!input.storage_url.startsWith(`listings/${listing.id}/`) || input.storage_url.includes('..')) {
    throw new DomainError('invalid_media_key');
  }
  const existing = await mediaOf(tx, listing.id, 'image');
  if (existing.length >= MAX_PHOTOS) throw new DomainError('too_many_photos');

  let size: number | null = null;
  const stored = await checkUploadedObjects([input.storage_url], {
    maxBytes: MAX_PHOTO_BYTES,
    size: async (key) => (size = await storage.objectSize(key)),
    remove: storage.deleteObjects,
  });
  if (stored === 'file_too_large') throw new DomainError('file_too_large');
  if (stored === 'missing') throw new DomainError('invalid_media_key');

  const makePrimary = input.is_primary === true || existing.length === 0;
  if (makePrimary) await tx.listingMedia.updateMany({ where: { listing_id: listing.id }, data: { is_primary: false } });
  const row = await tx.listingMedia.create({
    data: {
      listing_id: listing.id,
      storage_url: input.storage_url,
      watermark_status: 'applied',
      watermarked_url: input.storage_url,
      upload_source: 'owner_upload',
      is_primary: makePrimary,
      sort_order: input.sort_order ?? existing.length,
      uploaded_by_id: actor.id,
      media_type: 'image',
      provider: 'r2',
      status: 'ready',
      size_bytes: size,
    },
  });
  return toItem(row);
}

/** Deletes one media row. If the cover goes, the next photo becomes the cover so a listing always has one. */
export async function deleteMedia(tx: Tx, actor: Actor, input: { listing_id: string; media_id: string }): Promise<{ id: string }> {
  const listing = await loadEditable(tx, actor, input.listing_id);
  const media = await mediaById(tx, input.media_id);
  if (!media || media.listing_id !== listing.id) throw new DomainError('media_not_found');

  await tx.listingMedia.deleteMany({ where: { id: media.id } });
  if (media.is_primary && media.media_type === 'image') {
    const next = (await mediaOf(tx, listing.id, 'image'))[0];
    if (next) await tx.listingMedia.updateMany({ where: { id: next.id }, data: { is_primary: true } });
  }
  return { id: media.id };
}

/** Makes one photo the cover. */
export async function setPrimaryMedia(tx: Tx, actor: Actor, input: { listing_id: string; media_id: string }): Promise<MediaItem[]> {
  const listing = await loadEditable(tx, actor, input.listing_id);
  const media = await mediaById(tx, input.media_id);
  if (!media || media.listing_id !== listing.id || media.media_type !== 'image') throw new DomainError('media_not_found');

  await tx.listingMedia.updateMany({ where: { listing_id: listing.id }, data: { is_primary: false } });
  await tx.listingMedia.updateMany({ where: { id: media.id }, data: { is_primary: true } });
  return (await mediaOf(tx, listing.id)).map(toItem);
}

/** Sets the display order of the photos: `ids` in order, 0-based. An id that is not a photo of this listing is refused. */
export async function setMediaOrder(tx: Tx, actor: Actor, input: { listing_id: string; ids: string[] }): Promise<MediaItem[]> {
  const listing = await loadEditable(tx, actor, input.listing_id);
  const photos = await mediaOf(tx, listing.id, 'image');
  const known = new Set(photos.map((p) => p.id));
  if (input.ids.some((id) => !known.has(id)) || new Set(input.ids).size !== input.ids.length) throw new DomainError('media_not_found');

  for (const [index, id] of input.ids.entries()) {
    await tx.listingMedia.updateMany({ where: { id, listing_id: listing.id }, data: { sort_order: index } });
  }
  return (await mediaOf(tx, listing.id)).map(toItem);
}

/**
 * Reserves the listing's one video slot and returns the object key the client then uploads to (through
 * `POST /v1/media/video/presign`, which signs it, and `confirm`, which flips the row to `ready`).
 */
export async function requestVideoSlot(
  tx: Tx,
  actor: Actor,
  input: { listing_id: string; content_type: string; size_bytes: number },
): Promise<{ media_id: string; object_key: string; content_type: string }> {
  const listing = await loadEditable(tx, actor, input.listing_id);
  if (!(VIDEO_TYPES as readonly string[]).includes(input.content_type)) throw new DomainError('unsupported_format');
  if (!(input.size_bytes > 0) || input.size_bytes > MAX_VIDEO_BYTES) throw new DomainError('file_too_large');
  const videos = (await mediaOf(tx, listing.id, 'video')).filter((v) => v.status !== 'failed');
  if (videos.length > 0) throw new DomainError('video_already_exists');

  const ext = input.content_type === 'video/webm' ? 'webm' : 'mp4';
  const key = `videos/${listing.id}/${Math.floor(Date.now() / 1000)}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
  const row = await tx.listingMedia.create({
    data: {
      listing_id: listing.id,
      storage_url: key,
      watermark_status: 'applied',
      watermarked_url: key,
      upload_source: 'owner_upload',
      is_primary: false,
      sort_order: -1,
      uploaded_by_id: actor.id,
      media_type: 'video',
      provider: 'r2',
      status: 'pending',
      size_bytes: input.size_bytes,
    },
  });
  return { media_id: row.id, object_key: key, content_type: input.content_type };
}
