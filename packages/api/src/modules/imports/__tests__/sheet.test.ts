/** The .xlsx side without a database: the template round-trips through the reader and the parser, and the numbers agree across the three places that hold them. */
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';

import { IMPORT_COLUMNS, IMPORT_LIMITS } from '@Gezalink/core-sdk/imports';

import { IMPORT_MAX_PHOTO_BYTES, IMPORT_MAX_PHOTOS, IMPORT_MAX_ROWS, IMPORT_MAX_VIDEO_BYTES } from '../rules';
import { addisToday, buildTemplate, contentHash, prepareFromGrid, readSheet, sha256Hex } from '../sheet';

const SUBS = [
  { id: '00000000-0000-4000-8000-0000000000b1', name: 'Bole', city_name: 'Addis Ababa' },
  { id: '00000000-0000-4000-8000-0000000000b2', name: 'Kirkos', city_name: 'Addis Ababa' },
];

async function workbook(fill: (ws: ExcelJS.Worksheet) => void, name = 'Listings'): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(name);
  fill(ws);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('limits', () => {
  it('the shared SDK numbers, the module\'s rules and the listing wizard\'s are one set', () => {
    expect(IMPORT_LIMITS.maxRows).toBe(IMPORT_MAX_ROWS);
    expect(IMPORT_LIMITS.maxPhotosPerRow).toBe(IMPORT_MAX_PHOTOS);
    expect(IMPORT_LIMITS.maxPhotoBytes).toBe(IMPORT_MAX_PHOTO_BYTES);
    expect(IMPORT_LIMITS.maxVideoBytes).toBe(IMPORT_MAX_VIDEO_BYTES);
  });
});

describe('the template', () => {
  it('has the four sheets, every column in order with its note, drop-downs on the choice columns, and the lookups', async () => {
    const buf = await buildTemplate(SUBS);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Listings', 'Instructions', 'Example', 'Lookups']);
    const ws = wb.getWorksheet('Listings')!;
    expect(ws.getRow(1).values).toEqual([undefined, ...IMPORT_COLUMNS.map((c) => c.header)]);
    expect(ws.actualRowCount).toBe(1); // no data row: the example is on its own sheet, so it can never be imported by accident
    const purposeCol = IMPORT_COLUMNS.findIndex((c) => c.key === 'purpose') + 1;
    expect(ws.getCell(2, purposeCol).dataValidation?.formulae?.[0]).toBe('"rent,sale"');
    const sub = IMPORT_COLUMNS.findIndex((c) => c.key === 'sub_city') + 1;
    expect(ws.getCell(2, sub).dataValidation?.formulae?.[0]).toBe('Lookups!$A$2:$A$3');
    expect(wb.getWorksheet('Lookups')!.getRow(3).values).toEqual([undefined, 'Kirkos', 'Addis Ababa']);
  });

  it('the example row, read back and parsed, is a valid listing: the template teaches the format it accepts', async () => {
    const buf = await buildTemplate(SUBS);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    // move the example under the Listings header the way a person copying it would
    const ex = wb.getWorksheet('Example')!;
    const grid = [ex.getRow(1), ex.getRow(2)].map((r) => IMPORT_COLUMNS.map((_, i) => {
      const v = r.getCell(i + 1).value;
      return v === undefined ? null : (v as string | number | boolean | null);
    }));
    const r = prepareFromGrid(grid, SUBS, '2026-12-20');
    expect(r.fatal).toBe(false);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]!.errors).toEqual([]);
    expect(r.rows[0]!.content).toMatchObject({ purpose: 'rent', sub_city_id: SUBS[0]!.id, price: 45000 });
  });
});

describe('readSheet', () => {
  it('reads strings, numbers, booleans, dates, rich text, formulas and hyperlinks; blank cells are null', async () => {
    const buf = await workbook((ws) => {
      ws.addRow(['external_ref', 'price', 'is_furnished', 'available_from', 'title_en', 'title_am', 'neighborhood']);
      ws.addRow([
        'A-1', 45000, true, new Date(Date.UTC(2027, 0, 15)),
        { richText: [{ text: 'Two ' }, { text: 'bedroom', font: { bold: true } }] },
        { formula: 'A2&"x"', result: 'A-1x' },
        { text: 'Bole Atlas', hyperlink: 'https://example.com' },
      ]);
    });
    const grid = await readSheet(buf);
    expect(grid[0]).toEqual(['external_ref', 'price', 'is_furnished', 'available_from', 'title_en', 'title_am', 'neighborhood']);
    expect(grid[1]![0]).toBe('A-1');
    expect(grid[1]![1]).toBe(45000);
    expect(grid[1]![2]).toBe(true);
    expect((grid[1]![3] as Date).toISOString().slice(0, 10)).toBe('2027-01-15');
    expect(grid[1]!.slice(4)).toEqual(['Two bedroom', 'A-1x', 'Bole Atlas']);
  });

  it('the Listings sheet is used wherever it sits, else the first; a formula error is an error cell', async () => {
    const buf = await workbook((ws) => ws.addRow(['external_ref']), 'listings ');
    expect((await readSheet(buf))[0]).toEqual(['external_ref']);
    const err = await workbook((ws) => {
      ws.addRow(['price']);
      ws.addRow([{ error: '#REF!' } as ExcelJS.CellErrorValue]);
    }, 'Other');
    expect((await readSheet(err))[1]![0]).toEqual({ error: '#REF!' });
  });

  it('stops at the row limit instead of reading a million rows', async () => {
    const buf = await workbook((ws) => {
      ws.addRow(['external_ref']);
      for (let i = 0; i < 700; i++) ws.addRow([`R-${i}`]);
    });
    expect((await readSheet(buf)).length).toBe(IMPORT_LIMITS.maxRows + 2);
  });

  it('refuses what is not an xlsx, a truncated zip and an oversize file, with codes', async () => {
    await expect(readSheet(Buffer.from('a,b\n1,2\n'))).rejects.toMatchObject({ code: 'invalid_sheet_file' });
    await expect(readSheet(Buffer.from('PK\u0003\u0004 not really a workbook'))).rejects.toMatchObject({ code: 'invalid_sheet_file' });
    await expect(readSheet(Buffer.alloc(IMPORT_LIMITS.maxSheetBytes + 1, 0x50))).rejects.toMatchObject({ code: 'sheet_file_too_large' });
    await expect(readSheet(Buffer.alloc(0))).rejects.toMatchObject({ code: 'invalid_sheet_file' });
  });
});

describe('hashes and dates', () => {
  it('the content hash ignores key order and changes with any value', () => {
    const a = contentHash({ title: 'x', i18n: { title: { en: 'x' } }, price: 1 });
    expect(contentHash({ price: 1, i18n: { title: { en: 'x' } }, title: 'x' })).toBe(a);
    expect(contentHash({ title: 'x', i18n: { title: { en: 'x' } }, price: 2 })).not.toBe(a);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('"today" is the Addis Ababa date (UTC+3)', () => {
    expect(addisToday(new Date('2026-12-20T21:30:00Z'))).toBe('2026-12-21');
    expect(addisToday(new Date('2026-12-20T20:59:00Z'))).toBe('2026-12-20');
  });
});
