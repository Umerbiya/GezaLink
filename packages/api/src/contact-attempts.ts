'use server';

import crypto from 'node:crypto';
import { prisma } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';

/**
 * Call Center — ContactAttempt queue + convert-to-lead (pr.web-portal §4.1–4.2).
 *
 * A ContactAttempt is created the instant a tenant taps "Call GezaLink" on a
 * high-value listing (mobile). The Call Center works the PENDING, unexpired queue,
 * converts an attempt to a Lead, then qualifies it (Stage 4, P9(2)).
 *
 * Anti-leakage (§4.8): the operator never sees the owner/broker's raw phone; the
 * tenant's identity is shown as a short hash until conversion. Media exposes only
 * watermarked_url, never storage_url.
 *
 * Scoping note: `call_center_agent` has no per-agent city-assignment model yet, so
 * the queue is currently global (super_admin + call_center_agent). Per-city
 * scoping needs a CallCenter assignment table (add with Super Admin call-center
 * management).
 */

async function ensureCallCenter() {
  const { data: profile } = await getMyProfile();
  if (!profile || !['super_admin', 'call_center_agent'].includes(profile.role)) return null;
  return profile;
}

/** Short, non-reversible tenant tag for the queue (never the raw phone). */
function tenantTag(seed: string | null): string {
  if (!seed) return 'GUEST';
  return crypto.createHash('sha256').update(seed).digest('hex').slice(0, 6).toUpperCase();
}

export interface ContactAttemptRow {
  id: string;
  created_at: Date;
  expires_at: Date;
  is_high_value: boolean;
  tenant_tag: string;
  listing: { id: string; title: string; price: string; sub_city: string; city: string; thumbnail: string | null };
}

export async function getPendingContactAttempts(filters?: {
  cursor?: string;
  sort?: 'newest' | 'expiring';
  pageSize?: number;
}): Promise<{ data: ContactAttemptRow[] | null; nextCursor: string | null; error: ReturnType<typeof appError> | null }> {
  const actor = await ensureCallCenter();
  if (!actor) return { data: null, nextCursor: null, error: appError('UNAUTHORIZED', 'Call Center only.') };

  const pageSize = Math.min(Math.max(filters?.pageSize ?? 30, 1), 100);
  const orderBy =
    filters?.sort === 'expiring'
      ? ([{ expires_at: 'asc' }, { id: 'asc' }] as const)
      : ([{ created_at: 'desc' }, { id: 'desc' }] as const);

  const rows = await prisma.contactAttempt.findMany({
    where: { status: 'pending', expires_at: { gt: new Date() } },
    orderBy: [...orderBy],
    take: pageSize,
    ...(filters?.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
    select: {
      id: true, created_at: true, expires_at: true,
      prospect_contact: true, device_id: true, authenticated_prospect_id: true,
      listing: {
        select: {
          id: true, title: true, price: true, is_high_value: true,
          sub_city: { select: { name: true, city: { select: { name: true } } } },
          media: { where: { is_primary: true }, select: { watermarked_url: true }, take: 1 },
        },
      },
    },
  });

  const data: ContactAttemptRow[] = rows.map((a) => ({
    id: a.id,
    created_at: a.created_at,
    expires_at: a.expires_at,
    is_high_value: a.listing.is_high_value,
    tenant_tag: tenantTag(a.authenticated_prospect_id ?? a.prospect_contact ?? a.device_id),
    listing: {
      id: a.listing.id,
      title: a.listing.title,
      price: a.listing.price.toString(),
      sub_city: a.listing.sub_city.name,
      city: a.listing.sub_city.city.name,
      thumbnail: a.listing.media[0]?.watermarked_url ?? null,
    },
  }));

  return { data, nextCursor: rows.length === pageSize ? rows[rows.length - 1].id : null, error: null };
}

export interface ContactAttemptDetail {
  id: string;
  status: string;
  created_at: Date;
  expires_at: Date;
  tenant_tag: string;
  converted_lead_id: string | null;
  listing: {
    id: string; title: string; description: string | null; price: string;
    property_type: string; purpose: string; listing_source: string; is_high_value: boolean;
    sub_city: string; city: string;
    broker: string | null;
    media: string[];
  };
}

export async function getContactAttemptDetail(id: string): Promise<ServerActionResult<ContactAttemptDetail>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const a = await prisma.contactAttempt.findUnique({
    where: { id },
    select: {
      id: true, status: true, created_at: true, expires_at: true,
      prospect_contact: true, device_id: true, authenticated_prospect_id: true, converted_lead_id: true,
      listing: {
        select: {
          id: true, title: true, description: true, price: true, property_type: true, purpose: true,
          listing_source: true, is_high_value: true,
          sub_city: { select: { name: true, city: { select: { name: true } } } },
          // §4.8 — expose the assigned broker NAME only, never a phone number.
          local_broker: { select: { profile: { select: { full_name: true } } } },
          media: { orderBy: { sort_order: 'asc' }, select: { watermarked_url: true } },
        },
      },
    },
  });
  if (!a) return err('NOT_FOUND', 'Contact attempt not found.');

  return ok({
    id: a.id,
    status: a.status,
    created_at: a.created_at,
    expires_at: a.expires_at,
    tenant_tag: tenantTag(a.authenticated_prospect_id ?? a.prospect_contact ?? a.device_id),
    converted_lead_id: a.converted_lead_id,
    listing: {
      id: a.listing.id,
      title: a.listing.title,
      description: a.listing.description,
      price: a.listing.price.toString(),
      property_type: a.listing.property_type,
      purpose: a.listing.purpose,
      listing_source: a.listing.listing_source,
      is_high_value: a.listing.is_high_value,
      sub_city: a.listing.sub_city.name,
      city: a.listing.sub_city.city.name,
      broker: a.listing.local_broker?.profile.full_name ?? null,
      media: a.listing.media.map((m) => m.watermarked_url).filter((u): u is string => !!u),
    },
  });
}

/**
 * Match a phone number to a PENDING attempt (used while on a call with the tenant,
 * §4.2). Returns the attempt id to highlight, or null.
 */
export async function matchContactAttemptByPhone(phone: string): Promise<ServerActionResult<{ id: string } | null>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');
  const trimmed = phone.trim();
  if (!trimmed) return ok(null);

  const profile = await prisma.profile.findUnique({ where: { phone_number: trimmed }, select: { id: true } });

  const match = await prisma.contactAttempt.findFirst({
    where: {
      status: 'pending',
      expires_at: { gt: new Date() },
      OR: [{ prospect_contact: trimmed }, ...(profile ? [{ authenticated_prospect_id: profile.id }] : [])],
    },
    orderBy: { created_at: 'desc' },
    select: { id: true },
  });

  return ok(match);
}

/**
 * Convert a pending attempt to a Lead (Stage 3). Atomic: the attempt is flipped
 * pending→converted with a status guard, so a concurrent convert (or an expiry)
 * loses and the just-created Lead is rolled back.
 */
export async function convertContactAttemptToLead(attemptId: string): Promise<ServerActionResult<{ leadId: string }>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const attempt = await prisma.contactAttempt.findUnique({
    where: { id: attemptId },
    select: {
      id: true, status: true, expires_at: true, listing_id: true,
      prospect_contact: true, authenticated_prospect_id: true, converted_lead_id: true, converted_by_id: true,
    },
  });
  if (!attempt) return err('NOT_FOUND', 'Contact attempt not found.');
  if (attempt.status === 'converted') {
    return { data: null, error: appError('CONFLICT', 'This request was already converted.') };
  }
  if (attempt.status === 'expired' || attempt.expires_at <= new Date()) {
    return { data: null, error: appError('CONFLICT', 'This request has expired. Recommend the tenant call again.') };
  }

  // Best-effort prospect identity from the (authenticated) tenant.
  let prospectName = 'Call GezaLink caller';
  let prospectContact = attempt.prospect_contact ?? '';
  if (attempt.authenticated_prospect_id) {
    const p = await prisma.profile.findUnique({
      where: { id: attempt.authenticated_prospect_id },
      select: { full_name: true, phone_number: true },
    });
    if (p) { prospectName = p.full_name; prospectContact = prospectContact || p.phone_number; }
  }

  try {
    const leadId = await prisma.$transaction(async (tx) => {
      const lead = await tx.lead.create({
        data: {
          listing_id: attempt.listing_id,
          prospect_name: prospectName,
          prospect_contact: prospectContact,
          message: 'Converted from a Call GezaLink contact attempt.',
          authenticated_prospect_id: attempt.authenticated_prospect_id,
          status: 'new',
          tc_accepted_at: new Date(),
        },
        select: { id: true },
      });

      // Atomic guard: only flip if still pending & unexpired. Losing this race
      // (count 0) throws → the Lead above is rolled back.
      const flipped = await tx.contactAttempt.updateMany({
        where: { id: attemptId, status: 'pending', expires_at: { gt: new Date() } },
        data: { status: 'converted', converted_lead_id: lead.id, converted_at: new Date(), converted_by_id: actor.id },
      });
      if (flipped.count === 0) throw new Error('RACE_LOST');

      await tx.auditLog.create({
        data: {
          action: 'contact_attempt_converted',
          entity_type: 'contact_attempt',
          entity_id: attemptId,
          actor_id: actor.id,
          new_value: { converted_lead_id: lead.id },
          note: 'Converted contact attempt to lead',
        },
      });

      return lead.id;
    });

    revalidatePath('/dashboard/call-center');
    return ok({ leadId });
  } catch (e) {
    if (e instanceof Error && e.message === 'RACE_LOST') {
      return { data: null, error: appError('CONFLICT', 'This request was just converted or expired.') };
    }
    console.error('[convertContactAttemptToLead]', e);
    return err('INTERNAL', 'Failed to convert the contact attempt.');
  }
}
