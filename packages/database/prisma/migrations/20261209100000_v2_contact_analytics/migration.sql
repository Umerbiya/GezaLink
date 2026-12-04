-- v2 S5.4: contact reveal and lister analytics (spec engagement §4 and §6, decision D13).
--
-- Contents:
--   1. configuration     `system_configuration.reveal_daily_limit` (20) and its place in `_cfg`.
--   2. contact_reveals   the log of "Show phone" (who, which listing, which channel, when). Written only by `_reveal_phone`; no application
--                        role can read it, so a lister sees counts (through the stats) and never who revealed.
--   3. listing_events    the append-only event log, partitioned by month, and its writers: `_record_listing_events` (impressions and
--                        detail views, reported by a client), `_log_listing_event` and four triggers (favorites, conversations, offers,
--                        viewings) and `_reveal_phone` (reveals).
--   4. listing_daily_stats  one row per (listing, day, source), refilled hourly by `_stats_rollup` (the cron `stats-rollup`).
--   5. _reveal_phone     the door: an active `user` with a verified phone, a listing that is discoverable now, no block between the pair,
--                        and at most `reveal_daily_limit` distinct listings in the last 24 hours.
--   6. analytics reads   `_my_listing_stats` (counters, for everyone) and `_listing_analytics` (trend, sources, benchmark: plans with
--                        `analytics = true`).
--   7. responds quickly  `_refresh_profile_activity_stats` now measures the first-reply time of the last 30 days of threads (the S5.1 seam).
--   8. mobile_listings   `owner_phone` is NULL for every listing: the number leaves SQL only through `_reveal_phone`.
--
-- THE GATE IS SQL. `profiles` is closed to `authenticated`, so the lister's number is read inside `_reveal_phone` (SECURITY DEFINER) and
-- nowhere else for a client: the cached listing page, the search and the mobile view carry no phone number (section 8 closes the last leak,
-- the v1 "price under 40,000" rule of `mobile_listings`). A reveal is logged before the number is returned, in the same transaction.
--
-- Days are Africa/Addis_Ababa days (the lister's day), the same zone the S4.7 invoice numbers use.

-- 1. configuration --------------------------------------------------------------------------------------------------------------
ALTER TABLE public.system_configuration
  ADD COLUMN reveal_daily_limit integer NOT NULL DEFAULT 20,
  ADD CONSTRAINT ck_sysconfig_reveal_daily_limit CHECK (reveal_daily_limit BETWEEN 1 AND 1000);

CREATE OR REPLACE FUNCTION public._cfg(p_key text)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v numeric;
BEGIN
  -- the whitelist is the point: a typo must be an error, not a silent default. Later stages add their keys here.
  IF p_key NOT IN ('offer_counter_cap', 'offer_response_hours', 'spot_check_rate', 'badge_fast_reply_hours', 'badge_fast_reply_min_threads', 'vat_rate',
                   'billing_enforce', 'free_window_duration_days', 'premium_slots_per_page', 'featured_slots_per_city', 'reveal_daily_limit') THEN
    RAISE EXCEPTION 'unknown_setting' USING ERRCODE = 'P0001';
  END IF;
  SELECT CASE p_key WHEN 'offer_counter_cap' THEN s.offer_counter_cap::numeric
                    WHEN 'offer_response_hours' THEN s.offer_response_hours::numeric
                    WHEN 'spot_check_rate' THEN s.spot_check_rate
                    WHEN 'badge_fast_reply_hours' THEN s.badge_fast_reply_hours
                    WHEN 'badge_fast_reply_min_threads' THEN s.badge_fast_reply_min_threads::numeric
                    WHEN 'vat_rate' THEN s.vat_rate
                    WHEN 'billing_enforce' THEN (CASE WHEN s.billing_enforce THEN 1 ELSE 0 END)::numeric
                    WHEN 'free_window_duration_days' THEN s.free_window_duration_days::numeric
                    WHEN 'premium_slots_per_page' THEN s.premium_slots_per_page::numeric
                    WHEN 'featured_slots_per_city' THEN s.featured_slots_per_city::numeric
                    WHEN 'reveal_daily_limit' THEN s.reveal_daily_limit::numeric END
    INTO v FROM public.system_configuration s ORDER BY s.created_at DESC LIMIT 1;
  RETURN coalesce(v, CASE p_key WHEN 'offer_counter_cap' THEN 3 WHEN 'offer_response_hours' THEN 72 WHEN 'spot_check_rate' THEN 0.2
                               WHEN 'badge_fast_reply_hours' THEN 4 WHEN 'badge_fast_reply_min_threads' THEN 5
                               WHEN 'vat_rate' THEN 0.15 WHEN 'billing_enforce' THEN 0
                               WHEN 'free_window_duration_days' THEN 30
                               WHEN 'premium_slots_per_page' THEN 3 WHEN 'featured_slots_per_city' THEN 4
                               WHEN 'reveal_daily_limit' THEN 20 END);
END
$function$;

-- 2. contact_reveals ------------------------------------------------------------------------------------------------------------
CREATE TYPE "ContactChannel" AS ENUM ('phone', 'whatsapp');

-- One row per (viewer, listing, channel) per 24 hours: asking again for the same number within the day is not a second reveal.
CREATE TABLE public.contact_reveals (
  id          uuid             PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id  uuid             NOT NULL REFERENCES public.listings (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  viewer_id   uuid             NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE CASCADE,
  lister_id   uuid             NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE CASCADE,
  channel     "ContactChannel" NOT NULL,
  at          timestamptz      NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT contact_reveals_two_people CHECK (viewer_id <> lister_id)
);
COMMENT ON TABLE public.contact_reveals IS 'The log of "Show phone" (spec engagement §4, D13). Written only by _reveal_phone. No application role reads it: the lister sees counts in listing_daily_stats, never who revealed.';
CREATE INDEX contact_reveals_viewer_idx ON public.contact_reveals (viewer_id, at DESC);
CREATE INDEX contact_reveals_listing_idx ON public.contact_reveals (listing_id, at DESC);
CREATE INDEX contact_reveals_lister_idx ON public.contact_reveals (lister_id, at DESC);
ALTER TABLE public.contact_reveals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contact_reveals FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.contact_reveals TO service_role;

CREATE OR REPLACE FUNCTION public.fn_contact_reveals_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION 'contact_reveals_immutable' USING ERRCODE = 'P0001';
END
$function$;
CREATE TRIGGER trg_contact_reveals_immutable BEFORE UPDATE ON public.contact_reveals
  FOR EACH ROW EXECUTE FUNCTION public.fn_contact_reveals_immutable();

-- 3. listing_events -------------------------------------------------------------------------------------------------------------
CREATE TYPE "ListingEventKind" AS ENUM ('impression', 'view', 'favorite', 'reveal', 'conversation', 'offer', 'viewing');
CREATE TYPE "ListingEventSource" AS ENUM ('organic', 'premium', 'featured');

-- Append only and partitioned by month on `at` (UTC month edges). No foreign keys on purpose: this is a high-volume log, a listing is never
-- hard-deleted (its rows are RESTRICTed everywhere), and a partition can be dropped when it is old without touching any other table.
-- `session_id` is made by the client (a random id per browser or app install) so a page seen five times counts as one view; it is not a
-- person and is never joined to one. `actor_id` is the signed-in person, if any.
CREATE TABLE public.listing_events (
  id          uuid                 NOT NULL DEFAULT gen_random_uuid(),
  listing_id  uuid                 NOT NULL,
  kind        "ListingEventKind"   NOT NULL,
  source      "ListingEventSource" NOT NULL DEFAULT 'organic',
  actor_id    uuid,
  session_id  uuid,
  at          timestamptz          NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT listing_events_pkey PRIMARY KEY (id, at)
) PARTITION BY RANGE (at);
COMMENT ON TABLE public.listing_events IS 'Append-only event log behind the lister analytics (spec engagement §6), partitioned by month. listing_daily_stats is rebuilt from it hourly.';
CREATE INDEX listing_events_listing_idx ON public.listing_events (listing_id, at);
CREATE INDEX listing_events_at_idx ON public.listing_events (at);
ALTER TABLE public.listing_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.listing_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.listing_events TO service_role;

CREATE OR REPLACE FUNCTION public.fn_listing_events_append_only()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION 'listing_events_append_only' USING ERRCODE = 'P0001';
END
$function$;
-- row triggers on a partitioned table are cloned onto every partition, including the ones made later
CREATE TRIGGER trg_listing_events_append_only BEFORE UPDATE OR DELETE ON public.listing_events
  FOR EACH ROW EXECUTE FUNCTION public.fn_listing_events_append_only();
CREATE TRIGGER trg_listing_events_no_truncate BEFORE TRUNCATE ON public.listing_events
  FOR EACH STATEMENT EXECUTE FUNCTION public.fn_listing_events_append_only();

-- A catch-all so a write is never lost to a missing month; the cron keeps the real ones ahead of the clock.
CREATE TABLE public.listing_events_default PARTITION OF public.listing_events DEFAULT;
ALTER TABLE public.listing_events_default ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.listing_events_default FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.listing_events_default TO service_role;

-- The month partitions from last month to `p_ahead` months ahead (UTC). Idempotent. A partition that cannot be made because the default one
-- already holds rows of that month is left alone (it is reported by the count, which then falls short).
CREATE OR REPLACE FUNCTION public._ensure_listing_event_partitions(p_ahead integer DEFAULT 2)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_first date := (date_trunc('month', now() AT TIME ZONE 'UTC') - interval '1 month')::date;
  v_m     date;
  v_name  text;
  v_made  integer := 0;
BEGIN
  FOR i IN 0 .. greatest(p_ahead, 0) + 1 LOOP
    v_m := (v_first + make_interval(months => i))::date;
    v_name := format('listing_events_y%sm%s', to_char(v_m, 'YYYY'), to_char(v_m, 'MM'));
    IF to_regclass('public.' || v_name) IS NOT NULL THEN
      CONTINUE;
    END IF;
    BEGIN
      EXECUTE format('CREATE TABLE public.%I PARTITION OF public.listing_events FOR VALUES FROM (%L) TO (%L)',
                     v_name, (v_m::timestamp AT TIME ZONE 'UTC'), ((v_m + interval '1 month')::timestamp AT TIME ZONE 'UTC'));
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_name);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_name);
      EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', v_name);
      v_made := v_made + 1;
    EXCEPTION WHEN check_violation OR invalid_object_definition THEN
      RAISE WARNING 'listing_events: partition % not created: %', v_name, SQLERRM;
    END;
  END LOOP;
  RETURN v_made;
END
$function$;

-- Writes one event. It never blocks the write it describes: a failure here is swallowed (analytics is a measurement, not a ledger).
CREATE OR REPLACE FUNCTION public._log_listing_event(
  p_listing uuid, p_kind "ListingEventKind", p_actor uuid DEFAULT NULL, p_source "ListingEventSource" DEFAULT 'organic', p_session uuid DEFAULT NULL)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.listing_events (listing_id, kind, source, actor_id, session_id) VALUES (p_listing, p_kind, p_source, p_actor, p_session);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'listing_events: %', SQLERRM;
END
$function$;

CREATE OR REPLACE FUNCTION public.fn_listing_events_favorite()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._log_listing_event(NEW.listing_id, 'favorite', NEW.profile_id);
  RETURN NULL;
END
$function$;
CREATE TRIGGER trg_listing_events_favorite AFTER INSERT ON public.user_favorites
  FOR EACH ROW EXECUTE FUNCTION public.fn_listing_events_favorite();

CREATE OR REPLACE FUNCTION public.fn_listing_events_conversation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._log_listing_event(NEW.listing_id, 'conversation', NEW.seeker_id);
  RETURN NULL;
END
$function$;
CREATE TRIGGER trg_listing_events_conversation AFTER INSERT ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.fn_listing_events_conversation();

CREATE OR REPLACE FUNCTION public.fn_listing_events_offer()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._log_listing_event(NEW.listing_id, 'offer', NEW.seeker_id);
  RETURN NULL;
END
$function$;
CREATE TRIGGER trg_listing_events_offer AFTER INSERT ON public.offers
  FOR EACH ROW EXECUTE FUNCTION public.fn_listing_events_offer();

CREATE OR REPLACE FUNCTION public.fn_listing_events_viewing()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._log_listing_event(NEW.listing_id, 'viewing', NEW.seeker_id);
  RETURN NULL;
END
$function$;
CREATE TRIGGER trg_listing_events_viewing AFTER INSERT ON public.viewings
  FOR EACH ROW EXECUTE FUNCTION public.fn_listing_events_viewing();

-- What a client may report: impressions (a card was shown in a search result, a carousel or the Premium strip) and detail views. Up to 50
-- per call, from a guest or a member. Only discoverable listings count, the lister's own views do not, and a claimed `premium` / `featured`
-- source counts only while the listing has that boost live (so a client cannot inflate a source it never had). An event of any other kind is
-- ignored here: favorites, conversations, offers, viewings and reveals are written by the server alone.
CREATE OR REPLACE FUNCTION public._record_listing_events(p_events jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  n     integer;
BEGIN
  IF p_events IS NULL OR jsonb_typeof(p_events) <> 'array' THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  IF jsonb_array_length(p_events) > 50 THEN
    RAISE EXCEPTION 'too_many_events';
  END IF;
  WITH raw AS (
    SELECT CASE WHEN e->>'listing_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (e->>'listing_id')::uuid END AS lid,
           e->>'kind' AS kind,
           coalesce(nullif(e->>'source', ''), 'organic') AS source,
           CASE WHEN e->>'session_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (e->>'session_id')::uuid END AS sid
      FROM jsonb_array_elements(p_events) e
     WHERE jsonb_typeof(e) = 'object'
  )
  INSERT INTO public.listing_events (listing_id, kind, source, actor_id, session_id)
  SELECT l.id, r.kind::"ListingEventKind",
         CASE WHEN r.source IN ('premium', 'featured')
                   AND EXISTS (SELECT 1 FROM public.active_listing_boosts ab WHERE ab.listing_id = l.id AND ab.kind = r.source)
              THEN r.source ELSE 'organic' END::"ListingEventSource",
         v_uid, r.sid
    FROM raw r JOIN public.listings l ON l.id = r.lid
   WHERE r.kind IN ('impression', 'view')
     AND public.listing_is_discoverable(l.status, l.deleted_at)
     AND l.owner_id IS DISTINCT FROM v_uid;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$function$;

-- 4. listing_daily_stats --------------------------------------------------------------------------------------------------------
-- One row per (listing, day, source). `impressions` and `views` are attributed to the source the client showed the card under; the other
-- counters are always `organic`. `views` counts one per person (or browser) per day; `reveals` one per person per day.
CREATE TABLE public.listing_daily_stats (
  listing_id     uuid                 NOT NULL REFERENCES public.listings (id) ON UPDATE CASCADE ON DELETE CASCADE,
  day            date                 NOT NULL,
  source         "ListingEventSource" NOT NULL DEFAULT 'organic',
  impressions    integer              NOT NULL DEFAULT 0,
  views          integer              NOT NULL DEFAULT 0,
  favorites      integer              NOT NULL DEFAULT 0,
  reveals        integer              NOT NULL DEFAULT 0,
  conversations  integer              NOT NULL DEFAULT 0,
  offers         integer              NOT NULL DEFAULT 0,
  viewings       integer              NOT NULL DEFAULT 0,
  computed_at    timestamptz          NOT NULL DEFAULT now(),
  CONSTRAINT listing_daily_stats_pkey PRIMARY KEY (listing_id, day, source),
  CONSTRAINT ck_listing_daily_stats_counts CHECK (impressions >= 0 AND views >= 0 AND favorites >= 0 AND reveals >= 0
                                                  AND conversations >= 0 AND offers >= 0 AND viewings >= 0)
);
COMMENT ON TABLE public.listing_daily_stats IS 'Per listing, per Addis Ababa day and source (spec engagement §6). Rebuilt for the last days by _stats_rollup (cron stats-rollup); read through _my_listing_stats / _listing_analytics.';
CREATE INDEX listing_daily_stats_day_idx ON public.listing_daily_stats (day);
ALTER TABLE public.listing_daily_stats ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.listing_daily_stats FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.listing_daily_stats TO service_role;

-- The hourly job. It recomputes every day that could have changed (today and the day before, or more after an outage: every day since the
-- last run, at most 60) from the event log. The events are append-only, so a recomputed row can only grow: the upsert is idempotent.
-- Returns the rows written, the days covered and the partitions it made.
CREATE OR REPLACE FUNCTION public._stats_rollup(p_days integer DEFAULT NULL)
 RETURNS TABLE(rows_written integer, days_covered integer, partitions_made integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tz    constant text := 'Africa/Addis_Ababa';
  v_last  timestamptz;
  v_days  integer;
  v_from  timestamptz;
  v_rows  integer;
  v_parts integer;
BEGIN
  v_parts := public._ensure_listing_event_partitions(2);
  IF p_days IS NULL THEN
    SELECT max(s.computed_at) INTO v_last FROM public.listing_daily_stats s;
    v_days := CASE WHEN v_last IS NULL THEN 2 ELSE least(60, greatest(2, ceil(extract(epoch FROM (now() - v_last)) / 86400.0)::integer + 1)) END;
  ELSE
    v_days := least(60, greatest(1, p_days));
  END IF;
  v_from := ((date_trunc('day', now() AT TIME ZONE v_tz) - make_interval(days => v_days - 1)) AT TIME ZONE v_tz);

  INSERT INTO public.listing_daily_stats AS s (listing_id, day, source, impressions, views, favorites, reveals, conversations, offers, viewings, computed_at)
  SELECT e.listing_id, (e.at AT TIME ZONE v_tz)::date, e.source,
         count(*) FILTER (WHERE e.kind = 'impression'),
         count(DISTINCT coalesce(e.actor_id::text, e.session_id::text, e.id::text)) FILTER (WHERE e.kind = 'view'),
         count(*) FILTER (WHERE e.kind = 'favorite'),
         count(DISTINCT coalesce(e.actor_id::text, e.id::text)) FILTER (WHERE e.kind = 'reveal'),
         count(*) FILTER (WHERE e.kind = 'conversation'),
         count(*) FILTER (WHERE e.kind = 'offer'),
         count(*) FILTER (WHERE e.kind = 'viewing'),
         now()
    FROM public.listing_events e
   WHERE e.at >= v_from AND EXISTS (SELECT 1 FROM public.listings l WHERE l.id = e.listing_id)
   GROUP BY e.listing_id, (e.at AT TIME ZONE v_tz)::date, e.source
  ON CONFLICT (listing_id, day, source) DO UPDATE SET
    impressions = EXCLUDED.impressions, views = EXCLUDED.views, favorites = EXCLUDED.favorites, reveals = EXCLUDED.reveals,
    conversations = EXCLUDED.conversations, offers = EXCLUDED.offers, viewings = EXCLUDED.viewings, computed_at = EXCLUDED.computed_at;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN QUERY SELECT v_rows, v_days, v_parts;
END
$function$;

-- 5. the door ---------------------------------------------------------------------------------------------------------------------
-- "Show phone". The caller is an active `user` (`_chat_uid`: staff cannot, a suspended user cannot write, a guest is `unauthenticated`)
-- with a verified phone; the listing is discoverable now and the pair is not blocked either way (a block answers `listing_unavailable`, never
-- naming itself); the lister has a number. The limit is on DISTINCT listings in the last 24 hours (`reveal_daily_limit`, 20): asking again
-- for a listing already revealed today is free, and a second channel on the same listing (WhatsApp after Call) is logged without costing
-- another. The viewer's reveals are serialised by an advisory lock so two parallel taps cannot both pass the limit.
CREATE OR REPLACE FUNCTION public._reveal_phone(p_listing uuid, p_channel "ContactChannel" DEFAULT 'phone')
 RETURNS TABLE(revealed_phone text, revealed_channel "ContactChannel", reveals_left integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := public._chat_uid();
  v_l     record;
  v_phone text;
  v_limit integer := public._cfg('reveal_daily_limit')::integer;
  v_used  integer;
  v_seen  boolean;
BEGIN
  SELECT l.id, l.owner_id, l.status, l.deleted_at INTO v_l FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_l.owner_id = v_uid THEN
    RAISE EXCEPTION 'cannot_reveal_own_listing';
  END IF;
  IF NOT public._has_verified_phone(v_uid) THEN
    RAISE EXCEPTION 'phone_not_verified';
  END IF;
  IF NOT public.listing_is_discoverable(v_l.status, v_l.deleted_at) OR public._pair_blocked(v_uid, v_l.owner_id) THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;
  SELECT p.phone_number INTO v_phone FROM public.profiles p
   WHERE p.id = v_l.owner_id AND p.role = 'user' AND p.status = 'active' AND p.deleted_at IS NULL;
  IF v_phone IS NULL OR btrim(v_phone) = '' THEN
    RAISE EXCEPTION 'lister_phone_unavailable';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('reveal:' || v_uid::text, 0));
  SELECT EXISTS (SELECT 1 FROM public.contact_reveals r
                  WHERE r.viewer_id = v_uid AND r.listing_id = p_listing AND r.at > now() - interval '24 hours') INTO v_seen;
  SELECT count(DISTINCT r.listing_id)::integer INTO v_used FROM public.contact_reveals r
   WHERE r.viewer_id = v_uid AND r.at > now() - interval '24 hours';
  IF NOT v_seen AND v_used >= v_limit THEN
    RAISE EXCEPTION 'reveal_limit_reached';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.contact_reveals r
                  WHERE r.viewer_id = v_uid AND r.listing_id = p_listing AND r.channel = p_channel AND r.at > now() - interval '24 hours') THEN
    INSERT INTO public.contact_reveals (listing_id, viewer_id, lister_id, channel) VALUES (p_listing, v_uid, v_l.owner_id, p_channel);
    PERFORM public._log_listing_event(p_listing, 'reveal', v_uid);
    IF NOT v_seen THEN
      v_used := v_used + 1;
    END IF;
  END IF;
  RETURN QUERY SELECT v_phone, p_channel, greatest(v_limit - v_used, 0);
END
$function$;

-- 6. analytics reads --------------------------------------------------------------------------------------------------------------
-- Does this lister's plan include analytics? An ACTIVE or past_due (still in its grace week) subscription on a plan with `analytics = true`.
CREATE OR REPLACE FUNCTION public._has_analytics_plan(p_profile uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.subscriptions s JOIN public.plans p ON p.id = s.plan_id
                  WHERE s.user_id = p_profile AND s.status IN ('active', 'past_due') AND p.analytics)
$function$;

-- The caller's own listings with their counters: all time, the last 7 and the last 30 days (Addis Ababa days, today included). For
-- everyone; no plan needed. `p_listing` narrows it to one. The numbers lag the events by up to an hour (the rollup).
CREATE OR REPLACE FUNCTION public._my_listing_stats(p_listing uuid DEFAULT NULL)
 RETURNS TABLE(listing_id uuid, title text, status text, lifetime jsonb, d7 jsonb, d30 jsonb, plan_analytics boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_today date := (now() AT TIME ZONE 'Africa/Addis_Ababa')::date;
  v_plan  boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  v_plan := public._has_analytics_plan(v_uid);
  RETURN QUERY
  SELECT l.id, l.title, l.status::text,
         jsonb_build_object('impressions', coalesce(sum(s.impressions), 0), 'views', coalesce(sum(s.views), 0), 'favorites', coalesce(sum(s.favorites), 0),
                            'reveals', coalesce(sum(s.reveals), 0), 'conversations', coalesce(sum(s.conversations), 0),
                            'offers', coalesce(sum(s.offers), 0), 'viewings', coalesce(sum(s.viewings), 0)),
         jsonb_build_object('impressions', coalesce(sum(s.impressions) FILTER (WHERE s.day > v_today - 7), 0), 'views', coalesce(sum(s.views) FILTER (WHERE s.day > v_today - 7), 0),
                            'favorites', coalesce(sum(s.favorites) FILTER (WHERE s.day > v_today - 7), 0), 'reveals', coalesce(sum(s.reveals) FILTER (WHERE s.day > v_today - 7), 0),
                            'conversations', coalesce(sum(s.conversations) FILTER (WHERE s.day > v_today - 7), 0), 'offers', coalesce(sum(s.offers) FILTER (WHERE s.day > v_today - 7), 0),
                            'viewings', coalesce(sum(s.viewings) FILTER (WHERE s.day > v_today - 7), 0)),
         jsonb_build_object('impressions', coalesce(sum(s.impressions) FILTER (WHERE s.day > v_today - 30), 0), 'views', coalesce(sum(s.views) FILTER (WHERE s.day > v_today - 30), 0),
                            'favorites', coalesce(sum(s.favorites) FILTER (WHERE s.day > v_today - 30), 0), 'reveals', coalesce(sum(s.reveals) FILTER (WHERE s.day > v_today - 30), 0),
                            'conversations', coalesce(sum(s.conversations) FILTER (WHERE s.day > v_today - 30), 0), 'offers', coalesce(sum(s.offers) FILTER (WHERE s.day > v_today - 30), 0),
                            'viewings', coalesce(sum(s.viewings) FILTER (WHERE s.day > v_today - 30), 0)),
         v_plan
    FROM public.listings l
    LEFT JOIN public.listing_daily_stats s ON s.listing_id = l.id
   WHERE l.owner_id = v_uid AND l.deleted_at IS NULL AND (p_listing IS NULL OR l.id = p_listing)
   GROUP BY l.id, l.title, l.status, l.created_at
   ORDER BY l.created_at DESC, l.id;
END
$function$;

-- The analytics plans' view of one listing: a zero-filled daily series for `p_days` (30 or 90), the split by source, and a comparison with the
-- median of similar listings (same city, property type and purpose, live now, at least five of them; `benchmark` is NULL below that).
-- The listing's lister, on a plan with `analytics = true`. Anyone else gets `listing_not_found`; a lister without the plan gets
-- `analytics_not_in_plan`.
CREATE OR REPLACE FUNCTION public._listing_analytics(p_listing uuid, p_days integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_l      record;
  v_days   integer := CASE WHEN p_days IN (30, 90) THEN p_days ELSE NULL END;
  v_today  date := (now() AT TIME ZONE 'Africa/Addis_Ababa')::date;
  v_series jsonb;
  v_src    jsonb;
  v_bench  jsonb;
  v_mine   record;
  v_peers  record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  IF v_days IS NULL THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  SELECT l.id, l.owner_id, l.property_type, l.purpose, sc.city_id INTO v_l
    FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id
   WHERE l.id = p_listing AND l.deleted_at IS NULL;
  IF NOT FOUND OR v_l.owner_id <> v_uid THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public._has_analytics_plan(v_uid) THEN
    RAISE EXCEPTION 'analytics_not_in_plan';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'impressions', coalesce(t.impressions, 0), 'views', coalesce(t.views, 0),
                                               'favorites', coalesce(t.favorites, 0), 'reveals', coalesce(t.reveals, 0),
                                               'conversations', coalesce(t.conversations, 0), 'offers', coalesce(t.offers, 0),
                                               'viewings', coalesce(t.viewings, 0)) ORDER BY d.day), '[]'::jsonb)
    INTO v_series
    FROM generate_series((v_today - (v_days - 1))::timestamp, v_today::timestamp, interval '1 day') AS g(ts)
    CROSS JOIN LATERAL (SELECT g.ts::date AS day) d
    LEFT JOIN (SELECT s.day, sum(s.impressions) AS impressions, sum(s.views) AS views, sum(s.favorites) AS favorites, sum(s.reveals) AS reveals,
                      sum(s.conversations) AS conversations, sum(s.offers) AS offers, sum(s.viewings) AS viewings
                 FROM public.listing_daily_stats s WHERE s.listing_id = p_listing AND s.day > v_today - v_days GROUP BY s.day) t ON t.day = d.day;

  SELECT coalesce(jsonb_agg(jsonb_build_object('source', x.source, 'impressions', x.impressions, 'views', x.views) ORDER BY x.ord), '[]'::jsonb)
    INTO v_src
    FROM (SELECT o.source, o.ord, coalesce(sum(s.impressions), 0) AS impressions, coalesce(sum(s.views), 0) AS views
            FROM (VALUES ('organic', 1), ('premium', 2), ('featured', 3)) AS o(source, ord)
            LEFT JOIN public.listing_daily_stats s ON s.listing_id = p_listing AND s.source = o.source::"ListingEventSource" AND s.day > v_today - v_days
           GROUP BY o.source, o.ord) x;

  SELECT coalesce(sum(s.impressions), 0) AS impressions, coalesce(sum(s.views), 0) AS views, coalesce(sum(s.favorites), 0) AS favorites,
         coalesce(sum(s.reveals + s.conversations), 0) AS contacts
    INTO v_mine FROM public.listing_daily_stats s WHERE s.listing_id = p_listing AND s.day > v_today - v_days;

  SELECT count(*) AS sample,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY q.impressions) AS impressions,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY q.views) AS views,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY q.favorites) AS favorites,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY q.contacts) AS contacts
    INTO v_peers
    FROM (SELECT l2.id, coalesce(sum(s.impressions), 0) AS impressions, coalesce(sum(s.views), 0) AS views, coalesce(sum(s.favorites), 0) AS favorites,
                 coalesce(sum(s.reveals + s.conversations), 0) AS contacts
            FROM public.listings l2 JOIN public.sub_cities sc2 ON sc2.id = l2.sub_city_id
            LEFT JOIN public.listing_daily_stats s ON s.listing_id = l2.id AND s.day > v_today - v_days
           WHERE l2.id <> p_listing AND l2.property_type = v_l.property_type AND l2.purpose = v_l.purpose AND sc2.city_id = v_l.city_id
             AND public.listing_is_discoverable(l2.status, l2.deleted_at)
           GROUP BY l2.id) q;
  IF v_peers.sample >= 5 THEN
    v_bench := jsonb_build_object('sample', v_peers.sample,
      'median', jsonb_build_object('impressions', round(v_peers.impressions::numeric, 1), 'views', round(v_peers.views::numeric, 1),
                                   'favorites', round(v_peers.favorites::numeric, 1), 'contacts', round(v_peers.contacts::numeric, 1)),
      'mine', jsonb_build_object('impressions', v_mine.impressions, 'views', v_mine.views, 'favorites', v_mine.favorites, 'contacts', v_mine.contacts));
  END IF;

  RETURN jsonb_build_object('listing_id', p_listing, 'days', v_days, 'series', v_series, 'sources', v_src, 'benchmark', v_bench);
END
$function$;

-- 7. "Responds quickly" -----------------------------------------------------------------------------------------------------------
-- The S3.4 function with its S5.1 seam filled. For every lister: each thread whose seeker wrote first in the last 30 days is one sample.
-- Its reply time is the minutes from the seeker's first message to the lister's first message after it. A thread the lister has not
-- answered counts, at the time it has waited so far, once that wait passes the badge threshold (so ignoring people lowers the median); a
-- thread still inside the threshold is not counted yet. `threads_30d` is the number of samples, `median_first_reply_minutes` their median.
-- The badge rule (D17 rule 4) is unchanged: at least `badge_fast_reply_min_threads` samples and a median within `badge_fast_reply_hours`.
CREATE INDEX conversations_created_idx ON public.conversations (created_at);

CREATE OR REPLACE FUNCTION public._refresh_profile_activity_stats()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_hours numeric := public._cfg('badge_fast_reply_hours');
  v_min   integer := public._cfg('badge_fast_reply_min_threads')::integer;
  n       integer;
BEGIN
  INSERT INTO public.profile_activity_stats (profile_id)
  SELECT DISTINCT l.owner_id
    FROM public.listings l JOIN public.profiles p ON p.id = l.owner_id
   WHERE l.deleted_at IS NULL AND p.deleted_at IS NULL
  ON CONFLICT (profile_id) DO NOTHING;

  WITH first_seeker AS (
    SELECT c.id AS conversation_id, c.lister_id,
           (SELECT min(m.created_at) FROM public.messages m WHERE m.conversation_id = c.id AND m.sender_id = c.seeker_id) AS at
      FROM public.conversations c
     WHERE c.created_at > now() - interval '30 days'
  ), samples AS (
    SELECT f.lister_id, f.at AS asked_at,
           (SELECT min(m.created_at) FROM public.messages m
             WHERE m.conversation_id = f.conversation_id AND m.sender_id = f.lister_id AND m.created_at > f.at) AS answered_at
      FROM first_seeker f
     WHERE f.at IS NOT NULL AND f.at > now() - interval '30 days'
  ), measured AS (
    SELECT s.lister_id, extract(epoch FROM (coalesce(s.answered_at, now()) - s.asked_at)) / 60.0 AS minutes
      FROM samples s
     WHERE s.answered_at IS NOT NULL OR s.asked_at <= now() - make_interval(secs => v_hours * 3600)
  ), agg AS (
    SELECT m.lister_id, count(*)::integer AS threads, percentile_cont(0.5) WITHIN GROUP (ORDER BY m.minutes) AS median_minutes
      FROM measured m GROUP BY m.lister_id
  )
  UPDATE public.profile_activity_stats a SET
    threads_30d = coalesce(g.threads, 0),
    median_first_reply_minutes = round(g.median_minutes)::integer
  FROM (SELECT st.profile_id, ag.threads, ag.median_minutes FROM public.profile_activity_stats st LEFT JOIN agg ag ON ag.lister_id = st.profile_id) g
  WHERE g.profile_id = a.profile_id;

  UPDATE public.profile_activity_stats a SET
    responds_quickly = a.threads_30d >= v_min
                       AND a.median_first_reply_minutes IS NOT NULL
                       AND a.median_first_reply_minutes <= v_hours * 60,
    computed_at = now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$function$;

-- 8. mobile_listings: no phone number ---------------------------------------------------------------------------------------------
-- The S4.5 view with one change: `owner_phone` is a typed NULL for every listing (the v1 rule gave it to every listing under 40,000 ETB,
-- a managed-marketplace leftover). The column stays so an installed build that selects it still works; it shows no number and the app
-- asks `contacts.revealPhone` instead.
CREATE OR REPLACE VIEW public.mobile_listings AS
 SELECT l.id,
    l.title,
    l.description,
    l.price,
    l.property_type,
    l.purpose,
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM public.verifications v
              WHERE ((v.profile_id = l.owner_id) AND (v.kind = 'identity'::public."VerificationKind") AND (v.status = 'approved'::public."VerificationStatus")))) THEN 'verified'::text
            ELSE 'unverified'::text
        END AS ownership_verification_status,
    l.construction_status,
    l.is_negotiable,
    l.show_map,
        CASE
            WHEN (l.show_map OR (l.lat IS NULL)) THEN (l.lat)::double precision
            ELSE ((l.lat)::double precision + ((j.dist_m * cos(j.angle)) / (111320.0)::double precision))
        END AS lat,
        CASE
            WHEN (l.show_map OR (l.lng IS NULL) OR (l.lat IS NULL)) THEN (l.lng)::double precision
            ELSE ((l.lng)::double precision + ((j.dist_m * sin(j.angle)) / ((111320.0)::double precision * cos(radians((l.lat)::double precision)))))
        END AS lng,
    l.activated_at,
    l.last_renewed_at,
    l.created_at,
    sc.name AS subcity_name,
    c.name AS city_name,
    pm.bedrooms,
    pm.bathrooms,
    pm.kitchens,
    pm.area_sqm,
    pm.floor_count,
    pm.woreda,
    pm.nearby_schools,
    pm.nearby_hospitals,
    pm.nearby_markets,
    pm.has_parking,
    pm.has_generator,
    pm.has_water_tank,
    pm.has_elevator,
    pm.has_security_guard,
    pm.has_balcony_terrace,
    pm.is_furnished,
    o.full_name AS owner_name,
    NULL::text AS owner_phone,
    NULL::numeric AS deal_price,
    NULL::timestamp with time zone AS deal_expires_at,
    l.ranked_at,
    array_remove(public._profile_trust_badges(l.owner_id), 'phone_verified') AS trust_badges,
    ARRAY( SELECT b.badge
           FROM ( SELECT 'featured'::text AS badge,
                    1 AS ord
                  WHERE (EXISTS ( SELECT 1
                           FROM public.active_listing_boosts ab
                          WHERE ((ab.listing_id = l.id) AND (ab.kind = 'featured'::text))))
                UNION ALL
                 SELECT 'premium'::text AS text,
                    2
                  WHERE (EXISTS ( SELECT 1
                           FROM public.active_listing_boosts ab
                          WHERE ((ab.listing_id = l.id) AND (ab.kind = 'premium'::text))))
                UNION ALL
                 SELECT 'under_offer'::text AS text,
                    3
                  WHERE (l.status = 'under_offer'::public."ListingStatus")
                UNION ALL
                 SELECT 'price_reduced'::text AS text,
                    4
                  WHERE (EXISTS ( SELECT 1
                           FROM public.listing_price_history h
                          WHERE ((h.listing_id = l.id) AND (h.changed_at > (now() - '14 days'::interval)) AND (h.new_price <= (h.old_price * 0.95)) AND (l.price < h.old_price))))) b
          ORDER BY b.ord) AS listing_badges,
    ap.slug AS agency_slug,
    ap.business_name AS agency_name,
    l.published_at,
    l.quality_score,
    c.id AS city_id
   FROM ((((((public.listings l
     JOIN public.sub_cities sc ON ((sc.id = l.sub_city_id)))
     JOIN public.cities c ON ((c.id = sc.city_id)))
     LEFT JOIN public.property_metadata pm ON ((pm.id = l.id)))
     LEFT JOIN public.profiles o ON ((o.id = l.owner_id)))
     LEFT JOIN public.agency_profiles ap ON ((ap.profile_id = l.owner_id)))
     CROSS JOIN LATERAL ( SELECT (((((abs((((('x'::text || substr(md5(((l.id)::text || 'bearing'::text)), 1, 8)))::bit(32))::integer)::bigint) % (100000)::bigint))::double precision / (100000.0)::double precision) * (2)::double precision) * pi()) AS angle,
            ((120.0)::double precision + ((((abs((((('x'::text || substr(md5(((l.id)::text || 'dist'::text)), 1, 8)))::bit(32))::integer)::bigint) % (100000)::bigint))::double precision / (100000.0)::double precision) * (130.0)::double precision)) AS dist_m) j)
  WHERE public.listing_is_discoverable(l.status, l.deleted_at);

-- 9. grants and the first partitions ----------------------------------------------------------------------------------------------
-- Writers and internals: the service role only. The door and the caller-scoped reads: `authenticated` as well (each starts by asking who the
-- caller is). The event intake also takes `anon`: a guest's impressions and views count (it can write nothing else).
DO $grants$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'fn_contact_reveals_immutable()', 'fn_listing_events_append_only()', '_ensure_listing_event_partitions(integer)',
    '_log_listing_event(uuid, "ListingEventKind", uuid, "ListingEventSource", uuid)', 'fn_listing_events_favorite()',
    'fn_listing_events_conversation()', 'fn_listing_events_offer()', 'fn_listing_events_viewing()', '_record_listing_events(jsonb)',
    '_stats_rollup(integer)', '_reveal_phone(uuid, "ContactChannel")', '_has_analytics_plan(uuid)', '_my_listing_stats(uuid)',
    '_listing_analytics(uuid, integer)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['_reveal_phone(uuid, "ContactChannel")', '_my_listing_stats(uuid)', '_listing_analytics(uuid, integer)'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION public._record_listing_events(jsonb) TO anon, authenticated;
END
$grants$;

SELECT public._ensure_listing_event_partitions(3);
