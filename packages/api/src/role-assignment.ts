'use server';

import { prisma, AssignmentStatus, type UserRole } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { requireRecentReauth } from './session-security';

/**
 * Staff block / unblock / revoke (pr.web-portal §0.1, §1.5, §2.3, §2.4).
 *
 * Authoritative status lives on each per-role profile table (drives the
 * showing/deal fallback chain via resolveAssignmentChain); Profile.assignment_status
 * is the auth-gate mirror the middleware/layout read (§1.5). Both are written here
 * atomically so they never diverge.
 *
 *   BLOCKED  — reversible; the user can still log in and view history, but is
 *              excluded from new work (assertActiveAssignment rejects writes) and
 *              the fallback chain skips them.
 *   REVOKED  — terminal; the middleware denies portal entry entirely. The access
 *              token is not force-expired, but the per-request status gate makes it
 *              useless — no session-store round-trip needed.
 *
 * A block/revoke may only be applied by a hierarchical superior (checked here).
 */

const BLOCKABLE_ROLES = new Set<UserRole>([
  'city_admin',
  'city_finance',
  'subcity_admin',
  'local_broker',
  'call_center_agent',
]);

interface TargetProfile {
  id: string;
  role: UserRole;
}

/** Whether `actor` is a hierarchical superior entitled to manage `target`'s assignment. */
async function canManageAssignment(
  actor: { id: string; role: string },
  target: TargetProfile,
): Promise<boolean> {
  if (actor.role === 'super_admin') return true;

  if (actor.role === 'city_admin') {
    const adminCity = (
      await prisma.cityAdminProfile.findUnique({
        where: { id: actor.id },
        select: { assigned_city_id: true },
      })
    )?.assigned_city_id;
    if (!adminCity) return false;

    if (target.role === 'subcity_admin') {
      const sc = await prisma.subCityAdminProfile.findUnique({
        where: { id: target.id },
        select: { assigned_sub_city: { select: { city_id: true } } },
      });
      return sc?.assigned_sub_city.city_id === adminCity;
    }
    if (target.role === 'local_broker') {
      const b = await prisma.localBrokerProfile.findUnique({
        where: { id: target.id },
        select: { primary_sub_city: { select: { city_id: true } } },
      });
      return b?.primary_sub_city.city_id === adminCity;
    }
    // City-scoped finance and call-center staff are provisioned and disciplined
    // by their City Admin (pr.web-portal §2.3–§2.4).
    if (target.role === 'city_finance') {
      const cf = await prisma.cityFinanceProfile.findUnique({
        where: { id: target.id },
        select: { assigned_city_id: true },
      });
      return cf?.assigned_city_id === adminCity;
    }
    if (target.role === 'call_center_agent') {
      // Agents can serve multiple cities via CallCenterAssignment; any overlap
      // with this City Admin's city is enough to manage them.
      const overlap = await prisma.callCenterAssignment.findFirst({
        where: { profile_id: target.id, city_id: adminCity },
        select: { id: true },
      });
      return !!overlap;
    }
  }
  return false;
}

async function setAssignment(
  profileId: string,
  status: AssignmentStatus,
  reason: string | null,
  opts: { requireReauth?: boolean; auditNote: string } = { auditNote: '' },
): Promise<ServerActionResult<{ id: string; assignment_status: AssignmentStatus }>> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');

  const target = await prisma.profile.findUnique({ where: { id: profileId }, select: { id: true, role: true } });
  if (!target) return err('NOT_FOUND', 'User not found.');

  if (!BLOCKABLE_ROLES.has(target.role)) {
    return err('VALIDATION_ERROR', 'This user role cannot be blocked or revoked.');
  }
  if (target.id === actor.id) {
    return err('VALIDATION_ERROR', 'You cannot change your own access.');
  }
  if (!(await canManageAssignment(actor, target as TargetProfile))) {
    return err('FORBIDDEN', 'You are not authorized to manage this user’s access.');
  }
  if (opts.requireReauth) {
    const reauth = await requireRecentReauth();
    if (reauth.error) return { data: null, error: reauth.error };
  }

  const blocking = status !== AssignmentStatus.active;
  const roleFields = blocking
    ? { assignment_status: status, blocked_by_id: actor.id, blocked_at: new Date(), block_reason: reason }
    : { assignment_status: status, blocked_by_id: null, blocked_at: null, block_reason: null };

  try {
    const updated = await prisma.$transaction(async (tx) => {
      // Auth-gate mirror on Profile.
      const p = await tx.profile.update({
        where: { id: profileId },
        data: { assignment_status: status },
        select: { id: true, assignment_status: true },
      });

      // Full block metadata on the per-role profile (if the role has one).
      const where = { id: profileId };
      switch (target.role) {
        case 'city_admin':
          await tx.cityAdminProfile.update({ where, data: roleFields });
          break;
        case 'city_finance':
          await tx.cityFinanceProfile.update({ where, data: roleFields });
          break;
        case 'subcity_admin':
          await tx.subCityAdminProfile.update({ where, data: roleFields });
          break;
        case 'local_broker':
          await tx.localBrokerProfile.update({ where, data: roleFields });
          break;
        // call_center_agent has no per-role profile — Profile mirror is enough.
      }

      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'profile',
          entity_id: profileId,
          actor_id: actor.id,
          new_value: { assignment_status: status, reason },
          note: opts.auditNote,
        },
      });
      return p;
    });

    revalidatePath('/dashboard/users');
    revalidatePath(`/dashboard/users/${profileId}`);
    return ok(updated);
  } catch (e) {
    console.error('[setAssignment]', e);
    return err('INTERNAL', 'Failed to update access.');
  }
}

export interface BlockImpact {
  role: string;
  /** Active listings whose routing this rep anchors (broker's own, or high-value in their sub-city). */
  activeListings: number;
  /** In-flight showings assigned to this rep — NOT auto-reassigned; they still conduct these (§2.3, §6.2). */
  upcomingShowings: number;
  /** Deals this rep closed that are still pending financial verification — unaffected by the block. */
  pendingDeals: number;
}

const ACTIVE_SHOWING_STATUSES = ['requested', 'dispatched', 'scheduled', 'confirmed', 'in_progress'] as const;

/**
 * Preview the operational impact of blocking a rep (pr.web-portal §2.11). Powers
 * the "show me the block impact" panel on the block-confirmation modal so a City
 * Admin blocks with full visibility. In-flight work is respected (not reassigned),
 * so these counts describe what continues, not what is cancelled.
 */
export async function getBlockImpact(profileId: string): Promise<ServerActionResult<BlockImpact>> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');

  const target = await prisma.profile.findUnique({ where: { id: profileId }, select: { id: true, role: true } });
  if (!target) return err('NOT_FOUND', 'User not found.');
  if (!(await canManageAssignment(actor, target as TargetProfile))) {
    return err('FORBIDDEN', 'You are not authorized to manage this user’s access.');
  }

  const showingStatus = { in: [...ACTIVE_SHOWING_STATUSES] };
  const pendingDealWhere = { executed_by_id: profileId, verification_status: 'pending_financial_verification' as const };

  let activeListings = 0;
  let upcomingShowings = 0;
  let pendingDeals = 0;

  if (target.role === 'subcity_admin') {
    const sca = await prisma.subCityAdminProfile.findUnique({
      where: { id: profileId },
      select: { assigned_sub_city_id: true },
    });
    [activeListings, upcomingShowings, pendingDeals] = await Promise.all([
      sca
        ? prisma.listing.count({ where: { sub_city_id: sca.assigned_sub_city_id, status: 'active', is_high_value: true } })
        : Promise.resolve(0),
      prisma.showingRequest.count({ where: { assigned_subcity_admin_id: profileId, status: showingStatus } }),
      prisma.listingTransaction.count({ where: pendingDealWhere }),
    ]);
  } else if (target.role === 'local_broker') {
    [activeListings, upcomingShowings, pendingDeals] = await Promise.all([
      prisma.listing.count({ where: { local_broker_id: profileId, status: 'active' } }),
      prisma.showingRequest.count({ where: { assigned_broker_id: profileId, status: showingStatus } }),
      prisma.listingTransaction.count({ where: pendingDealWhere }),
    ]);
  }

  return ok({ role: target.role, activeListings, upcomingShowings, pendingDeals });
}

/** Block a staff member (reversible; reason required). */
export async function blockStaff(profileId: string, reason: string) {
  if (!reason?.trim()) return err('VALIDATION_ERROR', 'A reason is required to block a user.');
  return setAssignment(profileId, AssignmentStatus.blocked, reason.trim(), {
    auditNote: `Access blocked: ${reason.trim()}`,
  });
}

/** Reverse a block, restoring active access. */
export async function unblockStaff(profileId: string) {
  return setAssignment(profileId, AssignmentStatus.active, null, { auditNote: 'Access unblocked' });
}

/**
 * Revoke a staff member's access (terminal; reason + in-session password re-entry
 * required, §6.7). The middleware denies portal entry on the next request.
 */
export async function revokeStaff(profileId: string, reason: string) {
  if (!reason?.trim()) return err('VALIDATION_ERROR', 'A reason is required to revoke access.');
  return setAssignment(profileId, AssignmentStatus.revoked, reason.trim(), {
    requireReauth: true,
    auditNote: `Access revoked: ${reason.trim()}`,
  });
}
