'use server';

import { prisma, type ListingStatus } from '@Gezalink/database';
import Decimal from 'decimal.js';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { notifyInApp, dispatchNotification } from './notifications';
import { createListerVerificationTask } from './lister-verification-core';
import { validateClosure, type LeadClosureInput } from './lead-closure';
import { validateCallLog, isReached } from './call-disposition';
import { assertActiveAssignment } from './session-security';
import { ensureCaseAccess } from './advisor-ownership';

/** Showing statuses that are still "live" (not terminal) — a swap must clear these. */
const LIVE_SHOWING_STATUSES = ['requested', 'dispatched', 'scheduled', 'confirmed', 'in_progress'] as const;

/** Human "Fri, Jul 18, 14:00" for a scheduled_at, for cancellation notices. */
function prettyWhen(d: Date | null): string {
  if (!d) return '';
  return d.toLocaleString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
  });
}

/**
 * Call Center — Property Availability Verification (pr.web-portal §4.4, Stage 5)
 * + Similar Listing recommendations (§4.7). The agent confirms availability with
 * the owner/broker by phone (outside the system) and records the outcome here.
 */

async function ensureCallCenter() {
  const { data: profile } = await getMyProfile();
  // 'advisor' admitted here only for getSimilarListings below — a generic
  // recommendation search, not scoped to any one lead, so there is no
  // ownership check to apply. Every lead-taking action in this file gates
  // through ensureCaseAccess(leadId) instead (Phase 2 — plan §2.3 step 1).
  if (!profile || !['super_admin', 'call_center_agent', 'advisor'].includes(profile.role)) return null;
  return profile;
}

/** Scenario B — owner/broker confirmed the property is available. Unlocks Stage 6. */
export async function markAvailabilityConfirmed(leadId: string): Promise<ServerActionResult<{ id: string }>> {
  const actor = await ensureCaseAccess(leadId);
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { status: true } });
  if (!lead) return err('NOT_FOUND', 'Lead not found.');
  if (lead.status !== 'qualified' && lead.status !== 'availability_confirmed') {
    return { data: null, error: appError('CONFLICT', 'Qualify the lead before verifying availability.') };
  }

  await prisma.$transaction(async (tx) => {
    await tx.lead.update({ where: { id: leadId }, data: { status: 'availability_confirmed' } });
    await tx.auditLog.create({
      data: { action: 'availability_verified', entity_type: 'lead', entity_id: leadId, actor_id: actor.id, note: 'Availability confirmed (Stage 5, available)' },
    });
  });

  revalidatePath(`/admin/call-center/lead/${leadId}`);
  return ok({ id: leadId });
}

/**
 * Log the availability call the agent just placed to the lister (Phase 6, C5.2).
 *
 * Before this, the Stage 5 phone number was a bare `tel:` anchor with one button
 * beside it — "Couldn't reach lister" — which opened a chase task. So the only
 * dial the system ever knew about was the one that failed badly enough for the
 * agent to escalate, and a first "no answer" was indistinguishable from never
 * having tried. This records every dial:
 *
 *   • `connected`  — nothing is escalated. The agent spoke to the lister and the
 *     Available / Not available buttons below are the real outcome; this row is
 *     just the fact that the conversation happened, with what was said.
 *   • anything else — opens (or re-uses, per createListerVerificationTask's
 *     one-open-chase-per-listing rule) the lister-verification chase and counts
 *     the attempt on it, which is exactly what the old button did on its first
 *     press and could not do on the second.
 *
 * The disposition is written into the audit row's structured `new_value` rather
 * than buried in prose, so "how many owners never pick up" is a query. No new
 * table and no new enum — see call-disposition.ts for why.
 */
export async function logListerCall(
  leadId: string,
  disposition: unknown,
  note?: string | null,
): Promise<ServerActionResult<{ taskId: string | null; attempt_count: number | null }>> {
  const actor = await ensureCaseAccess(leadId);
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  const call = validateCallLog({ disposition, note });
  if (!call.ok) return err('VALIDATION_ERROR', call.message);

  const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { id: true, listing_id: true } });
  if (!lead) return err('NOT_FOUND', 'Lead not found.');

  try {
    const result = await prisma.$transaction(async (tx) => {
      let taskId: string | null = null;
      let attemptCount: number | null = null;

      if (!isReached(call.disposition)) {
        const { id } = await createListerVerificationTask(tx, {
          listingId: lead.listing_id,
          trigger: 'availability_check',
          leadId: lead.id,
        });
        const updated = await tx.listerVerificationTask.update({
          where: { id },
          data: { attempt_count: { increment: 1 } },
          select: { attempt_count: true },
        });
        taskId = id;
        attemptCount = updated.attempt_count;
      }

      await tx.auditLog.create({
        data: {
          action: 'availability_verified',
          entity_type: 'lead',
          entity_id: leadId,
          actor_id: actor.id,
          new_value: { call_disposition: call.disposition, lister_verification_task_id: taskId },
          note: taskId
            ? `Availability call to the lister — ${call.description} (chase attempt #${attemptCount})`
            : `Availability call to the lister — ${call.description}`,
        },
      });

      return { taskId, attempt_count: attemptCount };
    });

    revalidatePath(`/admin/call-center/lead/${leadId}`);
    if (result.taskId) revalidatePath('/admin/call-center/lister-verification');
    return ok(result);
  } catch (e) {
    console.error('[logListerCall]', e);
    return err('INTERNAL', 'Failed to log the call.');
  }
}

export type UnavailableReason = 'already_rented' | 'already_sold' | 'owner_changed_mind' | 'price_changed' | 'temporarily_unavailable';

const REASON_TO_LISTING_STATUS: Record<UnavailableReason, ListingStatus | null> = {
  already_rented: 'rented_outside_platform',
  already_sold: 'sold_outside_platform',
  owner_changed_mind: 'unavailable',
  price_changed: null, // price change flags for owner review, listing stays active
  temporarily_unavailable: 'temporarily_closed',
};

/**
 * Scenario A — property unavailable. Sets the corresponding listing status
 * (rented/sold outside platform are leakage indicators — surfaced in the reports),
 * closes the lead, and (for price_changed) flags the new price for owner review.
 */
export async function markAvailabilityUnavailable(
  leadId: string,
  input: { reason: UnavailableReason; new_price?: string; return_date?: string; listing_status?: ListingStatus },
): Promise<ServerActionResult<{ id: string }>> {
  const actor = await ensureCaseAccess(leadId);
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { status: true, listing_id: true } });
  if (!lead) return err('NOT_FOUND', 'Lead not found.');
  if (['converted', 'archived'].includes(lead.status)) {
    return err('CONFLICT', 'This lead is already closed.');
  }

  const listingStatus = input.listing_status !== undefined ? input.listing_status : REASON_TO_LISTING_STATUS[input.reason];
  let newPrice: string | null = null;
  if (input.reason === 'price_changed') {
    if (!input.new_price?.trim()) return err('VALIDATION_ERROR', 'Enter the new price.');
    try {
      const d = new Decimal(input.new_price.trim());
      if (d.isNegative()) throw new Error();
      newPrice = d.toFixed(2);
    } catch {
      return err('VALIDATION_ERROR', 'Enter a valid price.');
    }
  }

  try {
    await prisma.$transaction(async (tx) => {
      if (listingStatus) {
        await tx.listing.update({ where: { id: lead.listing_id }, data: { status: listingStatus } });
      }
      // Phase 5 — the lead dies here WITH a reason. `property_unavailable` is
      // system-stamped and not offered in any operator close form: the lead died
      // with the LISTING, not with the customer's interest, and the specific
      // UnavailableReason is kept in closure_note because the enum flattens it.
      await tx.lead.update({
        where: { id: leadId },
        data: {
          status: 'archived',
          closure_reason: 'property_unavailable',
          closure_note: `Availability check: ${input.reason.replace(/_/g, ' ')}`,
          closed_at: new Date(),
          closed_by_id: actor.id,
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'lead_closed',
          entity_type: 'lead',
          entity_id: leadId,
          actor_id: actor.id,
          new_value: { closure_reason: 'property_unavailable', closure_note: input.reason },
          note: 'Lead closed — property unavailable at Stage 5',
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'availability_verified',
          entity_type: 'lead',
          entity_id: leadId,
          actor_id: actor.id,
          new_value: { reason: input.reason, listing_status: listingStatus, new_price: newPrice, return_date: input.return_date ?? null },
          note: `Availability unavailable: ${input.reason}`,
        },
      });
      // price_changed: record a listing audit flag for owner review (no auto-update).
      if (input.reason === 'price_changed') {
        await tx.auditLog.create({
          data: {
            action: 'admin_override',
            entity_type: 'listing',
            entity_id: lead.listing_id,
            actor_id: actor.id,
            new_value: { suggested_price: newPrice },
            note: 'Price change reported by tenant during availability check — flagged for owner review',
          },
        });
      }
    });

    revalidatePath(`/admin/call-center/lead/${leadId}`);
    return ok({ id: leadId });
  } catch (e) {
    console.error('[markAvailabilityUnavailable]', e);
    return err('INTERNAL', 'Failed to record availability.');
  }
}

/**
 * Stage 7.5.2 — Swap Property. The tenant doesn't want this property — whether
 * they say so on the phone before ever visiting, or after a showing that didn't
 * work out. Either way the lead is NEVER discarded: it is re-pointed to another
 * listing and looped back through Stage 5→6 without re-qualifying.
 *
 * Re-points `lead.listing_id` and resets the lead to `qualified` so the operator
 * re-verifies the NEW property's availability (Stage 5) before scheduling.
 *
 * Any LIVE but not-yet-verified showing on the old listing is cancelled and its
 * calendar slot freed as part of the swap, so the lead never points at two
 * properties at once. The swap is refused only when:
 *   • a live showing has already been VERIFIED (tenant is mid-visit — that's a
 *     fact in progress, finish it first), or
 *   • the lead is already negotiating / closed, or
 *   • the target isn't an active, managed (high-value) listing.
 *
 * (Kept named `reengageLead` for the post-outcome re-engagement path, but it now
 * covers both entry points — see pr.md §7.5.2.)
 */
export async function swapLeadProperty(
  leadId: string,
  newListingId: string,
): Promise<ServerActionResult<{ id: string }>> {
  const actor = await ensureCaseAccess(leadId);
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: {
      id: true, status: true, listing_id: true,
      prospect_name: true, prospect_contact: true,
      listing: { select: { title: true } },
    },
  });
  if (!lead) return err('NOT_FOUND', 'Lead not found.');
  if (newListingId === lead.listing_id) return err('VALIDATION_ERROR', 'Pick a different property.');

  // Not once the lead is progressing on the current property.
  const LOCKED = ['negotiating', 'converted'];
  if (LOCKED.includes(lead.status)) {
    return { data: null, error: appError('CONFLICT', 'This lead is already in negotiation or closed.') };
  }

  // Live (non-terminal) showings on the lead. A VERIFIED one is a mid-visit fact
  // and blocks the swap; unverified ones are cancelled + freed below.
  const liveShowings = await prisma.showingRequest.findMany({
    where: { lead_id: leadId, status: { in: [...LIVE_SHOWING_STATUSES] } },
    select: { id: true, status: true, code_verified_at: true, assigned_rep_id: true, scheduled_at: true, client_id: true },
  });
  if (liveShowings.some((s) => s.code_verified_at)) {
    return { data: null, error: appError('CONFLICT', 'The tenant has already been verified at this property — finish that showing before swapping.') };
  }

  // The new property must be an active, managed (high-value) listing.
  const target = await prisma.listing.findUnique({
    where: { id: newListingId },
    select: { id: true, status: true, is_high_value: true },
  });
  if (!target) return err('NOT_FOUND', 'Selected property not found.');
  if (target.status !== 'active') return { data: null, error: appError('CONFLICT', 'That property is not active.') };
  if (!target.is_high_value) {
    return { data: null, error: appError('CONFLICT', 'Only managed (high-value) properties can be scheduled here.') };
  }

  try {
    await prisma.$transaction(async (tx) => {
      // Cancel every live showing on the old listing and free its calendar slot
      // (availability is implicit — deleting the 🔴 row makes the slot 🟢 again).
      for (const s of liveShowings) {
        await tx.showingRequest.update({ where: { id: s.id }, data: { status: 'cancelled' } });
        await tx.calendarSlot.deleteMany({ where: { showing_request_id: s.id } });
        await tx.auditLog.create({
          data: {
            action: 'status_change',
            entity_type: 'showing_request',
            entity_id: s.id,
            actor_id: actor.id,
            old_value: { status: s.status } as object,
            new_value: { status: 'cancelled' } as object,
            note: 'Showing cancelled — lead swapped to another property (Stage 7.5.2)',
          },
        });
      }

      await tx.lead.update({
        where: { id: leadId },
        data: {
          status: 'qualified',
          listing_id: newListingId,
          // Phase 5 — a swap RESURRECTS the case (a lead archived by an
          // unavailable property or a `not_interested` outcome is re-pointed
          // here), so the closure is cleared with it. Leaving it would leave a
          // live lead permanently carrying a reason for a death it survived, and
          // would double-count in the closed-reason report.
          closure_reason: null,
          closure_note: null,
          closed_at: null,
          closed_by_id: null,
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'lead',
          entity_id: leadId,
          actor_id: actor.id,
          old_value: { listing_id: lead.listing_id, status: lead.status } as object,
          new_value: { listing_id: newListingId, status: 'qualified' } as object,
          note: 'Lead swapped onto another property (Stage 7.5.2)',
        },
      });
    });
  } catch (e) {
    console.error('[swapLeadProperty]', e);
    return err('INTERNAL', 'Failed to swap the property.');
  }

  // ── Notify the cancelled showings' reps + the tenant (post-commit, best-effort) ─
  if (liveShowings.length > 0) {
    try {
      const oldTitle = lead.listing.title;
      for (const s of liveShowings) {
        if (s.assigned_rep_id) {
          const rep = await prisma.profile.findUnique({ where: { id: s.assigned_rep_id }, select: { phone_number: true } });
          await notifyInApp({
            recipientId: s.assigned_rep_id,
            template: 'showing_cancelled_rep',
            title: 'Showing cancelled',
            body: `The showing for "${oldTitle}"${s.scheduled_at ? ` on ${prettyWhen(s.scheduled_at)}` : ''} was cancelled; your slot is free again.`,
            deepLink: '/dashboard/schedule/showings',
            entityType: 'showing_request',
            entityId: s.id,
          });
          if (rep?.phone_number) {
            await dispatchNotification({
              template: 'showing_cancelled_rep', channel: 'sms', recipient: rep.phone_number,
              vars: { listing_title: oldTitle, when: prettyWhen(s.scheduled_at) },
              entity_type: 'showing_request', entity_id: s.id,
            });
          }
        }
      }
      // One tenant SMS — a property is being lined up next.
      const tenantPhone = lead.prospect_contact
        ?? (liveShowings[0]?.client_id
          ? (await prisma.profile.findUnique({ where: { id: liveShowings[0].client_id }, select: { phone_number: true } }))?.phone_number
          : undefined);
      if (tenantPhone) {
        await dispatchNotification({
          template: 'showing_cancelled_tenant', channel: 'sms', recipient: tenantPhone,
          vars: { listing_title: lead.listing.title },
          entity_type: 'lead', entity_id: leadId,
        });
      }
    } catch (notifyErr) {
      console.error('[swapLeadProperty] notification dispatch failed', notifyErr);
    }
  }

  revalidatePath(`/admin/call-center/lead/${leadId}`);
  revalidatePath('/admin/schedule');
  revalidatePath('/admin/showings');
  return ok({ id: leadId });
}

/**
 * Close a case with a structured reason (Phase 5 — third-order review §17 Phase 5,
 * first audit C4).
 *
 * WHY THIS EXISTS. The now-removed `updateLeadStatus` (leads.ts, retired Phase
 * 8.2) could only archive a lead that had NOT entered the managed pipeline —
 * past `qualified`, it refused by design (Phase 0a's state-machine guard). So
 * until this existed, a qualified customer who rang to say "thanks, I found a
 * place" could only be closed by pretending the PROPERTY was unavailable
 * (which also rewrites the listing's status) or by leaving the case open
 * forever. Both are worse than a reason column with nowhere to record a
 * customer-side reason, which is what the phase set out to fix. This is now
 * the ONLY way to close a lead — see leads.ts for why the legacy path is gone.
 *
 * A live showing is handled exactly as `swapLeadProperty` handles it, for the same
 * reason: an UNVERIFIED showing is a plan and is cancelled with its calendar slot
 * freed, while a VERIFIED one is a visit already in progress — a fact, finish it
 * and record its outcome. `converted` is never closable: that case ended in a
 * deal, and archiving it would corrupt the funnel it is counted in.
 */
export async function closeLead(
  leadId: string,
  closure: LeadClosureInput,
): Promise<ServerActionResult<{ id: string }>> {
  const actor = await ensureCaseAccess(leadId);
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  const checked = validateClosure(closure);
  if (!checked.ok) return err('VALIDATION_ERROR', checked.message);

  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: { id: true, status: true },
  });
  if (!lead) return err('NOT_FOUND', 'Lead not found.');
  if (lead.status === 'converted') {
    return { data: null, error: appError('CONFLICT', 'This case ended in a deal and cannot be closed.') };
  }
  if (lead.status === 'archived') {
    return { data: null, error: appError('CONFLICT', 'This case is already closed.') };
  }

  const liveShowings = await prisma.showingRequest.findMany({
    where: { lead_id: leadId, status: { in: [...LIVE_SHOWING_STATUSES] } },
    select: { id: true, status: true, code_verified_at: true },
  });
  if (liveShowings.some((sh) => sh.code_verified_at)) {
    return {
      data: null,
      error: appError('CONFLICT', 'The tenant is already verified at the property — complete that showing and record its outcome instead.'),
    };
  }

  try {
    await prisma.$transaction(async (tx) => {
      for (const sh of liveShowings) {
        await tx.showingRequest.update({ where: { id: sh.id }, data: { status: 'cancelled' } });
        await tx.calendarSlot.deleteMany({ where: { showing_request_id: sh.id } });
        await tx.auditLog.create({
          data: {
            action: 'status_change',
            entity_type: 'showing_request',
            entity_id: sh.id,
            actor_id: actor.id,
            old_value: { status: sh.status } as object,
            new_value: { status: 'cancelled' } as object,
            note: 'Showing cancelled — the case was closed',
          },
        });
      }

      // Guarded on status so two operators closing the same case at once cannot
      // both write a reason; the loser sees the CONFLICT below.
      const flipped = await tx.lead.updateMany({
        where: { id: leadId, status: lead.status },
        data: {
          status: 'archived',
          closure_reason: checked.reason,
          closure_note: checked.note,
          closed_at: new Date(),
          closed_by_id: actor.id,
        },
      });
      if (flipped.count === 0) throw new Error('RACE_LOST');

      await tx.auditLog.create({
        data: {
          action: 'lead_closed',
          entity_type: 'lead',
          entity_id: leadId,
          actor_id: actor.id,
          old_value: { status: lead.status } as object,
          new_value: { closure_reason: checked.reason, closure_note: checked.note } as object,
          note: 'Case closed by the call center',
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'lead',
          entity_id: leadId,
          actor_id: actor.id,
          old_value: { status: lead.status } as object,
          new_value: { status: 'archived' } as object,
        },
      });
    });
  } catch (e) {
    if (e instanceof Error && e.message === 'RACE_LOST') {
      return { data: null, error: appError('CONFLICT', 'This case was just updated by someone else.') };
    }
    console.error('[closeLead]', e);
    return err('INTERNAL', 'Failed to close the case.');
  }

  revalidatePath(`/admin/call-center/lead/${leadId}`);
  revalidatePath('/admin/call-center');
  revalidatePath('/admin/leads');
  revalidatePath(`/admin/leads/${leadId}`);
  revalidatePath('/admin/schedule');
  return ok({ id: leadId });
}

/**
 * @deprecated Use {@link swapLeadProperty}. Kept as a thin alias for the existing
 * post-outcome re-engagement call site (pr.md §7.5.2 unified both entry points).
 */
export async function reengageLead(
  leadId: string,
  newListingId: string,
): Promise<ServerActionResult<{ id: string }>> {
  return swapLeadProperty(leadId, newListingId);
}

export interface SimilarListing {
  id: string;
  title: string;
  price: string;
  sub_city: string;
  bedrooms: number | null;
  thumbnail: string | null;
}

/**
 * Similar-listing candidates for the Scenario-A recommendation panel (§4.7):
 * same sub-city + contract type, price within ±20%, bedrooms ±1, newest first.
 */
export async function getSimilarListings(listingId: string): Promise<ServerActionResult<SimilarListing[]>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const base = await prisma.listing.findUnique({
    where: { id: listingId },
    select: { sub_city_id: true, purpose: true, price: true, property_metadata: { select: { bedrooms: true } } },
  });
  if (!base) return err('NOT_FOUND', 'Listing not found.');

  const price = new Decimal(base.price.toString());
  const lo = price.times('0.8').toFixed(2);
  const hi = price.times('1.2').toFixed(2);
  const beds = base.property_metadata?.bedrooms ?? null;

  const rows = await prisma.listing.findMany({
    where: {
      id: { not: listingId },
      sub_city_id: base.sub_city_id,
      purpose: base.purpose,
      status: 'active',
      deleted_at: null,
      price: { gte: lo, lte: hi },
      ...(beds != null ? { property_metadata: { bedrooms: { gte: beds - 1, lte: beds + 1 } } } : {}),
    },
    orderBy: { created_at: 'desc' },
    take: 8,
    select: {
      id: true, title: true, price: true,
      sub_city: { select: { name: true } },
      property_metadata: { select: { bedrooms: true } },
      media: { where: { is_primary: true }, select: { watermarked_url: true }, take: 1 },
    },
  });

  return ok(rows.map((r) => ({
    id: r.id,
    title: r.title,
    price: r.price.toString(),
    sub_city: r.sub_city.name,
    bedrooms: r.property_metadata?.bedrooms ?? null,
    thumbnail: r.media[0]?.watermarked_url ?? null,
  })));
}
