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

import { foldSearchText, normalizeSearchText } from './normalize';
import type { AmenityKey, SearchPropertyType, SearchPurpose, SearchQuery } from './query';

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
