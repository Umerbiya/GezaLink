'use server';

import { assignWaitingRequirements } from './domain/waiting-requirements';
import { revokeAllSessions, syncSessionClaims } from '@Gezalink/auth/admin';
import { clearRevoked, markRevoked } from '@Gezalink/auth/revocation';
import { prisma, AssignmentStatus, type UserRole } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { requireRecentReauth } from './session-security';
import { handleAdvisorAssignmentChange } from './domain/assignment';

/**
 * Staff block / unblock / revoke (pr.web-portal §0.1, §1.5, §2.3, §2.4).
 *
 * Authoritative status lives in `staff_assignments` (P2.4; drives the showing/deal
 * fallback chain via the SQL _assignment_chain). The per-role profile tables and
 * Profile.assignment_status (the auth-gate mirror the middleware/layout read, §1.5) are
 * kept in step by database triggers for one release, so this module writes ONE row.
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
  'intake_agent',
  'advisor',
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
    if (target.role === 'city_finance') {
      const cf = await prisma.cityFinanceProfile.findUnique({
        where: { id: target.id },
        select: { assigned_city_id: true },
      });
      return cf?.assigned_city_id === adminCity;
    }
    if (target.role === 'intake_agent') {
      // Agents can serve multiple cities via IntakeCityAssignment; any overlap
      // with this City Admin's city is enough to manage them.
      const overlap = await prisma.intakeCityAssignment.findFirst({
        where: { profile_id: target.id, city_id: adminCity },
        select: { id: true },
      });
      return !!overlap;
    }
    if (target.role === 'advisor') {
      // Advisors sit one level down (one sub-city each) but are still City Admin
      // territory — anywhere inside their city.
      const ap = await prisma.advisorProfile.findUnique({
        where: { id: target.id },
        select: { assigned_sub_city: { select: { city_id: true } } },
      });
      return ap?.assigned_sub_city.city_id === adminCity;
    }
  }

  // The first subcity_admin-as-actor branch: advisors in their own sub-city are
  // the only staff a SubCity Admin may discipline (they provision them too, see
  // CREATABLE_ROLES in users.ts).
  if (actor.role === 'subcity_admin') {
    if (target.role !== 'advisor') return false;
    const adminSubCity = (
      await prisma.subCityAdminProfile.findUnique({
        where: { id: actor.id },
        select: { assigned_sub_city_id: true },
      })
    )?.assigned_sub_city_id;
    if (!adminSubCity) return false;
    const ap = await prisma.advisorProfile.findUnique({
      where: { id: target.id },
      select: { assigned_sub_city_id: true },
    });
    return ap?.assigned_sub_city_id === adminSubCity;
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
    ? { status, blocked_by_id: actor.id, blocked_at: new Date(), block_reason: reason }
    : { status, blocked_by_id: null, blocked_at: null, block_reason: null };

  try {
    const updated = await prisma.$transaction(async (tx) => {
      // P2.4: staff_assignments is the one source. Triggers carry the status to the legacy
      // per-role columns and to the profiles.assignment_status auth-gate mirror (read
      // compatibility for one release), so this is the only write.
      const moved = await tx.staffAssignment.updateMany({
        where: { profile_id: profileId, role: target.role },
        data: roleFields,
      });
      if (moved.count === 0) {
        // A staff member provisioned before the backfill/trigger existed has no row yet.
        await tx.staffAssignment.create({ data: { profile_id: profileId, role: target.role, ...roleFields } });
      }
      const p = await tx.profile.findUniqueOrThrow({
        where: { id: profileId },
        select: { id: true, assignment_status: true },
      });

      // A revoked advisor's live requirements are handed on (or paused when nobody is
      // available) in the SAME transaction, so a revoked advisor can never be left owning
      // briefs. Offers follow their requirement's advisor. `blocked` and `active` move
      // nothing — see `handleAdvisorAssignmentChange`.
      if (target.role === 'advisor') {
        await handleAdvisorAssignmentChange(profileId, status, { actorId: actor.id }, tx);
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
      // A revocation re-resolves every live requirement the advisor holds, one
      // SQL round trip each; the 5s default is a caseload-sized trap.
    }, { timeout: 30_000 });

    /**
     * Make the change visible to the portal middleware.
     *
     * Two mechanisms, for two different requirements (migration plan §2.6):
     *
     * - `revoked` goes onto a Redis deny-list the middleware checks on every
     *   `/admin/*` request, so it takes effect on the NEXT request rather than
     *   whenever the 5-minute session-cache window happens to expire. Revocation
     *   is a security block; "eventually" is not an acceptable semantic for it.
     *   The sessions are deleted too, so the user is signed out rather than
     *   merely refused.
     * - `blocked` and `active` are re-stamped onto the user's live sessions, which
     *   starts the staleness window now instead of at their next sign-in. `blocked`
     *   users are *meant* to keep read access, so signing them out would be wrong.
     *
     * Deliberately after the transaction, and deliberately not allowed to fail
     * it: the database is the source of truth and `assertActiveAssignment()` will
     * enforce this on every write regardless. But a failure here means revocation
     * is slower than promised, so it is logged loudly rather than swallowed
     * silently.
     */
    try {
      if (status === AssignmentStatus.revoked) {
        await markRevoked(profileId);
        await revokeAllSessions(profileId);
      } else {
        await clearRevoked(profileId);
        await syncSessionClaims(profileId);
      }
    } catch (propagationError) {
      console.error(
        `[setAssignment] status is ${status} in the database for ${profileId}, but propagating it ` +
          'to the session/deny-list failed. The action-layer gate still enforces it; the ' +
          'middleware may lag by up to one session-cache window.',
        propagationError,
      );
    }

    // P3.5: an advisor coming back to `active` takes the requirements that were waiting.
    if (target.role === 'advisor' && status === AssignmentStatus.active) {
      await assignWaitingRequirements(null);
    }

    revalidatePath('/admin/users');
    revalidatePath(`/admin/users/${profileId}`);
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
  /** Advisors only: live negotiations they own — NOT reassigned by the block (see below). */
  openOffers: number;
}

const ACTIVE_SHOWING_STATUSES = ['requested', 'confirmed', 'in_progress'] as const;

// A blocked advisor's in-flight work. A ghosted offer is still `submitted` / `countered`
// (ghost is `ghost_at IS NOT NULL`, not a state), so it is counted: open work, not closed.
const OPEN_OFFER_STATUSES = ['submitted', 'countered'] as const;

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
  const pendingDealWhere = { executed_by_id: profileId, verification_status: { in: ['pending_financial_verification', 'correction_requested'] as ('pending_financial_verification' | 'correction_requested')[] } };

  let activeListings = 0;
  let upcomingShowings = 0;
  let pendingDeals = 0;
  let openOffers = 0;

  if (target.role === 'subcity_admin') {
    const sca = await prisma.subCityAdminProfile.findUnique({
      where: { id: profileId },
      select: { assigned_sub_city_id: true },
    });
    [activeListings, upcomingShowings, pendingDeals] = await Promise.all([
      sca
        ? prisma.listing.count({ where: { sub_city_id: sca.assigned_sub_city_id, status: 'active', is_high_value: true } })
        : Promise.resolve(0),
      prisma.showingRequest.count({ where: { executor_id: profileId, status: showingStatus } }),
      prisma.listingTransaction.count({ where: pendingDealWhere }),
    ]);
  } else if (target.role === 'local_broker') {
    [activeListings, upcomingShowings, pendingDeals] = await Promise.all([
      prisma.listing.count({ where: { local_broker_id: profileId, status: 'active' } }),
      prisma.showingRequest.count({ where: { executor_id: profileId, status: showingStatus } }),
      prisma.listingTransaction.count({ where: pendingDealWhere }),
    ]);
  } else if (target.role === 'advisor') {
    // Advisors own no listings; their in-flight work is the open negotiations on the
    // requirements they own and the showings they are the executor of. Blocking removes
    // them from the candidate pool for NEW work; these stay theirs, the same way a blocked
    // broker still conducts their booked showings (§2.3).
    [openOffers, upcomingShowings] = await Promise.all([
      prisma.offer.count({
        where: { requirement: { current_advisor_id: profileId }, status: { in: [...OPEN_OFFER_STATUSES] } },
      }),
      prisma.showingRequest.count({ where: { executor_id: profileId, status: showingStatus } }),
    ]);
  }

  return ok({ role: target.role, activeListings, upcomingShowings, pendingDeals, openOffers });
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
 * Revoke access for good. Sessions are killed in `setAssignment`, and an advisor's live
 * requirements are handed on in the same transaction (`handleAdvisorAssignmentChange`), so
 * nothing is left stranded with an assignee who can no longer sign in.
 */
export async function revokeStaff(profileId: string, reason: string) {
  if (!reason?.trim()) return err('VALIDATION_ERROR', 'A reason is required to revoke access.');
  return setAssignment(profileId, AssignmentStatus.revoked, reason.trim(), {
    requireReauth: true,
    auditNote: `Access revoked: ${reason.trim()}`,
  });
}
