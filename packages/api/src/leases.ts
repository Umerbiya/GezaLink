'use server';
import { err, appError } from './errors';

import { prisma } from '@kiraylink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';

export async function getLeaseContracts(filters?: { status?: string }) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    let whereClause: any = {};
    if (filters?.status && filters.status !== '__all__') {
      whereClause.renewal_status = filters.status;
    }

    if (actor.role === 'subcity_admin') {
      const adminProfile = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
      if (adminProfile) {
        whereClause.listing = { sub_city_id: adminProfile.assigned_sub_city_id };
      }
    } else if (actor.role === 'city_admin') {
      const cityAdmin = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
      if (cityAdmin) {
        const subcities = await prisma.subCity.findMany({ where: { city_id: cityAdmin.assigned_city_id } });
        const subcityIds = subcities.map(sc => sc.id);
        whereClause.listing = { sub_city_id: { in: subcityIds } };
      }
    } else if (actor.role !== 'super_admin') {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const leases = await prisma.leaseContract.findMany({
      where: whereClause,
      include: {
        listing: { select: { title: true, sub_city: { select: { name: true } } } },
        closing_subcity_admin: { select: { profile: { select: { full_name: true } } } },
      },
      orderBy: { renewal_due_at: 'asc' }
    });

    return { data: leases, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getLeaseDetail(leaseId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const lease = await prisma.leaseContract.findUnique({
      where: { id: leaseId },
      include: {
        listing: { select: { id: true, title: true, price: true, sub_city: { select: { name: true } } } },
        legal_documents: true,
      }
    });

    if (!lease) return { data: null, error: appError('NOT_FOUND', 'Lease not found') };

    const auditLogs = await prisma.auditLog.findMany({
      where: {
        entity_type: 'lease_contract',
        entity_id: leaseId,
      },
      orderBy: { created_at: 'desc' },
      take: 20
    });

    // We can also fetch the tenant name via the showing requests for this listing
    // A bit hacky but we don't have a direct relation from LeaseContract to Lead.
    // The prompt says "tenant name (from Lead)". A Lead is stored as showingRequest.client.
    const showing = await prisma.showingRequest.findFirst({
      where: {
        listing_id: lease.listing_id,
        status: 'completed'
      },
      include: {
        client: { select: { full_name: true, phone_number: true } }
      },
      orderBy: { created_at: 'desc' }
    });

    return { data: { ...lease, logs: auditLogs, tenant: showing?.client }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function renewLease(leaseId: string, newLeaseStart: Date, newLeaseEnd: Date) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    await prisma.$transaction(async (tx) => {
      const lease = await tx.leaseContract.findUnique({ where: { id: leaseId } });
      if (!lease) throw new Error('Lease not found');
      
      // Mark current as renewed
      await tx.leaseContract.update({
        where: { id: leaseId },
        data: {
          renewal_status: 'renewed',
        }
      });

      // Create new lease
      const renewalDueAt = new Date(newLeaseEnd.getTime() - 60 * 24 * 60 * 60 * 1000);
      const newLease = await tx.leaseContract.create({
        data: {
          listing_id: lease.listing_id,
          closing_subcity_admin_id: lease.closing_subcity_admin_id,
          lease_start: newLeaseStart,
          lease_end: newLeaseEnd,
          renewal_due_at: renewalDueAt,
          renewal_status: 'upcoming'
        }
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'lease_contract',
          entity_id: leaseId,
          actor_id: actor.id,
          new_value: { status: 'renewed', next_lease_id: newLease.id } as any,
          note: 'Lease renewed for new term'
        }
      });

      const adminProfile = await tx.profile.findUnique({ where: { id: actor.id } });
      if (adminProfile) {
        await tx.notificationLog.create({
          data: {
            recipient: adminProfile.phone_number,
            channel: 'in_app',
            template: 'renewal_reminder',
            status: 'queued',
            payload: { leaseId: newLease.id } as any
          }
        });
      }
    });

    revalidatePath('/dashboard/lease-contracts');
    revalidatePath(`/dashboard/lease-contracts/${leaseId}`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function executeRenewalCron() {
  try {
    // 1. Notify at renewal_due_at
    const notified = await prisma.$executeRaw`
      UPDATE lease_contracts
      SET renewal_status = 'notified', renewal_notified_at = now()
      WHERE renewal_due_at <= now()
        AND renewal_status = 'upcoming';
    `;

    // 2. Mark lapsed
    const lapsed = await prisma.$executeRaw`
      UPDATE lease_contracts
      SET renewal_status = 'lapsed'
      WHERE lease_end < now()
        AND renewal_status NOT IN ('renewed', 'lapsed');
    `;

    return { data: { success: true, notifiedCount: notified, lapsedCount: lapsed }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
