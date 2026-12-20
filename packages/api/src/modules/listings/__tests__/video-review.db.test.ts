/**
 * Video audit (dec-20): the video of a published listing goes through the same revision review as photos. Against a real database as
 * the real roles: the hidden row, the public reads, apply, reject, replace, the abandoned slot, the legacy RPC, the trigger.
 */
import { describe, expect, it } from 'vitest';

import { addMedia, deleteMedia, listMedia, requestVideoSlot, VIDEO_SLOT_STALE_MS, type MediaStorageDeps } from '../media';
import { approveRevision, rejectRevision, withdrawRevision } from '../revisions';
import { updateListing } from '../service';
import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';

const d = describe.skipIf(!hasDatabase);

const stored: MediaStorageDeps = { objectSize: async () => 1024, deleteObjects: async () => {} };
const MB = 1024 * 1024;
const video = { content_type: 'video/mp4', size_bytes: 5 * MB };

type Actor = Awaited<ReturnType<World['asUser']>>;

/** A listing with four approved photos, in `status`. */
async function listingWith(w: World, status: string) {
  const owner = await w.lister();
  const modId = await w.profile('moderator');
  const id = await w.listing(owner, { status, photos: 4 });
  const old = (await w.rows<{ id: string }>(`SELECT id FROM listing_media WHERE listing_id = $1::uuid ORDER BY sort_order`, id)).map((r) => r.id);
  await w.rows(`UPDATE listings SET approved_media_ids = $2::uuid[] WHERE id = $1::uuid`, id, old);
  return { owner, modId, id, old, actor: await w.asUser(owner) };
}

/** The confirm route, as the service role does it. */
async function confirm(w: World, mediaId: string) {
  await w.asService();
  await w.rows(`UPDATE listing_media SET status = 'ready' WHERE id = $1::uuid`, mediaId);
}

/** What a seeker is shown of the video: the public view, and the same view as a signed-in stranger. */
async function publicVideos(w: World, id: string): Promise<number> {
  await w.asService();
  return (await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM mobile_listing_media WHERE listing_id = $1::uuid AND media_type = 'video'`, id)).n;
}
async function strangerVideos(w: World, id: string): Promise<number> {
  await w.asService();
  await w.asUser(await w.profile('user'));
  const n = (await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM mobile_listing_media WHERE listing_id = $1::uuid AND media_type = 'video'`, id)).n;
  expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM listing_media WHERE listing_id = $1::uuid AND media_type = 'video'`, id)).n).toBe(0);
  await w.asService();
  return n;
}
const pendingRevision = async (w: World, id: string) => {
  await w.asService();
  return (await w.rows<{ id: string; reasons: string[] }>(`SELECT id, reasons FROM listing_revisions WHERE listing_id = $1::uuid AND status = 'pending'`, id))[0] ?? null;
};

d('the video of a listing that is not published yet', () => {
  it.each(['draft', 'pending_review', 'rejected'])('on a %s listing it is attached at once: no revision, nothing to wait for', (status) =>
    inWorld(async (w) => {
      const { id, actor } = await listingWith(w, status);
      const slot = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      expect(slot.object_key).toMatch(new RegExp(`^videos/${id}/\\d+-[0-9a-f]{8}\\.mp4$`));
      await w.asService();
      const row = await w.one<{ pending_revision_id: string | null; status: string; media_type: string; size_bytes: number }>(
        `SELECT pending_revision_id, status::text, media_type::text, size_bytes FROM listing_media WHERE id = $1::uuid`, slot.media_id);
      expect(row).toMatchObject({ pending_revision_id: null, status: 'pending', media_type: 'video', size_bytes: 5 * MB });
      expect(await pendingRevision(w, id)).toBeNull();
    }));
});

d('the video of a published listing waits for a moderator', () => {
  it.each(['active', 'under_offer', 'paused'])('on a %s listing: the row is hidden and a revision named "video" is open', (status) =>
    inWorld(async (w) => {
      const { id, actor, owner } = await listingWith(w, status);
      const slot = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      await confirm(w, slot.media_id);

      const rev = await pendingRevision(w, id);
      expect(rev?.reasons).toEqual(['video']);
      await w.asService();
      expect((await w.one<{ pending_revision_id: string }>(`SELECT pending_revision_id FROM listing_media WHERE id = $1::uuid`, slot.media_id)).pending_revision_id).toBe(rev!.id);

      // a confirmed (ready) video is still not shown: to seekers, to a signed-in stranger
      expect(await publicVideos(w, id)).toBe(0);
      expect(await strangerVideos(w, id)).toBe(0);

      // the lister sees it, and is told it waits
      await w.asUser(owner);
      const mine = (await listMedia(w.tx, actor, { listing_id: id })).find((m) => m.media_type === 'video');
      expect(mine).toMatchObject({ id: slot.media_id, status: 'ready', awaiting_review: true });
      // approved photos are untouched by it
      expect((await listMedia(w.tx, actor, { listing_id: id })).filter((m) => m.media_type === 'image').every((m) => !m.awaiting_review)).toBe(true);
    }));

  it('approving the revision puts the video in front of seekers', () =>
    inWorld(async (w) => {
      const { id, actor, modId, old } = await listingWith(w, 'active');
      const slot = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      await confirm(w, slot.media_id);
      const rev = (await pendingRevision(w, id))!;

      const mod = await w.asUser(modId);
      await approveRevision(w.tx, mod, { id: rev.id });
      await w.asService();
      expect((await w.one<{ pending_revision_id: string | null }>(`SELECT pending_revision_id FROM listing_media WHERE id = $1::uuid`, slot.media_id)).pending_revision_id).toBeNull();
      expect(await publicVideos(w, id)).toBe(1);
      expect(await strangerVideos(w, id)).toBe(1);
      expect((await w.one<{ status: string }>(`SELECT status::text FROM listing_revisions WHERE id = $1::uuid`, rev.id)).status).toBe('applied');
      // the approved PHOTO set is the photos: a video is not in it
      expect((await w.one<{ ids: string[] }>(`SELECT approved_media_ids AS ids FROM listings WHERE id = $1::uuid`, id)).ids.sort()).toEqual([...old].sort());
    }));

  it('an approved but unconfirmed upload is still not shown (the file may not exist)', () =>
    inWorld(async (w) => {
      const { id, actor, modId } = await listingWith(w, 'active');
      await requestVideoSlot(w.tx, actor, { listing_id: id, ...video }); // never confirmed: status stays pending
      const rev = (await pendingRevision(w, id))!;
      await approveRevision(w.tx, await w.asUser(modId), { id: rev.id });
      expect(await publicVideos(w, id)).toBe(0);
    }));

  it('rejecting the revision deletes the video row and keeps the listing as it was', () =>
    inWorld(async (w) => {
      const { id, actor, modId, old } = await listingWith(w, 'active');
      const slot = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      await confirm(w, slot.media_id);
      const rev = (await pendingRevision(w, id))!;

      await rejectRevision(w.tx, await w.asUser(modId), { id: rev.id, reason_code: 'poor_photos' });
      await w.asService();
      expect(await w.rows(`SELECT 1 FROM listing_media WHERE id = $1::uuid`, slot.media_id)).toHaveLength(0);
      expect(await publicVideos(w, id)).toBe(0);
      expect((await w.rows<{ id: string }>(`SELECT id FROM listing_media WHERE listing_id = $1::uuid AND media_type = 'image'`, id)).map((r) => r.id).sort()).toEqual([...old].sort());
      // the slot is free again
      await w.asUser((await w.one<{ owner_id: string }>(`SELECT owner_id FROM listings WHERE id = $1::uuid`, id)).owner_id);
      await expect(requestVideoSlot(w.tx, actor, { listing_id: id, ...video })).resolves.toMatchObject({ content_type: 'video/mp4' });
    }));

  it('the lister withdrawing the revision deletes the waiting video', () =>
    inWorld(async (w) => {
      const { id, actor } = await listingWith(w, 'active');
      const slot = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      const rev = (await pendingRevision(w, id))!;
      await w.asUser(actor.id);
      await withdrawRevision(w.tx, actor, { id: rev.id });
      await w.asService();
      expect(await w.rows(`SELECT 1 FROM listing_media WHERE id = $1::uuid`, slot.media_id)).toHaveLength(0);
    }));

  it('deleting the waiting video closes the revision that was only about it', () =>
    inWorld(async (w) => {
      const { id, actor } = await listingWith(w, 'active');
      const slot = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      expect((await pendingRevision(w, id))?.reasons).toEqual(['video']);
      await w.asUser(actor.id);
      await deleteMedia(w.tx, actor, { listing_id: id, media_id: slot.media_id });
      expect(await pendingRevision(w, id)).toBeNull();
    }));

  it('a revision that also holds photos keeps the photos when the video goes, and stops naming "video"', () =>
    inWorld(async (w) => {
      const { id, actor } = await listingWith(w, 'active');
      for (let i = 0; i < 3; i++) await addMedia(w.tx, actor, { listing_id: id, storage_url: `listings/${id}/${crypto.randomUUID()}.webp` }, stored);
      expect((await pendingRevision(w, id))?.reasons).toEqual(['photos']);
      await w.asUser(actor.id);
      const slot = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      const both = (await pendingRevision(w, id))!;
      expect([...both.reasons].sort()).toEqual(['photos', 'video']);
      await w.asService();
      const photosWaiting = (await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM listing_media WHERE pending_revision_id = $1::uuid AND media_type = 'image'`, both.id)).n;
      expect(photosWaiting).toBe(1);

      await w.asUser(actor.id);
      await deleteMedia(w.tx, actor, { listing_id: id, media_id: slot.media_id });
      const left = (await pendingRevision(w, id))!;
      expect(left.reasons).toEqual(['photos']);
      await w.asService();
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM listing_media WHERE pending_revision_id = $1::uuid AND media_type = 'image'`, left.id)).n).toBe(photosWaiting);
    }));

  it('a wording edit keeps a waiting video (and its reason); a photo added beside it is not dragged into the revision', () =>
    inWorld(async (w) => {
      const { id, actor } = await listingWith(w, 'active');
      const slot = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      await updateListing(w.tx, actor, { id, title: 'A brighter two bedroom apartment in Bole' });
      const rev = (await pendingRevision(w, id))!;
      expect(rev.reasons).toEqual(['video']);
      await w.asService();
      expect((await w.one<{ pending_revision_id: string }>(`SELECT pending_revision_id FROM listing_media WHERE id = $1::uuid`, slot.media_id)).pending_revision_id).toBe(rev.id);

      // 1 of 4 photos is not a material replacement: it is applied at once, as before
      await w.asUser(actor.id);
      const photo = await addMedia(w.tx, actor, { listing_id: id, storage_url: `listings/${id}/${crypto.randomUUID()}.webp` }, stored);
      expect(photo.awaiting_review).toBe(false);
      expect((await pendingRevision(w, id))?.reasons).toEqual(['video']);
    }));
});

d('one video, replaced by delete then add', () => {
  it('the second request is refused while a video exists, and a failed upload does not count', () =>
    inWorld(async (w) => {
      const { id, actor } = await listingWith(w, 'draft');
      const first = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      expect(await w.refusal(() => requestVideoSlot(w.tx, actor, { listing_id: id, ...video }))).toBe('video_already_exists');
      await w.asService();
      await w.rows(`UPDATE listing_media SET status = 'failed' WHERE id = $1::uuid`, first.media_id);
      await w.asUser(actor.id);
      await expect(requestVideoSlot(w.tx, actor, { listing_id: id, ...video })).resolves.toBeTruthy();
    }));

  it('replacing the live video: the old one goes at once, the new one waits, seekers see no video until it is approved', () =>
    inWorld(async (w) => {
      const { id, actor, modId } = await listingWith(w, 'active');
      // a live, approved video (put in place as a moderator-approved one)
      await w.asService();
      const liveId = (await w.one<{ id: string }>(
        `INSERT INTO listing_media (listing_id, storage_url, watermark_status, upload_source, is_primary, sort_order, uploaded_by_id, media_type, provider, status, size_bytes)
         VALUES ($1::uuid, $2, 'applied', 'owner_upload', false, -1, $3::uuid, 'video', 'r2', 'ready', 1000) RETURNING id`,
        id, `videos/${id}/old.mp4`, actor.id)).id;
      expect(await publicVideos(w, id)).toBe(1);

      await w.asUser(actor.id);
      await deleteMedia(w.tx, actor, { listing_id: id, media_id: liveId });
      const fresh = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video, content_type: 'video/webm' });
      expect(fresh.object_key).toMatch(/\.webm$/);
      await confirm(w, fresh.media_id);
      expect(await publicVideos(w, id)).toBe(0);

      const rev = (await pendingRevision(w, id))!;
      await approveRevision(w.tx, await w.asUser(modId), { id: rev.id });
      expect(await publicVideos(w, id)).toBe(1);
    }));

  it('an upload that was never confirmed frees its slot after an hour, and not before', () =>
    inWorld(async (w) => {
      const { id, actor } = await listingWith(w, 'draft');
      const stuck = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      expect(await w.refusal(() => requestVideoSlot(w.tx, actor, { listing_id: id, ...video }))).toBe('video_already_exists');

      await w.asService();
      await w.rows(`UPDATE listing_media SET created_at = now() - make_interval(secs => $2) WHERE id = $1::uuid`, stuck.media_id, VIDEO_SLOT_STALE_MS / 1000 + 60);
      await w.asUser(actor.id);
      const again = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      expect(again.media_id).not.toBe(stuck.media_id);
      await w.asService();
      expect(await w.rows(`SELECT 1 FROM listing_media WHERE id = $1::uuid`, stuck.media_id)).toHaveLength(0);
    }));

  it('an abandoned slot that was waiting on a revision takes the revision with it', () =>
    inWorld(async (w) => {
      const { id, actor } = await listingWith(w, 'active');
      const stuck = await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      await w.asService();
      await w.rows(`UPDATE listing_media SET created_at = now() - interval '3 hours' WHERE id = $1::uuid`, stuck.media_id);
      await w.asUser(actor.id);
      await requestVideoSlot(w.tx, actor, { listing_id: id, ...video });
      // one revision, one waiting video: the new one
      const rev = (await pendingRevision(w, id))!;
      await w.asService();
      const waiting = await w.rows<{ id: string }>(`SELECT id FROM listing_media WHERE pending_revision_id = $1::uuid`, rev.id);
      expect(waiting).toHaveLength(1);
      expect(waiting[0]!.id).not.toBe(stuck.media_id);
    }));
});

d('what the lister may ask for', () => {
  it('an expired listing is refused: renew first (a renewal with unchanged wording is not reviewed)', () =>
    inWorld(async (w) => {
      const { id, actor } = await listingWith(w, 'expired');
      expect(await w.refusal(() => requestVideoSlot(w.tx, actor, { listing_id: id, ...video }))).toBe('invalid_status');
    }));

  it('only the owner: another user finds no such listing, and staff are refused', () =>
    inWorld(async (w) => {
      const { id } = await listingWith(w, 'active');
      await w.asService();
      const other = await w.asUser(await w.lister());
      expect(await w.refusal(() => requestVideoSlot(w.tx, other, { listing_id: id, ...video }))).toBe('not_found'); // row security: it is not theirs to see
      await w.asService();
      const mod = await w.asUser(await w.profile('moderator'));
      expect(await w.refusal(() => requestVideoSlot(w.tx, mod, { listing_id: id, ...video }))).toBe('forbidden');
    }));

  it('MP4 and WebM only, 1 byte to 50 MB', () =>
    inWorld(async (w) => {
      const { id, actor } = await listingWith(w, 'draft');
      for (const type of ['video/quicktime', 'video/x-matroska', 'image/jpeg', 'text/html', '']) {
        expect(await w.refusal(() => requestVideoSlot(w.tx, actor, { listing_id: id, content_type: type, size_bytes: MB }))).toBe('unsupported_format');
      }
      for (const size of [0, -1, 50 * MB + 1, Number.NaN]) {
        expect(await w.refusal(() => requestVideoSlot(w.tx, actor, { listing_id: id, content_type: 'video/mp4', size_bytes: size }))).toBe('file_too_large');
      }
      await expect(requestVideoSlot(w.tx, actor, { listing_id: id, content_type: 'video/mp4', size_bytes: 50 * MB })).resolves.toBeTruthy();
    }));

  it('a suspended lister cannot start a video', () =>
    inWorld(async (w) => {
      const { id, owner } = await listingWith(w, 'draft');
      await w.asService();
      await w.rows(`UPDATE profiles SET status = 'suspended' WHERE id = $1::uuid`, owner);
      const actor = await w.asUser(owner);
      expect(await w.refusal(() => requestVideoSlot(w.tx, actor, { listing_id: id, ...video }))).toBe('account_suspended');
    }));
});

d('the database holds the rule too (trg_listing_media_video_review)', () => {
  const insert = (w: World, id: string, owner: string, revision: string | null = null) => w.rows(
    `INSERT INTO listing_media (listing_id, storage_url, watermark_status, watermarked_url, upload_source, is_primary, sort_order, uploaded_by_id, media_type, provider, status, size_bytes, pending_revision_id)
     VALUES ($1::uuid, $2, 'applied', $2, 'owner_upload', false, -1, $3::uuid, 'video', 'r2', 'pending', 1000, $4::uuid)`,
    id, `videos/${id}/${crypto.randomUUID()}.mp4`, owner, revision);

  it.each(['active', 'under_offer', 'paused', 'expired'])('a signed-in lister cannot insert a video row on a %s listing that names no revision', (status) =>
    inWorld(async (w) => {
      const { id, owner } = await listingWith(w, status);
      await w.asUser(owner);
      expect(await w.refusal(() => insert(w, id, owner))).toContain('video_requires_review');
    }));

  it.each(['draft', 'pending_review', 'rejected'])('on a %s listing review has not happened yet, so the row is accepted', (status) =>
    inWorld(async (w) => {
      const { id, owner } = await listingWith(w, status);
      await w.asUser(owner);
      await expect(insert(w, id, owner)).resolves.toBeDefined();
    }));

  it('a row that names a pending revision of its own listing is accepted; one that names another listing\'s is not', () =>
    inWorld(async (w) => {
      const { id, owner, actor } = await listingWith(w, 'active');
      await updateListing(w.tx, actor, { id, price: 400000 }); // a material edit: a pending revision, with no video yet
      const rev = (await pendingRevision(w, id))!;
      const other = await w.listing(owner, { status: 'active', photos: 1 });
      await w.asUser(owner);
      await expect(insert(w, id, owner, rev.id)).resolves.toBeDefined();
      expect(await w.refusal(() => insert(w, other, owner, rev.id))).not.toBeNull(); // row security: the revision is not that listing's
    }));

  it('one video per listing is also a unique index, and the service answers it with video_already_exists', () =>
    inWorld(async (w) => {
      const { id, owner, actor } = await listingWith(w, 'draft');
      await w.asUser(owner);
      await insert(w, id, owner);
      expect(await w.refusal(() => insert(w, id, owner))).toContain('listing_media_one_live_video');
      expect(await w.refusal(() => requestVideoSlot(w.tx, actor, { listing_id: id, ...video }))).toBe('video_already_exists');
    }));

  it('a writer with no signed-in user (a seed, a fixture, the service role) is not stopped', () =>
    inWorld(async (w) => {
      const { id, owner } = await listingWith(w, 'active');
      await w.asService();
      await expect(insert(w, id, owner)).resolves.toBeDefined();
    }));
});
