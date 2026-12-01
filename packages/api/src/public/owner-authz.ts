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
import { authorizeFor, listingResponderFor } from '../domain/authorize';
import type { Action } from '../domain/permissions';

export type OwnerListingAction = Extract<Action, 'listing.create' | 'listing.update'>;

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
 * `ownerOnly` is for the actions that were never open to an assigned broker (editing the listing's
 * own fields, submitting it, deleting it): the responder offered to the matrix is then the
 * listing's `owner_id`, so only the owner matches. Without it the responder is whichever of the
 * owner or the assigned broker the actor is (`listingResponderFor`), which is what the lifecycle,
 * media and verification actions always allowed.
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

  const listingResponderId = opts.ownerOnly ? listing.owner_id : listingResponderFor(user.id, listing);
  const auth = await authorizeFor(action, { listingOwnerId: listingResponderId });
  if (auth.error) return denied('UNAUTHORIZED');

  return { user, listing, error: null };
}
