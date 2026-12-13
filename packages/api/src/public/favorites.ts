'use server';

import { prisma } from '@Gezalink/database';
import { assertCan } from '../core/permissions';
import { requireActiveUser } from '../core/require-active-user';
export async function toggleFavorite(listingId: string) {
  try {
    const gate = await requireActiveUser({ write: true });
    if (!gate.ok) return { data: null, error: gate.error };
    assertCan(gate.actor, 'account.own_data', { ownerId: gate.actor.id });
    const profileId = gate.actor.id;

    const existing = await prisma.userFavorite.findUnique({
      where: {
        profile_id_listing_id: {
          profile_id: profileId,
          listing_id: listingId,
        },
      },
    });

    if (existing) {
      await prisma.userFavorite.delete({
        where: { id: existing.id },
      });
      return { data: { status: 'removed' }, error: null };
    } else {
      await prisma.userFavorite.create({
        data: {
          profile_id: profileId,
          listing_id: listingId,
        },
      });
      return { data: { status: 'added' }, error: null };
    }
  } catch (e: unknown) {
    console.error('[toggleFavorite]', e);
    return { data: null, error: 'Failed to toggle favorite' };
  }
}
export async function syncGuestFavorites(listingIds: string[]) {
  try {
    const gate = await requireActiveUser({ write: true });
    if (!gate.ok) return { data: null, error: gate.error };
    assertCan(gate.actor, 'account.own_data', { ownerId: gate.actor.id });
    const profileId = gate.actor.id;

    if (!listingIds || listingIds.length === 0) return { data: { synced: 0 }, error: null };

    // Filter to only valid listings to avoid foreign key errors
    const validListings = await prisma.listing.findMany({
      where: { id: { in: listingIds } },
      select: { id: true },
    });

    const validIds = validListings.map(l => l.id);

    if (validIds.length === 0) return { data: { synced: 0 }, error: null };

    // Insert all valid ids, ignoring duplicates
    let synced = 0;
    for (const listingId of validIds) {
      try {
        await prisma.userFavorite.upsert({
          where: {
            profile_id_listing_id: { profile_id: profileId, listing_id: listingId }
          },
          update: {}, // do nothing if exists
          create: {
            profile_id: profileId,
            listing_id: listingId
          }
        });
        synced++;
      } catch (e) {
        // Ignore individual failures (e.g., concurrency)
      }
    }

    return { data: { synced }, error: null };
  } catch (e: unknown) {
    console.error('[syncGuestFavorites]', e);
    return { data: null, error: 'Failed to sync favorites' };
  }
}
export async function getUserFavorites() {
  try {
    const gate = await requireActiveUser({ write: false });
    if (!gate.ok) return { data: null, error: gate.error };
    assertCan(gate.actor, 'account.own_data', { ownerId: gate.actor.id });
    const profileId = gate.actor.id;

    const favorites = await prisma.userFavorite.findMany({
      where: { profile_id: profileId },
      select: { listing_id: true }
    });

    return { data: favorites.map(f => f.listing_id), error: null };
  } catch (e: unknown) {
    console.error('[getUserFavorites]', e);
    return { data: null, error: 'Failed to get favorites' };
  }
}
