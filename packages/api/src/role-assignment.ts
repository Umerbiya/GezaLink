'use server';

import { revalidatePath } from 'next/cache';

import { err, ok, type ServerActionResult } from './errors';
import { propagateAccess } from './modules/identity/access';
import { getUserDetail, setUserStatus } from './modules/identity/users-admin';
import { requireRecentReauth } from './session-security';
import { runAsSessionActor } from './session-actor';

/**
 * Suspend / reinstate / remove an account (v2 S2.3; roles-and-permissions §1, R8; the database side moved to a SQL door in S6.2).
 *
 * `profiles.status` is the one source: the session claims, the revocation deny-list, the middleware and the action layer
 * all read it (`staff_assignments` and `profiles.assignment_status` are gone).
 *
 *   suspended — reversible. The user can still sign in and read their own data; every write is refused with
 *               `account_suspended` (`assertCan`, `blockedWriteError`). A staff account that is suspended loses the console
 *               on its next request: the deny-list is keyed on suspended. The person is told (`account.suspended`).
 *   deleted   — terminal. Everything is refused and the sessions are killed.
 *
 * Who may do it is the matrix (`user.suspend`, `user.reinstate`, `staff.manage`): a moderator suspends plain users only
 * (`non_staff_target`), an admin may act on staff, and nobody acts on their own account (separation of duties). The status, the audit row
 * and the notice are one transaction in `_set_profile_status` (`modules/identity/users-admin.ts`); `propagateAccess` then makes the change
 * visible to the middleware. These three keep their names for the moderation console, which suspends a lister from a listing's page.
 */

type Outcome = { id: string; status: 'active' | 'suspended' | 'deleted'; propagated: boolean };

async function change(profileId: string, status: Outcome['status'], reason: string | null): Promise<ServerActionResult<Outcome>> {
  const result = await runAsSessionActor('setUserStatus', (tx, actor) => setUserStatus(tx, actor, { id: profileId, status, reason }));
  if (result.error) return result;
  const { propagated } = await propagateAccess(profileId, { kind: 'status', status: result.data.status });
  revalidatePath('/admin/users');
  revalidatePath(`/admin/users/${profileId}`);
  return ok({ id: profileId, status: result.data.status, propagated });
}

export interface BlockImpact {
  role: string;
  /** Live listings this account has: they stay up while it is suspended (the console can remove one on its own). */
  activeListings: number;
}

/** Preview what suspending an account touches, for the confirmation dialog. Reading it is part of suspending: the same staff read. */
// permissions: n/a — the service (getUserDetail) asks the staff read in the transaction; a refusal comes back as the result
export async function getBlockImpact(profileId: string): Promise<ServerActionResult<BlockImpact>> {
  const detail = await runAsSessionActor('getBlockImpact', (tx, actor) => getUserDetail(tx, actor, { id: profileId }));
  if (detail.error) return detail;
  return ok({ role: detail.data.profile.role, activeListings: detail.data.listings_active });
}

/** Suspend an account (reversible; reason required). */
// permissions: n/a — setUserStatus asks user.suspend with the target's role in the transaction
export async function suspendUser(profileId: string, reason: string) {
  if (!reason?.trim()) return err('VALIDATION_ERROR', 'A reason is required to suspend a user.');
  return change(profileId, 'suspended', reason.trim());
}

/** Reverse a suspension, restoring active access. */
// permissions: n/a — setUserStatus asks user.reinstate with the target's role in the transaction
export async function reinstateUser(profileId: string) {
  return change(profileId, 'active', null);
}

/** Remove access for good (status `deleted`). Sessions are killed by `propagateAccess`. Needs a recent password confirmation. */
// permissions: n/a — setUserStatus asks staff.manage (Admin only) with the target's role in the transaction
export async function removeUserAccess(profileId: string, reason: string) {
  if (!reason?.trim()) return err('VALIDATION_ERROR', 'A reason is required to remove access.');
  const reauth = await requireRecentReauth();
  if (reauth.error) return { data: null, error: reauth.error };
  return change(profileId, 'deleted', reason.trim());
}
