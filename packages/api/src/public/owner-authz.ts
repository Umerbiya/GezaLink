/**
 * The authorization door for the owner self-serve actions (`owner-listings`, `owner-lifecycle`,
 * `owner-media`, `owner-verification`). Oct-19 plan P5.2.
 *
 * Each of those modules used to open with the same three lines by hand: read the session, load
 * the listing, compare `owner_id` (and sometimes `local_broker_id`) to the session user. Nothing
 * asked the matrix, and nothing stopped a new action from forgetting the comparison. They now call
 * this instead, which asks `PERMISSION_MATRIX` (`listing.create` / `listing.update`) with the listing's responder, so
 * `public-actions-permissions.test.ts` can require the call and a deny test can exercise it.
 *
 * Deliberately NOT a `'use server'` module: a Server Action module may export only async functions
 * that are callable from the browser, and this is an internal guard.
 *
 * Error strings are the modules' existing contract (`Result.error`), which both the web UI and the
 * partner app already map to copy, so they are kept as they were:
 *   UNAUTHENTICATED  no session (the client reopens the auth modal)
 *   NOT_FOUND        no such listing
 *   UNAUTHORIZED     the matrix said no. This includes a blocked or revoked assignment, which the
 *                    matrix refuses on a write row; the more specific `ASSIGNMENT_BLOCKED` is not
 *                    surfaced here because these clients have no copy for it.
 */
import { prisma } from '@Gezalink/database';

import { getServerSession } from '../auth';
import { authorizeFor } from '../domain/authorize';
import type { Action } from '../domain/permissions';

export type OwnerListingAction = Extract<Action, 'listing.create' | 'listing.update' | 'listing.submit' | 'listing.archive'>;

async function loadListing(id: string) {
  return prisma.listing.findUnique({ where: { id } });
}

export type OwnedListing = NonNullable<Awaited<ReturnType<typeof loadListing>>>;

export type OwnerListingAuth =
  | { user: { id: string }; listing: OwnedListing; error: null }
  | { user: null; listing: null; error: 'UNAUTHENTICATED' | 'NOT_FOUND' | 'UNAUTHORIZED' };

const denied = (error: 'UNAUTHENTICATED' | 'NOT_FOUND' | 'UNAUTHORIZED'): OwnerListingAuth => ({
  user: null,
  listing: null,
  error,
});

/**
 * Resolve the session user and the listing, then ask the matrix whether `action` is theirs.
 *
 * The lister is the listing's `owner_id` (v2 has no assigned broker: a former broker's listings were
 * moved to them as owner in S2.3). `ownerOnly` is kept for the callers that pass it; it no longer changes anything.
 */
export async function authorizeOwnerListing(
  action: OwnerListingAction,
  listingId: string,
  opts: { ownerOnly?: boolean } = {},
): Promise<OwnerListingAuth> {
  const {
    data: { user },
    error: sessionError,
  } = await getServerSession();
  if (sessionError || !user) return denied('UNAUTHENTICATED');

  const listing = await loadListing(listingId);
  if (!listing) return denied('NOT_FOUND');

  void opts;
  const auth = await authorizeFor(action, { listingOwnerId: listing.owner_id });
  if (auth.error) return denied('UNAUTHORIZED');

  return { user, listing, error: null };
}
