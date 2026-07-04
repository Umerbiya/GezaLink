'use server';
import { err, appError } from './errors';

import { prisma } from '@kiraylink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import { revalidatePublicCache } from './cache-revalidation';
import { PUBLIC_CACHE_TAGS } from './cache-tags';

export async function submitLead(input: {
  listing_id: string;
  prospect_name: string;
  prospect_contact: string;
  message: string;
  tc_accepted_at: Date;
}) {
  try {
    if (!input.tc_accepted_at) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Terms and Conditions must be accepted.') };
    }

    // Velocity Filter
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentLeadsCount = await prisma.lead.count({
      where: {
        prospect_contact: input.prospect_contact,
        created_at: { gte: oneDayAgo }
      }
    });

    if (recentLeadsCount >= 3) {
      return { data: null, error: appError('VALIDATION_ERROR', 'LEAD_VELOCITY_EXCEEDED') };
    }

    const listing = await prisma.listing.findUnique({
      where: { id: input.listing_id },
      select: { sub_city_id: true }
    });

    if (!listing) return { data: null, error: appError('NOT_FOUND', 'Listing not found.') };

    // Find assigned SubCity Admin
    const activeAdmin = await prisma.subCityAdminProfile.findFirst({
      where: { assigned_sub_city_id: listing.sub_city_id, is_active: true }
    });

    if (!activeAdmin) {
      return { data: null, error: appError('VALIDATION_ERROR', 'No active SubCity Admin available for routing.') };
    }

    const slaDueAt = new Date(Date.now() + 2 * 60 * 60 * 1000);

    const lead = await prisma.lead.create({
      data: {
        listing_id: input.listing_id,
        prospect_name: input.prospect_name,
        prospect_contact: input.prospect_contact,
        message: input.message,
        tc_accepted_at: input.tc_accepted_at,
        assigned_subcity_admin_id: activeAdmin.id,
        sla_due_at: slaDueAt,
      }
    });

    await prisma.auditLog.create({
      data: {
        action: 'lead_generated',
        entity_type: 'lead',
        entity_id: lead.id,
        new_value: { listing_id: input.listing_id, prospect_contact: input.prospect_contact } as any,
      }
    });

    return { data: lead, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getLeads(filters?: { status?: string }) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    let where: any = {};
    if (actor.role === 'subcity_admin') {
      where.assigned_subcity_admin_id = actor.id;
    } else if (actor.role !== 'city_admin' && actor.role !== 'super_admin') {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    if (filters?.status && filters.status !== '__all__') {
      where.status = filters.status;
    }

    const leads = await prisma.lead.findMany({
      where,
      include: {
        listing: { select: { title: true, price: true, sub_city: { select: { name: true } } } },
        assigned_subcity_admin: { select: { subcity_phone_number: true, profile: { select: { full_name: true } } } }
      },
      orderBy: { created_at: 'desc' }
    });

    // Serialize Decimal -> string to safely cross the server->client boundary
    const serialized = leads.map((l) => ({
      ...l,
      listing: {
        ...l.listing,
        price: l.listing.price.toString(),
      }
    }));

    return { data: serialized, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getLeadDetail(leadId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const lead = await prisma.lead.findUnique({
      where: { id: leadId },
      include: {
        listing: { select: { title: true, price: true, sub_city: { select: { name: true } } } },
        assigned_subcity_admin: { select: { subcity_phone_number: true, profile: { select: { full_name: true } } } }
      }
    });

    if (!lead) return { data: null, error: appError('NOT_FOUND', 'Lead not found.') };

    if (actor.role === 'subcity_admin' && lead.assigned_subcity_admin_id !== actor.id) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const serialized = {
      ...lead,
      listing: {
        ...lead.listing,
        price: lead.listing.price.toString(),
      }
    };

    return { data: serialized, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function updateLeadStatus(leadId: string, newStatus: 'new' | 'unlocked' | 'contacted' | 'converted' | 'archived') {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const lead = await prisma.lead.findUnique({ where: { id: leadId } });
    if (!lead) return { data: null, error: appError('NOT_FOUND', 'Lead not found') };

    if (actor.role === 'subcity_admin' && lead.assigned_subcity_admin_id !== actor.id) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    let updateData: any = { status: newStatus as any };
    if (newStatus === 'unlocked' && lead.status === 'new') {
      updateData.unlocked_at = new Date();
    }

    await prisma.$transaction(async (tx) => {
      await tx.lead.update({
        where: { id: leadId },
        data: updateData
      });

      if (newStatus === 'unlocked' && lead.status === 'new') {
        await tx.auditLog.create({
          data: {
            action: 'lead_premium_unlocked',
            entity_type: 'lead',
            entity_id: leadId,
            actor_id: actor.id,
          }
        });
      } else {
        await tx.auditLog.create({
          data: {
            action: 'status_change',
            entity_type: 'lead',
            entity_id: leadId,
            actor_id: actor.id,
            old_value: { status: lead.status } as any,
            new_value: { status: newStatus } as any,
          }
        });
      }
    });

    revalidatePath('/dashboard/leads');
    revalidatePath(`/dashboard/leads/${leadId}`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getSystemConfig() {
  try {
    let config = await prisma.systemConfiguration.findUnique({
      where: { id: 'GLOBAL_SETTINGS' }
    });
    if (!config) {
      config = await prisma.systemConfiguration.create({
        data: { id: 'GLOBAL_SETTINGS' }
      });
    }
    // serialize decimal to string
    return {
      data: {
        ...config,
        company_commission_percentage: config.company_commission_percentage.toString(),
        anti_leakage_threshold_etb: config.anti_leakage_threshold_etb.toString()
      },
      error: null
    };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function updateSystemConfig(input: {
  anti_leakage_threshold_etb: string;
  company_commission_percentage: string;
  boost_cap_per_subcity?: number;
}) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || actor.role !== 'super_admin') {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    if (input.boost_cap_per_subcity !== undefined) {
      if (!Number.isInteger(input.boost_cap_per_subcity) || input.boost_cap_per_subcity < 0) {
        return { data: null, error: appError('VALIDATION_ERROR', 'Boost cap must be a non-negative whole number.') };
      }
    }

    const updated = await prisma.systemConfiguration.update({
      where: { id: 'GLOBAL_SETTINGS' },
      data: {
        anti_leakage_threshold_etb: input.anti_leakage_threshold_etb,
        company_commission_percentage: input.company_commission_percentage,
        ...(input.boost_cap_per_subcity !== undefined && {
          boost_cap_per_subcity: input.boost_cap_per_subcity,
        }),
      }
    });

    revalidatePath('/dashboard/system-config');
    // §5.7 — anti-leakage threshold is read by public-web (getSystemConfig).
    await revalidatePublicCache([PUBLIC_CACHE_TAGS.config]);

    return {
      data: {
        ...updated,
        company_commission_percentage: updated.company_commission_percentage.toString(),
        anti_leakage_threshold_etb: updated.anti_leakage_threshold_etb.toString()
      },
      error: null
    };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
