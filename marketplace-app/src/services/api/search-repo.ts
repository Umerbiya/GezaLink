import type { ContractOutputs } from '@Gezalink/api-client';

import { apiClient } from '@/lib/api';
import { toSearchParams, type SearchSort } from '@/lib/search-query';
import { FEED_PAGE_SIZE, rowsToProperties } from '@/services/api/listings-repo';
import type { ListingQuery } from '@/services/listings';
import type { Property } from '@/types/property';

/**
 * The smart search (flag `v2_smart_search`; `packages/core-sdk/src/contracts/discovery.ts`): typo-tolerant, English and Amharic, the
 * text read into filters, the Premium strip from the server. Every call sends the web's own search URL (`toSearchParams`). While the
 * flag is off the server answers `feature_disabled`; the screens ask `useFlag('v2_smart_search')` first and keep the legacy feed.
 */

export type SearchInterpretation = ContractOutputs['discovery.search']['interpretation'];
export type Suggestion = ContractOutputs['discovery.suggest']['suggestions'][number];
export type MapPin = ContractOutputs['discovery.searchMap']['pins'][number];

type Res<T> = { data: T; error: null } | { data: null; error: { message: string } };
function unwrap<T>(res: Res<T>): T {
  if (res.error) throw res.error;
  return res.data as T;
}

export interface SmartPage {
  items: Property[];
  /** Page 1 only: the labelled Premium strip, never repeated in `items`. */
  premium: Property[];
  total: number;
  nextCursor: string | null;
  interpretation: SearchInterpretation;
}

/**
 * One page of the smart search: 10 listings (`limit`), the next page's cursor, and what the text was read as. The size is the same on
 * every page of one search, because the cursor is an offset.
 */
export async function fetchSmartPage(q: ListingQuery, sort: SearchSort, cursor?: string | null): Promise<SmartPage> {
  const params = toSearchParams(q, sort);
  const data = unwrap(await apiClient.contract('discovery.search', { ...params, limit: String(FEED_PAGE_SIZE), ...(cursor ? { cursor } : {}) }));
  const rows = [...data.premium, ...data.items];
  const all = await rowsToProperties(rows);
  const strip = new Set(data.premium.map((r) => r.id));
  return {
    premium: all.filter((p) => strip.has(p.id)),
    items: all.filter((p) => !strip.has(p.id)),
    total: data.total,
    nextCursor: data.next_cursor,
    interpretation: data.interpretation,
  };
}

/** How many listings the filters match, read exactly as the search reads them (the filter sheet's "Show 132 homes"). */
export async function fetchSmartCount(q: ListingQuery): Promise<number> {
  return unwrap(await apiClient.contract('discovery.countMatches', toSearchParams(q))).total;
}

/** What the search box offers for `text`: places with live counts, the whole search the text reads as, a few listings. */
export async function fetchSuggestions(text: string): Promise<{ text: string; suggestions: Suggestion[] }> {
  return unwrap(await apiClient.contract('discovery.suggest', { q: text.slice(0, 100) }));
}

/** The listings in a viewport (`south,west,north,east`), up to 300 pins. A hidden pin is the blurred point every public read shows. */
export async function fetchSmartMap(q: ListingQuery, bbox: string): Promise<{ pins: MapPin[]; total: number }> {
  const data = unwrap(await apiClient.contract('discovery.searchMap', { ...toSearchParams(q), bbox }));
  return { pins: data.pins, total: data.total };
}
