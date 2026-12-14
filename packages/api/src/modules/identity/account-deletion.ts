/**
 * `identity` — a member deletes their own account (R3.1, dec-13, finding AUD-004; decision DEC-1).
 *
 * Two halves, because the second cannot be inside the transaction:
 *
 *   1. {@link deleteMyAccount} (in `withUser`, as the caller): the matrix key `account.delete`, a recent re-authentication, then ONE SQL
 *      door, `_delete_my_account`, which does the whole database job in one transaction and only through the doors that own each status:
 *      listings archived, `awaiting_payment` orders cancelled (a `payment_submitted` one is left to Finance), the plan ended with no refund,
 *      the person's own open offers and viewings closed, verifications revoked, the profile `deleted` and scrubbed, an audit row, and the
 *      `account.deleted` notice queued to the address from BEFORE the scrub. The door also queues `account.purge_auth` in the same
 *      transaction (see 2).
 *   2. {@link completeAccountDeletion} (AFTER the commit): the deny-list and the session stamp (`propagateAccess`), then the Better Auth user,
 *      its accounts and every session, then the bucket images. It never fails the request: the profile is already `deleted`, so every
 *      matrix-guarded path and the portal's member area refuse the account, and the queued `account.purge_auth` job (`purgeAccount`, the
 *      same code, idempotent) finishes whatever this left.
 *
 * Invoices are not touched (immutable, and the legal record of the sale), and the money tables are written only by their own doors.
 *
 * Refusals: `forbidden` (staff, or the matrix), `account_deleted` (a second call, from the SQL door), `reauth_required`.
 */

import { purgeAuthIdentity } from '@Gezalink/auth/admin';

import { assertCan, type Actor } from '../../core/permissions';
import { DomainError } from '../../core/errors';
import type { Tx } from '../../core/tx';
import { logger } from '../../logger';
import { deleteStorageObjects } from '../../storage';
import { propagateAccess } from './access';

/** How recent a sign-in must be for a deletion: the same five minutes as the portal's sudo window (`session-security.ts`). */
export const RECENT_SIGN_IN_MS = 5 * 60 * 1000;

/**
 * Is `signedInAt` (when the session was minted) within {@link RECENT_SIGN_IN_MS}? The app's re-authentication step is a sign-in, so a session
 * that fresh proves the person held their credential a moment ago. A missing or future time is not recent (fail closed).
 */
export function isRecentSignIn(signedInAt: Date | null | undefined, now: Date = new Date()): boolean {
  if (!signedInAt) return false;
  const age = now.getTime() - signedInAt.getTime();
  return Number.isFinite(age) && age >= -5_000 && age <= RECENT_SIGN_IN_MS;
}

export interface DeleteAccountInput {
  /** Why, in the person's words (optional; at most 500 characters; kept in the audit row). */
  reason?: string | null;
}

export interface DeleteAccountDeps {
  /**
   * Did the caller prove their credential a moment ago? The portal answers from the sudo cookie (`requireRecentReauth`) or a session minted in
   * the last minutes; the app's re-authentication IS a sign-in, so it answers from the age of the session.
   */
  hasRecentReauth(): Promise<boolean>;
}

/** What the door returns, minus the object keys (those are for `completeAccountDeletion`, not for a client). */
export interface DeletedAccount {
  id: string;
  listings_archived: number;
  orders_cancelled: number;
  /** References of the orders whose receipt Finance has not decided on (left alone, named in the audit row). */
  orders_left_for_finance: string[];
  subscriptions_ended: number;
  offers_closed: number;
  viewings_cancelled: number;
  /** `false` when the account had no deliverable email address (a phone-only account), so no notice was queued. */
  notified: boolean;
  /** For `completeAccountDeletion`. */
  keys: string[];
}

interface DoorResult {
  id: string;
  listings_archived: number;
  orders_cancelled: number;
  orders_left_for_finance: string[];
  subscriptions_ended: number;
  offers_closed: number;
  viewings_cancelled: number;
  avatar_key: string | null;
  agency_logo_key: string | null;
  agency_cover_key: string | null;
  notified: boolean;
}

export async function deleteMyAccount(tx: Tx, actor: Actor, input: DeleteAccountInput, deps: DeleteAccountDeps): Promise<DeletedAccount> {
  assertCan(actor, 'account.delete', { ownerId: actor.id });
  if (!(await deps.hasRecentReauth())) throw new DomainError('reauth_required');

  const reason = input.reason?.trim() ? input.reason.trim() : null;
  const rows = await tx.$queryRaw<{ r: DoorResult }[]>`SELECT public._delete_my_account(${reason}::text) AS r`;
  const r = rows[0]?.r;
  if (!r) throw new Error('_delete_my_account returned nothing');
  return {
    id: r.id,
    listings_archived: r.listings_archived,
    orders_cancelled: r.orders_cancelled,
    orders_left_for_finance: r.orders_left_for_finance,
    subscriptions_ended: r.subscriptions_ended,
    offers_closed: r.offers_closed,
    viewings_cancelled: r.viewings_cancelled,
    notified: r.notified,
    keys: ownedKeys(r.id, [r.avatar_key, r.agency_logo_key, r.agency_cover_key]),
  };
}

/**
 * The bucket keys that may be deleted for a profile: its avatar and its agency images, nothing else. A key outside `avatars/<id>/` and
 * `agencies/<id>/` (a Google profile photo is a URL, an older avatar a bare key, a forged job payload anything) is dropped, so this can never
 * delete another person's object or a listing photo.
 */
export function ownedKeys(profileId: string, keys: ReadonlyArray<string | null | undefined>): string[] {
  const owned = [`avatars/${profileId}/`, `agencies/${profileId}/`];
  return keys.filter((k): k is string => typeof k === 'string' && owned.some((prefix) => k.startsWith(prefix) && !k.includes('..')));
}

export interface PurgeResult {
  /** The login (user, accounts, sessions) is gone. */
  auth_purged: boolean;
}

/**
 * The login and the images of a deleted account. Idempotent: the Better Auth rows are `deleteMany`, a missing object is a no-op. **Throws** when
 * the login could not be removed, so the outbox job is retried; `completeAccountDeletion` catches it.
 */
export async function purgeAccount(profileId: string, keys: ReadonlyArray<string | null | undefined>): Promise<PurgeResult> {
  await purgeAuthIdentity(profileId);
  // Best effort and never throws (`deleteStorageObjects` logs a failure): a stray avatar is not worth a retry loop.
  const owned = ownedKeys(profileId, keys);
  if (owned.length > 0) await deleteStorageObjects(owned);
  return { auth_purged: true };
}

export interface CompletedDeletion {
  /** The deny-list entry and the session stamp were written (false: Redis was down; the middleware's cache window applies). */
  propagated: boolean;
  /** The login was removed here (false: the `account.purge_auth` job queued by the door will do it). */
  auth_purged: boolean;
}

/**
 * Everything after the commit. Never throws: the deletion is done, and this only makes it visible and removes the login. A failure is logged
 * and left to the queued job.
 */
export async function completeAccountDeletion(deleted: Pick<DeletedAccount, 'id' | 'keys'>): Promise<CompletedDeletion> {
  const { propagated } = await propagateAccess(deleted.id, { kind: 'status', status: 'deleted' });
  try {
    const { auth_purged } = await purgeAccount(deleted.id, deleted.keys);
    return { propagated, auth_purged };
  } catch (e) {
    logger.error(
      { err: e, profileId: deleted.id },
      '[identity.account-deletion] the account is deleted but its login could not be removed now; the queued account.purge_auth job will retry',
    );
    return { propagated, auth_purged: false };
  }
}
