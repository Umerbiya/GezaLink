import type { Prisma } from '@Gezalink/database';

/**
 * "Can a customer see and act on this listing?" has two answers, and each has exactly one
 * definition (P5.6, audit A3). Before this, the predicate was copied into every query that
 * asked, so a new status (`temporarily_closed`, `under_offer`) had to be remembered in each copy.
 *
 *  - **discoverable**: shown in browse, search, the map, saved-search alerts and the mobile views,
 *    and open to an inquiry. `is_public` AND `status = 'active'` AND not soft-deleted.
 *  - **accepts offers**: discoverable, plus `under_offer`. A tier-1 reserve keeps taking rival
 *    offers; only `reserved` (tier 2) and the terminal and unavailable statuses block them.
 *
 * SQL mirrors: `listing_is_discoverable(is_public, status, deleted_at)` and
 * `listing_accepts_offers(...)` (migration 20261025100000), used by `mobile_listings`,
 * `mobile_listing_media`, `create_inquiry`, `draft_offer*`, `submit_offer` and
 * `notify_saved_search_matches`. `listing-visibility.db.test.ts` pins the two together for every
 * `ListingStatus`, and `listing-visibility.test.ts` fails if a raw copy of the predicate appears
 * in a query elsewhere. Add a new status here and in the SQL functions, nowhere else.
 */
export const DISCOVERABLE_STATUSES = ['active'] as const;
export const OFFERABLE_STATUSES = ['active', 'under_offer'] as const;

/** Spread into a Prisma `where` that lists listings customers may see. */
export const LISTING_DISCOVERABLE = {
  status: 'active',
  is_public: true,
  deleted_at: null,
} as const satisfies Prisma.ListingWhereInput;

/** Spread into a Prisma `where` for listings that can still receive an offer. */
export const LISTING_ACCEPTS_OFFERS = {
  status: { in: [...OFFERABLE_STATUSES] },
  is_public: true,
  deleted_at: null,
} as const satisfies Prisma.ListingWhereInput;

export interface ListingVisibilityFacts {
  status: string;
  is_public: boolean;
  deleted_at: Date | null;
}

export function isListingDiscoverable(l: ListingVisibilityFacts): boolean {
  return l.is_public && l.deleted_at === null && (DISCOVERABLE_STATUSES as readonly string[]).includes(l.status);
}

export function listingAcceptsOffers(l: ListingVisibilityFacts): boolean {
  return l.is_public && l.deleted_at === null && (OFFERABLE_STATUSES as readonly string[]).includes(l.status);
}
