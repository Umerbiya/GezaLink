/**
 * The TypeScript door to `listings.status` (Oct-19 plan P2.1).
 *
 * A listing's status changes only through the SQL functions `_transition_listing` /
 * `_transition_listings`; the `trg_listing_transition_guard` trigger logs (later: refuses)
 * every other writer, Prisma and psql included. So a TS writer that used to say
 *
 *     tx.listing.update({ where: { id }, data: { status: 'active', is_public: true } })
 *
 * now says
 *
 *     await transitionListing(tx, id, 'active');
 *     tx.listing.update({ where: { id }, data: { is_public: true } })
 *
 * inside the same `$transaction`. The two statements commit or roll back together, which is
 * what the single UPDATE gave.
 *
 * Deliberately NOT a `'use server'` module: every export of one of those becomes a
 * client-callable endpoint.
 */
import type { ListingStatus, Prisma } from '@Gezalink/database';

/** Anything with `$queryRaw`: the interactive transaction client, or the pool client. */
export type ListingTransitionDb = Pick<Prisma.TransactionClient, '$queryRaw'>;

/**
 * Moves one listing to `to`. Returns `true` when it moved, `false` when it was already at
 * `to`, or when `from` was given and the listing was not at it (the conditional form that
 * replaces `UPDATE ... WHERE status = 'x'`). Throws `listing_not_found` for a missing row.
 *
 * The edge itself is checked by the guard trigger, not here: a non-edge is a logged
 * violation while the listing guard is in `log` mode and an `illegal_transition` once
 * enforced (`workflow_guard_mode`).
 */
export async function transitionListing(
  db: ListingTransitionDb,
  listingId: string,
  to: ListingStatus,
  from?: ListingStatus,
): Promise<boolean> {
  const rows = await db.$queryRaw<{ moved: boolean }[]>`
    SELECT public._transition_listing(${listingId}::uuid, ${to}::"ListingStatus", ${from ?? null}::"ListingStatus") AS moved`;
  return rows[0]?.moved === true;
}

/** Batch form for the expiry cron: moves every id currently at `from`; returns how many moved. */
export async function transitionListings(
  db: ListingTransitionDb,
  listingIds: string[],
  to: ListingStatus,
  from: ListingStatus,
): Promise<number> {
  if (listingIds.length === 0) return 0;
  const rows = await db.$queryRaw<{ n: number }[]>`
    SELECT public._transition_listings(${listingIds}::uuid[], ${to}::"ListingStatus", ${from}::"ListingStatus") AS n`;
  return Number(rows[0]?.n ?? 0);
}

/**
 * Sets, changes or clears a listing's owner price drop (P2.5: a `listing_promotions` row, not
 * columns on `listings`). `null` price clears it. The clock (`starts_at`) resets only when the price
 * or expiry actually changes; the replaced drop is kept, cleared, as history. Callers validate
 * deal < price first (`validateDealPricing`), as they always did.
 */
export async function setListingDeal(
  db: Pick<Prisma.TransactionClient, '$executeRaw'>,
  listingId: string,
  price: { toString(): string } | null,
  expiresAt: Date | null,
): Promise<void> {
  await db.$executeRaw`
    SELECT public._set_listing_deal(${listingId}::uuid, ${price === null ? null : price.toString()}::numeric, ${expiresAt}::timestamptz)`;
}

/**
 * Throws the SQL error `listing_has_live_deal` while the listing is reserved or has a deal
 * awaiting verification or correction (P3.2). Call before closing or deleting a listing; the
 * SQL deletes (`owner_delete_listing`, `delete_broker_listing`) call the same function.
 */
export async function assertListingWithdrawable(db: ListingTransitionDb, listingId: string): Promise<void> {
  await db.$queryRaw`SELECT public._assert_listing_withdrawable(${listingId}::uuid)`;
}
