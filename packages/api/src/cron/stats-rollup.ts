import { prisma } from '@Gezalink/database';

/** Everything the job touches, injectable so a test can run it inside a rolled-back transaction. */
export interface StatsRollupDeps {
  db: Pick<typeof prisma, '$queryRaw'>;
}

const defaultDeps: StatsRollupDeps = { db: prisma };

// ============================================================================
// STATS ROLLUP CRON  (v2 S5.4, spec engagement §6)
// ============================================================================
//
// One statement the database does atomically: `_stats_rollup` (service role)
//
//   - makes the `listing_events` month partitions (last month, this month and the next two), so a write never lands in the catch-all;
//   - recomputes `listing_daily_stats` for every Addis Ababa day that could have changed from the append-only event log: today and
//     yesterday, or every day since the last run after an outage (at most 60). Impressions are counted raw, detail views once per person
//     (or browser) per day, reveals once per person per day. The upsert replaces the day's row, and events only ever grow, so a run that
//     is repeated or overlapped writes the same numbers.
//
// The numbers a lister sees therefore lag their events by up to an hour.
//
// Partition maintenance (S7.2): `_ensure_listing_event_partitions` also moves any rows that landed in the default partition into a
// month partition of their own, and after the rollup this job drops the month partitions older than LISTING_EVENTS_KEEP_MONTHS
// (`_drop_listing_event_partitions`). Only the rollup reads raw events, at most 60 days back; the per-day numbers stay in
// `listing_daily_stats`. `default_rows` is what is still in the default partition afterwards: anything but 0 needs a look.
//
// Postgres lock id: 2024 (apps/api's CRON_JOBS registry)
// Schedule: hourly at minute 12 ("12 * * * *")

/** Raw `listing_events` are kept 13 months (a year of history plus the month in progress); the analytics read `listing_daily_stats`. */
export const LISTING_EVENTS_KEEP_MONTHS = 13;

export interface StatsRollupResult {
  rows_written: number;
  days_covered: number;
  partitions_made: number;
  partitions_dropped: number;
  default_rows: number;
  timestamp: string;
}

export async function processStatsRollupCron(now: Date = new Date(), { db }: StatsRollupDeps = defaultDeps): Promise<StatsRollupResult> {
  const rows = await db.$queryRaw<Array<{ rows_written: number; days_covered: number; partitions_made: number }>>`
    SELECT rows_written, days_covered, partitions_made FROM public._stats_rollup(NULL::integer)`;
  const r = rows[0];
  const [maintenance] = await db.$queryRaw<Array<{ dropped: number; default_rows: bigint }>>`
    SELECT public._drop_listing_event_partitions(${LISTING_EVENTS_KEEP_MONTHS}::integer) AS dropped,
           public._listing_events_default_rows() AS default_rows`;
  return {
    rows_written: Number(r?.rows_written ?? 0),
    days_covered: Number(r?.days_covered ?? 0),
    partitions_made: Number(r?.partitions_made ?? 0),
    partitions_dropped: Number(maintenance?.dropped ?? 0),
    default_rows: Number(maintenance?.default_rows ?? 0),
    timestamp: now.toISOString(),
  };
}
