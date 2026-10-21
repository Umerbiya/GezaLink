'use server';

import { prisma } from '@Gezalink/database';
import { getServerSession } from '../auth';

/**
 * Recently-viewed sync + recording (web marketplace §2.6 / §7.1). Mirrors the
 * favorites contract: session-guarded, FK-filtered, idempotent upserts.
 */

/**
 * Bulk-merge a guest's localStorage recently-viewed list on login. The input is
 * most-recent-first; we assign decreasing `viewed_at` to preserve that order for
 * listings the profile hasn't already recorded. Existing rows are left untouched
 * (server `viewed_at` is authoritative and never downgraded).
 */
// permissions: n/a — confined to the signed-in user's own rows: the session user id is the only key the query uses
export async function syncGuestRecentlyViewed(listingIds: string[]) {
  try {
    const { data: session } = await getServerSession();
    if (!session?.user?.id) return { data: null, error: 'Not authenticated' };
    if (!listingIds || listingIds.length === 0) return { data: { synced: 0 }, error: null };

    const profileId = session.user.id;

    const valid = await prisma.listing.findMany({
      where: { id: { in: listingIds } },
      select: { id: true },
    });
    const validSet = new Set(valid.map((l) => l.id));
    const ordered = listingIds.filter((id) => validSet.has(id));
    if (ordered.length === 0) return { data: { synced: 0 }, error: null };

    const now = Date.now();
    let synced = 0;
    for (let i = 0; i < ordered.length; i++) {
      try {
        await prisma.recentlyViewed.upsert({
          where: { profile_id_listing_id: { profile_id: profileId, listing_id: ordered[i] } },
          update: {}, // keep existing (authoritative) viewed_at
          create: {
            profile_id: profileId,
            listing_id: ordered[i],
            viewed_at: new Date(now - i * 1000),
          },
        });
        synced++;
      } catch {
        /* ignore individual failures (concurrency) */
      }
    }

    return { data: { synced }, error: null };
  } catch (e) {
    console.error('[syncGuestRecentlyViewed]', e);
    return { data: null, error: 'Failed to sync recently viewed' };
  }
}

/** Record (or bump) a single listing view for the signed-in profile. */
// permissions: n/a — confined to the signed-in user's own rows: the session user id is the only key the query uses
export async function recordView(listingId: string) {
  try {
    const { data: session } = await getServerSession();
    if (!session?.user?.id) return { data: null, error: 'Not authenticated' };

    await prisma.recentlyViewed.upsert({
      where: {
        profile_id_listing_id: { profile_id: session.user.id, listing_id: listingId },
      },
      update: { viewed_at: new Date() },
      create: { profile_id: session.user.id, listing_id: listingId },
    });
    return { data: { ok: true }, error: null };
  } catch (e) {
    console.error('[recordView]', e);
    return { data: null, error: 'Failed to record view' };
  }
}

/** Most-recent-first listing IDs for the signed-in profile (max 50). */
// permissions: n/a — confined to the signed-in user's own rows: the session user id is the only key the query uses
export async function listRecentlyViewed() {
  try {
    const { data: session } = await getServerSession();
    if (!session?.user?.id) return { data: null, error: 'Not authenticated' };

    const rows = await prisma.recentlyViewed.findMany({
      where: { profile_id: session.user.id },
      orderBy: { viewed_at: 'desc' },
      take: 50,
      select: { listing_id: true },
    });
    return { data: rows.map((r) => r.listing_id), error: null };
  } catch (e) {
    console.error('[listRecentlyViewed]', e);
    return { data: null, error: 'Failed to load recently viewed' };
  }
}
