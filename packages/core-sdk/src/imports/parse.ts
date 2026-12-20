/**
 * Reads the import sheet: a grid of cells in, rows out (`content` as the SQL doors take it, the English and Amharic text kept apart in
 * `content.i18n`, and every problem said per row and column). Pure and dependency free; reading the .xlsx into a grid is `modules/imports/sheet.ts`.
 *
 * **Temporary combined text (decision recorded in `docs/imports/phase_0_spike.md`).** `listings` has one title and one description, so
 * `title` is the English title (the Amharic one when there is no English) and `description` is the English text, a blank line, then the
 * Amharic text. `content.i18n` keeps the two languages apart so a later translations table can be filled from it. That is a limitation, not the design.
 *
 * **A blank cell means "not in this sheet", never "clear this value":** the key is left out of `content`, and the update door only writes the
 * keys it is given, so a later sheet with an empty cell leaves what is on the listing alone.
 *
 * SQL (`_import_content_problem`) repeats every bound here; this is only so a person is told which cell is wrong before anything is saved.
 */
import { columnForHeader, CONSTRUCTION_STATUSES, IMPORT_COLUMNS, normalizeHeader, PROPERTY_TYPES, PURPOSES, type ImportColumn } from './columns';
import { IMPORT_CONTENT_BOUNDS, IMPORT_LIMITS } from './limits';

export type Cell = string | number | boolean | Date | null | undefined | { error: string };

export interface SubCityRef {
  id: string;
  name: string;
  city_name?: string | null;
}

export interface CellProblem {
  field: string;
  code: string;
  message: string;
}

export interface ParsedRow {
  /** The spreadsheet row (the header is row 1, the first listing row 2). */
  row_number: number;
  external_ref: string;
  content: Record<string, unknown>;
  errors: CellProblem[];
  warnings: CellProblem[];
}

export interface RejectedRow {
  row_number: number;
  errors: CellProblem[];
}

/** A problem with the sheet as a whole. */
export interface SheetProblem {
  code: 'empty_sheet' | 'missing_column' | 'too_many_rows' | 'duplicate_column' | 'unknown_column' | 'no_title_column';
  message: string;
  column?: string;
}

export interface ParseResult {
  rows: ParsedRow[];
  /** Rows that cannot be saved at all (no usable reference). They are shown, not staged. */
  rejected: RejectedRow[];
  problems: SheetProblem[];
  /** True when the sheet cannot be used whatever its rows say (a column every row needs is missing, or it is over the row limit). */
  fatal: boolean;
}

export interface ParseOptions {
  subCities: readonly SubCityRef[];
  /** `YYYY-MM-DD`, injected so the parser stays pure and testable. */
  today: string;
}

const TRUE_WORDS = new Set(['yes', 'y', 'true', '1', 'x', 'አዎ', 'አዎን', 'ነው']);
const FALSE_WORDS = new Set(['no', 'n', 'false', '0', 'አይ', 'አይደለም', 'የለም']);

const PURPOSE_WORDS: Record<string, (typeof PURPOSES)[number]> = {
  rent: 'rent', for_rent: 'rent', rental: 'rent', to_let: 'rent', ኪራይ: 'rent',
  sale: 'sale', for_sale: 'sale', sell: 'sale', buy: 'sale', ሽያጭ: 'sale',
};
const TYPE_WORDS: Record<string, (typeof PROPERTY_TYPES)[number]> = {
  apartment: 'apartment', flat: 'apartment', apt: 'apartment', አፓርታማ: 'apartment',
  house: 'house', villa: 'house', home: 'house', ቤት: 'house', ቪላ: 'house',
  condo: 'condo', condominium: 'condo', ኮንዶሚኒየም: 'condo',
  commercial: 'commercial', office: 'commercial', shop: 'commercial', store: 'commercial', warehouse: 'commercial', ንግድ: 'commercial',
  land: 'land', plot: 'land', ቦታ: 'land', መሬት: 'land',
};
const CONSTRUCTION_WORDS: Record<string, (typeof CONSTRUCTION_STATUSES)[number]> = {
  ready_to_move: 'ready_to_move', ready: 'ready_to_move', completed: 'ready_to_move', finished: 'ready_to_move',
  under_construction: 'under_construction', building: 'under_construction', ongoing: 'under_construction',
  off_plan: 'off_plan', offplan: 'off_plan', plan: 'off_plan',
};

const isBlank = (c: Cell): boolean => c === null || c === undefined || (typeof c === 'string' && c.trim() === '');

/** The words a person may type for a drop-down value, folded like a header ("For Rent" and "for_rent"). */
const word = (c: Cell): string => normalizeHeader(typeof c === 'string' ? c : String(c));

function asText(c: Cell): string {
  if (c instanceof Date) return c.toISOString().slice(0, 10);
  if (typeof c === 'object' && c !== null) return '';
  // drop control characters (keep tab, newline and carriage return, which a description may hold)
  const clean = [...String(c).replace(/\u00a0/g, ' ')]
    .filter((ch) => {
      const n = ch.codePointAt(0)!;
      return n === 9 || n === 10 || n === 13 || (n >= 32 && n !== 127);
    })
    .join('');
  return clean.trim();
}

/** "45,000", "45 000", "ETB 45000", "45000 birr", "ብር 45000" -> 45000. Anything else is NaN. */
export function parseNumber(c: Cell): number {
  if (typeof c === 'number') return Number.isFinite(c) ? c : NaN;
  if (typeof c !== 'string') return NaN;
  const s = c
    .replace(/\u00a0/g, ' ')
    .replace(/\b(etb|birr)\b/gi, '')
    .replace(/ብር/g, '')
    .replace(/[,\s]/g, '');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
  return Number(s);
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseDate(c: Cell): string | null {
  if (c instanceof Date) return Number.isNaN(c.getTime()) ? null : c.toISOString().slice(0, 10);
  if (typeof c !== 'string') return null;
  const m = ISO_DATE.exec(c.trim());
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? c.trim() : null;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

function resolveSubCity(name: string, city: string | null, list: readonly SubCityRef[]): { id: string } | { code: string; message: string } {
  const hits = list.filter((s) => fold(s.name) === fold(name));
  if (hits.length === 0) return { code: 'unknown_sub_city', message: `"${name}" is not a sub-city we know. Use a name from the Lookups sheet.` };
  if (city) {
    const inCity = hits.filter((s) => fold(s.city_name ?? '') === fold(city));
    if (inCity.length === 1) return { id: inCity[0]!.id };
    return { code: 'unknown_sub_city', message: `There is no sub-city "${name}" in "${city}". Check both against the Lookups sheet.` };
  }
  if (hits.length > 1) return { code: 'ambiguous_sub_city', message: `"${name}" exists in more than one city. Fill the city column too.` };
  return { id: hits[0]!.id };
}

/** One cell, converted. Returns `undefined` for "blank, leave out", a value, or a problem. */
function convert(col: ImportColumn, c: Cell, o: ParseOptions): { value: unknown } | { problem: CellProblem } | undefined {
  if (typeof c === 'object' && c !== null && !(c instanceof Date) && 'error' in c) {
    return { problem: { field: col.key, code: 'cell_error', message: `The cell holds a spreadsheet error (${c.error}).` } };
  }
  if (isBlank(c)) return undefined;
  const bad = (code: string, message: string) => ({ problem: { field: col.key, code, message } });
  switch (col.kind) {
    case 'ref':
    case 'text':
    case 'longtext':
    case 'sub_city':
      return { value: asText(c) };
    case 'number': {
      const n = parseNumber(c);
      if (Number.isNaN(n)) return bad(`invalid_${col.key}`, 'Expected a number, digits only.');
      return { value: n };
    }
    case 'int': {
      const n = parseNumber(c);
      if (Number.isNaN(n) || !Number.isInteger(n)) return bad(`invalid_${col.key}`, 'Expected a whole number.');
      return { value: n };
    }
    case 'bool': {
      const w = typeof c === 'boolean' ? String(c) : word(c);
      if (TRUE_WORDS.has(w)) return { value: true };
      if (FALSE_WORDS.has(w)) return { value: false };
      return bad(`invalid_${col.key}`, 'Expected yes or no.');
    }
    case 'date': {
      const d = parseDate(c);
      if (!d) return bad('invalid_date', 'Expected a date as YYYY-MM-DD.');
      if (daysBetween(o.today, d) > IMPORT_CONTENT_BOUNDS.availableFromMaxDays) return bad('invalid_date', 'That date is more than two years ahead.');
      return { value: d };
    }
    case 'purpose': {
      const v = PURPOSE_WORDS[word(c)];
      return v ? { value: v } : bad('invalid_purpose', 'Expected rent or sale.');
    }
    case 'property_type': {
      const v = TYPE_WORDS[word(c)];
      return v ? { value: v } : bad('invalid_property_type', `Expected one of: ${PROPERTY_TYPES.join(', ')}.`);
    }
    case 'construction': {
      const v = CONSTRUCTION_WORDS[word(c)];
      return v ? { value: v } : bad('invalid_construction_status', `Expected one of: ${CONSTRUCTION_STATUSES.join(', ')}.`);
    }
  }
}

/** Numeric and text bounds, the same as SQL's. */
function bounds(content: Record<string, unknown>, errors: CellProblem[]): void {
  const B = IMPORT_CONTENT_BOUNDS;
  const num = (k: string) => (typeof content[k] === 'number' ? (content[k] as number) : undefined);
  const err = (field: string, code: string, message: string) => errors.push({ field, code, message });
  const price = num('price');
  if (price !== undefined && (price < 0 || price >= B.priceMax)) err('price', 'invalid_price', 'The price is out of range.');
  const lat = num('lat');
  const lng = num('lng');
  if (lat !== undefined && Math.abs(lat) > 90) err('lat', 'invalid_coordinates', 'Latitude must be between -90 and 90.');
  if (lng !== undefined && Math.abs(lng) > 180) err('lng', 'invalid_coordinates', 'Longitude must be between -180 and 180.');
  if ((lat === undefined) !== (lng === undefined)) err(lat === undefined ? 'lat' : 'lng', 'incomplete_coordinates', 'Give both lat and lng, or neither.');
  const area = num('area_sqm');
  if (area !== undefined && (area < 0 || area > B.areaMax)) err('area_sqm', 'invalid_area', 'The area is out of range.');
  for (const k of ['bedrooms', 'bathrooms', 'kitchens', 'floor_count']) {
    const v = num(k);
    if (v !== undefined && (v < 0 || v > B.countMax)) err(k, `invalid_${k}`, `Must be between 0 and ${B.countMax}.`);
  }
  const len = (k: string, max: number) => {
    const v = content[k];
    if (typeof v === 'string' && [...v].length > max) err(k, `invalid_${k}`, `At most ${max} characters.`);
  };
  len('neighborhood', B.neighborhoodMax);
  len('woreda', B.woredaMax);
  len('agent_display_name', B.agentNameMax);
}

/** Title and description from the two languages (the temporary combined text), and the i18n record that keeps them apart. */
function combineText(t: { en?: string; am?: string }, d: { en?: string; am?: string }): { title?: string; description?: string; i18n?: Record<string, unknown> } {
  const out: { title?: string; description?: string; i18n?: Record<string, unknown> } = {};
  const title = t.en || t.am;
  if (title) out.title = title;
  const desc = [d.en, d.am].filter(Boolean).join('\n\n');
  if (desc) out.description = desc;
  const i18n: Record<string, unknown> = {};
  if (t.en || t.am) i18n.title = { ...(t.en ? { en: t.en } : {}), ...(t.am ? { am: t.am } : {}) };
  if (d.en || d.am) i18n.description = { ...(d.en ? { en: d.en } : {}), ...(d.am ? { am: d.am } : {}) };
  if (Object.keys(i18n).length > 0) out.i18n = i18n;
  return out;
}

/** JSON with sorted keys at every level: the same content always has the same bytes, so the same hash. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

export function parseSheetGrid(grid: readonly (readonly Cell[])[], opts: ParseOptions): ParseResult {
  const result: ParseResult = { rows: [], rejected: [], problems: [], fatal: false };
  const header = grid[0];
  if (!header || header.every(isBlank)) {
    result.problems.push({ code: 'empty_sheet', message: 'The sheet is empty. The first row must hold the column headers.' });
    result.fatal = true;
    return result;
  }

  // header row -> column index
  const at = new Map<string, number>();
  header.forEach((h, i) => {
    if (isBlank(h)) return;
    const col = columnForHeader(h);
    if (!col) {
      result.problems.push({ code: 'unknown_column', column: asText(h), message: `The column "${asText(h)}" is not used and was ignored.` });
      return;
    }
    if (at.has(col.key)) {
      result.problems.push({ code: 'duplicate_column', column: col.key, message: `The column "${col.key}" appears twice; the first one is used.` });
      return;
    }
    at.set(col.key, i);
  });
  for (const col of IMPORT_COLUMNS.filter((c) => c.required)) {
    if (!at.has(col.key)) {
      result.problems.push({ code: 'missing_column', column: col.key, message: `The column "${col.key}" is missing.` });
      result.fatal = true;
    }
  }
  if (!at.has('title_en') && !at.has('title_am')) {
    result.problems.push({ code: 'no_title_column', message: 'The sheet needs a title_en or a title_am column.' });
    result.fatal = true;
  }

  const body: { n: number; cells: readonly Cell[] }[] = [];
  for (let i = 1; i < grid.length; i++) {
    const cells = grid[i] ?? [];
    if (cells.every(isBlank)) continue;
    body.push({ n: i + 1, cells });
  }
  if (body.length === 0) {
    result.problems.push({ code: 'empty_sheet', message: 'There are no listing rows under the header.' });
    result.fatal = true;
  }
  if (body.length > IMPORT_LIMITS.maxRows) {
    result.problems.push({ code: 'too_many_rows', message: `A sheet may hold at most ${IMPORT_LIMITS.maxRows} listings; this one has ${body.length}. Split it.` });
    result.fatal = true;
  }
  if (result.fatal) return result;

  for (const { n, cells } of body) {
    const errors: CellProblem[] = [];
    const warnings: CellProblem[] = [];
    const content: Record<string, unknown> = {};
    const text = { title: {} as { en?: string; am?: string }, description: {} as { en?: string; am?: string } };
    let city: string | null = null;
    let subCityName: string | null = null;
    let ref = '';

    for (const col of IMPORT_COLUMNS) {
      const idx = at.get(col.key);
      if (idx === undefined) continue;
      const r = convert(col, cells[idx], opts);
      if (!r) continue;
      if ('problem' in r) {
        errors.push(r.problem);
        continue;
      }
      const v = r.value;
      switch (col.key) {
        case 'external_ref': ref = v as string; break;
        case 'title_en': text.title.en = v as string; break;
        case 'title_am': text.title.am = v as string; break;
        case 'description_en': text.description.en = v as string; break;
        case 'description_am': text.description.am = v as string; break;
        case 'city': city = v as string; break;
        case 'sub_city': subCityName = v as string; break;
        default: content[col.key] = v;
      }
    }

    // the reference decides whether the row can be staged at all
    const refProblems: CellProblem[] = [];
    if (!ref) refProblems.push({ field: 'external_ref', code: 'missing_external_ref', message: 'Every row needs an external_ref.' });
    else if ([...ref].length > IMPORT_LIMITS.maxRefChars) refProblems.push({ field: 'external_ref', code: 'invalid_external_ref', message: `At most ${IMPORT_LIMITS.maxRefChars} characters.` });
    if (refProblems.length > 0) {
      result.rejected.push({ row_number: n, errors: [...refProblems, ...errors.filter((e) => e.field === 'external_ref')] });
      continue;
    }

    Object.assign(content, combineText(text.title, text.description));
    const B = IMPORT_CONTENT_BOUNDS;
    if (typeof content.title === 'string' && [...content.title].length > B.titleMax) errors.push({ field: 'title', code: 'invalid_title', message: `At most ${B.titleMax} characters.` });
    if (typeof content.description === 'string' && [...content.description].length > B.descriptionMax) errors.push({ field: 'description', code: 'invalid_description', message: `At most ${B.descriptionMax} characters in all.` });
    if (content.title === undefined) errors.push({ field: 'title', code: 'missing_title', message: 'Give a title in English or in Amharic.' });
    if (subCityName === null) {
      errors.push({ field: 'sub_city', code: 'missing_sub_city', message: 'Every row needs a sub_city.' });
    } else {
      const sc = resolveSubCity(subCityName, city, opts.subCities);
      if ('id' in sc) content.sub_city_id = sc.id;
      else errors.push({ field: 'sub_city', code: sc.code, message: sc.message });
    }
    for (const col of IMPORT_COLUMNS.filter((c) => c.required && c.kind !== 'ref' && c.kind !== 'sub_city')) {
      if (content[col.key] === undefined && !errors.some((e) => e.field === col.key)) errors.push({ field: col.key, code: `missing_${col.key}`, message: `"${col.key}" is required.` });
    }
    bounds(content, errors);

    if (content.purpose === 'rent' && typeof content.price === 'number' && content.price > 0 && content.price < 500) {
      warnings.push({ field: 'price', code: 'price_looks_low', message: 'A monthly rent under 500 birr is unusual. Is the price in birr?' });
    }
    if (content.purpose === 'sale' && typeof content.price === 'number' && content.price > 0 && content.price < 100_000) {
      warnings.push({ field: 'price', code: 'price_looks_low', message: 'A sale price under 100,000 birr is unusual. Is the price in birr?' });
    }
    if (content.property_type === 'land' && (content.bedrooms || content.bathrooms)) {
      warnings.push({ field: 'bedrooms', code: 'rooms_on_land', message: 'A plot of land with bedrooms or bathrooms: is the type right?' });
    }
    result.rows.push({ row_number: n, external_ref: ref, content, errors, warnings });
  }
  return result;
}
