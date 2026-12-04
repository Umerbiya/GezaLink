import { prisma } from '@Gezalink/database';

/** Everything the job touches, injectable so a test can run it inside a rolled-back transaction. */
export interface OfferExpiryDeps {
  db: Pick<typeof prisma, '$queryRaw'>;
}

const defaultDeps: OfferExpiryDeps = { db: prisma };

// ============================================================================
// OFFER EXPIRY CRON  (v2 S5.2, spec engagement §2, rewritten for the v2 offers)
// ============================================================================
//
// One statement the database does atomically: `_expire_offers` takes every `pending` or `countered` offer whose `expires_at`
// (the last move + `offer_response_hours`, default 72) has passed, moves it to `expired` under the guard entity `offer`, writes the
// `expired` event and posts the card into the thread (which tells both sides through the message push). Rows another transaction holds
// are skipped, so a seeker who is countering at that moment is never overtaken: the next run takes the offer if it is still due.
//
// The v1 job of the same name (lock 2011) ran against the archived brokerage offers and was removed in S2.2; this one reads only `offers`.
//
// Postgres lock id: 2022 (apps/api's CRON_JOBS registry; 2011 is retired and never reused)
// Schedule: every 15 minutes ("5,20,35,50 * * * *"): a 72-hour window needs no finer granularity, and an expired offer should not linger an hour

export interface OfferExpiryResult {
  expired: number;
  timestamp: string;
}

export async function processOfferExpiryCron(now: Date = new Date(), { db }: OfferExpiryDeps = defaultDeps): Promise<OfferExpiryResult> {
  const rows = await db.$queryRaw<{ n: number }[]>`SELECT public._expire_offers() AS n`;
  return { expired: Number(rows[0]?.n ?? 0), timestamp: now.toISOString() };
}
