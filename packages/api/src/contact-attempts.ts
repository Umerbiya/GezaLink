'use server';

import crypto from 'node:crypto';
import { prisma, type PropertyType, type CustomerContactChannel } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { resolveOwningAdvisorId, listCandidateAdvisors, ensureCaseAccess, type CandidateAdvisor } from './advisor-ownership';
import { resolveCustomerIdentity, resolveCarriedQualification } from './customer-identity';
import { buildContactKeys, splitKeySpaces, type ContactSignals } from './customer-identity-keys';
import { assertActiveAssignment } from './session-security';
import type { LeadClosureReason } from './lead-closure';
import { attemptExpiryWarningCutoff } from './call-center-sla';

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
 * Operator-chosen narrowing of the queue (Phase 6, C5.3). Sub-city and property
 * type are the two axes an operator actually distributes work along — "I'm taking
 * Bole today", "somebody else is handling commercial" — and neither was
 * expressible before, so an agent serving three cities read one undifferentiated
 * list. Applied identically to the queue, the stat tiles and the phone-match
 * lookup, so a tile's number never describes a different set than the table shows.
 */
export interface ContactAttemptFilters {
  subCityIds?: string[];
  propertyTypes?: PropertyType[];
}

/**
 * Prisma listing-scope clause for the agent's cities (empty array → matches
 * nothing), optionally narrowed to high-value listings only and to the operator's
 * chosen sub-cities / property types — shared by the queue, the stat tiles, and
 * the phone-match lookup so they stay in sync.
 */
function cityScopeClause(
  cityIds: string[] | null,
  opts?: { highValueOnly?: boolean } & ContactAttemptFilters,
) {
  const listing: Record<string, unknown> = {};
  if (cityIds !== null) listing.sub_city = { city_id: { in: cityIds } };
  if (opts?.highValueOnly) listing.is_high_value = true;
  // An empty array is "no filter chosen", not "match nothing" — the UI clears a
  // filter by sending none, and a clause of `in: []` would silently empty the queue.
  if (opts?.subCityIds?.length) listing.sub_city_id = { in: opts.subCityIds };
  if (opts?.propertyTypes?.length) listing.property_type = { in: opts.propertyTypes };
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

export async function getPendingContactAttempts(filters?: ContactAttemptFilters & {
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
      ...cityScopeClause(cityIds, {
        highValueOnly: filters?.highValueOnly,
        subCityIds: filters?.subCityIds,
        propertyTypes: filters?.propertyTypes,
      }),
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
export async function getContactAttemptStats(
  filters?: ContactAttemptFilters,
): Promise<{ data: ContactAttemptStats | null; error: ReturnType<typeof appError> | null }> {
  const actor = await ensureCallCenter();
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Call Center only.') };

  const cityIds = await callCenterCityIds(actor);
  const now = new Date();
  const soon = attemptExpiryWarningCutoff(now);
  // The sub-city / property-type narrowing applies to the tiles too: they are the
  // queue's filter buttons, so a tile counting a wider set than the table lists
  // would be the one thing StatTile promises never happens.
  const scope = cityScopeClause(cityIds, filters);

  const [pending, expiringSoon, highValue] = await Promise.all([
    prisma.contactAttempt.count({
      where: { status: 'pending', expires_at: { gt: now }, ...scope },
    }),
    prisma.contactAttempt.count({
      where: { status: 'pending', expires_at: { gt: now, lte: soon }, ...scope },
    }),
    prisma.contactAttempt.count({
      where: { status: 'pending', expires_at: { gt: now }, ...cityScopeClause(cityIds, { ...filters, highValueOnly: true }) },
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
  /**
   * Cross-listing customer identity (Phase 2). Null until contact details are
   * captured — the web "Call GezaLink" tap records only a device id, so a guest
   * legitimately has none until the agent records a phone/WhatsApp/Telegram.
   */
  customer_identity_id: string | null;
  /** Whether this customer has any case on ANOTHER listing (drives the 360 link). */
  customer_has_history: boolean;
  converted_lead_id: string | null;
  // §3 dedup (Phase 6): a live offer this tenant already has on this listing.
  // When present, the agent should work the existing offer/lead rather than open
  // a fresh qualification (the offer already carries a price and, once accepted,
  // its own auto-created lead). Null when the pair has no live offer.
  live_offer: { id: string; status: string; current_amount: string; lead_id: string | null } | null;
  listing: {
    id: string; title: string; description: string | null; price: string;
    property_type: string; purpose: string; listing_source: string; is_high_value: boolean;
    sub_city: string; city: string; sub_city_id: string;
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
      customer_identity_id: true,
      listing: {
        select: {
          id: true, title: true, description: true, price: true, property_type: true, purpose: true,
          listing_source: true, is_high_value: true, sub_city_id: true,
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

  // Does this customer have a case on ANOTHER listing? Excluding this listing is
  // the point — same-listing history is already surfaced by `live_offer` above and
  // by the dedup that converts onto the existing lead.
  const customerHasHistory = a.customer_identity_id
    ? (await prisma.lead.count({
        where: { customer_identity_id: a.customer_identity_id, listing_id: { not: a.listing.id } },
      })) > 0
    : false;

  return ok({
    id: a.id,
    status: a.status,
    created_at: a.created_at,
    expires_at: a.expires_at,
    tenant_tag: tenantTag(a.authenticated_prospect_id ?? a.prospect_contact ?? a.device_id),
    customer_identity_id: a.customer_identity_id,
    customer_has_history: customerHasHistory,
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
      sub_city_id: a.listing.sub_city_id,
      broker: a.listing.local_broker?.profile.full_name ?? null,
      media: a.listing.media,
    },
  });
}

/**
 * Match a caller to a PENDING attempt AND capture how they reached us (§4.2,
 * extended by Phase 2).
 *
 * The operator is on a call/chat and types whichever contact details the customer
 * gives. Two things happen, and the second is the Phase 2 addition:
 *   1. MATCH — highlight the pending attempt this person created. Widened beyond
 *      the original phone-only lookup to also match on a resolved customer
 *      identity, so a customer reaching us on WhatsApp/Telegram is found even
 *      though the attempt itself recorded only a device id.
 *   2. CAPTURE — persist those details. Previously the typed phone was used for
 *      the lookup and then thrown away, which is why a guest web caller had no
 *      contact record at all: the dial-tap entry point stores only a device_id
 *      (`createContactAttempt` then, `public/inquiries.ts#recordContactInquiry`
 *      over SQL `create_inquiry` since Phase 2.3), so
 *      without this the guest→authenticated bridge (§19 Scenario 9) had nothing to
 *      key on and cross-listing continuity could never fire for guests.
 *
 * Capture is additive and never destructive: `prospect_contact` is filled only
 * when null, and the identity only when the attempt has none.
 */
export async function matchContactAttempt(
  signals: ContactSignals,
): Promise<ServerActionResult<{ id: string; customer_identity_id: string | null } | null>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  // A blocked agent stays read-only (CLAUDE.md; role-assignment.ts's header).
  // This writes contact details, so it has to be gated like any other write.
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  const keys = buildContactKeys(signals);
  const { phoneShaped, telegramHandles } = splitKeySpaces(keys);
  const rawPhone = signals.phone?.trim() || '';
  if (!keys.length && !rawPhone) return ok(null);

  // Resolve the person first — the identity is itself a match signal, and
  // resolving is worth doing even if no attempt matches (a lead may be created
  // for them later and will then link to the same identity).
  const customerIdentityId = await resolveCustomerIdentity({ ...signals, actorId: actor.id });

  // Profiles store phones normalized by normalizePhone (public/auth.ts), so match
  // on the normalized value. The raw input is kept as an extra `prospect_contact`
  // candidate because legacy attempt rows may hold an un-normalized string.
  const profiles = phoneShaped.length
    ? await prisma.profile.findMany({ where: { phone_number: { in: phoneShaped } }, select: { id: true } })
    : [];

  // Per-agent city scoping (§9).
  const cityIds = await callCenterCityIds(actor);

  const orClauses = [
    ...(phoneShaped.length ? [{ prospect_contact: { in: phoneShaped } }] : []),
    ...(rawPhone && !phoneShaped.includes(rawPhone) ? [{ prospect_contact: rawPhone }] : []),
    ...(profiles.length ? [{ authenticated_prospect_id: { in: profiles.map((p) => p.id) } }] : []),
    ...(customerIdentityId ? [{ customer_identity_id: customerIdentityId }] : []),
  ];
  if (!orClauses.length) return ok(null);

  const match = await prisma.contactAttempt.findFirst({
    where: {
      status: 'pending',
      expires_at: { gt: new Date() },
      ...cityScopeClause(cityIds),
      OR: orClauses,
    },
    orderBy: { created_at: 'desc' },
    select: { id: true, customer_identity_id: true, prospect_contact: true },
  });
  if (!match) return ok(null);

  // Persist what we learned onto the matched attempt. Fill-if-null only: an
  // already-captured contact or identity is the stronger fact and is never
  // overwritten by whatever was typed into the match box.
  const primaryPhone = phoneShaped[0] ?? null;
  const fillContact = match.prospect_contact == null && primaryPhone != null;
  const fillIdentity = match.customer_identity_id == null && customerIdentityId != null;
  if (fillContact || fillIdentity) {
    try {
      await prisma.contactAttempt.update({
        where: { id: match.id },
        data: {
          ...(fillContact ? { prospect_contact: primaryPhone } : {}),
          ...(fillIdentity ? { customer_identity_id: customerIdentityId } : {}),
        },
      });
    } catch (e) {
      // Capture is an enrichment; failing it must not lose the match the operator
      // is waiting on mid-call.
      console.error('[matchContactAttempt] capture failed', e);
    }
  }

  return ok({
    id: match.id,
    customer_identity_id: match.customer_identity_id ?? customerIdentityId,
  });
}

/**
 * Capture a customer's contact channels while working an attempt or a lead
 * (Phase 2).
 *
 * The explicit counterpart to matchContactAttempt()'s incidental capture: the
 * operator is already on the case and records the phone / WhatsApp / Telegram the
 * customer actually uses. This is what gives a guest an identity at all on the web
 * path, and therefore what makes cross-listing continuity and the
 * guest→authenticated bridge possible for anyone who is not signed in.
 *
 * Fill-if-null for `prospect_contact` and the identity link; the identity's own
 * contact points accumulate additively (a customer may have several).
 */
export async function captureCustomerContact(
  input: ContactSignals & { attemptId?: string; leadId?: string },
): Promise<ServerActionResult<{ customer_identity_id: string | null }>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  if (!input.attemptId && !input.leadId) {
    return err('VALIDATION_ERROR', 'An attempt or lead is required.');
  }
  const signals: ContactSignals = {
    phone: input.phone, whatsapp: input.whatsapp, telegram: input.telegram,
  };
  const keys = buildContactKeys(signals);
  if (!keys.length) {
    return err('VALIDATION_ERROR', 'Enter a valid phone, WhatsApp or Telegram contact.');
  }

  const cityIds = await callCenterCityIds(actor);
  const primaryPhone = splitKeySpaces(keys).phoneShaped[0] ?? null;

  try {
    if (input.attemptId) {
      // City scoping (§9) — an agent may only work attempts in their own cities.
      const attempt = await prisma.contactAttempt.findFirst({
        where: { id: input.attemptId, ...cityScopeClause(cityIds) },
        select: { id: true, authenticated_prospect_id: true, customer_identity_id: true, prospect_contact: true },
      });
      if (!attempt) return err('NOT_FOUND', 'Contact attempt not found.');

      const identityId =
        attempt.customer_identity_id ??
        (await resolveCustomerIdentity({
          ...signals, profileId: attempt.authenticated_prospect_id, actorId: actor.id,
        }));

      await prisma.contactAttempt.update({
        where: { id: attempt.id },
        data: {
          ...(attempt.prospect_contact == null && primaryPhone ? { prospect_contact: primaryPhone } : {}),
          ...(attempt.customer_identity_id == null && identityId ? { customer_identity_id: identityId } : {}),
        },
      });
      revalidatePath(`/admin/call-center/${attempt.id}`);
      return ok({ customer_identity_id: identityId });
    }

    const lead = await prisma.lead.findFirst({
      where: { id: input.leadId!, ...cityScopeClause(cityIds) },
      select: { id: true, authenticated_prospect_id: true, customer_identity_id: true, prospect_contact: true },
    });
    if (!lead) return err('NOT_FOUND', 'Lead not found.');

    const identityId =
      lead.customer_identity_id ??
      (await resolveCustomerIdentity({
        ...signals, profileId: lead.authenticated_prospect_id, actorId: actor.id,
      }));

    await prisma.lead.update({
      where: { id: lead.id },
      data: {
        // Lead.prospect_contact is NOT NULL, so "unset" is the empty string a
        // ContactAttempt-converted guest lead is created with.
        ...(!lead.prospect_contact && primaryPhone ? { prospect_contact: primaryPhone } : {}),
        ...(lead.customer_identity_id == null && identityId ? { customer_identity_id: identityId } : {}),
      },
    });
    revalidatePath(`/admin/call-center/lead/${lead.id}`);
    return ok({ customer_identity_id: identityId });
  } catch (e) {
    console.error('[captureCustomerContact]', e);
    return err('INTERNAL', 'Failed to save the contact details.');
  }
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
  /**
   * Who owns this customer's case (Phase 3b). Null before qualification stamps it,
   * and on every pre-Phase-3b lead. Read-only here — the operator doesn't pick the
   * advisor; qualifyLead resolves one.
   */
  owning_advisor_name: string | null;
  /** Raw id behind owning_advisor_name — null on an unowned lead. Drives the reassign picker (Phase 3). */
  owning_advisor_id: string | null;
  /**
   * Cross-listing customer identity (Phase 2), for the "returning customer" link
   * into the customer-360 view. Null on an unlinked lead — which means "not
   * linked", never "new customer".
   */
  customer_identity_id: string | null;
  /**
   * True when this lead's qualification fields were SEEDED from the same
   * customer's earlier qualified lead on a different listing and have not been
   * confirmed here yet (§8). Exactly `qualification_source_lead_id != null &&
   * qualified_at == null` — the moment the agent saves, qualified_at is set and
   * this flips false, because the values are then this interview's own.
   */
  qualification_carried_over: boolean;
  /** The other listing those carried values came from, for the operator's context. */
  qualification_source_listing: string | null;
  listing: {
    id: string; title: string; price: string; sub_city: string; city: string; is_high_value: boolean;
    // Raw ids/enums, distinct from the display strings above — needed to seed a
    // find-me brief's requirement columns (Phase 3, §2.4) without re-deriving
    // them from the display strings.
    property_type: string; purpose: string; sub_city_id: string;
    // Stage 5 — who the operator calls to confirm availability. `broker` is set for
    // every broker-sourced listing; `owner` is the fallback for owner_self_listed.
    owner: { full_name: string; phone_number: string | null };
    broker: { full_name: string; phone_number: string | null; tier: string } | null;
  };
  // Latest showing outcome for the CURRENT listing (Stage 7.5 re-engagement).
  // null when the current listing hasn't been shown yet (e.g. after a re-point).
  showing_status: string | null;
  showing_outcome: string | null;
  /**
   * Recorded closure (Phase 5). Set only on an archived lead, and NULL on every
   * lead archived before Phase 5 — which the UI renders as "no reason on file",
   * never as `other`. `closed_by_name` is null for the same historical rows.
   */
  closure_reason: LeadClosureReason | null;
  closure_note: string | null;
  closed_at: Date | null;
  closed_by_name: string | null;
  // The lead's LIVE showing on the current listing (Stage 7.5 reschedule/swap):
  // present only while a non-terminal showing exists. `code_verified` closes the
  // gate — a verified showing can no longer be rescheduled or swapped.
  showing_id: string | null;
  showing_scheduled_at: Date | null;
  showing_code_verified: boolean;
}

export async function getLeadForQualification(leadId: string): Promise<ServerActionResult<LeadForQualification>> {
  // Phase 2 (advisor) — plan §2.3 step 1: the case owner reads their own case
  // through the same shared guard every mutating action in availability.ts
  // now uses, instead of the bare role check this used to be.
  const actor = await ensureCaseAccess(leadId);
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: {
      id: true, status: true, prospect_name: true, prospect_contact: true,
      desired_move_in_date: true, occupant_count: true, budget_confirmed: true, qualification_notes: true,
      qualified_at: true, customer_identity_id: true,
      closure_reason: true, closure_note: true, closed_at: true,
      closed_by: { select: { full_name: true } },
      qualification_source_lead: { select: { listing: { select: { title: true } } } },
      owning_advisor_id: true,
      owning_advisor: { select: { full_name: true } },
      listing: {
        select: {
          id: true, title: true, price: true, is_high_value: true,
          property_type: true, purpose: true, sub_city_id: true,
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
    owning_advisor_name: lead.owning_advisor?.full_name ?? null,
    owning_advisor_id: lead.owning_advisor_id,
    customer_identity_id: lead.customer_identity_id,
    qualification_carried_over: lead.qualification_source_lead != null && lead.qualified_at == null,
    qualification_source_listing: lead.qualification_source_lead?.listing.title ?? null,
    closure_reason: lead.closure_reason,
    closure_note: lead.closure_note,
    closed_at: lead.closed_at,
    closed_by_name: lead.closed_by?.full_name ?? null,
    listing: {
      id: lead.listing.id,
      title: lead.listing.title,
      price: lead.listing.price.toString(),
      sub_city: lead.listing.sub_city.name,
      city: lead.listing.sub_city.city.name,
      is_high_value: lead.listing.is_high_value,
      property_type: lead.listing.property_type,
      purpose: lead.listing.purpose,
      sub_city_id: lead.listing.sub_city_id,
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

  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: {
      id: true, status: true, listing_id: true, authenticated_prospect_id: true, owning_advisor_id: true,
      prospect_contact: true, customer_identity_id: true,
    },
  });
  if (!lead) return err('NOT_FOUND', 'Lead not found.');
  if (!['new', 'unlocked', 'contacted', 'qualified'].includes(lead.status)) {
    return { data: null, error: appError('CONFLICT', 'This lead can no longer be qualified.') };
  }

  // Advisor ownership, Path A (Phase 3b). Qualification is the first moment the
  // case is real enough to have an owner — before it, the lead is an unworked
  // queue item. Resolved OUTSIDE the transaction (it reads other leads and calls
  // the resolver RPC) and stamped only if the lead is still unowned, so
  // re-qualifying never reassigns a case that already has an advisor.
  //
  // NOTE this is not `actor.id`: the qualifier is a call_center_agent (intake),
  // which since the role split is a different role from advisor (plan §1).
  // `qualified_by_id` below stays the historical "who ran the interview" fact.
  //
  // The tenant is passed so the resolver's continuity tier (C2.3) can hand back
  // whoever is already working this customer, rather than load-balancing them onto
  // a second advisor.
  const owningAdvisorId =
    lead.owning_advisor_id ??
    (await resolveOwningAdvisorId({
      listingId: lead.listing_id,
      tenantId: lead.authenticated_prospect_id,
    }));

  // Customer-identity backstop (Phase 2). Qualification is the point where the
  // prospect's contact details are definitely known, so a lead that reached here
  // unlinked — a pre-Phase-2 lead, or one whose phone was captured after
  // conversion — gets linked now. Same shape as the advisor stamp: resolved
  // outside the transaction, written only when currently null, so re-qualifying
  // never re-points an existing identity.
  const customerIdentityId =
    lead.customer_identity_id ??
    (await resolveCustomerIdentity({
      profileId: lead.authenticated_prospect_id,
      phone: lead.prospect_contact || null,
      actorId: actor.id,
    }));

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
          ...(lead.owning_advisor_id == null && owningAdvisorId
            ? { owning_advisor_id: owningAdvisorId }
            : {}),
          ...(lead.customer_identity_id == null && customerIdentityId
            ? { customer_identity_id: customerIdentityId }
            : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'lead_qualified',
          entity_type: 'lead',
          entity_id: leadId,
          actor_id: actor.id,
          new_value: {
            owning_advisor_id: lead.owning_advisor_id ?? owningAdvisorId ?? null,
            customer_identity_id: lead.customer_identity_id ?? customerIdentityId ?? null,
          },
          note: 'Lead qualified (Stage 4)',
        },
      });
    });
    revalidatePath(`/admin/call-center/lead/${leadId}`);
    return ok({ id: leadId });
  } catch (e) {
    console.error('[qualifyLead]', e);
    return err('INTERNAL', 'Failed to qualify the lead.');
  }
}

export interface AmendLeadQualificationInput {
  prospect_name?: string;
  desired_move_in_date?: string | null;
  occupant_count?: number | null;
  budget_confirmed?: boolean;
  qualification_notes?: string | null;
}

/**
 * The case owner's own edit to an already-qualified case (Phase 2 — plan
 * §2.3's "Update qualification" decision).
 *
 * Deliberately NOT qualifyLead(): that action always re-stamps
 * qualified_by_id/qualified_at to the caller, which is correct for intake
 * (the qualifier IS who ran the interview) but wrong here — the advisor
 * amending budget/move-in/notes later did not run the original interview,
 * and silently rewriting that provenance would erase who actually did.
 * qualified_by_id/qualified_at are therefore never touched by this action;
 * every field that changes is written into its own AuditLog row instead.
 *
 * Only the case's own owning_advisor may amend it — a super_admin may too,
 * for support/oversight, but a call_center_agent has qualifyLead() for this
 * and should keep using it rather than acquiring a second path with weaker
 * provenance rules.
 */
export async function amendLeadQualification(
  leadId: string,
  input: AmendLeadQualificationInput,
): Promise<ServerActionResult<{ id: string }>> {
  const { data: actor } = await getMyProfile();
  if (!actor || !['advisor', 'super_admin'].includes(actor.role)) {
    return err('UNAUTHORIZED', 'Advisor only.');
  }
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: {
      id: true, status: true, owning_advisor_id: true,
      prospect_name: true, desired_move_in_date: true, occupant_count: true,
      budget_confirmed: true, qualification_notes: true,
    },
  });
  if (!lead) return err('NOT_FOUND', 'Lead not found.');
  if (actor.role === 'advisor' && lead.owning_advisor_id !== actor.id) {
    return err('NOT_FOUND', 'Lead not found.');
  }
  if (!['qualified', 'availability_confirmed', 'showing_scheduled', 'negotiating'].includes(lead.status)) {
    return { data: null, error: appError('CONFLICT', 'This case has not been qualified yet.') };
  }

  const data: Record<string, unknown> = {};
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};

  const stage = (field: string, nextValue: unknown, prevValue: unknown) => {
    data[field] = nextValue;
    before[field] = prevValue;
    after[field] = nextValue;
  };

  if (input.prospect_name !== undefined) {
    const name = input.prospect_name.trim();
    if (!name) return err('VALIDATION_ERROR', 'Tenant name is required.');
    if (name !== lead.prospect_name) stage('prospect_name', name, lead.prospect_name);
  }
  if (input.desired_move_in_date !== undefined) {
    const d = input.desired_move_in_date ? new Date(input.desired_move_in_date) : null;
    stage('desired_move_in_date', d, lead.desired_move_in_date);
  }
  if (input.occupant_count !== undefined) {
    stage('occupant_count', input.occupant_count, lead.occupant_count);
  }
  if (input.budget_confirmed !== undefined) {
    stage('budget_confirmed', input.budget_confirmed, lead.budget_confirmed);
  }
  if (input.qualification_notes !== undefined) {
    stage('qualification_notes', input.qualification_notes?.trim() || null, lead.qualification_notes);
  }

  if (Object.keys(data).length === 0) return ok({ id: leadId });

  try {
    await prisma.$transaction(async (tx) => {
      await tx.lead.update({ where: { id: leadId }, data });
      await tx.auditLog.create({
        data: {
          action: 'lead_qualification_amended',
          entity_type: 'lead',
          entity_id: leadId,
          actor_id: actor.id,
          old_value: before as object,
          new_value: after as object,
          note: 'Qualification amended by the case owner',
        },
      });
    });
    revalidatePath(`/admin/advisor/cases/${leadId}`);
    revalidatePath(`/admin/call-center/lead/${leadId}`);
    return ok({ id: leadId });
  } catch (e) {
    console.error('[amendLeadQualification]', e);
    return err('INTERNAL', 'Failed to save the amendment.');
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
      customer_identity_id: true,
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
  if (attempt.status === 'unreachable') {
    return { data: null, error: appError('CONFLICT', 'This request was marked unreachable. If the customer calls again, a new request will be created.') };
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

  // Cross-listing customer identity (Phase 2). Deliberately SEPARATE from the
  // same-listing dedup above, which stays exactly as it was: that answers "is this
  // the same enquiry?", this answers "is this the same person, anywhere?". Resolved
  // outside the transaction (it reads and may write its own rows) and fails soft to
  // null — a returning-customer nicety must never block a conversion.
  const customerIdentityId =
    attempt.customer_identity_id ??
    (await resolveCustomerIdentity({
      profileId: attempt.authenticated_prospect_id,
      phone: prospectContact || null,
      actorId: actor.id,
    }));

  // Qualification carry-forward (§8). Only meaningful for a NEW lead — on the
  // dedup-merge branch the existing lead already carries its own qualification,
  // and overwriting it with an older listing's answers would be a regression.
  const carried = await resolveCarriedQualification({
    customerIdentityId,
    excludeListingId: attempt.listing_id,
  });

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
          customer_identity_id: customerIdentityId,
          // Seeded qualification, NOT a completed one: status stays `new` and
          // qualified_at/qualified_by_id stay null, so the agent confirms these
          // instead of re-collecting them. budget_confirmed is never carried — it
          // is an assertion against this listing's price (see
          // resolveCarriedQualification).
          ...(carried
            ? {
                qualification_source_lead_id: carried.source_lead_id,
                desired_move_in_date: carried.desired_move_in_date,
                occupant_count: carried.occupant_count,
                qualification_notes: carried.qualification_notes,
              }
            : {}),
        },
        select: { id: true },
      });

      // Dedup-merge branch: fill the identity only if the existing lead has none.
      // Never displace one — a lead already linked to an identity is the stronger
      // fact, and re-pointing it would silently move that case's history.
      if (existing && customerIdentityId) {
        await tx.lead.updateMany({
          where: { id: existing.id, customer_identity_id: null },
          data: { customer_identity_id: customerIdentityId },
        });
      }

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
          new_value: {
            converted_lead_id: lead.id,
            merged: !!existing,
            customer_identity_id: customerIdentityId,
            // Non-null only on the create branch: proves which prior case seeded
            // this lead's qualification, for anyone auditing carried values later.
            qualification_source_lead_id: existing ? null : carried?.source_lead_id ?? null,
          },
          note: existing
            ? 'Converted contact attempt onto an existing active lead (dedup)'
            : 'Converted contact attempt to lead',
        },
      });

      return lead.id;
    });

    revalidatePath('/admin/call-center');
    return ok({ leadId });
  } catch (e) {
    if (e instanceof Error && e.message === 'RACE_LOST') {
      return { data: null, error: appError('CONFLICT', 'This request was just converted or expired.') };
    }
    console.error('[convertContactAttemptToLead]', e);
    return err('INTERNAL', 'Failed to convert the contact attempt.');
  }
}

// ============================================================================
// MARK UNREACHABLE (Phase 2 — docs/callcenter/sep_25_implementationplan.md
// §2.8 / scope item 3)
// ============================================================================

/**
 * WHY THIS EXISTS. `ContactAttemptStatus` used to be `pending | converted |
 * expired` only, so an agent who dialled a pending attempt three times and got
 * nowhere had no way to record that — the row just sat `pending` until the
 * 2-hour cron silently swept it to `expired`. "We tried and gave up" and
 * "nobody ever tried" were the same row to every stat tile and report. This is
 * an explicit human judgment call, so — unlike the cron's sweep — it requires a
 * note.
 */
export interface MarkContactAttemptUnreachableInput {
  attemptId: string;
  note: string;
}

export async function markContactAttemptUnreachable(
  input: MarkContactAttemptUnreachableInput,
): Promise<ServerActionResult<{ id: string }>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');
  // A blocked agent stays read-only (CLAUDE.md; role-assignment.ts's header).
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  const note = input.note?.trim();
  if (!note) {
    return err('VALIDATION_ERROR', 'Say why — a few words is enough (e.g. "3 rings, no answer, tried twice more").');
  }

  const attempt = await prisma.contactAttempt.findUnique({
    where: { id: input.attemptId },
    select: { id: true, status: true, listing: { select: { sub_city: { select: { city_id: true } } } } },
  });
  if (!attempt) return err('NOT_FOUND', 'Contact attempt not found.');

  // Per-agent city scoping (§9), same as every other attempt action.
  const cityIds = await callCenterCityIds(actor);
  if (cityIds !== null && !cityIds.includes(attempt.listing.sub_city.city_id)) {
    return err('NOT_FOUND', 'Contact attempt not found.');
  }
  if (attempt.status !== 'pending') {
    return err(
      'CONFLICT',
      attempt.status === 'unreachable' ? 'Already marked unreachable.' : 'This request is no longer pending.',
    );
  }

  try {
    await prisma.$transaction(async (tx) => {
      // Atomic guard, same shape as convertContactAttemptToLead's: only flip a
      // still-pending row, so a race with the expiry cron or a conversion loses
      // cleanly rather than overwriting whichever won.
      const flipped = await tx.contactAttempt.updateMany({
        where: { id: input.attemptId, status: 'pending' },
        data: { status: 'unreachable' },
      });
      if (flipped.count === 0) throw new Error('RACE_LOST');

      // contact_attempts has no note column for this transition — the audit row
      // is the only place "why" lives, the same posture property_request_created
      // takes for agent-taken find-me briefs.
      await tx.auditLog.create({
        data: {
          action: 'contact_attempt_marked_unreachable',
          entity_type: 'contact_attempt',
          entity_id: input.attemptId,
          actor_id: actor.id,
          new_value: { status: 'unreachable' },
          note,
        },
      });
    });

    revalidatePath('/admin/call-center');
    return ok({ id: input.attemptId });
  } catch (e) {
    if (e instanceof Error && e.message === 'RACE_LOST') {
      return err('CONFLICT', 'This request just changed status — refresh and try again.');
    }
    console.error('[markContactAttemptUnreachable]', e);
    return err('INTERNAL', 'Failed to mark unreachable.');
  }
}

// ============================================================================
// CUSTOMER PREFERENCES (Phase 3 — docs/callcenter/sep_25_implementationplan.md
// §2.5 / §5 Phase 3 scope item 2)
// ============================================================================

/**
 * WHY THIS EXISTS. Preferred contact channel and preferred language are stable
 * facts about the PERSON, not about one enquiry — putting them on Lead would
 * mean re-asking on every listing. They live on CustomerIdentity, captured once
 * in the intake workspace and read everywhere the customer's case is worked.
 *
 * Scoped the same way captureCustomerContact() is: the caller passes the
 * attemptId/leadId they are already working (never a bare identity id), so the
 * existing per-agent city scope on that row is what authorizes the write —
 * there is no separate city on a CustomerIdentity to scope against directly.
 */
export interface UpdateCustomerPreferencesInput {
  attemptId?: string;
  leadId?: string;
  preferredChannel?: CustomerContactChannel | null;
  preferredLanguage?: 'en' | 'am' | null;
}

export async function updateCustomerPreferences(
  input: UpdateCustomerPreferencesInput,
): Promise<ServerActionResult<{ customer_identity_id: string }>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  if (!input.attemptId && !input.leadId) {
    return err('VALIDATION_ERROR', 'An attempt or lead is required.');
  }
  if (input.preferredLanguage != null && !['en', 'am'].includes(input.preferredLanguage)) {
    return err('VALIDATION_ERROR', 'Unsupported language.');
  }

  const cityIds = await callCenterCityIds(actor);
  let identityId: string | null;

  if (input.attemptId) {
    const attempt = await prisma.contactAttempt.findFirst({
      where: { id: input.attemptId, ...cityScopeClause(cityIds) },
      select: { customer_identity_id: true },
    });
    if (!attempt) return err('NOT_FOUND', 'Contact attempt not found.');
    identityId = attempt.customer_identity_id;
  } else {
    const lead = await prisma.lead.findFirst({
      where: { id: input.leadId!, ...cityScopeClause(cityIds) },
      select: { customer_identity_id: true },
    });
    if (!lead) return err('NOT_FOUND', 'Lead not found.');
    identityId = lead.customer_identity_id;
  }

  if (!identityId) {
    return err('VALIDATION_ERROR', 'Record the customer’s contact details before saving preferences.');
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.customerIdentity.update({
        where: { id: identityId! },
        data: {
          ...(input.preferredChannel !== undefined ? { preferred_channel: input.preferredChannel } : {}),
          ...(input.preferredLanguage !== undefined ? { preferred_language: input.preferredLanguage } : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'customer_preferences_updated',
          entity_type: 'customer_identity',
          entity_id: identityId!,
          actor_id: actor.id,
          new_value: {
            preferred_channel: input.preferredChannel ?? null,
            preferred_language: input.preferredLanguage ?? null,
          },
        },
      });
    });
    return ok({ customer_identity_id: identityId });
  } catch (e) {
    console.error('[updateCustomerPreferences]', e);
    return err('INTERNAL', 'Failed to save preferences.');
  }
}

// ============================================================================
// ADVISOR REASSIGNMENT OVERRIDE (Phase 3 — docs/callcenter/
// sep_25_implementationplan.md §2.8 / §5 Phase 3 scope item 4)
// ============================================================================

/**
 * Candidate advisors for a lead's own listing — the resolver's city tier and
 * up, same-sub-city ones first. Feeds the reassign picker; the resolver
 * (resolve_offer_advisor) stays the only thing that runs automatically.
 */
export async function getCandidateAdvisorsForLead(leadId: string): Promise<ServerActionResult<CandidateAdvisor[]>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: { listing_id: true, listing: { select: { sub_city: { select: { city_id: true } } } } },
  });
  if (!lead) return err('NOT_FOUND', 'Lead not found.');

  const cityIds = await callCenterCityIds(actor);
  if (cityIds !== null && !cityIds.includes(lead.listing.sub_city.city_id)) {
    return err('NOT_FOUND', 'Lead not found.');
  }

  return ok(await listCandidateAdvisors({ listingId: lead.listing_id }));
}

export interface ReassignLeadAdvisorInput {
  leadId: string;
  advisorId: string;
  /** Required — this is the exception path, and the reason is the audit trail. */
  reason: string;
}

/**
 * Hand a case to a specific advisor by name, overriding the resolver.
 * `resolve_offer_advisor` stays the default at qualification; this is the
 * explicit exception a supervisor call or a customer's standing relationship
 * sometimes requires — gated by a mandatory reason rather than free reassignment,
 * so it can't silently defeat the resolver's load-balancing.
 */
export async function reassignLeadAdvisor(
  input: ReassignLeadAdvisorInput,
): Promise<ServerActionResult<{ id: string }>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  const reason = input.reason?.trim();
  if (!reason) {
    return err('VALIDATION_ERROR', 'Say why this case is moving to a different advisor.');
  }

  const lead = await prisma.lead.findUnique({
    where: { id: input.leadId },
    select: {
      id: true, status: true, owning_advisor_id: true,
      listing: { select: { sub_city: { select: { city_id: true } } } },
    },
  });
  if (!lead) return err('NOT_FOUND', 'Lead not found.');
  if (['converted', 'archived'].includes(lead.status)) {
    return { data: null, error: appError('CONFLICT', 'This case is already closed.') };
  }

  const cityIds = await callCenterCityIds(actor);
  if (cityIds !== null && !cityIds.includes(lead.listing.sub_city.city_id)) {
    return err('NOT_FOUND', 'Lead not found.');
  }

  const advisor = await prisma.advisorProfile.findFirst({
    where: { id: input.advisorId, is_active: true, assignment_status: 'active' },
    select: { id: true },
  });
  if (!advisor) return err('VALIDATION_ERROR', 'That advisor is not available.');
  if (lead.owning_advisor_id === advisor.id) {
    return { data: null, error: appError('CONFLICT', 'This case is already owned by that advisor.') };
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.lead.update({ where: { id: input.leadId }, data: { owning_advisor_id: advisor.id } });
      await tx.auditLog.create({
        data: {
          action: 'lead_advisor_reassigned',
          entity_type: 'lead',
          entity_id: input.leadId,
          actor_id: actor.id,
          old_value: { owning_advisor_id: lead.owning_advisor_id },
          new_value: { owning_advisor_id: advisor.id },
          note: reason,
        },
      });
    });
    revalidatePath(`/admin/call-center/lead/${input.leadId}`);
    return ok({ id: input.leadId });
  } catch (e) {
    console.error('[reassignLeadAdvisor]', e);
    return err('INTERNAL', 'Failed to reassign the advisor.');
  }
}
