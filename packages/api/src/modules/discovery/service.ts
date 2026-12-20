/**
 * `discovery` — domain service: the smart-search contracts (`discovery.search`, `searchMap`, `suggest`, `countMatches`).
 *
 * Each is `(tx, actor, input)` inside the caller's `withUser` transaction (a guest is `anon`). The reads are public: the SQL functions are
 * SECURITY DEFINER over `mobile_listings`, so a guest and a member see the same rows, and there is no permission to ask. The release flag
 * `v2_smart_search` is asked for the caller first; off, every one is `feature_disabled` and the app keeps the legacy feed.
 */

import { clampPageSize, parseSearchQuery, searchQueryToParams, type SearchQuery } from '@Gezalink/core-sdk/search';
import type { OutputOf } from '@Gezalink/core-sdk/contracts';
import type { contracts } from '@Gezalink/core-sdk/contracts';

import { DomainError } from '../../core/errors';
import type { Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { isEnabled } from '../admin/flags';

import { smartCount, smartMap, smartSearchPage, type SearchInterpretation } from './search';
import { suggest as runSuggest } from './suggest';

type Out<N extends keyof typeof contracts> = OutputOf<(typeof contracts)[N]>;
type Params = Record<string, string | undefined>;

export const SMART_SEARCH_FLAG = 'v2_smart_search';

/** Throws `feature_disabled` unless the smart search is on for the caller. */
export async function assertSmartSearchOn(tx: Tx, actor: Actor | null): Promise<void> {
  // permissions: n/a — a release flag, not an authorization; the reads it guards are public.
  if (!(await isEnabled(SMART_SEARCH_FLAG, actor, tx))) throw new DomainError('feature_disabled');
}

function toQuery(input: Params): SearchQuery {
  const { cursor: _cursor, limit: _limit, ...params } = input;
  return parseSearchQuery(params);
}

function interpretationOut(i: SearchInterpretation): Out<'discovery.search'>['interpretation'] {
  return { terms: i.terms, words: i.words, relaxed: i.relaxed, params: searchQueryToParams(i.query) };
}

/** `mobile_listings` rows of `ids`, in that order (an id the view no longer shows is dropped). */
async function viewRows(tx: Tx, ids: readonly string[]): Promise<Array<{ id: string } & Record<string, unknown>>> {
  if (ids.length === 0) return [];
  const rows = await tx.$queryRawUnsafe<Array<{ id: string } & Record<string, unknown>>>(
    `SELECT * FROM public.mobile_listings WHERE id = ANY($1::uuid[])`,
    ids as string[],
  );
  const byId = new Map(rows.map((r) => [String(r.id), r]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    return r ? [{ ...r, id }] : [];
  });
}

export async function search(tx: Tx, actor: Actor | null, input: Params & { cursor?: string; limit?: string }): Promise<Out<'discovery.search'>> {
  // permissions: n/a — public read of discoverable listings (SECURITY DEFINER over `mobile_listings`, guest-callable).
  await assertSmartSearchOn(tx, actor);
  const page = await smartSearchPage(tx, toQuery(input), { cursor: input.cursor || undefined, pageSize: clampPageSize(input.limit) });
  const rows = await viewRows(tx, [...page.premiumIds, ...page.ids]);
  const strip = new Set(page.premiumIds);
  return {
    premium: rows.filter((r) => strip.has(r.id)),
    items: rows.filter((r) => !strip.has(r.id)),
    total: page.total,
    next_cursor: page.nextCursor,
    interpretation: interpretationOut(page.interpretation),
  };
}

export async function searchMap(tx: Tx, actor: Actor | null, input: Params & { bbox: string }): Promise<Out<'discovery.searchMap'>> {
  // permissions: n/a — public read of discoverable listings; the pins are the view's (blurred) coordinates.
  await assertSmartSearchOn(tx, actor);
  const query = toQuery(input);
  if (!query.bbox) throw new DomainError('invalid_input');
  const { bbox, ...rest } = query;
  const r = await smartMap(tx, rest, bbox);
  return { pins: r.pins, total: r.total, interpretation: interpretationOut(r.interpretation) };
}

export async function suggest(tx: Tx, actor: Actor | null, input: { q: string }): Promise<Out<'discovery.suggest'>> {
  // permissions: n/a — public read: place names, live counts and the titles of discoverable listings.
  await assertSmartSearchOn(tx, actor);
  const r = await runSuggest(tx, input.q);
  return {
    text: r.text,
    suggestions: r.suggestions.map((s) => {
      if (s.kind === 'listing') return s;
      const { query, ...rest } = s;
      return { ...rest, params: searchQueryToParams(query) };
    }),
  };
}

export async function countMatches(tx: Tx, actor: Actor | null, input: Params): Promise<Out<'discovery.countMatches'>> {
  // permissions: n/a — public read: a count of discoverable listings.
  await assertSmartSearchOn(tx, actor);
  return { total: await smartCount(tx, toQuery(input)) };
}
