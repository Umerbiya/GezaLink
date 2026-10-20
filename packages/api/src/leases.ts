'use server';
import { err, appError } from './errors';

import { prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import { blockedWriteError } from './write-guard';
import { authorizeFor, listingResponderFor } from './domain/authorize';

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
        closed_by: { select: { full_name: true } },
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

    const showing = await prisma.showingRequest.findFirst({
      where: {
        listing_id: lease.listing_id,
        status: 'completed'
      },
      include: {
        customer: { select: { full_name: true, profile: { select: { phone_number: true } } } }
      },
      orderBy: { created_at: 'desc' }
    });

    return { data: { ...lease, logs: auditLogs, tenant: showing?.customer ? { full_name: showing.customer.full_name, phone_number: showing.customer.profile?.phone_number ?? null } : undefined }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function renewLease(leaseId: string, newLeaseStart: Date, newLeaseEnd: Date) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const { data: me } = await getMyProfile();
    if (!me) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    // `lease.renew`: the listing's designated closer, its owner or broker, a City Admin or a Super
    // Admin. The facts are loaded first so a stranger learns nothing about whether the lease exists.
    const facts = await prisma.leaseContract.findUnique({
      where: { id: leaseId },
      select: { listing: { select: { id: true, owner_id: true, local_broker_id: true } } },
    });
    const closerRows = facts
      ? await prisma.$queryRaw<{ closer: string | null }[]>`SELECT public._designated_closer(${facts.listing.id}::uuid) AS closer`
      : [];
    const auth = await authorizeFor('lease.renew', {
      listingResponderId: listingResponderFor(me.id, facts?.listing),
      designatedCloserId: closerRows[0]?.closer ?? null,
    });
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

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
          // transaction_id is per deal (UNIQUE), so a renewal carries the tenant and closer, not the deal.
          customer_id: lease.customer_id,
          closed_by_id: lease.closed_by_id,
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
      if (adminProfile?.phone_number) {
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

    revalidatePath('/admin/lease-contracts');
    revalidatePath(`/admin/lease-contracts/${leaseId}`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// NOTE: The lease-renewal cron lives in `cron/lease-renewal.ts`
// (`processLeaseRenewalCron`), wired to `api/cron/lease-renewal`. It performs the
// upcoming → notified notify pass AND the → lapsed transition. A previous
// duplicate `executeRenewalCron` here was never scheduled and has been removed to
// avoid two competing implementations drifting apart.
