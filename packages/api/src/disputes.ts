'use server';
import { err, appError } from './errors';

import { prisma } from '@kiraylink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';

export async function getDisputes(filters?: { status?: string }) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || !['city_admin', 'super_admin'].includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    let whereClause: any = {};
    if (filters?.status && filters.status !== '__all__') {
      whereClause.status = filters.status;
    }

    if (actor.role === 'city_admin') {
      const cityAdmin = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
      if (cityAdmin) {
        const subcities = await prisma.subCity.findMany({ where: { city_id: cityAdmin.assigned_city_id } });
        const subcityIds = subcities.map(sc => sc.id);
        whereClause.showing_request = { listing: { sub_city_id: { in: subcityIds } } };
      }
    }

    const disputes = await prisma.dispute.findMany({
      where: whereClause,
      include: {
        showing_request: {
          select: {
            id: true,
            status: true,
            client: { select: { full_name: true } },
            listing: { select: { title: true } }
          }
        }
      },
      orderBy: { created_at: 'desc' }
    });

    const serialized = disputes.map(d => ({
      ...d,
      frozen_amount: d.frozen_amount.toString()
    }));

    return { data: serialized, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getDisputeDetail(disputeId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || !['city_admin', 'super_admin'].includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const dispute = await prisma.dispute.findUnique({
      where: { id: disputeId },
      include: {
        showing_request: {
          include: {
            client: true,
            listing: { include: { sub_city: true, local_broker: true } }
          }
        }
      }
    });

    if (!dispute) return { data: null, error: appError('NOT_FOUND', 'Dispute not found') };

    const logs = await prisma.auditLog.findMany({
      where: {
        entity_type: 'dispute',
        entity_id: disputeId
      },
      orderBy: { created_at: 'desc' }
    });

    const actorIds = Array.from(new Set(logs.map(l => l.actor_id).filter(Boolean))) as string[];
    const actors = await prisma.profile.findMany({
      where: { id: { in: actorIds } },
      select: { id: true, full_name: true }
    });
    const actorMap = Object.fromEntries(actors.map(a => [a.id, a]));

    const serializedLogs = logs.map(log => ({
      ...log,
      actor: log.actor_id ? actorMap[log.actor_id] : { full_name: 'System' }
    }));

    return { 
      data: { 
        ...dispute, 
        frozen_amount: dispute.frozen_amount.toString(), 
        logs: serializedLogs 
      }, 
      error: null 
    };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function resolveDispute(disputeId: string, resolution: string, note: string, splits?: { tenant?: number, platform?: number }) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || !['city_admin', 'super_admin'].includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    if (!note?.trim()) return { data: null, error: appError('VALIDATION_ERROR', 'Resolution note is required') };

    await prisma.$transaction(async (tx) => {
      const dispute = await tx.dispute.findUnique({ where: { id: disputeId }, include: { showing_request: { include: { listing: true, client: true } } } });
      if (!dispute) throw new Error('Dispute not found');
      if (dispute.status !== 'pending') throw new Error('Dispute is already resolved');

      await tx.dispute.update({
        where: { id: disputeId },
        data: {
          status: resolution as any,
          resolution_note: note,
          resolved_by_id: actor.id,
          resolved_at: new Date()
        }
      });

      if (resolution === 'refunded_to_tenant') {
        await tx.transactionLedgerEntry.create({
          data: {
            transaction_id: dispute.showing_request.listing_transaction_id || undefined,
            recipient_id: dispute.showing_request.client_id,
            amount: dispute.frozen_amount,
            entry_type: 'dispute_release',
            note: `Refund to tenant. Dispute ID: ${dispute.id}`,
          }
        });
      } else if (resolution === 'released_to_platform') {
        await tx.transactionLedgerEntry.create({
          data: {
            transaction_id: dispute.showing_request.listing_transaction_id || undefined,
            recipient_id: actor.id,
            amount: dispute.frozen_amount,
            entry_type: 'dispute_release',
            note: `Released to platform. Dispute ID: ${dispute.id}`,
          }
        });
      } else if (resolution === 'split' && splits) {
        if (splits.tenant && splits.tenant > 0) {
          await tx.transactionLedgerEntry.create({
            data: {
              transaction_id: dispute.showing_request.listing_transaction_id || undefined,
              recipient_id: dispute.showing_request.client_id,
              amount: splits.tenant,
              entry_type: 'dispute_release',
              note: `Split refund to tenant. Dispute ID: ${dispute.id}`,
            }
          });
        }
        if (splits.platform && splits.platform > 0) {
          await tx.transactionLedgerEntry.create({
            data: {
              transaction_id: dispute.showing_request.listing_transaction_id || undefined,
              recipient_id: actor.id,
              amount: splits.platform,
              entry_type: 'dispute_release',
              note: `Split release to platform. Dispute ID: ${dispute.id}`,
            }
          });
        }
      }

      await tx.auditLog.create({
        data: {
          action: 'dispute_resolved',
          entity_type: 'dispute',
          entity_id: disputeId,
          actor_id: actor.id,
          note: `Resolved as ${resolution}. Note: ${note}`,
          new_value: { status: resolution, note, splits } as any
        }
      });
    });

    revalidatePath('/dashboard/disputes');
    revalidatePath(`/dashboard/disputes/${disputeId}`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
