'use server';
/**
 * Managed-marketplace assignment / fallback chain (pr.web-portal §2.11, §4.5).
 *
 * A High-Value listing's showing (Stage 6) and deal-closure (Stage 9) authority
 * flows down a fixed chain, skipping any party whose RoleAssignment is not
 * ACTIVE (blocked or revoked):
 *
 *   1. Premium Broker of the listing        (Listing.local_broker, tier=premium)
 *   2. SubCity Admin of Listing.sub_city_id
 *   3. City Admin of the listing's city
 *   4. Escalate — "No available rep. Contact Super Admin."
 *
 * The resolver is pure read-only: it returns WHO is currently eligible plus the
 * fallback reason (for the Call Center calendar chip), and never mutates state.
 * Callers re-run it at confirm-time to catch mid-schedule block races (§4.5).
 *
 * This is a plain server-side module (not a 'use server' action): it is invoked
 * from other server actions, mirroring commission.ts.
 */
import { prisma, AssignmentStatus } from '@Gezalink/database';

export type AssigneeRole = 'premium_broker' | 'subcity_admin' | 'city_admin';

export interface ResolvedAssignee {
  /** profiles.id — the calendar owner / permitted deal-closer. */
  profileId: string;
  role: AssigneeRole;
  displayName: string;
  /** True when a higher-priority party was skipped because they are blocked. */
  isFallback: boolean;
  /** e.g. "Premium Broker blocked by City Admin" — null when not a fallback. */
  fallbackReason: string | null;
}

export type AssignmentResolution =
  | { escalate: false; assignee: ResolvedAssignee }
  | { escalate: true; assignee: null; reason: string };

function isActive(status: AssignmentStatus): boolean {
  return status === AssignmentStatus.active;
}

/**
 * Resolve the currently-eligible assignee for a listing's showing/deal chain.
 *
 * @param listingId  the listing whose sub-city/broker anchor the chain
 */
export async function resolveAssignmentChain(
  listingId: string
): Promise<AssignmentResolution> {
  const listing = await prisma.listing.findUnique({
    where: { id: listingId },
    select: {
      id: true,
      sub_city_id: true,
      sub_city: { select: { city_id: true } },
      local_broker: {
        select: {
          id: true,
          tier: true,
          assignment_status: true,
          profile: { select: { full_name: true } },
        },
      },
    },
  });

  if (!listing) {
    return { escalate: true, assignee: null, reason: 'Listing not found.' };
  }

  // Tracks each present-but-blocked party we had to skip, so the last skip
  // becomes the fallback chip reason shown to the Call Center operator.
  const skips: string[] = [];

  // ── 1. Premium Broker ─────────────────────────────────────────────────────
  const broker = listing.local_broker;
  if (broker && broker.tier === 'premium') {
    if (isActive(broker.assignment_status)) {
      return {
        escalate: false,
        assignee: {
          profileId: broker.id,
          role: 'premium_broker',
          displayName: broker.profile.full_name,
          isFallback: false,
          fallbackReason: null,
        },
      };
    }
    skips.push('Premium Broker blocked by City Admin');
  }

  // ── 2. SubCity Admin of the listing's sub-city ────────────────────────────
  // The schema permits multiple SubCity Admins per sub-city; prefer the earliest
  // ACTIVE one deterministically. Only record a skip if one or more exist and
  // ALL are non-active (a genuine block, not mere absence).
  const subCityAdmins = await prisma.subCityAdminProfile.findMany({
    where: { assigned_sub_city_id: listing.sub_city_id },
    select: {
      id: true,
      assignment_status: true,
      profile: { select: { full_name: true } },
    },
    orderBy: { created_at: 'asc' },
  });

  const activeSubCityAdmin = subCityAdmins.find((a) => isActive(a.assignment_status));
  if (activeSubCityAdmin) {
    return {
      escalate: false,
      assignee: {
        profileId: activeSubCityAdmin.id,
        role: 'subcity_admin',
        displayName: activeSubCityAdmin.profile.full_name,
        isFallback: skips.length > 0,
        fallbackReason: skips.at(-1) ?? null,
      },
    };
  }
  if (subCityAdmins.length > 0) {
    skips.push('SubCity Admin blocked by City Admin');
  }

  // ── 3. City Admin of the listing's city ───────────────────────────────────
  const cityAdmins = await prisma.cityAdminProfile.findMany({
    where: { assigned_city_id: listing.sub_city.city_id },
    select: {
      id: true,
      assignment_status: true,
      profile: { select: { full_name: true } },
    },
    orderBy: { created_at: 'asc' },
  });

  const activeCityAdmin = cityAdmins.find((a) => isActive(a.assignment_status));
  if (activeCityAdmin) {
    return {
      escalate: false,
      assignee: {
        profileId: activeCityAdmin.id,
        role: 'city_admin',
        displayName: activeCityAdmin.profile.full_name,
        isFallback: skips.length > 0,
        fallbackReason: skips.at(-1) ?? null,
      },
    };
  }

  // ── 4. Escalate ───────────────────────────────────────────────────────────
  return {
    escalate: true,
    assignee: null,
    reason: 'No available rep. Escalate to Super Admin.',
  };
}

/**
 * Stage 9 — who currently holds deal-closure permission for a listing, now a thin
 * wrapper over SQL `_designated_closer` (Phase 1.7) so the portal and partner-app
 * share ONE closer authority. Cascade semantics are unchanged: if the broker who
 * conducted the showing is now blocked, closure passes to the SubCity Admin, then
 * the City Admin (§2.11). `resolveAssignmentChain` stays as the default-delegate
 * resolver whose behaviour `_executor_candidates` mirrors; a parity test asserts it.
 *
 * `_designated_closer` returns only the id, so the display fields (kind, the
 * fallback chip, the name) are read from the same `_assignment_chain` row it is
 * defined as the first of.
 */
export async function resolveDealCloser(
  listingId: string,
): Promise<AssignmentResolution> {
  const closer = await prisma.$queryRaw<Array<{ id: string | null }>>`
    SELECT public._designated_closer(${listingId}::uuid) AS id`;
  const closerId = closer[0]?.id ?? null;
  if (!closerId) {
    return { escalate: true, assignee: null, reason: 'No available rep. Escalate to Super Admin.' };
  }

  const rows = await prisma.$queryRaw<Array<{ kind: string; fallback_reason: string | null; full_name: string }>>`
    SELECT c.kind, c.fallback_reason, p.full_name
      FROM public._assignment_chain(${listingId}::uuid) c
      JOIN public.profiles p ON p.id = c.profile_id
     WHERE c.profile_id = ${closerId}::uuid
     LIMIT 1`;
  const row = rows[0];
  return {
    escalate: false,
    assignee: {
      profileId: closerId,
      role: (row?.kind ?? 'city_admin') as AssigneeRole,
      displayName: row?.full_name ?? '',
      isFallback: row?.fallback_reason != null,
      fallbackReason: row?.fallback_reason ?? null,
    },
  };
}
