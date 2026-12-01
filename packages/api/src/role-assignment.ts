'use server';

import { revokeAllSessions, syncSessionClaims } from '@Gezalink/auth/admin';
import { clearRevoked, markRevoked } from '@Gezalink/auth/revocation';
import { prisma, ProfileStatus } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { requireRecentReauth } from './session-security';
import { authorizeCould, authorizeFor } from './domain/authorize';

/**
 * Suspend / reinstate / remove an account (v2 S2.3; roles-and-permissions §1, R8).
 *
 * `profiles.status` is the one source: the session claims, the revocation deny-list, the middleware and the action layer
 * all read it (`staff_assignments` and `profiles.assignment_status` are gone).
 *
 *   suspended — reversible. The user can still sign in and read their own data; every write is refused with
 *               `account_suspended` (`assertCan`, `blockedWriteError`). A staff account that is suspended loses the console
 *               on its next request: the deny-list is keyed on suspended.
 *   deleted   — terminal. Everything is refused and the sessions are killed.
 *
 * Who may do it is the matrix (`user.suspend`, `user.reinstate`, `staff.manage`): a moderator suspends plain users only
 * (`non_staff_target`), an admin may act on staff, and nobody acts on their own account (separation of duties).
 */

type TargetStatus = (typeof ProfileStatus)[keyof typeof ProfileStatus];

async function setStatus(
  profileId: string,
  status: TargetStatus,
  reason: string | null,
  opts: { requireReauth?: boolean; auditNote: string },
): Promise<ServerActionResult<{ id: string; status: TargetStatus }>> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');

  const target = await prisma.profile.findUnique({ where: { id: profileId }, select: { id: true, role: true, status: true } });
  if (!target) return err('NOT_FOUND', 'User not found.');
  if (target.id === actor.id) {
    return err('VALIDATION_ERROR', 'You cannot change your own access.');
  }

  const key = status === ProfileStatus.deleted ? 'staff.manage' : status === ProfileStatus.suspended ? 'user.suspend' : 'user.reinstate';
  const gate = await authorizeFor(key, { ownerId: target.id, targetRole: target.role });
  if (gate.error) return { data: null, error: gate.error };
  if (opts.requireReauth) {
    const reauth = await requireRecentReauth();
    if (reauth.error) return { data: null, error: reauth.error };
  }

  try {
    const updated = await prisma.$transaction(async (tx) => {
      const p = await tx.profile.update({
        where: { id: profileId },
        data: { status, updated_at: new Date() },
        select: { id: true, status: true },
      });

      await tx.auditLog.create({
        data: {
          action: status === ProfileStatus.active ? 'user_reinstated' : status === ProfileStatus.suspended ? 'user_suspended' : 'user_access_removed',
          entity_type: 'profile',
          entity_id: profileId,
          actor_id: actor.id,
          old_value: { status: target.status },
          new_value: { status, reason },
          note: opts.auditNote,
        },
      });
      return p;
    });

    /**
     * Make the change visible to the portal middleware. Two mechanisms for two requirements (migration plan §2.6):
     *
     * - `suspended` and `deleted` go onto a Redis deny-list the middleware checks on every `/admin/*` request, so a staff
     *   account loses the console on the NEXT request rather than when the 5-minute session cache expires. A deleted account
     *   also has its sessions removed. A suspended one keeps its sessions (it may still read its own data).
     * - `active` clears the entry and re-stamps the live sessions.
     *
     * After the transaction and not allowed to fail it: the database is the source of truth and the action layer enforces
     * the status on every write regardless. A failure here only makes the middleware slower than promised, so it is logged.
     */
    try {
      if (status === ProfileStatus.active) {
        await clearRevoked(profileId);
        await syncSessionClaims(profileId);
      } else {
        await markRevoked(profileId);
        if (status === ProfileStatus.deleted) await revokeAllSessions(profileId);
        else await syncSessionClaims(profileId);
      }
    } catch (propagationError) {
      console.error(
        `[setStatus] status is ${status} in the database for ${profileId}, but propagating it ` +
          'to the session/deny-list failed. The action-layer gate still enforces it; the ' +
          'middleware may lag by up to one session-cache window.',
        propagationError,
      );
    }

    revalidatePath('/admin/users');
    revalidatePath(`/admin/users/${profileId}`);
    return ok(updated);
  } catch (e) {
    console.error('[setStatus]', e);
    return err('INTERNAL', 'Failed to update access.');
  }
}

export interface BlockImpact {
  role: string;
  /** Live listings this account has: they stay up while it is suspended (the console can remove one on its own). */
  activeListings: number;
}

/** Preview what suspending an account touches, for the confirmation dialog. */
export async function getBlockImpact(profileId: string): Promise<ServerActionResult<BlockImpact>> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');

  // Reading the impact of a suspension is part of suspending: the same key.
  const gate = await authorizeCould('user.suspend');
  if (gate.error) return { data: null, error: gate.error };

  const target = await prisma.profile.findUnique({ where: { id: profileId }, select: { id: true, role: true } });
  if (!target) return err('NOT_FOUND', 'User not found.');

  const activeListings = await prisma.listing.count({ where: { owner_id: profileId, status: 'active', deleted_at: null } });
  return ok({ role: target.role, activeListings });
}

/** Suspend an account (reversible; reason required). */
export async function suspendUser(profileId: string, reason: string) {
  const gate = await authorizeCould('user.suspend');
  if (gate.error) return { data: null, error: gate.error };
  if (!reason?.trim()) return err('VALIDATION_ERROR', 'A reason is required to suspend a user.');
  return setStatus(profileId, ProfileStatus.suspended, reason.trim(), { auditNote: `Account suspended: ${reason.trim()}` });
}

/** Reverse a suspension, restoring active access. */
export async function reinstateUser(profileId: string) {
  const gate = await authorizeCould('user.reinstate');
  if (gate.error) return { data: null, error: gate.error };
  return setStatus(profileId, ProfileStatus.active, null, { auditNote: 'Account reinstated' });
}

/** Remove access for good (status `deleted`). Sessions are killed in `setStatus`. */
export async function removeUserAccess(profileId: string, reason: string) {
  const gate = await authorizeCould('staff.manage');
  if (gate.error) return { data: null, error: gate.error };
  if (!reason?.trim()) return err('VALIDATION_ERROR', 'A reason is required to remove access.');
  return setStatus(profileId, ProfileStatus.deleted, reason.trim(), {
    requireReauth: true,
    auditNote: `Access removed: ${reason.trim()}`,
  });
}
