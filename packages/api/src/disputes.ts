'use server';
import { err, appError } from './errors';

import { prisma, Prisma } from '@kiraylink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import Decimal from 'decimal.js';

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

export async function createDispute(input: {
  showing_request_id: string;
  frozen_amount: Decimal;
  reason: string;
  actor_id: string;
}) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || actor.id !== input.actor_id) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }
    
    if (!['subcity_admin', 'city_admin', 'super_admin'].includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const result = await prisma.$transaction(async (tx) => {
      // Verify no existing Dispute
      const existingDispute = await tx.dispute.findFirst({
        where: { showing_request_id: input.showing_request_id },
      });
      if (existingDispute) {
        throw new Error('A dispute already exists for this showing request');
      }

      // Verify ShowingRequest exists and is not cancelled
      const showing = await tx.showingRequest.findUnique({
        where: { id: input.showing_request_id },
        select: { status: true, listing_transaction_id: true },
      });
      if (!showing) {
        throw new Error('Showing request not found');
      }
      if (showing.status === 'cancelled') {
        throw new Error('Cannot dispute a cancelled showing request');
      }

      // Create Dispute
      const dispute = await tx.dispute.create({
        data: {
          showing_request_id: input.showing_request_id,
          frozen_amount: input.frozen_amount.toFixed(2),
          status: 'pending',
          reason: input.reason,
        },
      });

      // Write TransactionLedgerEntry if listing_transaction_id exists
      if (showing.listing_transaction_id) {
        const transaction = await tx.listingTransaction.findUnique({
          where: { id: showing.listing_transaction_id },
          select: { executed_by_id: true }
        });

        if (transaction) {
          await tx.transactionLedgerEntry.create({
            data: {
              transaction_id: showing.listing_transaction_id,
              recipient_id: transaction.executed_by_id,
              amount: input.frozen_amount.toFixed(2),
              entry_type: 'dispute_hold',
              note: `Dispute hold initiated. Reason: ${input.reason}`,
            },
          });
        }
      }

      // Write AuditLog
      await tx.auditLog.create({
        data: {
          action: 'dispute_initiated',
          entity_type: 'dispute',
          entity_id: dispute.id,
          actor_id: input.actor_id,
          new_value: { frozen_amount: input.frozen_amount.toFixed(2), reason: input.reason } as Prisma.InputJsonValue,
          note: `Dispute initiated by ${actor.role}`,
        },
      });

      return dispute;
    });

    revalidatePath('/dashboard/disputes');
    return { data: result, error: null };
  } catch (e: any) {
    console.error('[createDispute]', e);
    return { data: null, error: appError('INTERNAL', e.message || 'Failed to create dispute') };
  }
}

export async function resolveDispute(disputeId: string, resolution: string, note: string, splits?: { tenant?: number, platform?: number }) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || !['subcity_admin', 'city_admin', 'super_admin'].includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    if (!note?.trim()) return { data: null, error: appError('VALIDATION_ERROR', 'Resolution note is required') };

    await prisma.$transaction(async (tx) => {
      const dispute = await tx.dispute.findUnique({ where: { id: disputeId }, include: { showing_request: { include: { listing: true, client: true } } } });
      if (!dispute) throw new Error('Dispute not found');
      
      if (actor.role === 'subcity_admin') {
        const subcityAdmin = await tx.subCityAdminProfile.findUnique({ where: { id: actor.id } });
        if (!subcityAdmin || dispute.showing_request.listing.sub_city_id !== subcityAdmin.assigned_sub_city_id) {
          throw new Error('Unauthorized: You can only resolve disputes for listings in your assigned sub-city');
        }
      }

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
