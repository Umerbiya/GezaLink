'use server';
import { err, appError } from './errors';

import { prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { isStaffRole } from '@Gezalink/core-sdk/roles';

// permissions: n/a — read-only console counts; the three staff roles see the whole platform (no geographic scope in v2)
export async function getDashboardMetrics() {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || !isStaffRole(actor.role)) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const [activeListings, pendingReview, pendingVerifications] = await Promise.all([
      prisma.listing.count({ where: { status: 'active', deleted_at: null } }),
      prisma.listing.count({ where: { status: 'pending_review', deleted_at: null } }),
      prisma.verification.count({ where: { status: 'submitted' } }),
    ]);

    return { data: { activeListings, pendingReview, pendingVerifications }, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ============================================================================
// PLATFORM DASHBOARD (listings by sub-city and suspended accounts)
// ============================================================================

export interface PlatformDashboard {
  listingsBySubcity: { sub_city: string; count: number }[];
  suspendedUsers: { id: string; full_name: string; role: string; updated_at: Date }[];
}

// permissions: n/a — read-only console aggregates, same staff gate as getDashboardMetrics
export async function getPlatformDashboard() {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || !isStaffRole(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const [listingGroups, subs, suspended] = await Promise.all([
      prisma.listing.groupBy({ by: ['sub_city_id'], where: { status: 'active', deleted_at: null }, _count: { _all: true } }),
      prisma.subCity.findMany({ select: { id: true, name: true } }),
      prisma.profile.findMany({
        where: { status: 'suspended' },
        orderBy: { updated_at: 'desc' },
        take: 20,
        select: { id: true, full_name: true, role: true, updated_at: true },
      }),
    ]);
    const nameById = new Map(subs.map((s) => [s.id, s.name]));

    const data: PlatformDashboard = {
      listingsBySubcity: listingGroups
        .map((g) => ({ sub_city: nameById.get(g.sub_city_id) ?? '—', count: g._count._all }))
        .sort((a, b) => b.count - a.count),
      suspendedUsers: suspended,
    };

    return { data, error: null };
  } catch (e: unknown) {
    console.error('[getPlatformDashboard]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
