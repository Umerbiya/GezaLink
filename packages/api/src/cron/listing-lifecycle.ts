import prisma from '@Gezalink/database/client';
import { notifyInApp } from '../notify-core';
import { transitionListings } from '../listing-transition';

// ============================================================================
// LISTING LIFECYCLE CRON SERVICE (v2, S2.3)
// ============================================================================
//
// v1 demoted a listing 30 days after its last renewal and soft-deleted it at 60. Both are gone: they keyed on
// `last_renewed_at`, which for every migrated listing is months old, so the first run after the S2.3 migration would have deleted
// the whole marketplace and wiped the D16 grace period. v2 has one clock, `expires_at` (set when a slot is attached: cutover + 60
// days for a migrated listing), and one terminal action, expiry (spec listing-lifecycle §1):
//
//   active | paused | under_offer  --(expires_at passed)-->  expired     (renewable; never deleted by this job)
//
// plus the T-7d and T-1d reminders to the lister. Each reminder is sent once: the daily run only matches a listing whose
// `expires_at` falls inside that day's one-day window.
//
// Advisory lock ID: 2001
// Schedule: daily at 02:00 UTC  ("0 2 * * *")

export interface ListingLifecycleResult {
  expired: number;
  remindedSevenDays: number;
  remindedOneDay: number;
  timestamp: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const LIVE = ['active', 'paused', 'under_offer'] as const;

export async function processListingLifecycleCron(): Promise<ListingLifecycleResult> {
  const now = new Date();
  const at = (days: number) => new Date(now.getTime() + days * DAY_MS);

  // ── Step 0: reminders at T-7d and T-1d ───────────────────────────────────
  const [sevenDay, oneDay] = await Promise.all([
    prisma.listing.findMany({
      where: { status: 'active', deleted_at: null, expires_at: { gte: at(6), lt: at(7) } },
      select: { id: true, title: true, owner_id: true },
    }),
    prisma.listing.findMany({
      where: { status: 'active', deleted_at: null, expires_at: { gte: now, lt: at(1) } },
      select: { id: true, title: true, owner_id: true },
    }),
  ]);

  // notifyInApp is best-effort per recipient so one bad row can't abort the cron.
  for (const [rows, days, template] of [
    [sevenDay, 7, 'listing_demotion_warning'],
    [oneDay, 1, 'listing_deletion_warning'],
  ] as const) {
    for (const listing of rows) {
      await notifyInApp({
        recipientId: listing.owner_id,
        template,
        title: 'Renew Your Listing',
        body: `"${listing.title}" expires in ${days} ${days === 1 ? 'day' : 'days'}. Renew it to keep it visible.`,
        deepLink: `/listing/${listing.id}`,
        entityType: 'listing',
        entityId: listing.id,
        payload: { listing_title: listing.title, days_remaining: days },
      });
    }
  }

  // ── Step 1: expire listings whose expires_at has passed ───────────────────
  // Through _transition_listings, which only moves rows still at `from`: a listing renewed or removed between the read and
  // the write is skipped, not overwritten. One batch per live status, because the guard checks each edge.
  let expired = 0;
  for (const status of LIVE) {
    const due = await prisma.listing.findMany({
      where: { deleted_at: null, status, expires_at: { lt: now } },
      select: { id: true },
    });
    expired += await transitionListings(prisma, due.map((l) => l.id), 'expired', status);
  }

  console.log(
    `[cron/listing-lifecycle] expired=${expired} reminded-7d=${sevenDay.length} reminded-1d=${oneDay.length}`,
  );

  return {
    expired,
    remindedSevenDays: sevenDay.length,
    remindedOneDay: oneDay.length,
    timestamp: now.toISOString(),
  };
}
