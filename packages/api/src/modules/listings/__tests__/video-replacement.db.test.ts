/**
 * Video audit, pass 2 (dec-20): replacing a video keeps the live one until a moderator approves; the confirm of an upload is a SQL
 * door that holds the review rule; abandoned slots are cleaned in SQL; a listing with a video is not auto-published; the two legacy
 * RPCs that wrote media rows are stubs. Against a real database as the real roles.
 */
import { describe, expect, it } from 'vitest';

import { deleteMedia, requestVideoSlot, VIDEO_SLOT_STALE_MS } from '../media';
import { approveRevision, rejectRevision, withdrawRevision } from '../revisions';
import { submitListing } from '../transitions';
import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { draftWithPhotos, trustedLister } from './checks-fixtures';

const d = describe.skipIf(!hasDatabase);

const MB = 1024 * 1024;
const video = { content_type: 'video/mp4', size_bytes: 5 * MB };
const keyOf = (listing: string, tag: string) => `videos/${listing}/1766200000-${tag}.mp4`;

type Actor = Awaited<ReturnType<World['asUser']>>;

/** A listing in `status` with four approved photos and a LIVE, confirmed video (a row that names no revision). */
async function listingWithLiveVideo(w: World, status = 'active') {
  const owner = await w.lister();
  const modId = await w.profile('moderator');
  const id = await w.listing(owner, { status, photos: 4 });
  const photos = (await w.rows<{ id: string }>(`SELECT id FROM listing_media WHERE listing_id = $1::uuid ORDER BY sort_order`, id)).map((r) => r.id);
  await w.rows(`UPDATE listings SET approved_media_ids = $2::uuid[] WHERE id = $1::uuid`, id, photos);
  const liveKey = keyOf(id, 'aaaaaaaa');
  const live = await w.one<{ id: string }>(
    `INSERT INTO listing_media (listing_id, storage_url, watermark_status, watermarked_url, upload_source, is_primary, sort_order, uploaded_by_id, media_type, provider, status, size_bytes)
     VALUES ($1::uuid, $2, 'applied', $2, 'owner_upload', false, -1, $3::uuid, 'video', 'r2', 'ready', 4000000) RETURNING id`, id, liveKey, owner);
  return { owner, modId, id, liveKey, liveId: live.id, photos, actor: await w.asUser(owner) };
}

/** What seekers are given of the video: the keys of the public view's video rows. */
async function publicVideoKeys(w: World, id: string): Promise<string[]> {
  await w.asService();
  return (await w.rows<{ storage_url: string }>(
    `SELECT storage_url FROM mobile_listing_media WHERE listing_id = $1::uuid AND media_type = 'video' ORDER BY storage_url`, id)).map((r) => r.storage_url);
}
const videoRows = async (w: World, id: string) => {
  await w.asService();
  return w.rows<{ id: string; storage_url: string; status: string; pending_revision_id: string | null }>(
    `SELECT id, storage_url, status::text, pending_revision_id FROM listing_media WHERE listing_id = $1::uuid AND media_type = 'video' ORDER BY created_at`, id);
};
const pendingRevision = async (w: World, id: string) => {
  await w.asService();
  return (await w.rows<{ id: string; reasons: string[] }>(`SELECT id, reasons FROM listing_revisions WHERE listing_id = $1::uuid AND status = 'pending'`, id))[0] ?? null;
};
/** The confirm route's SQL door, as the service role calls it: the upload at `oldKey` was copied to `newKey` and validated. */
async function confirmDoor(w: World, mediaId: string, oldKey: string, newKey: string, size = 5 * MB): Promise<string> {
  await w.asService();
  return (await w.one<{ r: string }>(`SELECT public._confirm_video($1::uuid, $2, $3, $4::bigint) AS r`, mediaId, oldKey, newKey, size)).r;
}
/** A video row as a DRAFT would have made it (`pending`, naming no revision) on a listing that is `status` now: the upload outlived the draft. */
async function lateRow(w: World, status: string) {
  const owner = await w.lister();
  const id = await w.listing(owner, { status, photos: 4 });
  const uploadKey = keyOf(id, 'a0a0a0a0');
  const row = await w.one<{ id: string }>(
    `INSERT INTO listing_media (listing_id, storage_url, watermark_status, watermarked_url, upload_source, is_primary, sort_order, uploaded_by_id, media_type, provider, status, size_bytes)
     VALUES ($1::uuid, $2, 'applied', $2, 'owner_upload', false, -1, $3::uuid, 'video', 'r2', 'pending', 5000000) RETURNING id`, id, uploadKey, owner);
  return { owner, id, uploadKey, mediaId: row.id };
}
/** Requests a replacement, as the lister, and confirms it through the door. */
async function replace(w: World, actor: Actor, id: string, tag: string) {
  await w.asUser(actor.id);
  const slot = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
  const outcome = await confirmDoor(w, slot.media_id, slot.object_key, keyOf(id, tag));
  await w.asUser(actor.id);
  return { slot, outcome, newKey: keyOf(id, tag) };
}

d('replacing a video: the live one stays until a moderator approves', () => {
  it.each(['active', 'under_offer', 'paused'])('on a %s listing the replacement waits beside the live video, which seekers keep seeing', (status) =>
    inWorld(async (w) => {
      const { id, actor, liveKey, liveId } = await listingWithLiveVideo(w, status);
      const { slot, outcome } = await replace(w, actor, id, 'bbbbbbbb');
      expect(outcome).toBe('ready'); // the request already named the revision, so the door only makes it ready

      const rows = await videoRows(w, id);
      expect(rows).toHaveLength(2);
      const live = rows.find((r) => r.id === liveId)!;
      const waiting = rows.find((r) => r.id === slot.media_id)!;
      expect(live).toMatchObject({ status: 'ready', pending_revision_id: null, storage_url: liveKey });
      expect(waiting).toMatchObject({ status: 'ready', storage_url: keyOf(id, 'bbbbbbbb') });
      expect(waiting.pending_revision_id).not.toBeNull();
      expect((await pendingRevision(w, id))!.reasons).toEqual(['video']);
      // seekers: only the approved video
      if (status !== 'paused') expect(await publicVideoKeys(w, id)).toEqual([liveKey]);
    }));

  it('approving deletes the old video and releases the new one in the same decision', () =>
    inWorld(async (w) => {
      const { id, actor, modId, liveKey, liveId } = await listingWithLiveVideo(w);
      const { slot, newKey } = await replace(w, actor, id, 'bbbbbbbb');
      const rev = (await pendingRevision(w, id))!;

      await approveRevision(w.tx, await w.asUser(modId), { id: rev.id });
      const rows = await videoRows(w, id);
      expect(rows.map((r) => r.id)).toEqual([slot.media_id]);
      expect(rows[0]).toMatchObject({ status: 'ready', pending_revision_id: null, storage_url: newKey });
      expect(rows.some((r) => r.id === liveId)).toBe(false);
      expect(await publicVideoKeys(w, id)).toEqual([newKey]);
      expect(await publicVideoKeys(w, id)).not.toContain(liveKey);
    }));

  it('rejecting deletes the replacement and leaves the live video exactly as it was', () =>
    inWorld(async (w) => {
      const { id, actor, modId, liveKey, liveId } = await listingWithLiveVideo(w);
      await replace(w, actor, id, 'bbbbbbbb');
      const rev = (await pendingRevision(w, id))!;

      await rejectRevision(w.tx, await w.asUser(modId), { id: rev.id, reason_code: 'other', note: 'not the property' });
      const rows = await videoRows(w, id);
      expect(rows.map((r) => r.id)).toEqual([liveId]);
      expect(rows[0]).toMatchObject({ storage_url: liveKey, status: 'ready', pending_revision_id: null });
      expect(await publicVideoKeys(w, id)).toEqual([liveKey]);
    }));

  it('the lister withdrawing the edit deletes the replacement and leaves the live video', () =>
    inWorld(async (w) => {
      const { id, actor, liveId } = await listingWithLiveVideo(w);
      await replace(w, actor, id, 'bbbbbbbb');
      const rev = (await pendingRevision(w, id))!;
      await w.asUser(actor.id);
      await withdrawRevision(w.tx, actor, { id: rev.id });
      expect((await videoRows(w, id)).map((r) => r.id)).toEqual([liveId]);
    }));

  it('only one replacement can wait; the lister cancels it with deleteMedia and may start another', () =>
    inWorld(async (w) => {
      const { id, actor, liveId } = await listingWithLiveVideo(w);
      const first = await replace(w, actor, id, 'bbbbbbbb');
      await w.asUser(actor.id);
      expect(await w.refusal(() => requestVideoSlot(w.tx, actor, { listing_id: id, ...video }))).toBe('video_already_exists');

      await deleteMedia(w.tx, actor, { listing_id: id, media_id: first.slot.media_id });
      expect((await videoRows(w, id)).map((r) => r.id)).toEqual([liveId]); // the live one is untouched
      expect(await pendingRevision(w, id)).toBeNull(); // the revision was only about the video: it went with it
      await w.asUser(actor.id);
      await expect(requestVideoSlot(w.tx, actor, { listing_id: id, ...video })).resolves.toBeDefined();
    }));

  it('deleting the live video while a replacement waits takes only the live one; the replacement still needs its approval', () =>
    inWorld(async (w) => {
      const { id, actor, modId, liveId } = await listingWithLiveVideo(w);
      const { slot } = await replace(w, actor, id, 'bbbbbbbb');
      await w.asUser(actor.id);
      await deleteMedia(w.tx, actor, { listing_id: id, media_id: liveId });
      expect((await videoRows(w, id)).map((r) => r.id)).toEqual([slot.media_id]);
      expect(await publicVideoKeys(w, id)).toEqual([]); // no video until it is approved

      const rev = (await pendingRevision(w, id))!;
      await approveRevision(w.tx, await w.asUser(modId), { id: rev.id });
      expect(await publicVideoKeys(w, id)).toEqual([keyOf(id, 'bbbbbbbb')]);
    }));

  it('approving while the replacement was never confirmed drops it: the old video stays and nothing unseen can go live later', () =>
    inWorld(async (w) => {
      const { id, actor, modId, liveKey, liveId } = await listingWithLiveVideo(w);
      await w.asUser(actor.id);
      const slot = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video }); // requested, never uploaded or confirmed
      const rev = (await pendingRevision(w, id))!;

      await approveRevision(w.tx, await w.asUser(modId), { id: rev.id });
      const rows = await videoRows(w, id);
      expect(rows.map((r) => r.id)).toEqual([liveId]); // not released, not replaced
      expect(await publicVideoKeys(w, id)).toEqual([liveKey]);
      // and a late confirm of the dropped upload has nothing to make ready
      expect(await confirmDoor(w, slot.media_id, slot.object_key, keyOf(id, 'cccccccc'))).toBe('not_found');
    }));

  it('a revision that carries a waiting photo and a replacement video releases both and deletes only the old video', () =>
    inWorld(async (w) => {
      const { id, owner, actor, modId } = await listingWithLiveVideo(w);
      const { slot } = await replace(w, actor, id, 'bbbbbbbb');
      const rev = (await pendingRevision(w, id))!;
      await w.rows(
        `INSERT INTO listing_media (listing_id, storage_url, watermark_status, watermarked_url, upload_source, is_primary, sort_order, uploaded_by_id, media_type, provider, status, pending_revision_id)
         VALUES ($1::uuid, $2, 'applied', $2, 'owner_upload', false, 9, $3::uuid, 'image', 'r2', 'ready', $4::uuid)`, id, `listings/${id}/waiting.webp`, owner, rev.id);
      await approveRevision(w.tx, await w.asUser(modId), { id: rev.id });
      await w.asService();
      expect((await videoRows(w, id)).map((r) => r.id)).toEqual([slot.media_id]);
      expect((await w.rows<{ pending_revision_id: string | null }>(`SELECT pending_revision_id FROM listing_media WHERE listing_id = $1::uuid AND media_type = 'image'`, id)).every((r) => r.pending_revision_id === null)).toBe(true);
    }));

  it('a second WAITING video is refused by the database itself, not only by the service', () =>
    inWorld(async (w) => {
      const { id, owner, actor } = await listingWithLiveVideo(w);
      await replace(w, actor, id, 'bbbbbbbb');
      const rev = (await pendingRevision(w, id))!;
      await w.asUser(owner);
      expect(await w.refusal(() => w.rows(
        `INSERT INTO listing_media (listing_id, storage_url, watermark_status, watermarked_url, upload_source, is_primary, sort_order, uploaded_by_id, media_type, provider, status, pending_revision_id)
         VALUES ($1::uuid, $2, 'applied', $2, 'owner_upload', false, -1, $3::uuid, 'video', 'r2', 'pending', $4::uuid)`, id, keyOf(id, 'dddddddd'), owner, rev.id)))
        .toContain('listing_media_one_waiting_video');
    }));

  it('on a listing that is not published a second video is refused (delete, then add): nobody sees the first', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const id = await w.listing(owner, { status: 'draft', photos: 4 });
      const actor = await w.asUser(owner);
      await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      expect(await w.refusal(() => requestVideoSlot(w.tx, actor, { listing_id: id, ...video }))).toBe('video_already_exists');
    }));

  it('an unconfirmed live slot older than an hour is taken back, and so is an unconfirmed replacement', () =>
    inWorld(async (w) => {
      const { id, actor } = await listingWithLiveVideo(w);
      await w.asUser(actor.id);
      const first = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video }); // a replacement that was never confirmed
      await w.asService();
      await w.rows(`UPDATE listing_media SET created_at = now() - ($2 || ' milliseconds')::interval WHERE id = $1::uuid`, first.media_id, String(VIDEO_SLOT_STALE_MS + 1000));
      await w.asUser(actor.id);
      const second = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      expect(second.media_id).not.toBe(first.media_id);
      expect((await videoRows(w, id)).filter((r) => r.pending_revision_id !== null)).toHaveLength(1);
    }));
});

d('the confirm door (_confirm_video)', () => {
  it('a draft listing: the row is ready, names no revision, and the key is the validated copy', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const id = await w.listing(owner, { status: 'draft', photos: 4 });
      const actor = await w.asUser(owner);
      const slot = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      expect(await confirmDoor(w, slot.media_id, slot.object_key, keyOf(id, 'eeeeeeee'), 4_321_000)).toBe('ready');
      const row = (await videoRows(w, id))[0]!;
      expect(row).toMatchObject({ status: 'ready', pending_revision_id: null, storage_url: keyOf(id, 'eeeeeeee') });
      expect((await w.one<{ watermarked_url: string; size_bytes: number }>(`SELECT watermarked_url, size_bytes FROM listing_media WHERE id = $1::uuid`, slot.media_id)))
        .toEqual({ watermarked_url: keyOf(id, 'eeeeeeee'), size_bytes: 4_321_000 });
    }));

  it.each(['active', 'under_offer', 'paused'])('a row requested on a draft whose listing is %s by the time the upload finishes is HELD, not made public', (status) =>
    inWorld(async (w) => {
      const { id, mediaId, uploadKey } = await lateRow(w, status);
      expect(await confirmDoor(w, mediaId, uploadKey, keyOf(id, 'ffffffff'))).toBe('held');
      const row = (await videoRows(w, id))[0]!;
      expect(row.status).toBe('ready');
      expect(row.pending_revision_id).not.toBeNull();
      expect((await pendingRevision(w, id))!.reasons).toEqual(['video']);
      expect(await publicVideoKeys(w, id)).toEqual([]);
    }));

  it('the held row joins the revision that is already open and keeps its other reasons', () =>
    inWorld(async (w) => {
      const { id, owner, mediaId, uploadKey } = await lateRow(w, 'active');
      const rev = await w.one<{ id: string }>(
        `INSERT INTO listing_revisions (listing_id, requested_by, changes, reasons) VALUES ($1::uuid, $2::uuid, '{"listing":{"price":900000}}'::jsonb, ARRAY['price_change']) RETURNING id`, id, owner);
      expect(await confirmDoor(w, mediaId, uploadKey, keyOf(id, 'ffffffff'))).toBe('held');
      expect((await pendingRevision(w, id))).toEqual({ id: rev.id, reasons: ['price_change', 'video'] });
    }));

  it('a late upload is not held a second time once a moderator has approved the revision it joined', () =>
    inWorld(async (w) => {
      const { id, mediaId, uploadKey } = await lateRow(w, 'active');
      expect(await confirmDoor(w, mediaId, uploadKey, keyOf(id, 'ffffffff'))).toBe('held');
      const modId = await w.profile('moderator');
      const rev = (await pendingRevision(w, id))!;
      await approveRevision(w.tx, await w.asUser(modId), { id: rev.id });
      expect(await publicVideoKeys(w, id)).toEqual([keyOf(id, 'ffffffff')]); // it was reviewed with the revision, then released
    }));

  it('is idempotent: a second confirm of a ready row changes nothing; a wrong upload key or a failed row is not_pending', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const id = await w.listing(owner, { status: 'draft', photos: 4 });
      const actor = await w.asUser(owner);
      const slot = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      expect(await confirmDoor(w, slot.media_id, 'videos/not/the-upload.mp4', keyOf(id, '11111111'))).toBe('not_pending');
      expect(await confirmDoor(w, slot.media_id, slot.object_key, keyOf(id, '22222222'))).toBe('ready');
      expect(await confirmDoor(w, slot.media_id, slot.object_key, keyOf(id, '33333333'))).toBe('already_ready');
      expect((await videoRows(w, id))[0]!.storage_url).toBe(keyOf(id, '22222222')); // the first copy won, the second did not move the row

      await w.rows(`UPDATE listing_media SET status = 'failed' WHERE id = $1::uuid`, slot.media_id);
      expect(await confirmDoor(w, slot.media_id, keyOf(id, '22222222'), keyOf(id, '44444444'))).toBe('not_pending');
      expect(await confirmDoor(w, '00000000-0000-4000-8000-000000000000', 'x', 'y')).toBe('not_found');
    }));

  it.each(['expired', 'removed', 'archived'])('a listing that is %s no longer takes a video: nothing is made ready', (status) =>
    inWorld(async (w) => {
      const { id, mediaId, uploadKey } = await lateRow(w, status);
      expect(await confirmDoor(w, mediaId, uploadKey, keyOf(id, '55555555'))).toBe('listing_closed');
      expect((await videoRows(w, id))[0]!.status).toBe('pending');
    }));

  it('is closed to every role but the service role', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const id = await w.listing(owner, { status: 'draft', photos: 4 });
      const actor = await w.asUser(owner);
      const slot = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      await w.asUser(owner);
      expect(await w.refusal(() => w.rows(`SELECT public._confirm_video($1::uuid, $2, $3, 1::bigint)`, slot.media_id, slot.object_key, keyOf(id, '66666666')))).not.toBeNull();
      expect(await w.refusal(() => w.rows(`SELECT public._prune_stale_video_slots(interval '0 seconds')`))).not.toBeNull();
    }));
});

d('abandoned video slots (_prune_stale_video_slots)', () => {
  const age = (w: World, mediaId: string, hours: number) =>
    w.rows(`UPDATE listing_media SET created_at = now() - ($2 || ' hours')::interval WHERE id = $1::uuid`, mediaId, String(hours));
  const prune = async (w: World) => {
    await w.asService();
    return (await w.one<{ n: number }>(`SELECT public._prune_stale_video_slots(interval '24 hours') AS n`)).n;
  };

  it('deletes a stale unconfirmed or failed slot, keeps a recent one and every ready video', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const draft = await w.listing(owner, { status: 'draft', photos: 4 });
      const actor = await w.asUser(owner);
      const stale = await requestVideoSlot(w.tx, actor, { listing_id: draft, ...video });
      await w.asService();
      await age(w, stale.media_id, 30);
      expect(await prune(w)).toBe(1);
      expect(await videoRows(w, draft)).toHaveLength(0);

      await w.asUser(owner);
      const recent = await requestVideoSlot(w.tx, actor, { listing_id: draft, ...video });
      await w.asService();
      await age(w, recent.media_id, 2);
      expect(await prune(w)).toBe(0);

      await confirmDoor(w, recent.media_id, recent.object_key, keyOf(draft, '77777777'));
      await age(w, recent.media_id, 100);
      expect(await prune(w)).toBe(0); // ready is never pruned, however old
      expect(await videoRows(w, draft)).toHaveLength(1);
    }));

  it('a stale replacement that waits on a revision is pruned too, and a revision that was only about it is withdrawn', () =>
    inWorld(async (w) => {
      const { id, actor, liveId } = await listingWithLiveVideo(w);
      await w.asUser(actor.id);
      const slot = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      await w.asService();
      await age(w, slot.media_id, 30);
      expect(await prune(w)).toBe(1);
      expect((await videoRows(w, id)).map((r) => r.id)).toEqual([liveId]); // the live video is untouched
      expect(await pendingRevision(w, id)).toBeNull();
      expect((await w.one<{ status: string; reason_code: string }>(`SELECT status::text, reason_code FROM listing_revisions WHERE listing_id = $1::uuid`, id)))
        .toEqual({ status: 'withdrawn', reason_code: 'superseded' });
    }));

  it('a revision with other reasons survives and only stops naming "video"', () =>
    inWorld(async (w) => {
      const { id, actor } = await listingWithLiveVideo(w);
      await w.asUser(actor.id);
      const slot = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      await w.asService();
      await w.rows(`UPDATE listing_revisions SET reasons = ARRAY['price_change','video'], changes = '{"listing":{"price":900000}}'::jsonb WHERE listing_id = $1::uuid AND status = 'pending'`, id);
      await age(w, slot.media_id, 30);
      expect(await prune(w)).toBe(1);
      expect((await pendingRevision(w, id))!.reasons).toEqual(['price_change']);
    }));

  it('a revision that still holds a photo survives with no "video" reason', () =>
    inWorld(async (w) => {
      const { id, actor, owner } = await listingWithLiveVideo(w);
      await w.asUser(actor.id);
      const slot = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      const rev = (await pendingRevision(w, id))!;
      await w.rows(
        `INSERT INTO listing_media (listing_id, storage_url, watermark_status, watermarked_url, upload_source, is_primary, sort_order, uploaded_by_id, media_type, provider, status, pending_revision_id)
         VALUES ($1::uuid, $2, 'applied', $2, 'owner_upload', false, 9, $3::uuid, 'image', 'r2', 'ready', $4::uuid)`, id, `listings/${id}/waiting.webp`, owner, rev.id);
      await w.rows(`UPDATE listing_revisions SET reasons = ARRAY['photos', 'video'] WHERE id = $1::uuid`, rev.id); // what the service writes when both wait
      await age(w, slot.media_id, 30);
      expect(await prune(w)).toBe(1);
      expect((await pendingRevision(w, id))!.reasons).toEqual(['photos']);

      // a revision that names only "video" but holds a photo (not something the service writes) is never left with no reason at all
      const orphan = await listingWithLiveVideo(w);
      await w.asUser(orphan.actor.id);
      const second = await requestVideoSlot(w.tx, orphan.actor, { listing_id: orphan.id, ...video });
      const rev2 = (await pendingRevision(w, orphan.id))!;
      await w.rows(
        `INSERT INTO listing_media (listing_id, storage_url, watermark_status, watermarked_url, upload_source, is_primary, sort_order, uploaded_by_id, media_type, provider, status, pending_revision_id)
         VALUES ($1::uuid, $2, 'applied', $2, 'owner_upload', false, 9, $3::uuid, 'image', 'r2', 'ready', $4::uuid)`, orphan.id, `listings/${orphan.id}/w.webp`, orphan.owner, rev2.id);
      await age(w, second.media_id, 30);
      expect(await prune(w)).toBe(1);
      expect((await pendingRevision(w, orphan.id))!.reasons).toEqual(['photos']);
    }));
});

d('a listing with a video is never auto-published', () => {
  it('a trusted lister with a clean listing and no video is published at once; with a video it waits for a moderator', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const plain = await draftWithPhotos(w, owner);
      expect((await submitListing(w.tx, await w.asUser(owner), { id: plain })).status).toBe('active');

      await w.asService();
      const withVideo = await draftWithPhotos(w, owner);
      const actor = await w.asUser(owner);
      await requestVideoSlot(w.tx, actor, { listing_id: withVideo, ...video });
      const result = await submitListing(w.tx, actor, { id: withVideo });
      expect(result).toMatchObject({ status: 'pending_review', auto_published: false, published_at: null });
    }));
});

d('the legacy media RPCs are stubs (owner_add_listing_media, owner_request_video_upload)', () => {
  it.each(['active', 'paused', 'draft'])('on a %s listing neither one inserts a row: both answer gone_upgrade_required', (status) =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const id = await w.listing(owner, { status, photos: 2 });
      await w.asUser(owner);
      const before = (await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM listing_media WHERE listing_id = $1::uuid`, id)).n;
      expect(await w.refusal(() => w.rows(`SELECT public.owner_add_listing_media($1::uuid, $2, false, 0)`, id, `listings/${id}/x.webp`))).toContain('gone_upgrade_required');
      expect(await w.refusal(() => w.rows(`SELECT public.owner_request_video_upload($1::uuid, 'video/mp4', 1000)`, id))).toContain('gone_upgrade_required');
      await w.asService();
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM listing_media WHERE listing_id = $1::uuid`, id)).n).toBe(before);
    }));
});
