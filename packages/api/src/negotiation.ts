'use server';

/**
 * Negotiation management (pr.web-portal §3 / pr-broker §8, Stage 8).
 *
 * A lead enters negotiation when a showing outcome is "Interested"
 * (see P7b showing execution). From there the assigned SubCity Admin (or a
 * Premium broker in the mobile app) records offers, counter-offers, and finally
 * an acceptance — which advances the lead to `agreement_reached` and unlocks the
 * Deal Closure form. Every entry is appended to `offer_logs` (append-only) and
 * mirrored to the audit log. Amounts are informational only; the frozen
 * commission rule drives the money at close, never the offer amount.
 */

import Decimal from 'decimal.js';
import { prisma, type LeadStatus } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';

// Statuses from which negotiation can be (re)started.
const NEGOTIATION_ENTRY: LeadStatus[] = ['qualified', 'availability_confirmed', 'showing_scheduled'];
// Statuses during active back-and-forth.
const ACTIVE_NEGOTIATION: LeadStatus[] = ['negotiating', 'offer_submitted', 'counter_offer'];

export interface OfferLogDTO {
  id: string;
  offer_type: string;
  amount: string | null;
  note: string | null;
  actor_name: string;
  created_at: Date;
}

/** Load the acting profile and verify it may negotiate on this lead. */
async function authorizeForLead(leadId: string) {
  const deny = (error: ReturnType<typeof appError>) => ({ actor: null, lead: null, error });

  const { data: actor } = await getMyProfile();
  if (!actor) return deny(appError('UNAUTHORIZED', 'Unauthorized'));
  if (!['super_admin', 'subcity_admin'].includes(actor.role)) {
    return deny(appError('FORBIDDEN', 'Only SubCity Admins can manage negotiation'));
  }

  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: { id: true, status: true, listing_id: true, listing: { select: { sub_city_id: true } } },
  });
  if (!lead) return deny(appError('NOT_FOUND', 'Lead not found'));

  // SubCity admins may only act on leads in their assigned sub-city.
  if (actor.role === 'subcity_admin') {
    const sc = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_sub_city_id: true } });
    if (!sc || sc.assigned_sub_city_id !== lead.listing.sub_city_id) {
      return deny(appError('SUBCITY_MISMATCH', 'You are not assigned to this lead\'s sub-city'));
    }
  }

  return { actor, lead, error: null as null };
}

function parseAmount(raw?: string): { value: string } | { error: ReturnType<typeof appError> } {
  if (!raw?.trim()) return { error: appError('VALIDATION_ERROR', 'Enter an offer amount.') };
  try {
    const d = new Decimal(raw.trim());
    if (d.lte(0)) return { error: appError('VALIDATION_ERROR', 'Offer amount must be greater than zero.') };
    return { value: d.toFixed(2) };
  } catch {
    return { error: appError('VALIDATION_ERROR', 'Enter a valid offer amount.') };
  }
}

/** Offer history for the negotiation panel, oldest first. */
export async function getOfferHistory(leadId: string): Promise<ServerActionResult<OfferLogDTO[]>> {
  const auth = await authorizeForLead(leadId);
  if (auth.error) return { data: null, error: auth.error };

  const rows = await prisma.offerLog.findMany({
    where: { lead_id: leadId },
    orderBy: { created_at: 'asc' },
    select: {
      id: true, offer_type: true, amount: true, note: true, created_at: true,
      actor: { select: { full_name: true } },
    },
  });

  return ok(rows.map((r) => ({
    id: r.id,
    offer_type: r.offer_type,
    amount: r.amount ? r.amount.toString() : null,
    note: r.note,
    actor_name: r.actor.full_name,
    created_at: r.created_at,
  })));
}

/**
 * Shared writer: append an offer_logs row, transition the lead status, audit-log.
 */
async function appendOffer(
  leadId: string,
  offerType: 'offer' | 'counter_offer' | 'acceptance' | 'rejection',
  nextStatus: LeadStatus,
  opts: { amount?: string | null; note?: string | null; allowedFrom: LeadStatus[] },
): Promise<ServerActionResult<{ id: string; status: LeadStatus }>> {
  const auth = await authorizeForLead(leadId);
  if (auth.error) return { data: null, error: auth.error };
  const { actor, lead } = auth;

  if (!opts.allowedFrom.includes(lead.status)) {
    return { data: null, error: appError('CONFLICT', `Cannot record ${offerType} while lead is '${lead.status}'.`) };
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.offerLog.create({
        data: {
          lead_id: leadId,
          listing_id: lead.listing_id,
          actor_id: actor.id,
          offer_type: offerType,
          amount: opts.amount ?? null,
          note: opts.note ?? null,
        },
      });
      await tx.lead.update({ where: { id: leadId }, data: { status: nextStatus } });
      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'lead',
          entity_id: leadId,
          actor_id: actor.id,
          old_value: { status: lead.status },
          new_value: { status: nextStatus, offer_type: offerType, amount: opts.amount ?? null },
          note: `Negotiation: ${offerType}${opts.amount ? ` (ETB ${opts.amount})` : ''}`,
        },
      });
    });

    revalidatePath(`/dashboard/leads/${leadId}`);
    return ok({ id: leadId, status: nextStatus });
  } catch (e) {
    console.error('[appendOffer]', e);
    return err('INTERNAL', 'Failed to record negotiation step.');
  }
}

/** Record a prospect offer → status offer_submitted. */
export async function recordOffer(leadId: string, input: { amount: string; note?: string }) {
  const amt = parseAmount(input.amount);
  if ('error' in amt) return { data: null, error: amt.error };
  return appendOffer(leadId, 'offer', 'offer_submitted', {
    amount: amt.value,
    note: input.note,
    allowedFrom: [...NEGOTIATION_ENTRY, ...ACTIVE_NEGOTIATION],
  });
}

/** Record an owner/broker counter-offer → status counter_offer. */
export async function recordCounterOffer(leadId: string, input: { amount: string; note?: string }) {
  const amt = parseAmount(input.amount);
  if ('error' in amt) return { data: null, error: amt.error };
  return appendOffer(leadId, 'counter_offer', 'counter_offer', {
    amount: amt.value,
    note: input.note,
    allowedFrom: ACTIVE_NEGOTIATION,
  });
}

/** Accept the current offer → status agreement_reached (unlocks Deal Closure). */
export async function acceptOffer(leadId: string, input?: { amount?: string; note?: string }) {
  let amount: string | null = null;
  if (input?.amount?.trim()) {
    const amt = parseAmount(input.amount);
    if ('error' in amt) return { data: null, error: amt.error };
    amount = amt.value;
  }
  return appendOffer(leadId, 'acceptance', 'agreement_reached', {
    amount,
    note: input?.note,
    allowedFrom: ACTIVE_NEGOTIATION,
  });
}

/** Reject / end the negotiation → status archived. */
export async function rejectOffer(leadId: string, input?: { note?: string }) {
  return appendOffer(leadId, 'rejection', 'archived', {
    note: input?.note,
    allowedFrom: ACTIVE_NEGOTIATION,
  });
}
