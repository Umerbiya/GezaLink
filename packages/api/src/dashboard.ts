'use server';
import { err, appError } from './errors';

import { prisma } from '@kiraylink/database';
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
    }

    const listingWhere = subcityIds.length > 0 ? { sub_city_id: { in: subcityIds } } : {};
    const leadWhere = subcityIds.length > 0 ? { assigned_subcity_admin_id: actor.id } : {};
    const cityWhereForPayouts = actor.role === 'city_admin' ? { transaction: { listing: { sub_city_id: { in: subcityIds } } } } : {};

    const [
      activeListings,
      openLeads,
      pendingVerifications,
      pendingPayouts,
      slaBreachedLeads,
      closedDealsMTD,
      activeDisputes,
      leaseRenewalsDue
    ] = await Promise.all([
      // Active listings
      prisma.listing.count({
        where: { ...listingWhere, status: 'active' }
      }),
      // Open leads
      prisma.lead.count({
        where: { ...leadWhere, status: { in: ['new', 'unlocked'] } }
      }),
      // Pending verifications
      prisma.ownershipVerification.count({
        where: { ...listingWhere, status: 'pending' }
      }),
      // Pending payouts
      ['city_admin', 'super_admin'].includes(actor.role) ? prisma.payoutRequest.count({
        where: { ...cityWhereForPayouts, status: 'pending' }
      }) : Promise.resolve(0),
      // SLA breached leads
      prisma.lead.count({
        where: { ...leadWhere, sla_breached: true }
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
      })
    ]);

    return {
      data: {
        activeListings,
        openLeads,
        pendingVerifications,
        pendingPayouts,
        slaBreachedLeads,
        closedDealsMTD,
        activeDisputes,
        leaseRenewalsDue
      },
      error: null
    };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
