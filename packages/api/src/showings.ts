'use server';
import { err, appError } from './errors';

import { prisma, Prisma } from '@kiraylink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';

export async function getShowings(filters?: { status?: string }) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    let where: any = {};
    if (actor.role === 'subcity_admin') {
      const adminProfile = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
      if (adminProfile) {
        where.listing = { sub_city_id: adminProfile.assigned_sub_city_id };
      }
    } else if (actor.role !== 'city_admin' && actor.role !== 'super_admin') {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    if (filters?.status && filters.status !== '__all__') {
      where.status = filters.status;
    }

    const showings = await prisma.showingRequest.findMany({
      where,
      include: {
        listing: { select: { title: true, price: true, sub_city: { select: { name: true } } } },
        client: { select: { full_name: true, phone_number: true } },
        assigned_subcity_admin: { select: { profile: { select: { full_name: true } } } },
      },
      orderBy: { created_at: 'desc' }
    });

    const serialized = showings.map((s) => ({
      ...s,
      listing: {
        ...s.listing,
        price: s.listing.price.toString(),
      }
    }));

    return { data: serialized, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getShowingDetail(showingId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const showing = await prisma.showingRequest.findUnique({
      where: { id: showingId },
      include: {
        listing: { select: { title: true, price: true, sub_city: { select: { name: true, city: { select: { name: true } } } }, owner: { select: { full_name: true, phone_number: true } } } },
        client: { select: { full_name: true, phone_number: true } },
        assigned_subcity_admin: { select: { profile: { select: { full_name: true } } } },
      }
    });

    if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing not found.') };

    const serialized = {
      ...showing,
      listing: {
        ...showing.listing,
        price: showing.listing.price.toString(),
      }
    };

    return { data: serialized, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function dispatchShowing(showingId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const showing = await prisma.showingRequest.findUnique({ 
      where: { id: showingId },
      include: { client: { select: { phone_number: true } } }
    });
    if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing not found') };

    if (showing.status !== 'requested') {
      return { data: null, error: appError('VALIDATION_ERROR', 'Only requested showings can be dispatched') };
    }

    if (showing.commission_claim_sent_at) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Commission claim already sent') };
    }

    const assignedId = actor.role === 'subcity_admin' ? actor.id : showing.assigned_subcity_admin_id;

    await prisma.$transaction(async (tx) => {
      await tx.showingRequest.update({
        where: { id: showingId },
        data: {
          status: 'dispatched',
          assigned_subcity_admin_id: assignedId,
          commission_claim_sent_at: new Date(),
        }
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'showing_request',
          entity_id: showingId,
          actor_id: actor.id,
          old_value: { status: showing.status } as any,
          new_value: { status: 'dispatched' } as any,
        }
      });

      await tx.notificationLog.create({
        data: {
          recipient: showing.client.phone_number,
          channel: 'in_app',
          template: 'showing_commission_claim',
          status: 'queued',
          payload: { showingId } as any
        }
      });
    });

    revalidatePath('/dashboard/showings');
    revalidatePath(`/dashboard/showings/${showingId}`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function confirmShowing(showingId: string, party: 'owner' | 'client') {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const showing = await prisma.showingRequest.findUnique({ where: { id: showingId } });
    if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing not found') };
    if (showing.status !== 'dispatched') return { data: null, error: appError('VALIDATION_ERROR', 'Showing must be dispatched to confirm') };

    const updateData: any = {};
    if (party === 'owner') updateData.owner_confirmed = true;
    if (party === 'client') {
      updateData.client_confirmed = true;
      updateData.last_client_interaction_at = new Date();
    }

    const willBeConfirmed = (party === 'owner' ? showing.client_confirmed : showing.owner_confirmed) && true;
    if (willBeConfirmed) updateData.status = 'confirmed';

    await prisma.$transaction(async (tx) => {
      await tx.showingRequest.update({
        where: { id: showingId },
        data: updateData
      });

      if (willBeConfirmed) {
        await tx.auditLog.create({
          data: {
            action: 'status_change',
            entity_type: 'showing_request',
            entity_id: showingId,
            actor_id: actor.id,
            old_value: { status: 'dispatched' } as any,
            new_value: { status: 'confirmed' } as any,
          }
        });
      }
    });

    revalidatePath('/dashboard/showings');
    revalidatePath(`/dashboard/showings/${showingId}`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function completeShowing(showingId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const showing = await prisma.showingRequest.findUnique({ where: { id: showingId } });
    if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing not found') };
    if (showing.status !== 'confirmed') return { data: null, error: appError('VALIDATION_ERROR', 'Showing must be confirmed to complete') };

    await prisma.$transaction(async (tx) => {
      await tx.showingRequest.update({
        where: { id: showingId },
        data: { status: 'completed' }
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'showing_request',
          entity_id: showingId,
          actor_id: actor.id,
          old_value: { status: showing.status } as any,
          new_value: { status: 'completed' } as any,
        }
      });
    });

    revalidatePath('/dashboard/showings');
    revalidatePath(`/dashboard/showings/${showingId}`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function cancelShowing(showingId: string, note?: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const showing = await prisma.showingRequest.findUnique({ where: { id: showingId } });
    if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing not found') };

    await prisma.$transaction(async (tx) => {
      await tx.showingRequest.update({
        where: { id: showingId },
        data: { status: 'cancelled' }
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'showing_request',
          entity_id: showingId,
          actor_id: actor.id,
          old_value: { status: showing.status } as any,
          new_value: { status: 'cancelled' } as any,
          note: note ? `Cancelled: ${note}` : 'Cancelled',
        }
      });
    });

    revalidatePath('/dashboard/showings');
    revalidatePath(`/dashboard/showings/${showingId}`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function flagBypass(showingId: string, note: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    if (!note?.trim()) return { data: null, error: appError('VALIDATION_ERROR', 'Bypass note is required') };

    const showing = await prisma.showingRequest.findUnique({ 
      where: { id: showingId },
      include: { listing: true }
    });
    if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing not found') };

    const sysConfig = await prisma.systemConfiguration.findUnique({ where: { id: 'GLOBAL_SETTINGS' } });
    const threshold = sysConfig?.anti_leakage_threshold_etb || 0;
    const platformCommissionRate = sysConfig ? new Prisma.Decimal(sysConfig.company_commission_percentage.toString()).dividedBy(100) : new Prisma.Decimal('0.20');

    await prisma.$transaction(async (tx) => {
      await tx.showingRequest.update({
        where: { id: showingId },
        data: { 
          status: 'bypassed',
          is_suspicious_bypass: true,
          bypass_note: note,
        }
      });

      await tx.auditLog.create({
        data: {
          action: 'bypass_flagged',
          entity_type: 'showing_request',
          entity_id: showingId,
          actor_id: actor.id,
          note: `Bypass flagged: ${note}`,
        }
      });

      if (new Prisma.Decimal(showing.listing.price.toString()).greaterThanOrEqualTo(new Prisma.Decimal(threshold.toString()))) {
        const frozenAmount = new Prisma.Decimal(showing.listing.price.toString()).times(platformCommissionRate);
        const dispute = await tx.dispute.create({
          data: {
            showing_request_id: showingId,
            frozen_amount: frozenAmount,
            reason: `Automatic dispute created due to bypass flag. Note: ${note}`,
            status: 'pending'
          }
        });

        await tx.auditLog.create({
          data: {
            action: 'status_change',
            entity_type: 'dispute',
            entity_id: dispute.id,
            actor_id: actor.id,
            note: 'Dispute auto-created from bypass',
          }
        });

        await tx.transactionLedgerEntry.create({
          data: {
            transaction_id: showing.listing_transaction_id || undefined,
            recipient_id: showing.client_id,
            amount: frozenAmount,
            entry_type: 'dispute_hold',
            note: `Funds frozen for bypass dispute on showing ${showingId}`,
          }
        });
      }
    });

    revalidatePath('/dashboard/showings');
    revalidatePath(`/dashboard/showings/${showingId}`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getCompletedShowings(listingId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const showings = await prisma.showingRequest.findMany({
      where: {
        listing_id: listingId,
        status: 'completed',
        listing_transaction_id: null,
      },
      include: {
        client: { select: { full_name: true } },
      },
      orderBy: { created_at: 'desc' }
    });

    return { data: showings, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
