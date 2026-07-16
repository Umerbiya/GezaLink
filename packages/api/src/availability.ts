'use server';

import { prisma, type ListingStatus } from '@Gezalink/database';
import Decimal from 'decimal.js';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';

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

  revalidatePath(`/dashboard/call-center/lead/${leadId}`);
  return ok({ id: leadId });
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
  input: { reason: UnavailableReason; new_price?: string; return_date?: string },
): Promise<ServerActionResult<{ id: string }>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { status: true, listing_id: true } });
  if (!lead) return err('NOT_FOUND', 'Lead not found.');

  const listingStatus = REASON_TO_LISTING_STATUS[input.reason];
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

    revalidatePath(`/dashboard/call-center/lead/${leadId}`);
    return ok({ id: leadId });
  } catch (e) {
    console.error('[markAvailabilityUnavailable]', e);
    return err('INTERNAL', 'Failed to record availability.');
  }
}

/**
 * Stage 7.5 — Re-engagement. After a non-closing showing outcome (Not Interested
 * / Needs Follow-up / No-show / Owner Cancelled) the lead stays alive; the Call
 * Center points it at ANOTHER property and loops back through Stage 5→6 without
 * re-qualifying. Re-points `lead.listing_id` and resets the lead to `qualified`
 * so the operator re-verifies the NEW property's availability before scheduling.
 */
export async function reengageLead(
  leadId: string,
  newListingId: string,
): Promise<ServerActionResult<{ id: string }>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: { id: true, status: true, listing_id: true },
  });
  if (!lead) return err('NOT_FOUND', 'Lead not found.');
  if (newListingId === lead.listing_id) return err('VALIDATION_ERROR', 'Pick a different property.');

  // Not once the lead is progressing on the current property.
  const LOCKED = ['negotiating', 'offer_submitted', 'counter_offer', 'agreement_reached', 'converted'];
  if (LOCKED.includes(lead.status)) {
    return { data: null, error: appError('CONFLICT', 'This lead is already in negotiation or closed.') };
  }
  // Not while a showing is still live for this lead.
  const active = await prisma.showingRequest.findFirst({
    where: { lead_id: leadId, status: { in: ['requested', 'scheduled', 'in_progress'] } },
    select: { id: true },
  });
  if (active) {
    return { data: null, error: appError('CONFLICT', 'Finish the current showing before re-pointing this lead.') };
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

  await prisma.$transaction(async (tx) => {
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
        note: 'Lead re-engaged onto another property (Stage 7.5)',
      },
    });
  });

  revalidatePath(`/dashboard/call-center/lead/${leadId}`);
  return ok({ id: leadId });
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
