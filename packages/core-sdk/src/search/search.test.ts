import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  applyInterpretation,
  countSearchFilters,
  ETHIOPIC_FOLD_FROM,
  ETHIOPIC_FOLD_TO,
  formatBbox,
  highlightRanges,
  interpretSearchText,
  normalizePlaceAlternates,
  normalizeSearchText,
  parseBbox,
  parseSearchQuery,
  savedFiltersToQuery,
  searchQueryKey,
  searchQuerySchema,
  searchQueryToParams,
  searchTokens,
} from './index';

type Fixture = {
  normalize: { input: string; output: string }[];
  interpret: { input: string; patch: Record<string, unknown>; remainder: string }[];
  codec: { input: string; query: Record<string, unknown>; params: Record<string, string> }[];
  saved: { input: unknown; query: Record<string, unknown> }[];
  highlight: { label: string; query: string; ranges: [number, number][] }[];
};

const fixture = JSON.parse(readFileSync(join(__dirname, '../__fixtures__/search-query.json'), 'utf8')) as Fixture;

describe('the shared fixture (held equal by api-client and SQL)', () => {
  it.each(fixture.normalize)('normalizes $input', ({ input, output }) => expect(normalizeSearchText(input)).toBe(output));
  it.each(fixture.interpret)('reads "$input"', ({ input, patch, remainder }) => {
    const r = interpretSearchText(input);
    expect(r.patch).toEqual(patch);
    expect(r.remainder).toBe(remainder);
  });
  it.each(fixture.codec)('parses $input', ({ input, query, params }) => {
    const q = parseSearchQuery(new URLSearchParams(input));
    expect(q).toEqual(query);
    expect(searchQueryToParams(q)).toEqual(params);
  });
  it.each(fixture.saved)('reads a stored filter set', ({ input, query }) => expect(savedFiltersToQuery(input)).toEqual(query));
  it.each(fixture.highlight)('highlights $query in $label', ({ label, query, ranges }) => expect(highlightRanges(label, query)).toEqual(ranges));
});

describe('normalization', () => {
  it('folds every Ethiopic family onto one letter, one to one', () => {
    expect([...ETHIOPIC_FOLD_FROM]).toHaveLength([...ETHIOPIC_FOLD_TO].length);
    expect(new Set(ETHIOPIC_FOLD_FROM).size).toBe([...ETHIOPIC_FOLD_FROM].length);
    // A folded letter is never itself folded again (translate is one pass).
    for (const ch of ETHIOPIC_FOLD_TO) expect(ETHIOPIC_FOLD_FROM.includes(ch)).toBe(false);
  });

  it('the migration carries the same fold strings as this module', () => {
    const sql = readFileSync(
      join(__dirname, '../../../database/prisma/migrations/20261226100000_v2_smart_search/migration.sql'),
      'utf8',
    );
    expect(sql).toContain(`'${ETHIOPIC_FOLD_FROM}'`);
    expect(sql).toContain(`'${ETHIOPIC_FOLD_TO}'`);
  });

  it('tokens are distinct and capped at eight', () => {
    expect(searchTokens('a b a c d e f g h i j')).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  });
});

describe('applyInterpretation', () => {
  it('fills the filters the person left unset and searches what is left', () => {
    const { query, terms } = applyInterpretation({ q: '2 bed apartment for rent in Bole under 30k' });
    expect(query).toEqual({ q: 'bole', bedrooms: 2, property_type: ['apartment'], purpose: 'rent', max_price: 30000 });
    expect(terms.map((t) => t.kind).sort()).toEqual(['bedrooms', 'price', 'property_type', 'purpose']);
  });

  it('never overrides a filter the person chose', () => {
    const { query } = applyInterpretation({ q: '2 bed for rent bole', purpose: 'sale', min_bedrooms: 3 });
    expect(query.purpose).toBe('sale');
    expect(query.min_bedrooms).toBe(3);
    expect(query.bedrooms).toBeUndefined();
  });

  it('literal searches the words as typed', () => {
    const q = { q: '2 bed for rent', literal: true as const };
    expect(applyInterpretation(q)).toEqual({ query: q, terms: [] });
  });

  it('a text that reads as nothing is left alone', () => {
    expect(applyInterpretation({ q: 'bole' })).toEqual({ query: { q: 'bole' }, terms: [] });
  });

  it('a price floor above the ceiling the person set is not applied', () => {
    const { query } = applyInterpretation({ q: 'over 5 million', max_price: 1_000_000 });
    expect(query).toEqual({ q: 'over 5 million', max_price: 1_000_000 });
  });
});

describe('codec', () => {
  it('a box round-trips at five decimals', () => {
    const b = parseBbox('8.912345678,38.7,9.1,38.9');
    expect(b && formatBbox(b)).toBe('8.91235,38.7,9.1,38.9');
  });
  it('the key does not depend on the order the filters were set in', () => {
    expect(searchQueryKey({ purpose: 'rent', q: 'bole' })).toBe(searchQueryKey({ q: 'bole', purpose: 'rent' }));
  });
  it('counts filters, not text, sort or viewport', () => {
    expect(countSearchFilters({ q: 'x', sort: 'newest', bbox: parseBbox('1,1,2,2') })).toBe(0);
    expect(countSearchFilters({ city_id: 'a', sub_city_id: 'b', bedrooms: 2, min_bedrooms: 2, verified_only: true })).toBe(3);
  });
});

describe('schema', () => {
  it('accepts what the codec emits', () => {
    for (const row of fixture.codec) expect(searchQuerySchema.safeParse(row.query).success).toBe(true);
  });
  it('refuses an operator object, an unknown key and an inverted box', () => {
    expect(searchQuerySchema.safeParse({ sub_city_id: { not: null } }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ tier: 'gold' }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ bbox: { sw: { lat: 9, lng: 38 }, ne: { lat: 8, lng: 39 } } }).success).toBe(false);
  });
});

describe('place names (admin geography)', () => {
  it('cleans the Amharic name and the aliases', () => {
    expect(normalizePlaceAlternates('Bole', { name_am: '  ቦሌ ', aliases: 'Bolé, bole,  Edna   Mall ,,\nedna mall, ቦሌ, Bole Bulbula' })).toEqual({
      name_am: 'ቦሌ',
      aliases: ['Edna Mall', 'Bole Bulbula'],
    });
    expect(normalizePlaceAlternates('Kirkos', { name_am: '', aliases: ['Kazanchis'] })).toEqual({ name_am: null, aliases: ['Kazanchis'] });
    expect(normalizePlaceAlternates('X', {})).toEqual({ name_am: null, aliases: [] });
  });
  it('refuses what the database would', () => {
    expect(normalizePlaceAlternates('X', { name_am: 'ሀ'.repeat(101) })).toHaveProperty('error');
    expect(normalizePlaceAlternates('X', { aliases: ['a'.repeat(61)] })).toHaveProperty('error');
    expect(normalizePlaceAlternates('X', { aliases: Array.from({ length: 21 }, (_, i) => `Alias ${i}`) })).toHaveProperty('error');
  });
});

describe('page sizes', () => {
  it('the first page is 12 on the web and 10 in the app, both inside the maximum', async () => {
    const { FEED_PAGE_SIZE, SEARCH_LIMITS } = await import('./query');
    expect(FEED_PAGE_SIZE).toEqual({ web: 12, mobile: 10 });
    expect(FEED_PAGE_SIZE.web).toBeLessThanOrEqual(SEARCH_LIMITS.pageSizeMax);
    expect(FEED_PAGE_SIZE.mobile).toBeLessThanOrEqual(SEARCH_LIMITS.pageSizeMax);
    expect(SEARCH_LIMITS.pageSize).toBeLessThanOrEqual(SEARCH_LIMITS.pageSizeMax);
  });

  it('clampPageSize reads a size leniently: a whole number from 1 to the maximum, else the default', async () => {
    const { clampPageSize, SEARCH_LIMITS } = await import('./query');
    expect(clampPageSize('12')).toBe(12);
    expect(clampPageSize(10)).toBe(10);
    expect(clampPageSize('1')).toBe(1);
    expect(clampPageSize('48')).toBe(48);
    expect(clampPageSize('49')).toBe(SEARCH_LIMITS.pageSizeMax);
    expect(clampPageSize(10_000)).toBe(SEARCH_LIMITS.pageSizeMax);
    for (const bad of [undefined, null, '', '  ', 'abc', '1.5', 1.5, 0, '0', -3, '-3', NaN, Infinity, {}, []]) {
      expect(clampPageSize(bad), String(bad)).toBe(SEARCH_LIMITS.pageSize);
    }
    expect(clampPageSize(undefined, 7)).toBe(7);
  });
});
