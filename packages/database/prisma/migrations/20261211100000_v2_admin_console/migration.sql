-- v2 S6.1: the admin console's doors (docs/nov_30/implementation_plan/stage-6-admin-and-experience.md §S6.1).
--
-- 1. Feature flags: a staff-only list with who changed what, the one write door, and the change history. The audit trigger of S0.2
--    (`trg_feature_flags_audit`) already writes `feature_flag_changed` for every real change, whoever writes, so the door adds no second row.
-- 2. Settings: `system_configuration` is append only (a new row is a new version). The read, the history and the save are doors, because
--    `authenticated` has no grant on the table. THE SAVE COPIES THE WHOLE CURRENT ROW IN SQL and overlays the patch, so a column the
--    application forgets about can never fall back to its default on an unrelated edit (S3.4 and S4.3 each had that bug in the TypeScript copy).
-- 3. Dashboard counts: one function per audience, each starting with `_require_staff`, each returning one jsonb document. The SLA
--    hours are parameters (the service owns the constants), so no number is hidden in SQL.
--
-- Nothing here adds a table or a column.

-- 1. flags -----------------------------------------------------------------------------------------------------------------------

-- Every flag with the person who last changed it, for /admin/flags. Admin only (`feature_flag.manage`).
CREATE OR REPLACE FUNCTION public._flags_admin_list()
 RETURNS TABLE(key text, enabled boolean, audience jsonb, description text, updated_at timestamptz, updated_by uuid, updated_by_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  RETURN QUERY
  SELECT f.key, f.enabled, f.audience, f.description, f.updated_at, f.updated_by, p.full_name
    FROM public.feature_flags f
    LEFT JOIN public.profiles p ON p.id = f.updated_by
   ORDER BY f.key;
END
$function$;

-- Is `p_audience` a shape the evaluator accepts? The evaluator (`modules/admin/flags.ts`) treats a malformed audience as OFF for everyone,
-- so a save that wrote one would silently switch a flag off. An empty list is malformed too (the schema says `min(1)`).
CREATE OR REPLACE FUNCTION public._flag_audience_ok(p_audience jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
DECLARE
  k text;
  e jsonb;
BEGIN
  IF p_audience IS NULL OR jsonb_typeof(p_audience) <> 'object' THEN RETURN false; END IF;
  FOR k IN SELECT jsonb_object_keys(p_audience) LOOP
    IF k NOT IN ('roles', 'profile_ids', 'percent') THEN RETURN false; END IF;
  END LOOP;
  IF p_audience ? 'roles' THEN
    IF jsonb_typeof(p_audience -> 'roles') <> 'array' OR jsonb_array_length(p_audience -> 'roles') = 0 THEN RETURN false; END IF;
    FOR e IN SELECT jsonb_array_elements(p_audience -> 'roles') LOOP
      IF jsonb_typeof(e) <> 'string' OR (e #>> '{}') NOT IN ('admin', 'moderator', 'finance', 'user') THEN RETURN false; END IF;
    END LOOP;
  END IF;
  IF p_audience ? 'profile_ids' THEN
    IF jsonb_typeof(p_audience -> 'profile_ids') <> 'array' OR jsonb_array_length(p_audience -> 'profile_ids') = 0 THEN RETURN false; END IF;
    FOR e IN SELECT jsonb_array_elements(p_audience -> 'profile_ids') LOOP
      IF jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN false; END IF;
    END LOOP;
  END IF;
  IF p_audience ? 'percent' THEN
    IF jsonb_typeof(p_audience -> 'percent') <> 'number'
       OR (p_audience ->> 'percent')::numeric <> trunc((p_audience ->> 'percent')::numeric)
       OR (p_audience ->> 'percent')::numeric NOT BETWEEN 0 AND 100 THEN RETURN false; END IF;
  END IF;
  RETURN true;
END
$function$;

-- The one write door. Returns whether anything changed (a no-op writes no audit row: the trigger sees it). Only Admin; a flag cannot be
-- created or deleted from here (the keys are the code's vocabulary, `FLAG_KEYS`).
CREATE OR REPLACE FUNCTION public._set_feature_flag(p_key text, p_enabled boolean, p_audience jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public._require_staff(ARRAY['admin']);
  v_old record;
BEGIN
  IF p_enabled IS NULL OR NOT public._flag_audience_ok(p_audience) THEN
    RAISE EXCEPTION 'invalid_audience' USING ERRCODE = 'P0001';
  END IF;
  SELECT f.enabled, f.audience INTO v_old FROM public.feature_flags f WHERE f.key = p_key FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'flag_not_found' USING ERRCODE = 'P0001';
  END IF;
  IF v_old.enabled = p_enabled AND v_old.audience = p_audience THEN
    RETURN false;
  END IF;
  UPDATE public.feature_flags SET enabled = p_enabled, audience = p_audience, updated_by = v_uid WHERE key = p_key;
  RETURN true;
END
$function$;

-- The audit rows of one flag, newest first.
CREATE OR REPLACE FUNCTION public._flag_history(p_key text, p_limit integer DEFAULT 20)
 RETURNS TABLE(at timestamptz, actor_id uuid, actor_name text, old_enabled boolean, new_enabled boolean, old_audience jsonb, new_audience jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  RETURN QUERY
  SELECT a.created_at, a.actor_id, p.full_name,
         (a.old_value ->> 'enabled')::boolean, (a.new_value ->> 'enabled')::boolean,
         a.old_value -> 'audience', a.new_value -> 'audience'
    FROM public.audit_logs a
    LEFT JOIN public.profiles p ON p.id = a.actor_id
   WHERE a.entity_type = 'feature_flag' AND a.note = p_key
   ORDER BY a.created_at DESC, a.id DESC
   LIMIT greatest(least(p_limit, 100), 1);
END
$function$;

-- 2. settings --------------------------------------------------------------------------------------------------------------------

-- The current version as one document. A database with no version yet gets the all-defaults row (what `getCurrentSystemConfig` did), so
-- this is VOLATILE. Admin only.
CREATE OR REPLACE FUNCTION public._settings_current()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v jsonb;
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  SELECT to_jsonb(s) INTO v FROM public.system_configuration s ORDER BY s.created_at DESC, s.id DESC LIMIT 1;
  IF v IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('system_configuration'));
    SELECT to_jsonb(s) INTO v FROM public.system_configuration s ORDER BY s.created_at DESC, s.id DESC LIMIT 1;
    IF v IS NULL THEN
      INSERT INTO public.system_configuration (id) VALUES (gen_random_uuid()::text);
      SELECT to_jsonb(s) INTO v FROM public.system_configuration s ORDER BY s.created_at DESC, s.id DESC LIMIT 1;
    END IF;
  END IF;
  RETURN v;
END
$function$;

-- The versions, newest first, each with who made it and the note it was saved with (the audit row of the save; the first rows predate it).
CREATE OR REPLACE FUNCTION public._settings_history(p_limit integer DEFAULT 20)
 RETURNS TABLE(version_id text, created_at timestamptz, created_by uuid, created_by_name text, note text, config jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  RETURN QUERY
  SELECT s.id, s.created_at, s.created_by_id, p.full_name,
         (SELECT a.note FROM public.audit_logs a
           WHERE a.entity_type = 'system_configuration' AND a.entity_id::text = s.id AND a.action = 'system_configuration_changed'
           ORDER BY a.created_at DESC LIMIT 1),
         to_jsonb(s)
    FROM public.system_configuration s
    LEFT JOIN public.profiles p ON p.id = s.created_by_id
   ORDER BY s.created_at DESC, s.id DESC
   LIMIT greatest(least(p_limit, 100), 1);
END
$function$;

-- The save. `p_patch` is `{ "<column>": <value>, ... }`; every column it does not name is carried from the current version by copying the
-- whole row, so there is no list to forget a column from. Only the columns in `v_editable` may be named (the id, the stamps, the retired
-- `boost_cap_per_subcity` and the display-only working hours may not). The CHECK constraints stay the final bounds; the service
-- validates first so the person sees a sentence, not a constraint name.
--   unknown_setting     a key outside the list
--   no_change           nothing in the patch differs from the current version
--   reason_required     `billing_enforce` is being flipped without a note (it starts or stops charging every lister)
CREATE OR REPLACE FUNCTION public._settings_save(p_patch jsonb, p_note text DEFAULT NULL)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public._require_staff(ARRAY['admin']);
  v_editable text[] := ARRAY[
    'offer_counter_cap', 'offer_response_hours', 'spot_check_rate', 'vat_rate', 'free_window_duration_days',
    'premium_slots_per_page', 'featured_slots_per_city', 'reveal_daily_limit', 'billing_enforce',
    'badge_fast_reply_hours', 'badge_fast_reply_min_threads',
    'banned_words_en', 'banned_words_am', 'flagged_words_en', 'flagged_words_am',
    'call_center_phone', 'company_whatsapp', 'company_telegram'];
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_cur jsonb;
  v_new jsonb;
  v_key text;
  v_changed text[] := ARRAY[]::text[];
  v_id text := gen_random_uuid()::text;
  v_old_vals jsonb := '{}'::jsonb;
  v_new_vals jsonb := '{}'::jsonb;
BEGIN
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001', DETAIL = 'patch';
  END IF;
  IF v_note IS NOT NULL AND length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001', DETAIL = 'note';
  END IF;
  FOR v_key IN SELECT jsonb_object_keys(p_patch) LOOP
    IF NOT (v_key = ANY (v_editable)) THEN
      RAISE EXCEPTION 'unknown_setting' USING ERRCODE = 'P0001', DETAIL = v_key;
    END IF;
  END LOOP;

  -- two saves queue here, so the second one copies the first one's version, not the one before it
  PERFORM pg_advisory_xact_lock(hashtext('system_configuration'));
  SELECT to_jsonb(s) INTO v_cur FROM public.system_configuration s ORDER BY s.created_at DESC, s.id DESC LIMIT 1;
  IF v_cur IS NULL THEN
    INSERT INTO public.system_configuration (id) VALUES (gen_random_uuid()::text);
    SELECT to_jsonb(s) INTO v_cur FROM public.system_configuration s ORDER BY s.created_at DESC, s.id DESC LIMIT 1;
  END IF;

  FOR v_key IN SELECT jsonb_object_keys(p_patch) LOOP
    IF (v_cur -> v_key) IS DISTINCT FROM (p_patch -> v_key) THEN
      v_changed := v_changed || v_key;
      v_old_vals := v_old_vals || jsonb_build_object(v_key, v_cur -> v_key);
      v_new_vals := v_new_vals || jsonb_build_object(v_key, p_patch -> v_key);
    END IF;
  END LOOP;
  IF cardinality(v_changed) = 0 THEN
    RAISE EXCEPTION 'no_change' USING ERRCODE = 'P0001';
  END IF;
  IF 'billing_enforce' = ANY (v_changed) AND v_note IS NULL THEN
    RAISE EXCEPTION 'reason_required' USING ERRCODE = 'P0001';
  END IF;

  v_new := v_cur || p_patch || jsonb_build_object(
    'id', v_id, 'created_at', clock_timestamp(), 'updated_at', clock_timestamp(), 'created_by_id', v_uid);
  INSERT INTO public.system_configuration SELECT (jsonb_populate_record(NULL::public.system_configuration, v_new)).*;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('system_configuration_changed', 'system_configuration', v_id::uuid, v_uid, v_old_vals, v_new_vals, v_note);
  RETURN v_id;
END
$function$;

-- 3. dashboard counts ------------------------------------------------------------------------------------------------------------

-- Moderators' queues: listings waiting for review, spot checks and reports open, submitted verifications, each with how many have waited
-- past the SLA and the age of the oldest. Admin and Moderator.
CREATE OR REPLACE FUNCTION public._dash_moderation(p_listing_sla_hours integer, p_verification_sla_hours integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_listing_cut timestamptz := now() - make_interval(hours => greatest(p_listing_sla_hours, 1));
  v_ver_cut timestamptz := now() - make_interval(hours => greatest(p_verification_sla_hours, 1));
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  RETURN jsonb_build_object(
    'listings_pending', (SELECT count(*) FROM public.listings l WHERE l.deleted_at IS NULL AND l.status = 'pending_review'),
    'listings_breached', (SELECT count(*) FROM public.listings l
                           WHERE l.deleted_at IS NULL AND l.status = 'pending_review' AND coalesce(l.review_queued_at, l.updated_at) < v_listing_cut),
    'listings_oldest_minutes', (SELECT (EXTRACT(epoch FROM (now() - min(coalesce(l.review_queued_at, l.updated_at)))) / 60)::integer
                                  FROM public.listings l WHERE l.deleted_at IS NULL AND l.status = 'pending_review'),
    'spot_checks_open', (SELECT count(DISTINCT s.listing_id) FROM public.listing_spot_checks s
                           JOIN public.listings l ON l.id = s.listing_id AND l.deleted_at IS NULL WHERE s.reviewed_at IS NULL),
    'reports_open', (SELECT count(*) FROM public.listing_reports r WHERE r.status = 'pending'),
    'verifications_pending', (SELECT count(*) FROM public.verifications v WHERE v.status = 'submitted' AND v.kind <> 'phone'),
    'verifications_breached', (SELECT count(*) FROM public.verifications v
                                WHERE v.status = 'submitted' AND v.kind <> 'phone' AND v.created_at < v_ver_cut),
    'verifications_oldest_minutes', (SELECT (EXTRACT(epoch FROM (now() - min(v.created_at))) / 60)::integer
                                       FROM public.verifications v WHERE v.status = 'submitted' AND v.kind <> 'phone'));
END
$function$;

-- Finance's queue and revenue: orders with a receipt waiting (the wait counts from the newest receipt, as the queue does), the ones past
-- the SLA, orders still waiting for the buyer, and what was confirmed today and this month (Addis Ababa days; refunded orders are
-- not revenue). Admin and Finance.
CREATE OR REPLACE FUNCTION public._dash_payments(p_sla_hours integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cut timestamptz := now() - make_interval(hours => greatest(p_sla_hours, 1));
  v_today timestamptz := date_trunc('day', now() AT TIME ZONE 'Africa/Addis_Ababa') AT TIME ZONE 'Africa/Addis_Ababa';
  v_month timestamptz := date_trunc('month', now() AT TIME ZONE 'Africa/Addis_Ababa') AT TIME ZONE 'Africa/Addis_Ababa';
  v_waiting integer;
  v_breached integer;
  v_oldest integer;
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  SELECT count(*)::integer, count(*) FILTER (WHERE w.since < v_cut)::integer,
         (EXTRACT(epoch FROM (now() - min(w.since))) / 60)::integer
    INTO v_waiting, v_breached, v_oldest
    FROM (
      SELECT coalesce(r.uploaded_at, o.created_at) AS since
        FROM public.orders o
        LEFT JOIN LATERAL (
          SELECT pay.id AS pay_id FROM public.payments pay WHERE pay.order_id = o.id ORDER BY pay.created_at DESC LIMIT 1
        ) latest_pay ON true
        LEFT JOIN LATERAL (
          SELECT rec.uploaded_at FROM public.payment_receipts rec WHERE rec.payment_id = latest_pay.pay_id ORDER BY rec.uploaded_at DESC LIMIT 1
        ) r ON true
       WHERE o.status = 'payment_submitted'
    ) w;
  RETURN jsonb_build_object(
    'receipts_waiting', v_waiting,
    'receipts_breached', v_breached,
    'receipts_oldest_minutes', v_oldest,
    'awaiting_payment_orders', (SELECT count(*) FROM public.orders o WHERE o.status = 'awaiting_payment'),
    'revenue_today', jsonb_build_object(
      'orders', (SELECT count(*) FROM public.orders o WHERE o.status = 'confirmed' AND o.confirmed_at >= v_today),
      'total', (SELECT coalesce(sum(o.total), 0)::text FROM public.orders o WHERE o.status = 'confirmed' AND o.confirmed_at >= v_today)),
    'revenue_month', jsonb_build_object(
      'orders', (SELECT count(*) FROM public.orders o WHERE o.status = 'confirmed' AND o.confirmed_at >= v_month),
      'total', (SELECT coalesce(sum(o.total), 0)::text FROM public.orders o WHERE o.status = 'confirmed' AND o.confirmed_at >= v_month)));
END
$function$;

-- What every staff role sees: live listings, and listings and members created today and in the last seven days.
CREATE OR REPLACE FUNCTION public._dash_platform()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_today timestamptz := date_trunc('day', now() AT TIME ZONE 'Africa/Addis_Ababa') AT TIME ZONE 'Africa/Addis_Ababa';
  v_week timestamptz := v_today - interval '6 days';
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator', 'finance']);
  RETURN jsonb_build_object(
    'listings_active', (SELECT count(*) FROM public.listings l WHERE l.deleted_at IS NULL AND l.status = 'active'),
    'listings_new_today', (SELECT count(*) FROM public.listings l WHERE l.deleted_at IS NULL AND l.created_at >= v_today),
    'listings_new_7d', (SELECT count(*) FROM public.listings l WHERE l.deleted_at IS NULL AND l.created_at >= v_week),
    'users_new_today', (SELECT count(*) FROM public.profiles p WHERE p.role = 'user' AND p.deleted_at IS NULL AND p.created_at >= v_today),
    'users_new_7d', (SELECT count(*) FROM public.profiles p WHERE p.role = 'user' AND p.deleted_at IS NULL AND p.created_at >= v_week));
END
$function$;

-- The money side of the marketplace: live boosts by kind (the one definition of live is the view), scheduled ones, subscriptions by plan, and
-- the funnel over the last `p_days` days of listings created: started, holding a slot (and how many of those were paid for, as opposed to
-- the free window's grants), and ever published. Admin and Finance.
CREATE OR REPLACE FUNCTION public._dash_monetization(p_days integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_days integer := greatest(least(coalesce(p_days, 30), 365), 1);
  v_from timestamptz := now() - make_interval(days => v_days);
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN jsonb_build_object(
    'boosts_live', jsonb_build_object(
      'premium', (SELECT count(*) FROM public.active_listing_boosts b WHERE b.kind = 'premium'),
      'featured', (SELECT count(*) FROM public.active_listing_boosts b WHERE b.kind = 'featured')),
    'boosts_scheduled', (SELECT count(*) FROM public.listing_boosts b WHERE b.status = 'scheduled'),
    'subscriptions', jsonb_build_object(
      'active', (SELECT count(*) FROM public.subscriptions s WHERE s.status = 'active'),
      'past_due', (SELECT count(*) FROM public.subscriptions s WHERE s.status = 'past_due'),
      'by_plan', coalesce((
        SELECT jsonb_agg(jsonb_build_object('code', x.code, 'name', x.name_en, 'active', x.active, 'past_due', x.past_due) ORDER BY x.code)
          FROM (SELECT p.code, p.name_en,
                       count(*) FILTER (WHERE s.status = 'active') AS active, count(*) FILTER (WHERE s.status = 'past_due') AS past_due
                  FROM public.plans p
                  LEFT JOIN public.subscriptions s ON s.plan_id = p.id AND s.status IN ('active', 'past_due')
                 GROUP BY p.code, p.name_en) x), '[]'::jsonb)),
    'funnel', (
      SELECT jsonb_build_object(
        'days', v_days,
        'drafts', count(*),
        'slot', count(*) FILTER (WHERE has_slot),
        'paid_slot', count(*) FILTER (WHERE has_paid_slot),
        'live', count(*) FILTER (WHERE l.published_at IS NOT NULL))
        FROM (
          SELECT l2.published_at,
                 EXISTS (SELECT 1 FROM public.entitlements e WHERE e.kind = 'listing_slot' AND e.consumed_by_listing_id = l2.id) AS has_slot,
                 EXISTS (SELECT 1 FROM public.entitlements e WHERE e.kind = 'listing_slot' AND e.consumed_by_listing_id = l2.id
                            AND e.source IN ('order', 'subscription', 'credit')) AS has_paid_slot
            FROM public.listings l2 WHERE l2.created_at >= v_from
        ) l));
END
$function$;

-- 4. grants ----------------------------------------------------------------------------------------------------------------------
DO $grants$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    '_flags_admin_list()', '_set_feature_flag(text, boolean, jsonb)', '_flag_history(text, integer)',
    '_settings_current()', '_settings_history(integer)', '_settings_save(jsonb, text)',
    '_dash_moderation(integer, integer)', '_dash_payments(integer)', '_dash_platform()', '_dash_monetization(integer)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
  -- a pure helper of `_set_feature_flag`; nothing else calls it
  REVOKE ALL ON FUNCTION public._flag_audience_ok(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public._flag_audience_ok(jsonb) TO service_role;
END
$grants$;
