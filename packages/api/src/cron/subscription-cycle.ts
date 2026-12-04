import { prisma } from '@Gezalink/database';

import { loadSessionActor } from '../core/actor';
import { withUser } from '../rpc-core';
import {
  ensureRenewalOrder,
  listRenewalsDue,
  markRenewalNotified,
  runSubscriptionTick,
  type RenewalDue,
  type SubscriptionTickResult,
} from '../modules/billing';

/** Everything the job touches, injectable so a test can run it inside a rolled-back transaction. */
export interface SubscriptionCycleDeps {
  db: Pick<typeof prisma, '$queryRaw'>;
  /** Opens the renewal order of one subscription as its owner (the quote, the reference and the audit trail are the ordinary ones). */
  openRenewal: (due: RenewalDue) => Promise<void>;
}

async function openRenewalAsOwner(due: RenewalDue): Promise<void> {
  await withUser({ id: due.user_id }, async (tx) => {
    const actor = await loadSessionActor(tx);
    if (!actor) throw new Error('profile_not_found');
    await ensureRenewalOrder(tx, actor, due.subscription_id);
  });
}

const defaultDeps: SubscriptionCycleDeps = { db: prisma, openRenewal: openRenewalAsOwner };

// ============================================================================
// SUBSCRIPTION CYCLE CRON  (v2 S4.6, spec monetization §5)
// ============================================================================
//
// Two passes. The first is one SQL statement (`_subscription_tick`, so one transaction):
//
//   period end   an active subscription whose paid period is over: cancel_at_period_end -> cancelled; otherwise -> past_due, with
//                grace_until = end + 7 days. Its listings stay live to the grace end, nothing new can take a slot, the member badge goes.
//   grace end    past_due and grace over -> lapsed: the listings no single slot covers are paused (newest-ranked first) and the user is told.
//   plan change  a downgrade whose period end has come: the new plan; the listings beyond its quota are trimmed like a lapse.
//   credits      the next month of boost credits for every subscription whose window has begun (a yearly plan is twelve windows).
//
// The second opens renewal orders and sends the reminders. A renewal order needs the quote and the reference generator, so it is made
// in TypeScript, as the subscriber: at T-7 (an order and a reminder), at T-1 (an order if the T-7 one expired, and the second
// reminder) and, while past_due, a fresh order whenever the last one expired. The window is marked done only AFTER the order is open, so
// an order that could not be made (the plan is no longer on sale, the user is suspended) is tried again on the next pass and nobody is
// told "pay your renewal" with nothing to pay.
//
// Postgres lock id: 2020 (apps/api's CRON_JOBS registry)
// Schedule: hourly, at minute 7

export interface SubscriptionCycleResult extends SubscriptionTickResult {
  renewal_orders_opened: number;
  renewal_notices: number;
  renewal_failed: number;
  timestamp: string;
}

export async function processSubscriptionCycleCron(
  now: Date = new Date(),
  { db, openRenewal }: SubscriptionCycleDeps = defaultDeps,
): Promise<SubscriptionCycleResult> {
  const tick = await runSubscriptionTick(db);

  let opened = 0;
  let notices = 0;
  let failed = 0;
  for (const due of await listRenewalsDue(db)) {
    try {
      if (!due.open_order_id) {
        await openRenewal(due);
        opened += 1;
      }
      if (due.due_window === '7d' || due.due_window === '1d') {
        await markRenewalNotified(db, due.subscription_id, due.due_window);
        notices += 1;
      }
    } catch (e) {
      failed += 1;
      console.error(`[cron/subscription-cycle] renewal ${due.subscription_id} (${due.due_window}) not opened:`, e instanceof Error ? e.message : e);
    }
  }

  console.log(
    `[cron/subscription-cycle] past_due=${tick.past_due} lapsed=${tick.lapsed} cancelled=${tick.cancelled} plan_changes=${tick.plan_changes} ` +
      `credit_windows=${tick.credit_windows} paused=${tick.listings_paused} renewal_orders=${opened} notices=${notices} failed=${failed}`,
  );
  return { ...tick, renewal_orders_opened: opened, renewal_notices: notices, renewal_failed: failed, timestamp: now.toISOString() };
}
