'use server';

import { prisma } from '@kiraylink/database';
import { getServerSession } from '../auth';
import { dispatchNotification } from '../notifications';

export type Result<T = void> = { data?: T; error?: string };

export type RequestShowingInput = {
  listing_id: string;
  scheduled_at: Date | string;
  tenant_note?: string;
};

async function assertTenantSession() {
  const { data: { user }, error } = await getServerSession();
  if (error || !user) return { user: null, error: 'UNAUTHENTICATED' as const };

  const profile = await prisma.profile.findUnique({
    where: { id: user.id },
  });
  if (!profile || profile.role !== 'tenant') {
    return { user: null, error: 'UNAUTHORIZED' as const };
  }

  return { user, profile, error: null };
}

export async function requestShowing(input: RequestShowingInput): Promise<Result> {
  const { user, error } = await assertTenantSession();
  if (error || !user) return { error };

  try {
    const listing = await prisma.listing.findUnique({
      where: { id: input.listing_id },
      include: { sub_city: true }
    });

    if (!listing) return { error: 'NOT_FOUND' };
    if (listing.status !== 'active') return { error: 'LISTING_NOT_ACTIVE' };

    const config = await prisma.systemConfiguration.findUnique({
      where: { id: 'GLOBAL_SETTINGS' }
    });
    
    // Check threshold for Lead requirement
    let leadId = null;
    const threshold = config?.anti_leakage_threshold_etb ? Number(config.anti_leakage_threshold_etb) : 20000;

    if (Number(listing.price) >= threshold) {
      const existingLead = await prisma.lead.findFirst({
        where: { listing_id: listing.id, authenticated_prospect_id: user.id },
        orderBy: { created_at: 'desc' },
      });
      if (!existingLead) {
        return { error: 'LEAD_REQUIRED' };
      }
      leadId = existingLead.id;
    }

    // Check duplicate active showing
    const existingShowing = await prisma.showingRequest.findFirst({
      where: {
        listing_id: listing.id,
        client_id: user.id,
        status: { in: ['requested', 'dispatched', 'confirmed'] }
      }
    });

    if (existingShowing) return { error: 'DUPLICATE_SHOWING' };

    await prisma.$transaction(async (tx) => {
      const showing = await tx.showingRequest.create({
        data: {
          listing_id: listing.id,
          client_id: user.id,
          status: 'requested',
          scheduled_at: new Date(input.scheduled_at),
          tenant_note: input.tenant_note,
          lead_id: leadId,
        }
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'showing_request',
          entity_id: showing.id,
          actor_id: user.id,
          note: 'requested',
        }
      });
    });

    // Notify SubCity Admin
    const admin = await prisma.subCityAdminProfile.findFirst({
      where: { assigned_sub_city_id: listing.sub_city_id, is_active: true },
    });

    if (admin) {
      await dispatchNotification({
        channel: 'in_app',
        template: 'showing_requested', // Assuming registered in registry
        recipient: '',
        recipient_id: admin.id,
        entity_type: 'showing_request',
        entity_id: input.listing_id,
        vars: { listing_title: listing.title },
      }).catch(console.error);
    }

    return { data: undefined };
  } catch (err) {
    console.error('requestShowing error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function cancelShowing(showingId: string): Promise<Result> {
  const { user, error } = await assertTenantSession();
  if (error || !user) return { error };

  try {
    const showing = await prisma.showingRequest.findUnique({
      where: { id: showingId },
    });

    if (!showing) return { error: 'NOT_FOUND' };
    if (showing.client_id !== user.id) return { error: 'UNAUTHORIZED' };
    if (!['requested', 'dispatched'].includes(showing.status)) return { error: 'INVALID_STATUS' };

    await prisma.$transaction([
      prisma.showingRequest.update({
        where: { id: showingId },
        data: { status: 'cancelled' }
      }),
      prisma.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'showing_request',
          entity_id: showingId,
          actor_id: user.id,
          note: 'cancelled_by_tenant',
        }
      })
    ]);

    return { data: undefined };
  } catch (err) {
    console.error('cancelShowing error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function getTenantShowings(): Promise<Result<any[]>> {
  const { user, error } = await assertTenantSession();
  if (error || !user) return { error };

  try {
    const showings = await prisma.showingRequest.findMany({
      where: { client_id: user.id },
      include: {
        listing: { select: { title: true } },
        assigned_subcity_admin: {
          select: { 
            subcity_phone_number: true,
            profile: { select: { phone_number: true } }
          }
        }
      },
      orderBy: { created_at: 'desc' }
    });

    return { data: showings as any[] };
  } catch (err) {
    console.error('getTenantShowings error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function getShowingEligibility(listingId: string): Promise<{
  eligible: boolean;
  reason?: 'UNAUTHENTICATED' | 'LISTING_NOT_ACTIVE' | 'LEAD_REQUIRED' | 'DUPLICATE_SHOWING' | 'INTERNAL_ERROR';
}> {
  const { user, error } = await assertTenantSession();
  if (error || !user) return { eligible: false, reason: 'UNAUTHENTICATED' };

  try {
    const listing = await prisma.listing.findUnique({
      where: { id: listingId },
    });

    if (!listing || listing.status !== 'active') {
      return { eligible: false, reason: 'LISTING_NOT_ACTIVE' };
    }

    const existingShowing = await prisma.showingRequest.findFirst({
      where: {
        listing_id: listingId,
        client_id: user.id,
        status: { in: ['requested', 'dispatched', 'confirmed'] }
      }
    });

    if (existingShowing) return { eligible: false, reason: 'DUPLICATE_SHOWING' };

    const config = await prisma.systemConfiguration.findUnique({
      where: { id: 'GLOBAL_SETTINGS' }
    });
    const threshold = config?.anti_leakage_threshold_etb ? Number(config.anti_leakage_threshold_etb) : 20000;

    if (Number(listing.price) >= threshold) {
      const existingLead = await prisma.lead.findFirst({
        where: { listing_id: listingId, authenticated_prospect_id: user.id },
      });
      if (!existingLead) return { eligible: false, reason: 'LEAD_REQUIRED' };
    }

    return { eligible: true };
  } catch (err) {
    console.error('getShowingEligibility error:', err);
    return { eligible: false, reason: 'INTERNAL_ERROR' };
  }
}
