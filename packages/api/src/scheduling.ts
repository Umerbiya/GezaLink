'use server';

import { randomInt } from 'node:crypto';
import { prisma, Prisma } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { resolveAssignmentChain } from './assignment';
import { notifyInApp } from './notifications';
import { DAY_SLOTS, SLOT_INDEXES, slotBounds, encodeSlotKey, decodeSlotKey } from './calendar-slots';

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

/** `key` is "YYYY-MM-DD#index" — a synthesized slot has no DB row until booked. */
export interface SchedulingSlot { key: string; start_at: Date; end_at: Date }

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

  const slots = await synthesizeAvailableSlots(chain.assignee.profileId);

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
 * Synthesize the rep's 🟢 available slots over the booking horizon: every fixed
 * daily slot that is in the future AND has no calendar_slots row (block or booking).
 */
async function synthesizeAvailableSlots(ownerId: string): Promise<SchedulingSlot[]> {
  const now = new Date();
  const windowEnd = new Date(now);
  windowEnd.setUTCDate(windowEnd.getUTCDate() + SCHEDULE_HORIZON_DAYS + 1);

  const occupied = await prisma.calendarSlot.findMany({
    where: { owner_id: ownerId, start_at: { gte: now, lt: windowEnd } },
    select: { start_at: true },
  });
  const taken = new Set(occupied.map((s) => s.start_at.getTime()));

  const out: SchedulingSlot[] = [];
  for (let day = 0; day <= SCHEDULE_HORIZON_DAYS; day++) {
    const date = utcDateStr(day);
    for (const index of SLOT_INDEXES) {
      const { start, end } = slotBounds(date, index);
      if (start <= now) continue; // past slot on today
      if (taken.has(start.getTime())) continue; // blocked or already booked
      out.push({ key: encodeSlotKey(date, index), start_at: start, end_at: end });
    }
  }
  return out;
}

export async function createShowing(leadId: string, slotKey: string): Promise<ServerActionResult<{ showingId: string }>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: { id: true, status: true, listing_id: true, authenticated_prospect_id: true, prospect_contact: true, prospect_name: true },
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

      // Assigned rep — in-app + push.
      await notifyInApp(
        {
          recipientId: chain.assignee.profileId,
          template: 'showing_scheduled_rep',
          title: 'New showing assigned',
          body: `A showing was scheduled for ${slotStart.toLocaleString()}.`,
          deepLink: `/dashboard/subcity/showings`,
          entityType: 'showing_request',
          entityId: showing.id,
        },
        tx,
      );

      // Tenant — SMS with the appointment + showing code (dispatch worker sends queued logs).
      await tx.notificationLog.create({
        data: {
          channel: 'sms',
          status: 'queued',
          recipient: lead.prospect_contact,
          template: 'showing_scheduled_tenant',
          payload: { showing_code: code, scheduled_at: slotStart.toISOString(), prospect_name: lead.prospect_name },
          entity_type: 'showing_request',
          entity_id: showing.id,
        },
      });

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

    revalidatePath(`/dashboard/call-center/lead/${leadId}`);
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
