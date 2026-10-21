'use server';

import { prisma } from '@Gezalink/database';
import { getCurrentSystemConfig } from '../system-config-core';
import { dispatchNotification } from '../notify-core';
import { transitionListing } from '../listing-transition';
import { authorizeOwnerListing } from './owner-authz';

export type Result<T = void> = { data?: T; error?: string };

const RENEWAL_WINDOW_DAYS = 30;
const ARCHIVE_WINDOW_DAYS = 90;

export async function renewListing(listingId: string): Promise<Result> {
  const { user, listing, error } = await authorizeOwnerListing('owner_listing.edit', listingId);
  if (error) return { error };

  // Renewal is valid for active listings or expired ones within the 90-day archive window
  const isActive = listing.status === 'active';
  const isExpiredWithinWindow =
    listing.status === 'expired' &&
    listing.expires_at &&
    listing.expires_at > new Date(Date.now() - ARCHIVE_WINDOW_DAYS * 24 * 60 * 60 * 1000);

  if (!isActive && !isExpiredWithinWindow) {
    return { error: 'RENEWAL_NOT_ALLOWED' };
  }

  const now = new Date();
  const newExpiresAt = new Date(now.getTime() + RENEWAL_WINDOW_DAYS * 24 * 60 * 60 * 1000);

  try {
    await prisma.$transaction(async (tx) => {
      await transitionListing(tx, listingId, 'active');
      await tx.listing.update({
        where: { id: listingId },
        data: {
          last_renewed_at: now,
          expires_at: newExpiresAt,
          is_demoted: false,
          is_public: true,
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'listing_edit',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: user.id,
          note: 'owner_renewed',
        },
      });
    });

    return { data: undefined };
  } catch (err: unknown) {
    console.error('Renew listing error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function requestBoost(listingId: string, durationDays: number): Promise<Result> {
  const { user, listing, error } = await authorizeOwnerListing('owner_listing.edit', listingId);
  if (error) return { error };

  if (listing.status !== 'active') return { error: 'LISTING_NOT_ACTIVE' };

  if (![7, 14, 30].includes(durationDays)) return { error: 'INVALID_DURATION' };

  // Check for an already pending boost request
  const existingPending = await prisma.listingBoostRecord.findFirst({
    where: { listing_id: listingId, status: 'pending' },
  });
  if (existingPending) return { error: 'BOOST_ALREADY_PENDING' };

  // §6.6 — soft per-subcity cap pre-check. Authoritative enforcement happens at
  // activation (admin boostListing); rejecting here avoids queuing a request that
  // can never be activated because the subcity's Featured section is already full.
  const config = await getCurrentSystemConfig();
  const cap = config?.boost_cap_per_subcity ?? 10;
  const activeBoosts = await prisma.listing.count({
    where: { sub_city_id: listing.sub_city_id, is_boosted: true, status: 'active' },
  });
  if (cap <= 0 || activeBoosts >= cap) return { error: 'BOOST_CAP_REACHED' };

  try {
    await prisma.listingBoostRecord.create({
      data: {
        listing_id: listingId,
        requested_by_id: user.id,
        duration_days: durationDays,
        status: 'pending',
        amount: null,
      },
    });

    // Notify subcity admin
    const activeAdmin = await prisma.subCityAdminProfile.findFirst({
      where: { assigned_sub_city_id: listing.sub_city_id, is_active: true },
      orderBy: { created_at: 'asc' },
    });

    if (activeAdmin) {
      await dispatchNotification({
        channel: 'in_app',
        template: 'boost_requested',
        recipient: '',
        recipient_id: activeAdmin.id,
        entity_type: 'listing',
        entity_id: listingId,
        vars: {
          listing_title: listing.title,
          duration_days: durationDays.toString(),
        },
      }).catch((e) => console.error('Boost notification error:', e));
    }

    return { data: undefined };
  } catch (err: unknown) {
    console.error('Request boost error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function getBoostStatus(listingId: string): Promise<Result<{
  is_boosted: boolean;
  boosted_at: Date | null;
  pending_request: any | null;
  last_expired: any | null;
}>> {
  const { listing, error } = await authorizeOwnerListing('owner_listing.read', listingId);
  if (error) return { error };

  try {
    const allRecords = await prisma.listingBoostRecord.findMany({
      where: { listing_id: listingId },
      orderBy: { created_at: 'desc' },
      take: 5,
    });

    const pending = allRecords.find((r) => r.status === 'pending') ?? null;
    const lastExpired = allRecords.find((r) => r.expires_at && r.expires_at < new Date()) ?? null;

    return {
      data: {
        is_boosted: listing.is_boosted,
        boosted_at: listing.boosted_at,
        pending_request: pending,
        last_expired: lastExpired,
      },
    };
  } catch (err: unknown) {
    console.error('Get boost status error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}
