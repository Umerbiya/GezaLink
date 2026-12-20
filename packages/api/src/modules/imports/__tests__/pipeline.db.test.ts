/**
 * Phase 3 against a real database and an in-memory bucket: declare, upload (single and resumable multipart), verify, copy, attach, and the
 * batch commit that drives them. The real decoder (`sharp`) and the real bucket are not here: the first is tested in `apps/api`, the second
 * is the staging run of `infra/scripts/r2-import-spike.mjs`.
 */
import { describe, expect, it } from 'vitest';

import { resetFlagCache } from '../../admin/flags';
import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { runImportCommit } from '../commit';
import { commitImportRow, createImportBatch, getImportBatch, getImportMedia, listImportRows, moveImportBatch, saveImportRows } from '../service';
import { IMPORT_PART_BYTES } from '../storage-port';
import { abortImportUpload, attachImportMediaFile, completeImportUpload, discardImportMediaFile, signImportParts, startImportUpload, verifyImportMedia } from '../upload';
import { fakeDeps, mp4, photo, webm } from './fake-storage';

const d = describe.skipIf(!hasDatabase);
/** One "transaction" per step, all on the test's rolled-back one. */
const run = (w: World) => <T,>(fn: (tx: World['tx']) => Promise<T>): Promise<T> => fn(w.tx);
const hex = (s: string) => Buffer.from(s).toString('hex').padEnd(64, '0').slice(0, 64);

interface Scene { admin: string; agency: string; sub: string }

async function scene(w: World): Promise<Scene> {
  await w.asService();
  const admin = await w.profile('admin');
  const agency = await w.profile('user');
  await w.rows(`UPDATE profiles SET account_type = 'agency' WHERE id = $1::uuid`, agency);
  await w.rows(`INSERT INTO agency_profiles (profile_id, business_name, slug) VALUES ($1::uuid, 'T Realty', $2)`, agency, `t-realty-${agency.slice(0, 8)}`);
  const sub = await w.subCity();
  await w.rows(`UPDATE feature_flags SET enabled = true WHERE key = 'v2_imports'`);
  resetFlagCache();
  return { admin, agency, sub };
}

const rowIn = (s: Scene, n: number, ref: string) => {
  const content = { title: `Listing ${ref}`, price: 1000 + n, purpose: 'rent', property_type: 'apartment', sub_city_id: s.sub, bedrooms: 1, bathrooms: 1 };
  return { row_number: n, external_ref: ref, content, content_hash: hex(`${ref}-${n}`) };
};

async function asAdmin(w: World, s: Scene) {
  await w.asService();
  return w.asUser(s.admin);
}

/** Runs `fn` as the privileged role and puts the session back, so a check does not log the Admin out. */
async function peek<T>(w: World, fn: () => Promise<T>): Promise<T> {
  const st = await w.one<{ role: string; claims: string }>(`SELECT current_user AS role, coalesce(current_setting('request.jwt.claims', true), '') AS claims`);
  await w.asService();
  try {
    return await fn();
  } finally {
    await w.tx.$executeRawUnsafe(st.role === 'authenticated' ? `SET LOCAL ROLE authenticated` : `SET LOCAL ROLE NONE`);
    await w.tx.$queryRawUnsafe(`SELECT set_config('request.jwt.claims', $1, true)`, st.claims);
  }
}

async function batchWith(w: World, s: Scene, refs: string[]) {
  const a = await asAdmin(w, s);
  const { id } = await createImportBatch(w.tx, a, { owner_id: s.agency });
  await saveImportRows(w.tx, a, { batch_id: id, rows: refs.map((r, i) => rowIn(s, i + 1, r)) });
  const rows = (await listImportRows(w.tx, a, { batch_id: id })).items;
  return { batch: id, rowId: (ref: string) => rows.find((r) => r.external_ref === ref)!.id, a };
}

/** Declare, upload as a browser would, close and verify one photo. */
async function stagedPhoto(w: World, s: Scene, deps: ReturnType<typeof fakeDeps>, rowId: string, name: string, bytes: Buffer, over: { cover?: boolean } = {}) {
  const a = await asAdmin(w, s);
  const st = await startImportUpload(run(w), a, deps.storage, { row_id: rowId, content_type: 'image/jpeg', file_name: name, size_bytes: bytes.byteLength, is_cover: over.cover });
  expect(st.upload.mode).toBe('single');
  deps.storage.put(st.staging_key, bytes);
  expect(await completeImportUpload(run(w), a, deps.storage, st.media_id)).toMatchObject({ state: 'uploaded' });
  expect(await verifyImportMedia(run(w), a, deps, st.media_id)).toEqual({ state: 'verified', error_code: null });
  return st;
}

d('imports: media pipeline', () => {
  it('a photo: declare, single PUT, close, verify (hash and decode), then copy and attach once', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const deps = fakeDeps();
      const { batch, rowId } = await batchWith(w, s, ['A-1']);
      const bytes = photo('one');
      const st = await stagedPhoto(w, s, deps, rowId('A-1'), 'front.jpg', bytes, { cover: true });
      expect(st.staging_key).toBe(`imports/${batch}/${st.media_id}.jpg`);
      const a = await asAdmin(w, s);
      const facts = await getImportMedia(w.tx, a, st.media_id);
      expect(facts).toMatchObject({ state: 'verified', size_bytes: bytes.byteLength, kind: 'image' });
      expect(facts.sha256).toMatch(/^[0-9a-f]{64}$/);

      await moveImportBatch(w.tx, a, { batch_id: batch, to: 'committing' });
      const row = await commitImportRow(w.tx, a, rowId('A-1'));
      const out = await attachImportMediaFile(run(w), a, deps, st.media_id);
      expect(out).toMatchObject({ repeated: false, final_key: `listings/${row.listing_id}/${st.media_id}.jpg` });
      expect(deps.storage.objects.get(out.final_key)!.equals(bytes)).toBe(true);
      const again = await attachImportMediaFile(run(w), a, deps, st.media_id);
      expect(again).toMatchObject({ repeated: true, listing_media_id: out.listing_media_id });
      expect(deps.storage.calls.copyToFinal).toBe(1);
      const lm = await peek(w, () => w.rows(`SELECT is_primary, content_sha256 FROM listing_media WHERE listing_id = $1::uuid`, row.listing_id));
      expect(lm).toEqual([{ is_primary: true, content_sha256: facts.sha256 }]);
    }));

  it('the same file declared again is the same row; an upload of the wrong size or none is not accepted', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const deps = fakeDeps();
      const { rowId } = await batchWith(w, s, ['A-1']);
      const a = await asAdmin(w, s);
      const input = { row_id: rowId('A-1'), content_type: 'image/jpeg' as const, file_name: 'a.jpg', size_bytes: 100 };
      const first = await startImportUpload(run(w), a, deps.storage, input);
      const second = await startImportUpload(run(w), a, deps.storage, input);
      expect(second).toMatchObject({ media_id: first.media_id, existing: true, upload: { mode: 'single' } });
      expect(await completeImportUpload(run(w), a, deps.storage, first.media_id)).toMatchObject({ state: 'declared', problem: 'object_missing' });
      deps.storage.put(first.staging_key, Buffer.alloc(90, 1));
      expect(await completeImportUpload(run(w), a, deps.storage, first.media_id)).toMatchObject({ state: 'declared', problem: 'size_mismatch' });
      deps.storage.put(first.staging_key, photo('x').subarray(0, 0).length === 0 ? Buffer.concat([photo('x'), Buffer.alloc(100 - photo('x').byteLength)]) : photo('x'));
      expect(await completeImportUpload(run(w), a, deps.storage, first.media_id)).toMatchObject({ state: 'uploaded', size_bytes: 100 });
      // an uploaded file asks for nothing more
      expect(await startImportUpload(run(w), a, deps.storage, input)).toMatchObject({ state: 'uploaded', upload: { mode: 'none' } });
    }));

  it('a video over one part is multipart and RESUMABLE: parts the bucket holds are kept, a short part is caught, completion comes from the bucket\'s list', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const deps = fakeDeps();
      const { rowId } = await batchWith(w, s, ['A-1']);
      const a = await asAdmin(w, s);
      const size = IMPORT_PART_BYTES * 2 + 1000;
      const video = Buffer.concat([mp4(IMPORT_PART_BYTES), Buffer.alloc(IMPORT_PART_BYTES + 1000, 7)]);
      expect(video.byteLength).toBe(size);
      const input = { row_id: rowId('A-1'), content_type: 'video/mp4' as const, file_name: 'tour.mp4', size_bytes: size };
      const st = await startImportUpload(run(w), a, deps.storage, input);
      expect(st.upload).toMatchObject({ mode: 'multipart', part_size: IMPORT_PART_BYTES, part_count: 3, parts_done: [] });
      const uploadId = [...deps.storage.uploads.keys()][0]!;

      // the browser gets URLs only for what it asks for, within range
      const urls = await signImportParts(run(w), a, deps.storage, { media_id: st.media_id, part_numbers: [1, 2, 3] });
      expect(urls.map((u) => u.part_number)).toEqual([1, 2, 3]);
      expect(urls[0]!.url).toContain(`/${uploadId}/1/imports/`);
      for (const bad of [[0], [4], [1.5], [], [1, 2, 3, 4]]) await expect(signImportParts(run(w), a, deps.storage, { media_id: st.media_id, part_numbers: bad })).rejects.toMatchObject({ code: 'invalid_input' });

      deps.storage.putPart(uploadId, 1, video.subarray(0, IMPORT_PART_BYTES));
      deps.storage.putPart(uploadId, 2, video.subarray(IMPORT_PART_BYTES, IMPORT_PART_BYTES + 100)); // a short middle part
      expect(await completeImportUpload(run(w), a, deps.storage, st.media_id)).toMatchObject({ state: 'declared', problem: 'parts_missing', missing_parts: [2, 3] });

      // the connection dropped; the page reloads and picks the same file: same row, same upload, parts 1 kept
      const resumed = await startImportUpload(run(w), a, deps.storage, input);
      expect(resumed).toMatchObject({ media_id: st.media_id, existing: true });
      expect(resumed.upload).toMatchObject({ mode: 'multipart', parts_done: [{ part_number: 1, size: IMPORT_PART_BYTES }, { part_number: 2, size: 100 }] });
      expect(deps.storage.calls.createMultipart).toBe(1);

      deps.storage.putPart(uploadId, 2, video.subarray(IMPORT_PART_BYTES, IMPORT_PART_BYTES * 2));
      deps.storage.putPart(uploadId, 3, video.subarray(IMPORT_PART_BYTES * 2));
      expect(await completeImportUpload(run(w), a, deps.storage, st.media_id)).toMatchObject({ state: 'uploaded', size_bytes: size });
      expect(deps.storage.objects.get(st.staging_key)!.equals(video)).toBe(true);
      expect(deps.storage.calls.completeMultipart).toBe(1);
      expect(await completeImportUpload(run(w), a, deps.storage, st.media_id)).toMatchObject({ state: 'uploaded' }); // a repeat after a lost response
      expect(await verifyImportMedia(run(w), a, deps, st.media_id)).toEqual({ state: 'verified', error_code: null });
      expect((await getImportMedia(w.tx, a, st.media_id)).upload_id).toBeNull();
    }));

  it('an upload that expired is replaced, not resumed from nothing', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const deps = fakeDeps();
      const { rowId } = await batchWith(w, s, ['A-1']);
      const a = await asAdmin(w, s);
      const input = { row_id: rowId('A-1'), content_type: 'video/webm' as const, file_name: 'v.webm', size_bytes: IMPORT_PART_BYTES + 5 };
      await startImportUpload(run(w), a, deps.storage, input);
      deps.storage.expire([...deps.storage.uploads.keys()][0]!);
      const again = await startImportUpload(run(w), a, deps.storage, input);
      expect(again.upload).toMatchObject({ mode: 'multipart', part_count: 2, parts_done: [] });
      expect(deps.storage.calls.createMultipart).toBe(2);
    }));

  it('verification rejects with a code: not an image, a different format from the extension, the same bytes twice, a video of the other container, not a video', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const deps = fakeDeps();
      const { rowId } = await batchWith(w, s, ['A-1', 'A-2', 'A-3']);
      const a0 = await asAdmin(w, s);
      const verify = async (name: string, type: 'image/jpeg' | 'video/mp4', bytes: Buffer, ref = 'A-1') => {
        const a = await asAdmin(w, s);
        const st = await startImportUpload(run(w), a, deps.storage, { row_id: rowId(ref), content_type: type, file_name: name, size_bytes: bytes.byteLength });
        deps.storage.put(st.staging_key, bytes);
        await completeImportUpload(run(w), a, deps.storage, st.media_id);
        return verifyImportMedia(run(w), a, deps, st.media_id);
      };
      expect(a0.role).toBe('admin');
      expect(await verify('ok.jpg', 'image/jpeg', photo('ok'))).toEqual({ state: 'verified', error_code: null });
      expect(await verify('text.jpg', 'image/jpeg', Buffer.from('this is not a picture'))).toEqual({ state: 'rejected', error_code: 'not_an_image' });
      expect(await verify('png.jpg', 'image/jpeg', photo('p', 'png'))).toEqual({ state: 'rejected', error_code: 'image_type_mismatch' });
      expect(await verify('copy.jpg', 'image/jpeg', photo('ok'))).toEqual({ state: 'rejected', error_code: 'duplicate_media' });
      expect(await verify('fake.mp4', 'video/mp4', Buffer.alloc(200, 3), 'A-2')).toEqual({ state: 'rejected', error_code: 'not_a_video' });
      expect(await verify('web.mp4', 'video/mp4', webm(200), 'A-3')).toEqual({ state: 'rejected', error_code: 'video_container_mismatch' });
      expect(await verify('real.mp4', 'video/mp4', mp4(200), 'A-1')).toEqual({ state: 'verified', error_code: null });
    }));

  it('discarding removes the staged object and aborts a half-finished multipart; an attached file cannot be discarded', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const deps = fakeDeps();
      const { batch, rowId } = await batchWith(w, s, ['A-1']);
      const a = await asAdmin(w, s);
      const big = await startImportUpload(run(w), a, deps.storage, { row_id: rowId('A-1'), content_type: 'video/mp4', file_name: 'v.mp4', size_bytes: IMPORT_PART_BYTES * 2 });
      expect(deps.storage.uploads.size).toBe(1);
      await discardImportMediaFile(run(w), a, deps.storage, big.media_id);
      expect(deps.storage.uploads.size).toBe(0);
      const small = await stagedPhoto(w, s, deps, rowId('A-1'), 'a.jpg', photo('a'));
      const a2 = await asAdmin(w, s);
      await discardImportMediaFile(run(w), a2, deps.storage, small.media_id);
      expect(deps.storage.objects.has(small.staging_key)).toBe(false);
      const kept = await stagedPhoto(w, s, deps, rowId('A-1'), 'b.jpg', photo('b'));
      // a half-finished multipart is aborted on request, and the file can then be discarded
      const a4 = await asAdmin(w, s);
      const half = await startImportUpload(run(w), a4, deps.storage, { row_id: rowId('A-1'), content_type: 'video/mp4', file_name: 'h.mp4', size_bytes: IMPORT_PART_BYTES * 2 });
      await abortImportUpload(run(w), a4, deps.storage, half.media_id);
      expect((await getImportMedia(w.tx, a4, half.media_id)).upload_id).toBeNull();
      expect(deps.storage.uploads.size).toBe(0);
      await discardImportMediaFile(run(w), a4, deps.storage, half.media_id);

      const a3 = await asAdmin(w, s);
      await moveImportBatch(w.tx, a3, { batch_id: batch, to: 'committing' });
      await commitImportRow(w.tx, a3, rowId('A-1'));
      await attachImportMediaFile(run(w), a3, deps, kept.media_id);
      await expect(discardImportMediaFile(run(w), a3, deps.storage, kept.media_id)).rejects.toMatchObject({ code: 'import_media_attached' });
      expect(deps.storage.objects.has(kept.staging_key)).toBe(true);
    }));

  it('a refused attach leaves no public object behind', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const deps = fakeDeps();
      const { batch, rowId } = await batchWith(w, s, ['A-1']);
      const st = await stagedPhoto(w, s, deps, rowId('A-1'), 'a.jpg', photo('a'));
      const a = await asAdmin(w, s);
      await moveImportBatch(w.tx, a, { batch_id: batch, to: 'committing' });
      const row = await commitImportRow(w.tx, a, rowId('A-1'));
      // the agency submitted the draft meanwhile
      await peek(w, async () => {
        await w.tx.$executeRawUnsafe('SET LOCAL ROLE NONE');
        await w.tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
        await w.rows(`UPDATE listings SET status = 'active' WHERE id = $1::uuid`, row.listing_id);
        await w.tx.$executeRawUnsafe('SET LOCAL session_replication_role = origin');
      });
      const a2 = await asAdmin(w, s);
      await expect(attachImportMediaFile(run(w), a2, deps, st.media_id)).rejects.toMatchObject({ code: 'listing_not_editable' });
      expect([...deps.storage.objects.keys()].filter((k) => k.startsWith('listings/'))).toEqual([]);
      expect(deps.storage.objects.has(st.staging_key)).toBe(true);
    }));
});

d('imports: runImportCommit', () => {
  const same = run;

  it('commits every row, attaches every file, finishes; a second call changes nothing', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const deps = fakeDeps();
      const { batch, rowId } = await batchWith(w, s, ['A-1', 'A-2', 'A-3']);
      await stagedPhoto(w, s, deps, rowId('A-1'), '1.jpg', photo('a1'), { cover: true });
      await stagedPhoto(w, s, deps, rowId('A-1'), '2.jpg', photo('a2'));
      await stagedPhoto(w, s, deps, rowId('A-2'), '1.jpg', photo('b1'));
      const a = await asAdmin(w, s);
      await moveImportBatch(w.tx, a, { batch_id: batch, to: 'committing' });

      const p = await runImportCommit(same(w), a, deps, batch);
      expect(p).toMatchObject({ committed: 3, unchanged: 0, failed: [], review_required: 0, media_attached: 3, media_dropped: [], more: false, finished: true });
      expect((await getImportBatch(w.tx, a, batch)).status).toBe('committed');
      const counts = await peek(w, () => w.rows(`SELECT l.external_ref, count(m.id)::int AS photos FROM listings l LEFT JOIN listing_media m ON m.listing_id = l.id WHERE l.owner_id = $1::uuid GROUP BY 1 ORDER BY 1`, s.agency));
      expect(counts).toEqual([{ external_ref: 'A-1', photos: 2 }, { external_ref: 'A-2', photos: 1 }, { external_ref: 'A-3', photos: 0 }]);
      const copies = deps.storage.calls.copyToFinal;
      const a2 = await asAdmin(w, s);
      expect(await runImportCommit(same(w), a2, deps, batch)).toMatchObject({ committed: 0, media_attached: 0, finished: true });
      expect(deps.storage.calls.copyToFinal).toBe(copies);
    }));

  it('resumes in small budgets without making anything twice', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const deps = fakeDeps();
      const { batch, rowId } = await batchWith(w, s, ['A-1', 'A-2']);
      await stagedPhoto(w, s, deps, rowId('A-1'), '1.jpg', photo('a1'));
      await stagedPhoto(w, s, deps, rowId('A-2'), '1.jpg', photo('b1'));
      const a = await asAdmin(w, s);
      await moveImportBatch(w.tx, a, { batch_id: batch, to: 'committing' });
      let committed = 0;
      let attached = 0;
      let calls = 0;
      for (;;) {
        const p = await runImportCommit(same(w), a, deps, batch, { budget: 1 });
        committed += p.committed;
        attached += p.media_attached;
        calls++;
        if (p.finished) break;
        expect(p.more).toBe(true);
        expect(calls).toBeLessThan(10);
      }
      expect({ committed, attached }).toEqual({ committed: 2, attached: 2 });
      expect(await peek(w, () => w.rows(`SELECT 1 FROM listings WHERE owner_id = $1::uuid`, s.agency))).toHaveLength(2);
      expect(await peek(w, () => w.rows(`SELECT 1 FROM listing_media`))).toHaveLength(2);
    }));

  it('a file a listing will not take is discarded and reported; a failed or review-required row does not stop the rest', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const deps = fakeDeps();
      const { batch, rowId } = await batchWith(w, s, ['A-1', 'A-2', 'A-3']);
      await stagedPhoto(w, s, deps, rowId('A-1'), '1.jpg', photo('a1'));
      const a = await asAdmin(w, s);
      await moveImportBatch(w.tx, a, { batch_id: batch, to: 'committing' });
      // A-1 gets its listing, then the agency submits it before its photo is attached
      const done = await commitImportRow(w.tx, a, rowId('A-1'));
      await peek(w, async () => {
        await w.tx.$executeRawUnsafe('SET LOCAL ROLE NONE');
        await w.tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
        await w.rows(`UPDATE listings SET status = 'active' WHERE id = $1::uuid`, done.listing_id);
        await w.tx.$executeRawUnsafe('SET LOCAL session_replication_role = origin');
        // A-2's reference was taken by an active listing of the agency meanwhile: review required at commit
        await w.rows(`INSERT INTO listings (title, price, property_type, purpose, sub_city_id, owner_id, status, updated_at, external_ref) VALUES ('Live', 1, 'apartment', 'rent', $1::uuid, $2::uuid, 'active', now(), 'A-2')`, s.sub, s.agency);
        // A-3's sub-city vanished after the dry run
        await w.rows(`UPDATE import_rows SET content = jsonb_set(content, '{sub_city_id}', '"00000000-0000-4000-8000-00000000dead"') WHERE id = $1::uuid`, rowId('A-3'));
      });
      const a2 = await asAdmin(w, s);
      const p = await runImportCommit(same(w), a2, deps, batch);
      expect(p.media_dropped).toEqual([{ media_id: expect.any(String), file_name: '1.jpg', code: 'listing_not_editable' }]);
      expect(p.review_required).toBe(1);
      expect(p.failed).toEqual([{ row_id: rowId('A-3'), external_ref: 'A-3', code: 'invalid_sub_city' }]);
      expect(p.finished).toBe(true); // failed and review rows stay as they are; the batch can be retried
      expect([...deps.storage.objects.keys()].filter((k) => k.startsWith('listings/'))).toEqual([]);
      const detail = await getImportBatch(w.tx, a2, batch);
      expect(detail.counts.rows).toMatchObject({ review_required: 1 });
    }));

  it('refuses a batch that is not committing', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { batch } = await batchWith(w, s, ['A-1']);
      const a = await asAdmin(w, s);
      await expect(runImportCommit(same(w), a, fakeDeps(), batch)).rejects.toMatchObject({ code: 'import_batch_not_committing' });
    }));
});
