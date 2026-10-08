'use server';
import { err, appError } from './errors';

import { prisma, AssignmentStatus } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { resolveActor } from './domain/actor';
import { ADVISOR_INACTIVE_WHERE } from './domain/assignment';
import { intakeSlaMinutes, requirementScopeWhere } from './domain/intake-queues';
import { INTAKE_STATUSES, OPEN_STATUSES } from './domain/requirements';

export async function getDashboardMetrics() {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    let subcityIds: string[] = [];

    if (actor.role === 'subcity_admin') {
      const sa = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
      if (sa) subcityIds = [sa.assigned_sub_city_id];
    } else if (actor.role === 'city_admin') {
      const ca = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
      if (ca) {
        const subs = await prisma.subCity.findMany({ where: { city_id: ca.assigned_city_id } });
        subcityIds = subs.map(s => s.id);
      }
    } else if (actor.role === 'advisor') {
      // An advisor is bound to exactly one sub-city (advisor-role plan §3.2), so
      // scope them like a subcity_admin rather than letting the unscoped default
      // below hand the narrowest staff role platform-wide counts.
      const ap = await prisma.advisorProfile.findUnique({ where: { id: actor.id } });
      if (ap) subcityIds = [ap.assigned_sub_city_id];
    }

    const listingWhere = subcityIds.length > 0 ? { sub_city_id: { in: subcityIds } } : {};
    const cityWhereForPayouts = actor.role === 'city_admin' ? { transaction: { listing: { sub_city_id: { in: subcityIds } } } } : {};

    // Requirement counts are scoped by `requirement.read`'s own filter — the one
    // the oversight list uses — so a tile and the list it links to always agree.
    // An actor the matrix does not place gets a predicate matching nothing.
    const { data: reqActor } = await resolveActor();
    const reqScope = reqActor ? requirementScopeWhere(reqActor) : { id: { in: [] as string[] } };
    const slaMinutes = await intakeSlaMinutes(prisma);
    const slaCutoff = new Date(Date.now() - slaMinutes * 60_000);

    const [
      activeListings,
      openRequirements,
      pendingVerifications,
      pendingPayouts,
      intakeOverSla,
      closedDealsMTD,
      activeDisputes,
      leaseRenewalsDue,
      needsReassignment,
    ] = await Promise.all([
      // Active listings
      prisma.listing.count({
        where: { ...listingWhere, status: 'active' }
      }),
      // Open requirements — every live brief in scope, not just the ones awaiting intake.
      prisma.propertyRequirement.count({
        where: { AND: [reqScope, { status: { in: [...OPEN_STATUSES] } }] },
      }),
      // Pending verifications — OwnershipVerification has no sub_city_id column;
      // scope through its listing relation instead.
      prisma.ownershipVerification.count({
        where: { listing: { ...listingWhere }, status: 'pending' }
      }),
      // Pending payouts
      ['city_admin', 'super_admin'].includes(actor.role) ? prisma.payoutRequest.count({
        where: { ...cityWhereForPayouts, status: 'pending' }
      }) : Promise.resolve(0),
      prisma.propertyRequirement.count({
        where: { AND: [reqScope, { status: { in: [...INTAKE_STATUSES] }, created_at: { lte: slaCutoff } }] },
      }),
      // Closed deals (MTD)
      ['city_admin', 'super_admin'].includes(actor.role) ? prisma.listingTransaction.count({
        where: {
          listing: { ...listingWhere },
          closed_at: {
            gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1)
          }
        }
      }) : Promise.resolve(0),
      // Active disputes
      ['city_admin', 'super_admin'].includes(actor.role) ? prisma.dispute.count({
        where: {
          showing_request: { listing: { ...listingWhere } },
          status: 'pending'
        }
      }) : Promise.resolve(0),
      // Lease renewals due (14 days)
      prisma.leaseContract.count({
        where: {
          listing: { ...listingWhere },
          renewal_due_at: {
            lte: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000)
          },
          renewal_status: 'upcoming'
        }
      }),
      // Live briefs whose owner is blocked, revoked or gone — the "Needs reassignment" list's own predicate.
      prisma.propertyRequirement.count({
        where: { AND: [reqScope, { status: { in: [...OPEN_STATUSES] } }, ADVISOR_INACTIVE_WHERE] },
      }),
    ]);

    return {
      data: {
        activeListings,
        openRequirements,
        pendingVerifications,
        pendingPayouts,
        intakeOverSla,
        closedDealsMTD,
        activeDisputes,
        leaseRenewalsDue,
        needsReassignment,
      },
      error: null
    };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ============================================================================
// CITY ADMIN DASHBOARD (pr.web-portal §2.1)
// ============================================================================

export interface CityAdminDashboard {
  cityName: string;
  listingsBySubcity: { sub_city: string; count: number }[];
  /** Open requirements in the city, by status. */
  requirementsByStatus: { status: string; count: number }[];
  dealsClosedThisWeek: number;
  dealsClosedThisMonth: number;
  commissionsPayable: {
    broker: { count: number; total: string };
    subcity: { count: number; total: string };
  };
  blockedUsers: { id: string; full_name: string; role: string; blocked_at: Date | null; block_reason: string | null }[];
  alerts: { dealsPendingOverSla: number; showingsTodayNotStarted: number; requirementsNeedReassignment: number };
}

const UNPAID_PAYOUT = ['pending', 'approved', 'payment_submitted'] as const;

export async function getCityAdminDashboard() {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || actor.role !== 'city_admin') {
      return { data: null, error: appError('UNAUTHORIZED', 'City Admin only.') };
    }
    const ca = await prisma.cityAdminProfile.findUnique({
      where: { id: actor.id },
      select: { assigned_city_id: true, assigned_city: { select: { name: true } } },
    });
    if (!ca) return { data: null, error: appError('NOT_FOUND', 'No city assignment found.') };

    const subs = await prisma.subCity.findMany({ where: { city_id: ca.assigned_city_id }, select: { id: true, name: true } });
    const subcityIds = subs.map((s) => s.id);
    const nameById = new Map(subs.map((s) => [s.id, s.name]));
    const listingScope = { sub_city_id: { in: subcityIds } };

    const now = new Date();
    const startOfWeek = new Date(now);
    startOfWeek.setDate(now.getDate() - now.getDay());
    startOfWeek.setHours(0, 0, 0, 0);
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfDay = new Date(now); startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(now); endOfDay.setHours(23, 59, 59, 999);
    const slaCutoff = new Date(now.getTime() - 72 * 60 * 60 * 1000);

    const [
      listingGroups, requirementGroups, dealsWeek, dealsMonth, payoutGroups,
      blockedSubAdmins, blockedBrokers, dealsPendingOverSla, showingsTodayNotStarted,
      requirementsNeedReassignment,
    ] = await Promise.all([
      prisma.listing.groupBy({ by: ['sub_city_id'], where: { ...listingScope, status: 'active' }, _count: { _all: true } }),
      prisma.propertyRequirement.groupBy({
        by: ['status'],
        where: { city_id: ca.assigned_city_id, status: { in: [...OPEN_STATUSES] } },
        _count: { _all: true },
      }),
      prisma.listingTransaction.count({ where: { listing: listingScope, closed_at: { gte: startOfWeek } } }),
      prisma.listingTransaction.count({ where: { listing: listingScope, closed_at: { gte: startOfMonth } } }),
      prisma.payoutRequest.groupBy({
        by: ['payout_type'],
        where: { transaction: { listing: listingScope }, status: { in: [...UNPAID_PAYOUT] }, payout_type: { in: ['broker', 'subcity_admin'] } },
        _sum: { amount: true },
        _count: { _all: true },
      }),
      prisma.subCityAdminProfile.findMany({
        where: { assigned_sub_city_id: { in: subcityIds }, assignment_status: AssignmentStatus.blocked },
        select: { id: true, blocked_at: true, block_reason: true, profile: { select: { full_name: true } } },
      }),
      prisma.localBrokerProfile.findMany({
        where: { primary_sub_city_id: { in: subcityIds }, assignment_status: AssignmentStatus.blocked },
        select: { id: true, blocked_at: true, block_reason: true, profile: { select: { full_name: true } } },
      }),
      prisma.listingTransaction.count({
        where: { listing: listingScope, verification_status: 'pending_financial_verification', closed_at: { lt: slaCutoff } },
      }),
      prisma.showingRequest.count({
        where: {
          listing: listingScope,
          status: { in: ['requested', 'confirmed'] },
          started_at: null,
          scheduled_at: { gte: startOfDay, lte: endOfDay },
        },
      }),
      prisma.propertyRequirement.count({
        where: {
          AND: [{ city_id: ca.assigned_city_id }, { status: { in: [...OPEN_STATUSES] } }, ADVISOR_INACTIVE_WHERE],
        },
      }),
    ]);

    const payoutFor = (t: 'broker' | 'subcity_admin') => {
      const g = payoutGroups.find((p) => p.payout_type === t);
      return { count: g?._count._all ?? 0, total: (g?._sum.amount ?? 0).toString() };
    };

    const data: CityAdminDashboard = {
      cityName: ca.assigned_city.name,
      listingsBySubcity: listingGroups
        .map((g) => ({ sub_city: nameById.get(g.sub_city_id) ?? '—', count: g._count._all }))
        .sort((a, b) => b.count - a.count),
      requirementsByStatus: OPEN_STATUSES.map((status) => ({
        status,
        count: requirementGroups.find((g) => g.status === status)?._count._all ?? 0,
      })),
      dealsClosedThisWeek: dealsWeek,
      dealsClosedThisMonth: dealsMonth,
      commissionsPayable: { broker: payoutFor('broker'), subcity: payoutFor('subcity_admin') },
      blockedUsers: [
        ...blockedSubAdmins.map((b) => ({ id: b.id, full_name: b.profile.full_name, role: 'subcity_admin', blocked_at: b.blocked_at, block_reason: b.block_reason })),
        ...blockedBrokers.map((b) => ({ id: b.id, full_name: b.profile.full_name, role: 'local_broker', blocked_at: b.blocked_at, block_reason: b.block_reason })),
      ],
      alerts: { dealsPendingOverSla, showingsTodayNotStarted, requirementsNeedReassignment },
    };

    return { data, error: null };
  } catch (e: any) {
    console.error('[getCityAdminDashboard]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
