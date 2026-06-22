'use server';

import { prisma, Prisma } from '@kiraylink/database';
import { getServerSession } from '../auth';
import { Decimal } from 'decimal.js';
import { dispatchNotification } from '../notifications';
import { sanitizeText } from '../sanitize';
import { checkRateLimit, getSearchApiLimit } from './rate-limit';
import { logger } from '../logger';
import * as Sentry from '@sentry/nextjs';

export type Result<T> = { data?: T; error?: string };

export async function submitLead(input: {
  listingId: string;
  message: string;
  tcAccepted: boolean;
  /** Honeypot field — must be empty. Bots that auto-fill forms will be silently rejected. */
  website?: string;
}): Promise<Result<{ subcity_whatsapp: string; subcity_telegram: string | null }>> {
  const startTime = Date.now();
  
  return Sentry.startSpan({ name: 'submitLead', op: 'function' }, async () => {
    const { data: { user }, error: sessionError } = await getServerSession();
    if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  // Honeypot: if the hidden field is filled, silently succeed (bot detected)
  if (input.website) {
    return { data: { subcity_whatsapp: '#', subcity_telegram: null } };
  }

  // Sanitize inputs server-side
  const sanitizedMessage = sanitizeText(input.message, { maxLength: 1000 });
  if (!sanitizedMessage && input.message) {
    return { error: 'INVALID_INPUT' };
  }

  const profile = await prisma.profile.findUnique({ where: { id: user.id } });
  if (!profile || profile.role !== 'tenant') return { error: 'ROLE_NOT_ALLOWED' };

  if (!input.tcAccepted) return { error: 'TC_NOT_ACCEPTED' };

  const [listing, config] = await Promise.all([
    prisma.listing.findUnique({
      where: { id: input.listingId, status: 'active', is_public: true, deleted_at: null },
      include: { sub_city: true },
    }),
    prisma.systemConfiguration.findUnique({
      where: { id: 'GLOBAL_SETTINGS' },
      select: { anti_leakage_threshold_etb: true }
    }),
  ]);

  if (!listing || !config) return { error: 'LISTING_NOT_FOUND' };

  const isAboveThreshold = new Decimal(listing.price.toString()).gte(config.anti_leakage_threshold_etb);
  if (!isAboveThreshold) return { error: 'BELOW_THRESHOLD' };

  if (!profile.phone_number) {
    return { error: 'PROFILE_PHONE_MISSING' };
  }

  const recentLeadCount = await prisma.lead.count({
    where: {
      prospect_contact: profile.phone_number,
      created_at: { gt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    },
  });

  if (recentLeadCount >= 3) return { error: 'LEAD_VELOCITY_EXCEEDED' };

  const assignedAdmin = await prisma.subCityAdminProfile.findFirst({
    where: {
      assigned_sub_city_id: listing.sub_city_id,
      is_active: true,
    },
    orderBy: { created_at: 'asc' },
    select: {
      id: true,
      subcity_phone_number: true,
    },
  });

  if (!assignedAdmin) {
    return { error: 'NO_ACTIVE_ADMIN_FOR_SUBCITY' };
  }

  if (!assignedAdmin.subcity_phone_number) {
    return { error: 'ADMIN_PHONE_NOT_CONFIGURED' };
  }

  try {
    const [lead] = await prisma.$transaction([
      prisma.lead.create({
        data: {
          listing_id: input.listingId,
          prospect_name: profile.full_name || 'Tenant',
          prospect_contact: profile.phone_number,
          message: sanitizedMessage.trim().slice(0, 1000),
          authenticated_prospect_id: profile.id,
          assigned_subcity_admin_id: assignedAdmin.id,
          tc_accepted_at: new Date(),
          sla_due_at: new Date(Date.now() + 2 * 60 * 60 * 1000),
          status: 'new',
        },
      }),
      prisma.auditLog.create({
        data: {
          action: 'lead_generated',
          entity_type: 'lead',
          entity_id: 'pending', 
          actor_id: profile.id,
        },
      }),
    ]);

    await prisma.auditLog.updateMany({
      where: {
        action: 'lead_generated',
        entity_id: 'pending',
        actor_id: profile.id,
      },
      data: {
        entity_id: lead.id,
      },
    });

    try {
      await dispatchNotification({
        channel: 'in_app',
        template: 'lead_assigned',
        recipient: '', // in_app doesn't use recipient directly
        recipient_id: assignedAdmin.id,
        entity_type: 'lead',
        entity_id: lead.id,
        vars: {
          listing_title: listing.title,
          prospect_name: profile.full_name || 'Tenant',
        },
      });
      // Telegram notification removed because telegram_chat_id does not exist in schema
    } catch (notifErr: any) {
      logger.warn({ action: 'submitLead', error_type: notifErr.name }, 'Failed to queue lead notification');
    }

    const phone = assignedAdmin.subcity_phone_number.replace(/^\+/, '');
    
    logger.info({ 
      action: 'submitLead', 
      duration_ms: Date.now() - startTime, 
      success: true,
      listing_id: listing.id
    });

    return {
      data: {
        subcity_whatsapp: `https://wa.me/${phone}?text=${encodeURIComponent(`I'm interested in: ${listing.title}`)}`,
        subcity_telegram: `https://t.me/+${phone}`,
      },
    };
  } catch (err: any) {
    if (err.code === 'P2002') { 
      return { error: 'LEAD_ALREADY_EXISTS' };
    }
    logger.error({ 
      action: 'submitLead', 
      error_type: err.name, 
      stack_truncated: err.stack?.slice(0, 500) 
    });
    Sentry.captureException(err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
  });
}

export async function reUnlockContactLinks(listingId: string): Promise<Result<{
  subcity_whatsapp: string;
  subcity_telegram: string | null;
}>> {
  const { data: { user }, error: sessionError } = await getServerSession();
  if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  const lead = await prisma.lead.findFirst({
    where: { listing_id: listingId, authenticated_prospect_id: user.id },
  });
  if (!lead) return { error: 'NO_LEAD_FOUND' };

  const admin = await prisma.subCityAdminProfile.findUnique({
    where: { id: lead.assigned_subcity_admin_id },
    select: { subcity_phone_number: true },
  });
  if (!admin?.subcity_phone_number) return { error: 'ADMIN_PHONE_NOT_CONFIGURED' };

  const listing = await prisma.listing.findUnique({
    where: { id: listingId }, select: { title: true },
  });

  const phone = admin.subcity_phone_number.replace(/^\+/, '');
  return {
    data: {
      subcity_whatsapp: `https://wa.me/${phone}?text=${encodeURIComponent(`I'm interested in: ${listing?.title ?? ''}`)}`,
      subcity_telegram: `https://t.me/+${phone}`,
    },
  };
}
