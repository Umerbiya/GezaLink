'use server';

import { prisma, type Prisma } from '@Gezalink/database';
import { z } from 'zod';
import * as Sentry from '@sentry/nextjs';

import { ok, err, type ServerActionResult } from '../errors';
import { getServerSession } from '../auth';
import { logger } from '../logger';
import { checkRateLimit, getLeadSubmitLimit } from './rate-limit';
import { resolveCustomerIdentity } from '../customer-identity';
import { buildContactKeys } from '../customer-identity-keys';
import {
  requirementFromSearchFilters,
  requirementIsEmpty,
  type PortalSearchFilters,
  type PropertyRequirement,
} from '../find-me-requirement';

/**
 * Find-Me-Property submission — the portal half of Phase 4's intake (third-order
 * review §10, §17 Phase 4; first audit §6/C3).
 *
 * The customer couldn't find it themselves and is asking us to go look. This
 * writes a PropertyRequest: a listing-less standing brief the call center works,
 * with the requirement already extracted into typed columns (see
 * ../find-me-requirement.ts for why extraction happens here and not at queue-read
 * time).
 *
 * Mobile does NOT come through here — marketplace-app talks to Supabase directly
 * and submits via the create_find_me_request RPC. Both write the same columns.
 */

const submitSchema = z.object({
  /** Whatever the client has; shape-tolerant, see requirementFromSearchFilters. */
  filters: z.any().optional(),
  savedSearchId: z.string().uuid().optional().nullable(),
  name: z.string().trim().min(1).max(120).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  whatsapp: z.string().trim().max(40).optional().nullable(),
  telegram: z.string().trim().max(64).optional().nullable(),
  occupantCount: z.number().int().min(1).max(50).optional().nullable(),
  moveInFrom: z.string().trim().max(40).optional().nullable(),
  moveInTo: z.string().trim().max(40).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  deviceId: z.string().trim().max(128).optional().nullable(),
});

export type SubmitFindMeRequestInput = z.input<typeof submitSchema>;

function parseDate(v: string | null | undefined): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Record a find-me brief.
 *
 * Deliberately does NOT degrade to a silent success the way createContactAttempt
 * does. That action can swallow a failure because the tenant is already dialling
 * us and the call still connects; here there is no fallback channel at all, so a
 * customer told "we'll call you" when nothing was stored would simply never hear
 * back. Failures surface.
 */
export async function submitFindMeRequest(
  input: SubmitFindMeRequestInput,
): Promise<ServerActionResult<{ requestId: string; merged: boolean }>> {
  return Sentry.startSpan({ name: 'submitFindMeRequest', op: 'function' }, async () => {
    const parsed = submitSchema.safeParse(input);
    if (!parsed.success) return err('VALIDATION_ERROR', 'Please check the details and try again.');
    const v = parsed.data;

    // A brief nobody can be rung back about is unworkable — this is the one place
    // find-me is stricter than the contact path, which needs no details because
    // the tenant is the one placing the call. Validated through the SAME key
    // builder the identity resolver uses, so "accepted here" and "resolvable into
    // an identity" can never drift apart.
    const contactKeys = buildContactKeys({
      phone: v.phone, whatsapp: v.whatsapp, telegram: v.telegram,
    });
    if (!contactKeys.length) {
      return err('VALIDATION_ERROR', 'Enter a phone, WhatsApp or Telegram contact so we can reach you.');
    }

    const requirement: PropertyRequirement = requirementFromSearchFilters(
      v.filters as PortalSearchFilters | undefined,
    );
    const moveInFrom = parseDate(v.moveInFrom);
    const moveInTo = parseDate(v.moveInTo);
    const notes = v.notes || null;

    // Something to act on: either a filter constraint, or free text, or a
    // move-in/occupancy fact. All three empty is a blank form, not a brief.
    if (requirementIsEmpty(requirement) && !notes && !moveInFrom && !moveInTo && v.occupantCount == null) {
      return err('VALIDATION_ERROR', 'Tell us what you are looking for.');
    }

    try {
      // Same 5/IP/hour envelope as lead submission and createContactAttempt.
      // Fails open when Upstash isn't configured, so local/dev is never blocked.
      try {
        await checkRateLimit(getLeadSubmitLimit());
      } catch {
        return err('VALIDATION_ERROR', 'Too many requests. Please wait a little and try again.');
      }

      // Per-device velocity guard, mirroring createContactAttempt's 10/hour. Lower
      // here (3): a find-me brief is a considered request, not a tap, so a burst is
      // far more likely to be abuse than genuine use.
      if (v.deviceId) {
        const recent = await prisma.propertyRequest.count({
          where: { device_id: v.deviceId, created_at: { gt: new Date(Date.now() - 60 * 60 * 1000) } },
        });
        if (recent >= 3) {
          return err('VALIDATION_ERROR', 'Too many requests. Please wait a little and try again.');
        }
      }

      const { data: { user } } = await getServerSession();

      // Cross-listing customer identity (Phase 2). Unlike createContactAttempt,
      // this resolves for a GUEST too, because the form collects a contact detail —
      // which is exactly what a guest tapping "Call GezaLink" never provides. So
      // find-me is the one public entry point that can link a guest immediately.
      // Fails soft to null; a returning-customer nicety must never block intake.
      const customerIdentityId = await resolveCustomerIdentity({
        profileId: user?.id ?? null,
        phone: v.phone, whatsapp: v.whatsapp, telegram: v.telegram,
        actorId: user?.id ?? null,
      });

      // Where. sub_city_id comes from the customer's filters, so it is untrusted
      // input: look it up both to validate it and to denormalize city_id, which is
      // the ONLY thing the call-center queue can scope agents by (this row has no
      // listing to reach a city through).
      let subCityId: string | null = null;
      let cityId: string | null = null;
      if (requirement.sub_city_id) {
        const sc = await prisma.subCity.findUnique({
          where: { id: requirement.sub_city_id },
          select: { id: true, city_id: true },
        });
        if (sc) { subCityId = sc.id; cityId = sc.city_id; }
      }

      // Saved-search provenance, only when it really belongs to this customer —
      // the id arrives from the client and must not become a way to point at
      // someone else's row.
      let savedSearchId: string | null = null;
      if (v.savedSearchId && user?.id) {
        const owned = await prisma.savedSearch.findFirst({
          where: { id: v.savedSearchId, profile_id: user.id },
          select: { id: true },
        });
        savedSearchId = owned?.id ?? null;
      }

      const data = {
        prospect_name: v.name || null,
        // The phone-shaped key, not the raw typing — so this column matches
        // profiles.phone_number and the identity's contact points byte for byte.
        prospect_contact: contactKeys.find((k) => k.channel !== 'telegram')?.value ?? contactKeys[0].value,
        device_id: v.deviceId || null,
        authenticated_prospect_id: user?.id ?? null,
        customer_identity_id: customerIdentityId,
        saved_search_id: savedSearchId,
        purpose: requirement.purpose,
        property_types: requirement.property_types,
        sub_city_id: subCityId,
        city_id: cityId,
        budget_min: requirement.budget_min,
        budget_max: requirement.budget_max,
        bedrooms_min: requirement.bedrooms_min,
        bathrooms_min: requirement.bathrooms_min,
        area_min: requirement.area_min,
        area_max: requirement.area_max,
        move_in_from: moveInFrom,
        move_in_to: moveInTo,
        occupant_count: v.occupantCount ?? null,
        notes,
      } satisfies Prisma.PropertyRequestUncheckedCreateInput;

      // Merge, not fork — the same principle convertContactAttemptToLead's dedup
      // applies, for the same reason: a customer refining their brief is ONE
      // brief, and two open briefs for one person would be worked twice by two
      // agents. Only possible when we know who they are; an unidentifiable guest
      // legitimately gets a new row.
      if (customerIdentityId) {
        const existing = await prisma.propertyRequest.findFirst({
          where: { customer_identity_id: customerIdentityId, status: 'pending' },
          orderBy: { created_at: 'desc' },
          select: { id: true },
        });
        if (existing) {
          await prisma.propertyRequest.update({ where: { id: existing.id }, data });
          logger.info({ action: 'submitFindMeRequest', success: true, merged: true });
          return ok({ requestId: existing.id, merged: true });
        }
      }

      const created = await prisma.propertyRequest.create({ data, select: { id: true } });
      logger.info({ action: 'submitFindMeRequest', success: true, merged: false });
      return ok({ requestId: created.id, merged: false });
    } catch (e: any) {
      logger.error({
        action: 'submitFindMeRequest',
        error_type: e?.name,
        stack_truncated: e?.stack?.slice(0, 500),
      });
      Sentry.captureException(e);
      return err('INTERNAL', 'Could not submit your request. Please try again.');
    }
  });
}
