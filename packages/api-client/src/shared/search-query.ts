/**
 * The smart search's pure rules for the app: a copy of `@Gezalink/core-sdk/search` (`query.ts`, `normalize.ts`, `parse.ts`,
 * `codec.ts`, in that order, their relative imports removed; the zod schema stays on the server). The app cannot import core-sdk.
 * `packages/core-sdk/src/__fixtures__/search-query.json` holds the two equal (both suites run it), and `shared.test.ts` also fails when
 * this file is not the concatenation of those four. Change core-sdk first, then regenerate this file; never edit it by hand.
 */
/* eslint-disable */

// ---- query.ts -------------------------------------------------------------------------------------------------------------------

/**
 * `SearchQuery`: the one filter shape of the smart search (web, app, the REST contracts and the saved-search alerts).
 *
 * It is the portal's `SearchFilters` (snake_case, the URL's own keys) plus what the smart search adds: the location hierarchy
 * (`city_id` > `sub_city_id` > `neighborhood`), at-least bed and bath counts, verified listers only, a map viewport and `literal`
 * (search the words as typed, with no interpretation). Pure types and constants: no zod here, so the api-client copy can be the same
 * file (`schema.ts` holds the validation).
 */

export const SEARCH_PROPERTY_TYPES = ['house', 'apartment', 'condo', 'commercial', 'land'] as const;
export const SEARCH_PURPOSES = ['sale', 'rent'] as const;
/** `relevance` is the web's name for Recommended (the default); the app says `recommended`, read as the same sort. */
export const SEARCH_SORTS = ['relevance', 'newest', 'price_asc', 'price_desc'] as const;
export const AMENITY_KEYS = [
  'has_parking',
  'has_generator',
  'has_water_tank',
  'has_elevator',
  'has_security_guard',
  'has_balcony_terrace',
] as const;

export type SearchPropertyType = (typeof SEARCH_PROPERTY_TYPES)[number];
export type SearchPurpose = (typeof SEARCH_PURPOSES)[number];
export type SearchSort = (typeof SEARCH_SORTS)[number];
export type AmenityKey = (typeof AMENITY_KEYS)[number];

export interface LatLng {
  lat: number;
  lng: number;
}

export interface SearchBounds {
  sw: LatLng;
  ne: LatLng;
}

export interface SearchQuery {
  q?: string;
  /** Search the words exactly as typed: no beds, price or type are read out of them. */
  literal?: boolean;
  purpose?: SearchPurpose;
  property_type?: SearchPropertyType[];
  city_id?: string;
  sub_city_id?: string;
  /** A neighborhood name as listers write it ("Bole Bulbula", "CMC"); matched on the normalized form. */
  neighborhood?: string;
  min_price?: number;
  max_price?: number;
  /** 1 to 3 is an exact count and 4 means "4 or more" (the web's Beds control). */
  bedrooms?: number;
  bathrooms?: number;
  /** At least this many (the app's control, and "2+ bed" typed in the box). */
  min_bedrooms?: number;
  min_bathrooms?: number;
  min_area?: number;
  max_area?: number;
  has_parking?: boolean;
  has_generator?: boolean;
  has_water_tank?: boolean;
  has_elevator?: boolean;
  has_security_guard?: boolean;
  has_balcony_terrace?: boolean;
  is_furnished?: boolean;
  /** Only listings whose lister holds a Verified Owner or Verified Agency badge (the cards' own derivation). */
  verified_only?: boolean;
  bbox?: SearchBounds;
  sort?: SearchSort;
}

/** Limits every surface applies: the box takes 200 characters and the search reads its first eight words. */
export const SEARCH_LIMITS = {
  queryMaxLength: 200,
  queryMaxWords: 8,
  suggestMinChars: 2,
  suggestMaxLength: 100,
  pageSize: 24,
  /** The most listings one page of a feed may carry, whatever the client asks. */
  pageSizeMax: 48,
  maxOffset: 5000,
  mapPinCap: 300,
} as const;

/**
 * How many listings the first page of a feed carries, per client: a screenful or three, so the first paint is quick and the next page is
 * fetched while the visitor reads. Later pages are the same size. Both are within `SEARCH_LIMITS.pageSizeMax`.
 */
export const FEED_PAGE_SIZE = { web: 12, mobile: 10 } as const;

/** A page size a client asked for, read leniently: anything that is not a whole number of at least 1 is the default; more than the max is the max. */
export function clampPageSize(value: unknown, fallback: number = SEARCH_LIMITS.pageSize): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) return fallback;
  return Math.min(n, SEARCH_LIMITS.pageSizeMax);
}

/** The filters a person set, for the "Filters (n)" badge: free text, sort and the viewport are not filters. */
export function countSearchFilters(f: SearchQuery): number {
  let n = 0;
  if (f.purpose) n += 1;
  if (f.property_type?.length) n += 1;
  if (f.city_id || f.sub_city_id || f.neighborhood) n += 1;
  if (f.min_price != null || f.max_price != null) n += 1;
  if (f.bedrooms != null || f.min_bedrooms != null) n += 1;
  if (f.bathrooms != null || f.min_bathrooms != null) n += 1;
  if (f.min_area != null || f.max_area != null) n += 1;
  for (const key of AMENITY_KEYS) if (f[key]) n += 1;
  if (f.is_furnished) n += 1;
  if (f.verified_only) n += 1;
  return n;
}

/** Drop every key whose value is undefined, null, '' or an empty list, so two equal searches serialize equally. */
export function compactSearchQuery(f: SearchQuery): SearchQuery {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f)) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    if (Array.isArray(v) && v.length === 0) continue;
    out[k] = v;
  }
  return out as SearchQuery;
}

// ---- normalize.ts ---------------------------------------------------------------------------------------------------------------

/**
 * Search text normalization: the one definition of "the same word" for the smart search (`docs/architecture/search.md`).
 *
 * Pure and dependency free. `packages/api-client/src/shared/search-query.ts` carries a copy for the Expo app, and the SQL twin is
 * `public._search_normalize(text)` (migration `20261226100000_v2_smart_search`): the documents are normalized in SQL and a query in
 * SQL again, so this copy decides only how the clients tokenize, highlight and parse. `__fixtures__/search-query.json` holds the
 * three to the same answers (the SQL one in `search.db.test.ts`).
 *
 * The steps, in order (each has a SQL equivalent):
 *   1. NFKC                                  `normalize(s, NFKC)`
 *   2. lower case                            `lower()`
 *   3. strip Latin diacritics                `unaccent()` (with the few letters it spells out: ß ss, æ ae, ø o, ...)
 *   4. fold Ethiopic homophones              `translate(s, ETHIOPIC_FOLD_FROM, ETHIOPIC_FOLD_TO)`
 *   5. anything but a letter or digit → space  `regexp_replace(s, '[^[:alnum:]]+', ' ', 'g')`
 *   6. trim                                  `btrim()`
 */

/**
 * Amharic writes one sound with several letters: ሀ ሐ ኀ (h), ሰ ሠ (s), አ ዐ (glottal), ጸ ፀ (ts), and the first and fourth orders of
 * the h and glottal letters sound alike (ሀ/ሃ, አ/ኣ). People spell a place both ways (ሐያት / ሀያት, ፀሐይ / ጸሀይ), so every one of these is
 * folded onto one letter. Each family is eight code points, one per vowel order, so an order maps to the same order.
 */
const FAMILIES: readonly (readonly [from: number, to: number, orders: number])[] = [
  [0x1210, 0x1200, 8], // ሐ ሑ ሒ ሓ ሔ ሕ ሖ ሗ → ሀ ...
  [0x1280, 0x1200, 8], // ኀ ኁ ኂ ኃ ኄ ኅ ኆ ኇ → ሀ ...
  [0x1220, 0x1230, 8], // ሠ ሡ ሢ ሣ ሤ ሥ ሦ ሧ → ሰ ...
  [0x12d0, 0x12a0, 7], // ዐ ዑ ዒ ዓ ዔ ዕ ዖ   → አ ...
  [0x1340, 0x1338, 8], // ፀ ፁ ፂ ፃ ፄ ፅ ፆ ፇ → ጸ ...
];

/** After the family fold: the fourth order of ሀ and አ is the first order (ሃ → ሀ, ኣ → አ). */
const FOURTH_ORDER: readonly (readonly [from: number, to: number])[] = [
  [0x1203, 0x1200],
  [0x12a3, 0x12a0],
];

function buildFold(): [string, string][] {
  const pairs: [string, string][] = [];
  const finalOf = (cp: number): number => FOURTH_ORDER.find(([f]) => f === cp)?.[1] ?? cp;
  for (const [from, to, orders] of FAMILIES) {
    for (let k = 0; k < orders; k += 1) pairs.push([String.fromCodePoint(from + k), String.fromCodePoint(finalOf(to + k))]);
  }
  for (const [from, to] of FOURTH_ORDER) pairs.push([String.fromCodePoint(from), String.fromCodePoint(to)]);
  return pairs;
}

/** Every folded letter and what it becomes, in one pass (the SQL `translate` reads the same two strings). */
export const ETHIOPIC_FOLD_PAIRS: readonly (readonly [string, string])[] = buildFold();
export const ETHIOPIC_FOLD_FROM = ETHIOPIC_FOLD_PAIRS.map(([f]) => f).join('');
export const ETHIOPIC_FOLD_TO = ETHIOPIC_FOLD_PAIRS.map(([, t]) => t).join('');

const FOLD = new Map(ETHIOPIC_FOLD_PAIRS);

/** The letters `unaccent` spells out rather than strips (its `unaccent.rules`), for the Latin text people actually type. */
const SPELLED: Readonly<Record<string, string>> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', ł: 'l', þ: 'th', ı: 'i' };

const MARKS = /\p{M}+/gu;
const NOT_WORD = /[^\p{L}\p{Nd}]+/gu;

export function foldEthiopic(text: string): string {
  let out = '';
  for (const ch of text) out += FOLD.get(ch) ?? ch;
  return out;
}

/** Steps 1 to 4: what the parser reads (punctuation such as `+`, `-` and `,` still matters to it). */
export function foldSearchText(text: string): string {
  const nfkc = typeof text.normalize === 'function' ? text.normalize('NFKC') : text;
  const lower = nfkc.toLowerCase();
  const stripped = (typeof lower.normalize === 'function' ? lower.normalize('NFD') : lower).replace(MARKS, '');
  let spelled = '';
  for (const ch of stripped) spelled += SPELLED[ch] ?? ch;
  return foldEthiopic(spelled);
}

/** The whole normalization: a lower-case, accent-free, folded string of words separated by single spaces. */
export function normalizeSearchText(text: string): string {
  return foldSearchText(text).replace(NOT_WORD, ' ').trim();
}

/** The distinct words of a normalized text, in order, at most `max` (a query is cut to eight words, as the feed always was). */
export function searchTokens(text: string, max = 8): string[] {
  const words = normalizeSearchText(text).split(' ').filter(Boolean);
  return [...new Set(words)].slice(0, max);
}

/**
 * Where the words of `query` occur in `label`, for bold highlighting in a suggestion: `[start, end)` ranges into `label`, merged.
 * Matching is on the normalized forms, so "bole" lights up "Bolé" and ሀያት lights up ሐያት. A word matches the start of a label word.
 */
export function highlightRanges(label: string, query: string): [number, number][] {
  const tokens = searchTokens(query);
  if (tokens.length === 0) return [];
  const ranges: [number, number][] = [];
  // Walk the label's words with their positions in the original string.
  const word = /[\p{L}\p{N}\p{M}]+/gu;
  for (let m = word.exec(label); m; m = word.exec(label)) {
    const norm = normalizeSearchText(m[0]);
    for (const t of tokens) {
      if (!norm.startsWith(t)) continue;
      // The normalized prefix may be shorter or longer than the source; take the source letters that produce it.
      let end = m.index;
      for (const ch of m[0]) {
        end += ch.length;
        if (normalizeSearchText(label.slice(m.index, end)).length >= t.length) break;
      }
      ranges.push([m.index, end]);
      break;
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

// ---- parse.ts -------------------------------------------------------------------------------------------------------------------

/**
 * Natural-language reading of the search box: "2 bed apartment for rent in Bole under 30k" is a purpose, a type, a bed count and a
 * price ceiling, with "bole" left over as text for the search to match against places and listings.
 *
 * Deterministic, table-driven and dependency free (a copy lives in `packages/api-client/src/shared/search-query.ts`, held equal by
 * `__fixtures__/search-query.json`). It never guesses a location: words it does not recognise stay in the remainder, which the SQL
 * search matches against city, sub-city and neighborhood names (Amharic names and aliases included). A term the person set
 * explicitly in a filter always wins over one read from the text (`applyInterpretation`).
 *
 * Works on `foldSearchText` output, so ሦስት and ሶስት, "Bolé" and "bole" read the same. Patterns are written without lookbehind
 * (Hermes) and with explicit space boundaries, because `\b` does not see Ethiopic letters as word characters.
 */


export type InterpretedKind =
  | 'purpose'
  | 'property_type'
  | 'bedrooms'
  | 'bathrooms'
  | 'price'
  | 'area'
  | 'amenity'
  | 'furnished'
  | 'verified';

/** One thing read out of the text: what it sets and the words it was read from (so a chip can say "from '2 bed'"). */
export interface InterpretedTerm {
  kind: InterpretedKind;
  source: string;
  patch: Partial<SearchQuery>;
}

export interface Interpretation {
  /** Every filter read out of the text, merged. */
  patch: Partial<SearchQuery>;
  /** The words left over, normalized: what the search matches as text. */
  remainder: string;
  terms: InterpretedTerm[];
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------------------------------------------------------------

/** Word (or phrase) → type. Plurals are listed: the parser matches whole words. Generic words (home, ቤት) mean no type at all. */
const TYPE_WORDS_RAW: readonly (readonly [string, SearchPropertyType])[] = [
  ['town house', 'house'],
  ['townhouse', 'house'],
  ['houses', 'house'],
  ['house', 'house'],
  ['villas', 'house'],
  ['villa', 'house'],
  ['ቪላ', 'house'],
  ['apartments', 'apartment'],
  ['apartment', 'apartment'],
  ['apts', 'apartment'],
  ['apt', 'apartment'],
  ['flats', 'apartment'],
  ['flat', 'apartment'],
  ['studios', 'apartment'],
  ['studio', 'apartment'],
  ['penthouse', 'apartment'],
  ['አፓርትመንት', 'apartment'],
  ['አፓርታማ', 'apartment'],
  ['አፓርትማ', 'apartment'],
  ['ስቱዲዮ', 'apartment'],
  ['condominiums', 'condo'],
  ['condominium', 'condo'],
  ['condos', 'condo'],
  ['condo', 'condo'],
  ['ኮንዶሚኒየም', 'condo'],
  ['ኮንዶሚንየም', 'condo'],
  ['ኮንዶ', 'condo'],
  ['plots', 'land'],
  ['plot', 'land'],
  ['land', 'land'],
  ['ቦታ', 'land'],
  ['መሬት', 'land'],
  ['commercial', 'commercial'],
  ['shops', 'commercial'],
  ['shop', 'commercial'],
  ['offices', 'commercial'],
  ['office', 'commercial'],
  ['warehouses', 'commercial'],
  ['warehouse', 'commercial'],
  ['stores', 'commercial'],
  ['store', 'commercial'],
  ['ሱቅ', 'commercial'],
  ['ቢሮ', 'commercial'],
  ['መጋዘን', 'commercial'],
];

const PURPOSE_WORDS_RAW: readonly (readonly [string, SearchPurpose])[] = [
  ['for rent', 'rent'],
  ['to rent', 'rent'],
  ['for lease', 'rent'],
  ['to let', 'rent'],
  ['rentals', 'rent'],
  ['rental', 'rent'],
  ['renting', 'rent'],
  ['rent', 'rent'],
  ['lease', 'rent'],
  ['የሚከራዩ', 'rent'],
  ['የሚከራይ', 'rent'],
  ['ለኪራይ', 'rent'],
  ['ኪራይ', 'rent'],
  ['for sale', 'sale'],
  ['to buy', 'sale'],
  ['buying', 'sale'],
  ['buy', 'sale'],
  ['sale', 'sale'],
  ['purchase', 'sale'],
  ['የሚሸጡ', 'sale'],
  ['የሚሸጥ', 'sale'],
  ['ለሽያጭ', 'sale'],
  ['ሽያጭ', 'sale'],
];

const AMENITY_WORDS_RAW: readonly (readonly [string, AmenityKey])[] = [
  ['parking', 'has_parking'],
  ['garage', 'has_parking'],
  ['ፓርኪንግ', 'has_parking'],
  ['generator', 'has_generator'],
  ['ጀነሬተር', 'has_generator'],
  ['water tank', 'has_water_tank'],
  ['elevator', 'has_elevator'],
  ['lift', 'has_elevator'],
  ['ሊፍት', 'has_elevator'],
  ['አሳንሰር', 'has_elevator'],
  ['security guard', 'has_security_guard'],
  ['security', 'has_security_guard'],
  ['guard', 'has_security_guard'],
  ['ጥበቃ', 'has_security_guard'],
  ['balcony', 'has_balcony_terrace'],
  ['terrace', 'has_balcony_terrace'],
  ['በረንዳ', 'has_balcony_terrace'],
];

const FURNISHED_WORDS_RAW = ['fully furnished', 'furnished', 'ፈርኒሽድ'];
const VERIFIED_WORDS_RAW = ['verified owners', 'verified owner', 'verified agencies', 'verified agency', 'verified only', 'verified'];

/** Every vocabulary word goes through the same folding as the text, so a word list can never hold a spelling the input cannot have. */
const fold = (w: string) => foldSearchText(w);
const foldPairs = <T,>(list: readonly (readonly [string, T])[]) => list.map(([w, v]) => [fold(w), v] as const);
const TYPE_WORDS = foldPairs(TYPE_WORDS_RAW);
const PURPOSE_WORDS = foldPairs(PURPOSE_WORDS_RAW);
const AMENITY_WORDS = foldPairs(AMENITY_WORDS_RAW);
const FURNISHED_WORDS = FURNISHED_WORDS_RAW.map(fold);
const VERIFIED_WORDS = VERIFIED_WORDS_RAW.map(fold);

/** Words that carry no meaning for the search once the rest is read (prepositions, "looking for", generic nouns). */
const STOPWORDS_RAW = [
  'a', 'an', 'the', 'in', 'at', 'near', 'around', 'on', 'of', 'for', 'to', 'with', 'and', 'or', 'me', 'my', 'i', 'im', 'want',
  'need', 'looking', 'find', 'show', 'search', 'home', 'homes', 'property', 'properties', 'place', 'places', 'listing', 'listings',
  'unit', 'units', 'area', 'available', 'space', 'spaces', 'etb', 'birr', 'br', 'under', 'below', 'over', 'above', 'between',
  'ቤት', 'ቤቶች', 'አካባቢ', 'ውስጥ', 'ያለ', 'ያሉ', 'የሚገኝ', 'አጠገብ', 'ብር', 'እና', 'ወይም',
];
const STOPWORDS = new Set(STOPWORDS_RAW.map((w) => normalizeSearchText(w)));

/** Amharic number words (after folding: ሦስት reads ሶስት). */
const NUMBER_WORDS: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries({
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
    'አንድ': 1, 'ሁለት': 2, 'ሦስት': 3, 'ሶስት': 3, 'አራት': 4, 'አምስት': 5, 'ስድስት': 6,
  }).map(([w, n]) => [fold(w), n]),
);

// ---------------------------------------------------------------------------------------------------------------------------------
// Numbers and money
// ---------------------------------------------------------------------------------------------------------------------------------

/** A number as typed: 30000, 30,000, 2.5, or a number word. */
const NUM = `(\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?|${Object.keys(NUMBER_WORDS).join('|')})`;
/** A money multiplier. `m` must not be the start of `m2` (an area). */
const MULT = '(?:\\s*(k|thousand|million|mil|mn|m(?![0-9a-z])|ሺህ|ሺ|ሚሊዮን))?';
const CURRENCY = '(?:\\s*(?:etb|birr|br|ብር))?';
const MONEY = `${NUM}${MULT}${CURRENCY}`;

function toNumber(raw: string): number | undefined {
  if (raw in NUMBER_WORDS) return NUMBER_WORDS[raw];
  const n = Number(raw.replace(/,/g, ''));
  return Number.isFinite(n) ? n : undefined;
}

function money(raw: string, mult: string | undefined): number | undefined {
  const n = toNumber(raw);
  if (n == null) return undefined;
  const factor =
    mult == null ? 1 : ['k', 'thousand', 'ሺ', 'ሺህ'].includes(mult) ? 1_000 : ['m', 'million', 'mil', 'mn', 'ሚሊዮን'].includes(mult) ? 1_000_000 : 1;
  return Math.round(n * factor);
}

/** "under 30" with no unit is not a price of 30 birr: a bare number reads as money only from 500 up. */
const isMoney = (n: number, mult: string | undefined): boolean => n > 0 && (mult != null || n >= 500);

const int = (raw: string): number | undefined => {
  const n = toNumber(raw);
  return n != null && Number.isInteger(n) && n >= 0 && n <= 50 ? n : undefined;
};

// ---------------------------------------------------------------------------------------------------------------------------------
// The rules, applied in order to a space-padded string; a match is cut out so a later rule cannot read it twice.
// ---------------------------------------------------------------------------------------------------------------------------------

type Rule = { kind: InterpretedKind; re: RegExp; read: (m: RegExpExecArray) => Partial<SearchQuery> | null };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A whole word or phrase between spaces (the string is padded with one at each end). */
const words = (list: readonly string[]) => new RegExp(` (${list.map(escape).join('|')})(?= )`);

const BED = '(?:bedrooms?|beds?|bdrms?|bdr|bd|br|bhk)';
const BATH = '(?:bathrooms?|baths?|ba)';
const SQM = '(?:sqm|sq m|m2|square meters?|square metres?|ካሬ ሜትር|ካሬ)';

const RULES: readonly Rule[] = [
  // ---- bedrooms: "2 bed", "2-bedroom", "2br", "3+ beds", "2-3 bed", "ባለ 2 መኝታ", "ሁለት መኝታ ቤት"
  {
    kind: 'bedrooms',
    re: new RegExp(` ${NUM}\\s*(?:-|to)\\s*${NUM}\\s*-?\\s*${BED}(?= )`),
    read: (m) => {
      const lo = int(m[1] as string);
      return lo != null ? { min_bedrooms: lo } : null;
    },
  },
  {
    kind: 'bedrooms',
    re: new RegExp(` ${NUM}\\s*(\\+|plus|or more)?\\s*-?\\s*${BED}(?= )`),
    read: (m) => {
      const n = int(m[1] as string);
      if (n == null) return null;
      return m[2] ? { min_bedrooms: n } : { bedrooms: Math.min(n, 4) };
    },
  },
  {
    kind: 'bedrooms',
    re: new RegExp(` (?:ባለ\\s*)?${NUM}\\s*(\\+)?\\s*መኝታ(?: ቤት| ክፍል)?(?= )`),
    read: (m) => {
      const n = int(m[1] as string);
      if (n == null) return null;
      return m[2] ? { min_bedrooms: n } : { bedrooms: Math.min(n, 4) };
    },
  },
  // ---- bathrooms
  {
    kind: 'bathrooms',
    re: new RegExp(` ${NUM}\\s*(\\+|plus|or more)?\\s*-?\\s*${BATH}(?= )`),
    read: (m) => {
      const n = int(m[1] as string);
      if (n == null) return null;
      return m[2] ? { min_bathrooms: n } : { bathrooms: Math.min(n, 3) };
    },
  },
  {
    kind: 'bathrooms',
    re: new RegExp(` ${NUM}\\s*(\\+)?\\s*(?:መታጠቢያ|ሻወር)(?: ቤት| ክፍል)?(?= )`),
    read: (m) => {
      const n = int(m[1] as string);
      if (n == null) return null;
      return m[2] ? { min_bathrooms: n } : { bathrooms: Math.min(n, 3) };
    },
  },
  // ---- area (before price: "under 200 sqm" is an area, not a price)
  {
    kind: 'area',
    re: new RegExp(` (under|below|less than|max|up to|over|above|more than|at least|min)\\s+${NUM}\\s*${SQM}(?= )`),
    read: (m) => {
      const n = toNumber(m[2] as string);
      if (n == null) return null;
      return ['under', 'below', 'less than', 'max', 'up to'].includes(m[1] as string) ? { max_area: n } : { min_area: n };
    },
  },
  {
    kind: 'area',
    re: new RegExp(` ${NUM}\\s*(?:-|to)\\s*${NUM}\\s*${SQM}(?= )`),
    read: (m) => {
      const lo = toNumber(m[1] as string);
      const hi = toNumber(m[2] as string);
      return lo != null && hi != null && lo <= hi ? { min_area: lo, max_area: hi } : null;
    },
  },
  {
    kind: 'area',
    re: new RegExp(` ${NUM}\\s*\\+?\\s*${SQM}(?= )`),
    read: (m) => {
      const n = toNumber(m[1] as string);
      return n != null ? { min_area: n } : null;
    },
  },
  // ---- price: ranges, ceilings, floors (English and Amharic)
  {
    kind: 'price',
    re: new RegExp(` (?:between |from )?${MONEY}\\s*(?:-|to|and)\\s*${MONEY}(?= )`),
    read: (m) => {
      // "30-50k": the multiplier written once applies to both ends.
      const hiMult = m[4];
      const lo = money(m[1] as string, m[2] ?? hiMult);
      const hi = money(m[3] as string, hiMult);
      if (lo == null || hi == null || lo > hi) return null;
      // A range of small bare numbers with no unit is not money ("2-3"): the bed rule would have taken it with a unit.
      if (!m[2] && !hiMult && hi < 1000) return null;
      return { min_price: lo, max_price: hi };
    },
  },
  {
    kind: 'price',
    re: new RegExp(` (under|below|less than|cheaper than|max|maximum|up to|upto|within|<)\\s*${MONEY}(?= )`),
    read: (m) => {
      const n = money(m[2] as string, m[3]);
      return n != null && isMoney(n, m[3]) ? { max_price: n } : null;
    },
  },
  {
    kind: 'price',
    re: new RegExp(` (over|above|more than|at least|min|minimum|from|starting at|>)\\s*${MONEY}(?= )`),
    read: (m) => {
      const n = money(m[2] as string, m[3]);
      return n != null && isMoney(n, m[3]) ? { min_price: n } : null;
    },
  },
  {
    kind: 'price',
    re: new RegExp(` (?:ከ\\s*)?${MONEY}\\s*(በታች|ያነሰ|የማይበልጥ|በላይ)(?= )`),
    read: (m) => {
      const n = money(m[1] as string, m[2]);
      if (n == null || !isMoney(n, m[2])) return null;
      return m[3] === 'በላይ' ? { min_price: n } : { max_price: n };
    },
  },
  // A bare amount with a unit ("2.5 million", "30k birr", "30,000 etb") is what people mean as a budget: a ceiling.
  {
    kind: 'price',
    re: new RegExp(` ${NUM}\\s*(k|thousand|million|mil|mn|m(?![0-9a-z])|ሺህ|ሺ|ሚሊዮን)?\\s*(etb|birr|br|ብር)?(?= )`),
    read: (m) => {
      if (!m[2] && !m[3]) return null;
      const n = money(m[1] as string, m[2]);
      return n != null && n >= 500 ? { max_price: n } : null;
    },
  },
];

/** Greedy longest-first phrase lookup over the padded string (types, purposes, amenities). */
function takeWords<T>(
  text: string,
  list: readonly (readonly [string, T])[],
  onMatch: (value: T, source: string) => void,
): string {
  const sorted = [...list].sort((a, b) => b[0].length - a[0].length);
  let out = text;
  for (const [word, value] of sorted) {
    const re = words([word]);
    for (let m = re.exec(out); m; m = re.exec(out)) {
      onMatch(value, word);
      out = `${out.slice(0, m.index)} ${out.slice(m.index + m[0].length)}`;
    }
  }
  return out;
}

/** Read `text` (what was typed in the box). Pure: the same text always gives the same answer. */
export function interpretSearchText(text: string): Interpretation {
  const terms: InterpretedTerm[] = [];
  // Keep the characters the rules read (+ - , . <>) and turn other punctuation into spaces.
  let s = ` ${foldSearchText(text.slice(0, 200)).replace(/[^\p{L}\p{Nd}+\-,.<>]+/gu, ' ').replace(/\s+/g, ' ').trim()} `;
  // "g+1" / "g + 2": an Addis way to say a house with floors above the ground floor.
  s = s.replace(/ g\s*\+\s*\d+(?= )/g, (m) => {
    terms.push({ kind: 'property_type', source: m.trim(), patch: { property_type: ['house'] } });
    return ' ';
  });

  for (const rule of RULES) {
    // A match the rule declines ("22" in "22 mazoria 30k" is not money) is stepped over, not the end of the search.
    let from = 0;
    for (let m = rule.re.exec(s.slice(from)); m; m = rule.re.exec(s.slice(from))) {
      const at = from + m.index;
      const patch = rule.read(m);
      if (!patch) {
        from = at + 1;
        continue;
      }
      terms.push({ kind: rule.kind, source: m[0].trim(), patch });
      s = `${s.slice(0, at)} ${s.slice(at + m[0].length)}`;
      from = at;
    }
  }

  const purposes = new Set<SearchPurpose>();
  const purposeTerms: InterpretedTerm[] = [];
  s = takeWords(s, PURPOSE_WORDS, (purpose, source) => {
    purposes.add(purpose);
    purposeTerms.push({ kind: 'purpose', source, patch: { purpose } });
  });
  // "rent or buy" says nothing about the purpose.
  if (purposes.size === 1) terms.push(purposeTerms[0] as InterpretedTerm);

  s = takeWords(s, TYPE_WORDS, (type, source) => terms.push({ kind: 'property_type', source, patch: { property_type: [type] } }));
  s = takeWords(s, AMENITY_WORDS, (key, source) => terms.push({ kind: 'amenity', source, patch: { [key]: true } }));
  s = takeWords(
    s,
    FURNISHED_WORDS.map((w) => [w, true] as const),
    (_v, source) => terms.push({ kind: 'furnished', source, patch: { is_furnished: true } }),
  );
  s = takeWords(
    s,
    VERIFIED_WORDS.map((w) => [w, true] as const),
    (_v, source) => terms.push({ kind: 'verified', source, patch: { verified_only: true } }),
  );

  const patch: Partial<SearchQuery> = {};
  for (const t of terms) {
    if (t.patch.property_type) {
      patch.property_type = [...new Set([...(patch.property_type ?? []), ...t.patch.property_type])];
    } else {
      Object.assign(patch, t.patch);
    }
  }

  const remainder = normalizeSearchText(s)
    .split(' ')
    .filter((w) => w && !STOPWORDS.has(w))
    .join(' ');
  return { patch, remainder, terms };
}

/**
 * The search a query means: the text's terms fill the filters the person left unset (a filter they chose is never overridden), and
 * `q` becomes what is left. With `literal` the text is searched as typed. Returns the terms that were applied, for the banner.
 */
export function applyInterpretation(query: SearchQuery): { query: SearchQuery; terms: InterpretedTerm[] } {
  if (!query.q || query.literal) return { query, terms: [] };
  const read = interpretSearchText(query.q);
  if (read.terms.length === 0) return { query, terms: [] };
  const out: SearchQuery = { ...query };
  const applied: InterpretedTerm[] = [];
  for (const term of read.terms) {
    const keys = Object.keys(term.patch) as (keyof SearchQuery)[];
    // A bed term may set `bedrooms` or `min_bedrooms`: either one already set means the person chose.
    const taken = keys.some((k) => {
      if (k === 'bedrooms' || k === 'min_bedrooms') return query.bedrooms != null || query.min_bedrooms != null;
      if (k === 'bathrooms' || k === 'min_bathrooms') return query.bathrooms != null || query.min_bathrooms != null;
      if (k === 'property_type') return Boolean(query.property_type?.length);
      return query[k] != null && query[k] !== false;
    });
    if (taken) continue;
    applied.push(term);
    for (const k of keys) {
      if (k === 'property_type') {
        out.property_type = [...new Set([...(out.property_type ?? []), ...(term.patch.property_type ?? [])])];
      } else {
        (out as Record<string, unknown>)[k] = term.patch[k];
      }
    }
  }
  if (applied.length === 0) return { query, terms: [] };
  // A price range read from text must still be a range.
  if (out.min_price != null && out.max_price != null && out.min_price > out.max_price) return { query, terms: [] };
  out.q = read.remainder || undefined;
  if (!out.q) delete out.q;
  return { query: out, terms: applied };
}

// ---- codec.ts -------------------------------------------------------------------------------------------------------------------

/**
 * `SearchQuery` ⇄ URL query string, and the stored filter shapes ⇄ `SearchQuery`.
 *
 * The URL keys are the portal's (`?purpose=rent&property_type=apartment,condo&min_price=...`), so every address the portal has ever
 * shared still parses; the smart search adds `city_id`, `neighborhood`, `min_bedrooms`, `min_bathrooms`, `verified_only=1`, `literal=1`
 * and `bbox=south,west,north,east`. Anything malformed is dropped, never thrown: an address is user input.
 */


type RawParams = URLSearchParams | Record<string, string | string[] | undefined>;

const BOOL_KEYS = [...AMENITY_KEYS, 'is_furnished', 'verified_only', 'literal'] as const;
const UUIDISH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function read(sp: RawParams, key: string): string | undefined {
  if (typeof URLSearchParams !== 'undefined' && sp instanceof URLSearchParams) return sp.get(key) ?? undefined;
  const v = (sp as Record<string, string | string[] | undefined>)[key];
  return Array.isArray(v) ? v[0] : v;
}

function num(v: string | undefined, max = 1e12): number | undefined {
  if (v == null || v.trim() === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= max ? n : undefined;
}

function count(v: string | undefined): number | undefined {
  const n = num(v, 50);
  return n != null && Number.isInteger(n) ? n : undefined;
}

/** `south,west,north,east` (decimal degrees). A box whose south is above its north, or out of range, is no box. */
export function parseBbox(raw: string | undefined): SearchBounds | undefined {
  if (!raw) return undefined;
  const parts = raw.split(',').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((p) => !Number.isFinite(p))) return undefined;
  const [south, west, north, east] = parts as [number, number, number, number];
  if (south < -90 || north > 90 || south > north || west < -180 || east > 180 || west > east) return undefined;
  return { sw: { lat: south, lng: west }, ne: { lat: north, lng: east } };
}

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

export function formatBbox(b: SearchBounds): string {
  return [b.sw.lat, b.sw.lng, b.ne.lat, b.ne.lng].map(round5).join(',');
}

/** Normalize a sort name: the app's `recommended` is the web's `relevance`. */
export function parseSort(raw: unknown): SearchSort | undefined {
  if (raw === 'recommended') return 'relevance';
  return typeof raw === 'string' && (SEARCH_SORTS as readonly string[]).includes(raw) ? (raw as SearchSort) : undefined;
}

export function parseSearchQuery(sp: RawParams): SearchQuery {
  const f: SearchQuery = {};
  const q = read(sp, 'q')?.trim();
  if (q) f.q = q.slice(0, 200);

  const purpose = read(sp, 'purpose');
  if (purpose === 'sale' || purpose === 'rent') f.purpose = purpose;

  const types = read(sp, 'property_type');
  if (types) {
    const parsed = [...new Set(types.split(','))].filter((t): t is SearchPropertyType =>
      (SEARCH_PROPERTY_TYPES as readonly string[]).includes(t),
    );
    if (parsed.length) f.property_type = parsed;
  }

  for (const key of ['city_id', 'sub_city_id'] as const) {
    const v = read(sp, key);
    if (v && UUIDISH.test(v)) f[key] = v.toLowerCase();
  }
  const hood = read(sp, 'neighborhood')?.trim();
  if (hood) f.neighborhood = hood.slice(0, 100);

  f.min_price = num(read(sp, 'min_price'));
  f.max_price = num(read(sp, 'max_price'));
  f.min_area = num(read(sp, 'min_area'));
  f.max_area = num(read(sp, 'max_area'));
  f.bedrooms = count(read(sp, 'bedrooms'));
  f.bathrooms = count(read(sp, 'bathrooms'));
  f.min_bedrooms = count(read(sp, 'min_bedrooms'));
  f.min_bathrooms = count(read(sp, 'min_bathrooms'));

  for (const key of BOOL_KEYS) if (read(sp, key) === '1') f[key] = true;

  f.bbox = parseBbox(read(sp, 'bbox'));
  f.sort = parseSort(read(sp, 'sort'));
  return compactSearchQuery(f);
}

/** The URL form. Recommended (`relevance`) is the default and is left out, as the portal always did. */
export function searchQueryToParams(f: SearchQuery): Record<string, string> {
  const p: Record<string, string> = {};
  if (f.q?.trim()) p.q = f.q.trim();
  if (f.purpose) p.purpose = f.purpose;
  if (f.property_type?.length) p.property_type = f.property_type.join(',');
  if (f.city_id) p.city_id = f.city_id;
  if (f.sub_city_id) p.sub_city_id = f.sub_city_id;
  if (f.neighborhood?.trim()) p.neighborhood = f.neighborhood.trim();
  for (const key of ['min_price', 'max_price', 'bedrooms', 'bathrooms', 'min_bedrooms', 'min_bathrooms', 'min_area', 'max_area'] as const) {
    const v = f[key];
    if (v != null) p[key] = String(v);
  }
  for (const key of BOOL_KEYS) if (f[key]) p[key] = '1';
  if (f.bbox) p.bbox = formatBbox(f.bbox);
  if (f.sort && f.sort !== 'relevance') p.sort = f.sort;
  return p;
}

/** One stable string per search: two equal searches give the same key whatever order their keys were set in. */
export function searchQueryKey(f: SearchQuery): string {
  const p = searchQueryToParams(f);
  return Object.keys(p)
    .sort()
    .map((k) => `${k}=${encodeURIComponent(p[k] as string)}`)
    .join('&');
}

/**
 * A saved search's stored `filters` (jsonb), whichever client wrote it, as a `SearchQuery`. The portal stores this module's own keys;
 * the app stores its camelCase shape (`text`, `types: ['Apartment']`, `priceMin`, `minBeds`, `subcity` as a name, ...). A key neither
 * shape knows is ignored, and so is a value of the wrong type: the alert then matches on what it can read rather than on nothing.
 * The app's `subcity` is a name, not an id, so it is carried as the neighborhood-or-area text the search matches on places.
 */
export function savedFiltersToQuery(stored: unknown): SearchQuery {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
  const s = stored as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : typeof v === 'string' ? num(v) : undefined);
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(s)) {
    if (typeof v === 'string') params[k] = v;
    else if (typeof v === 'number') params[k] = String(v);
    else if (v === true) params[k] = '1';
    else if (Array.isArray(v) && k === 'property_type') params[k] = v.filter((x) => typeof x === 'string').join(',');
  }
  const f = parseSearchQuery(params);

  // The app's shape.
  const text = str(s.text);
  if (text && !f.q) f.q = text.slice(0, 200);
  if (Array.isArray(s.types) && !f.property_type) {
    const types = s.types
      .map((t) => (typeof t === 'string' ? t.toLowerCase() : ''))
      .filter((t): t is SearchPropertyType => (SEARCH_PROPERTY_TYPES as readonly string[]).includes(t));
    if (types.length) f.property_type = [...new Set(types)];
  }
  f.min_price ??= n(s.priceMin);
  f.max_price ??= n(s.priceMax);
  f.min_area ??= n(s.areaMin);
  f.max_area ??= n(s.areaMax);
  const minBeds = n(s.minBeds);
  if (minBeds != null && Number.isInteger(minBeds) && f.bedrooms == null) f.min_bedrooms ??= minBeds;
  const minBaths = n(s.minBaths);
  if (minBaths != null && Number.isInteger(minBaths) && f.bathrooms == null) f.min_bathrooms ??= minBaths;
  // The id first: a sub-city the app picked from the list is its id, and its name then says nothing more.
  if (typeof s.subCityId === 'string' && UUIDISH.test(s.subCityId)) f.sub_city_id ??= s.subCityId.toLowerCase();
  if (typeof s.cityId === 'string' && UUIDISH.test(s.cityId)) f.city_id ??= s.cityId.toLowerCase();
  const subcity = str(s.subcity);
  if (subcity && !f.sub_city_id && !f.neighborhood) f.neighborhood = subcity.slice(0, 100);
  if (Array.isArray(s.amenities)) {
    for (const key of [...AMENITY_KEYS, 'is_furnished'] as const) if (s.amenities.includes(key)) f[key] = true;
  }
  if (s.verifiedOnly === true) f.verified_only = true;
  // A saved search never stores a viewport or a sort that should narrow its alerts.
  delete f.bbox;
  delete f.sort;
  return compactSearchQuery(f);
}
