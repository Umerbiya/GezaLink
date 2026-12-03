import { prisma } from '@Gezalink/database';

/** Everything the job touches, injectable so a test can run it inside a rolled-back transaction. */
export interface OrderExpiryDeps {
  db: Pick<typeof prisma, '$queryRaw'>;
}

const defaultDeps: OrderExpiryDeps = { db: prisma };

// ============================================================================
// ORDER EXPIRY CRON  (v2 S4.2, spec monetization §2)
// ============================================================================
//
// Two statements on `orders`, each one the database does atomically:
//
//   1. remind    An `awaiting_payment` order whose payment window ends within 24 hours is told once (`order.reminder`),
//                `reminded_at` making it fire only once per order.
//   2. expire    An `awaiting_payment` order past its `expires_at` becomes `expired` (`_expire_orders`), audited and
//                told to its buyer (`order.expired`). Spec §2 says a target listing goes back to `draft`; S4.2 has no
//                listing that is ever `pending_payment` yet (S4.4 adds the posting-fee flow that puts one there), so
//                that half of `_expire_orders` is a documented no-op until that phase ships — see the migration.
//
// The reminder runs first so an order reminded today and expired tomorrow gets both messages in the right order.
//
// Postgres lock id: 2017 (apps/api's CRON_JOBS registry)
// Schedule: hourly ("0 * * * *") — a 72-hour window needs finer granularity than the daily crons

export interface OrderExpiryResult {
  reminded: number;
  expired: number;
  timestamp: string;
}

export async function processOrderExpiryCron(now: Date = new Date(), { db }: OrderExpiryDeps = defaultDeps): Promise<OrderExpiryResult> {
  const reminded = await db.$queryRaw<{ n: number }[]>`SELECT public._remind_order_expiry() AS n`;
  const expired = await db.$queryRaw<{ n: number }[]>`SELECT public._expire_orders() AS n`;
  return {
    reminded: Number(reminded[0]?.n ?? 0),
    expired: Number(expired[0]?.n ?? 0),
    timestamp: now.toISOString(),
  };
}
