/**
 * `listings` — the photo and video rows of a listing. These replace the `owner_*_media` RPCs (which stay registered for shipped
 * builds, S3.1) with the same operations as service functions.
 *
 * What is NOT here: the bytes. A client uploads straight to R2 through the presigned URLs of `/v1/media/*` (`apps/api`), which
 * mint the object key server-side; this file only records and arranges the rows, and refuses a key that is not under the
 * listing's own `listings/<id>/` prefix, so a lister cannot attach another listing's object.
 *
 * Replacing photos on a live listing (R3.5, AUD-008, DEC-2). A listing's approved photo set is stamped when it goes live and when a
 * revision is applied (`listings.approved_media_ids`). A photo added to an `active` or `under_offer` listing counts against it:
 * `photosReplacedRatio` (photos that are not in the approved set, over the size of that set) goes to `assessMaterialChange`, and
 * once it is above `MATERIAL_PHOTO_REPLACEMENT` (more than half) the photo is written HIDDEN (`pending_revision_id`) and attached
 * to the listing's pending revision (a new one, or the one that is open). Seekers keep seeing the approved photos; the moderator
 * applies the revision (the new photos go live) or rejects it (they are deleted), both by the revision's status
 * (`trg_listing_revision_media`). While a revision holds photos, taking an approved photo down or choosing a hidden one as the
 * cover is recorded in the revision (`changes.media`) and happens at apply, so the old gallery stays whole until then. A smaller
 * change applies at once, as before; its analysis job is queued by the trigger on `listing_media`.
 *
 * The video of a published listing (video audit, dec-20). Nothing can inspect a video the way the six checks inspect a photo, so a
 * video added to an `active`, `under_offer` or `paused` listing ALWAYS waits for a moderator: `requestVideoSlot` writes the row
 * hidden (`pending_revision_id`) and names the listing's pending revision `video` (a new one, or the one that is open). The same
 * revision door and trigger as the photos release it (apply) or delete it (reject, withdraw). **Replacing a video keeps the live one:**
 * the replacement waits beside it (one live video and one waiting video a listing, two partial unique indexes), seekers keep seeing
 * the approved video until a moderator approves, and the approval deletes the old video and releases the new in one statement
 * (`fn_revision_media_follow_status`); a rejection or a withdrawal deletes the replacement and leaves the old one. Taking your own
 * video down is never held. `expired` refuses a video (`invalid_status`, renew first: a renewal with unchanged wording is not
 * reviewed, so the video would go live unseen). The rule is also a trigger (`trg_listing_media_video_review`) and the confirm of the
 * upload a SQL door (`_confirm_video`), so neither another signed-in writer nor an upload that finishes after the listing went live
 * can put a video in front of seekers unreviewed. A listing that has a video is never auto-published (`has_video` in
 * `checks/eligibility.ts`): nobody could have looked at the video.
 *
 * **Paused is published, for photos and video alike.** A paused listing is hidden, but `resumeListing` puts it back with no review,
 * so what is added while it is paused is what seekers see on resume. Its photos therefore follow the replacement threshold of a live
 * listing and its video waits (see `isPublishedListing`); wording, price and location edits of a paused listing still apply at
 * once (documented limitation: the resume door does not look at them).
 */

import { DomainError } from '../../core/errors';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { deleteStorageObjects, storageObjectSize } from '../../storage';
import { checkUploadedObjects } from '../../storage/upload-size';
import { runChecks } from './checks';
import { findListing, findPendingRevision, mediaById, mediaOf, type ListingRecord, type MediaRecord, type RevisionRecord } from './queries';
import { liveContentOf, mediaPlanOf, proposeRevision, revisionHoldsPhotos, revisionHoldsVideo, withdrawRevisionRow, type RevisionMediaPlan } from './revisions';
import { assessMaterialChange, EDITABLE_STATUSES, MAX_PHOTOS, photosReplacedRatio, type ListingStatus, type MaterialReason } from './rules';

export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
/** The cap of one listing photo (DEC-10). Enforced on the stored object by `addMedia`, and by the analyze job before it downloads. */
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const VIDEO_TYPES = ['video/mp4', 'video/webm'] as const;
/**
 * A video slot whose upload was never confirmed (the app was killed between the request and the confirm) is abandoned after this
 * long: the next request takes the slot back instead of answering `video_already_exists` for ever. A presigned PUT lives five
 * minutes, so an hour is far past any upload that is still running.
 */
export const VIDEO_SLOT_STALE_MS = 60 * 60 * 1000;

export interface MediaItem {
  id: string;
  storage_url: string;
  is_primary: boolean;
  sort_order: number;
  media_type: 'image' | 'video';
  status: 'pending' | 'ready' | 'failed';
  /** The row waits for a moderator (a photo past the replacement threshold, any video of a published listing): seekers do not see it. */
  awaiting_review: boolean;
  created_at: string;
}

const toItem = (m: MediaRecord): MediaItem => ({
  id: m.id,
  storage_url: m.storage_url,
  is_primary: m.is_primary,
  sort_order: m.sort_order,
  media_type: m.media_type,
  status: m.status,
  awaiting_review: m.pending_revision_id !== null,
  created_at: m.created_at.toISOString(),
});

async function loadEditable(tx: Tx, actor: Actor, listingId: string): Promise<ListingRecord> {
  const listing = await findListing(tx, listingId);
  if (!listing || listing.deleted_at) throw new DomainError('not_found');
  assertCan(actor, 'listing.update', { listingOwnerId: listing.owner_id });
  if (!EDITABLE_STATUSES.includes(listing.status as ListingStatus)) throw new DomainError('invalid_status');
  return listing;
}

/**
 * The gallery as the lister sees it: the waiting photos are in it, the approved photos they took down while a revision waits are
 * not, and a cover chosen among the waiting photos is the cover.
 */
function listerView(rows: MediaRecord[], revision: RevisionRecord | null): MediaItem[] {
  const plan = mediaPlanOf(revision);
  const gone = new Set(plan.remove ?? []);
  const items = rows
    .filter((m) => !gone.has(m.id))
    .map((m) => (plan.primary && m.media_type === 'image' ? { ...toItem(m), is_primary: m.id === plan.primary } : toItem(m)));
  return items.sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.sort_order - b.sort_order);
}

async function galleryOf(tx: Tx, listingId: string): Promise<MediaItem[]> {
  return listerView(await mediaOf(tx, listingId), await findPendingRevision(tx, listingId));
}

/** Media of a listing the caller can see: photos first by cover and order, the video last. */
export async function listMedia(tx: Tx, actor: Actor, input: { listing_id: string }): Promise<MediaItem[]> {
  // permissions: n/a — owner-scoped read: row security returns the media only of a listing the caller may see.
  void actor;
  const listing = await findListing(tx, input.listing_id);
  if (!listing) throw new DomainError('not_found');
  return galleryOf(tx, input.listing_id);
}

// ---------------------------------------------------------------------------------------------
// Replacement of the approved photos on a live listing (R3.5)
// ---------------------------------------------------------------------------------------------

/**
 * A listing whose content seekers see, or will see on resume: media added to it is held for review (photos past the replacement
 * threshold, any video). `paused` counts: `resumeListing` re-publishes it with no review (see the header).
 */
const isPublishedListing = (l: ListingRecord): boolean => l.status === 'active' || l.status === 'under_offer' || l.status === 'paused';

/** The photos of the approved set that are still there, and the ones added since (hidden or not). */
function splitApproved(listing: ListingRecord, images: MediaRecord[]): { approved: MediaRecord[]; added: MediaRecord[] } {
  const stamped = new Set(listing.approved_media_ids);
  return { approved: images.filter((m) => stamped.has(m.id)), added: images.filter((m) => !stamped.has(m.id)) };
}

/** `assessMaterialChange` with the photo ratio of this edit: the reasons it gives (only `photos` can come from an empty edit). */
function materialReasons(listing: ListingRecord, addedAfter: number): MaterialReason[] {
  const ratio = photosReplacedRatio(listing.approved_media_ids.length, addedAfter);
  return assessMaterialChange(liveContentOf(listing), {}, { photosReplacedRatio: ratio }).reasons;
}

const withReason = (reasons: string[], reason: 'photos' | 'video'): string[] => (reasons.includes(reason) ? reasons : [...reasons, reason]);

/**
 * Rewrites the pending revision with a new photo plan (a revision is replaced by the next one, never edited), or opens one that
 * carries only media. `reason` is what the revision is named for (`photos`, or `video` for the listing's video). Returns the id the
 * waiting media should name.
 */
async function writeMediaRevision(
  tx: Tx,
  listing: ListingRecord,
  existing: RevisionRecord | null,
  plan: RevisionMediaPlan,
  reason: 'photos' | 'video' = 'photos',
): Promise<string> {
  const changes = { listing: (existing?.changes as { listing?: Record<string, unknown> } | null)?.listing ?? {}, media: plan };
  return proposeRevision(tx, listing, changes, withReason(existing?.reasons ?? [], reason), existing);
}

/**
 * After a photo or the video that waited was deleted: a revision that holds no photo or video any more and was only about them
 * goes away, and one that has other reasons stops naming `photos` or `video`.
 */
async function settleMediaRevision(tx: Tx, listing: ListingRecord): Promise<void> {
  const rev = await findPendingRevision(tx, listing.id);
  if (!rev || !(rev.reasons.includes('photos') || rev.reasons.includes('video'))) return;
  const keepPhotos = await revisionHoldsPhotos(tx, rev);
  const keepVideo = await revisionHoldsVideo(tx, rev);
  const others = rev.reasons.filter((r) => (r !== 'photos' || keepPhotos) && (r !== 'video' || keepVideo));
  if (others.length === rev.reasons.length) return;
  if (others.length === 0) {
    await withdrawRevisionRow(tx, rev.id, 'superseded');
    return;
  }
  const changes = { listing: (rev.changes as { listing?: Record<string, unknown> }).listing ?? {} };
  await proposeRevision(tx, listing, changes, others, rev);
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

  // A live listing's photo counts against its approved set; past the threshold it waits for a moderator (R3.5).
  let hold: RevisionRecord | null = null;
  let opened = false;
  if (isPublishedListing(listing)) {
    const pending = await findPendingRevision(tx, listing.id);
    const { added } = splitApproved(listing, existing);
    const material = materialReasons(listing, added.length + 1).includes('photos');
    if (material || (await revisionHoldsPhotos(tx, pending))) {
      const plan = mediaPlanOf(pending);
      const id = pending && pending.reasons.includes('photos') ? pending.id : await writeMediaRevision(tx, listing, pending, plan);
      opened = !pending || !pending.reasons.includes('photos');
      hold = (await tx.listingRevision.findFirst({ where: { id } }))!;
    }
  }

  // A waiting photo never takes the cover from a live one: the lister's choice is recorded in the revision and applies with it.
  const makePrimary = hold === null && (input.is_primary === true || existing.length === 0);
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
      pending_revision_id: hold?.id ?? null,
    },
  });
  if (hold && input.is_primary === true) {
    await writeMediaRevision(tx, listing, hold, { ...mediaPlanOf(hold), primary: row.id }); // the waiting photos move with it
  }
  // The six checks read the listing as it will be once the revision is applied, so run them with the first waiting photo in.
  if (hold && opened) {
    const fresh = await findListing(tx, listing.id);
    const rev = await findPendingRevision(tx, listing.id);
    if (fresh && rev) await runChecks(tx, fresh, { trigger: 'material_edit', revision: rev, record: true });
  }
  return toItem(row);
}

/**
 * Deletes one media row. If the cover goes, the next released photo becomes the cover so a listing always has one. While a
 * revision holds photos, taking down a photo of the approved set is recorded in it and carried out when it is applied (the
 * approved gallery stays whole for seekers until then); a photo that was waiting, or was never approved, is deleted at once.
 */
export async function deleteMedia(tx: Tx, actor: Actor, input: { listing_id: string; media_id: string }): Promise<{ id: string }> {
  const listing = await loadEditable(tx, actor, input.listing_id);
  const media = await mediaById(tx, input.media_id);
  if (!media || media.listing_id !== listing.id) throw new DomainError('media_not_found');

  const pending = await findPendingRevision(tx, listing.id);
  const waiting = media.pending_revision_id !== null;
  if (pending && !waiting && media.media_type === 'image' && listing.approved_media_ids.includes(media.id) && (await revisionHoldsPhotos(tx, pending))) {
    const plan = mediaPlanOf(pending);
    await writeMediaRevision(tx, listing, pending, { ...plan, remove: [...new Set([...(plan.remove ?? []), media.id])] });
    return { id: media.id };
  }

  await tx.listingMedia.deleteMany({ where: { id: media.id } });
  if (media.is_primary && media.media_type === 'image') {
    const next = (await mediaOf(tx, listing.id, 'image')).find((m) => m.pending_revision_id === null);
    if (next) await tx.listingMedia.updateMany({ where: { id: next.id }, data: { is_primary: true } });
  }
  if (pending && waiting) {
    const plan = mediaPlanOf(pending);
    if (plan.primary === media.id) await writeMediaRevision(tx, listing, pending, { ...plan, primary: null });
    await settleMediaRevision(tx, listing);
  }
  return { id: media.id };
}

/** Makes one photo the cover. A photo that waits for review becomes the cover when its revision is applied. */
export async function setPrimaryMedia(tx: Tx, actor: Actor, input: { listing_id: string; media_id: string }): Promise<MediaItem[]> {
  const listing = await loadEditable(tx, actor, input.listing_id);
  const media = await mediaById(tx, input.media_id);
  if (!media || media.listing_id !== listing.id || media.media_type !== 'image') throw new DomainError('media_not_found');

  const pending = await findPendingRevision(tx, listing.id);
  if (media.pending_revision_id !== null) {
    if (!pending) throw new DomainError('media_not_found');
    await writeMediaRevision(tx, listing, pending, { ...mediaPlanOf(pending), primary: media.id });
    return galleryOf(tx, listing.id);
  }
  if (pending && mediaPlanOf(pending).primary) await writeMediaRevision(tx, listing, pending, { ...mediaPlanOf(pending), primary: null });
  await tx.listingMedia.updateMany({ where: { listing_id: listing.id }, data: { is_primary: false } });
  await tx.listingMedia.updateMany({ where: { id: media.id }, data: { is_primary: true } });
  return galleryOf(tx, listing.id);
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
  return galleryOf(tx, listing.id);
}

/**
 * Reserves the listing's one video slot and returns the object key the client then uploads to (through
 * `POST /v1/media/video/presign`, which signs it, and `confirm`, which flips the row to `ready`).
 *
 * On a published listing the row is written HIDDEN and named by the listing's pending revision (reason `video`), BESIDE the live
 * video if there is one: the moderator applies it (the old video is deleted and the new one goes live in the same statement) or
 * rejects it (the row is deleted, the old video stays, and the cron reaps the object). Only one replacement can wait: a second
 * request is `video_already_exists` until the lister deletes the first (`deleteMedia`). On any other status a listing has one video:
 * delete it, then add. An abandoned slot (never confirmed, older than `VIDEO_SLOT_STALE_MS`) is taken back here, so one dead upload
 * cannot lock the listing out of a video.
 */
export async function requestVideoSlot(
  tx: Tx,
  actor: Actor,
  input: { listing_id: string; content_type: string; size_bytes: number },
): Promise<{ media_id: string; object_key: string; content_type: string }> {
  const listing = await loadEditable(tx, actor, input.listing_id);
  if (!(VIDEO_TYPES as readonly string[]).includes(input.content_type)) throw new DomainError('unsupported_format');
  if (!(input.size_bytes > 0) || input.size_bytes > MAX_VIDEO_BYTES) throw new DomainError('file_too_large');
  // an expired listing renews without review when its wording is unchanged, which would let a video through unseen: renew first
  if (listing.status === 'expired') throw new DomainError('invalid_status');

  let videos = (await mediaOf(tx, listing.id, 'video')).filter((v) => v.status !== 'failed');
  const now = Date.now();
  const stale = videos.filter((v) => v.status === 'pending' && now - v.created_at.getTime() > VIDEO_SLOT_STALE_MS);
  if (stale.length > 0) {
    await tx.listingMedia.deleteMany({ where: { id: { in: stale.map((v) => v.id) } } });
    await settleMediaRevision(tx, listing);
    videos = videos.filter((v) => !stale.some((x) => x.id === v.id));
  }
  // One live video and one waiting video a listing. On a published listing the live one stays while a replacement waits beside it,
  // so only a SECOND waiting video is refused (cancel the first with `deleteMedia`); anywhere else any video is the listing's video.
  const published = isPublishedListing(listing);
  const blocking = published ? videos.filter((v) => v.pending_revision_id !== null) : videos;
  if (blocking.length > 0) throw new DomainError('video_already_exists');

  let hold: RevisionRecord | null = null;
  let opened = false;
  if (isPublishedListing(listing)) {
    const pending = await findPendingRevision(tx, listing.id);
    opened = !pending || !pending.reasons.includes('video');
    const id = opened ? await writeMediaRevision(tx, listing, pending, mediaPlanOf(pending), 'video') : pending!.id;
    hold = (await tx.listingRevision.findFirst({ where: { id } }))!;
  }

  const ext = input.content_type === 'video/webm' ? 'webm' : 'mp4';
  const key = `videos/${listing.id}/${Math.floor(Date.now() / 1000)}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
  // `listing_media_one_video_per_listing` (a unique index) is the rule's last word: two requests racing past the check above
  // end here, and the loser is told what the person who lost would be told by the check.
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
      pending_revision_id: hold?.id ?? null,
    },
  }).catch((e: unknown) => {
    if ((e as { code?: string } | null)?.code === 'P2002') throw new DomainError('video_already_exists');
    throw e;
  });
  // The six checks read the listing as it will be once the revision is applied: record them for the moderator when it opens.
  if (hold && opened) {
    const fresh = await findListing(tx, listing.id);
    const rev = await findPendingRevision(tx, listing.id);
    if (fresh && rev) await runChecks(tx, fresh, { trigger: 'material_edit', revision: rev, record: true });
  }
  return { media_id: row.id, object_key: key, content_type: input.content_type };
}
