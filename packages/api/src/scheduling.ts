'use server';

import { randomInt } from 'node:crypto';
import { prisma, Prisma } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { resolveAssignmentChain } from './assignment';
import { notifyInApp, dispatchNotification } from './notifications';
import { DAY_SLOTS, SLOT_INDEXES, slotBounds, slotIndexOf, encodeSlotKey, decodeSlotKey, type SlotIndex } from './calendar-slots';

/**
 * Call Center — Showing Scheduling (pr.web-portal §4.5, Stage 6). The calendar the
 * operator schedules against is determined by the fallback chain
 * (resolveAssignmentChain): Premium Broker → SubCity Admin → City Admin → escalate.
 *
 * Availability is IMPLICIT (matching the rep/mobile calendars): the 4 fixed daily
 * slots are 🟢 available unless the rep has a block (personal_time/company_activity)
 * or an existing booking (showing_scheduled) on them. getSchedulingContext SYNTHESIZES
 * the available slots; booking INSERTS a showing_scheduled row (never flips a
 * pre-existing 🟢 row — none are ever materialized). The insert is race-guarded by the
 * unique(owner_id, start_at) constraint, and the chain is re-resolved at confirm time
 * to catch a mid-schedule City-Admin block (§4.5).
 */

// How far ahead the operator can book.
const SCHEDULE_HORIZON_DAYS = 14;

async function ensureCallCenter() {
  const { data: profile } = await getMyProfile();
  if (!profile || !['super_admin', 'call_center_agent'].includes(profile.role)) return null;
  return profile;
}

/**
 * Every fixed slot in the future over the booking horizon, with its live state.
 * `key` is "YYYY-MM-DD#index" — a synthesized 🟢 slot has no DB row until booked.
 * Only `schedulable` (🟢 available) slots may be selected; the 🔴/🟡/🔵 states are
 * returned too so the operator sees the rep's full day (pr.md Stage 6 example).
 */
export type SlotState = 'available' | 'showing_scheduled' | 'personal_time' | 'company_activity';
export interface SchedulingSlot {
  key: string;
  date: string; // YYYY-MM-DD
  index: number; // 1..4
  start_at: Date;
  end_at: Date;
  state: SlotState;
  schedulable: boolean; // true ⇔ state === 'available'
}

/** Local calendar date (YYYY-MM-DD, UTC) for `offset` days from today. */
function utcDateStr(offsetDays: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

export type SchedulingContext =
  | { escalate: true; reason: string; assignee: null; slots: []; lead: { id: string; listing_title: string } }
  | {
      escalate: false;
      reason: null;
      assignee: { name: string; role: string; isFallback: boolean; fallbackReason: string | null };
      slots: SchedulingSlot[];
      lead: { id: string; listing_title: string };
    };

export async function getSchedulingContext(leadId: string): Promise<ServerActionResult<SchedulingContext>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: { id: true, status: true, listing_id: true, listing: { select: { title: true } } },
  });
  if (!lead) return err('NOT_FOUND', 'Lead not found.');
  if (lead.status !== 'availability_confirmed') {
    return { data: null, error: appError('CONFLICT', 'Confirm availability before scheduling.') };
  }

  const chain = await resolveAssignmentChain(lead.listing_id);
  const leadSummary = { id: lead.id, listing_title: lead.listing.title };

  if (chain.escalate) {
    return ok({ escalate: true, reason: chain.reason, assignee: null, slots: [], lead: leadSummary });
  }

  const slots = await synthesizeCalendar(chain.assignee.profileId);

  return ok({
    escalate: false,
    reason: null,
    assignee: {
      name: chain.assignee.displayName,
      role: chain.assignee.role,
      isFallback: chain.assignee.isFallback,
      fallbackReason: chain.assignee.fallbackReason,
    },
    slots,
    lead: leadSummary,
  });
}

/**
 * Synthesize the rep's full calendar over the booking horizon: every fixed daily
 * slot in the future, tagged with its live state. A slot with no calendar_slots
 * row is 🟢 available (schedulable); a row's slot_type (showing_scheduled /
 * personal_time / company_activity) marks it not-schedulable. Past slots on today
 * are dropped (only future dates and times can be booked).
 */
async function synthesizeCalendar(ownerId: string): Promise<SchedulingSlot[]> {
  const now = new Date();
  const windowEnd = new Date(now);
  windowEnd.setUTCDate(windowEnd.getUTCDate() + SCHEDULE_HORIZON_DAYS + 1);

  const rows = await prisma.calendarSlot.findMany({
    where: { owner_id: ownerId, start_at: { gte: now, lt: windowEnd } },
    select: { start_at: true, slot_type: true },
  });
  const stateByStart = new Map<number, SlotState>();
  for (const r of rows) stateByStart.set(r.start_at.getTime(), r.slot_type as SlotState);

  const out: SchedulingSlot[] = [];
  for (let day = 0; day <= SCHEDULE_HORIZON_DAYS; day++) {
    const date = utcDateStr(day);
    for (const index of SLOT_INDEXES) {
      const { start, end } = slotBounds(date, index);
      if (start <= now) continue; // past slot on today
      const state = stateByStart.get(start.getTime()) ?? 'available';
      out.push({
        key: encodeSlotKey(date, index),
        date,
        index,
        start_at: start,
        end_at: end,
        state,
        schedulable: state === 'available',
      });
    }
  }
  return out;
}

export async function createShowing(leadId: string, slotKey: string): Promise<ServerActionResult<{ showingId: string }>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: {
      id: true, status: true, listing_id: true, authenticated_prospect_id: true,
      prospect_contact: true, prospect_name: true,
      listing: { select: { title: true } },
      // Phase 3b — named in the tenant's confirmation SMS below.
      owning_advisor: { select: { full_name: true } },
    },
  });
  if (!lead) return err('NOT_FOUND', 'Lead not found.');
  if (lead.status !== 'availability_confirmed') {
    return { data: null, error: appError('CONFLICT', 'This lead is not ready to schedule.') };
  }
  if (!lead.authenticated_prospect_id) {
    return err('VALIDATION_ERROR', 'The tenant needs a Gezalink account before a showing can be booked.');
  }

  // Re-resolve the chain at confirm time (mid-schedule block race, §4.5).
  const chain = await resolveAssignmentChain(lead.listing_id);
  if (chain.escalate) {
    return { data: null, error: appError('CONFLICT', 'No available rep — please re-open the schedule.') };
  }

  // Decode the synthesized slot key and re-derive its bounds server-side.
  const decoded = decodeSlotKey(slotKey);
  if (!decoded) return err('VALIDATION_ERROR', 'Invalid slot.');
  const { start: slotStart, end: slotEnd } = slotBounds(decoded.date, decoded.index);
  if (slotStart <= new Date()) {
    return { data: null, error: appError('CONFLICT', 'That time has passed. Please pick another slot.') };
  }

  const ownerId = chain.assignee.profileId;
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const assignedFields =
    chain.assignee.role === 'subcity_admin'
      ? { assigned_subcity_admin_id: ownerId }
      : chain.assignee.role === 'premium_broker'
        ? { assigned_broker_id: ownerId }
        : {}; // city_admin fallback carries no role FK — assigned_rep_id below covers it

  try {
    const showingId = await prisma.$transaction(async (tx) => {
      const showing = await tx.showingRequest.create({
        data: {
          listing_id: lead.listing_id,
          client_id: lead.authenticated_prospect_id!,
          ...assignedFields,
          assigned_rep_id: ownerId, // uniform conductor attribution (all roles)
          status: 'scheduled',
          verification_code: code,
          code_generated_at: new Date(),
          scheduled_at: slotStart,
          lead_id: lead.id,
        },
        select: { id: true },
      });

      // Book the slot by materializing a 🔴 showing_scheduled row on the rep's
      // calendar. The unique(owner_id, start_at) constraint is the race guard: if
      // the rep blocked this slot or another operator just booked it, this insert
      // throws P2002 → surfaced as SLOT_TAKEN below.
      await tx.calendarSlot.create({
        data: {
          owner_id: ownerId,
          slot_type: 'showing_scheduled',
          start_at: slotStart,
          end_at: slotEnd,
          showing_request_id: showing.id,
        },
      });

      await tx.lead.update({ where: { id: lead.id }, data: { status: 'showing_scheduled' } });

      await tx.auditLog.create({
        data: {
          action: 'showing_scheduled',
          entity_type: 'showing_request',
          entity_id: showing.id,
          actor_id: actor.id,
          new_value: { lead_id: lead.id, assignee: chain.assignee.profileId, scheduled_at: slotStart.toISOString(), is_fallback: chain.assignee.isFallback },
          note: chain.assignee.isFallback ? `Showing scheduled (fallback: ${chain.assignee.fallbackReason})` : 'Showing scheduled',
        },
      });

      return showing.id;
    });

    // ── Notifications (post-commit, best-effort) ─────────────────────────────
    // Assigned rep  → push + SMS + in-app.  Tenant → SMS with appointment details.
    // Fired after the transaction commits so nothing is sent for a rolled-back
    // booking; every path swallows its own errors so a provider hiccup never
    // fails the confirmed showing (pr.md Stage 6).
    try {
      const slotDef = DAY_SLOTS.find((s) => s.index === decoded.index)!;
      const prettyDate = new Date(`${decoded.date}T00:00:00Z`).toLocaleDateString('en-US', {
        weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
      });
      const when = `${prettyDate}, ${slotDef.start}–${slotDef.end}`;
      const listingTitle = lead.listing?.title ?? 'the property';
      const tenantName = lead.prospect_name ?? '';
      // advisor_name is read only by showing_scheduled_tenant (Phase 3b); the rep
      // template ignores it. Empty string, not undefined, so the template's
      // truthiness check stays the only place the "no advisor" case is handled.
      const advisorName = lead.owning_advisor?.full_name ?? '';
      const vars = { listing_title: listingTitle, when, code, tenant_name: tenantName, advisor_name: advisorName };

      const rep = await prisma.profile.findUnique({
        where: { id: ownerId },
        select: { phone_number: true },
      });

      // Rep: in-app + Expo push …
      await notifyInApp({
        recipientId: ownerId,
        template: 'showing_scheduled_rep',
        title: 'New showing assigned',
        body: `A showing for "${listingTitle}" is scheduled for ${when}.`,
        deepLink: '/dashboard/schedule/showings',
        entityType: 'showing_request',
        entityId: showingId,
      });
      // … and SMS.
      if (rep?.phone_number) {
        await dispatchNotification({
          template: 'showing_scheduled_rep',
          channel: 'sms',
          recipient: rep.phone_number,
          vars,
          entity_type: 'showing_request',
          entity_id: showingId,
        });
      }

      // Tenant: SMS with the appointment details + code.
      if (lead.prospect_contact) {
        await dispatchNotification({
          template: 'showing_scheduled_tenant',
          channel: 'sms',
          recipient: lead.prospect_contact,
          vars,
          entity_type: 'showing_request',
          entity_id: showingId,
        });
      }
    } catch (notifyErr) {
      console.error('[createShowing] notification dispatch failed', notifyErr);
    }

    revalidatePath(`/admin/call-center/lead/${leadId}`);
    return ok({ showingId });
  } catch (e) {
    // Unique(owner_id, start_at) violation → the slot was blocked/booked between
    // synthesis and commit (race guard).
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      return { data: null, error: appError('CONFLICT', 'That slot was just booked. Please pick another.') };
    }
    console.error('[createShowing]', e);
    return err('INTERNAL', 'Failed to schedule the showing.');
  }
}

// ── Reschedule (pr.md §7.5.1) ──────────────────────────────────────────────────
// The tenant wants the SAME property, just a different time. Only the date/time
// changes — the assigned rep stays put — so the operator schedules against that
// same rep's calendar, not a freshly re-resolved chain.

/** Human "Fri, Jul 18, 14:00–17:00" for a slot, for notifications. */
function formatSlotWhen(date: string, index: SlotIndex): string {
  const slotDef = DAY_SLOTS.find((s) => s.index === index);
  const prettyDate = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
  });
  return slotDef ? `${prettyDate}, ${slotDef.start}–${slotDef.end}` : prettyDate;
}

export type RescheduleContext = {
  /** The showing being moved. */
  showingId: string;
  /** Slot key of the showing's CURRENT booking, so the UI can flag it. */
  currentSlotKey: string | null;
  /** The fixed assigned rep whose calendar we reschedule against. */
  assignee: { name: string; role: string };
  slots: SchedulingSlot[];
  lead: { id: string; listing_title: string };
};

/**
 * Load the reschedule context for a lead's live, not-yet-started showing: the
 * assigned rep's synthesized calendar plus the current booking. Only a
 * `scheduled` showing can be rescheduled (once the rep starts it, the field flow
 * owns it — §7.5.1).
 */
export async function getRescheduleContext(leadId: string): Promise<ServerActionResult<RescheduleContext>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const showing = await prisma.showingRequest.findFirst({
    where: { lead_id: leadId, status: 'scheduled' },
    orderBy: { created_at: 'desc' },
    select: {
      id: true, assigned_rep_id: true, scheduled_at: true,
      listing: { select: { title: true } },
    },
  });
  if (!showing) return err('NOT_FOUND', 'No scheduled showing to reschedule.');
  if (!showing.assigned_rep_id) return err('CONFLICT', 'This showing has no assigned rep.');

  const rep = await prisma.profile.findUnique({
    where: { id: showing.assigned_rep_id },
    select: { full_name: true, role: true },
  });

  const slots = await synthesizeCalendar(showing.assigned_rep_id);

  // Current booking → slot key, so the picker can flag it as "current".
  let currentSlotKey: string | null = null;
  if (showing.scheduled_at) {
    const idx = slotIndexOf(showing.scheduled_at);
    if (idx !== 0) currentSlotKey = encodeSlotKey(showing.scheduled_at.toISOString().slice(0, 10), idx);
  }

  return ok({
    showingId: showing.id,
    currentSlotKey,
    assignee: { name: rep?.full_name ?? 'Assigned rep', role: rep?.role ?? 'rep' },
    slots,
    lead: { id: leadId, listing_title: showing.listing.title },
  });
}

/**
 * Move a scheduled showing to a new slot on the SAME rep's calendar (§7.5.1).
 * Guards: Call-Center only, showing must be `scheduled` (not started/finished)
 * and unverified. Frees the old slot and books the new one atomically; the
 * unique(owner_id, start_at) constraint is the race guard.
 */
export async function rescheduleShowing(showingId: string, slotKey: string): Promise<ServerActionResult<{ showingId: string }>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const showing = await prisma.showingRequest.findUnique({
    where: { id: showingId },
    select: {
      id: true, status: true, assigned_rep_id: true, scheduled_at: true,
      code_verified_at: true, client_id: true, verification_code: true,
      lead: { select: { id: true, prospect_name: true, prospect_contact: true } },
      listing: { select: { title: true } },
    },
  });
  if (!showing) return err('NOT_FOUND', 'Showing not found.');
  if (showing.status === 'in_progress' || showing.code_verified_at) {
    return { data: null, error: appError('CONFLICT', 'The rep has already started this showing — it can no longer be rescheduled.') };
  }
  if (showing.status !== 'scheduled') {
    return { data: null, error: appError('CONFLICT', 'Only a scheduled showing can be rescheduled.') };
  }
  if (!showing.assigned_rep_id) return err('CONFLICT', 'This showing has no assigned rep.');

  const decoded = decodeSlotKey(slotKey);
  if (!decoded) return err('VALIDATION_ERROR', 'Invalid slot.');
  const { start: newStart, end: newEnd } = slotBounds(decoded.date, decoded.index);
  if (newStart <= new Date()) {
    return { data: null, error: appError('CONFLICT', 'That time has passed. Please pick another slot.') };
  }
  if (showing.scheduled_at && newStart.getTime() === showing.scheduled_at.getTime()) {
    return err('VALIDATION_ERROR', 'That is the current slot — pick a different time.');
  }

  const ownerId = showing.assigned_rep_id;

  // Target slot must be free: exactly one calendar row exists per (owner, start),
  // so anything there that isn't THIS showing's own slot is a conflict.
  const clash = await prisma.calendarSlot.findFirst({
    where: { owner_id: ownerId, start_at: newStart },
    select: { slot_type: true, showing_request_id: true },
  });
  if (clash && clash.showing_request_id !== showingId) {
    const msg = clash.slot_type === 'showing_scheduled' ? 'That slot already has a showing.' : 'That slot is blocked.';
    return { data: null, error: appError('CONFLICT', msg) };
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.showingRequest.update({ where: { id: showingId }, data: { scheduled_at: newStart } });
      // Move the booked slot with the showing (create one if legacy/missing).
      const moved = await tx.calendarSlot.updateMany({
        where: { showing_request_id: showingId },
        data: { start_at: newStart, end_at: newEnd },
      });
      if (moved.count === 0) {
        await tx.calendarSlot.create({
          data: { owner_id: ownerId, slot_type: 'showing_scheduled', start_at: newStart, end_at: newEnd, showing_request_id: showingId },
        });
      }
      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'showing_request',
          entity_id: showingId,
          actor_id: actor.id,
          old_value: { scheduled_at: showing.scheduled_at?.toISOString() ?? null } as object,
          new_value: { scheduled_at: newStart.toISOString() } as object,
          note: 'Showing rescheduled by Call Center (Stage 7.5.1)',
        },
      });
    });

    // ── Notifications (post-commit, best-effort) ─────────────────────────────
    try {
      const when = formatSlotWhen(decoded.date, decoded.index);
      const listingTitle = showing.listing.title;
      const code = showing.verification_code ?? '';
      const vars = { listing_title: listingTitle, when, code, tenant_name: showing.lead?.prospect_name ?? '' };

      const rep = await prisma.profile.findUnique({ where: { id: ownerId }, select: { phone_number: true } });
      await notifyInApp({
        recipientId: ownerId,
        template: 'showing_rescheduled_rep',
        title: 'Showing rescheduled',
        body: `The showing for "${listingTitle}" was moved to ${when}.`,
        deepLink: '/dashboard/schedule/showings',
        entityType: 'showing_request',
        entityId: showingId,
      });
      if (rep?.phone_number) {
        await dispatchNotification({
          template: 'showing_rescheduled_rep', channel: 'sms', recipient: rep.phone_number, vars,
          entity_type: 'showing_request', entity_id: showingId,
        });
      }
      // Tenant SMS (prospect_contact is the number they called from / registered).
      const tenantPhone = showing.lead?.prospect_contact
        ?? (await prisma.profile.findUnique({ where: { id: showing.client_id }, select: { phone_number: true } }))?.phone_number;
      if (tenantPhone) {
        await dispatchNotification({
          template: 'showing_rescheduled_tenant', channel: 'sms', recipient: tenantPhone, vars,
          entity_type: 'showing_request', entity_id: showingId,
        });
      }
    } catch (notifyErr) {
      console.error('[rescheduleShowing] notification dispatch failed', notifyErr);
    }

    if (showing.lead?.id) revalidatePath(`/admin/call-center/lead/${showing.lead.id}`);
    revalidatePath('/admin/schedule');
    revalidatePath('/admin/showings');
    return ok({ showingId });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      return { data: null, error: appError('CONFLICT', 'That slot was just booked. Please pick another.') };
    }
    console.error('[rescheduleShowing]', e);
    return err('INTERNAL', 'Failed to reschedule the showing.');
  }
}
