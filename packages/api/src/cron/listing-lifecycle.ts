import prisma from '@Gezalink/database/client';
import { transitionListings } from '../listing-transition';

// ============================================================================
// LISTING LIFECYCLE CRON SERVICE (v2, S2.3; reminders S4.4)
// ============================================================================
//
// v1 demoted a listing 30 days after its last renewal and soft-deleted it at 60. Both are gone: they keyed on
// `last_renewed_at`, which for every migrated listing is months old, so the first run after the S2.3 migration would have deleted
// the whole marketplace and wiped the D16 grace period. v2 has one clock, `expires_at` (set when a slot is attached: cutover + 60
// days for a migrated listing), and one terminal action, expiry (spec listing-lifecycle §1):
//
//   active | paused | under_offer  --(expires_at passed)-->  expired     (renewable; never deleted by this job)
//
// plus the T-7d and T-1d reminders to the lister (S4.4: `_remind_listing_expiry` queues a bilingual `listing.slot_expiring`
// notice for every live listing, once per expiry date, so a second run the same day sends nothing and a renewal is reminded again).
//
// Advisory lock ID: 2001
// Schedule: daily at 02:00 UTC  ("0 2 * * *")

export interface ListingLifecycleResult {
  expired: number;
  remindedSevenDays: number;
  remindedOneDay: number;
  timestamp: string;
}

const LIVE = ['active', 'paused', 'under_offer'] as const;

export async function processListingLifecycleCron(): Promise<ListingLifecycleResult> {
  const now = new Date();

  // ── Step 0: reminders at T-7d and T-1d ───────────────────────────────────
  // Queued in the database, in one statement per window, so a listing is never reminded twice for the same expiry date.
  const [sevenDay, oneDay] = await Promise.all([
    prisma.$queryRaw<{ n: number }[]>`SELECT public._remind_listing_expiry(7) AS n`,
    prisma.$queryRaw<{ n: number }[]>`SELECT public._remind_listing_expiry(1) AS n`,
  ]);
  const remindedSevenDays = Number(sevenDay[0]?.n ?? 0);
  const remindedOneDay = Number(oneDay[0]?.n ?? 0);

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
    `[cron/listing-lifecycle] expired=${expired} reminded-7d=${remindedSevenDays} reminded-1d=${remindedOneDay}`,
  );

  return {
    expired,
    remindedSevenDays,
    remindedOneDay,
    timestamp: now.toISOString(),
  };
}
