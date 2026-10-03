-- Inquiry ingestion: all entry points converge on `inquiries`
-- (Phase 2.3 of docs/new/implementation_plan/stage-2.md; mirrors Prisma migration
-- 20261002230000_workflow_inquiry_ingestion).
--
-- This is the CONSUMER-CALLABLE half only. The Prisma migration also creates
-- `_create_requirement`, which is `service_role`-only like every other `_*` core
-- function (Phase 1.7) and is therefore not mirrored here — but `create_inquiry`
-- and `create_find_me_request` both CALL it, so apply the Prisma migration (or at
-- least its `_create_requirement` block) first or these two will fail at run time.
--
-- What marketplace-app sees change:
--   * create_contact_attempt  — SIGNATURE UNCHANGED, body is now one line over
--                               create_inquiry. p_contact is ignored (the app never
--                               sent it). Removed in Stage 5.3, after the Stage 4.3
--                               forced-update floor.
--   * create_find_me_request  — 18-ARGUMENT SIGNATURE UNCHANGED. Writes a Customer,
--                               a NEW PropertyRequirement and a find_me Inquiry
--                               instead of a property_requests row. Still returns
--                               `property_request_id` and `merged`, the two keys
--                               src/services/find-me.ts reads; `merged` is now
--                               always false, because a find-me is an explicit new
--                               brief and no longer merges into an open one (D5).
--   * create_inquiry          — NEW. The app moves onto it in Stage 4; until then
--                               the wrapper above carries installed builds.
--   * submit_lead             — DROPPED.
--
-- Error strings are unchanged, case included: `listing_not_found`,
-- `not_high_value`, `rate_limited`, `contact_required`. src/services/contact.ts:26
-- and src/services/find-me.ts:46 are keyed on exactly those lowercase strings.
--
-- **Why a drop and not a deprecation, for submit_lead:** it has no caller. It is
-- absent from apps/api/src/rpc/http-map.ts (and so from signatures.generated.ts,
-- openapi.json and packages/api-client), and grep finds it in no .ts/.tsx file of
-- either Expo app. It was the only writer of lead_submission_log, whose velocity
-- role moves onto the `inquiries` indexes Phase 1.4 created for it.
--
-- **Why the velocity caps moved tables:** they used to count `contact_attempts`
-- (10/device/hour), `property_requests` (3/device/hour) and `lead_submission_log`
-- (phone 5/h, ip 30/h). All three tables stop being written, so the caps now count
-- `inquiries` through ix_inquiries_device / _contact / _ip. Same numbers.
--
-- **Deviation worth knowing about from the app side:** create_inquiry reads the
-- NEWEST system_configuration row rather than the one whose id is
-- 'GLOBAL_SETTINGS'. That table is append-only versioned, so the function this
-- replaces had been serving the FIRST-ever version's TTL and channel numbers ever
-- since the first settings edit, while the portal served the newest. Pre-existing
-- bug, fixed here.
--
-- Additive except for the submit_lead drop; idempotent; no backfill. Apply AFTER
-- the Phase 1.2–1.7 workflow migrations — these functions call
-- _find_or_create_customer, _find_or_create_requirement and _create_requirement.

-- ===========================================================================
-- create_inquiry — the one managed-listing dial-tap entry point
-- ===========================================================================

-- Replaces create_contact_attempt (SQL) and packages/api/src/public/contact-attempt.ts
-- #createContactAttempt (the divergent Prisma copy, deleted in this phase).
--
-- Signed in  -> Customer + Requirement + shortlist row, inquiry auto-handled
--               ('linked', handled_by_id NULL = the system).
-- Guest      -> an OPEN inquiry with expires_at; intake identifies the caller
--               later through domain/inquiries.ts#linkInquiry. A guest dial tap
--               creates NO customer: nothing is typed on this path, so there is
--               no key to dedupe on, and inventing one is the adopt_guest_activity
--               hijack (D7).
CREATE OR REPLACE FUNCTION public.create_inquiry(
  p_listing_id uuid,
  p_device_id  text DEFAULT NULL,
  p_ip         text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid         uuid := auth.uid();
  v_ttl         integer;
  v_phone       text;
  v_whatsapp    text;
  v_telegram    text;
  v_listing     record;
  v_device      text := nullif(btrim(coalesce(p_device_id, '')), '');
  v_ip          text := nullif(btrim(coalesce(p_ip, '')), '');
  v_contact     text;
  v_name        text;
  v_recent      integer;
  v_customer    uuid;
  v_requirement uuid;
  v_id          uuid;
BEGIN
  -- Runtime config. ORDER BY created_at DESC, not `id = 'GLOBAL_SETTINGS'`:
  -- system_configuration is append-only-versioned and the current config is the
  -- NEWEST row (deviation 9). Same coalesce defaults as the function this replaces.
  SELECT coalesce(sc.contact_attempt_ttl_hours, 2),
         sc.call_center_phone, sc.company_whatsapp, sc.company_telegram
    INTO v_ttl, v_phone, v_whatsapp, v_telegram
    FROM public.system_configuration sc
   ORDER BY sc.created_at DESC
   LIMIT 1;
  v_ttl := coalesce(v_ttl, 2);

  -- Listing must be publicly visible.
  SELECT l.id, l.is_high_value INTO v_listing
    FROM public.listings l
   WHERE l.id = p_listing_id
     AND l.is_public = true AND l.status = 'active' AND l.deleted_at IS NULL;
  IF v_listing.id IS NULL THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- Only managed-tier listings route through GezaLink (D1). Deviation 6: the
  -- FROZEN column, never a live threshold comparison.
  IF NOT v_listing.is_high_value THEN
    RAISE EXCEPTION 'not_high_value' USING ERRCODE = 'P0001';
  END IF;

  -- The signed-in caller's own contact, for the per-contact velocity cap and for
  -- the inquiry's contact_value. Verified only: an unverified profile phone is not
  -- an identity (D7).
  IF v_uid IS NOT NULL THEN
    SELECT c.phone INTO v_contact FROM public._profile_verified_contacts(v_uid) c;
    SELECT p.full_name INTO v_name FROM public.profiles p WHERE p.id = v_uid;
  END IF;

  -- Velocity guards, all three over `inquiries` (Phase 1.4's ix_inquiries_device /
  -- _contact / _ip, unused until now). These replace contact_attempts.device_id
  -- (10/h), submit_lead's per-phone cap (5/h) and lead_submission_log's per-IP cap
  -- (30/h). A guard whose key is NULL is skipped, not failed.
  IF v_device IS NOT NULL THEN
    SELECT count(*) INTO v_recent FROM public.inquiries i
     WHERE i.device_id = v_device AND i.created_at > now() - interval '1 hour';
    IF v_recent >= 10 THEN RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'P0003'; END IF;
  END IF;
  IF v_contact IS NOT NULL THEN
    SELECT count(*) INTO v_recent FROM public.inquiries i
     WHERE i.contact_value = v_contact AND i.created_at > now() - interval '1 hour';
    IF v_recent >= 5 THEN RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'P0003'; END IF;
  END IF;
  IF v_ip IS NOT NULL THEN
    SELECT count(*) INTO v_recent FROM public.inquiries i
     WHERE i.ip = v_ip AND i.created_at > now() - interval '1 hour';
    IF v_recent >= 30 THEN RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'P0003'; END IF;
  END IF;

  IF v_uid IS NOT NULL THEN
    -- _actor_customer() is strict and would raise not_a_customer for a first-time
    -- caller; a path that CREATES work uses _find_or_create_customer instead
    -- (Phase 1.7 deviation 4). Contact keys are left NULL on purpose: the function
    -- derives the profile's VERIFIED phone and email itself.
    v_customer := public._find_or_create_customer(v_uid, NULL, NULL, NULL, NULL, v_name, v_uid);
    -- D5's attach-or-create rule, plus the requirement_listings upsert.
    v_requirement := public._find_or_create_requirement(v_customer, v_listing.id, 'contact_property', v_uid);
  END IF;

  -- ck_inquiry_handled is biconditional, so handled_at and outcome are written
  -- together or not at all. handled_by_id NULL means "the system auto-linked it",
  -- which is what distinguishes this from intake's linkInquiry.
  INSERT INTO public.inquiries (
    channel, listing_id, customer_id, requirement_id, profile_id,
    device_id, contact_value, contact_name, ip,
    expires_at, handled_at, handled_by_id, outcome
  ) VALUES (
    'contact_property', v_listing.id, v_customer, v_requirement, v_uid,
    v_device, v_contact, nullif(btrim(coalesce(v_name, '')), ''), v_ip,
    CASE WHEN v_uid IS NULL THEN now() + make_interval(hours => v_ttl) END,
    CASE WHEN v_uid IS NULL THEN NULL ELSE now() END,
    NULL,
    CASE WHEN v_uid IS NULL THEN NULL ELSE 'linked'::public."InquiryOutcome" END
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'inquiry_id', v_id,
    -- Deviation 2: the key installed marketplace builds read. Dropped in 5.3.
    'contact_attempt_id', v_id,
    'requirement_id', v_requirement,
    'call_center_phone', nullif(v_phone, ''),
    'company_whatsapp', nullif(v_whatsapp, ''),
    'company_telegram', nullif(v_telegram, '')
  );
END
$$;

COMMENT ON FUNCTION public.create_inquiry(uuid, text, text) IS
  'Phase 2.3: the managed-listing "Talk to GezaLink" entry point. Replaces '
  'create_contact_attempt and the Prisma copy in public/contact-attempt.ts. '
  'Signed in -> Customer + Requirement + shortlist + linked inquiry; guest -> an '
  'open inquiry with a TTL and no customer.';

REVOKE ALL ON FUNCTION public.create_inquiry(uuid, text, text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner') THEN
    ALTER FUNCTION public.create_inquiry(uuid, text, text) OWNER TO gezalink_owner;
    ALTER FUNCTION public._create_requirement(uuid, jsonb, uuid) OWNER TO gezalink_owner;
  END IF;
  -- create_inquiry is guest-callable, exactly like the two functions it replaces
  -- (grants-routine.sql:67-72). _create_requirement is not: service_role only,
  -- like every other `_*` core function (Phase 1.7).
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    GRANT EXECUTE ON FUNCTION public.create_inquiry(uuid, text, text) TO anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.create_inquiry(uuid, text, text) TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.create_inquiry(uuid, text, text) TO service_role;
    GRANT EXECUTE ON FUNCTION public._create_requirement(uuid, jsonb, uuid) TO service_role;
  END IF;
  REVOKE ALL ON FUNCTION public._create_requirement(uuid, jsonb, uuid) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public._create_requirement(uuid, jsonb, uuid) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public._create_requirement(uuid, jsonb, uuid) FROM authenticated;
  END IF;
END
$$;

-- ===========================================================================
-- create_contact_attempt — compat wrapper for installed marketplace builds
-- ===========================================================================

-- Signature, grants and return keys are unchanged, so an installed build sees no
-- difference. p_contact is ignored: marketplace-app/src/services/contact.ts never
-- passes it, and a dial tap types nothing. Removed in Stage 5.3, after the Stage
-- 4.3 forced-update floor retires the builds that call it.
CREATE OR REPLACE FUNCTION public.create_contact_attempt(
  p_listing_id uuid,
  p_contact    text DEFAULT NULL,
  p_device_id  text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
begin
  return public.create_inquiry(p_listing_id, p_device_id, null);
end;
$function$;

COMMENT ON FUNCTION public.create_contact_attempt(uuid, text, text) IS
  'Phase 2.3: compat wrapper over create_inquiry, for installed marketplace builds '
  'only. p_contact is ignored. Removed in Stage 5.3 after the Stage 4.3 update floor.';

-- ===========================================================================
-- create_find_me_request — rewritten onto Customer + Requirement + Inquiry
-- ===========================================================================

-- Same 18 arguments, same grants, same error strings. p_sub_city_id stays even
-- though marketplace-app only ever sends p_sub_city_name (17 of the 18).
--
-- What changes: the identity lookup becomes _find_or_create_customer, the row
-- becomes a requirement plus a find_me inquiry, and the "merge into the open
-- brief" branch is GONE — a find-me is an explicit new brief, not an attach (D5).
-- `merged` is therefore always false; it is still returned because installed
-- builds read it.
CREATE OR REPLACE FUNCTION public.create_find_me_request(
  p_contact        text,
  p_name           text DEFAULT NULL,
  p_purpose        text DEFAULT NULL,
  p_property_types text[] DEFAULT NULL,
  p_sub_city_id    uuid DEFAULT NULL,
  p_budget_min     numeric DEFAULT NULL,
  p_budget_max     numeric DEFAULT NULL,
  p_bedrooms_min   integer DEFAULT NULL,
  p_bathrooms_min  integer DEFAULT NULL,
  p_area_min       integer DEFAULT NULL,
  p_area_max       integer DEFAULT NULL,
  p_move_in_from   date DEFAULT NULL,
  p_move_in_to     date DEFAULT NULL,
  p_occupant_count integer DEFAULT NULL,
  p_notes          text DEFAULT NULL,
  p_saved_search_id uuid DEFAULT NULL,
  p_device_id      text DEFAULT NULL,
  p_sub_city_name  text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
  v_uid         uuid := auth.uid();
  v_contact     text;
  v_phone       text;
  v_telegram    text;
  v_device      text := nullif(btrim(coalesce(p_device_id, '')), '');
  v_name        text := nullif(btrim(coalesce(p_name, '')), '');
  v_notes       text := nullif(btrim(coalesce(p_notes, '')), '');
  v_sub_city    uuid;
  v_saved       uuid;
  v_recent      integer;
  v_customer    uuid;
  v_requirement uuid;
begin
  v_contact := nullif(btrim(coalesce(p_contact, '')), '');
  if v_contact is null then
    raise exception 'contact_required' using errcode = 'P0001';
  end if;

  -- Normalize through the one reference implementation (parity: core-sdk
  -- normalizeEthiopianPhone, fixture packages/core-sdk/src/__fixtures__/msisdn.json).
  -- The hand-rolled regexp this replaces accepted the same shapes but stored its
  -- own spelling, which is how one person became two identities.
  v_phone := public._normalize_phone(v_contact);
  if v_phone is null then
    -- Not phone-shaped: try it as a Telegram handle, the only other key space a
    -- customer can be reached on. Anything else is kept as contact_value on the
    -- inquiry so the agent can still read it, but is not an identity key.
    v_telegram := nullif(lower(regexp_replace(btrim(v_contact), '^@+', '')), '');
    if v_telegram !~ '^[a-z0-9_]{2,64}$' then
      v_telegram := null;
    end if;
  end if;

  -- Per-device velocity guard, now over `inquiries`. Lower than create_inquiry's
  -- 10/hour: a brief is a considered request, not a tap, so a burst is far more
  -- likely abuse.
  if v_device is not null then
    select count(*) into v_recent
      from public.inquiries i
     where i.device_id = v_device
       and i.channel = 'find_me'
       and i.created_at > now() - interval '1 hour';
    if v_recent >= 3 then
      raise exception 'rate_limited' using errcode = 'P0003';
    end if;
  end if;

  -- Validate the sub-city. An unrecognised one is DROPPED, not fatal: losing one
  -- filter degrades the brief, rejecting it loses the customer. _create_requirement
  -- then applies the single-active-city rule (deviation 5).
  if p_sub_city_id is not null then
    select sc.id into v_sub_city from public.sub_cities sc where sc.id = p_sub_city_id;
  elsif nullif(btrim(coalesce(p_sub_city_name, '')), '') is not null then
    select sc.id into v_sub_city
      from public.sub_cities sc
     where lower(sc.name) = lower(btrim(p_sub_city_name))
     order by sc.is_active desc
     limit 1;
  end if;

  -- Saved-search provenance, only when it really belongs to the caller.
  if p_saved_search_id is not null and v_uid is not null then
    select ss.id into v_saved
      from public.saved_searches ss
     where ss.id = p_saved_search_id and ss.profile_id = v_uid;
  end if;

  -- Identity. Unlike the dial tap, find-me COLLECTS a contact, so it is the one
  -- public path that can identify a guest immediately — v_uid may be null here and
  -- the contact key carries it.
  v_customer := public._find_or_create_customer(v_uid, v_phone, null, v_telegram, null, v_name, v_uid);

  -- Always a new requirement (D5). The criteria come from the arguments; enum
  -- coercion, band swapping and the city rule all live in _create_requirement, so
  -- this path and linkInquiry's cannot drift.
  v_requirement := public._create_requirement(
    v_customer,
    jsonb_strip_nulls(jsonb_build_object(
      'purpose',        p_purpose,
      'property_types', to_jsonb(coalesce(p_property_types, '{}'::text[])),
      'sub_city_id',    v_sub_city,
      'budget_min',     p_budget_min,
      'budget_max',     p_budget_max,
      'bedrooms_min',   p_bedrooms_min,
      'bathrooms_min',  p_bathrooms_min,
      'area_min',       p_area_min,
      'area_max',       p_area_max,
      'move_in_from',   p_move_in_from,
      'move_in_to',     p_move_in_to,
      'occupant_count', p_occupant_count,
      'notes',          v_notes
    )),
    v_uid);

  insert into public.inquiries (
    channel, customer_id, requirement_id, profile_id,
    device_id, contact_value, contact_name, saved_search_id, message,
    handled_at, handled_by_id, outcome
  ) values (
    'find_me', v_customer, v_requirement, v_uid,
    v_device, coalesce(v_phone, v_telegram, v_contact), v_name, v_saved, v_notes,
    now(), null, 'linked'
  );

  -- Deviation 3: request_id is §2.3's name, property_request_id is the one
  -- installed builds read, requirement_id is the honest one, and `merged` is kept
  -- because the client reads it. It is now always false.
  return jsonb_build_object(
    'request_id', v_requirement,
    'property_request_id', v_requirement,
    'requirement_id', v_requirement,
    'merged', false
  );
end;
$function$;

COMMENT ON FUNCTION public.create_find_me_request(text, text, text, text[], uuid, numeric, numeric, integer, integer, integer, integer, date, date, integer, text, uuid, text, text) IS
  'Phase 2.3: a find-me brief is a Customer + a NEW PropertyRequirement + a find_me '
  'Inquiry. No longer writes property_requests, and no longer merges into an open '
  'brief (D5: a find-me is an explicit new brief).';

-- ===========================================================================
-- submit_lead — dropped
-- ===========================================================================

-- No caller: absent from apps/api/src/rpc/http-map.ts (and therefore from
-- signatures.generated.ts, openapi.json and packages/api-client), and grep finds
-- it in no .ts/.tsx file of either Expo app. It is the only writer of
-- lead_submission_log, whose velocity role moves onto the `inquiries` indexes
-- above. Dropped now rather than deprecated for exactly that reason — there is
-- nothing to keep working.
DROP FUNCTION IF EXISTS public.submit_lead(uuid, text, text, text, text, boolean, boolean, text);

-- ===========================================================================
-- Post-conditions
-- ===========================================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'create_inquiry'
  ) THEN
    RAISE EXCEPTION 'phase 2.3: create_inquiry was not created';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.proname = '_create_requirement'
  ) THEN
    RAISE EXCEPTION 'phase 2.3: _create_requirement was not created';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'submit_lead'
  ) THEN
    RAISE EXCEPTION 'phase 2.3: submit_lead still exists';
  END IF;

  -- create_inquiry must stay guest-callable, and _create_requirement must not be.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    IF NOT has_function_privilege('anon', 'public.create_inquiry(uuid, text, text)', 'EXECUTE') THEN
      RAISE EXCEPTION 'phase 2.3: anon cannot execute create_inquiry';
    END IF;
    IF has_function_privilege('anon', 'public._create_requirement(uuid, jsonb, uuid)', 'EXECUTE') THEN
      RAISE EXCEPTION 'phase 2.3: anon can execute _create_requirement';
    END IF;
  END IF;

  -- The compat wrapper's three callable shapes must all still resolve.
  IF to_regprocedure('public.create_contact_attempt(uuid, text, text)') IS NULL THEN
    RAISE EXCEPTION 'phase 2.3: create_contact_attempt lost its signature';
  END IF;
  IF to_regprocedure('public.create_find_me_request(text, text, text, text[], uuid, numeric, numeric, integer, integer, integer, integer, date, date, integer, text, uuid, text)') IS NOT NULL
     AND to_regprocedure('public.create_find_me_request(text, text, text, text[], uuid, numeric, numeric, integer, integer, integer, integer, date, date, integer, text, uuid, text, text)') IS NULL THEN
    RAISE EXCEPTION 'phase 2.3: create_find_me_request lost its 18-argument signature';
  END IF;
END
$$;
