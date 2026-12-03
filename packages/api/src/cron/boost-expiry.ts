import { prisma } from '@Gezalink/database';

import { expireDue, refreshListingQuality, runBoostTick, type BoostTickResult } from '../modules/billing';

/** Everything the job touches, injectable so a test can run it inside a rolled-back transaction. */
export interface BoostExpiryDeps {
  db: Pick<typeof prisma, '$queryRaw'>;
}

const defaultDeps: BoostExpiryDeps = { db: prisma };

// ============================================================================
// BOOST EXPIRY CRON  (v2 S4.5, spec monetization §4; folds in S4.3's entitlement-expiry)
// ============================================================================
//
// Three independent passes, each its own statement (so its own transaction: a failure in one cannot undo another, and none holds
// locks while the next runs):
//
//   1. `_boost_tick`   ends the boosts whose time is up, brings queued Featured boosts forward into room a cancellation freed, starts
//                      the ones whose date has come (and tells the lister), and warns once, a day before a boost ends. It takes the
//                      per-city Featured locks first, in a fixed order, so a lister applying a boost waits for it instead of crossing it.
//   2. `_expire_entitlements`   unspent stock past its `valid_until` becomes `expired` (what `entitlement-expiry` did, S4.3).
//   3. `_refresh_listing_quality`   the tie-breaker of the "Recommended" sort. Hourly (the first run of each hour), not every pass:
//                      it reads every discoverable listing and only separates listings whose rank clock is equal.
//
// What the display reads does not depend on this job running on time: a boost is live while `status = active AND starts_at <= now()
// AND ends_at > now()` (view `active_listing_boosts`), so a late run delays a queued boost's start by minutes and nothing else.
//
// Postgres lock id: 2019 (apps/api's CRON_JOBS registry; 2002 was the v1 boost-expiry and is retired, 2018 was entitlement-expiry)
// Schedule: every 5 minutes

export interface BoostExpiryResult extends BoostTickResult {
  entitlements_expired: number;
  quality_refreshed: number | null;
  timestamp: string;
}

export async function processBoostExpiryCron(
  now: Date = new Date(),
  { db }: BoostExpiryDeps = defaultDeps,
): Promise<BoostExpiryResult> {
  const tick = await runBoostTick(db);
  const { expired } = await expireDue(db);
  const quality = now.getUTCMinutes() < 5 ? await refreshListingQuality(db) : null;
  return { ...tick, entitlements_expired: expired, quality_refreshed: quality, timestamp: now.toISOString() };
}
