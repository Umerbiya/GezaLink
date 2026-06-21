'use server';
import { err, appError } from './errors';

import { prisma } from '@kiraylink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';

export async function getPayouts(filters?: { status?: string }) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    let whereClause: any = {};

    if (filters?.status && filters.status !== '__all__') {
      whereClause.status = filters.status;
    }

    if (actor.role === 'city_admin') {
      const cityAdmin = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
      if (cityAdmin) {
        const subcities = await prisma.subCity.findMany({ where: { city_id: cityAdmin.assigned_city_id } });
        const subcityIds = subcities.map(sc => sc.id);
        
        whereClause.transaction = {
          listing: { sub_city_id: { in: subcityIds } }
        };
      }
    } else if (actor.role !== 'super_admin') {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const payouts = await prisma.payoutRequest.findMany({
      where: whereClause,
      include: {
        payee: { select: { full_name: true, role: true } },
        transaction: { select: { id: true, closing_price: true } },
      },
      orderBy: { created_at: 'desc' }
    });

    const serialized = payouts.map(p => ({
      ...p,
      amount: p.amount.toString(),
      transaction: {
        ...p.transaction,
        closing_price: p.transaction.closing_price.toString(),
      }
    }));

    return { data: serialized, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function approvePayout(payoutIds: string | string[]) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const ids = Array.isArray(payoutIds) ? payoutIds : [payoutIds];

    await prisma.$transaction(async (tx) => {
      for (const id of ids) {
        const payout = await tx.payoutRequest.findUnique({ where: { id } });
        if (!payout) throw new Error(`Payout ${id} not found`);
        if (payout.status !== 'pending') throw new Error(`Payout ${id} is not pending`);
        if (payout.payee_id === actor.id) throw new Error('Cannot approve your own payout');

        await tx.payoutRequest.update({
          where: { id },
          data: {
            status: 'approved',
            resolved_by_id: actor.id,
          }
        });

        await tx.auditLog.create({
          data: {
            action: 'payout_requested',
            entity_type: 'payout_request',
            entity_id: id,
            actor_id: actor.id,
            new_value: { status: 'approved' } as any,
          }
        });
      }
    });

    revalidatePath('/dashboard/payouts');
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function rejectPayout(payoutId: string, reason: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    if (!reason?.trim()) return { data: null, error: appError('VALIDATION_ERROR', 'Rejection reason is required') };

    await prisma.$transaction(async (tx) => {
      const payout = await tx.payoutRequest.findUnique({ where: { id: payoutId }, include: { payee: true } });
      if (!payout) throw new Error(`Payout not found`);
      if (payout.status !== 'pending') throw new Error(`Payout is not pending`);
      if (payout.payee_id === actor.id) throw new Error('Cannot reject your own payout');

      await tx.payoutRequest.update({
        where: { id: payoutId },
        data: {
          status: 'rejected',
          resolved_by_id: actor.id,
          resolved_at: new Date(),
        }
      });

      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'payout_request',
          entity_id: payoutId,
          actor_id: actor.id,
          new_value: { status: 'rejected' } as any,
          note: `Rejected: ${reason}`,
        }
      });

      await tx.notificationLog.create({
        data: {
          recipient: payout.payee.phone_number,
          channel: 'in_app',
          template: 'payout_rejected',
          status: 'queued',
          payload: { payoutId, reason } as any
        }
      });
    });

    revalidatePath('/dashboard/payouts');
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function settlePayout(payoutId: string, bankReferenceId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    if (!bankReferenceId?.trim()) return { data: null, error: appError('VALIDATION_ERROR', 'Bank reference ID is required') };

    await prisma.$transaction(async (tx) => {
      const payout = await tx.payoutRequest.findUnique({ where: { id: payoutId } });
      if (!payout) throw new Error(`Payout not found`);
      if (payout.status !== 'approved') throw new Error(`Payout must be approved before settlement`);

      await tx.payoutRequest.update({
        where: { id: payoutId },
        data: {
          status: 'settled',
          bank_reference_id: bankReferenceId,
          resolved_by_id: actor.id,
          resolved_at: new Date(),
        }
      });

      await tx.transactionLedgerEntry.create({
        data: {
          transaction_id: payout.transaction_id,
          recipient_id: payout.payee_id,
          amount: payout.amount,
          entry_type: 'payout_debit',
          note: `Manual settlement. Ref: ${bankReferenceId}`
        }
      });

      await tx.auditLog.create({
        data: {
          action: 'payout_settled',
          entity_type: 'payout_request',
          entity_id: payoutId,
          actor_id: actor.id,
          new_value: { status: 'settled', bank_reference_id: bankReferenceId } as any,
        }
      });
    });

    revalidatePath('/dashboard/payouts');
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
