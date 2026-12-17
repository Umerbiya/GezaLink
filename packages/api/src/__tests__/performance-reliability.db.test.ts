/**
 * S7.2 performance and reliability, the database half (migration `20261215100000_v2_performance_reliability`).
 *
 * 1. listing_events partition maintenance: rows that landed in the default partition move into their own month partition (a month the
 *    S5.4 version could never make), the new partition keeps the append-only trigger, the indexes and the closed grants, and old months
 *    are dropped past the retention, never fewer than 3 kept.
 * 2. The search reads use the partial indexes, also with enum values sent the way Prisma sends them (parameters cast from text), which
 *    is what a predicate on `status` could not be proven from (EXPLAIN, so a rewrite that stops matching fails here).
 * 3. cron_runs is service_role only.
 *
 * Every case runs in a rolled-back transaction (DDL included), so the partitions it makes and drops never outlive it.
 */

import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld, type World } from './module-harness';

const LISTING = '00000000-0000-4000-a000-0000000000aa';
const insertEvents = (w: World, at: string, n: number) =>
  w.rows(
    `INSERT INTO public.listing_events (listing_id, kind, at) SELECT $1::uuid, 'view', $2::timestamptz + g * interval '1 second' FROM generate_series(1, $3::integer) g`,
    LISTING, at, n,
  );
const partitions = async (w: World) =>
  (await w.rows<{ name: string }>(`SELECT inhrelid::regclass::text AS name FROM pg_inherits WHERE inhparent = 'public.listing_events'::regclass ORDER BY 1`)).map((r) => r.name);

describe.skipIf(!hasDatabase)('S7.2: listing_events partition maintenance (database)', () => {
  it('moves rows out of the default partition into their month, which then behaves like any other month', () =>
    inWorld(async (w) => {
      await w.asService();
      // a far-future month nobody made yet: the rows go to the default partition
      await insertEvents(w, '2031-04-10T00:00:00Z', 25);
      expect(await w.one(`SELECT public._listing_events_default_rows()::integer AS n`)).toEqual({ n: 25 });

      const made = await w.one<{ n: number }>(`SELECT public._ensure_listing_event_partitions(2) AS n`);
      expect(made.n).toBeGreaterThanOrEqual(1);
      expect(await w.one(`SELECT public._listing_events_default_rows()::integer AS n`)).toEqual({ n: 0 });
      expect(await partitions(w)).toContain('listing_events_y2031m04');
      expect(await w.one(`SELECT count(*)::integer AS n FROM public.listing_events_y2031m04`)).toEqual({ n: 25 });
      // the parent still sees every row, once
      expect(await w.one(`SELECT count(*)::integer AS n FROM public.listing_events WHERE listing_id = $1::uuid`, LISTING)).toEqual({ n: 25 });

      // append only on the moved month, and the switch that allowed the move is off again
      expect(await w.refusal(() => w.rows(`DELETE FROM public.listing_events_y2031m04`))).toContain('listing_events_append_only');
      expect(await w.refusal(() => w.rows(`UPDATE public.listing_events SET kind = 'impression' WHERE listing_id = $1::uuid`, LISTING))).toContain('listing_events_append_only');
      expect(await w.one(`SELECT coalesce(current_setting('gezalink.partition_maintenance', true), '') AS v`)).not.toEqual({ v: 'on' });

      // the indexes came with ATTACH, the grants stay closed
      const indexes = await w.rows<{ indexdef: string }>(`SELECT indexdef FROM pg_indexes WHERE tablename = 'listing_events_y2031m04'`);
      expect(indexes).toHaveLength(3);
      expect(await w.one(`SELECT has_table_privilege('authenticated', 'public.listing_events_y2031m04', 'SELECT') AS v`)).toEqual({ v: false });
      // a new write for that month now lands in it
      await insertEvents(w, '2031-04-20T00:00:00Z', 1);
      expect(await w.one(`SELECT public._listing_events_default_rows()::integer AS n`)).toEqual({ n: 0 });
      // idempotent
      expect(await w.one(`SELECT public._ensure_listing_event_partitions(2) AS n`)).toEqual({ n: 0 });
    }));

  it('a direct DELETE on the default partition is still refused, to service_role even with the maintenance switch on', () =>
    inWorld(async (w) => {
      await w.asService();
      await insertEvents(w, '2031-07-01T00:00:00Z', 1);
      await w.rows(`SET LOCAL ROLE service_role`);
      expect(await w.refusal(() => w.rows(`DELETE FROM public.listing_events_default`))).toContain('listing_events_append_only');
      await w.rows(`SELECT set_config('gezalink.partition_maintenance', 'on', true)`);
      expect(await w.refusal(() => w.rows(`DELETE FROM public.listing_events_default`))).toContain('listing_events_append_only');
    }));

  it('drops the months past the retention and refuses to keep fewer than 3', () =>
    inWorld(async (w) => {
      await w.asService();
      await insertEvents(w, '2020-01-15T00:00:00Z', 3); // an old month, rescued into its own partition
      await w.rows(`SELECT public._ensure_listing_event_partitions(2)`);
      expect(await partitions(w)).toContain('listing_events_y2020m01');

      const dropped = await w.one<{ n: number }>(`SELECT public._drop_listing_event_partitions(13) AS n`);
      expect(dropped.n).toBeGreaterThanOrEqual(1);
      const left = await partitions(w);
      expect(left).not.toContain('listing_events_y2020m01');
      // the current month and the default partition are never dropped
      const now = new Date();
      expect(left).toContain(`listing_events_y${now.getUTCFullYear()}m${String(now.getUTCMonth() + 1).padStart(2, '0')}`);
      expect(left).toContain('listing_events_default');

      expect(await w.refusal(() => w.rows(`SELECT public._drop_listing_event_partitions(2)`))).toContain('invalid_retention');
      expect(await w.refusal(() => w.rows(`SELECT public._drop_listing_event_partitions(NULL)`))).toContain('invalid_retention');
    }));

  it('the maintenance functions are service_role only', () =>
    inWorld(async (w) => {
      for (const fn of ['_make_listing_event_partition(date)', '_drop_listing_event_partitions(integer)', '_listing_events_default_rows()']) {
        for (const role of ['anon', 'authenticated']) {
          expect(await w.one(`SELECT has_function_privilege($1, $2, 'EXECUTE') AS v`, role, `public.${fn}`), `${role} ${fn}`).toEqual({ v: false });
        }
        expect(await w.one(`SELECT has_function_privilege('service_role', $1, 'EXECUTE') AS v`, `public.${fn}`)).toEqual({ v: true });
      }
    }));
});

describe.skipIf(!hasDatabase)('S7.2: the search reads use the listing indexes (database)', () => {
  // On a near-empty database the planner prefers a sequential scan whatever exists, so the cost knob is turned to show which index
  // the query CAN use; what matters is that the predicate still matches.
  const plan = async (w: World, sql: string, ...params: unknown[]) => {
    await w.rows(`SET LOCAL enable_seqscan = off`);
    await w.rows(`SET LOCAL plan_cache_mode = force_generic_plan`);
    const rows = await w.rows<{ 'QUERY PLAN': string }>(`EXPLAIN ${sql}`, ...params);
    return rows.map((r) => r['QUERY PLAN']).join('\n');
  };
  /**
   * A planner choice is a cost comparison, and on an empty or never-analysed `listings` (the state the rest of the suite finds the table in, or
   * leaves it in) the candidate plans cost within a cent of each other: the Newest query was once planned as a Sort over
   * `listings_live_rank_idx` rather than `listings_live_published_idx` (dec-13 R5.3, found by reproducing it on a CI-built database), and
   * with about 60 analysed rows the first query switched to a bitmap scan of `listings_property_type_purpose_idx`. The statistics were what
   * varied, not the indexes. So the question is asked of a table that looks like production's: a few thousand rows of mixed status, price
   * and age, and `ANALYZE`, all inside this rolled-back transaction. The foreign keys and triggers are skipped for the fixture rows
   * (`replica`), which exist to give the planner numbers and are never read. Nothing is relaxed: every assertion below is as it was.
   */
  const withListingStatistics = async (w: World) => {
    await w.rows(`SET LOCAL session_replication_role = replica`);
    await w.rows(`
      INSERT INTO public.listings (title, price, property_type, purpose, sub_city_id, owner_id, updated_at, status, ranked_at, quality_score, activated_at, published_at, deleted_at)
      SELECT 'plan fixture ' || g, 1000 + (g * 37) % 90000, 'apartment', (ARRAY['rent', 'sale'])[1 + g % 2]::"ListingPurpose",
             gen_random_uuid(), gen_random_uuid(), now(),
             (ARRAY['draft', 'active', 'active', 'active', 'under_offer', 'rented', 'paused', 'expired'])[1 + g % 8]::"ListingStatus",
             now() - (g * interval '1 minute'), g % 100, now() - (g * interval '1 minute'), now() - (g * interval '2 minutes'),
             CASE WHEN g % 20 = 0 THEN now() END
      FROM generate_series(1, 4000) g`);
    await w.rows(`SET LOCAL session_replication_role = origin`);
    await w.rows(`ANALYZE public.listings`);
  };
  // what Prisma sends for LISTING_DISCOVERABLE
  const DISCOVERABLE = `status IN (CAST($1::text AS "ListingStatus"), CAST($2::text AS "ListingStatus")) AND deleted_at IS NULL`;
  const LIVE = ['active', 'under_offer'];

  it('Recommended, Newest and the price sorts each have their index', () =>
    inWorld(async (w) => {
      await w.asService();
      await withListingStatistics(w);
      expect(await plan(w, `SELECT id FROM public.listings WHERE ${DISCOVERABLE} AND purpose = CAST($3::text AS "ListingPurpose") ORDER BY ranked_at DESC NULLS LAST, quality_score DESC, activated_at DESC NULLS LAST, id LIMIT 25`, ...LIVE, 'rent'))
        .toContain('listings_live_rank_idx');
      expect(await plan(w, `SELECT id FROM public.listings WHERE ${DISCOVERABLE} ORDER BY published_at DESC NULLS LAST, id LIMIT 25`, ...LIVE))
        .toContain('listings_live_published_idx');
      expect(await plan(w, `SELECT id FROM public.listings WHERE ${DISCOVERABLE} ORDER BY price, activated_at DESC, id LIMIT 25`, ...LIVE))
        .toContain('listings_live_price_idx');
      // the app feed reads the view, whose predicate is `listing_is_discoverable(...)` with literals
      expect(await plan(w, `SELECT id FROM public.mobile_listings ORDER BY ranked_at DESC NULLS LAST, quality_score DESC, created_at DESC, id LIMIT 50`))
        .toContain('listings_live_rank_idx');
    }));
});

describe.skipIf(!hasDatabase)('S7.2: cron_runs (database)', () => {
  it('only service_role may read or write it', () =>
    inWorld(async (w) => {
      for (const role of ['anon', 'authenticated']) {
        for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
          expect(await w.one(`SELECT has_table_privilege($1, 'public.cron_runs', $2) AS v`, role, p), `${role} ${p}`).toEqual({ v: false });
        }
      }
      expect(await w.one(`SELECT has_table_privilege('service_role', 'public.cron_runs', 'INSERT') AS v`)).toEqual({ v: true });
      expect(await w.one(`SELECT has_table_privilege('service_role', 'public.cron_runs', 'UPDATE') AS v`)).toEqual({ v: false });
    }));

  it('refuses an unknown outcome and a malformed job name', () =>
    inWorld(async (w) => {
      await w.asService();
      await w.rows(`INSERT INTO public.cron_runs (job, started_at, finished_at, outcome) VALUES ('stats-rollup', now(), now(), 'ok')`);
      expect(await w.refusal(() => w.rows(`INSERT INTO public.cron_runs (job, started_at, finished_at, outcome) VALUES ('stats-rollup', now(), now(), 'maybe')`))).not.toBeNull();
      expect(await w.refusal(() => w.rows(`INSERT INTO public.cron_runs (job, started_at, finished_at, outcome) VALUES ('Bad Job', now(), now(), 'ok')`))).not.toBeNull();
    }));
});
