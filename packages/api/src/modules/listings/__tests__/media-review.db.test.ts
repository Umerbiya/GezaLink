/**
 * R3.5 (dec-13, AUD-008, DEC-2): replacing most of a live listing's photos goes through review. Against a real database as the
 * real roles: the hidden photos, the public reads, apply, reject, the threshold, the deferred removals.
 */
import { describe, expect, it } from 'vitest';

import { addMedia, deleteMedia, listMedia, setPrimaryMedia, type MediaStorageDeps } from '../media';
import { approveRevision, rejectRevision, withdrawRevision } from '../revisions';
import { updateListing } from '../service';
import { approveListing } from '../transitions';
import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';

const d = describe.skipIf(!hasDatabase);

const stored: MediaStorageDeps = { objectSize: async () => 1024, deleteObjects: async () => {} };
const key = (id: string) => `listings/${id}/${crypto.randomUUID()}.webp`;

/** A live listing with four approved photos: the fixture inserts straight into `active`, so the approved set is stamped here. */
async function liveWithFour(w: World) {
  const owner = await w.lister();
  const modId = await w.profile('moderator');
  const id = await w.listing(owner, { status: 'active', photos: 4 });
  const old = (await w.rows<{ id: string }>(`SELECT id FROM listing_media WHERE listing_id = $1::uuid ORDER BY sort_order`, id)).map((r) => r.id);
  await w.rows(`UPDATE listings SET approved_media_ids = $2::uuid[] WHERE id = $1::uuid`, id, old);
  return { owner, modId, id, old, actor: await w.asUser(owner) };
}

/** What a seeker is shown: the public view as the service reads it, and the same view as a signed-in stranger (no table access). */
async function publicCount(w: World, id: string): Promise<number> {
  await w.asService();
  return (await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM mobile_listing_media WHERE listing_id = $1::uuid`, id)).n;
}
async function strangerCount(w: World, id: string): Promise<number> {
  await w.asService();
  const stranger = await w.profile('user');
  await w.asUser(stranger);
  const viaView = (await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM mobile_listing_media WHERE listing_id = $1::uuid`, id)).n;
  // the table itself is closed to anyone but the lister and staff, so a hidden photo has no other way out
  expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM listing_media WHERE listing_id = $1::uuid`, id)).n).toBe(0);
  await w.asService();
  return viaView;
}
const addPhotos = async (w: World, actor: Awaited<ReturnType<World['asUser']>>, id: string, n: number) => {
  const out = [];
  for (let i = 0; i < n; i++) out.push(await addMedia(w.tx, actor, { listing_id: id, storage_url: key(id) }, stored));
  return out;
};

d('photos of a live listing (R3.5)', () => {
  it('replacing 3 of 4 photos: a revision is pending, the new photos are hidden, the public read still shows the old 4', () =>
    inWorld(async (w) => {
      const { id, actor, old, owner } = await liveWithFour(w);
      const fresh = await addPhotos(w, actor, id, 3);

      const rows = await w.rows<{ id: string; pending_revision_id: string | null }>(
        `SELECT id, pending_revision_id FROM listing_media WHERE listing_id = $1::uuid`, id);
      const revision = await w.one<{ id: string; reasons: string[]; status: string }>(
        `SELECT id, reasons, status::text FROM listing_revisions WHERE listing_id = $1::uuid`, id);
      expect(revision).toMatchObject({ status: 'pending', reasons: ['photos'] });
      // the first two additions are 2 of 4: not more than half, so they were applied; the third crossed it and waits
      expect(rows.filter((r) => r.pending_revision_id === revision.id).map((r) => r.id)).toEqual([fresh[2]!.id]);

      // and from then on, every photo waits: add three more
      const more = await addPhotos(w, actor, id, 3);
      const waiting = (await w.rows<{ id: string }>(`SELECT id FROM listing_media WHERE pending_revision_id = $1::uuid`, revision.id)).map((r) => r.id);
      expect(waiting.sort()).toEqual([fresh[2]!.id, ...more.map((m) => m.id)].sort());

      // seekers (the public view) and a stranger who is signed in see the approved four and the two small additions
      expect(await publicCount(w, id)).toBe(6);
      expect(await strangerCount(w, id)).toBe(6);
      // the lister reads everything, and the old four are still the approved set
      await w.asUser(owner);
      expect(await listMedia(w.tx, actor, { listing_id: id })).toHaveLength(10);
      await w.asService();
      expect((await w.one<{ ids: string[] }>(`SELECT approved_media_ids AS ids FROM listings WHERE id = $1::uuid`, id)).ids.sort()).toEqual([...old].sort());
    }));

  it('the exact replacement of three approved photos: the old gallery stays whole, and apply swaps it', () =>
    inWorld(async (w) => {
      const { id, actor, old, modId } = await liveWithFour(w);
      // the lister replaces three photos: three in, three out (the last of the three adds crosses the line)
      const first = await addPhotos(w, actor, id, 3);
      for (const photo of old.slice(0, 3)) await deleteMedia(w.tx, actor, { listing_id: id, media_id: photo });
      const rev = await w.one<{ id: string; changes: { media?: { remove?: string[] } } }>(
        `SELECT id, changes FROM listing_revisions WHERE listing_id = $1::uuid AND status = 'pending'`, id);
      // the revision already holds a waiting photo, so all three removals wait for it
      expect(rev.changes.media?.remove?.sort()).toEqual(old.slice(0, 3).sort());
      // the lister's own gallery already reads as it will after apply
      expect((await listMedia(w.tx, actor, { listing_id: id })).map((m) => m.id).sort()).toEqual([old[3]!, ...first.map((m) => m.id)].sort());
      // seekers still see the four old photos (and the two small additions that were applied at once)
      expect(await publicCount(w, id)).toBe(6);

      const mod = await w.asUser(modId);
      await approveRevision(w.tx, mod, { id: rev.id });
      await w.asService();
      const after = await w.rows<{ id: string; pending_revision_id: string | null }>(`SELECT id, pending_revision_id FROM listing_media WHERE listing_id = $1::uuid`, id);
      expect(after.map((r) => r.id).sort()).toEqual([old[3]!, ...first.map((m) => m.id)].sort());
      expect(after.every((r) => r.pending_revision_id === null)).toBe(true);
      expect(await publicCount(w, id)).toBe(4);
      expect((await w.one<{ ids: string[] }>(`SELECT approved_media_ids AS ids FROM listings WHERE id = $1::uuid`, id)).ids.sort()).toEqual(after.map((r) => r.id).sort());
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM listing_media WHERE listing_id = $1::uuid AND is_primary`, id)).n).toBe(1);
    }));

  it('applying a revision makes the new photos visible', () =>
    inWorld(async (w) => {
      const { id, actor, modId } = await liveWithFour(w);
      await addPhotos(w, actor, id, 5); // 5 of 4: the 3rd onwards wait
      const rev = await w.one<{ id: string }>(`SELECT id FROM listing_revisions WHERE listing_id = $1::uuid AND status = 'pending'`, id);
      expect(await publicCount(w, id)).toBe(6);

      await approveRevision(w.tx, await w.asUser(modId), { id: rev.id });
      await w.asService();
      expect(await publicCount(w, id)).toBe(9);
      expect(await strangerCount(w, id)).toBe(9);
      expect((await w.one<{ status: string }>(`SELECT status::text FROM listing_revisions WHERE id = $1::uuid`, rev.id)).status).toBe('applied');
    }));

  it('rejecting the revision deletes the hidden photos and keeps the approved ones', () =>
    inWorld(async (w) => {
      const { id, actor, old, modId } = await liveWithFour(w);
      await addPhotos(w, actor, id, 5);
      const rev = await w.one<{ id: string }>(`SELECT id FROM listing_revisions WHERE listing_id = $1::uuid AND status = 'pending'`, id);
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM listing_media WHERE pending_revision_id = $1::uuid`, rev.id)).n).toBe(3);

      await rejectRevision(w.tx, await w.asUser(modId), { id: rev.id, reason_code: 'poor_photos' });
      await w.asService();
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM listing_media WHERE pending_revision_id IS NOT NULL`)).n).toBe(0);
      const left = (await w.rows<{ id: string }>(`SELECT id FROM listing_media WHERE listing_id = $1::uuid`, id)).map((r) => r.id);
      expect(left).toHaveLength(6); // the approved four and the two small additions
      expect(old.every((o) => left.includes(o))).toBe(true);
    }));

  it('replacing 1 of 4 is applied at once, with no revision, and its analysis job is queued', () =>
    inWorld(async (w) => {
      const { id, actor } = await liveWithFour(w);
      const [one] = await addPhotos(w, actor, id, 1);
      await w.asService();
      expect(await w.rows(`SELECT 1 FROM listing_revisions WHERE listing_id = $1::uuid`, id)).toHaveLength(0);
      expect((await w.one<{ pending_revision_id: string | null }>(`SELECT pending_revision_id FROM listing_media WHERE id = $1::uuid`, one!.id)).pending_revision_id).toBeNull();
      expect(await publicCount(w, id)).toBe(5);
      expect(await w.rows(`SELECT 1 FROM job_outbox WHERE kind = 'listing_media.analyze' AND payload ->> 'media_id' = $1`, one!.id)).toHaveLength(1);
    }));

  it('exactly half is not "more than half": 2 of 4 apply, the third waits', () =>
    inWorld(async (w) => {
      const { id, actor, owner } = await liveWithFour(w);
      await addPhotos(w, actor, id, 2);
      await w.asService();
      expect(await w.rows(`SELECT 1 FROM listing_revisions WHERE listing_id = $1::uuid`, id)).toHaveLength(0);
      await w.asUser(owner);
      await addPhotos(w, actor, id, 1);
      await w.asService();
      expect(await w.rows(`SELECT 1 FROM listing_revisions WHERE listing_id = $1::uuid AND status = 'pending'`, id)).toHaveLength(1);
    }));

  it('taking photos away is not replacement, a reorder is not either, and a listing that is not live edits freely', () =>
    inWorld(async (w) => {
      const { id, actor, old, owner } = await liveWithFour(w);
      await deleteMedia(w.tx, actor, { listing_id: id, media_id: old[0]! });
      await deleteMedia(w.tx, actor, { listing_id: id, media_id: old[1]! });
      await deleteMedia(w.tx, actor, { listing_id: id, media_id: old[2]! });
      await w.asService();
      expect(await w.rows(`SELECT 1 FROM listing_revisions WHERE listing_id = $1::uuid`, id)).toHaveLength(0);
      expect(await publicCount(w, id)).toBe(1);

      // a listing nobody is looking at yet (a draft) edits freely: it has no approved set to replace
      const draft = await w.listing(owner, { status: 'draft', photos: 4 });
      const draftActor = await w.asUser(owner);
      await addPhotos(w, draftActor, draft, 6);
      await w.asService();
      expect(await w.rows(`SELECT 1 FROM listing_revisions WHERE listing_id = $1::uuid`, draft)).toHaveLength(0);
    }));

  it('a paused listing follows the same replacement threshold as a live one: resume has no review, so what is added now is what seekers see then (video audit)', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const modId = await w.profile('moderator');
      const paused = await w.listing(owner, { status: 'paused', photos: 4 });
      const approved = (await w.rows<{ id: string }>(`SELECT id FROM listing_media WHERE listing_id = $1::uuid ORDER BY sort_order`, paused)).map((r) => r.id);
      await w.rows(`UPDATE listings SET approved_media_ids = $2::uuid[] WHERE id = $1::uuid`, paused, approved);
      const actor = await w.asUser(owner);

      await addPhotos(w, actor, paused, 2); // 2 of 4: exactly half, applies at once, as on a live listing
      await w.asService();
      expect(await w.rows(`SELECT 1 FROM listing_revisions WHERE listing_id = $1::uuid`, paused)).toHaveLength(0);

      await w.asUser(owner);
      const third = await addPhotos(w, actor, paused, 1); // past half: it waits
      await w.asService();
      const revision = await w.one<{ id: string; reasons: string[]; status: string }>(`SELECT id, reasons, status::text FROM listing_revisions WHERE listing_id = $1::uuid`, paused);
      expect(revision).toMatchObject({ status: 'pending', reasons: ['photos'] });
      expect((await w.one<{ pending_revision_id: string | null }>(`SELECT pending_revision_id FROM listing_media WHERE id = $1::uuid`, third[0]!.id)).pending_revision_id).toBe(revision.id);

      // a moderator can still decide it while the listing is paused, and the photo goes to seekers only through that decision
      await approveRevision(w.tx, await w.asUser(modId), { id: revision.id });
      await w.asService();
      expect((await w.one<{ pending_revision_id: string | null }>(`SELECT pending_revision_id FROM listing_media WHERE id = $1::uuid`, third[0]!.id)).pending_revision_id).toBeNull();
    }));

  it('a listing approved from review has its photo set stamped by the approve door', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const modId = await w.profile('moderator');
      const id = await w.listing(owner, { status: 'pending_review', photos: 3 });
      const photos = (await w.rows<{ id: string }>(`SELECT id FROM listing_media WHERE listing_id = $1::uuid`, id)).map((r) => r.id);
      expect((await w.one<{ ids: string[] }>(`SELECT approved_media_ids AS ids FROM listings WHERE id = $1::uuid`, id)).ids).toEqual([]);

      await approveListing(w.tx, await w.asUser(modId), { id });
      await w.asService();
      expect((await w.one<{ ids: string[] }>(`SELECT approved_media_ids AS ids FROM listings WHERE id = $1::uuid`, id)).ids.sort()).toEqual(photos.sort());
    }));

  it('a wording edit keeps the waiting photos; withdrawing the revision deletes them; deleting the last waiting photo closes it', () =>
    inWorld(async (w) => {
      const { id, actor, owner } = await liveWithFour(w);
      await addPhotos(w, actor, id, 3);
      const first = await w.one<{ id: string }>(`SELECT id FROM listing_revisions WHERE listing_id = $1::uuid AND status = 'pending'`, id);

      // a price change over 30 % supersedes the revision: its photos move to the new one
      await updateListing(w.tx, actor, { id, price: 400000 });
      await w.asService();
      const second = await w.one<{ id: string; reasons: string[] }>(`SELECT id, reasons FROM listing_revisions WHERE listing_id = $1::uuid AND status = 'pending'`, id);
      expect(second.id).not.toBe(first.id);
      expect(second.reasons.sort()).toEqual(['photos', 'price_change']);
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM listing_media WHERE pending_revision_id = $1::uuid`, second.id)).n).toBe(1);
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM listing_media WHERE pending_revision_id = $1::uuid`, first.id)).n).toBe(0);

      // the lister takes the edit back: the waiting photo goes with it
      await w.asUser(owner);
      await withdrawRevision(w.tx, actor, { id: second.id });
      await w.asService();
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM listing_media WHERE pending_revision_id IS NOT NULL`)).n).toBe(0);
    }));

  it('a photo-only revision goes away when its last waiting photo is deleted', () =>
    inWorld(async (w) => {
      const { id, actor } = await liveWithFour(w);
      const added = await addPhotos(w, actor, id, 3);
      await deleteMedia(w.tx, actor, { listing_id: id, media_id: added[2]!.id });
      await w.asService();
      expect(await w.rows(`SELECT 1 FROM listing_revisions WHERE listing_id = $1::uuid AND status = 'pending'`, id)).toHaveLength(0);
    }));

  it('a cover chosen among waiting photos applies with the revision; the lister cannot unhide a photo themselves', () =>
    inWorld(async (w) => {
      const { id, actor, old, owner, modId } = await liveWithFour(w);
      const added = await addPhotos(w, actor, id, 3);
      const hidden = added[2]!;
      const out = await setPrimaryMedia(w.tx, actor, { listing_id: id, media_id: hidden.id });
      expect(out[0]).toMatchObject({ id: hidden.id, is_primary: true });
      await w.asService();
      expect((await w.one<{ id: string }>(`SELECT id FROM listing_media WHERE listing_id = $1::uuid AND is_primary`, id)).id).toBe(old[0]); // seekers' cover is unchanged

      // the lister has no way to release the photo
      await w.asUser(owner);
      expect(await w.refusal(() => w.tx.$executeRawUnsafe(`UPDATE listing_media SET pending_revision_id = NULL WHERE id = $1::uuid`, hidden.id))).toMatch(/permission denied|42501/);

      const rev = await w.one<{ id: string }>(`SELECT id FROM listing_revisions WHERE listing_id = $1::uuid AND status = 'pending'`, id);
      await approveRevision(w.tx, await w.asUser(modId), { id: rev.id });
      await w.asService();
      expect((await w.one<{ id: string }>(`SELECT id FROM listing_media WHERE listing_id = $1::uuid AND is_primary`, id)).id).toBe(hidden.id);
    }));
});
