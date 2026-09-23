'use server';

import { prisma, type ListingStatus } from '@Gezalink/database';
import Decimal from 'decimal.js';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { notifyInApp, dispatchNotification } from './notifications';
import { createListerVerificationTask } from './lister-verification-core';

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
  if (!profile || !['super_admin', 'call_center_agent'].includes(profile.role)) return null;
  return profile;
}

/** Scenario B — owner/broker confirmed the property is available. Unlocks Stage 6. */
export async function markAvailabilityConfirmed(leadId: string): Promise<ServerActionResult<{ id: string }>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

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
 * Scenario C — the agent could NOT reach the lister to confirm availability
 * (Path A Stage 5, §3 Obj 4). Distinct from Unavailable (Scenario A, which is a
 * confirmed negative): here the lister is simply unresponsive, so the chase is
 * tracked as a Lister Verification Task (its own queue/SLA) rather than closing
 * the lead. The lead stays where it is — the showing can resume once the lister
 * is reached and confirms availability.
 */
export async function markListerUnreachable(leadId: string): Promise<ServerActionResult<{ taskId: string }>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { id: true, listing_id: true } });
  if (!lead) return err('NOT_FOUND', 'Lead not found.');

  try {
    const task = await prisma.$transaction(async (tx) => {
      const { id } = await createListerVerificationTask(tx, {
        listingId: lead.listing_id,
        trigger: 'availability_check',
        leadId: lead.id,
      });
      await tx.auditLog.create({
        data: {
          action: 'availability_verified',
          entity_type: 'lead',
          entity_id: leadId,
          actor_id: actor.id,
          note: 'Lister unreachable during availability check — Lister Verification Task opened (§3 Obj 4)',
        },
      });
      return id;
    });

    revalidatePath(`/admin/call-center/lead/${leadId}`);
    revalidatePath('/admin/call-center/lister-verification');
    return ok({ taskId: task });
  } catch (e) {
    console.error('[markListerUnreachable]', e);
    return err('INTERNAL', 'Failed to open the verification task.');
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
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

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
      await tx.lead.update({ where: { id: leadId }, data: { status: 'archived' } });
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
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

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
        data: { status: 'qualified', listing_id: newListingId },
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
