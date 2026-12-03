-- v2 S4.5: boosts and ranking (spec monetization §4, decisions D10, R1, R2).
--
-- What a lister buys (S4.2), holds as stock (S4.3) and spends here: Premium (the top of search), Featured (the home page and city
-- pages) and Refresh (back to the top of the default sort). R1: there is no "Urgent". R2: a Premium placement is marked on the card.
--
--   1. system_configuration.premium_slots_per_page / featured_slots_per_city, and `_cfg` for both.
--   2. listings.quality_score and its derivation (photos, description length, a document badge): the tie-breaker of "Recommended".
--   3. listing_boosts: the table, its guard entity `boost` (scheduled -> active | cancelled, active -> ended | cancelled), row security.
--   4. The doors and the pieces under them:
--        _boost_blocker           may this listing take this boost now (status, one live boost per kind, one refresh per 24 h)
--        _featured_next_start     the first moment a Featured boost of N days fits the city's inventory (slots x 3 at a time)
--        _start_boost / _do_refresh   the writes, internal
--        _apply_boost             the lister's door: claim the stock, start the boost or bump ranked_at
--        _cancel_boost_row        end a live boost early; 3 or more whole days left come back as a credit of the same kind
--        _cancel_my_boost         the lister's door for it
--        _cancel_listing_boosts   what a terminal listing does to its boosts (trigger on listings)
--        _peek_boost_start        what the Boost sheet shows before paying: the date a Featured boost would start
--        _apply_order_boosts      Finance's confirm applies a boost line that targets a listing (wrapped around the S4.4 attach)
--   5. The cron body `_boost_tick` (end, reschedule, start, notices) and `_refresh_listing_quality`.
--   6. active_listing_boosts and mobile_listings: `premium` / `featured` in `listing_badges`, plus published_at, quality_score, city_id.
--
-- Writes are SQL doors only: `authenticated` has no INSERT / UPDATE / DELETE grant on listing_boosts, and every status move sets the
-- transaction-local `gezalink.transition = 'boost'` that the guard trigger asks for.

-- 1. configuration -------------------------------------------------------------------------------------------------------------
-- `premium_slots_per_page`: how many Premium listings the strip at the top of a search carries. `featured_slots_per_city`: how many
-- Featured listings a city's carousel shows at a time; the city's inventory (how many Featured boosts may run at once) is three
-- times that, so each one is on show about a third of the time (spec §4).
ALTER TABLE public.system_configuration
  ADD COLUMN premium_slots_per_page  integer NOT NULL DEFAULT 3,
  ADD COLUMN featured_slots_per_city integer NOT NULL DEFAULT 4,
  ADD CONSTRAINT ck_sysconfig_premium_slots  CHECK (premium_slots_per_page BETWEEN 1 AND 10),
  ADD CONSTRAINT ck_sysconfig_featured_slots CHECK (featured_slots_per_city BETWEEN 1 AND 20);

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
  IF p_key NOT IN ('offer_counter_cap', 'spot_check_rate', 'badge_fast_reply_hours', 'badge_fast_reply_min_threads', 'vat_rate',
                   'billing_enforce', 'free_window_duration_days', 'premium_slots_per_page', 'featured_slots_per_city') THEN
    RAISE EXCEPTION 'unknown_setting' USING ERRCODE = 'P0001';
  END IF;
  SELECT CASE p_key WHEN 'offer_counter_cap' THEN s.offer_counter_cap::numeric
                    WHEN 'spot_check_rate' THEN s.spot_check_rate
                    WHEN 'badge_fast_reply_hours' THEN s.badge_fast_reply_hours
                    WHEN 'badge_fast_reply_min_threads' THEN s.badge_fast_reply_min_threads::numeric
                    WHEN 'vat_rate' THEN s.vat_rate
                    WHEN 'billing_enforce' THEN (CASE WHEN s.billing_enforce THEN 1 ELSE 0 END)::numeric
                    WHEN 'free_window_duration_days' THEN s.free_window_duration_days::numeric
                    WHEN 'premium_slots_per_page' THEN s.premium_slots_per_page::numeric
                    WHEN 'featured_slots_per_city' THEN s.featured_slots_per_city::numeric END
    INTO v FROM public.system_configuration s ORDER BY s.created_at DESC LIMIT 1;
  RETURN coalesce(v, CASE p_key WHEN 'offer_counter_cap' THEN 10 WHEN 'spot_check_rate' THEN 0.2
                               WHEN 'badge_fast_reply_hours' THEN 4 WHEN 'badge_fast_reply_min_threads' THEN 5
                               WHEN 'vat_rate' THEN 0.15 WHEN 'billing_enforce' THEN 0
                               WHEN 'free_window_duration_days' THEN 30
                               WHEN 'premium_slots_per_page' THEN 3 WHEN 'featured_slots_per_city' THEN 4 END);
END
$function$;

-- 2. quality --------------------------------------------------------------------------------------------------------------------
-- The tie-breaker of the "Recommended" sort (spec §4: `ranked_at DESC` with photo count, description length and a trust badge
-- behind it). 0 to 100: up to ten photos at 4 points, one point per 50 characters of description up to 20, and 40 for a lister whose
-- ID or licence a moderator approved (never the phone badge, which every lister has). A cached column, refreshed by the boost
-- cron: the score only separates listings whose rank clock is equal (a bulk move, the S2.3 migration), so a few minutes of
-- staleness cannot be seen.
ALTER TABLE public.listings ADD COLUMN quality_score smallint NOT NULL DEFAULT 0;
ALTER TABLE public.listings ADD CONSTRAINT ck_listings_quality_score CHECK (quality_score BETWEEN 0 AND 100);

CREATE OR REPLACE FUNCTION public._listing_quality_score(p_listing uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT least((SELECT count(*) FROM public.listing_media m WHERE m.listing_id = l.id AND m.media_type::text = 'image'), 10)::integer * 4
         + least(char_length(coalesce(l.description, '')) / 50, 20)
         + CASE WHEN cardinality(array_remove(public._profile_trust_badges(l.owner_id), 'phone_verified')) > 0 THEN 40 ELSE 0 END
    FROM public.listings l WHERE l.id = p_listing
$function$;

-- Every discoverable listing, one statement; returns how many scores changed.
CREATE OR REPLACE FUNCTION public._refresh_listing_quality()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  n integer;
BEGIN
  WITH s AS (
    SELECT l.id, public._listing_quality_score(l.id) AS score
      FROM public.listings l
     WHERE public.listing_is_discoverable(l.status, l.deleted_at)
  )
  UPDATE public.listings l SET quality_score = s.score
    FROM s WHERE l.id = s.id AND l.quality_score IS DISTINCT FROM s.score;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$function$;

-- 3. the table ------------------------------------------------------------------------------------------------------------------
CREATE TYPE public."BoostKind"   AS ENUM ('premium', 'featured', 'refresh');
CREATE TYPE public."BoostStatus" AS ENUM ('scheduled', 'active', 'ended', 'cancelled');

-- `city_id` is the city the listing was in when the boost was applied (Featured only): the inventory counts by it, and a lister
-- who later moves the listing does not free or take a slot in another city. `duration_days` is the entitlement's, kept so a
-- queued boost can be moved without asking the entitlement again. A Refresh is instant: its row is written `ended`, with
-- `ends_at` NULL (spec §4), and is what the one-per-24-hours rule reads. `credit_entitlement_id` is what a cancellation handed back.
-- The two `*_notified_at` columns make the notices once-only.
CREATE TABLE public.listing_boosts (
  id                     uuid                 PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id             uuid                 NOT NULL REFERENCES public.listings (id) ON UPDATE CASCADE ON DELETE CASCADE,
  kind                   "BoostKind"          NOT NULL,
  entitlement_id         uuid                 NOT NULL REFERENCES public.entitlements (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  city_id                uuid                 REFERENCES public.cities (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  duration_days          integer,
  starts_at              timestamptz          NOT NULL,
  ends_at                timestamptz,
  status                 "BoostStatus"        NOT NULL,
  cancelled_at           timestamptz,
  cancel_reason          text,
  credit_entitlement_id  uuid                 REFERENCES public.entitlements (id) ON UPDATE CASCADE ON DELETE SET NULL,
  started_notified_at    timestamptz,
  ending_notified_at     timestamptz,
  created_at             timestamptz          NOT NULL DEFAULT clock_timestamp(),
  updated_at             timestamptz          NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT listing_boosts_entitlement_id_key UNIQUE (entitlement_id),
  CONSTRAINT ck_listing_boosts_shape CHECK (
       (kind = 'refresh'  AND ends_at IS NULL AND duration_days IS NULL AND city_id IS NULL AND status = 'ended')
    OR (kind = 'premium'  AND ends_at > starts_at AND duration_days > 0 AND city_id IS NULL)
    OR (kind = 'featured' AND ends_at > starts_at AND duration_days > 0 AND city_id IS NOT NULL))
);
COMMENT ON TABLE public.listing_boosts IS 'A boost a lister spent an entitlement on: Premium, Featured (per-city inventory, may be queued as scheduled) or Refresh (instant, written ended). Spec monetization §4. Written only by the doors of the S4.5 migration; status moves under the guard entity `boost`.';

CREATE INDEX listing_boosts_kind_status_starts_at_ends_at_idx ON public.listing_boosts (kind, status, starts_at, ends_at);
-- one live Premium and one live Featured per listing; a Refresh is not a state of the listing
CREATE UNIQUE INDEX listing_boosts_one_live_per_kind ON public.listing_boosts (listing_id, kind)
  WHERE kind <> 'refresh' AND status IN ('scheduled', 'active');
CREATE INDEX listing_boosts_listing_id_created_at_idx ON public.listing_boosts (listing_id, created_at DESC);
CREATE INDEX listing_boosts_featured_city_idx ON public.listing_boosts (city_id, starts_at)
  WHERE kind = 'featured' AND status IN ('scheduled', 'active');
CREATE INDEX listing_boosts_refresh_idx ON public.listing_boosts (listing_id, starts_at DESC) WHERE kind = 'refresh';

-- the guard: scheduled -> active | cancelled, active -> ended | cancelled; ended and cancelled are terminal
INSERT INTO public.workflow_guard_mode (entity, mode) VALUES ('boost', 'enforce');
INSERT INTO public.workflow_transitions (entity, from_status, to_status) VALUES
  ('boost', 'scheduled', 'active'),
  ('boost', 'scheduled', 'cancelled'),
  ('boost', 'active',    'ended'),
  ('boost', 'active',    'cancelled');
CREATE TRIGGER trg_listing_boosts_transition_guard
  BEFORE UPDATE OF status ON public.listing_boosts
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.fn_guard_status_transition('boost', 'status');

ALTER TABLE public.listing_boosts ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.listing_boosts TO service_role;
-- a lister reads the boosts of their own listings; staff read all (the moderation and finance consoles). Nobody writes but the doors.
GRANT SELECT ON public.listing_boosts TO authenticated;
CREATE POLICY listing_boosts_select ON public.listing_boosts FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.listings l WHERE l.id = listing_id AND l.owner_id = auth.uid())
         OR public._actor_role_in(ARRAY['admin', 'moderator', 'finance']));

-- 4. the pieces ------------------------------------------------------------------------------------------------------------------
-- Why a listing cannot take this boost now, or NULL. (Volatile on purpose: every statement sees the latest committed rows, after the
-- caller's lock.) Status: only `active` and `under_offer` (a paused listing keeps a boost it
-- already has, and its clock runs, but it cannot be sold one). One live Premium and one live Featured per listing. One Refresh per
-- listing per 24 hours.
CREATE OR REPLACE FUNCTION public._boost_blocker(p_listing uuid, p_kind "BoostKind")
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_status "ListingStatus";
  v_del    timestamptz;
BEGIN
  SELECT l.status, l.deleted_at INTO v_status, v_del FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND OR v_del IS NOT NULL THEN
    RETURN 'not_found';
  END IF;
  IF v_status NOT IN ('active', 'under_offer') THEN
    RETURN 'listing_not_boostable';
  END IF;
  IF p_kind = 'refresh' THEN
    IF EXISTS (SELECT 1 FROM public.listing_boosts b
                WHERE b.listing_id = p_listing AND b.kind = 'refresh' AND b.starts_at > now() - interval '24 hours') THEN
      RETURN 'refresh_too_soon';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.listing_boosts b
                 WHERE b.listing_id = p_listing AND b.kind = p_kind AND b.status IN ('scheduled', 'active')) THEN
    RETURN 'boost_already_applied';
  END IF;
  RETURN NULL;
END
$function$;

-- The first moment a Featured boost of `p_days` fits in a city: at most `featured_slots_per_city x 3` run at once. A boost counts
-- from its starts_at to its ends_at, queued ones included, so a purchase made while the city is full is dated after the first
-- window with room (spec §4). The candidates are now and each moment an existing boost ends; the peak overlap of the new window is
-- measured at its start and at every start inside it. `p_ignore` leaves one boost out (a queued boost looking for an earlier date).
CREATE OR REPLACE FUNCTION public._featured_next_start(p_city uuid, p_days integer, p_ignore uuid DEFAULT NULL)
 RETURNS timestamptz
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cap  integer := public._cfg('featured_slots_per_city')::integer * 3;
  v_t    timestamptz;
  v_end  timestamptz;
  v_peak integer;
BEGIN
  FOR v_t IN
    SELECT c.t FROM (
      SELECT now() AS t
      UNION
      SELECT b.ends_at FROM public.listing_boosts b
       WHERE b.kind = 'featured' AND b.city_id = p_city AND b.status IN ('scheduled', 'active')
         AND b.ends_at > now() AND b.id IS DISTINCT FROM p_ignore
    ) c ORDER BY c.t
  LOOP
    v_end := v_t + make_interval(days => p_days);
    SELECT coalesce(max(x.n), 0) INTO v_peak FROM (
      SELECT (SELECT count(*) FROM public.listing_boosts b
               WHERE b.kind = 'featured' AND b.city_id = p_city AND b.status IN ('scheduled', 'active')
                 AND b.id IS DISTINCT FROM p_ignore AND b.starts_at <= s.t AND b.ends_at > s.t) AS n
        FROM (SELECT v_t AS t
              UNION
              SELECT b.starts_at FROM public.listing_boosts b
               WHERE b.kind = 'featured' AND b.city_id = p_city AND b.status IN ('scheduled', 'active')
                 AND b.id IS DISTINCT FROM p_ignore AND b.starts_at > v_t AND b.starts_at < v_end) s
    ) x;
    IF v_peak < v_cap THEN
      RETURN v_t;
    END IF;
  END LOOP;
  -- unreachable while the cap is at least 1: after the last end nothing overlaps
  RAISE EXCEPTION 'featured_inventory_unavailable';
END
$function$;

-- What the Boost sheet shows before paying: when a Featured boost of `p_days` would start for this listing. The lister, or staff.
CREATE OR REPLACE FUNCTION public._peek_boost_start(p_listing uuid, p_days integer)
 RETURNS timestamptz
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_city uuid;
  v_own  uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  IF p_days IS NULL OR p_days < 1 OR p_days > 365 THEN
    RAISE EXCEPTION 'invalid_duration';
  END IF;
  SELECT l.owner_id, sc.city_id INTO v_own, v_city
    FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id
   WHERE l.id = p_listing AND l.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_own <> v_uid AND coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator', 'finance') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  RETURN public._featured_next_start(v_city, p_days);
END
$function$;

-- What the Boost sheet asks: for each kind, why this listing cannot take it now (`_boost_blocker`'s answer, NULL when it can), and for
-- a Refresh the moment the next one is allowed. The lister, or staff. One definition of the rules, so the sheet cannot promise what
-- the door will refuse.
CREATE OR REPLACE FUNCTION public._boost_blockers(p_listing uuid)
 RETURNS TABLE(kind "BoostKind", blocker text, next_at timestamptz)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_own uuid;
  v_k   public."BoostKind";
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT l.owner_id INTO v_own FROM public.listings l WHERE l.id = p_listing AND l.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_own <> v_uid AND coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator', 'finance') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  FOREACH v_k IN ARRAY ARRAY['premium', 'featured', 'refresh']::public."BoostKind"[] LOOP
    kind := v_k;
    blocker := public._boost_blocker(p_listing, v_k);
    next_at := CASE WHEN v_k = 'refresh' THEN
                 (SELECT max(b.starts_at) + interval '24 hours' FROM public.listing_boosts b
                   WHERE b.listing_id = p_listing AND b.kind = 'refresh' AND b.starts_at > now() - interval '24 hours')
               END;
    RETURN NEXT;
  END LOOP;
END
$function$;

-- Brings forward every queued Featured boost of a city that now has room earlier (a cancellation freed a slot). FIFO by purchase.
-- Returns how many moved. The caller holds the city lock.
CREATE OR REPLACE FUNCTION public._reschedule_featured(p_city uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b   record;
  v_s timestamptz;
  n   integer := 0;
BEGIN
  FOR b IN
    SELECT x.id, x.duration_days, x.starts_at FROM public.listing_boosts x
     WHERE x.kind = 'featured' AND x.city_id = p_city AND x.status = 'scheduled'
     ORDER BY x.created_at, x.id
  LOOP
    v_s := public._featured_next_start(p_city, b.duration_days, b.id);
    IF v_s < b.starts_at THEN
      UPDATE public.listing_boosts SET starts_at = v_s, ends_at = v_s + make_interval(days => b.duration_days), updated_at = clock_timestamp()
       WHERE id = b.id;
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END
$function$;

-- Starts a boost whose entitlement has already been claimed for the listing. Premium starts now. Featured takes the city lock, then
-- the first window with room: now when there is room (`active`), a later date when the city is full (`scheduled`).
CREATE OR REPLACE FUNCTION public._start_boost(p_listing uuid, p_kind "BoostKind", p_entitlement uuid, p_days integer)
 RETURNS TABLE(boost_id uuid, status text, starts_at timestamptz, ends_at timestamptz)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_city   uuid;
  v_start  timestamptz := now();
  v_status "BoostStatus";
  v_end    timestamptz;
  v_id     uuid;
BEGIN
  IF p_kind = 'featured' THEN
    SELECT sc.city_id INTO v_city FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id WHERE l.id = p_listing;
    PERFORM pg_advisory_xact_lock(hashtextextended('boost_featured_city:' || v_city::text, 0));
    v_start := public._featured_next_start(v_city, p_days);
  END IF;
  v_status := CASE WHEN v_start <= now() THEN 'active' ELSE 'scheduled' END;
  v_end := v_start + make_interval(days => p_days);
  INSERT INTO public.listing_boosts (listing_id, kind, entitlement_id, city_id, duration_days, starts_at, ends_at, status)
  VALUES (p_listing, p_kind, p_entitlement, v_city, p_days, v_start, v_end, v_status)
  RETURNING id INTO v_id;
  RETURN QUERY SELECT v_id, v_status::text, v_start, v_end;
END
$function$;

-- A Refresh: the rank clock moves to now (`published_at` never does, so the "Newest" sort cannot be gamed), and a row records it.
CREATE OR REPLACE FUNCTION public._do_refresh(p_listing uuid, p_entitlement uuid)
 RETURNS TABLE(boost_id uuid, status text, starts_at timestamptz, ends_at timestamptz)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  UPDATE public.listings SET ranked_at = now() WHERE id = p_listing;
  INSERT INTO public.listing_boosts (listing_id, kind, entitlement_id, starts_at, status)
  VALUES (p_listing, 'refresh', p_entitlement, now(), 'ended')
  RETURNING id INTO v_id;
  RETURN QUERY SELECT v_id, 'ended'::text, now(), NULL::timestamptz;
END
$function$;

-- The lister's door. Checks first, then claims the stock (first-in-first-out like every other spend, narrowed to one duration when
-- the sheet names it), then starts the boost. Everything is one transaction: a refusal leaves nothing spent.
CREATE OR REPLACE FUNCTION public._apply_boost(p_listing uuid, p_kind "BoostKind", p_duration_days integer DEFAULT NULL)
 RETURNS TABLE(boost_id uuid, status text, starts_at timestamptz, ends_at timestamptz, source text, duration_days integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid     uuid := auth.uid();
  v_owner   uuid;
  v_del     timestamptz;
  v_block   text;
  v_ekind   public."EntitlementKind";
  v_ent     uuid;
  v_src     public."EntitlementSource";
  v_days    integer;
  v_round   integer := 0;
  v_claimed integer;
  v_b       record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT l.owner_id, l.deleted_at INTO v_owner, v_del FROM public.listings l WHERE l.id = p_listing FOR UPDATE;
  IF NOT FOUND OR v_del IS NOT NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_owner <> v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  v_block := public._boost_blocker(p_listing, p_kind);
  IF v_block = 'listing_not_boostable' THEN
    RAISE EXCEPTION 'listing_not_boostable';
  ELSIF v_block = 'boost_already_applied' THEN
    RAISE EXCEPTION 'boost_already_applied';
  ELSIF v_block = 'refresh_too_soon' THEN
    RAISE EXCEPTION 'refresh_too_soon';
  ELSIF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  v_ekind := CASE p_kind WHEN 'premium' THEN 'boost_premium' WHEN 'featured' THEN 'boost_featured' ELSE 'refresh' END;
  IF p_kind = 'refresh' AND p_duration_days IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_duration';
  END IF;

  LOOP
    v_round := v_round + 1;
    IF v_round > 25 THEN
      RAISE EXCEPTION 'entitlement_busy' USING ERRCODE = 'P0001';
    END IF;
    SELECT e.id INTO v_ent FROM public.entitlements e
     WHERE e.user_id = v_uid AND e.kind = v_ekind AND e.status = 'available'
       AND (e.valid_until IS NULL OR e.valid_until > now())
       AND (p_duration_days IS NULL OR e.duration_days = p_duration_days)
     ORDER BY e.valid_until NULLS LAST,
              CASE e.source WHEN 'credit' THEN 1 WHEN 'migration' THEN 2 WHEN 'grant' THEN 3 WHEN 'subscription' THEN 4 ELSE 5 END,
              e.created_at, e.id
     LIMIT 1;
    IF v_ent IS NULL THEN
      RAISE EXCEPTION 'boost_unavailable';
    END IF;
    PERFORM set_config('gezalink.transition', 'entitlement', true);
    UPDATE public.entitlements e SET status = 'consumed', consumed_by_listing_id = p_listing, consumed_at = now()
     WHERE e.id = v_ent AND e.status = 'available' AND (e.valid_until IS NULL OR e.valid_until > now())
    RETURNING e.source, e.duration_days INTO v_src, v_days;
    GET DIAGNOSTICS v_claimed = ROW_COUNT;
    PERFORM set_config('gezalink.transition', '', true);
    EXIT WHEN v_claimed = 1;
  END LOOP;
  PERFORM public._ent_log(v_ent, 'consumed', v_uid, p_listing, p_kind::text);

  IF p_kind = 'refresh' THEN
    SELECT * INTO v_b FROM public._do_refresh(p_listing, v_ent);
  ELSE
    SELECT * INTO v_b FROM public._start_boost(p_listing, p_kind, v_ent, v_days);
  END IF;
  RETURN QUERY SELECT v_b.boost_id, v_b.status, v_b.starts_at, v_b.ends_at, v_src::text, v_days;
END
$function$;

-- Ends a live boost early. 3 or more whole days left (a queued boost: all of them) come back as a `credit` entitlement of the same
-- kind and that many days (spec §4); fewer give nothing. The entitlement the boost spent stays `consumed`. Returns the credit's id,
-- or NULL. `p_notify` queues the lister's notice (a take-down; not when the lister pressed the button themselves).
CREATE OR REPLACE FUNCTION public._cancel_boost_row(p_boost uuid, p_reason text, p_actor uuid, p_notify boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_b      public.listing_boosts%ROWTYPE;
  v_user   uuid;
  v_title  text;
  v_left   integer;
  v_credit uuid;
  v_prev   text := coalesce(current_setting('gezalink.transition', true), '');
BEGIN
  SELECT * INTO v_b FROM public.listing_boosts b WHERE b.id = p_boost FOR UPDATE;
  IF NOT FOUND OR v_b.status NOT IN ('scheduled', 'active') THEN
    RETURN NULL;
  END IF;
  SELECT e.user_id INTO v_user FROM public.entitlements e WHERE e.id = v_b.entitlement_id;
  SELECT l.title INTO v_title FROM public.listings l WHERE l.id = v_b.listing_id;

  v_left := floor(extract(epoch FROM (v_b.ends_at - greatest(now(), v_b.starts_at))) / 86400)::integer;
  IF v_left >= 3 THEN
    INSERT INTO public.entitlements (user_id, kind, duration_days, source)
    VALUES (v_user, CASE v_b.kind WHEN 'premium' THEN 'boost_premium' ELSE 'boost_featured' END::"EntitlementKind", v_left, 'credit')
    RETURNING id INTO v_credit;
    PERFORM public._ent_log(v_credit, 'granted', p_actor, v_b.listing_id, 'boost cancelled: ' || p_reason);
  END IF;

  PERFORM set_config('gezalink.transition', 'boost', true);
  UPDATE public.listing_boosts
     SET status = 'cancelled', cancelled_at = now(), cancel_reason = p_reason, credit_entitlement_id = v_credit, updated_at = clock_timestamp()
   WHERE id = p_boost;
  PERFORM set_config('gezalink.transition', v_prev, true);

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('boost_cancelled', 'listing', v_b.listing_id, p_actor, jsonb_build_object('boost_id', p_boost, 'status', v_b.status),
          jsonb_build_object('status', 'cancelled', 'kind', v_b.kind, 'credit_entitlement_id', v_credit, 'days_credited', CASE WHEN v_credit IS NULL THEN 0 ELSE v_left END),
          p_reason);

  IF p_notify THEN
    INSERT INTO public.job_outbox (kind, payload)
    VALUES ('notification.send', jsonb_build_object('key', 'boost.cancelled', 'recipient_id', v_user, 'entity_id', v_b.listing_id,
             'vars', jsonb_build_object('listing_title', v_title, 'kind', v_b.kind::text,
                                        'days', CASE WHEN v_credit IS NULL THEN 0 ELSE v_left END)));
  END IF;
  RETURN v_credit;
END
$function$;

-- The lister cancels their own Premium or Featured boost (to spend what is left on another listing, say). Not a Refresh: it is
-- already spent.
CREATE OR REPLACE FUNCTION public._cancel_my_boost(p_boost uuid)
 RETURNS TABLE(credit_id uuid, days_credited integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_b     record;
  v_credit uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT b.id, b.kind, b.status, l.owner_id INTO v_b
    FROM public.listing_boosts b JOIN public.listings l ON l.id = b.listing_id WHERE b.id = p_boost;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_b.owner_id <> v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_b.kind = 'refresh' OR v_b.status NOT IN ('scheduled', 'active') THEN
    RAISE EXCEPTION 'invalid_status';
  END IF;
  v_credit := public._cancel_boost_row(p_boost, 'cancelled_by_lister', v_uid, false);
  RETURN QUERY SELECT v_credit, coalesce((SELECT e.duration_days FROM public.entitlements e WHERE e.id = v_credit), 0);
END
$function$;

-- A listing that reached a terminal state (rented, sold, removed, archived) cancels its boosts; each gives back what is left.
CREATE OR REPLACE FUNCTION public._cancel_listing_boosts(p_listing uuid, p_reason text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
  n    integer := 0;
BEGIN
  FOR v_id IN
    SELECT b.id FROM public.listing_boosts b
     WHERE b.listing_id = p_listing AND b.kind <> 'refresh' AND b.status IN ('scheduled', 'active') ORDER BY b.id
  LOOP
    PERFORM public._cancel_boost_row(v_id, p_reason, auth.uid(), true);
    n := n + 1;
  END LOOP;
  RETURN n;
END
$function$;

CREATE OR REPLACE FUNCTION public.fn_listing_boosts_cancel()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._cancel_listing_boosts(NEW.id, 'listing_' || NEW.status::text);
  RETURN NULL;
END
$function$;
CREATE TRIGGER trg_listings_cancel_boosts
  AFTER UPDATE OF status ON public.listings
  FOR EACH ROW WHEN (NEW.status IN ('rented', 'sold', 'removed', 'archived') AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.fn_listing_boosts_cancel();

-- Finance's confirmation applies a boost line that names a listing (the buyer chose "boost this listing" and paid): the unit the
-- line minted is claimed and the boost starts, in the transaction of the confirmation. A listing that cannot take it now (paused,
-- a Premium already running, a Refresh within 24 hours) leaves the unit in stock, which the buyer spends from the Boost sheet.
-- A pack of refreshes spends one now; the rest wait.
CREATE OR REPLACE FUNCTION public._apply_order_boosts(p_order uuid, p_actor uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_item  record;
  v_ent   record;
  v_kind  public."BoostKind";
  v_ref   text;
  n       integer := 0;
BEGIN
  SELECT o.reference INTO v_ref FROM public.orders o WHERE o.id = p_order;
  FOR v_item IN
    SELECT oi.id AS item_id, oi.product_kind::text AS product_kind, oi.target_listing_id
      FROM public.order_items oi
     WHERE oi.order_id = p_order AND oi.product_kind IN ('boost_premium', 'boost_featured', 'boost_refresh')
       AND oi.target_listing_id IS NOT NULL
     ORDER BY oi.id
  LOOP
    v_kind := CASE v_item.product_kind WHEN 'boost_premium' THEN 'premium' WHEN 'boost_featured' THEN 'featured' ELSE 'refresh' END;
    SELECT e.id, e.user_id, e.duration_days INTO v_ent FROM public.entitlements e
     WHERE e.source_order_item_id = v_item.item_id AND e.source_ordinal = 1 AND e.status = 'available' FOR UPDATE;
    CONTINUE WHEN NOT FOUND;
    -- only the buyer's own live listing, and only when the blocker rules are clear
    PERFORM 1 FROM public.listings l WHERE l.id = v_item.target_listing_id AND l.owner_id = v_ent.user_id FOR UPDATE;
    CONTINUE WHEN NOT FOUND;
    CONTINUE WHEN public._boost_blocker(v_item.target_listing_id, v_kind) IS NOT NULL;

    PERFORM set_config('gezalink.transition', 'entitlement', true);
    UPDATE public.entitlements SET status = 'consumed', consumed_by_listing_id = v_item.target_listing_id, consumed_at = now() WHERE id = v_ent.id;
    PERFORM set_config('gezalink.transition', '', true);
    PERFORM public._ent_log(v_ent.id, 'consumed', p_actor, v_item.target_listing_id, 'order ' || v_ref);

    IF v_kind = 'refresh' THEN
      PERFORM public._do_refresh(v_item.target_listing_id, v_ent.id);
    ELSE
      PERFORM public._start_boost(v_item.target_listing_id, v_kind, v_ent.id, v_ent.duration_days);
    END IF;
    n := n + 1;
  END LOOP;
  RETURN n;
END
$function$;

-- S4.4's `_attach_order_listings` keeps its name (`_move_order` calls it) and now does both halves of "a confirmed order applies
-- what it bought to its target": the posting-fee half, renamed, and the boost half above.
ALTER FUNCTION public._attach_order_listings(uuid, uuid) RENAME TO _attach_order_posting_fees;
CREATE OR REPLACE FUNCTION public._attach_order_listings(p_order uuid, p_actor uuid)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public._attach_order_posting_fees(p_order, p_actor) + public._apply_order_boosts(p_order, p_actor)
$function$;

-- 5. the cron body -------------------------------------------------------------------------------------------------------------
-- One pass: end the boosts whose time is up, bring queued Featured boosts forward into freed room, start the ones whose date has
-- come (a queued one tells the lister), and warn once a day before a boost ends. The city locks are taken first and in a fixed
-- order, so an apply that holds one waits for this pass instead of crossing it.
CREATE OR REPLACE FUNCTION public._boost_tick()
 RETURNS TABLE(ended integer, started integer, rescheduled integer, ending_notices integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_city uuid;
  v_end  integer;
  v_sta  integer := 0;
  v_res  integer := 0;
  v_not  integer;
BEGIN
  FOR v_city IN
    SELECT DISTINCT b.city_id FROM public.listing_boosts b
     WHERE b.kind = 'featured' AND b.status IN ('scheduled', 'active') ORDER BY b.city_id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('boost_featured_city:' || v_city::text, 0));
  END LOOP;

  PERFORM set_config('gezalink.transition', 'boost', true);
  WITH e AS (
    UPDATE public.listing_boosts SET status = 'ended', updated_at = clock_timestamp()
     WHERE status = 'active' AND ends_at <= now() RETURNING 1
  )
  SELECT count(*)::integer INTO v_end FROM e;
  PERFORM set_config('gezalink.transition', '', true);

  FOR v_city IN SELECT DISTINCT b.city_id FROM public.listing_boosts b WHERE b.kind = 'featured' AND b.status = 'scheduled' ORDER BY b.city_id
  LOOP
    v_res := v_res + public._reschedule_featured(v_city);
  END LOOP;

  PERFORM set_config('gezalink.transition', 'boost', true);
  WITH s AS (
    UPDATE public.listing_boosts SET status = 'active', updated_at = clock_timestamp()
     WHERE status = 'scheduled' AND starts_at <= now() AND ends_at > now() RETURNING id, listing_id, kind
  ), told AS (
    INSERT INTO public.job_outbox (kind, payload)
    SELECT 'notification.send', jsonb_build_object('key', 'boost.started', 'recipient_id', l.owner_id, 'entity_id', l.id,
             'vars', jsonb_build_object('listing_title', l.title, 'kind', s.kind::text))
      FROM s JOIN public.listings l ON l.id = s.listing_id
    RETURNING 1
  )
  SELECT count(*)::integer INTO v_sta FROM s;
  -- a queued boost whose whole window passed while the cron was down never ran: it is cancelled, not started
  UPDATE public.listing_boosts SET status = 'cancelled', cancelled_at = now(), cancel_reason = 'window_passed', updated_at = clock_timestamp()
   WHERE status = 'scheduled' AND ends_at <= now();
  PERFORM set_config('gezalink.transition', '', true);

  WITH due AS (
    UPDATE public.listing_boosts SET ending_notified_at = now()
     WHERE kind <> 'refresh' AND status = 'active' AND ending_notified_at IS NULL
       AND ends_at > now() AND ends_at <= now() + interval '1 day' RETURNING listing_id, kind
  ), told AS (
    INSERT INTO public.job_outbox (kind, payload)
    SELECT 'notification.send', jsonb_build_object('key', 'boost.ending', 'recipient_id', l.owner_id, 'entity_id', l.id,
             'vars', jsonb_build_object('listing_title', l.title, 'kind', due.kind::text))
      FROM due JOIN public.listings l ON l.id = due.listing_id
    RETURNING 1
  )
  SELECT count(*)::integer INTO v_not FROM due;

  RETURN QUERY SELECT v_end, v_sta, v_res, v_not;
END
$function$;

-- 6. what visitors and the app read -----------------------------------------------------------------------------------------------
-- The boosts a visitor can see: running now, on a listing that is discoverable. This is the one definition of "live" that the
-- badge, the Premium strip and the Featured carousel all read (the portal asks the same predicate through Prisma, pinned by a test).
CREATE OR REPLACE VIEW public.active_listing_boosts AS
 SELECT b.listing_id, b.kind::text AS kind, b.city_id, b.starts_at, b.ends_at
   FROM public.listing_boosts b
   JOIN public.listings l ON l.id = b.listing_id
  WHERE b.kind IN ('premium', 'featured') AND b.status = 'active' AND b.starts_at <= now() AND b.ends_at > now()
    AND public.listing_is_discoverable(l.status, l.deleted_at);

-- `mobile_listings`: the S3.4 view with `featured` and `premium` in `listing_badges` (a Featured card is the stronger signal, so it
-- comes first) and three columns appended: `published_at` (the "Newest" sort), `quality_score` (the tie-breaker of "Recommended")
-- and `city_id` (the Featured carousel is per city). Every other column is unchanged.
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
        CASE
            WHEN (l.price < (40000)::numeric) THEN o.phone_number
            ELSE NULL::text
        END AS owner_phone,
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

-- 7. the v1 Featured boosts ---------------------------------------------------------------------------------------------------
-- S2.3 (rule B1) left every confirmed, unexpired v1 boost in `archive_v1.v2_handoff_featured_boosts`: the lister paid for a Featured
-- placement and it must keep running (decision D16). Each becomes what a bought Featured boost is now: a `migration` entitlement
-- already consumed by the listing, and an `active` `listing_boosts` row that ends when the v1 boost would have. One per listing (the
-- one that runs longest). The city inventory is NOT applied to them: they were sold under the old rules and run to their end, and the
-- new ones queue around them (`_featured_next_start` counts them). A listing that left the marketplace, or an owner that is gone, is left
-- behind. A database built from the baseline (CI, a fresh install) has no `archive_v1`, so there is nothing to move.
CREATE OR REPLACE FUNCTION public._import_v1_featured_boosts()
 RETURNS TABLE(source_rows integer, imported integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_src integer;
  v_in  integer;
BEGIN
  IF to_regclass('archive_v1.v2_handoff_featured_boosts') IS NULL THEN
    RETURN QUERY SELECT 0, 0;
    RETURN;
  END IF;
  EXECUTE 'SELECT count(*)::integer FROM archive_v1.v2_handoff_featured_boosts' INTO v_src;

  EXECUTE $q$
    WITH pick AS (
      SELECT DISTINCT ON (h.listing_id)
             h.listing_id, l.owner_id, sc.city_id, h.valid_until,
             least(coalesce(h.starts_at, now()), now()) AS began
        FROM archive_v1.v2_handoff_featured_boosts h
        JOIN public.listings l ON l.id = h.listing_id AND l.deleted_at IS NULL
                              AND l.status NOT IN ('rented', 'sold', 'removed', 'archived')
        JOIN public.sub_cities sc ON sc.id = l.sub_city_id
        JOIN public.profiles p ON p.id = l.owner_id
       WHERE h.valid_until > now()
         AND NOT EXISTS (SELECT 1 FROM public.listing_boosts b
                          WHERE b.listing_id = h.listing_id AND b.kind = 'featured' AND b.status IN ('scheduled', 'active'))
       ORDER BY h.listing_id, h.valid_until DESC
    ), ent AS (
      INSERT INTO public.entitlements (user_id, kind, duration_days, source, status, consumed_by_listing_id, consumed_at, valid_until)
      SELECT pick.owner_id, 'boost_featured',
             greatest(1, ceil(extract(epoch FROM (pick.valid_until - pick.began)) / 86400))::integer,
             'migration', 'consumed', pick.listing_id, pick.began, pick.valid_until
        FROM pick
      RETURNING id, consumed_by_listing_id, duration_days
    ), logged AS (
      INSERT INTO public.entitlement_ledger (entitlement_id, event, listing_id, note)
      SELECT e.id, ev.event, e.consumed_by_listing_id, 'v2 migration B1'
        FROM ent e CROSS JOIN (VALUES ('granted'), ('consumed')) AS ev(event)
      RETURNING 1
    )
    INSERT INTO public.listing_boosts (listing_id, kind, entitlement_id, city_id, duration_days, starts_at, ends_at, status)
    SELECT e.consumed_by_listing_id, 'featured', e.id, pick.city_id, e.duration_days, pick.began, pick.valid_until, 'active'
      FROM ent e JOIN pick ON pick.listing_id = e.consumed_by_listing_id
  $q$;
  GET DIAGNOSTICS v_in = ROW_COUNT;
  RETURN QUERY SELECT v_src, v_in;
END
$function$;

DO $move$
DECLARE
  r record;
BEGIN
  SELECT * INTO r FROM public._import_v1_featured_boosts();
  RAISE NOTICE 'v2_listing_boosts: % handoff Featured-boost rows -> % running boosts (% left behind)', r.source_rows, r.imported, r.source_rows - r.imported;
END
$move$;

-- 7. privileges ------------------------------------------------------------------------------------------------------------------
GRANT SELECT ON public.active_listing_boosts TO anon, authenticated, service_role;

DO $$
DECLARE
  f text;
BEGIN
  -- the lister's doors and the read the sheet makes: a signed-in caller (each checks who they are)
  FOREACH f IN ARRAY ARRAY[
    'public._apply_boost(uuid, public."BoostKind", integer)',
    'public._cancel_my_boost(uuid)',
    'public._peek_boost_start(uuid, integer)',
    'public._boost_blockers(uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
  -- everything else is internal: the doors above call it, the cron and the confirmation run it, no request role does
  FOREACH f IN ARRAY ARRAY[
    'public._boost_blocker(uuid, public."BoostKind")',
    'public._featured_next_start(uuid, integer, uuid)',
    'public._reschedule_featured(uuid)',
    'public._start_boost(uuid, public."BoostKind", uuid, integer)',
    'public._do_refresh(uuid, uuid)',
    'public._cancel_boost_row(uuid, text, uuid, boolean)',
    'public._cancel_listing_boosts(uuid, text)',
    'public.fn_listing_boosts_cancel()',
    'public._apply_order_boosts(uuid, uuid)',
    'public._attach_order_posting_fees(uuid, uuid)',
    'public._attach_order_listings(uuid, uuid)',
    'public._boost_tick()',
    'public._import_v1_featured_boosts()',
    'public._listing_quality_score(uuid)',
    'public._refresh_listing_quality()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END
$$;
