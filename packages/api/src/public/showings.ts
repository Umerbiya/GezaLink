'use server';

import { prisma } from '@Gezalink/database';
import { getServerSession } from '../auth';
import { dispatchNotification } from '../notifications';
import { resolveMediaUrl } from '../media-url';

export type Result<T = void> = { data?: T; error?: string };

/**
 * A tenant's showing (property viewing) with the listing summary the appointments
 * UI needs — the web counterpart of the mobile `get_my_appointments` RPC shape
 * (`services/supabase/appointments-repo.ts`). `status` is the raw `ShowingStatus`;
 * the client derives the coarse bucket + "expired" state from it + `scheduled_at`.
 */
export interface TenantShowing {
  id: string;
  status: string;
  scheduled_at: string | null;
  client_confirmed: boolean;
  owner_confirmed: boolean;
  created_at: string;
  listing: {
    id: string;
    title: string;
    price: string;
    purpose: string;
    subcity: string;
    city: string;
    cover_image: string | null;
  };
}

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

    // High-value listings require a Lead before a showing. Uses the frozen
    // is_high_value classification (§0, §1.3) rather than a live price/threshold
    // comparison, so a later threshold change never re-gates an existing listing.
    let leadId = null;
    if (listing.is_high_value) {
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

export async function getTenantShowings(): Promise<Result<TenantShowing[]>> {
  const { user, error } = await assertTenantSession();
  if (error || !user) return { error };

  try {
    const showings = await prisma.showingRequest.findMany({
      where: { client_id: user.id },
      select: {
        id: true,
        status: true,
        scheduled_at: true,
        client_confirmed: true,
        owner_confirmed: true,
        created_at: true,
        listing: {
          select: {
            id: true,
            title: true,
            price: true,
            purpose: true,
            sub_city: { select: { name: true, city: { select: { name: true } } } },
            media: {
              where: { media_type: 'image' }, // cover thumbnail — never a video row
              select: { watermarked_url: true },
              orderBy: { created_at: 'asc' },
              take: 1,
            },
          },
        },
      },
      orderBy: { created_at: 'desc' },
    });

    const data: TenantShowing[] = showings.map((s) => ({
      id: s.id,
      status: s.status,
      scheduled_at: s.scheduled_at?.toISOString() ?? null,
      client_confirmed: s.client_confirmed,
      owner_confirmed: s.owner_confirmed,
      created_at: s.created_at.toISOString(),
      listing: {
        id: s.listing.id,
        title: s.listing.title,
        price: s.listing.price.toString(),
        purpose: s.listing.purpose,
        subcity: s.listing.sub_city.name,
        city: s.listing.sub_city.city.name,
        cover_image: resolveMediaUrl(s.listing.media[0]?.watermarked_url),
      },
    }));

    return { data };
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

    if (listing.is_high_value) {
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
