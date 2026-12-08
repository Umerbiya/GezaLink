-- v2 S7.2: performance and reliability (docs/nov_30/implementation_plan/stage-7-launch.md §S7.2, results in docs/nov_30/stage_7_status.md).
--
--   1. listings   four partial indexes over the listings not deleted, from EXPLAIN on a 50,000-listing fixture (infra/load/seed-load.sql):
--                 every search sort and the app feed sorted every matching row before the LIMIT; the result count scanned the table.
--   2. listing_events   partition maintenance: rows that landed in the default partition are moved into their month (a month whose rows
--                 sat in the default could never get its partition before), and partitions past the retention are dropped.
--   3. cron_runs  one row per cron run (apps/api's /internal/cron/:job), read by GET /internal/cron/health for the scheduler's alerts.
--
-- No status column, door or matrix key. Index builds are plain CREATE INDEX (Prisma runs a migration in a transaction, which
-- CONCURRENTLY cannot); at launch size (tens of thousands of listings) each takes well under a second.

-- 1. listings ------------------------------------------------------------------------------------------------------------------------
-- The predicate is `deleted_at IS NULL` only, not the whole discoverable test. Prisma sends enum values as parameters cast from text
-- (`status IN (CAST($1::text AS "ListingStatus"), ...)`), and an enum's input function is not immutable, so the planner cannot prove a
-- partial predicate on `status` from them: an index `WHERE status IN ('active', 'under_offer')` is used by psql and by the
-- mobile_listings view (literals) but never by the web search (found by auto_explain under load, S7.2). `status` is filtered on the walk
-- instead, which stops after a page of matches; `deleted_at IS NULL` is provable from every query, literal or not.

-- "Recommended" (the default sort, web and app): ranked_at, quality_score, then a tie-break the incremental sort does on a handful of rows.
CREATE INDEX IF NOT EXISTS listings_live_rank_idx ON public.listings (ranked_at DESC NULLS LAST, quality_score DESC)
  WHERE deleted_at IS NULL;
-- "Newest".
CREATE INDEX IF NOT EXISTS listings_live_published_idx ON public.listings (published_at DESC NULLS LAST)
  WHERE deleted_at IS NULL;
-- The two price sorts (one index, walked either way).
CREATE INDEX IF NOT EXISTS listings_live_price_idx ON public.listings (price)
  WHERE deleted_at IS NULL;
-- The result count ("33,334 homes") and the filter sheet's count: an index-only scan over the common filters instead of the table.
CREATE INDEX IF NOT EXISTS listings_live_facets_idx ON public.listings (status, purpose, property_type, sub_city_id)
  WHERE deleted_at IS NULL;

-- 2. listing_events partition maintenance -------------------------------------------------------------------------------------------

-- Append only, except for the partition maintenance below, which moves rows out of the default partition inside its own transaction.
-- Both conditions are needed: the transaction-local `gezalink.partition_maintenance` (set by `_make_listing_event_partition`) and the
-- table's owner as the current user (the function is SECURITY DEFINER), so service_role setting the switch itself is still refused.
CREATE OR REPLACE FUNCTION public.fn_listing_events_append_only()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF TG_OP = 'DELETE' AND TG_LEVEL = 'ROW' AND TG_TABLE_NAME = 'listing_events_default'
     AND current_setting('gezalink.partition_maintenance', true) = 'on'
     AND current_user = (SELECT r.rolname FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner WHERE c.oid = 'public.listing_events'::regclass) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'listing_events_append_only' USING ERRCODE = 'P0001';
END
$function$;

-- Makes one month's partition. When the default partition already holds rows of that month (the cron did not run before the month
-- began, so its writes went to the catch-all), the rows are moved into a new table that is then attached; CREATE ... PARTITION OF would
-- fail on them with check_violation, which the S5.4 version swallowed, leaving that month in the default partition for good.
CREATE OR REPLACE FUNCTION public._make_listing_event_partition(p_month date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_m     date := date_trunc('month', p_month)::date;
  v_name  text := format('listing_events_y%sm%s', to_char(v_m, 'YYYY'), to_char(v_m, 'MM'));
  v_lo    timestamptz := v_m::timestamp AT TIME ZONE 'UTC';
  v_hi    timestamptz := (v_m + interval '1 month')::timestamp AT TIME ZONE 'UTC';
  v_moved bigint;
BEGIN
  IF to_regclass('public.' || v_name) IS NOT NULL THEN
    RETURN 0;
  END IF;
  IF EXISTS (SELECT 1 FROM public.listing_events_default WHERE at >= v_lo AND at < v_hi) THEN
    EXECUTE format('CREATE TABLE public.%I (LIKE public.listing_events INCLUDING DEFAULTS INCLUDING CONSTRAINTS)', v_name);
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (at >= %L AND at < %L)', v_name, v_name || '_bounds', v_lo, v_hi);
    EXECUTE format('INSERT INTO public.%I SELECT * FROM public.listing_events_default WHERE at >= $1 AND at < $2', v_name) USING v_lo, v_hi;
    GET DIAGNOSTICS v_moved = ROW_COUNT;
    PERFORM set_config('gezalink.partition_maintenance', 'on', true);
    DELETE FROM public.listing_events_default WHERE at >= v_lo AND at < v_hi;
    PERFORM set_config('gezalink.partition_maintenance', 'off', true);
    -- the CHECK lets ATTACH skip its scan of the new table; the indexes and the row triggers are added to it by ATTACH
    EXECUTE format('ALTER TABLE public.listing_events ATTACH PARTITION public.%I FOR VALUES FROM (%L) TO (%L)', v_name, v_lo, v_hi);
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', v_name, v_name || '_bounds');
    RAISE WARNING 'listing_events: moved % rows of % out of the default partition', v_moved, v_name;
  ELSE
    EXECUTE format('CREATE TABLE public.%I PARTITION OF public.listing_events FOR VALUES FROM (%L) TO (%L)', v_name, v_lo, v_hi);
  END IF;
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_name);
  EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_name);
  EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', v_name);
  RETURN 1;
END
$function$;

-- The month partitions from last month to `p_ahead` months ahead (UTC), plus a partition for every month that has rows in the default
-- partition (those rows move into it). Idempotent; returns how many partitions it made. `_stats_rollup` calls it every hour.
CREATE OR REPLACE FUNCTION public._ensure_listing_event_partitions(p_ahead integer DEFAULT 2)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_first date := (date_trunc('month', now() AT TIME ZONE 'UTC') - interval '1 month')::date;
  v_made  integer := 0;
  v_m     date;
BEGIN
  FOR v_m IN
    SELECT (v_first + make_interval(months => i))::date FROM generate_series(0, greatest(p_ahead, 0) + 1) i
    UNION
    SELECT DISTINCT date_trunc('month', d.at AT TIME ZONE 'UTC')::date FROM public.listing_events_default d
    ORDER BY 1
  LOOP
    v_made := v_made + public._make_listing_event_partition(v_m);
  END LOOP;
  RETURN v_made;
END
$function$;

-- Drops the month partitions that ended more than `p_keep_months` months ago (UTC). Raw events are only read by `_stats_rollup`, which
-- looks back at most 60 days; `listing_daily_stats` keeps the per-day numbers for good. Refuses to keep fewer than 3 months.
CREATE OR REPLACE FUNCTION public._drop_listing_event_partitions(p_keep_months integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cut     timestamptz;
  v_dropped integer := 0;
  r         record;
BEGIN
  IF p_keep_months IS NULL OR p_keep_months < 3 THEN
    RAISE EXCEPTION 'invalid_retention';
  END IF;
  v_cut := (date_trunc('month', now() AT TIME ZONE 'UTC') - make_interval(months => p_keep_months)) AT TIME ZONE 'UTC';
  FOR r IN
    SELECT c.relname
      FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
     WHERE i.inhparent = 'public.listing_events'::regclass
       AND c.relname ~ '^listing_events_y[0-9]{4}m[0-9]{2}$'
       AND (to_date(substr(c.relname, 17, 4) || substr(c.relname, 22, 2), 'YYYYMM') + interval '1 month')::timestamp AT TIME ZONE 'UTC' <= v_cut
     ORDER BY c.relname
  LOOP
    EXECUTE format('ALTER TABLE public.listing_events DETACH PARTITION public.%I', r.relname);
    EXECUTE format('DROP TABLE public.%I', r.relname);
    v_dropped := v_dropped + 1;
  END LOOP;
  RETURN v_dropped;
END
$function$;

-- How many rows sit in the default partition (0 when the maintenance is keeping up). Reported by the stats-rollup cron.
CREATE OR REPLACE FUNCTION public._listing_events_default_rows()
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT count(*) FROM public.listing_events_default
$function$;

REVOKE ALL ON FUNCTION public._make_listing_event_partition(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._drop_listing_event_partitions(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._listing_events_default_rows() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._make_listing_event_partition(date) TO service_role;
GRANT EXECUTE ON FUNCTION public._drop_listing_event_partitions(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public._listing_events_default_rows() TO service_role;

-- 3. cron_runs ------------------------------------------------------------------------------------------------------------------------
-- One row per call of POST /internal/cron/:job: `ok`, `failed` (the job threw) or `skipped` (its advisory lock was held). Written by
-- apps/api after the run, outside the job's transaction, so a failed or rolled-back job still leaves its row. Read by
-- GET /internal/cron/health. Kept 30 days (the health read prunes). service_role only.
CREATE TABLE IF NOT EXISTS public.cron_runs (
  id          bigserial    PRIMARY KEY,
  job         text         NOT NULL CHECK (job ~ '^[a-z][a-z0-9-]*$'),
  started_at  timestamptz  NOT NULL,
  finished_at timestamptz  NOT NULL,
  outcome     text         NOT NULL CHECK (outcome IN ('ok', 'failed', 'skipped')),
  error       text         CHECK (error IS NULL OR char_length(error) <= 500)
);
CREATE INDEX IF NOT EXISTS cron_runs_job_started_idx ON public.cron_runs (job, started_at DESC);
COMMENT ON TABLE public.cron_runs IS 'One row per scheduled cron run (S7.2): ok, failed or skipped (lock held). Read by GET /internal/cron/health; kept 30 days.';
ALTER TABLE public.cron_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cron_runs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.cron_runs TO service_role;
GRANT USAGE ON SEQUENCE public.cron_runs_id_seq TO service_role;
