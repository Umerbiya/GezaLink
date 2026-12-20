/**
 * `imports` — the .xlsx side: the template an Admin downloads, reading the filled sheet back into a grid, and staging its rows (the dry run).
 *
 * **Reachable only as `@Gezalink/api/modules/imports/sheet`**, never from `index.ts`: `exceljs` is a large server-only dependency that no page
 * bundle should pull in (same reason as `billing/invoice-pdf`). The reading rules themselves (columns, cell conversion, the temporary combined
 * English and Amharic text, the media matching) are pure and live in `@Gezalink/core-sdk/imports`, which the browser shares.
 *
 * What a sheet can hold is bounded before it is opened (`IMPORT_LIMITS.maxSheetBytes`) and while it is read (the first sheet only, at most
 * `maxRows + 1` rows and 60 columns, cell text capped), because an .xlsx is a zip and its size on the wire says little about what it unpacks to.
 */
import { createHash } from 'node:crypto';

import ExcelJS from 'exceljs';

import { canonicalJson, CONSTRUCTION_STATUSES, IMPORT_COLUMNS, IMPORT_LIMITS, parseSheetGrid, PROPERTY_TYPES, PURPOSES } from '@Gezalink/core-sdk/imports';
import type { Cell, ParseResult, RejectedRow, SheetProblem, SubCityRef } from '@Gezalink/core-sdk/imports';

import { assertCan, DomainError } from '../../core';
import type { Actor } from '../../core';
import { assertImportsOpen } from './plumbing';
import { saveImportRows } from './service';
import type { ImportCounts, ImportRowInput } from './service';

type Tx = Parameters<typeof saveImportRows>[0];

const MAX_COLUMNS = 60;
const MAX_CELL_CHARS = 20_000;
const SHEET_NAME = 'Listings';

async function gate(tx: Tx, actor: Actor): Promise<void> {
  assertCan(actor, 'import.manage');
  await assertImportsOpen(tx, actor);
}

/** The active sub-cities, from the same SECURITY DEFINER function the listing wizard's picker uses (public reference data). */
export async function loadSubCities(tx: Tx): Promise<SubCityRef[]> {
  const rows = await tx.$queryRaw<{ data: { id: string; name: string; city_name: string | null }[] }[]>`SELECT public.list_sub_cities() AS data`;
  return (rows[0]?.data ?? []).map((r) => ({ id: r.id, name: r.name, city_name: r.city_name }));
}

export function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** What "unchanged" is decided from: the hash of the row's content as parsed (sorted keys, so the order of the sheet's columns does not matter). */
export function contentHash(content: Record<string, unknown>): string {
  return sha256Hex(canonicalJson(content));
}

// ---------------------------------------------------------------------------------------------
// the template
// ---------------------------------------------------------------------------------------------

const INSTRUCTIONS: string[] = [
  'How to fill this sheet',
  '',
  '1. One row per property, on the Listings sheet, starting at row 2. Row 1 holds the column headers: leave them as they are.',
  '2. external_ref is YOUR reference for the property. Keep it unique and never change it: a later sheet uses it to find the same listing again and update it instead of making a copy.',
  '3. Required: external_ref, purpose, property_type, a title (title_en or title_am), price and sub_city. Everything else is optional.',
  '4. Write English and Amharic text in their own columns (title_en / title_am, description_en / description_am). Fill one or both.',
  '5. A blank cell means "nothing to say here". It never erases a value on a listing that already exists.',
  '6. Prices are in Ethiopian birr (ETB), VAT included: per month for a rent, the full price for a sale.',
  '7. Pick sub_city from the drop-down (the Lookups sheet lists them). Yes/no columns take yes or no.',
  '',
  'Photos and videos',
  '',
  'Put the files in a folder (or a ZIP) with one sub-folder per external_ref, named exactly like the reference:',
  '    BOLE-0001/01.jpg, BOLE-0001/02.jpg, BOLE-0001/cover.jpg, BOLE-0001/tour.mp4',
  'Photos keep the order of their file names (2 comes before 10). A photo called cover (or main) is the cover photo. JPG, PNG or WebP up to 8 MB each, at most 20 per property. One video per property, MP4 or WebM up to 50 MB.',
  '',
  'Every imported property arrives as a DRAFT owned by the agency account. Nothing is published until the agency reviews it and submits it as usual.',
];

/** The template as an .xlsx: the Listings sheet (headers with notes, drop-downs), Instructions, Example and Lookups. */
export async function buildTemplate(subCities: readonly SubCityRef[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Gezalink';
  const ws = wb.addWorksheet(SHEET_NAME, { views: [{ state: 'frozen', ySplit: 1 }] });
  const cols = IMPORT_COLUMNS;
  ws.columns = cols.map((c) => ({ header: c.header, key: c.key, width: Math.max(14, c.header.length + 4) }));
  const head = ws.getRow(1);
  head.font = { bold: true };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF7' } };
  cols.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.note = `${c.required ? 'Required. ' : ''}${c.help}`;
    if (c.required) cell.font = { bold: true, color: { argb: 'FFB00020' } };
  });

  const ins = wb.addWorksheet('Instructions');
  ins.getColumn(1).width = 120;
  INSTRUCTIONS.forEach((line, i) => {
    const cell = ins.addRow([line]).getCell(1);
    cell.alignment = { wrapText: true, vertical: 'top' };
    if (i === 0 || line === 'Photos and videos') cell.font = { bold: true, size: 13 };
  });

  const ex = wb.addWorksheet('Example');
  ex.columns = ws.columns.map((c) => ({ header: String(c.header), key: String(c.key), width: c.width }));
  ex.getRow(1).font = { bold: true };
  ex.addRow(Object.fromEntries(cols.map((c) => [c.key, c.key === 'sub_city' ? (subCities[0]?.name ?? c.example) : c.example])));

  const lk = wb.addWorksheet('Lookups');
  lk.addRow(['sub_city', 'city']).font = { bold: true };
  for (const s of subCities) lk.addRow([s.name, s.city_name ?? '']);
  lk.getColumn(1).width = 26;
  lk.getColumn(2).width = 26;
  const subCityRange = subCities.length > 0 ? `Lookups!$A$2:$A$${subCities.length + 1}` : null;

  const list = (values: readonly string[]) => ({ type: 'list' as const, allowBlank: true, formulae: [`"${values.join(',')}"`] });
  const rows = IMPORT_LIMITS.maxRows + 1;
  cols.forEach((c, i) => {
    let dv: ExcelJS.DataValidation | undefined;
    if (c.kind === 'purpose') dv = list(PURPOSES);
    else if (c.kind === 'property_type') dv = list(PROPERTY_TYPES);
    else if (c.kind === 'construction') dv = list(CONSTRUCTION_STATUSES);
    else if (c.kind === 'bool') dv = list(['yes', 'no']);
    else if (c.kind === 'sub_city' && subCityRange) dv = { type: 'list', allowBlank: true, formulae: [subCityRange] };
    if (!dv) return;
    for (let r = 2; r <= rows; r++) ws.getCell(r, i + 1).dataValidation = dv;
  });

  wb.views = [{ activeTab: 0, x: 0, y: 0, width: 10000, height: 20000, firstSheet: 0, visibility: 'visible' }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ---------------------------------------------------------------------------------------------
// reading
// ---------------------------------------------------------------------------------------------

function toCell(v: ExcelJS.CellValue): Cell {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'string') return v.length > MAX_CELL_CHARS ? v.slice(0, MAX_CELL_CHARS) : v;
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'object') {
    if ('error' in v) return { error: String(v.error) };
    if ('richText' in v) return toCell(v.richText.map((r) => r.text).join(''));
    if ('formula' in v || 'sharedFormula' in v) return 'result' in v && v.result !== undefined ? toCell(v.result as ExcelJS.CellValue) : null;
    if ('text' in v) return toCell(String(v.text)); // a hyperlink: its visible text
  }
  return null;
}

/**
 * The Listings sheet (else the first one) as a grid. Throws `invalid_sheet_file` for a file that is not a readable .xlsx and
 * `sheet_file_too_large` over the byte limit.
 */
export async function readSheet(file: Buffer): Promise<Cell[][]> {
  if (file.byteLength > IMPORT_LIMITS.maxSheetBytes) throw new DomainError('sheet_file_too_large', { detail: `A sheet may be at most ${IMPORT_LIMITS.maxSheetBytes} bytes.` });
  // an .xlsx is a zip that starts with "PK": refuse anything else before the parser sees it
  if (file.byteLength < 4 || file[0] !== 0x50 || file[1] !== 0x4b) throw new DomainError('invalid_sheet_file', { detail: 'The file is not an .xlsx workbook.' });
  const wb = new ExcelJS.Workbook();
  try {
    // exceljs wants an ArrayBuffer-like; a Buffer slice keeps the bytes exact
    await wb.xlsx.load(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
  } catch {
    throw new DomainError('invalid_sheet_file', { detail: 'The file could not be read as an .xlsx workbook.' });
  }
  const ws = wb.worksheets.find((w) => w.name.trim().toLowerCase() === SHEET_NAME.toLowerCase()) ?? wb.worksheets[0];
  if (!ws) return [];
  const grid: Cell[][] = [];
  const lastRow = Math.min(ws.actualRowCount > 0 ? ws.rowCount : 0, IMPORT_LIMITS.maxRows + 2);
  const lastCol = Math.min(ws.columnCount, MAX_COLUMNS);
  for (let r = 1; r <= lastRow; r++) {
    const row = ws.getRow(r);
    const cells: Cell[] = [];
    for (let c = 1; c <= lastCol; c++) cells.push(toCell(row.getCell(c).value));
    grid.push(cells);
  }
  return grid;
}

// ---------------------------------------------------------------------------------------------
// staging (the dry run)
// ---------------------------------------------------------------------------------------------

export interface PreparedSheet {
  rows: ImportRowInput[];
  rejected: RejectedRow[];
  problems: SheetProblem[];
  fatal: boolean;
  sheet_sha256: string;
}

/** `today` in Addis Ababa (UTC+3, no daylight saving), the day `available_from` is bounded against. */
export function addisToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);
}

export function prepareFromGrid(grid: Cell[][], subCities: readonly SubCityRef[], today: string): Omit<PreparedSheet, 'sheet_sha256'> {
  const parsed: ParseResult = parseSheetGrid(grid, { subCities, today });
  return {
    rows: parsed.rows.map((r) => ({
      row_number: r.row_number,
      external_ref: r.external_ref,
      content: r.content,
      content_hash: contentHash(r.content),
      errors: r.errors,
      warnings: r.warnings,
    })),
    rejected: parsed.rejected,
    problems: parsed.problems,
    fatal: parsed.fatal,
  };
}

/** Reads and parses a sheet without saving anything: what the dry-run screen shows before it is committed to a batch. */
export async function prepareSheet(tx: Tx, actor: Actor, file: Buffer): Promise<PreparedSheet> {
  await gate(tx, actor);
  const grid = await readSheet(file);
  const subCities = await loadSubCities(tx);
  return { ...prepareFromGrid(grid, subCities, addisToday()), sheet_sha256: sha256Hex(file) };
}

export interface StagedSheet {
  counts: ImportCounts | null;
  rejected: RejectedRow[];
  problems: SheetProblem[];
  fatal: boolean;
  sheet_sha256: string;
}

/**
 * Parses the sheet and saves its rows into a DRAFT batch (the dry run: the SQL door classifies each row, new, updated, unchanged, skipped,
 * review-required or failed, and writes nothing to any listing). `replace` swaps the batch's rows for the new sheet's. A fatal sheet (a
 * required column missing, over the row limit) saves nothing and says why.
 */
export async function stageSheet(tx: Tx, actor: Actor, input: { batch_id: string; file: Buffer; replace?: boolean }): Promise<StagedSheet> {
  const prepared = await prepareSheet(tx, actor, input.file);
  if (prepared.fatal) return { counts: null, rejected: prepared.rejected, problems: prepared.problems, fatal: true, sheet_sha256: prepared.sheet_sha256 };
  const counts = await saveImportRows(tx, actor, { batch_id: input.batch_id, rows: prepared.rows, replace: input.replace ?? true });
  return { counts, rejected: prepared.rejected, problems: prepared.problems, fatal: false, sheet_sha256: prepared.sheet_sha256 };
}

/** The template for the signed-in Admin (the gate, the live sub-city list, the file). */
export async function exportTemplate(tx: Tx, actor: Actor): Promise<Buffer> {
  await gate(tx, actor);
  return buildTemplate(await loadSubCities(tx));
}
