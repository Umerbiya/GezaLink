import { premiumStrip } from '@Gezalink/api-client';

import type { Property } from '@/types/property';

/**
 * Boosts in the app (S4.5, spec monetization §4). The pure rules, so the screens and Jest agree and neither reads a badge name twice.
 *
 * The feed (`GET /v1/listings`) is already in the "Recommended" order (rank clock, then quality) and carries `listing_badges` with
 * `premium` / `featured` for the boosts running now (the view's one definition of "live"). The app holds the whole feed, so the
 * Premium strip is cut from the already filtered results: a Premium listing that does not match the filters cannot be in it, and the
 * strip's listings are taken out of the list below, so none appears twice. Rotation is the shared pure function
 * (`packages/api-client/src/shared/premium-strip.ts`, held equal to the server's by a fixture).
 */

/** The defaults of `system_configuration.premium_slots_per_page` / `featured_slots_per_city`. The app does not read the setting yet (open item). */
export const PREMIUM_SLOTS = 3;
export const FEATURED_SLOTS = 4;

export const isPremium = (p: Pick<Property, 'listingBadges'>): boolean => p.listingBadges?.includes('premium') ?? false;
export const isFeatured = (p: Pick<Property, 'listingBadges'>): boolean => p.listingBadges?.includes('featured') ?? false;

/** `{ strip, organic }` for a search: the filter-matched Premium listings for this hour (R2: shown labelled), and everything else in order. */
export function withPremiumStrip<T extends Property>(
  results: readonly T[],
  filters: Readonly<Record<string, unknown>>,
  now: number = Date.now(),
  slots: number = PREMIUM_SLOTS,
): { strip: T[]; organic: T[] } {
  return premiumStrip.splitPremiumStrip(results, isPremium, {
    key: `premium|${premiumStrip.searchKey(filters)}`,
    hour: premiumStrip.hourBucket(now),
    slots,
  });
}

/** The home feed with this hour's Featured listings first (rotated, capped), each carrying its "Featured" badge; the rest keep their order. */
export function withFeaturedFirst<T extends Property>(results: readonly T[], now: number = Date.now(), slots: number = FEATURED_SLOTS): T[] {
  const { strip, organic } = premiumStrip.splitPremiumStrip(results, isFeatured, {
    key: 'featured|home',
    hour: premiumStrip.hourBucket(now),
    slots,
  });
  return [...strip, ...organic];
}

export type BoostKind = 'premium' | 'featured' | 'refresh';
export const BOOST_KINDS: readonly BoostKind[] = ['premium', 'featured', 'refresh'];

/** Codes the Boost screen can see, each with copy in `boost.errors.*`. */
export const BOOST_ERROR_CODES = [
  'listing_not_boostable', 'boost_already_applied', 'refresh_too_soon', 'boost_unavailable', 'invalid_duration', 'invalid_status',
  'forbidden', 'account_suspended', 'not_found', 'product_not_available', 'product_not_found', 'price_not_set', 'reference_exhausted',
] as const;

export const BOOST_BLOCKER_CODES = ['listing_not_boostable', 'boost_already_applied', 'refresh_too_soon'] as const;

export function blockerKey(blocker: string): `boost.blocked.${(typeof BOOST_BLOCKER_CODES)[number]}` {
  return `boost.blocked.${(BOOST_BLOCKER_CODES as readonly string[]).includes(blocker) ? (blocker as (typeof BOOST_BLOCKER_CODES)[number]) : 'listing_not_boostable'}`;
}

/** `'1150.00'` -> `1,150`. */
export function birr(amount: string): string {
  const [whole = '0', frac = '00'] = amount.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac === '00' ? grouped : `${grouped}.${frac}`;
}

export type ResultSort = 'recommended' | 'newest';

/**
 * "Recommended" is the order the feed arrives in (rank clock, then quality); "Newest" is first publish, which a Refresh never moves, so
 * it cannot be gamed. A listing the server sent without a publish date goes last. The sort is stable, so ties keep the feed order.
 */
export function orderResults<T extends Pick<Property, 'publishedAt'>>(results: readonly T[], sort: ResultSort): T[] {
  if (sort === 'recommended') return [...results];
  const at = (p: T) => (p.publishedAt ? Date.parse(p.publishedAt) : Number.NEGATIVE_INFINITY);
  return results
    .map((r, i) => ({ r, i }))
    .sort((a, b) => at(b.r) - at(a.r) || a.i - b.i)
    .map((x) => x.r);
}
