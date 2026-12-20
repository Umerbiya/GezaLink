import { describe, expect, it } from 'vitest';
import { columnForHeader, IMPORT_COLUMNS, normalizeHeader } from './columns';
import { canonicalJson, parseDate, parseNumber, parseSheetGrid, type Cell } from './parse';

const BOLE = { id: '00000000-0000-4000-8000-0000000000b1', name: 'Bole', city_name: 'Addis Ababa' };
const KIRKOS = { id: '00000000-0000-4000-8000-0000000000b2', name: 'Kirkos', city_name: 'Addis Ababa' };
const BOLE2 = { id: '00000000-0000-4000-8000-0000000000b3', name: 'Bole', city_name: 'Adama' };
const OPTS = { subCities: [BOLE, KIRKOS], today: '2026-12-20' };

const H = ['external_ref', 'purpose', 'property_type', 'title_en', 'title_am', 'description_en', 'description_am', 'price', 'sub_city'];
const row = (over: Record<string, Cell> = {}): Cell[] => {
  const base: Record<string, Cell> = {
    external_ref: 'A-1', purpose: 'rent', property_type: 'apartment', title_en: 'Two bedroom', title_am: 'ባለ ሁለት መኝታ',
    description_en: 'Bright.', description_am: 'ብሩህ።', price: 45000, sub_city: 'Bole', ...over,
  };
  return H.map((h) => base[h] ?? null);
};
const sheet = (rows: Cell[][], header: Cell[] = H) => [header, ...rows];

describe('columns', () => {
  it('every header and alias is unique after folding, so a header can only mean one column', () => {
    const seen = new Map<string, string>();
    for (const c of IMPORT_COLUMNS) {
      for (const h of [c.key, ...c.aliases]) {
        const n = normalizeHeader(h);
        expect(seen.get(n), `${h} is also ${seen.get(n)}`).toBeUndefined();
        seen.set(n, c.key);
      }
    }
  });
  it('folds case, spaces and dashes', () => {
    expect(columnForHeader(' Sub-City ')?.key).toBe('sub_city');
    expect(columnForHeader('PRICE (ETB)')?.key).toBe('price');
    expect(columnForHeader('nonsense')).toBeUndefined();
  });
});

describe('cell readers', () => {
  it('numbers', () => {
    expect(parseNumber('45,000')).toBe(45000);
    expect(parseNumber('ETB 45 000')).toBe(45000);
    expect(parseNumber('45000 birr')).toBe(45000);
    expect(parseNumber('ብር 1200.50')).toBe(1200.5);
    expect(parseNumber(12)).toBe(12);
    for (const bad of ['abc', '12abc', '1.2.3', '', '--1', NaN, Infinity]) expect(parseNumber(bad as never), String(bad)).toBeNaN();
  });
  it('dates: ISO only, and a real date', () => {
    expect(parseDate('2027-01-15')).toBe('2027-01-15');
    expect(parseDate(new Date(Date.UTC(2027, 0, 15)))).toBe('2027-01-15');
    for (const bad of ['15/01/2027', '2027-13-01', '2027-02-30', 'soon', 5]) expect(parseDate(bad as never), String(bad)).toBeNull();
  });
});

describe('parseSheetGrid: rows', () => {
  it('a valid row: the sub-city is resolved, the languages are kept apart and combined for the listing', () => {
    const r = parseSheetGrid(sheet([row()]), OPTS);
    expect(r.fatal).toBe(false);
    expect(r.rows).toHaveLength(1);
    const p = r.rows[0]!;
    expect(p).toMatchObject({ row_number: 2, external_ref: 'A-1', errors: [] });
    expect(p.content).toEqual({
      purpose: 'rent', property_type: 'apartment', price: 45000, sub_city_id: BOLE.id,
      title: 'Two bedroom', description: 'Bright.\n\nብሩህ።',
      i18n: { title: { en: 'Two bedroom', am: 'ባለ ሁለት መኝታ' }, description: { en: 'Bright.', am: 'ብሩህ።' } },
    });
  });

  it('title falls back to Amharic when there is no English; a blank cell leaves the key out (never clears)', () => {
    const r = parseSheetGrid(sheet([row({ title_en: null, description_en: null, description_am: '' })]), OPTS);
    const c = r.rows[0]!.content;
    expect(c.title).toBe('ባለ ሁለት መኝታ');
    expect('description' in c).toBe(false);
    expect(c.i18n).toEqual({ title: { am: 'ባለ ሁለት መኝታ' } });
  });

  it('drop-down values accept the words people type, in English and Amharic', () => {
    const r = parseSheetGrid(sheet([row({ purpose: 'For Rent', property_type: 'Flat' }), row({ external_ref: 'A-2', purpose: 'ሽያጭ', property_type: 'ቪላ' })]), OPTS);
    expect(r.rows[0]!.content).toMatchObject({ purpose: 'rent', property_type: 'apartment' });
    expect(r.rows[1]!.content).toMatchObject({ purpose: 'sale', property_type: 'house' });
  });

  it('every problem is said per row and column, and several rows keep their own', () => {
    const r = parseSheetGrid(
      sheet([
        row({ external_ref: 'A-1', price: 'cheap', purpose: 'barter', sub_city: 'Atlantis' }),
        row({ external_ref: 'A-2', title_en: null, title_am: null, price: -5 }),
        row({ external_ref: 'A-3', sub_city: null }),
      ]),
      OPTS,
    );
    const codes = (i: number) => r.rows[i]!.errors.map((e) => `${e.field}:${e.code}`).sort();
    expect(codes(0)).toEqual(['price:invalid_price', 'purpose:invalid_purpose', 'sub_city:unknown_sub_city']);
    expect(codes(1)).toEqual(['price:invalid_price', 'title:missing_title']);
    expect(codes(2)).toEqual(['sub_city:missing_sub_city']);
  });

  it('ranges, counts and coordinates', () => {
    const header = [...H, 'bedrooms', 'bathrooms', 'lat', 'lng', 'area_sqm', 'available_from', 'is_furnished'];
    const mk = (extra: Record<string, Cell>): Cell[] => [...row(), ...['bedrooms', 'bathrooms', 'lat', 'lng', 'area_sqm', 'available_from', 'is_furnished'].map((k) => extra[k] ?? null)];
    const r = parseSheetGrid(
      sheet(
        [
          mk({ bedrooms: 2.5, bathrooms: 999, lat: 95, lng: 38 }),
          mk({ lat: 9, area_sqm: -1, available_from: '2030-01-01', is_furnished: 'maybe' }),
          mk({ bedrooms: '3', bathrooms: 0, lat: '9.01', lng: '38.76', area_sqm: '85.5', available_from: '2027-01-15', is_furnished: 'አዎ' }),
        ],
        header,
      ),
      OPTS,
    );
    expect(r.rows[0]!.errors.map((e) => e.code).sort()).toEqual(['invalid_bathrooms', 'invalid_bedrooms', 'invalid_coordinates']);
    expect(r.rows[1]!.errors.map((e) => e.code).sort()).toEqual(['incomplete_coordinates', 'invalid_area', 'invalid_date', 'invalid_is_furnished']);
    expect(r.rows[2]!.errors).toEqual([]);
    expect(r.rows[2]!.content).toMatchObject({ bedrooms: 3, bathrooms: 0, lat: 9.01, lng: 38.76, area_sqm: 85.5, available_from: '2027-01-15', is_furnished: true });
  });

  it('text bounds count characters, not bytes (Amharic is not penalised)', () => {
    const ok = parseSheetGrid(sheet([row({ title_am: 'አ'.repeat(200), title_en: null })]), OPTS);
    expect(ok.rows[0]!.errors).toEqual([]);
    const long = parseSheetGrid(sheet([row({ title_am: 'አ'.repeat(201), title_en: null })]), OPTS);
    expect(long.rows[0]!.errors.map((e) => e.code)).toEqual(['invalid_title']);
  });

  it('sub-cities: same name in two cities needs the city column', () => {
    const list = [BOLE, KIRKOS, BOLE2];
    const a = parseSheetGrid(sheet([row()]), { ...OPTS, subCities: list });
    expect(a.rows[0]!.errors.map((e) => e.code)).toEqual(['ambiguous_sub_city']);
    const header = [...H, 'city'];
    const b = parseSheetGrid(sheet([[...row(), 'adama'], [...row({ external_ref: 'A-2' }), 'Addis Ababa'], [...row({ external_ref: 'A-3' }), 'Mars']], header), { ...OPTS, subCities: list });
    expect(b.rows[0]!.content.sub_city_id).toBe(BOLE2.id);
    expect(b.rows[1]!.content.sub_city_id).toBe(BOLE.id);
    expect(b.rows[2]!.errors.map((e) => e.code)).toEqual(['unknown_sub_city']);
  });

  it('a spreadsheet error cell is one problem (not also "missing"), never a silent blank', () => {
    const r = parseSheetGrid(sheet([row({ price: { error: '#REF!' } })]), OPTS);
    expect(r.rows[0]!.errors.map((e) => e.code).sort()).toEqual(['cell_error']);
  });

  it('control characters are dropped from text, tabs and new lines kept', () => {
    const r = parseSheetGrid(sheet([row({ title_en: 'Two\u0007 bed', description_en: 'a\tb\nc\u0000', description_am: null })]), OPTS);
    expect(r.rows[0]!.content.title).toBe('Two bed');
    expect(r.rows[0]!.content.description).toBe('a\tb\nc');
  });

  it('warnings do not block', () => {
    const r = parseSheetGrid(sheet([row({ price: 45 })]), OPTS);
    expect(r.rows[0]!.errors).toEqual([]);
    expect(r.rows[0]!.warnings.map((w) => w.code)).toEqual(['price_looks_low']);
  });
});

describe('parseSheetGrid: the references and the sheet', () => {
  it('a row with no usable reference is rejected, not staged; blank rows are skipped; row numbers are the sheet\'s', () => {
    const r = parseSheetGrid(sheet([row(), row({ external_ref: null }), H.map(() => null), row({ external_ref: 'x'.repeat(101) }), row({ external_ref: ' A-9 ' })]), OPTS);
    expect(r.rows.map((x) => [x.row_number, x.external_ref])).toEqual([[2, 'A-1'], [6, 'A-9']]);
    expect(r.rejected.map((x) => [x.row_number, x.errors[0]!.code])).toEqual([[3, 'missing_external_ref'], [5, 'invalid_external_ref']]);
  });

  it('headers are matched by name in any order, aliases work, unknown columns are only noted', () => {
    const header = ['Price', 'Sub-City', 'Reference', 'For', 'Type', 'Title', 'Colour'];
    const r = parseSheetGrid([header, [1000, 'Kirkos', 'Z-1', 'sale', 'land', 'A plot', 'red']], OPTS);
    expect(r.fatal).toBe(false);
    expect(r.rows[0]!.content).toMatchObject({ price: 1000, sub_city_id: KIRKOS.id, purpose: 'sale', property_type: 'land', title: 'A plot' });
    expect(r.problems.map((p) => [p.code, p.column])).toEqual([['unknown_column', 'Colour']]);
  });

  it('a missing required column, an empty sheet and an oversize sheet are fatal and name the problem', () => {
    const noPrice = parseSheetGrid([H.filter((h) => h !== 'price'), []], OPTS);
    expect(noPrice.fatal).toBe(true);
    expect(noPrice.problems.some((p) => p.code === 'missing_column' && p.column === 'price')).toBe(true);
    expect(parseSheetGrid([], OPTS)).toMatchObject({ fatal: true, problems: [{ code: 'empty_sheet' }] });
    expect(parseSheetGrid([H], OPTS)).toMatchObject({ fatal: true });
    const many = parseSheetGrid(sheet(Array.from({ length: 501 }, (_, i) => row({ external_ref: `R-${i}` }))), OPTS);
    expect(many.fatal).toBe(true);
    expect(many.problems.map((p) => p.code)).toContain('too_many_rows');
    expect(many.rows).toEqual([]);
    expect(parseSheetGrid(sheet(Array.from({ length: 500 }, (_, i) => row({ external_ref: `R-${i}` }))), OPTS).fatal).toBe(false);
    const noTitle = parseSheetGrid([H.filter((h) => !h.startsWith('title')), []], OPTS);
    expect(noTitle.problems.map((p) => p.code)).toContain('no_title_column');
  });

  it('a duplicated column uses the first', () => {
    const r = parseSheetGrid([[...H, 'price'], [...row(), 1]], OPTS);
    expect(r.rows[0]!.content.price).toBe(45000);
    expect(r.problems.map((p) => p.code)).toEqual(['duplicate_column']);
  });
});

describe('canonicalJson', () => {
  it('is the same bytes for the same content whatever the key order', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: null } })).toBe(canonicalJson({ a: { c: null, d: [2, { y: 2, z: 1 }] }, b: 1 }));
    expect(canonicalJson({ a: 1 })).not.toBe(canonicalJson({ a: 2 }));
  });
});
