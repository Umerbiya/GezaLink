import { prisma } from '@Gezalink/database';

import { expireDue } from '../modules/billing/entitlements';

/** Everything the job touches, injectable so a test can run it inside a rolled-back transaction. */
export interface EntitlementExpiryDeps {
  db: Pick<typeof prisma, '$queryRaw'>;
}

const defaultDeps: EntitlementExpiryDeps = { db: prisma };

// ============================================================================
// ENTITLEMENT EXPIRY CRON  (v2 S4.3, spec monetization §3)
// ============================================================================
//
// One statement, the database does it atomically (`_expire_entitlements`): an `available` entitlement whose `valid_until` has passed
// becomes `expired` and gets a ledger row. Stock with no `valid_until` (what an order bought, and credits) never runs out, and a
// `consumed` row is never touched: the listing it backs has its own clock (the `listing-lifecycle` cron).
//
// S4.5 folds this into `boost-expiry` (spec §4: that cron also ends boosts and starts scheduled ones); until `listing_boosts` exists
// it is a job of its own.
//
// Postgres lock id: 2018 (apps/api's CRON_JOBS registry)
// Schedule: hourly ("5 * * * *"): a grant given a few hours of life should not outlive them by a day

export interface EntitlementExpiryResult {
  expired: number;
  timestamp: string;
}

export async function processEntitlementExpiryCron(
  now: Date = new Date(),
  { db }: EntitlementExpiryDeps = defaultDeps,
): Promise<EntitlementExpiryResult> {
  const { expired } = await expireDue(db);
  return { expired, timestamp: now.toISOString() };
}
