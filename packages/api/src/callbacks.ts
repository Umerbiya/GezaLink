'use server';

import { prisma, type CallbackStatus } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { assertActiveAssignment } from './session-security';
import { resolveCustomerIdentity } from './customer-identity';
import { validateCallLog, describeCall } from './call-disposition';
import {
  validateCallbackReason,
  CALLBACK_REASON_LABELS,
  deriveFollowUpCategory,
  type CallbackReason,
} from './callback-reason';

/**
 * Callbacks (Phase 4 — docs/callcenter/sep_25_implementationplan.md §5 Phase 4).
 * "Schedule a callback" is one of the two most common outcomes of an intake
 * call and, before this, had nowhere to be recorded (§3.2).
 *
 * EXACTLY ONE CONTEXT per row — a callback grows out of a specific existing
 * interaction (a contact attempt, a lead, a find-me brief, or bare listing
 * knowledge) rather than being a free-floating reminder. The customer identity
 * is DERIVED from that interaction, not trusted from client input, for the
 * same reason convertInteractionToFindMeBrief() derives it rather than
 * accepting one: an agent types a phone number or clicks a screen, never a raw
 * identity id. The one exception is the `listingId` context (a bare listing,
 * no attempt/lead/request row to read a prospect off) — see scheduleCallback.
 *
 * ASSIGNED, NOT POOLED (schema comment on the Callback model). Every read here
 * scopes call_center_agent to their OWN callbacks (assigned_to_id), unlike the
 * per-city pooled scoping contact-attempts.ts/property-requests.ts use —
 * consistent with a callback being a promise ONE agent made, not city-shared
 * work any agent may pick up.
 */

/**
 * Mirrors HUB_ROLES in call-center-hub.ts, plus 'advisor' (Phase 2 —
 * docs/advisor/sep_25_implementationplan.md §2.3 step 2). Every read/write
 * below already scopes a non-super_admin actor to their OWN callbacks
 * (assigned_to_id) — "assigned, not pooled" — so admitting advisor needs no
 * further ownership check anywhere in this file except scheduleCallback's
 * `leadId` context, which is city-scoped rather than actor-scoped (see there).
 */
const ROLES = ['super_admin', 'call_center_agent', 'advisor'];

async function ensureCallCenter() {
  const { data: actor } = await getMyProfile();
  if (!actor || !ROLES.includes(actor.role)) return null;
  return actor;
}

/** Mirrors callCenterCityIds in contact-attempts.ts / property-requests.ts. */
async function callCenterCityIds(profile: { id: string; role: string }): Promise<string[] | null> {
  if (profile.role === 'super_admin') return null;
  const rows = await prisma.callCenterAssignment.findMany({
    where: { profile_id: profile.id },
    select: { city_id: true },
  });
  return rows.map((r) => r.city_id);
}

export interface ScheduleCallbackInput {
  reason: unknown;
  note?: string | null;
  /** ISO string or anything `new Date()` accepts. */
  dueAt: string | Date;
  // Exactly one of the four below.
  leadId?: string;
  listingId?: string;
  contactAttemptId?: string;
  propertyRequestId?: string;
  /** Only read for the `listingId` context — see scheduleCallback's comment. */
  customerIdentityId?: string;
}

export async function scheduleCallback(
  input: ScheduleCallbackInput,
): Promise<ServerActionResult<{ id: string }>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  const contextCount =
    Number(!!input.leadId) + Number(!!input.listingId) + Number(!!input.contactAttemptId) + Number(!!input.propertyRequestId);
  if (contextCount !== 1) {
    return err('VALIDATION_ERROR', 'Exactly one interaction (attempt, lead, find-me brief, or listing) is required.');
  }

  const call = validateCallbackReason({ reason: input.reason, note: input.note });
  if (!call.ok) return err('VALIDATION_ERROR', call.message);

  const dueAt = new Date(input.dueAt);
  if (Number.isNaN(dueAt.getTime())) return err('VALIDATION_ERROR', 'Choose a valid date and time.');

  const cityIds = await callCenterCityIds(actor);

  let customerIdentityId: string | null = null;
  let leadId: string | null = null;
  let listingId: string | null = null;
  let contactAttemptId: string | null = null;
  let propertyRequestId: string | null = null;

  if (input.contactAttemptId) {
    const a = await prisma.contactAttempt.findFirst({
      where: { id: input.contactAttemptId, ...(cityIds !== null ? { listing: { sub_city: { city_id: { in: cityIds } } } } : {}) },
      select: { id: true, customer_identity_id: true, authenticated_prospect_id: true, prospect_contact: true },
    });
    if (!a) return err('NOT_FOUND', 'Contact attempt not found.');
    customerIdentityId =
      a.customer_identity_id ??
      (await resolveCustomerIdentity({ profileId: a.authenticated_prospect_id, phone: a.prospect_contact, actorId: actor.id }));
    contactAttemptId = a.id;
  } else if (input.leadId) {
    // An advisor has no CallCenterAssignment rows (callCenterCityIds would
    // return `[]` and match nothing) — they are scoped by case OWNERSHIP
    // instead of geography, the same rule ensureCaseAccess applies everywhere
    // else in the case workspace (Phase 2 — plan §2.3 step 2).
    const l = await prisma.lead.findFirst({
      where: {
        id: input.leadId,
        ...(actor.role === 'advisor'
          ? { owning_advisor_id: actor.id }
          : cityIds !== null ? { listing: { sub_city: { city_id: { in: cityIds } } } } : {}),
      },
      select: { id: true, customer_identity_id: true, authenticated_prospect_id: true, prospect_contact: true },
    });
    if (!l) return err('NOT_FOUND', 'Lead not found.');
    customerIdentityId =
      l.customer_identity_id ??
      (await resolveCustomerIdentity({ profileId: l.authenticated_prospect_id, phone: l.prospect_contact, actorId: actor.id }));
    leadId = l.id;
  } else if (input.propertyRequestId) {
    const r = await prisma.propertyRequest.findFirst({
      where: {
        id: input.propertyRequestId,
        ...(cityIds !== null ? { OR: [{ city_id: { in: cityIds } }, { city_id: null }] } : {}),
      },
      select: { id: true, customer_identity_id: true, authenticated_prospect_id: true, prospect_contact: true },
    });
    if (!r) return err('NOT_FOUND', 'Find-me brief not found.');
    customerIdentityId =
      r.customer_identity_id ??
      (await resolveCustomerIdentity({ profileId: r.authenticated_prospect_id, phone: r.prospect_contact, actorId: actor.id }));
    propertyRequestId = r.id;
  } else if (input.listingId) {
    const listing = await prisma.listing.findFirst({
      where: { id: input.listingId, ...(cityIds !== null ? { sub_city: { city_id: { in: cityIds } } } : {}) },
      select: { id: true },
    });
    if (!listing) return err('NOT_FOUND', 'Listing not found.');
    // A bare listing has no prospect to read an identity off — the caller must
    // already know who they are calling back.
    if (!input.customerIdentityId) return err('VALIDATION_ERROR', 'A customer is required to schedule this callback.');
    const identity = await prisma.customerIdentity.findUnique({ where: { id: input.customerIdentityId }, select: { id: true } });
    if (!identity) return err('NOT_FOUND', 'Customer not found.');
    customerIdentityId = identity.id;
    listingId = listing.id;
  }

  if (!customerIdentityId) {
    return err('VALIDATION_ERROR', 'Capture how to reach this customer before scheduling a callback.');
  }

  try {
    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.callback.create({
        data: {
          customer_identity_id: customerIdentityId!,
          lead_id: leadId,
          listing_id: listingId,
          contact_attempt_id: contactAttemptId,
          property_request_id: propertyRequestId,
          reason: call.reason,
          due_at: dueAt,
          notes: call.note,
          assigned_to_id: actor.id,
          created_by_id: actor.id,
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          action: 'callback_scheduled',
          entity_type: 'callback',
          entity_id: row.id,
          actor_id: actor.id,
          new_value: { reason: call.reason, due_at: dueAt.toISOString(), customer_identity_id: customerIdentityId },
          note: call.note ?? CALLBACK_REASON_LABELS[call.reason],
        },
      });
      return row;
    });

    revalidatePath('/admin/call-center');
    revalidatePath('/admin/call-center/callbacks');
    return ok({ id: created.id });
  } catch (e) {
    console.error('[scheduleCallback]', e);
    return err('INTERNAL', 'Failed to schedule the callback.');
  }
}

export interface CallbackRow {
  id: string;
  customer: string;
  phone: string | null;
  reason: CallbackReason;
  reason_label: string;
  /** Phase 3 (advisor) — (reason, context FK, lead.status) folded into one label. */
  category: string;
  notes: string | null;
  due_at: Date;
  status: CallbackStatus;
  assigned_to: string | null;
  context: { kind: 'attempt' | 'lead' | 'request' | 'listing'; label: string; href: string | null };
  created_at: Date;
}

export interface CallbackQueue {
  due_now: CallbackRow[];
  overdue: CallbackRow[];
  today: CallbackRow[];
  upcoming: CallbackRow[];
  completed: CallbackRow[];
}

/** How soon counts as "due now", vs. later today. */
const DUE_NOW_MINUTES = 30;
const OPEN_ROW_CAP = 300;
const COMPLETED_ROW_CAP = 100;

function contextOf(
  row: {
    lead_id: string | null;
    listing_id: string | null;
    contact_attempt_id: string | null;
    property_request_id: string | null;
    lead: { listing: { title: string } } | null;
    listing: { title: string } | null;
    contact_attempt: { listing: { title: string } } | null;
    property_request: { id: string } | null;
  },
  /**
   * The call-center cockpit at /admin/call-center/lead/[leadId] redirects an
   * advisor away (it is call_center_agent/super_admin only) — an advisor's own
   * case workspace lives at /admin/advisor/cases/[leadId] instead (Phase 2).
   * Without this branch, an advisor's own Follow-ups queue would link every
   * lead-context callback at a page they immediately bounce off of.
   */
  viewerRole: string,
): CallbackRow['context'] {
  if (row.contact_attempt_id) {
    return { kind: 'attempt', label: row.contact_attempt?.listing.title ?? 'Call request', href: `/admin/call-center/${row.contact_attempt_id}` };
  }
  if (row.lead_id) {
    const leadHref = viewerRole === 'advisor' ? `/admin/advisor/cases/${row.lead_id}` : `/admin/call-center/lead/${row.lead_id}`;
    return { kind: 'lead', label: row.lead?.listing.title ?? 'Lead', href: leadHref };
  }
  if (row.property_request_id) {
    return { kind: 'request', label: 'Find-me brief', href: `/admin/call-center/requests/${row.property_request_id}` };
  }
  return { kind: 'listing', label: row.listing?.title ?? 'Listing', href: null };
}

export async function getCallbackQueue(): Promise<ServerActionResult<CallbackQueue>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  // Assigned, not pooled: a call_center_agent sees their own promises; a
  // super_admin oversees every agent's.
  const scope = actor.role === 'super_admin' ? {} : { assigned_to_id: actor.id };

  try {
    const [openRows, completedRows] = await Promise.all([
      prisma.callback.findMany({
        where: { ...scope, status: 'scheduled' },
        orderBy: { due_at: 'asc' },
        take: OPEN_ROW_CAP,
        select: {
          id: true, reason: true, notes: true, due_at: true, status: true, created_at: true,
          lead_id: true, listing_id: true, contact_attempt_id: true, property_request_id: true,
          assigned_to: { select: { full_name: true } },
          customer_identity: {
            select: {
              profile: { select: { full_name: true, phone_number: true } },
              contact_points: { select: { channel: true, value: true }, take: 1, orderBy: { created_at: 'asc' } },
            },
          },
          lead: { select: { listing: { select: { title: true } }, status: true } },
          listing: { select: { title: true } },
          contact_attempt: { select: { listing: { select: { title: true } } } },
          property_request: { select: { id: true } },
        },
      }),
      prisma.callback.findMany({
        where: { ...scope, status: { in: ['completed', 'missed', 'cancelled'] } },
        orderBy: [{ completed_at: 'desc' }, { updated_at: 'desc' }],
        take: COMPLETED_ROW_CAP,
        select: {
          id: true, reason: true, notes: true, due_at: true, status: true, created_at: true,
          lead_id: true, listing_id: true, contact_attempt_id: true, property_request_id: true,
          assigned_to: { select: { full_name: true } },
          customer_identity: {
            select: {
              profile: { select: { full_name: true, phone_number: true } },
              contact_points: { select: { channel: true, value: true }, take: 1, orderBy: { created_at: 'asc' } },
            },
          },
          lead: { select: { listing: { select: { title: true } }, status: true } },
          listing: { select: { title: true } },
          contact_attempt: { select: { listing: { select: { title: true } } } },
          property_request: { select: { id: true } },
        },
      }),
    ]);

    const toRow = (r: (typeof openRows)[number]): CallbackRow => {
      const context = contextOf(r, actor.role);
      return {
        id: r.id,
        customer: r.customer_identity.profile?.full_name ?? r.customer_identity.contact_points[0]?.value ?? 'Guest customer',
        phone: r.customer_identity.profile?.phone_number ?? r.customer_identity.contact_points[0]?.value ?? null,
        reason: r.reason,
        reason_label: CALLBACK_REASON_LABELS[r.reason],
        category: deriveFollowUpCategory(r.reason, context.kind, r.lead?.status ?? null),
        notes: r.notes,
        due_at: r.due_at,
        status: r.status,
        assigned_to: r.assigned_to?.full_name ?? null,
        context,
        created_at: r.created_at,
      };
    };

    const now = new Date();
    const dueNowBy = new Date(now.getTime() + DUE_NOW_MINUTES * 60_000);
    const endOfToday = new Date(now);
    endOfToday.setHours(23, 59, 59, 999);

    const due_now: CallbackRow[] = [];
    const overdue: CallbackRow[] = [];
    const today: CallbackRow[] = [];
    const upcoming: CallbackRow[] = [];

    for (const raw of openRows) {
      const row = toRow(raw);
      if (row.due_at < now) overdue.push(row);
      else if (row.due_at <= dueNowBy) due_now.push(row);
      else if (row.due_at <= endOfToday) today.push(row);
      else upcoming.push(row);
    }

    return ok({ due_now, overdue, today, upcoming, completed: completedRows.map(toRow) });
  } catch (e) {
    console.error('[getCallbackQueue]', e);
    return err('INTERNAL', 'Failed to load the callback queue.');
  }
}

/** Shared ownership gate for every mutating callback action. */
async function loadOwnedCallback(actor: { id: string; role: string }, id: string) {
  const row = await prisma.callback.findUnique({ where: { id }, select: { id: true, status: true, assigned_to_id: true, notes: true } });
  if (!row) return { row: null, error: appError('NOT_FOUND', 'Callback not found.') };
  if (actor.role !== 'super_admin' && row.assigned_to_id !== actor.id) {
    // Not this agent's callback — NOT_FOUND rather than FORBIDDEN, consistent
    // with every other out-of-scope lookup in this pipeline.
    return { row: null, error: appError('NOT_FOUND', 'Callback not found.') };
  }
  return { row, error: null };
}

function appendNote(existing: string | null, addition: string | null): string | null {
  if (!addition) return existing;
  return existing ? `${existing}\n${addition}` : addition;
}

export async function completeCallback(id: string, note?: string | null): Promise<ServerActionResult<{ id: string }>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  const { row, error } = await loadOwnedCallback(actor, id);
  if (error) return { data: null, error };
  if (row!.status !== 'scheduled') return err('CONFLICT', 'This callback is already closed.');

  try {
    await prisma.$transaction(async (tx) => {
      await tx.callback.update({
        where: { id },
        data: { status: 'completed', completed_at: new Date(), notes: appendNote(row!.notes, note?.trim() || null) },
      });
      await tx.auditLog.create({
        data: {
          action: 'callback_completed', entity_type: 'callback', entity_id: id, actor_id: actor.id,
          note: note?.trim() || null,
        },
      });
    });
    revalidatePath('/admin/call-center');
    revalidatePath('/admin/call-center/callbacks');
    return ok({ id });
  } catch (e) {
    console.error('[completeCallback]', e);
    return err('INTERNAL', 'Failed to complete the callback.');
  }
}

export async function rescheduleCallback(
  id: string,
  dueAt: string | Date,
  note?: string | null,
): Promise<ServerActionResult<{ id: string }>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  const nextDueAt = new Date(dueAt);
  if (Number.isNaN(nextDueAt.getTime())) return err('VALIDATION_ERROR', 'Choose a valid date and time.');

  const { row, error } = await loadOwnedCallback(actor, id);
  if (error) return { data: null, error };
  if (row!.status !== 'scheduled') return err('CONFLICT', 'This callback is already closed.');

  try {
    await prisma.$transaction(async (tx) => {
      await tx.callback.update({
        where: { id },
        data: { due_at: nextDueAt, notes: appendNote(row!.notes, note?.trim() || null) },
      });
      await tx.auditLog.create({
        data: {
          action: 'callback_rescheduled', entity_type: 'callback', entity_id: id, actor_id: actor.id,
          new_value: { due_at: nextDueAt.toISOString() }, note: note?.trim() || null,
        },
      });
    });
    revalidatePath('/admin/call-center');
    revalidatePath('/admin/call-center/callbacks');
    return ok({ id });
  } catch (e) {
    console.error('[rescheduleCallback]', e);
    return err('INTERNAL', 'Failed to reschedule the callback.');
  }
}

export async function markCallbackUnreachable(id: string, note: string): Promise<ServerActionResult<{ id: string }>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  const trimmed = note?.trim();
  if (!trimmed) return err('VALIDATION_ERROR', 'Say why — a few words is enough.');

  const { row, error } = await loadOwnedCallback(actor, id);
  if (error) return { data: null, error };
  if (row!.status !== 'scheduled') return err('CONFLICT', 'This callback is already closed.');

  try {
    await prisma.$transaction(async (tx) => {
      await tx.callback.update({
        where: { id },
        data: { status: 'missed', notes: appendNote(row!.notes, trimmed) },
      });
      await tx.auditLog.create({
        data: { action: 'callback_missed', entity_type: 'callback', entity_id: id, actor_id: actor.id, note: trimmed },
      });
    });
    revalidatePath('/admin/call-center');
    revalidatePath('/admin/call-center/callbacks');
    return ok({ id });
  } catch (e) {
    console.error('[markCallbackUnreachable]', e);
    return err('INTERNAL', 'Failed to update the callback.');
  }
}

/**
 * Logs a dial against an open callback WITHOUT resolving it — the same
 * attempt-vs-resolution split logGhostCallAttempt / logListerVerificationAttempt
 * already take. "Call" tells the agent what happened on this one dial; deciding
 * what that means for the callback itself (done, try again later, give up) is
 * the separate Complete / Reschedule / Mark unreachable action the agent picks
 * next, matching the plan's four distinct queue actions.
 */
export async function logCallbackCallAttempt(
  id: string,
  disposition: unknown,
  note?: string | null,
): Promise<ServerActionResult<{ id: string }>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  const call = validateCallLog({ disposition, note });
  if (!call.ok) return err('VALIDATION_ERROR', call.message);

  const { row, error } = await loadOwnedCallback(actor, id);
  if (error) return { data: null, error };
  if (row!.status !== 'scheduled') return err('CONFLICT', 'This callback is already closed.');

  try {
    await prisma.auditLog.create({
      data: {
        action: 'status_change',
        entity_type: 'callback',
        entity_id: id,
        actor_id: actor.id,
        new_value: { call_disposition: call.disposition },
        note: describeCall(call.disposition, call.note),
      },
    });
    return ok({ id });
  } catch (e) {
    console.error('[logCallbackCallAttempt]', e);
    return err('INTERNAL', 'Failed to log the call attempt.');
  }
}
