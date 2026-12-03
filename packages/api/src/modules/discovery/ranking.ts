/**
 * `discovery` — ranking (S4.5, spec monetization §4, decisions D10, R2).
 *
 * What decides where a listing appears when a seeker searches or opens the home page. Pure rules and query fragments; the reads
 * themselves are made by the caller (`public/search.ts`, which holds the service-role client the public marketplace reads with), so
 * this file imports no database client (the lint rule for `modules/**`) and every rule here can be tested without one.
 *
 * | Surface | Rule |
 * |---|---|
 * | **Premium strip** | the first page of any search starts with up to `premium_slots_per_page` live Premium listings **that match every filter** (the candidates come from the same `where` as the organic results), rotated by hour (`@Gezalink/core-sdk/ranking`), marked "Premium" (R2). They are **not repeated in the organic list**: page 1 leaves them out, and the cursor carries their ids so page 2, 3, ... leave out exactly the same ones even if a boost starts or ends in between |
 * | **Recommended** (`relevance`, the default) | `ranked_at DESC` (publish, renew and Refresh move it), then the quality score (photos, description, a document badge), then `activated_at`, then `id` so the order is total |
 * | **Newest** | `published_at DESC`: set once, at first publish, never moved by a Refresh, so it cannot be gamed |
 * | **Price sorts** | price, then `activated_at`, then `id`. Boosts do not move them, apart from the Premium strip |
 * | **Featured** | live Featured listings for the home page, or for one city's page, rotated the same way, capped at the page's slots; only boosted listings, so the label is true |
 *
 * "Live" is one definition: `status = active AND starts_at <= now() AND ends_at > now()`, on a listing a visitor can see. SQL says it in
 * the view `active_listing_boosts`; {@link liveBoost} says it to Prisma; `ranking.db.test.ts` pins the two together.
 */

import type { Prisma } from '@Gezalink/database';
import { hourBucket, rotate, searchKey, type RotationOptions } from '@Gezalink/core-sdk/ranking';

export { hourBucket, rotate, searchKey, rotationPeriodHours, splitPremiumStrip } from '@Gezalink/core-sdk/ranking';
export type { RotationOptions } from '@Gezalink/core-sdk/ranking';

export type SearchSort = 'newest' | 'price_asc' | 'price_desc' | 'relevance';
export const DEFAULT_SORT: SearchSort = 'relevance';

/** The most Premium candidates one search considers: a ring this size is far beyond any slot count, and bounds the read. */
export const MAX_PREMIUM_CANDIDATES = 500;

// ---------------------------------------------------------------------------------------------------------------------
// Order
// ---------------------------------------------------------------------------------------------------------------------

/** The organic order of a search: every sort ends in `id`, so two listings never tie and a cursor is always exact. */
export function organicOrderBy(sort: SearchSort = DEFAULT_SORT): Prisma.ListingOrderByWithRelationInput[] {
  switch (sort) {
    case 'price_asc':
      return [{ price: 'asc' }, { activated_at: 'desc' }, { id: 'asc' }];
    case 'price_desc':
      return [{ price: 'desc' }, { activated_at: 'desc' }, { id: 'asc' }];
    case 'newest':
      return [{ published_at: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }];
    case 'relevance':
    default:
      return [{ ranked_at: { sort: 'desc', nulls: 'last' } }, { quality_score: 'desc' }, { activated_at: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }];
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Live boosts
// ---------------------------------------------------------------------------------------------------------------------

/** A listing with a boost of this kind running at `now`. Mirrors the view `active_listing_boosts` (minus the discoverable join, which the caller's `where` has). */
export function liveBoost(kind: 'premium' | 'featured', now: Date = new Date()): Prisma.ListingWhereInput {
  return { boosts: { some: { kind, status: 'active', starts_at: { lte: now }, ends_at: { gt: now } } } };
}

// ---------------------------------------------------------------------------------------------------------------------
// The cursor
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Where page N+1 starts, and what page 1 already showed: `after` is the last organic listing of the page, `exclude` the Premium
 * listings the first page put in its strip. Carrying them is what makes pagination stable (no listing twice, none lost) across the
 * moment a boost starts or ends, and across the hour the rotation turns over.
 */
export interface PageCursor {
  after: string | null;
  exclude: string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** `slots` caps at 10 and the cursor holds a uuid for each, so a real cursor is under 600 characters. */
export const MAX_CURSOR_LENGTH = 800;

export function encodeCursor(cursor: PageCursor): string {
  return Buffer.from(JSON.stringify({ a: cursor.after, x: cursor.exclude }), 'utf8').toString('base64url');
}

/** Reads a cursor, or `null` for one that is not ours. A bare uuid is the pre-S4.5 cursor and means "after this one, exclude nothing". */
export function decodeCursor(raw: string): PageCursor | null {
  if (raw.length > MAX_CURSOR_LENGTH) return null;
  if (UUID.test(raw)) return { after: raw, exclude: [] };
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { a?: unknown; x?: unknown };
    if (v.a !== null && !(typeof v.a === 'string' && UUID.test(v.a))) return null;
    if (!Array.isArray(v.x) || v.x.length > 10 || !v.x.every((id) => typeof id === 'string' && UUID.test(id))) return null;
    return { after: (v.a as string | null) ?? null, exclude: v.x as string[] };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The Premium strip for a search at `now`: the filter-matched Premium candidates, rotated. `filters` is the search's filter set
 * (anything that narrows it; `sort` and paging are ignored), which seeds the ring, so the same search shows the same strip all hour
 * and a different search shows its own.
 */
export function pickPremium<T extends { id: string }>(
  candidates: readonly T[],
  input: { filters: Readonly<Record<string, unknown>>; slots: number; now?: Date },
): T[] {
  return rotate(candidates, { key: `premium|${searchKey(input.filters)}`, hour: hourBucket(input.now ?? new Date()), slots: input.slots });
}

/** What a Featured carousel is scoped to: the home page, or one city's page. */
export type FeaturedScope = { kind: 'home' } | { kind: 'city'; cityId: string };

export const featuredKey = (scope: FeaturedScope): string => (scope.kind === 'home' ? 'featured|home' : `featured|city|${scope.cityId}`);

/** The Featured listings for a page at `now`, rotated, at most `slots` of them. */
export function pickFeatured<T extends { id: string }>(
  candidates: readonly T[],
  input: { scope: FeaturedScope; slots: number; now?: Date },
): T[] {
  const options: RotationOptions = { key: featuredKey(input.scope), hour: hourBucket(input.now ?? new Date()), slots: input.slots };
  return rotate(candidates, options);
}
