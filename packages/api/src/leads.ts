'use server';
import { err, appError } from './errors';

import { prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { getCurrentSystemConfig } from './system-config-core';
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
    } else if (actor.role === 'city_admin') {
      // §2.6 — city admin only sees leads in their city (denormalized city_id, P0).
      const ca = await prisma.cityAdminProfile.findUnique({
        where: { id: actor.id },
        select: { assigned_city_id: true },
      });
      // No assigned city → match nothing (empty `in`) rather than casting a
      // non-UUID sentinel into the UUID city_id column, which Postgres rejects.
      where.city_id = ca?.assigned_city_id ?? { in: [] as string[] };
    } else if (actor.role === 'call_center_agent') {
      const assignments = await prisma.callCenterAssignment.findMany({
        where: { profile_id: actor.id },
        select: { city_id: true },
      });
      const cityIds = assignments.map(a => a.city_id);
      if (cityIds.length === 0) {
        where.city_id = { in: [] as string[] };
      } else {
        where.city_id = { in: cityIds };
      }
    } else if (actor.role !== 'super_admin') {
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

    // §3 lead priority (Phase 6). A Path-B (`offer`) lead is warm — a number is
    // already agreed and both qualification + availability are implied by
    // acceptance — so it must surface ahead of a cold Path-A (`contact`) lead in
    // the scheduling queue. Mirrors the advisor-queue bucket-rank pattern
    // (offers.ts): a source rank dominates, recency (the DB order) is the
    // within-rank tiebreak. Not a parallel priority system — the same idea.
    const SOURCE_RANK: Record<string, number> = { offer: 0, contact: 1 };
    const ranked = [...leads].sort(
      (a, b) => (SOURCE_RANK[a.source] ?? 1) - (SOURCE_RANK[b.source] ?? 1),
    );

    // Serialize Decimal -> string to safely cross the server->client boundary
    const serialized = ranked.map((l) => ({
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
    } else if (actor.role === 'city_admin') {
      const ca = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
      if (lead.city_id !== ca?.assigned_city_id) {
        return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
      }
    } else if (actor.role === 'call_center_agent') {
      const assignments = await prisma.callCenterAssignment.findMany({
        where: { profile_id: actor.id },
      });
      if (!assignments.some(a => a.city_id === lead.city_id)) {
        return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
      }
    } else if (actor.role !== 'super_admin') {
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
    const config = await getCurrentSystemConfig();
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
  anti_leakage_threshold_etb?: string;
  company_commission_percentage?: string;
  boost_cap_per_subcity?: number;
  call_center_phone?: string | null;
  company_whatsapp?: string | null;
  company_telegram?: string | null;
}) {
  try {
    const { data: actor } = await getMyProfile();
    // Financial/global knobs stay super_admin-only; the call center number may
    // also be set by a City Admin (pr.md Stage 1–2).
    const canEditFinancials = actor?.role === 'super_admin';
    const canEditCallCenter = canEditFinancials || actor?.role === 'city_admin';
    if (!actor || !canEditCallCenter) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const data: {
      anti_leakage_threshold_etb?: string;
      company_commission_percentage?: string;
      boost_cap_per_subcity?: number;
      call_center_phone?: string | null;
      company_whatsapp?: string | null;
      company_telegram?: string | null;
    } = {};

    if (input.call_center_phone !== undefined) {
      const phone = (input.call_center_phone ?? '').trim();
      if (phone !== '' && !/^\+?[0-9][0-9\s-]{6,17}$/.test(phone)) {
        return { data: null, error: appError('VALIDATION_ERROR', 'Enter a valid call center phone number.') };
      }
      data.call_center_phone = phone === '' ? null : phone;
    }

    if (input.company_whatsapp !== undefined) {
      data.company_whatsapp = (input.company_whatsapp ?? '').trim() || null;
    }

    if (input.company_telegram !== undefined) {
      data.company_telegram = (input.company_telegram ?? '').trim() || null;
    }

    // Only a super_admin may change financial / global settings.
    if (canEditFinancials) {
      if (input.anti_leakage_threshold_etb !== undefined) {
        data.anti_leakage_threshold_etb = input.anti_leakage_threshold_etb;
      }
      if (input.company_commission_percentage !== undefined) {
        data.company_commission_percentage = input.company_commission_percentage;
      }
      if (input.boost_cap_per_subcity !== undefined) {
        if (!Number.isInteger(input.boost_cap_per_subcity) || input.boost_cap_per_subcity < 0) {
          return { data: null, error: appError('VALIDATION_ERROR', 'Boost cap must be a non-negative whole number.') };
        }
        data.boost_cap_per_subcity = input.boost_cap_per_subcity;
      }
    }

    // Append-only (§1.3): copy the current version's values and apply the
    // overrides as a NEW row, so the prior settings stay reproducible for any
    // historical calculation that referenced them. Audit-logged.
    const current = await getCurrentSystemConfig();
    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.systemConfiguration.create({
        data: {
          company_commission_percentage: current.company_commission_percentage,
          anti_leakage_threshold_etb: current.anti_leakage_threshold_etb,
          fomo_duration_days: current.fomo_duration_days,
          boost_cap_per_subcity: current.boost_cap_per_subcity,
          call_center_phone: current.call_center_phone,
          company_whatsapp: current.company_whatsapp,
          company_telegram: current.company_telegram,
          contact_attempt_ttl_hours: current.contact_attempt_ttl_hours,
          ...data,
          created_by_id: actor.id,
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'system_configuration',
          entity_id: row.id,
          actor_id: actor.id,
          old_value: {
            anti_leakage_threshold_etb: current.anti_leakage_threshold_etb.toString(),
            company_commission_percentage: current.company_commission_percentage.toString(),
            boost_cap_per_subcity: current.boost_cap_per_subcity,
            call_center_phone: current.call_center_phone,
            company_whatsapp: current.company_whatsapp,
            company_telegram: current.company_telegram,
          },
          new_value: {
            anti_leakage_threshold_etb: row.anti_leakage_threshold_etb.toString(),
            company_commission_percentage: row.company_commission_percentage.toString(),
            boost_cap_per_subcity: row.boost_cap_per_subcity,
            call_center_phone: row.call_center_phone,
            company_whatsapp: row.company_whatsapp,
            company_telegram: row.company_telegram,
          },
          note: 'Updated system configuration (new version)',
        },
      });
      return row;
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
