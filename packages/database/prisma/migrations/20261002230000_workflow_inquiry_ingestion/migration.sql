-- Workflow rewrite, Phase 2.3: inquiry ingestion — all entry points converge
-- (docs/new/implementation_plan/stage-2.md §Phase 2.3, workflow_diagnosis.md D1, D5, D7).
--
-- Every first touch becomes ONE `inquiries` row, and the identity/demand it
-- implies becomes a Customer and a PropertyRequirement through the Phase 1.7
-- core. Before this migration nothing but scripts/backfill-workflow-v2.ts had
-- ever written `inquiries`, and the six velocity indexes Phase 1.4 created for
-- this phase were unused.
--
--   _create_requirement        a requirement seeded from EXPLICIT criteria (no listing)
--   create_inquiry             the one dial-tap entry point (guest or signed in)
--   create_contact_attempt     rewritten as a one-line compat wrapper over create_inquiry
--   create_find_me_request     rewritten onto customers + requirements + inquiries
--   submit_lead                DROPPED
--
-- What stops being written: `contact_attempts`, `property_requests`,
-- `lead_submission_log`, `customer_identities`, `customer_contact_points`. The
-- tables stay until Stage 5.3; nothing here reads or writes them.
--
-- ---------------------------------------------------------------------------
-- Checked against infra/postgres/extracted/ (extracted 2026-10-02)
-- ---------------------------------------------------------------------------
-- * `create_inquiry` and `_create_requirement` do not exist (functions-index.txt,
--   functions.sql, live-schema.sql). No name collision.
-- * `create_contact_attempt(uuid, text, text)` and the 18-argument
--   `create_find_me_request(...)` exist with exactly the signatures replaced
--   below; grants-routine.sql:67-72 grants EXECUTE on both to anon,
--   authenticated and service_role. CREATE OR REPLACE preserves those grants,
--   and the new function repeats them explicitly rather than inheriting the
--   PUBLIC default.
-- * `submit_lead(uuid, text, text, text, text, boolean, boolean, text)` exists
--   and has NO caller: absent from apps/api/src/rpc/http-map.ts,
--   signatures.generated.ts, openapi.json, packages/api-client, and from every
--   .ts/.tsx file in marketplace-app/ and partner-app/. It is the only writer of
--   lead_submission_log.
-- * Phase 1.7's 25 core functions are present and service_role-only; this
--   migration's one new `_*` function joins them on the same terms.
-- * `fn_guard_backfill_only` (20261002200000, fixed forward in 20261002220000) is
--   attached to `inquiries` as trg_backfill_only_inquiries. Every INSERT below
--   therefore lets `created_at` default; an explicit value more than a minute old
--   raises `backfill_only_write`.
--
-- ---------------------------------------------------------------------------
-- Deviations from / precisions on stage-2.md §2.3, deliberate
-- (recorded in runbook.md §Phase 2.3 and in stage-2.md itself)
-- ---------------------------------------------------------------------------
-- 1. create_inquiry takes a THIRD defaulted argument, p_ip text DEFAULT NULL.
--    §2.3 asks for an IP velocity guard (30/h) and the only in-SQL source of a
--    client IP is current_setting('request.headers') — a PostgREST GUC, which is
--    how submit_lead got its IP, and which is ALWAYS NULL under
--    packages/api/src/rpc-core.ts#callRpcAs and apps/api. The caller has to pass
--    it. Defaulted, so the compat wrapper and the Stage 2.10 generated signature
--    are unaffected; mobile passes nothing until Stage 4, so the IP cap is
--    web-only at first and the device/contact caps carry mobile.
-- 2. create_inquiry returns `contact_attempt_id` as well as `inquiry_id`. §2.3
--    says the wrapper's body "becomes return create_inquiry(...)"; installed
--    builds read contact_attempt_id (marketplace-app/src/services/contact.ts:19),
--    so the compat alias travels in the payload and the wrapper really is one
--    line. Both the alias and the wrapper go in Stage 5.3.
-- 3. create_find_me_request returns { request_id, property_request_id,
--    requirement_id, merged }. §2.3 says `{ request_id }` and that "the key name
--    is kept for old builds" — but the key installed builds actually read is
--    `property_request_id` (marketplace-app/src/services/find-me.ts:52), and they
--    read `merged` too. `request_id` appears nowhere in marketplace-app/src. All
--    four keys are returned; `merged` is now always false, because a find-me is an
--    explicit new brief rather than an attach (D5).
-- 4. _create_requirement is new. _find_or_create_requirement hard-requires a
--    listing (it reads l.purpose, l.property_type, l.sub_city_id, sc.city_id,
--    l.price and raises listing_not_found), so it cannot serve find_me,
--    phone_call, whatsapp, telegram or walk_in. Writing the criteria-seeding
--    insert twice — here for create_find_me_request and again in TypeScript for
--    domain/inquiries.ts#linkInquiry — is the duplication §2.3's "one
--    implementation" rule exists to prevent, so both call this.
-- 5. A listing-less requirement resolves city_id from the SINGLE active city when
--    no sub-city is given, and raises sub_city_required when two or more exist.
--    property_requirements.city_id is NOT NULL ("a requirement nobody can scope to
--    a city is invisible to every intake agent", Phase 1.3) while the
--    property_requests row it replaces tolerated a null city. Production has
--    exactly 1 city and 6 sub-cities, so this is correct today and fails loudly —
--    rather than misfiling — the day a second city is added.
-- 6. create_inquiry gates on listings.is_high_value, not on a live
--    price < anti_leakage_threshold_etb comparison. The tier is FROZEN at
--    publication by set_listing_high_value (D1, and the column comment on
--    listings.is_high_value); recomputing it per call means a threshold edit
--    silently re-tiers every existing listing. This is what the portal's Prisma
--    copy in public/contact-attempt.ts already did, and that copy is deleted in
--    this phase, so the two paths now agree by construction rather than by luck.
-- 7. Error strings are preserved verbatim, including their case:
--    `listing_not_found`, `not_high_value`, `rate_limited`, `contact_required`.
--    marketplace-app/src/services/contact.ts:26 and find-me.ts:46 are keyed on
--    exactly these lowercase strings. §2.3's "not_high_value keeps today's
--    NOT_HIGH_VALUE meaning" is about the semantics, not the spelling.
-- 8. No new AuditAction value. inquiries.handled_at / handled_by_id / outcome /
--    outcome_note IS the record of who handled an inquiry and how; the legacy
--    contact_attempt_marked_unreachable audit row existed only because
--    contact_attempts had no note column of its own.
-- 9. create_inquiry reads the NEWEST system_configuration row, not the one whose
--    id is 'GLOBAL_SETTINGS'. That table is append-only-versioned — "each edit
--    inserts a NEW row and the current config is the most recent by created_at;
--    the original singleton keeps its 'GLOBAL_SETTINGS' id as the FIRST version"
--    (schema.prisma, model SystemConfiguration) — so the live
--    create_contact_attempt has been reading a stale version ever since the first
--    settings edit, while the portal's getCurrentSystemConfig() reads the newest.
--    The two paths were allowed to disagree because they were two
--    implementations; this phase makes them one, so the divergence has to be
--    resolved, and the portal's reading is the correct one. Pre-existing bug,
--    fixed here rather than carried.

-- ===========================================================================
-- _create_requirement — a requirement from explicit criteria, no listing
-- ===========================================================================

-- p_criteria keys (all optional unless noted): purpose, property_types (text[]),
-- sub_city_id, budget_min, budget_max, bedrooms_min, bathrooms_min, area_min,
-- area_max, move_in_from, move_in_to, occupant_count, notes.
--
-- Tolerance is deliberate and copied from BOTH legacy implementations: an
-- unrecognised purpose or property type is dropped rather than fatal, because
-- "losing one filter degrades the brief, rejecting it loses the customer"
-- (create_find_me_request, packages/api/src/find-me-requirement.ts). An inverted
-- budget or area band is swapped rather than stored, because ck_req_budget would
-- reject it and a brief that can never match is worse than a reordered one.
--
-- The requirement lands in 'new': no advisor, no purpose requirement
-- (ck_req_owner_when_live / ck_req_purpose_when_live only bite at active/paused).
-- Qualification and advisor assignment are Phase 2.4's.
CREATE FUNCTION public._create_requirement(
  p_customer uuid,
  p_criteria jsonb,
  p_actor    uuid)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_merged     uuid;
  v_sub_city   uuid;
  v_city       uuid;
  v_cities     integer;
  v_purpose    public."ListingPurpose";
  v_types      public."PropertyType"[];
  v_budget_min numeric;
  v_budget_max numeric;
  v_area_min   integer;
  v_area_max   integer;
  v_id         uuid;
BEGIN
  IF p_customer IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001',
      DETAIL = '_create_requirement: p_customer is required';
  END IF;

  SELECT c.merged_into_id INTO v_merged FROM public.customers c WHERE c.id = p_customer;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'customer_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_merged IS NOT NULL THEN
    RAISE EXCEPTION 'customer_merged' USING ERRCODE = 'P0001',
      DETAIL = format('customer %s was merged into %s', p_customer, v_merged);
  END IF;

  -- Where. The sub-city arrives from a customer-facing form, so it is untrusted:
  -- look it up both to validate it and to denormalize city_id, which is the only
  -- thing the intake queue can scope by (this requirement has no listing to reach
  -- a city through).
  IF nullif(p_criteria ->> 'sub_city_id', '') IS NOT NULL THEN
    SELECT sc.id, sc.city_id INTO v_sub_city, v_city
      FROM public.sub_cities sc
     WHERE sc.id = (p_criteria ->> 'sub_city_id')::uuid;
  END IF;

  -- Deviation 5: one active city -> use it; two or more -> refuse rather than guess.
  -- Counted and selected separately because there is no min(uuid) in Postgres.
  IF v_city IS NULL THEN
    SELECT count(*) INTO v_cities FROM public.cities c WHERE c.is_active;
    IF v_cities <> 1 THEN
      RAISE EXCEPTION 'sub_city_required' USING ERRCODE = 'P0001',
        DETAIL = format('_create_requirement: a sub-city is required (%s active cities)', v_cities);
    END IF;
    SELECT c.id INTO v_city FROM public.cities c WHERE c.is_active;
  END IF;

  -- Coerce the caller's strings into the enums, dropping anything unrecognised.
  IF (p_criteria ->> 'purpose') IN ('sale', 'rent') THEN
    v_purpose := (p_criteria ->> 'purpose')::public."ListingPurpose";
  END IF;
  SELECT coalesce(array_agg(t ORDER BY t), '{}'::public."PropertyType"[])
    INTO v_types
    FROM (
      SELECT DISTINCT e::public."PropertyType" AS t
        FROM jsonb_array_elements_text(coalesce(p_criteria -> 'property_types', '[]'::jsonb)) e
       WHERE e IN ('house', 'apartment', 'condo', 'commercial', 'land')
    ) s;

  v_budget_min := nullif(p_criteria ->> 'budget_min', '')::numeric;
  v_budget_max := nullif(p_criteria ->> 'budget_max', '')::numeric;
  IF v_budget_min IS NOT NULL AND v_budget_max IS NOT NULL AND v_budget_min > v_budget_max THEN
    SELECT v_budget_max, v_budget_min INTO v_budget_min, v_budget_max;
  END IF;

  v_area_min := nullif(p_criteria ->> 'area_min', '')::integer;
  v_area_max := nullif(p_criteria ->> 'area_max', '')::integer;
  IF v_area_min IS NOT NULL AND v_area_max IS NOT NULL AND v_area_min > v_area_max THEN
    SELECT v_area_max, v_area_min INTO v_area_min, v_area_max;
  END IF;

  INSERT INTO public.property_requirements
    (customer_id, status, purpose, property_types, city_id, primary_sub_city_id,
     budget_min, budget_max, bedrooms_min, bathrooms_min, area_min, area_max,
     move_in_from, move_in_to, occupant_count, notes, created_by_id)
  VALUES
    (p_customer, 'new', v_purpose, v_types, v_city, v_sub_city,
     v_budget_min, v_budget_max,
     nullif(p_criteria ->> 'bedrooms_min', '')::integer,
     nullif(p_criteria ->> 'bathrooms_min', '')::integer,
     v_area_min, v_area_max,
     nullif(p_criteria ->> 'move_in_from', '')::date,
     nullif(p_criteria ->> 'move_in_to', '')::date,
     nullif(p_criteria ->> 'occupant_count', '')::integer,
     nullif(btrim(coalesce(p_criteria ->> 'notes', '')), ''),
     p_actor)
  RETURNING id INTO v_id;

  RETURN v_id;
END
$$;

COMMENT ON FUNCTION public._create_requirement(uuid, jsonb, uuid) IS
  'Phase 2.3: a PropertyRequirement in `new` seeded from explicit criteria, for the '
  'entry points that have no listing (find_me, phone_call, whatsapp, telegram, walk_in). '
  'The listing-seeded sibling is _find_or_create_requirement. service_role only.';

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
CREATE FUNCTION public.create_inquiry(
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
