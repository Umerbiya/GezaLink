'use server';

import { prisma } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { resolveOwningAdvisorId, listCandidateAdvisors, ensureCaseAccess, type CandidateAdvisor } from './advisor-ownership';
import { resolveCustomerIdentity } from './customer-identity';
import { assertActiveAssignment } from './session-security';
import type { LeadClosureReason } from './lead-closure';

/**
 * What is left of the Call Center's lead workflow, after Phase 3.2 (workflow
 * rewrite) deleted its screens.
 *
 * The ContactAttempt queue, its detail, convert-to-lead, mark-unreachable, the
 * contact-capture / match / preference helpers are gone: every caller was an
 * `/admin/call-center/**` page or a component under `components/call-center/`,
 * and their replacements are `domain/inquiries.ts` (`linkInquiry`,
 * `markInquiryUnreachable`, `logInboundInquiry`), `domain/customers.ts` and
 * `domain/intake-queues.ts`.
 *
 * What stays is the **Lead** side, because the Lead-based advisor and admin
 * screens still call it until Phases 3.3 / 3.4 replace them with the requirement
 * workspace: `getLeadForQualification`, `qualifyLead`, `amendLeadQualification`,
 * and the advisor-reassignment pair. Stage 5.3 deletes the file with the Lead
 * table.
 */

async function ensureCallCenter() {
  const { data: profile } = await getMyProfile();
  if (!profile || !['super_admin', 'intake_agent'].includes(profile.role)) return null;
  return profile;
}

/** Cities this actor serves: null = all (super_admin); array = the agent's assignments. */
async function callCenterCityIds(profile: { id: string; role: string }): Promise<string[] | null> {
  if (profile.role === 'super_admin') return null;
  const rows = await prisma.intakeCityAssignment.findMany({ where: { profile_id: profile.id }, select: { city_id: true } });
  return rows.map((r) => r.city_id);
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
  // NOTE this is not `actor.id`: the qualifier is a intake_agent (intake),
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
 * for support/oversight, but a intake_agent has qualifyLead() for this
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
