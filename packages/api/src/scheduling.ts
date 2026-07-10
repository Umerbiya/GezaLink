'use server';

import { randomInt } from 'node:crypto';
import { prisma } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { resolveAssignmentChain } from './assignment';
import { notifyInApp } from './notifications';

/**
 * Call Center — Showing Scheduling (pr.web-portal §4.5, Stage 6). The calendar the
 * operator schedules against is determined by the fallback chain
 * (resolveAssignmentChain): Premium Broker → SubCity Admin → City Admin → escalate.
 * Booking flips the chosen AVAILABLE slot to showing_scheduled, creates the
 * ShowingRequest with a 6-digit code, advances the Lead, and fans out
 * notifications — all atomic with a slot-race guard and a mid-schedule block re-check.
 */

async function ensureCallCenter() {
  const { data: profile } = await getMyProfile();
  if (!profile || !['super_admin', 'call_center_agent'].includes(profile.role)) return null;
  return profile;
}

export interface SchedulingSlot { id: string; start_at: Date; end_at: Date }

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

  const slots = await prisma.calendarSlot.findMany({
    where: { owner_id: chain.assignee.profileId, slot_type: 'available', start_at: { gte: new Date() } },
    orderBy: { start_at: 'asc' },
    take: 60,
    select: { id: true, start_at: true, end_at: true },
  });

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

export async function createShowing(leadId: string, slotId: string): Promise<ServerActionResult<{ showingId: string }>> {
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

  const slot = await prisma.calendarSlot.findUnique({
    where: { id: slotId },
    select: { id: true, owner_id: true, slot_type: true, start_at: true, end_at: true },
  });
  if (!slot) return err('NOT_FOUND', 'That slot no longer exists.');
  if (slot.owner_id !== chain.assignee.profileId) {
    return { data: null, error: appError('CONFLICT', 'Assignment changed — please re-open the schedule to see the new calendar.') };
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const assignedFields =
    chain.assignee.role === 'subcity_admin'
      ? { assigned_subcity_admin_id: chain.assignee.profileId }
      : chain.assignee.role === 'premium_broker'
        ? { assigned_broker_id: chain.assignee.profileId }
        : {}; // city_admin fallback: assignment is carried by the calendar slot owner

  try {
    const showingId = await prisma.$transaction(async (tx) => {
      const showing = await tx.showingRequest.create({
        data: {
          listing_id: lead.listing_id,
          client_id: lead.authenticated_prospect_id!,
          ...assignedFields,
          status: 'scheduled',
          verification_code: code,
          code_generated_at: new Date(),
          scheduled_at: slot.start_at,
          lead_id: lead.id,
        },
        select: { id: true },
      });

      // Slot-race guard: only book if still AVAILABLE.
      const booked = await tx.calendarSlot.updateMany({
        where: { id: slotId, slot_type: 'available' },
        data: { slot_type: 'showing_scheduled', showing_request_id: showing.id },
      });
      if (booked.count === 0) throw new Error('SLOT_TAKEN');

      await tx.lead.update({ where: { id: lead.id }, data: { status: 'showing_scheduled' } });

      // Assigned rep — in-app + push.
      await notifyInApp(
        {
          recipientId: chain.assignee.profileId,
          template: 'showing_scheduled_rep',
          title: 'New showing assigned',
          body: `A showing was scheduled for ${slot.start_at.toLocaleString()}.`,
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
          payload: { showing_code: code, scheduled_at: slot.start_at.toISOString(), prospect_name: lead.prospect_name },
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
          new_value: { lead_id: lead.id, assignee: chain.assignee.profileId, scheduled_at: slot.start_at.toISOString(), is_fallback: chain.assignee.isFallback },
          note: chain.assignee.isFallback ? `Showing scheduled (fallback: ${chain.assignee.fallbackReason})` : 'Showing scheduled',
        },
      });

      return showing.id;
    });

    revalidatePath(`/dashboard/call-center/lead/${leadId}`);
    return ok({ showingId });
  } catch (e) {
    if (e instanceof Error && e.message === 'SLOT_TAKEN') {
      return { data: null, error: appError('CONFLICT', 'That slot was just booked. Please pick another.') };
    }
    console.error('[createShowing]', e);
    return err('INTERNAL', 'Failed to schedule the showing.');
  }
}
