/**
 * Search suggestions (flag `v2_smart_search`): what the search box offers while someone types.
 *
 * The text is read by the same parser the search uses (`interpretSearchText`), so "2 bed apartment in bo" offers Bole with the
 * bedrooms and the type already applied. Places and listings come from `_listing_search_suggest` (live counts; a neighborhood only
 * when at least two live listings name it, so a draft's text is never offered). Labels in the visitor's language are the client's
 * job: a row carries both names and the structured query a pick applies, never a sentence.
 */

import {
  compactSearchQuery,
  interpretSearchText,
  normalizeSearchText,
  SEARCH_LIMITS,
  type SearchQuery,
} from '@Gezalink/core-sdk/search';

import { PostgresSearchEngine, smartCount, type SearchDb, type SearchEngine } from './search';

export type PlaceKind = 'city' | 'sub_city' | 'neighborhood';

export type Suggestion =
  | {
      kind: 'place';
      place: PlaceKind;
      /** The city or sub-city id; `null` for a neighborhood, which is text inside its sub-city. */
      id: string | null;
      label: string;
      label_am: string | null;
      /** The place it sits in ("Addis Ababa" for Bole, "Bole" for Bole Bulbula), or `null` for a city. */
      parent: string | null;
      listings: number;
      /** What picking it searches: the place plus whatever else the text said. */
      query: SearchQuery;
    }
  | {
      kind: 'search';
      /** The whole search the text reads as ("Apartments for rent in Bole under 30,000"). */
      query: SearchQuery;
      place: { label: string; label_am: string | null } | null;
      listings: number;
    }
  | {
      kind: 'listing';
      id: string;
      title: string;
      parent: string | null;
      image: string | null;
      price: string;
      purpose: string;
    };

export interface SuggestResult {
  /** The text the rows answer, normalized (the client drops an answer for text it has since changed). */
  text: string;
  suggestions: Suggestion[];
}

type Row = {
  kind: 'city' | 'sub_city' | 'neighborhood' | 'listing';
  id: string | null;
  label: string;
  label_am: string | null;
  parent: string | null;
  parent_id: string | null;
  listings: bigint | number | null;
  rank: number;
  image: string | null;
  price: unknown;
  purpose: string | null;
};

const MAX_PLACES = 5;
const MAX_ROWS = 8;

function placeQuery(r: Row, base: SearchQuery): SearchQuery {
  if (r.kind === 'city') return compactSearchQuery({ ...base, city_id: r.id ?? undefined });
  if (r.kind === 'sub_city') return compactSearchQuery({ ...base, sub_city_id: r.id ?? undefined });
  return compactSearchQuery({ ...base, sub_city_id: r.parent_id ?? undefined, neighborhood: r.label });
}

export async function suggest(
  db: SearchDb,
  rawText: string,
  opts: { limit?: number; engine?: SearchEngine } = {},
): Promise<SuggestResult> {
  const engine = opts.engine ?? PostgresSearchEngine;
  const text = rawText.slice(0, SEARCH_LIMITS.suggestMaxLength);
  const normalized = normalizeSearchText(text);
  if (normalized.length < SEARCH_LIMITS.suggestMinChars) return { text: normalized, suggestions: [] };

  // "2 bed apartment in bo": the filters are the parser's, the place is looked up from what is left ("bo").
  const { patch, remainder } = interpretSearchText(text);
  const base = compactSearchQuery(patch);
  const hasPatch = Object.keys(base).length > 0;

  const rows = remainder.trim()
    ? await db.$queryRawUnsafe<Row[]>(
        `SELECT kind, id::text AS id, label, label_am, parent, parent_id::text AS parent_id, listings, rank, image, price, purpose
           FROM public._listing_search_suggest($1, $2)`,
        remainder,
        Math.min(Math.max(opts.limit ?? MAX_PLACES, 1), 10),
      )
    : [];

  const placeRows = rows
    .filter((r) => r.kind !== 'listing')
    .sort((a, b) => {
      // Sub-cities and cities first (they are the hierarchy), then neighborhoods; within each, the SQL rank.
      const tier = (r: Row) => (r.kind === 'neighborhood' ? 1 : 0);
      return tier(a) - tier(b) || a.rank - b.rank;
    })
    .slice(0, MAX_PLACES);
  const listingRows = rows.filter((r) => r.kind === 'listing');

  const out: Suggestion[] = [];

  // The whole search first, when the text said more than a place: "Apartments for rent in Bole", with how many there are.
  if (hasPatch) {
    const top = placeRows[0];
    const query = top ? placeQuery(top, base) : base;
    const listings = await smartCount(db, query, { engine });
    out.push({
      kind: 'search',
      query,
      place: top ? { label: top.label, label_am: top.label_am } : null,
      listings,
    });
  }

  for (const r of placeRows) {
    out.push({
      kind: 'place',
      place: r.kind as PlaceKind,
      id: r.kind === 'neighborhood' ? null : r.id,
      label: r.label,
      label_am: r.label_am,
      parent: r.parent,
      listings: Number(r.listings ?? 0),
      query: placeQuery(r, base),
    });
  }

  for (const r of listingRows) {
    if (out.length >= MAX_ROWS) break;
    out.push({
      kind: 'listing',
      id: r.id!,
      title: r.label,
      parent: r.parent,
      image: r.image,
      price: String(r.price ?? ''),
      purpose: r.purpose ?? '',
    });
  }

  return { text: normalized, suggestions: out.slice(0, MAX_ROWS) };
}
