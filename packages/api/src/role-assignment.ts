'use server';

import { revokeAllSessions, syncSessionClaims } from '@Gezalink/auth/admin';
import { clearRevoked, markRevoked } from '@Gezalink/auth/revocation';
import { prisma, AssignmentStatus, type UserRole } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { requireRecentReauth } from './session-security';
import { resolveOwningAdvisorId } from './advisor-ownership';
import { handleAdvisorAssignmentChange } from './domain/assignment';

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
        case 'advisor':
          await tx.advisorProfile.update({ where, data: roleFields });
          break;
        // call_center_agent has no per-role profile — Profile mirror is enough.
      }

      // Phase 2.5: a revoked advisor's live requirements are handed on (or
      // paused when nobody is available) in the SAME transaction, so a revoked
      // advisor can never be left owning briefs. `blocked` and `active` move
      // nothing — see `handleAdvisorAssignmentChange`. The legacy lead/offer
      // workload transfer (`reassignAdvisorWorkload`) is unchanged and still
      // runs from its own button until Stage 3.4 removes it.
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

const ACTIVE_SHOWING_STATUSES = ['requested', 'dispatched', 'scheduled', 'confirmed', 'in_progress'] as const;

// A blocked advisor's in-flight work. `ghost` is included deliberately: it is a
// non-terminal awaiting_* offer that merely went idle, so it is still open work
// sitting with this advisor, not a closed negotiation.
const OPEN_OFFER_STATUSES = ['awaiting_owner', 'awaiting_tenant', 'ghost'] as const;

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
      prisma.showingRequest.count({ where: { assigned_subcity_admin_id: profileId, status: showingStatus } }),
      prisma.listingTransaction.count({ where: pendingDealWhere }),
    ]);
  } else if (target.role === 'local_broker') {
    [activeListings, upcomingShowings, pendingDeals] = await Promise.all([
      prisma.listing.count({ where: { local_broker_id: profileId, status: 'active' } }),
      prisma.showingRequest.count({ where: { assigned_broker_id: profileId, status: showingStatus } }),
      prisma.listingTransaction.count({ where: pendingDealWhere }),
    ]);
  } else if (target.role === 'advisor') {
    // Advisors own no listings and conduct no showings — their in-flight work is
    // the live negotiations pointed at them. Blocking removes them from the
    // resolver's candidate pool for NEW offers; these open ones stay theirs, the
    // same way a blocked broker still conducts their booked showings (§2.3).
    openOffers = await prisma.offer.count({
      where: { assigned_advisor_id: profileId, status: { in: [...OPEN_OFFER_STATUSES] } },
    });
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
 * Revoke a staff member's access (terminal; reason + in-session password re-entry
 * required, §6.7). The middleware denies portal entry on the next request.
 *
 * Revocation is the one status change that CANNOT leave in-flight work where it
 * is. A blocked advisor still signs in and works their open cases to a close
 * (§6.3, and what getBlockImpact's panel promises); a revoked one never signs in
 * again, so every offer and lead still pointing at them is stranded with an
 * assignee who can't reach it. So the workload hand-over runs here, after the
 * status write — which is also what makes it correct: the resolver only ever
 * returns `assignment_status = 'active'` profiles, so the person being revoked is
 * already out of its candidate pool by the time we ask it for a replacement.
 *
 * A hand-over failure does not fail the revocation — access removal is the
 * security-critical half and must stand on its own. The caller sees the transfer
 * counts when it worked, and `null` when it didn't (the manual
 * `reassignAdvisorWorkload` action below is then the retry).
 */
export async function revokeStaff(profileId: string, reason: string) {
  if (!reason?.trim()) return err('VALIDATION_ERROR', 'A reason is required to revoke access.');
  const res = await setAssignment(profileId, AssignmentStatus.revoked, reason.trim(), {
    requireReauth: true,
    auditNote: `Access revoked: ${reason.trim()}`,
  });
  if (res.error) return res;

  const transfer = await reassignAdvisorWorkload(profileId);
  return ok({ ...res.data, workload_transfer: transfer.data });
}

// ---------------------------------------------------------------------------
// Advisor workload hand-over (advisor-role plan §10, open decision 2 — inverse)
// ---------------------------------------------------------------------------

export interface AdvisorWorkloadTransfer {
  /** Live negotiations moved to a new advisor. */
  offersReassigned: number;
  /** Live negotiations left pointing nowhere — no eligible advisor resolved. */
  offersOrphaned: number;
  /** Non-terminal cases whose owning advisor was replaced. */
  leadsReassigned: number;
  /** Non-terminal cases left unowned — no eligible advisor resolved. */
  leadsOrphaned: number;
}

/** A lead is still live work until it converts or is archived. */
const TERMINAL_LEAD_STATUSES = ['converted', 'archived'] as const;

/** Roles that can be holding advisor-shaped work. `call_center_agent` is included
 *  because pre-cutover offers legitimately point at agents (plan §8) — revoking
 *  one strands its offers exactly the same way. */
const ADVISOR_WORKLOAD_ROLES = new Set<UserRole>(['advisor', 'call_center_agent']);

/**
 * Hand every open offer and non-terminal owned lead off a departing advisor to a
 * freshly resolved one.
 *
 * Replacement comes from `resolve_offer_advisor(listing, tenant)` — the same one
 * algorithm that assigns work in the first place (§15: one place to change it),
 * so a hand-over respects the customer-continuity tier, sub-city → city →
 * platform tiering and the least-loaded tiebreak just like an original
 * assignment. Per-row rather than batched: each case resolves against its OWN
 * listing and tenant, which is the entire point — a single bulk reassignment to
 * one successor would ignore geography and pile the whole caseload on one person.
 * The loop is bounded by one advisor's open caseload.
 *
 * Unresolvable rows are set to NULL rather than left pointing at someone who
 * cannot act: NULL is the state every reader already handles (it is what a
 * below-threshold offer looks like), and a super_admin still sees the offer,
 * whereas a stale pointer silently hides it in the wrong person's queue.
 *
 * Idempotent — a second run finds nothing left pointing at `profileId`.
 */
export async function reassignAdvisorWorkload(
  profileId: string,
): Promise<ServerActionResult<AdvisorWorkloadTransfer>> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');

  const target = await prisma.profile.findUnique({
    where: { id: profileId },
    select: { id: true, role: true },
  });
  if (!target) return err('NOT_FOUND', 'User not found.');
  if (!ADVISOR_WORKLOAD_ROLES.has(target.role)) {
    return err('VALIDATION_ERROR', 'This user role does not hold advisor workload.');
  }
  if (!(await canManageAssignment(actor, target as TargetProfile))) {
    return err('FORBIDDEN', 'You are not authorized to manage this user’s access.');
  }

  try {
    const [offers, leads] = await Promise.all([
      prisma.offer.findMany({
        where: { assigned_advisor_id: profileId, status: { in: [...OPEN_OFFER_STATUSES] } },
        select: { id: true, listing_id: true, tenant_id: true },
      }),
      prisma.lead.findMany({
        where: { owning_advisor_id: profileId, status: { notIn: [...TERMINAL_LEAD_STATUSES] } },
        select: { id: true, listing_id: true, authenticated_prospect_id: true },
      }),
    ]);

    const transfer: AdvisorWorkloadTransfer = {
      offersReassigned: 0,
      offersOrphaned: 0,
      leadsReassigned: 0,
      leadsOrphaned: 0,
    };

    for (const offer of offers) {
      const successor = await resolveOwningAdvisorId({
        listingId: offer.listing_id,
        tenantId: offer.tenant_id,
      });
      // Defensive: the departing profile is no longer `active`, so the resolver
      // cannot return them — but never hand a case back to its own owner.
      const next = successor && successor !== profileId ? successor : null;
      await prisma.offer.update({ where: { id: offer.id }, data: { assigned_advisor_id: next } });
      if (next) transfer.offersReassigned++;
      else transfer.offersOrphaned++;
    }

    for (const lead of leads) {
      const successor = await resolveOwningAdvisorId({
        listingId: lead.listing_id,
        tenantId: lead.authenticated_prospect_id,
      });
      const next = successor && successor !== profileId ? successor : null;
      await prisma.lead.update({ where: { id: lead.id }, data: { owning_advisor_id: next } });
      if (next) transfer.leadsReassigned++;
      else transfer.leadsOrphaned++;
    }

    if (offers.length > 0 || leads.length > 0) {
      await prisma.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'profile',
          entity_id: profileId,
          actor_id: actor.id,
          new_value: { ...transfer },
          note: `Advisor workload reassigned: ${transfer.offersReassigned} offer(s), ${transfer.leadsReassigned} lead(s) moved; ${transfer.offersOrphaned + transfer.leadsOrphaned} left unassigned`,
        },
      });
    }

    revalidatePath('/admin/users');
    revalidatePath(`/admin/users/${profileId}`);
    revalidatePath('/admin/leads');
    revalidatePath('/admin/call-center/offers');
    return ok(transfer);
  } catch (e) {
    console.error('[reassignAdvisorWorkload]', e);
    return err('INTERNAL', 'Failed to reassign this advisor’s workload.');
  }
}
