/**
 * The Admin's Server Actions end to end, as the real roles on a rolled-back transaction: the session, `withUser` and the bucket are the only
 * things replaced (the session by a fixed Admin, `withUser` by the test's own transaction, the bucket by the in-memory one). What is proved is
 * the wiring the services cannot show: a signed-out caller is UNAUTHENTICATED, a non-Admin is FORBIDDEN, a refusal keeps its bare code, and a
 * whole import (pick an agency, template, sheet, declare, upload, verify, confirm, commit) works through the actions alone.
 */
import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resetFlagCache } from '../../admin/flags';
import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { fakeDeps, photo } from './fake-storage';

const h = vi.hoisted(() => ({
  world: null as null | { tx: unknown; asService(): Promise<unknown>; asUser(id: string): Promise<unknown> },
  user: null as null | { id: string; email: string },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('../../../auth', () => ({ getServerSession: async () => ({ data: { user: h.user }, error: null }) }));
// The real `withUser` is `SET LOCAL ROLE authenticated` plus the caller's claims on one transaction; here the test's own transaction takes both.
vi.mock('../../../rpc-core', () => ({
  withUser: async (identity: { id: string }, fn: (tx: unknown) => unknown) => {
    await h.world!.asService();
    await h.world!.asUser(identity.id);
    return fn(h.world!.tx);
  },
}));
const deps = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('../runtime', () => ({ importMediaDeps: () => deps.current }));

import {
  completeImportUploadAction, createImportBatchAction, decideImportRowAction, downloadImportTemplateAction, getImportBatchAction, listImportRowsAction,
  moveImportBatchAction, runImportCommitAction, searchImportAgenciesAction, startImportUploadAction, uploadImportSheetAction, verifyImportMediaAction,
} from '../actions';

const d = describe.skipIf(!hasDatabase);

async function sheet(rows: (string | number)[][]): Promise<File> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Listings');
  ws.addRow(['external_ref', 'purpose', 'property_type', 'title_en', 'description_en', 'price', 'sub_city', 'bedrooms']);
  for (const r of rows) ws.addRow(r);
  return new File([Buffer.from(await wb.xlsx.writeBuffer())], 'inventory.xlsx');
}

async function scene(w: World) {
  await w.asService();
  const admin = await w.profile('admin');
  const agency = await w.profile('user', { name: 'Act agency' });
  await w.rows(`UPDATE profiles SET account_type = 'agency' WHERE id = $1::uuid`, agency);
  await w.rows(`INSERT INTO agency_profiles (profile_id, business_name, slug) VALUES ($1::uuid, 'Act Realty', $2)`, agency, `act-${agency.slice(0, 8)}`);
  const sub = await w.subCity();
  const subName = (await w.one<{ name: string }>(`SELECT name FROM sub_cities WHERE id = $1::uuid`, sub)).name;
  await w.rows(`UPDATE feature_flags SET enabled = true WHERE key = 'v2_imports'`);
  resetFlagCache();
  const email = (await w.one<{ email: string }>(`SELECT email FROM profiles WHERE id = $1::uuid`, admin)).email;
  return { admin, agency, subName, email };
}

beforeEach(() => {
  h.user = null;
  deps.current = fakeDeps();
});

d('imports: the Server Actions', () => {
  it('a signed-out caller is UNAUTHENTICATED, a non-Admin is FORBIDDEN, and with the flag off nothing opens', () =>
    inWorld(async (w) => {
      h.world = w;
      const s = await scene(w);
      expect((await searchImportAgenciesAction({ q: 'x' })).error?.code).toBe('UNAUTHENTICATED');
      expect((await startImportUploadAction({ row_id: s.agency, content_type: 'image/jpeg', file_name: 'a.jpg', size_bytes: 10 })).error?.code).toBe('UNAUTHENTICATED');
      expect((await runImportCommitAction({ batch_id: s.agency })).error?.code).toBe('UNAUTHENTICATED');

      const user = await w.profile('user');
      h.user = { id: user, email: 'u@example.test' };
      expect((await searchImportAgenciesAction({ q: 'x' })).error?.code).toBe('FORBIDDEN');
      expect((await createImportBatchAction({ owner_id: s.agency })).error?.code).toBe('FORBIDDEN');
      expect((await downloadImportTemplateAction()).error?.code).toBe('FORBIDDEN');
      expect((await runImportCommitAction({ batch_id: s.agency })).error?.code).toBe('FORBIDDEN');

      await w.asService();
      await w.rows(`UPDATE feature_flags SET enabled = false WHERE key = 'v2_imports'`);
      resetFlagCache();
      h.user = { id: s.admin, email: s.email };
      const off = await searchImportAgenciesAction({ q: 'x' });
      expect(off.error).toMatchObject({ message: 'feature_disabled' });
    }));

  it('a whole import through the actions: pick, template, sheet, declare, upload, verify, confirm, commit, and the draft is the agency\'s', () =>
    inWorld(async (w) => {
      h.world = w;
      const s = await scene(w);
      h.user = { id: s.admin, email: s.email };
      const fake = deps.current as ReturnType<typeof fakeDeps>;

      const picked = await searchImportAgenciesAction({ q: 'Act Realty' });
      expect(picked.data!.find((a) => a.profile_id === s.agency)).toMatchObject({ ineligible_reason: null });

      const tpl = await downloadImportTemplateAction();
      expect(tpl.data!.file_name).toBe('gezalink-import-template.xlsx');
      expect(Buffer.from(tpl.data!.base64, 'base64').subarray(0, 2).toString()).toBe('PK');

      const batch = await createImportBatchAction({ owner_id: s.agency, label: 'via actions' });
      const batchId = batch.data!.id;

      const fd = new FormData();
      fd.set('batch_id', batchId);
      fd.set('file', await sheet([['ACT-1', 'rent', 'apartment', 'Two bedroom', 'Bright.', 45000, s.subName, 2], ['ACT-2', 'rent', 'apartment', 'Studio', 'Small.', 'cheap', s.subName, 1]]));
      const staged = await uploadImportSheetAction(fd);
      expect(staged.error).toBeNull();
      expect(staged.data!.counts!.rows).toMatchObject({ new: 1, failed: 1 });

      const bad = new FormData();
      bad.set('batch_id', batchId);
      bad.set('file', new File([], 'empty.xlsx'));
      expect((await uploadImportSheetAction(bad)).error).toMatchObject({ message: 'empty_file' });
      expect((await uploadImportSheetAction(new FormData())).error?.code).toBe('VALIDATION_ERROR');

      const rows = await listImportRowsAction({ batch_id: batchId });
      const ok = rows.data!.items.find((r) => r.external_ref === 'ACT-1')!;
      const jpg = photo('front');
      const started = await startImportUploadAction({ row_id: ok.id, content_type: 'image/jpeg', file_name: 'front.jpg', size_bytes: jpg.byteLength, is_cover: true });
      expect(started.data!.upload).toMatchObject({ mode: 'single' });
      fake.storage.put(started.data!.staging_key, jpg);
      expect((await completeImportUploadAction(started.data!.media_id)).data).toMatchObject({ state: 'uploaded' });
      expect((await verifyImportMediaAction(started.data!.media_id)).data).toMatchObject({ state: 'verified' });

      // only a review-required row takes a decision; a new one is refused by its code, and confirming runs only what is actionable
      expect((await decideImportRowAction({ batch_id: batchId, row_id: ok.id, decision: 'apply' })).error).toMatchObject({ code: 'CONFLICT' });
      expect((await moveImportBatchAction({ batch_id: batchId, to: 'committing' })).data).toMatchObject({ status: 'committing' });
      const run = await runImportCommitAction({ batch_id: batchId });
      expect(run.error).toBeNull();
      expect(run.data).toMatchObject({ committed: 1, media_attached: 1, finished: true });
      expect((await getImportBatchAction(batchId)).data).toMatchObject({ status: 'committed' });

      await w.asService();
      const l = await w.one<{ owner_id: string; status: string }>(`SELECT owner_id, status::text AS status FROM listings WHERE import_batch_id = $1::uuid`, batchId);
      expect(l).toEqual({ owner_id: s.agency, status: 'draft' });
    }));
});
