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
 * tenant's identity is shown as a short hash until conversion. Media returns both
 * storage_url and watermarked_url — the portal resolves via listingMediaUrl()
 * (falls back to storage_url until the watermark background job completes), same
 * as every other internal listing view. This is a staff-only screen, not the
 * tenant-facing app, so the raw (pre-watermark) image is not a leakage concern.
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

/** Cities this actor serves: null = all (super_admin); array = the agent's assignments. */
async function callCenterCityIds(profile: { id: string; role: string }): Promise<string[] | null> {
  if (profile.role === 'super_admin') return null;
  const rows = await prisma.callCenterAssignment.findMany({ where: { profile_id: profile.id }, select: { city_id: true } });
  return rows.map((r) => r.city_id);
}

/**
 * Prisma listing-scope clause for the agent's cities (empty array → matches
 * nothing), optionally narrowed to high-value listings only — shared by the
 * queue, the stat tiles, and the phone-match lookup so they stay in sync.
 */
function cityScopeClause(cityIds: string[] | null, opts?: { highValueOnly?: boolean }) {
  const listing: Record<string, unknown> = {};
  if (cityIds !== null) listing.sub_city = { city_id: { in: cityIds } };
  if (opts?.highValueOnly) listing.is_high_value = true;
  return Object.keys(listing).length ? { listing } : {};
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
  listing: {
    id: string; title: string; price: string; sub_city: string; city: string;
    thumbnail: { storage_url: string; watermarked_url: string | null } | null;
  };
}

export async function getPendingContactAttempts(filters?: {
  cursor?: string;
  sort?: 'newest' | 'expiring';
  pageSize?: number;
  highValueOnly?: boolean;
}): Promise<{ data: ContactAttemptRow[] | null; nextCursor: string | null; error: ReturnType<typeof appError> | null }> {
  const actor = await ensureCallCenter();
  if (!actor) return { data: null, nextCursor: null, error: appError('UNAUTHORIZED', 'Call Center only.') };

  const pageSize = Math.min(Math.max(filters?.pageSize ?? 30, 1), 100);
  const orderBy =
    filters?.sort === 'expiring'
      ? ([{ expires_at: 'asc' }, { id: 'asc' }] as const)
      : ([{ created_at: 'desc' }, { id: 'desc' }] as const);

  // Per-agent city scoping (§9): agents only see attempts in their assigned cities.
  const cityIds = await callCenterCityIds(actor);

  const rows = await prisma.contactAttempt.findMany({
    where: {
      status: 'pending',
      expires_at: { gt: new Date() },
      ...cityScopeClause(cityIds, { highValueOnly: filters?.highValueOnly }),
    },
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
          media: { where: { is_primary: true }, select: { storage_url: true, watermarked_url: true }, take: 1 },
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
      thumbnail: a.listing.media[0] ?? null,
    },
  }));

  return { data, nextCursor: rows.length === pageSize ? rows[rows.length - 1].id : null, error: null };
}

export interface ContactAttemptStats {
  pending: number;
  expiringSoon: number;
  highValue: number;
}

/** Summary counts for the queue's stat tiles — same city scoping as the queue itself. */
export async function getContactAttemptStats(): Promise<{ data: ContactAttemptStats | null; error: ReturnType<typeof appError> | null }> {
  const actor = await ensureCallCenter();
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Call Center only.') };

  const cityIds = await callCenterCityIds(actor);
  const now = new Date();
  const soon = new Date(now.getTime() + 30 * 60 * 1000);

  const [pending, expiringSoon, highValue] = await Promise.all([
    prisma.contactAttempt.count({
      where: { status: 'pending', expires_at: { gt: now }, ...cityScopeClause(cityIds) },
    }),
    prisma.contactAttempt.count({
      where: { status: 'pending', expires_at: { gt: now, lte: soon }, ...cityScopeClause(cityIds) },
    }),
    prisma.contactAttempt.count({
      where: { status: 'pending', expires_at: { gt: now }, ...cityScopeClause(cityIds, { highValueOnly: true }) },
    }),
  ]);

  return { data: { pending, expiringSoon, highValue }, error: null };
}

export interface ContactAttemptDetail {
  id: string;
  status: string;
  created_at: Date;
  expires_at: Date;
  tenant_tag: string;
  converted_lead_id: string | null;
  // §3 dedup (Phase 6): a live offer this tenant already has on this listing.
  // When present, the agent should work the existing offer/lead rather than open
  // a fresh qualification (the offer already carries a price and, once accepted,
  // its own auto-created lead). Null when the pair has no live offer.
  live_offer: { id: string; status: string; current_amount: string; lead_id: string | null } | null;
  listing: {
    id: string; title: string; description: string | null; price: string;
    property_type: string; purpose: string; listing_source: string; is_high_value: boolean;
    sub_city: string; city: string;
    broker: string | null;
    media: Array<{ storage_url: string; watermarked_url: string | null }>;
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
          sub_city: { select: { name: true, city: { select: { id: true, name: true } } } },
          // §4.8 — expose the assigned broker NAME only, never a phone number.
          local_broker: { select: { profile: { select: { full_name: true } } } },
          media: { where: { media_type: 'image' }, orderBy: { sort_order: 'asc' }, select: { storage_url: true, watermarked_url: true } },
        },
      },
    },
  });
  if (!a) return err('NOT_FOUND', 'Contact attempt not found.');

  // Per-agent city scoping (§9): hide attempts outside the agent's cities.
  const cityIds = await callCenterCityIds(actor);
  if (cityIds !== null && !cityIds.includes(a.listing.sub_city.city.id)) {
    return err('NOT_FOUND', 'Contact attempt not found.');
  }

  // §3 dedup: does this tenant already have a live offer on this listing? Match on
  // the authenticated tenant id or the captured phone. Live = non-terminal.
  const identity = [
    ...(a.authenticated_prospect_id ? [{ tenant_id: a.authenticated_prospect_id }] : []),
    ...(a.prospect_contact ? [{ tenant: { phone_number: a.prospect_contact } }] : []),
  ];
  const liveOffer = identity.length
    ? await prisma.offer.findFirst({
        where: {
          listing_id: a.listing.id,
          status: { in: ['awaiting_owner', 'awaiting_tenant', 'accepted', 'ghost'] },
          OR: identity,
        },
        orderBy: { updated_at: 'desc' },
        select: { id: true, status: true, current_amount: true, lead_id: true },
      })
    : null;

  return ok({
    id: a.id,
    status: a.status,
    created_at: a.created_at,
    expires_at: a.expires_at,
    tenant_tag: tenantTag(a.authenticated_prospect_id ?? a.prospect_contact ?? a.device_id),
    converted_lead_id: a.converted_lead_id,
    live_offer: liveOffer
      ? { id: liveOffer.id, status: liveOffer.status, current_amount: liveOffer.current_amount.toString(), lead_id: liveOffer.lead_id }
      : null,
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
      media: a.listing.media,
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

  // Per-agent city scoping (§9).
  const cityIds = await callCenterCityIds(actor);

  const match = await prisma.contactAttempt.findFirst({
    where: {
      status: 'pending',
      expires_at: { gt: new Date() },
      ...cityScopeClause(cityIds),
      OR: [{ prospect_contact: trimmed }, ...(profile ? [{ authenticated_prospect_id: profile.id }] : [])],
    },
    orderBy: { created_at: 'desc' },
    select: { id: true },
  });

  return ok(match);
}

// ── Lead qualification (Stage 4, §4.3) ────────────────────────────────────────

export interface LeadForQualification {
  id: string;
  status: string;
  prospect_name: string;
  prospect_contact: string;
  desired_move_in_date: Date | null;
  occupant_count: number | null;
  budget_confirmed: boolean;
  qualification_notes: string | null;
  listing: {
    id: string; title: string; price: string; sub_city: string; city: string; is_high_value: boolean;
    // Stage 5 — who the operator calls to confirm availability. `broker` is set for
    // every broker-sourced listing; `owner` is the fallback for owner_self_listed.
    owner: { full_name: string; phone_number: string | null };
    broker: { full_name: string; phone_number: string | null; tier: string } | null;
  };
  // Latest showing outcome for the CURRENT listing (Stage 7.5 re-engagement).
  // null when the current listing hasn't been shown yet (e.g. after a re-point).
  showing_status: string | null;
  showing_outcome: string | null;
  // The lead's LIVE showing on the current listing (Stage 7.5 reschedule/swap):
  // present only while a non-terminal showing exists. `code_verified` closes the
  // gate — a verified showing can no longer be rescheduled or swapped.
  showing_id: string | null;
  showing_scheduled_at: Date | null;
  showing_code_verified: boolean;
}

export async function getLeadForQualification(leadId: string): Promise<ServerActionResult<LeadForQualification>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: {
      id: true, status: true, prospect_name: true, prospect_contact: true,
      desired_move_in_date: true, occupant_count: true, budget_confirmed: true, qualification_notes: true,
      listing: {
        select: {
          id: true, title: true, price: true, is_high_value: true,
          sub_city: { select: { name: true, city: { select: { name: true } } } },
          owner: { select: { full_name: true, phone_number: true } },
          local_broker: { select: { tier: true, profile: { select: { full_name: true, phone_number: true } } } },
        },
      },
    },
  });
  if (!lead) return err('NOT_FOUND', 'Lead not found.');

  // Latest showing for the CURRENT listing — drives the Stage 7.5 re-engage panel.
  const lastShowing = await prisma.showingRequest.findFirst({
    where: { lead_id: leadId, listing_id: lead.listing.id },
    orderBy: { created_at: 'desc' },
    select: { id: true, status: true, outcome: true, scheduled_at: true, code_verified_at: true },
  });

  // Is the latest showing still live (non-terminal)? Only then can it be
  // rescheduled/swapped (Stage 7.5).
  const TERMINAL = ['completed', 'cancelled', 'bypassed'];
  const liveShowing = lastShowing && !TERMINAL.includes(lastShowing.status) ? lastShowing : null;

  return ok({
    id: lead.id,
    status: lead.status,
    prospect_name: lead.prospect_name,
    prospect_contact: lead.prospect_contact,
    desired_move_in_date: lead.desired_move_in_date,
    occupant_count: lead.occupant_count,
    budget_confirmed: lead.budget_confirmed,
    qualification_notes: lead.qualification_notes,
    listing: {
      id: lead.listing.id,
      title: lead.listing.title,
      price: lead.listing.price.toString(),
      sub_city: lead.listing.sub_city.name,
      city: lead.listing.sub_city.city.name,
      is_high_value: lead.listing.is_high_value,
      owner: lead.listing.owner,
      broker: lead.listing.local_broker
        ? { full_name: lead.listing.local_broker.profile.full_name, phone_number: lead.listing.local_broker.profile.phone_number, tier: lead.listing.local_broker.tier }
        : null,
    },
    showing_status: lastShowing?.status ?? null,
    showing_outcome: lastShowing?.outcome ?? null,
    showing_id: liveShowing?.id ?? null,
    showing_scheduled_at: liveShowing?.scheduled_at ?? null,
    showing_code_verified: liveShowing?.code_verified_at != null,
  });
}

export interface QualifyLeadInput {
  prospect_name: string;
  desired_move_in_date?: string | null;
  occupant_count?: number | null;
  budget_confirmed: boolean;
  qualification_notes?: string | null;
}

/**
 * Qualify a Lead (Stage 4). Saves the qualification fields and advances the Lead
 * to `qualified`, which unlocks availability verification (Stage 5).
 */
export async function qualifyLead(leadId: string, input: QualifyLeadInput): Promise<ServerActionResult<{ id: string }>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const name = input.prospect_name?.trim();
  if (!name) return err('VALIDATION_ERROR', 'Tenant name is required.');
  if (!input.budget_confirmed) return err('VALIDATION_ERROR', 'Please confirm the budget matches the listing price.');

  const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { id: true, status: true } });
  if (!lead) return err('NOT_FOUND', 'Lead not found.');
  if (!['new', 'unlocked', 'contacted', 'qualified'].includes(lead.status)) {
    return { data: null, error: appError('CONFLICT', 'This lead can no longer be qualified.') };
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.lead.update({
        where: { id: leadId },
        data: {
          prospect_name: name,
          desired_move_in_date: input.desired_move_in_date ? new Date(input.desired_move_in_date) : null,
          occupant_count: input.occupant_count ?? null,
          budget_confirmed: input.budget_confirmed,
          qualification_notes: input.qualification_notes?.trim() || null,
          status: 'qualified',
          qualified_at: new Date(),
          qualified_by_id: actor.id,
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'lead_qualified',
          entity_type: 'lead',
          entity_id: leadId,
          actor_id: actor.id,
          note: 'Lead qualified (Stage 4)',
        },
      });
    });
    revalidatePath(`/dashboard/call-center/lead/${leadId}`);
    return ok({ id: leadId });
  } catch (e) {
    console.error('[qualifyLead]', e);
    return err('INTERNAL', 'Failed to qualify the lead.');
  }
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
      listing: { select: { sub_city: { select: { city_id: true } } } },
    },
  });
  if (!attempt) return err('NOT_FOUND', 'Contact attempt not found.');

  // Per-agent city scoping (§9): can't convert an attempt outside your cities.
  const cityIds = await callCenterCityIds(actor);
  if (cityIds !== null && !cityIds.includes(attempt.listing.sub_city.city_id)) {
    return err('NOT_FOUND', 'Contact attempt not found.');
  }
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
    if (p) { prospectName = p.full_name; prospectContact = prospectContact || p.phone_number || ''; }
  }

  // §3 dedup (Phase 6): a tenant who both taps "Call GezaLink" AND submits an
  // offer on the same listing must not fork into two leads / two showing
  // schedules. Application-level (not a DB constraint): the identity key is fuzzy
  // (authenticated id OR phone) and guests legitimately have neither, so the rule
  // is merge, not reject. If an active lead already exists for this
  // (listing, tenant) pair, this attempt converts ONTO it rather than creating a
  // second one. Only runs when we have at least one identity signal.
  const dedupIdentity = [
    ...(attempt.authenticated_prospect_id ? [{ authenticated_prospect_id: attempt.authenticated_prospect_id }] : []),
    ...(attempt.prospect_contact ? [{ prospect_contact: attempt.prospect_contact }] : []),
  ];

  try {
    const leadId = await prisma.$transaction(async (tx) => {
      const existing = dedupIdentity.length
        ? await tx.lead.findFirst({
            where: {
              listing_id: attempt.listing_id,
              status: { notIn: ['converted', 'archived'] },
              OR: dedupIdentity,
            },
            orderBy: { created_at: 'desc' },
            select: { id: true },
          })
        : null;

      const lead = existing ?? await tx.lead.create({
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
      // (count 0) throws → any Lead created above is rolled back.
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
          new_value: { converted_lead_id: lead.id, merged: !!existing },
          note: existing
            ? 'Converted contact attempt onto an existing active lead (dedup)'
            : 'Converted contact attempt to lead',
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
