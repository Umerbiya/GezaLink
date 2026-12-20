/**
 * Phase 2 against a real database: an .xlsx goes in, the dry run comes out, and a commit makes the draft. As the real roles, rolled back.
 * Needs `DATABASE_URL` at a database built through `20261229100000_v2_imports`.
 */
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';

import { resetFlagCache } from '../../admin/flags';
import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { commitImportRow, createImportBatch, getImportBatch, listImportRows, moveImportBatch } from '../service';
import { loadSubCities, prepareSheet, stageSheet } from '../sheet';

const d = describe.skipIf(!hasDatabase);

const HEADER = ['external_ref', 'purpose', 'property_type', 'title_en', 'title_am', 'description_en', 'description_am', 'price', 'sub_city', 'neighborhood', 'bedrooms'];

async function xlsx(rows: (string | number | null)[][], header: string[] = HEADER): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Listings');
  ws.addRow(header);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

interface Scene { admin: string; agency: string; subName: string }

async function scene(w: World): Promise<Scene> {
  await w.asService();
  const admin = await w.profile('admin');
  const agency = await w.profile('user');
  await w.rows(`UPDATE profiles SET account_type = 'agency' WHERE id = $1::uuid`, agency);
  await w.rows(`INSERT INTO agency_profiles (profile_id, business_name, slug) VALUES ($1::uuid, 'T Realty', $2)`, agency, `t-realty-${agency.slice(0, 8)}`);
  const sub = await w.subCity();
  const subName = (await w.one<{ name: string }>(`SELECT name FROM sub_cities WHERE id = $1::uuid`, sub)).name;
  await w.rows(`UPDATE feature_flags SET enabled = true WHERE key = 'v2_imports'`);
  resetFlagCache();
  return { admin, agency, subName };
}

const row = (s: Scene, ref: string, over: Partial<Record<(typeof HEADER)[number], string | number | null>> = {}): (string | number | null)[] => {
  const base: Record<string, string | number | null> = {
    external_ref: ref, purpose: 'rent', property_type: 'apartment', title_en: 'Two bedroom in Bole', title_am: 'ባለ ሁለት መኝታ', description_en: 'Bright.', description_am: 'ብሩህ።',
    price: 45000, sub_city: s.subName, neighborhood: 'Bole Atlas', bedrooms: 2, ...over,
  };
  return HEADER.map((h) => base[h] ?? null);
};

const asAdmin = async (w: World, s: Scene) => {
  await w.asService();
  return w.asUser(s.admin);
};

d('imports: stageSheet', () => {
  it('lists the sub-cities the way the wizard does', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const a = await asAdmin(w, s);
      expect(a.role).toBe('admin');
      expect((await loadSubCities(w.tx)).some((x) => x.name === s.subName)).toBe(true);
    }));

  it('an .xlsx becomes a dry run: valid rows new, a bad row failed with the sheet\'s own wording, a row with no reference reported apart; nothing is written to a listing', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const a = await asAdmin(w, s);
      const { id } = await createImportBatch(w.tx, a, { owner_id: s.agency, file_name: 'inventory.xlsx' });
      const file = await xlsx([row(s, 'A-1'), row(s, 'A-2', { price: 'cheap' }), row(s, 'a-1'), row(s, ''), row(s, 'A-5', { sub_city: 'Atlantis' })]);
      const out = await stageSheet(w.tx, a, { batch_id: id, file });
      expect(out.fatal).toBe(false);
      expect(out.sheet_sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(out.counts!.rows).toEqual({ new: 1, failed: 2, skipped: 1 });
      expect(out.rejected.map((r) => [r.row_number, r.errors[0]!.code])).toEqual([[5, 'missing_external_ref']]);
      const rows = (await listImportRows(w.tx, a, { batch_id: id })).items;
      const by = Object.fromEntries(rows.map((r) => [r.external_ref, r]));
      expect(by['A-1']).toMatchObject({ outcome: 'new', row_number: 2 });
      expect(by['A-2']).toMatchObject({ outcome: 'failed', error_code: 'validation_failed' });
      expect((by['A-2']!.errors as { field: string; code: string }[]).map((e) => `${e.field}:${e.code}`)).toEqual(['price:invalid_price']);
      expect(by['a-1']).toMatchObject({ outcome: 'skipped', plan_reason: 'duplicate_in_sheet' });
      expect((by['A-5']!.errors as { code: string }[])[0]!.code).toBe('unknown_sub_city');
      // the two languages are kept apart in the stored row, combined in the temporary listing text
      expect(by['A-1']!.content).toMatchObject({
        title: 'Two bedroom in Bole', description: 'Bright.\n\nብሩህ።',
        i18n: { title: { en: 'Two bedroom in Bole', am: 'ባለ ሁለት መኝታ' }, description: { en: 'Bright.', am: 'ብሩህ።' } },
      });
      await w.asService();
      expect((await w.one<{ n: string }>(`SELECT count(*)::text AS n FROM listings WHERE owner_id = $1::uuid`, s.agency)).n).toBe('0');
      const a2 = await asAdmin(w, s);
      expect((await getImportBatch(w.tx, a2, id)).status).toBe('draft');
    }));

  it('the whole path: stage, confirm, commit makes the draft; the same sheet again is unchanged; a changed price is an update; a blank cell clears nothing', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const a = await asAdmin(w, s);
      const b1 = (await createImportBatch(w.tx, a, { owner_id: s.agency })).id;
      await stageSheet(w.tx, a, { batch_id: b1, file: await xlsx([row(s, 'A-1'), row(s, 'A-2', { title_en: null, title_am: 'ሁለተኛ', description_en: null, description_am: null })]) });
      await moveImportBatch(w.tx, a, { batch_id: b1, to: 'committing' });
      for (const r of (await listImportRows(w.tx, a, { batch_id: b1 })).items) expect(await commitImportRow(w.tx, a, r.id)).toMatchObject({ outcome: 'new' });
      await moveImportBatch(w.tx, a, { batch_id: b1, to: 'committed' });
      await w.asService();
      const ls = await w.rows<{ external_ref: string; status: string; title: string; description: string | null; owner_id: string; neighborhood: string | null }>(
        `SELECT external_ref, status::text AS status, title, description, owner_id, neighborhood FROM listings WHERE owner_id = $1::uuid ORDER BY external_ref`, s.agency);
      expect(ls).toEqual([
        { external_ref: 'A-1', status: 'draft', title: 'Two bedroom in Bole', description: 'Bright.\n\nብሩህ።', owner_id: s.agency, neighborhood: 'Bole Atlas' },
        { external_ref: 'A-2', status: 'draft', title: 'ሁለተኛ', description: null, owner_id: s.agency, neighborhood: 'Bole Atlas' },
      ]);

      // the same file in a new batch: nothing to do. The column order does not matter to the hash.
      const a2 = await asAdmin(w, s);
      const b2 = (await createImportBatch(w.tx, a2, { owner_id: s.agency })).id;
      const same = await stageSheet(w.tx, a2, { batch_id: b2, file: await xlsx([row(s, 'A-1'), row(s, 'A-2', { title_en: null, title_am: 'ሁለተኛ', description_en: null, description_am: null })]) });
      expect(same.counts!.rows).toEqual({ unchanged: 2 });

      // a changed price updates in place; a blank neighborhood cell leaves the value; A-2 is not in this sheet and is not touched
      const b3 = (await createImportBatch(w.tx, a2, { owner_id: s.agency })).id;
      const next = await stageSheet(w.tx, a2, { batch_id: b3, file: await xlsx([row(s, 'a-1', { price: 47000, neighborhood: null })]) });
      expect(next.counts!.rows).toEqual({ updated: 1 });
      await moveImportBatch(w.tx, a2, { batch_id: b3, to: 'committing' });
      const [only] = (await listImportRows(w.tx, a2, { batch_id: b3 })).items;
      expect(await commitImportRow(w.tx, a2, only!.id)).toMatchObject({ outcome: 'updated' });
      await w.asService();
      expect(await w.rows(`SELECT external_ref, price::text AS price, neighborhood FROM listings WHERE owner_id = $1::uuid ORDER BY external_ref`, s.agency)).toEqual([
        { external_ref: 'A-1', price: '47000.00', neighborhood: 'Bole Atlas' },
        { external_ref: 'A-2', price: '45000.00', neighborhood: 'Bole Atlas' },
      ]);
    }));

  it('staging again replaces the batch\'s rows; a sheet that cannot be used saves nothing and says why', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const a = await asAdmin(w, s);
      const { id } = await createImportBatch(w.tx, a, { owner_id: s.agency });
      await stageSheet(w.tx, a, { batch_id: id, file: await xlsx([row(s, 'A-1'), row(s, 'A-2')]) });
      const again = await stageSheet(w.tx, a, { batch_id: id, file: await xlsx([row(s, 'A-3')]) });
      expect(again.counts!.rows).toEqual({ new: 1 });
      expect((await listImportRows(w.tx, a, { batch_id: id })).items.map((r) => r.external_ref)).toEqual(['A-3']);

      const noPrice = await stageSheet(w.tx, a, { batch_id: id, file: await xlsx([['A-9', 'rent', 'apartment', 'T', s.subName]], ['external_ref', 'purpose', 'property_type', 'title_en', 'sub_city']) });
      expect(noPrice).toMatchObject({ fatal: true, counts: null });
      expect(noPrice.problems.some((p) => p.code === 'missing_column' && p.column === 'price')).toBe(true);
      expect((await listImportRows(w.tx, a, { batch_id: id })).items.map((r) => r.external_ref)).toEqual(['A-3']); // untouched

      const prep = await prepareSheet(w.tx, a, await xlsx([row(s, 'A-1')]));
      expect(prep.rows).toHaveLength(1);
      expect((await listImportRows(w.tx, a, { batch_id: id })).items).toHaveLength(1); // a preview saves nothing
    }));

  it('only an Admin with the flag on: others are forbidden, the flag off is feature_disabled, a non-workbook is refused by code', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asService();
      const mod = await w.profile('moderator');
      const a = await asAdmin(w, s);
      const { id } = await createImportBatch(w.tx, a, { owner_id: s.agency });
      const file = await xlsx([row(s, 'A-1')]);
      const m = await w.asUser(mod);
      expect(await w.refusal(() => stageSheet(w.tx, m, { batch_id: id, file }))).toBe('forbidden');
      expect(await w.refusal(() => prepareSheet(w.tx, m, file))).toBe('forbidden');
      const a2 = await asAdmin(w, s);
      expect(await w.refusal(() => stageSheet(w.tx, a2, { batch_id: id, file: Buffer.from('not a workbook') }))).toBe('invalid_sheet_file');
      await w.asService();
      await w.rows(`UPDATE feature_flags SET enabled = false WHERE key = 'v2_imports'`);
      resetFlagCache();
      const a3 = await asAdmin(w, s);
      expect(await w.refusal(() => stageSheet(w.tx, a3, { batch_id: id, file }))).toBe('feature_disabled');
    }));
});
