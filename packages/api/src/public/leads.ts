'use server';

import { prisma, Prisma } from '@kiraylink/database';
import { getServerSession } from '../auth';
import { Decimal } from 'decimal.js';
import { dispatchNotification } from '../notifications';
import { sanitizeText } from '../sanitize';
import { checkRateLimit, getLeadSubmitLimit } from './rate-limit';
import { logger } from '../logger';
import * as Sentry from '@sentry/nextjs';

export type Result<T> = { data?: T; error?: string };

// ============================================================================
// ETHIOPIAN PHONE VALIDATOR
// Accepts: +251XXXXXXXXX  or  09XXXXXXXX  or  07XXXXXXXX
// ============================================================================
function isValidEthiopianPhone(phone: string): boolean {
  return /^(\+251|0)[97]\d{8}$/.test(phone.trim());
}

// ============================================================================
// SUBMIT LEAD
// Supports both authenticated tenants and unauthenticated guests.
//
// Guest flow:
//   - prospect_name and prospect_contact are collected from the form
//   - no session required
//   - if a session IS present, we overlay the profile data as the canonical source
//
// On success returns: subcity_whatsapp, subcity_telegram
// and transitions Lead.status from 'new' → 'unlocked'.
// ============================================================================
export async function submitLead(input: {
  listingId: string;
  message: string;
  tcAccepted: boolean;
  // Guest-provided fields (required when not authenticated)
  prospectName?: string;
  prospectContact?: string;
  prospectEmail?: string;
  allowDirectCall?: boolean;
  /** Honeypot — must be empty. Bots that auto-fill forms will be silently rejected. */
  website?: string;
}): Promise<Result<{
  leadId: string;
  subcity_whatsapp: string;
  subcity_telegram: string | null;
  isGuest: boolean;
}>> {
  const startTime = Date.now();

  return Sentry.startSpan({ name: 'submitLead', op: 'function' }, async () => {
    // ── Honeypot ──────────────────────────────────────────────────────────────
    if (input.website) {
      return { data: { leadId: 'bot', subcity_whatsapp: '#', subcity_telegram: null, isGuest: false } };
    }

    if (!input.tcAccepted) return { error: 'TC_NOT_ACCEPTED' };

    // ── Per-IP rate limit (§6.2) ─────────────────────────────────────────────
    // 5 submissions per IP per hour, independent of per-phone velocity check below.
    try {
      await checkRateLimit(getLeadSubmitLimit());
    } catch {
      return { error: 'LEAD_VELOCITY_EXCEEDED' };
    }

    // ── Session resolution ────────────────────────────────────────────────────
    const { data: { user } } = await getServerSession();
    const isAuthenticated = !!user;

    // ── Resolve prospect identity ─────────────────────────────────────────────
    let prospectName: string;
    let prospectContact: string;
    let prospectEmail: string | null = null;
    let authenticatedProspectId: string | null = null;

    if (isAuthenticated) {
      // Authenticated: pull name + phone from verified profile
      const profile = await prisma.profile.findUnique({ where: { id: user!.id } });
      if (!profile) return { error: 'PROFILE_NOT_FOUND' };
      if (profile.role !== 'tenant') return { error: 'ROLE_NOT_ALLOWED' };
      if (!profile.phone_number) return { error: 'PROFILE_PHONE_MISSING' };

      prospectName = profile.full_name || 'Tenant';
      prospectContact = profile.phone_number;
      authenticatedProspectId = profile.id;
    } else {
      // Guest: validate form-submitted fields
      const name = input.prospectName?.trim();
      const phone = input.prospectContact?.trim();
      if (!name || name.length < 2) return { error: 'GUEST_NAME_REQUIRED' };
      if (!phone || !isValidEthiopianPhone(phone)) return { error: 'GUEST_PHONE_INVALID' };

      prospectName = name;
      prospectContact = phone;
    }

    // Optional email — accepted from both guests and authenticated users
    const rawEmail = input.prospectEmail?.trim();
    if (rawEmail && rawEmail.length > 0) {
      prospectEmail = rawEmail.toLowerCase();
    }

    // ── Sanitize message ──────────────────────────────────────────────────────
    const sanitizedMessage = sanitizeText(input.message, { maxLength: 1000 });
    if (!sanitizedMessage && input.message) return { error: 'INVALID_INPUT' };

    // ── Fetch listing + config in parallel ───────────────────────────────────
    const [listing, config] = await Promise.all([
      prisma.listing.findUnique({
        where: { id: input.listingId, status: 'active', is_public: true, deleted_at: null },
        include: { sub_city: true },
      }),
      prisma.systemConfiguration.findUnique({
        where: { id: 'GLOBAL_SETTINGS' },
        select: { anti_leakage_threshold_etb: true },
      }),
    ]);

    if (!listing || !config) return { error: 'LISTING_NOT_FOUND' };

    const isAboveThreshold = new Decimal(listing.price.toString()).gte(config.anti_leakage_threshold_etb);
    if (!isAboveThreshold) return { error: 'BELOW_THRESHOLD' };

    // ── Velocity guard (anti-spam) ────────────────────────────────────────────
    const recentLeadCount = await prisma.lead.count({
      where: {
        prospect_contact: prospectContact,
        created_at: { gt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      },
    });
    if (recentLeadCount >= 3) return { error: 'LEAD_VELOCITY_EXCEEDED' };

    // ── Resolve SubCity Admin ─────────────────────────────────────────────────
    const assignedAdmin = await prisma.subCityAdminProfile.findFirst({
      where: { assigned_sub_city_id: listing.sub_city_id, is_active: true },
      orderBy: { created_at: 'asc' },
      select: { id: true, subcity_phone_number: true },
    });

    if (!assignedAdmin) return { error: 'NO_ACTIVE_ADMIN_FOR_SUBCITY' };
    if (!assignedAdmin.subcity_phone_number) return { error: 'ADMIN_PHONE_NOT_CONFIGURED' };

    try {
      // ── Persist lead + audit log in a single transaction ──────────────────
      const [lead] = await prisma.$transaction([
        prisma.lead.create({
          data: {
            listing_id: input.listingId,
            prospect_name: prospectName,
            prospect_contact: prospectContact,
            prospect_email: prospectEmail,
            allow_direct_call: input.allowDirectCall ?? false,
            message: sanitizedMessage.trim().slice(0, 1000),
            authenticated_prospect_id: authenticatedProspectId,
            assigned_subcity_admin_id: assignedAdmin.id,
            tc_accepted_at: new Date(),
            sla_due_at: new Date(Date.now() + 2 * 60 * 60 * 1000),
            // Start as 'new'; transitioned to 'unlocked' below after links are revealed
            status: 'new',
          },
        }),
        prisma.auditLog.create({
          data: {
            action: 'lead_generated',
            entity_type: 'lead',
            entity_id: 'pending',
            actor_id: authenticatedProspectId ?? undefined,
          },
        }),
      ]);

      // Patch audit log with the real lead ID (two-step because we need the lead PK)
      await prisma.auditLog.updateMany({
        where: { action: 'lead_generated', entity_id: 'pending', actor_id: authenticatedProspectId ?? undefined },
        data: { entity_id: lead.id },
      });

      // ── Transition status: new → unlocked ────────────────────────────────
      // The contact links are about to be returned to the client, so the lead
      // is considered "unlocked" from this point forward.
      await prisma.lead.update({
        where: { id: lead.id },
        data: { status: 'unlocked', unlocked_at: new Date() },
      });

      // ── Fire-and-forget in-app notification to SubCity Admin ─────────────
      try {
        await dispatchNotification({
          channel: 'in_app',
          template: 'lead_assigned',
          recipient: '',
          recipient_id: assignedAdmin.id,
          entity_type: 'lead',
          entity_id: lead.id,
          vars: {
            listing_title: listing.title,
            prospect_name: prospectName,
            allow_direct_call: String(input.allowDirectCall ?? false),
          },
        });
      } catch (notifErr: any) {
        logger.warn({ action: 'submitLead', error_type: notifErr.name }, 'Failed to queue lead notification');
      }

      // ── Build contact links ───────────────────────────────────────────────
      const phone = assignedAdmin.subcity_phone_number.replace(/^\+/, '');

      logger.info({
        action: 'submitLead',
        duration_ms: Date.now() - startTime,
        success: true,
        listing_id: listing.id,
        is_guest: !isAuthenticated,
        allow_direct_call: input.allowDirectCall ?? false,
      });

      return {
        data: {
          leadId: lead.id,
          subcity_whatsapp: `https://wa.me/${phone}?text=${encodeURIComponent(`I'm interested in: ${listing.title}`)}`,
          subcity_telegram: `https://t.me/+${phone}`,
          isGuest: !isAuthenticated,
        },
      };
    } catch (err: any) {
      if (err.code === 'P2002') {
        return { error: 'LEAD_ALREADY_EXISTS' };
      }
      logger.error({ action: 'submitLead', error_type: err.name, stack_truncated: err.stack?.slice(0, 500) });
      Sentry.captureException(err);
      return { error: 'INTERNAL_SERVER_ERROR' };
    }
  });
}

// ============================================================================
// RE-UNLOCK CONTACT LINKS (returning authenticated user)
// ============================================================================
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
