/**
 * `engagement` — event capture and lister analytics (S5.4, spec `engagement.md` §6).
 *
 * Capture. Two events only a client can see are reported through `recordListingEvents`: an impression (a card was shown in a search result,
 * a carousel or the Premium strip) and a detail view. Everything else is written by the server in the transaction that causes it: a
 * favorite, a conversation, an offer and a viewing by triggers on their tables, a reveal by `_reveal_phone`. The SQL function ignores events
 * for a listing nobody can see and the lister's own views, and trusts a `premium` / `featured` source only while that boost is live. The log
 * is `listing_events` (append only, partitioned by month); the cron `stats-rollup` folds the last days of it into `listing_daily_stats`
 * every hour, so a counter lags its events by up to an hour.
 *
 * Reads. The counters (all time, last 7 and 30 days) are for every lister: `listMyListingStats`, and the `totals` of `getListingAnalytics`.
 * The 30 or 90 day trend, the split by source (organic, Premium, Featured) and the comparison with the median of similar listings
 * (`trend`) come only to a lister whose plan has `analytics = true` (an active or past-due subscription): for anyone else `trend` is null
 * and the SQL function itself refuses (`analytics_not_in_plan`). A lister sees counts only, never who revealed a number or who looked.
 *
 * Authorization: reads ask `analytics.listing` (a `read` key: the lister's own listing; a suspended lister keeps it). Capture is open to a
 * guest on purpose (impressions of the public marketplace) and carries the opt-out below.
 */

import { COUNTER_KEYS, LISTING_EVENT_LIMITS, type ListingCounters } from '@Gezalink/core-sdk/contact';

import { DomainError } from '../../core/errors';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { door } from './plumbing';

export type EventSourceValue = 'organic' | 'premium' | 'featured';

export interface ListingEventInput {
  listing_id: string;
  kind: 'impression' | 'view';
  source?: EventSourceValue;
  session_id?: string;
}

export interface CounterWindows {
  lifetime: ListingCounters;
  d7: ListingCounters;
  d30: ListingCounters;
}

export interface ListingStatsRow extends CounterWindows {
  listing_id: string;
  title: string;
  status: string;
}

export interface TrendPoint extends ListingCounters {
  day: string;
}

export interface BenchmarkNumbers {
  impressions: number;
  views: number;
  favorites: number;
  contacts: number;
}

export interface ListingTrend {
  days: number;
  series: TrendPoint[];
  sources: Array<{ source: EventSourceValue; impressions: number; views: number }>;
  benchmark: { sample: number; median: BenchmarkNumbers; mine: BenchmarkNumbers } | null;
}

export interface ListingAnalytics {
  listing_id: string;
  title: string;
  status: string;
  plan_analytics: boolean;
  totals: CounterWindows;
  trend: ListingTrend | null;
}

/**
 * Report impressions and detail views, up to 50 per call, from a member or (through the portal) a guest. Returns how many were written;
 * an event the SQL function ignores is simply not counted.
 */
export async function recordListingEvents(tx: Tx, events: ListingEventInput[]): Promise<{ recorded: number }> {
  // permissions: n/a — appends anonymous counters for the public marketplace; a guest's impressions count, and the SQL function ignores the lister's own events, hidden listings and a forged source.
  if (!Array.isArray(events) || events.length === 0) throw new DomainError('invalid_input');
  if (events.length > LISTING_EVENT_LIMITS.maxBatch) throw new DomainError('too_many_events');
  const rows = await door(tx, () =>
    tx.$queryRaw<Array<{ n: number }>>`SELECT public._record_listing_events(${JSON.stringify(events)}::jsonb) AS n`,
  );
  return { recorded: Number(rows[0]?.n ?? 0) };
}

const zero = (): ListingCounters => ({ impressions: 0, views: 0, favorites: 0, reveals: 0, conversations: 0, offers: 0, viewings: 0 });

/** A jsonb counter object as numbers; a missing key is 0. */
function counters(raw: unknown): ListingCounters {
  const out = zero();
  const o = (raw ?? {}) as Record<string, unknown>;
  for (const k of COUNTER_KEYS) out[k] = Number(o[k] ?? 0);
  return out;
}

interface StatsRow {
  listing_id: string;
  title: string;
  status: string;
  lifetime: unknown;
  d7: unknown;
  d30: unknown;
  plan_analytics: boolean;
}

const toStats = (r: StatsRow): ListingStatsRow => ({
  listing_id: r.listing_id,
  title: r.title,
  status: r.status,
  lifetime: counters(r.lifetime),
  d7: counters(r.d7),
  d30: counters(r.d30),
});

/** The caller's own listings with their counters, newest first. Deleted listings are left out. */
export async function listMyListingStats(tx: Tx, actor: Actor): Promise<{ plan_analytics: boolean; items: ListingStatsRow[] }> {
  assertCan(actor, 'analytics.listing', { listingOwnerId: actor.id });
  const rows = await tx.$queryRaw<StatsRow[]>`SELECT * FROM public._my_listing_stats(NULL::uuid)`;
  return { plan_analytics: rows[0]?.plan_analytics ?? false, items: rows.map(toStats) };
}

const num = (v: unknown): number => Number(v ?? 0);
const bench = (o: Record<string, unknown>): BenchmarkNumbers => ({
  impressions: num(o.impressions),
  views: num(o.views),
  favorites: num(o.favorites),
  contacts: num(o.contacts),
});

/**
 * One listing's analytics. A listing that is not the caller's is `listing_not_found` (an admin passes the matrix, and the SQL still reads
 * only the lister's own listings). `days` is 30 or 90 (default 30); the trend is null unless the plan has analytics.
 */
export async function getListingAnalytics(tx: Tx, actor: Actor, input: { listing_id: string; days?: number }): Promise<ListingAnalytics> {
  const lister = await tx.$queryRaw<Array<{ owner_id: string | null }>>`SELECT public._listing_lister(${input.listing_id}::uuid) AS owner_id`;
  if (!lister[0]?.owner_id) throw new DomainError('listing_not_found');
  assertCan(actor, 'analytics.listing', { listingOwnerId: lister[0].owner_id });
  const days = input.days ?? 30;
  if (days !== 30 && days !== 90) throw new DomainError('invalid_input');

  const rows = await tx.$queryRaw<StatsRow[]>`SELECT * FROM public._my_listing_stats(${input.listing_id}::uuid)`;
  const row = rows[0];
  if (!row) throw new DomainError('listing_not_found');
  const base = { ...toStats(row), plan_analytics: row.plan_analytics };

  let trend: ListingTrend | null = null;
  if (row.plan_analytics) {
    const out = await door(tx, () =>
      tx.$queryRaw<Array<{ a: unknown }>>`SELECT public._listing_analytics(${input.listing_id}::uuid, ${days}::integer) AS a`,
    );
    const a = (out[0]?.a ?? {}) as { series?: Array<Record<string, unknown>>; sources?: Array<Record<string, unknown>>; benchmark?: Record<string, unknown> | null };
    trend = {
      days,
      series: (a.series ?? []).map((p) => ({ day: String(p.day), ...counters(p) })),
      sources: (a.sources ?? []).map((s) => ({ source: s.source as EventSourceValue, impressions: num(s.impressions), views: num(s.views) })),
      benchmark: a.benchmark
        ? {
            sample: num(a.benchmark.sample),
            median: bench((a.benchmark.median ?? {}) as Record<string, unknown>),
            mine: bench((a.benchmark.mine ?? {}) as Record<string, unknown>),
          }
        : null,
    };
  }
  return {
    listing_id: row.listing_id,
    title: row.title,
    status: row.status,
    plan_analytics: row.plan_analytics,
    totals: { lifetime: base.lifetime, d7: base.d7, d30: base.d30 },
    trend,
  };
}
