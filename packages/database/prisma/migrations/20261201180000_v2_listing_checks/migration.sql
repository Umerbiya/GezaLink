-- v2 S3.2: automated listing checks (spec listing-lifecycle §2), the database half.
--
-- What the checks need from Postgres, and why each piece is a SECURITY DEFINER function rather than a table grant:
--
--   cross-owner reads   The duplicate-photo check compares a listing's photos with other owners' listings, and the price
--                       check needs the price distribution of the market. `authenticated` (which every module service runs
--                       as) can read only its own listings, and must stay that way, so both questions are answered by a
--                       function that returns COUNTS and AGGREGATES, never another owner's row, id or photo.
--   writing results     A lister must not be able to write their own `pass`. The rows are inserted by
--                       `_record_listing_check_run`, which the service calls after it has computed them.
--   auto-publish        `_move_listing` refuses pending_review -> active to a lister. `_auto_publish_listing` is the one
--                       other door for that edge, and it re-reads the recorded run in SQL (complete, latest, no fail, at
--                       most one warn) and the 90-day removal rule, so the checks are a second wall and not only advice.
--                       The trust condition (subscriber or trust badge) stays in TypeScript: its inputs are the S3.4
--                       badge derivation and the S4.6 subscription, neither of which exists in SQL yet.
--
-- Also here: the config the checks read (`spot_check_rate`, the en + am word lists in `system_configuration`) and the
-- media analysis columns the pHash job fills.

-- 1. system_configuration ---------------------------------------------------------------------------------------------------------
-- spec §2: "sampled into a spot-check queue at system_configuration.spot_check_rate (default 20%)"; "phone numbers, URLs,
-- 'commission', scam phrases (en and am lists in system_configuration)".
--   banned_words_*   a hit FAILS the text-policy check (scam phrases, prohibited content)
--   flagged_words_*  a hit WARNS (the lister is asked to take it out: "commission", broker fees)
-- English terms match on word boundaries, Amharic terms anywhere in the word (the language attaches prefixes and suffixes).
-- The Amharic defaults are a starting point and are listed in docs/nov_30/amharic_review.md for a native reviewer.
-- The table is append-only, so these columns are carried into every new version (`updateSystemConfig`).
ALTER TABLE public.system_configuration
  ADD COLUMN spot_check_rate numeric(4,3) NOT NULL DEFAULT 0.200,
  ADD COLUMN banned_words_en text[] NOT NULL DEFAULT ARRAY[
    'western union', 'moneygram', 'wire transfer', 'advance payment', 'pay before viewing', 'deposit before viewing',
    'send me money', 'send money', 'gift card', 'bitcoin', 'crypto', 'guaranteed returns', 'investment opportunity']::text[],
  ADD COLUMN banned_words_am text[] NOT NULL DEFAULT ARRAY[
    'ዌስተርን ዩኒየን', 'ቅድሚያ ክፍያ', 'ገንዘብ ላኩ', 'ቢትኮይን']::text[],
  ADD COLUMN flagged_words_en text[] NOT NULL DEFAULT ARRAY[
    'commission', 'broker fee', 'agent fee', 'brokerage']::text[],
  ADD COLUMN flagged_words_am text[] NOT NULL DEFAULT ARRAY[
    'ኮሚሽን', 'ደላላ']::text[],
  ADD CONSTRAINT ck_sysconfig_spot_check_rate CHECK (spot_check_rate >= 0 AND spot_check_rate <= 1);

-- `_cfg` is the whitelisted numeric reader the module services use (they cannot read the table themselves).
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
  IF p_key NOT IN ('offer_counter_cap', 'spot_check_rate') THEN
    RAISE EXCEPTION 'unknown_setting' USING ERRCODE = 'P0001';
  END IF;
  SELECT CASE p_key WHEN 'offer_counter_cap' THEN s.offer_counter_cap::numeric
                    WHEN 'spot_check_rate' THEN s.spot_check_rate END
    INTO v FROM public.system_configuration s ORDER BY s.created_at DESC LIMIT 1;
  RETURN coalesce(v, CASE p_key WHEN 'offer_counter_cap' THEN 10 WHEN 'spot_check_rate' THEN 0.2 END);
END
$function$;

-- The four lists as one document, for the text-policy check. NULL when there is no configuration row (the service then
-- uses its built-in defaults, which equal the column defaults above; a test pins that).
CREATE OR REPLACE FUNCTION public.moderation_text_policy()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
           'banned_words_en', to_jsonb(s.banned_words_en), 'banned_words_am', to_jsonb(s.banned_words_am),
           'flagged_words_en', to_jsonb(s.flagged_words_en), 'flagged_words_am', to_jsonb(s.flagged_words_am))
    FROM public.system_configuration s ORDER BY s.created_at DESC LIMIT 1
$function$;
REVOKE ALL ON FUNCTION public.moderation_text_policy() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.moderation_text_policy() TO authenticated, service_role;

-- 1b. the job queue ----------------------------------------------------------------------------------------------------------------
-- `public.job_outbox` is the durable queue `apps/api` drains (`POST /internal/jobs/drain`, kinds in `apps/api/src/jobs/handlers.ts`).
-- It was created by `infra/postgres/selfhost/10-transform.sql` when the database was provisioned, never by a Prisma migration,
-- so production has it and a database built from `roles.sql` + `migrate deploy` (CI, the rehearsal) does not. The pHash job is
-- its first v2 producer, so this migration makes sure it exists: the same definition as the provisioning script, and a no-op
-- where it is already there. Not a Prisma model (the drain reads it with raw SQL, as service_role only).
CREATE TABLE IF NOT EXISTS public.job_outbox (
  id          bigserial PRIMARY KEY,
  kind        text        NOT NULL,
  payload     jsonb       NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  claimed_at  timestamptz,
  done_at     timestamptz,
  attempts    int         NOT NULL DEFAULT 0,
  last_error  text,
  deferred_at timestamptz
);
CREATE INDEX IF NOT EXISTS job_outbox_pending_idx
  ON public.job_outbox (kind, created_at)
  WHERE done_at IS NULL AND deferred_at IS NULL;
ALTER TABLE public.job_outbox ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.job_outbox TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.job_outbox_id_seq TO service_role;

-- 2. listing_media analysis -------------------------------------------------------------------------------------------------------
-- Filled by the `listing_media.analyze` job (apps/api) after an upload: a 64-bit perceptual hash as 16 hex characters, the
-- pixel size, and whether the picture is blank. NULL `analyzed_at` means the job has not run. No column grant to
-- `authenticated`: a lister cannot write these.
ALTER TABLE public.listing_media
  ADD COLUMN phash text,
  ADD COLUMN width integer,
  ADD COLUMN height integer,
  ADD COLUMN is_blank boolean,
  ADD COLUMN analyzed_at timestamptz,
  ADD CONSTRAINT ck_listing_media_phash CHECK (phash IS NULL OR phash ~ '^[0-9a-f]{16}$');

-- Every writer that adds a photo (the service, the legacy owner_add_listing_media RPC of shipped builds) enqueues its analysis,
-- which is why this is a trigger: an old mobile build must not be able to dodge the duplicate-photo check by not knowing it.
CREATE OR REPLACE FUNCTION public.fn_enqueue_media_analysis()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.job_outbox (kind, payload)
  VALUES ('listing_media.analyze', jsonb_build_object('media_id', NEW.id, 'listing_id', NEW.listing_id));
  RETURN NEW;
END
$function$;

CREATE TRIGGER trg_listing_media_analyze
  AFTER INSERT ON public.listing_media
  FOR EACH ROW WHEN (NEW.media_type = 'image')
  EXECUTE FUNCTION public.fn_enqueue_media_analysis();

-- The photos that exist now (migrated listings included) get hashed too, or a duplicate of an old listing would never be found.
INSERT INTO public.job_outbox (kind, payload)
SELECT 'listing_media.analyze', jsonb_build_object('media_id', m.id, 'listing_id', m.listing_id)
  FROM public.listing_media m
  JOIN public.listings l ON l.id = m.listing_id
 WHERE m.media_type = 'image' AND m.analyzed_at IS NULL
   AND l.deleted_at IS NULL AND l.status NOT IN ('rented', 'sold', 'removed', 'archived');

-- 3. listing_moderation_checks ----------------------------------------------------------------------------------------------------
-- One run is the six checks of one evaluation (`run_id`); a listing has many runs over its life (submit, resubmit, renew,
-- material edit, staff re-check). The newest run is the current one. `details` holds what the lister may see: counts, the
-- matched fields of THIS listing, the stripped-text suggestion. Another owner's listing id never goes in it.
CREATE TYPE "ListingCheckName" AS ENUM
  ('required_fields', 'text_policy', 'duplicate_photos', 'duplicate_listing', 'price_sanity', 'image_quality');
CREATE TYPE "ListingCheckStatus" AS ENUM ('pass', 'warn', 'fail');

CREATE TABLE public.listing_moderation_checks (
  id          uuid NOT NULL DEFAULT gen_random_uuid(),
  listing_id  uuid NOT NULL,
  revision_id uuid,
  run_id      uuid NOT NULL,
  trigger     text NOT NULL,
  check_name  "ListingCheckName" NOT NULL,
  status      "ListingCheckStatus" NOT NULL,
  details     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT listing_moderation_checks_pkey PRIMARY KEY (id),
  CONSTRAINT listing_moderation_checks_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings (id) ON DELETE CASCADE,
  CONSTRAINT listing_moderation_checks_revision_id_fkey FOREIGN KEY (revision_id) REFERENCES public.listing_revisions (id) ON DELETE SET NULL,
  CONSTRAINT ck_listing_check_trigger CHECK (trigger IN ('submit', 'resubmit', 'renew', 'material_edit', 'recheck'))
);
CREATE UNIQUE INDEX listing_moderation_checks_run_id_check_name_key ON public.listing_moderation_checks (run_id, check_name);
CREATE INDEX listing_moderation_checks_listing_idx ON public.listing_moderation_checks (listing_id, created_at DESC);

ALTER TABLE public.listing_moderation_checks ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.listing_moderation_checks TO service_role;
GRANT SELECT ON public.listing_moderation_checks TO authenticated;
CREATE POLICY listing_moderation_checks_select ON public.listing_moderation_checks FOR SELECT TO authenticated
  USING (coalesce(public.current_profile_role(), '') IN ('admin', 'moderator')
         OR EXISTS (SELECT 1 FROM public.listings l WHERE l.id = listing_moderation_checks.listing_id AND l.owner_id = auth.uid()));

-- 4. listing_spot_checks ----------------------------------------------------------------------------------------------------------
-- The queue of auto-published listings a moderator looks at afterwards (S3.3 builds the screen). Pending is
-- `reviewed_at IS NULL`; there is deliberately no status column, so there is no status to write around the guard.
CREATE TABLE public.listing_spot_checks (
  id          uuid NOT NULL DEFAULT gen_random_uuid(),
  listing_id  uuid NOT NULL,
  run_id      uuid NOT NULL,
  sampled_at  timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid,
  reviewed_at timestamptz,
  outcome     text,
  note        text,
  CONSTRAINT listing_spot_checks_pkey PRIMARY KEY (id),
  CONSTRAINT listing_spot_checks_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings (id) ON DELETE CASCADE,
  CONSTRAINT listing_spot_checks_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.profiles (id) ON DELETE SET NULL,
  CONSTRAINT ck_listing_spot_check_outcome CHECK (outcome IS NULL OR outcome IN ('confirmed', 'removed')),
  CONSTRAINT ck_listing_spot_check_reviewed CHECK ((reviewed_at IS NULL) = (outcome IS NULL))
);
CREATE UNIQUE INDEX listing_spot_checks_listing_id_run_id_key ON public.listing_spot_checks (listing_id, run_id);
CREATE INDEX listing_spot_checks_pending_idx ON public.listing_spot_checks (sampled_at) WHERE reviewed_at IS NULL;

ALTER TABLE public.listing_spot_checks ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.listing_spot_checks TO service_role;
GRANT SELECT ON public.listing_spot_checks TO authenticated;
CREATE POLICY listing_spot_checks_select ON public.listing_spot_checks FOR SELECT TO authenticated
  USING (coalesce(public.current_profile_role(), '') IN ('admin', 'moderator'));

-- 5. cross-owner questions, answered as counts -------------------------------------------------------------------------------------
-- For each analysed photo of `p_listing`: how many photos of OTHER owners' non-terminal listings are within `p_max_distance`
-- bits of it (Hamming distance of the 64-bit pHash). The caller sees only the count per own photo.
CREATE OR REPLACE FUNCTION public._photo_duplicate_counts(p_listing uuid, p_max_distance integer DEFAULT 6)
 RETURNS TABLE(media_id uuid, matches integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_owner uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;
  SELECT l.owner_id INTO v_owner FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_owner <> v_uid AND coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  RETURN QUERY
    SELECT m.id, count(DISTINCT o.id)::integer
      FROM public.listing_media m
      JOIN public.listing_media o
        ON o.phash IS NOT NULL AND o.media_type = 'image' AND o.listing_id <> m.listing_id
       AND bit_count(('x' || m.phash)::bit(64) # ('x' || o.phash)::bit(64)) <= p_max_distance
      JOIN public.listings ol
        ON ol.id = o.listing_id AND ol.owner_id <> v_owner AND ol.deleted_at IS NULL
       AND ol.status NOT IN ('rented', 'sold', 'removed', 'archived')
     WHERE m.listing_id = p_listing AND m.media_type = 'image' AND m.phash IS NOT NULL
     GROUP BY m.id;
END
$function$;
REVOKE ALL ON FUNCTION public._photo_duplicate_counts(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._photo_duplicate_counts(uuid, integer) TO authenticated, service_role;

-- The price distribution of the market a listing competes in: live listings (discoverable) of the same city, purpose and type,
-- not counting the listing itself. Aggregates only.
CREATE OR REPLACE FUNCTION public._price_band(p_sub_city uuid, p_purpose "ListingPurpose", p_type "PropertyType", p_exclude uuid DEFAULT NULL)
 RETURNS TABLE(n integer, p5 numeric, p95 numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT count(*)::integer,
         percentile_cont(0.05) WITHIN GROUP (ORDER BY l.price)::numeric,
         percentile_cont(0.95) WITHIN GROUP (ORDER BY l.price)::numeric
    FROM public.listings l
    JOIN public.sub_cities sc ON sc.id = l.sub_city_id
   WHERE auth.uid() IS NOT NULL
     AND sc.city_id = (SELECT s.city_id FROM public.sub_cities s WHERE s.id = p_sub_city)
     AND l.purpose = p_purpose AND l.property_type = p_type
     AND l.status IN ('active', 'under_offer') AND l.deleted_at IS NULL
     AND (p_exclude IS NULL OR l.id <> p_exclude)
$function$;
REVOKE ALL ON FUNCTION public._price_band(uuid, "ListingPurpose", "PropertyType", uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._price_band(uuid, "ListingPurpose", "PropertyType", uuid) TO authenticated, service_role;

-- 6. writing a run, and the auto-publish door --------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._record_listing_check_run(
  p_listing uuid, p_run uuid, p_trigger text, p_revision uuid, p_results jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_owner uuid;
  v_n     integer;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;
  SELECT l.owner_id INTO v_owner FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_owner <> v_uid AND coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  INSERT INTO public.listing_moderation_checks (listing_id, revision_id, run_id, trigger, check_name, status, details)
  SELECT p_listing, p_revision, p_run, p_trigger,
         (e ->> 'check')::"ListingCheckName", (e ->> 'status')::"ListingCheckStatus", coalesce(e -> 'details', '{}'::jsonb)
    FROM jsonb_array_elements(p_results) e;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$function$;
REVOKE ALL ON FUNCTION public._record_listing_check_run(uuid, uuid, text, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._record_listing_check_run(uuid, uuid, text, uuid, jsonb) TO authenticated, service_role;

-- pending_review -> active for a listing whose latest recorded run clears the bar (spec §2, "Auto-publish"): all six checks
-- present, no `fail`, at most one `warn`, and the owner has had no listing taken down in the last 90 days. The same columns
-- `_move_listing` sets for this edge are set here, and an audit row `listing_auto_published` replaces `listing_approved`.
-- `p_spot_check` queues it for a moderator's afterthought review (the sampler decided, in TypeScript).
-- Raises `not_eligible` otherwise, and `checks_stale` when `p_run` is not the listing's newest run.
CREATE OR REPLACE FUNCTION public._auto_publish_listing(
  p_id uuid, p_run uuid, p_expires_at timestamptz DEFAULT NULL, p_spot_check boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_status public."ListingStatus";
  v_owner  uuid;
  v_latest uuid;
  v_total  integer;
  v_fail   integer;
  v_warn   integer;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;
  SELECT l.status, l.owner_id INTO v_status, v_owner FROM public.listings l WHERE l.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_owner <> v_uid AND coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_status <> 'pending_review' THEN RETURN false; END IF;

  SELECT c.run_id INTO v_latest FROM public.listing_moderation_checks c
   WHERE c.listing_id = p_id ORDER BY c.created_at DESC, c.id LIMIT 1;
  IF v_latest IS DISTINCT FROM p_run THEN RAISE EXCEPTION 'checks_stale'; END IF;
  SELECT count(*), count(*) FILTER (WHERE c.status = 'fail'), count(*) FILTER (WHERE c.status = 'warn')
    INTO v_total, v_fail, v_warn
    FROM public.listing_moderation_checks c WHERE c.listing_id = p_id AND c.run_id = p_run;
  IF v_total <> 6 OR v_fail > 0 OR v_warn > 1 THEN RAISE EXCEPTION 'not_eligible'; END IF;
  IF EXISTS (SELECT 1 FROM public.listings r
              WHERE r.owner_id = v_owner AND r.status = 'removed' AND r.updated_at > now() - interval '90 days') THEN
    RAISE EXCEPTION 'not_eligible';
  END IF;

  PERFORM set_config('gezalink.transition', 'listing', true);
  UPDATE public.listings SET
    status       = 'active',
    published_at = coalesce(published_at, now()),
    ranked_at    = now(),
    activated_at = now(),
    expires_at   = coalesce(p_expires_at, expires_at),
    updated_at   = now()
  WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);
  UPDATE public.listings l SET reviewed_hash = public._listing_content_hash(l) WHERE l.id = p_id;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('listing_auto_published', 'listing', p_id, v_uid,
          jsonb_build_object('status', 'pending_review'),
          jsonb_build_object('status', 'active', 'run_id', p_run, 'spot_check', p_spot_check), 'auto_publish');
  IF p_spot_check THEN
    INSERT INTO public.listing_spot_checks (listing_id, run_id) VALUES (p_id, p_run);
  END IF;
  RETURN true;
END
$function$;
REVOKE ALL ON FUNCTION public._auto_publish_listing(uuid, uuid, timestamptz, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._auto_publish_listing(uuid, uuid, timestamptz, boolean) TO authenticated, service_role;
