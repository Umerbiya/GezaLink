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
