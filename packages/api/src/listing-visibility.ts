import type { Prisma } from '@Gezalink/database';

/**
 * "Can a customer see and act on this listing?" has two answers, and each has exactly one
 * definition (P5.6, audit A3). Before this, the predicate was copied into every query that
 * asked, so a new status (`temporarily_closed`, `under_offer`) had to be remembered in each copy.
 *
 *  - **discoverable**: shown in browse, search, the map, saved-search alerts and the mobile views.
 *    `status` in (`active`, `under_offer`) AND not soft-deleted (`is_public` went with S2.3: visibility is the status).
 *    An `under_offer` listing stays visible with its "Under offer" badge (spec listing-lifecycle §1).
 *  - **accepts offers**: `status = 'active'` AND not soft-deleted. Once an offer is accepted
 *    (`under_offer`) no rival offer is taken: the lister reopens the listing to take offers again.
 *    Every offerable status is also discoverable, never the other way round.
 *
 * SQL mirrors: `listing_is_discoverable(status, deleted_at)` and
 * `listing_accepts_offers(status, deleted_at)` (migrations 20261201120000, semantics from 20261201140000), used by
 * `mobile_listings`, `mobile_listing_media` and `notify_saved_search_matches`; the offer service of S5.2 is the caller of
 * the second one. `listing-visibility.db.test.ts` pins the two together for every
 * `ListingStatus`, and `listing-visibility.test.ts` fails if a raw copy of the predicate appears
 * in a query elsewhere. Add a new status here and in the SQL functions, nowhere else.
 */
export const DISCOVERABLE_STATUSES = ['active', 'under_offer'] as const;
export const OFFERABLE_STATUSES = ['active'] as const;

/** Spread into a Prisma `where` that lists listings customers may see. */
export const LISTING_DISCOVERABLE = {
  status: { in: [...DISCOVERABLE_STATUSES] },
  deleted_at: null,
} as const satisfies Prisma.ListingWhereInput;

/** Spread into a Prisma `where` for listings that can still receive an offer. */
export const LISTING_ACCEPTS_OFFERS = {
  status: { in: [...OFFERABLE_STATUSES] },
  deleted_at: null,
} as const satisfies Prisma.ListingWhereInput;

export interface ListingVisibilityFacts {
  status: string;
  deleted_at: Date | null;
}

export function isListingDiscoverable(l: ListingVisibilityFacts): boolean {
  return l.deleted_at === null && (DISCOVERABLE_STATUSES as readonly string[]).includes(l.status);
}

export function listingAcceptsOffers(l: ListingVisibilityFacts): boolean {
  return l.deleted_at === null && (OFFERABLE_STATUSES as readonly string[]).includes(l.status);
}
