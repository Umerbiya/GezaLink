'use server';
import { err, appError } from './errors';

import { prisma, AssignmentStatus } from '@Gezalink/database';
import { getMyProfile } from './profile';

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

    const [activeListings, pendingVerifications] = await Promise.all([
      // Active listings
      prisma.listing.count({
        where: { ...listingWhere, status: 'active' }
      }),
      // Pending verifications — OwnershipVerification has no sub_city_id column;
      // scope through its listing relation instead.
      prisma.ownershipVerification.count({
        where: { listing: { ...listingWhere }, status: 'pending' }
      }),
    ]);

    return {
      data: {
        activeListings,
        pendingVerifications,
      },
      error: null
    };
  } catch (e: unknown) {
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
  blockedUsers: { id: string; full_name: string; role: string; blocked_at: Date | null; block_reason: string | null }[];
}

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

    const [listingGroups, blockedStaff] = await Promise.all([
      prisma.listing.groupBy({ by: ['sub_city_id'], where: { ...listingScope, status: 'active' }, _count: { _all: true } }),
      // Blocked staff come from staff_assignments (P2.4), which carries the sub-city and the block metadata.
      prisma.staffAssignment.findMany({
        where: { role: { in: ['subcity_admin', 'local_broker'] }, sub_city_id: { in: subcityIds }, status: AssignmentStatus.blocked },
        select: { profile_id: true, role: true, blocked_at: true, block_reason: true, profile: { select: { full_name: true } } },
      }),
    ]);

    const data: CityAdminDashboard = {
      cityName: ca.assigned_city.name,
      listingsBySubcity: listingGroups
        .map((g) => ({ sub_city: nameById.get(g.sub_city_id) ?? '—', count: g._count._all }))
        .sort((a, b) => b.count - a.count),
      blockedUsers: [
        ...blockedStaff.map((b) => ({ id: b.profile_id, full_name: b.profile.full_name, role: b.role, blocked_at: b.blocked_at, block_reason: b.block_reason })),
      ],
    };

    return { data, error: null };
  } catch (e: unknown) {
    console.error('[getCityAdminDashboard]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
