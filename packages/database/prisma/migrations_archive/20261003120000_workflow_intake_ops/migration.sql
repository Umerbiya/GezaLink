-- Workflow rewrite, Phase 2.4: intake operations
-- (docs/new/implementation_plan/stage-2.md §Phase 2.4).
--
-- What this migration adds, and why each piece is here rather than in
-- TypeScript:
--
--   _normalize_requirement_criteria   the ONE implementation of criteria
--                                     coercion, band swapping and the city rule
--   _create_requirement               REWRITTEN onto it (same signature, same
--                                     behaviour, no second copy of the rules)
--   _update_requirement_criteria      the patch path 2.4 needs, on the same rules
--   AuditAction.requirement_updated   what domain/requirements.ts writes
--   system_configuration.intake_sla_minutes  the threshold getIntakeInbox derives
--                                     its SLA from
--
-- -------------------------------------------------------------------------
-- Deviation 1: §2.4 names no SQL at all, and this adds three functions.
-- -------------------------------------------------------------------------
-- Phase 2.3 deviation 3 (runbook.md §Phase 2.3) put enum coercion, budget/area
-- band swapping and the single-active-city rule inside `_create_requirement`
-- precisely so "the SQL and TypeScript paths cannot drift", and told 2.4 to
-- wrap it rather than re-implement it. `updateRequirementCriteria` is the same
-- rules applied to a PATCH, and there was nothing to wrap: a TypeScript copy
-- would have been the second implementation that note exists to prevent.
--
-- So the rules are extracted into `_normalize_requirement_criteria` and BOTH
-- callers use it. `_create_requirement` is replaced rather than left alone —
-- leaving it would have kept exactly the two copies this avoids.
--
-- -------------------------------------------------------------------------
-- Deviation 2: a patch is normalized as a WHOLE, never key by key.
-- -------------------------------------------------------------------------
-- `ck_req_budget` requires `budget_min <= budget_max`, and a patch that sets
-- only `budget_min` can invert the band against a value it never mentions. So
-- `_update_requirement_criteria` reads the row, merges the patch over it, and
-- normalizes the result — which is why the swap rule works on an update at all.
--
-- -------------------------------------------------------------------------
-- Deviation 3: `system_configuration.intake_sla_minutes` is new.
-- -------------------------------------------------------------------------
-- §2.4 orders the intake inbox by "requirement age vs `system_configuration`
-- intake SLA minutes" and stage-3.md §3.2 gives it a settings field, but no
-- such column exists (checked against infra/postgres/extracted/live-schema.sql,
-- extracted 2026-10-02: `system_configuration` has 13 columns and none of them
-- is an intake SLA). The default is 1440 minutes = 24 hours, which is
-- `REQUEST_AGING_HOURS` from `call-center-sla.ts` — the threshold the find-me
-- queue uses today, and find-me briefs are exactly the listing-less
-- requirements this SLA now covers. At the default, nothing an operator sees
-- changes.
--
-- Checked against infra/postgres/extracted/ (extracted 2026-10-02):
--   * "AuditAction" has no `requirement_updated` label;
--   * `_normalize_requirement_criteria` and `_update_requirement_criteria` do
--     not exist (functions-index.txt);
--   * `_create_requirement(uuid, jsonb, uuid)` is Phase 2.3's and is replaced
--     here with the same signature, so its grants survive the REPLACE.
--
-- `ALTER TYPE ... ADD VALUE` is legal inside a transaction on PG >= 12 as long
-- as the new label is not USED in the same transaction. Nothing here uses it.

ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'requirement_updated';

ALTER TABLE "public"."system_configuration"
  ADD COLUMN IF NOT EXISTS "intake_sla_minutes" integer NOT NULL DEFAULT 1440;

-- ===========================================================================
-- _normalize_requirement_criteria — the one criteria rulebook
-- ===========================================================================

-- Takes a COMPLETE criteria object and returns the typed, coerced, swapped
-- version of it, plus the resolved place. Keys of the result:
--
--   city_id, sub_city_id, purpose, property_types, budget_min, budget_max,
--   bedrooms_min, bathrooms_min, area_min, area_max, move_in_from, move_in_to,
--   occupant_count, notes
--
-- Every key is always present (null when unset), so a caller can address the
-- result positionally without re-checking which ones the input happened to
-- carry. Values stay JSON scalars; the caller casts them, because a jsonb
-- cannot hold a `PropertyType[]`.
--
-- Tolerance is deliberate and carried over verbatim from Phase 2.3: an
-- unrecognised purpose or property type is DROPPED rather than fatal, because
-- "losing one filter degrades the brief, rejecting it loses the customer". An
-- inverted budget or area band is SWAPPED rather than stored, because
-- ck_req_budget would reject it and a brief that can never match is worse than
-- a reordered one.
--
-- p_fallback_city is the city to keep when the criteria name no sub-city:
--   * `_create_requirement` passes NULL, so the single-active-city rule applies
--     and a second active city raises `sub_city_required` (Phase 2.3
--     deviation 4) rather than guessing;
--   * `_update_requirement_criteria` passes the row's current city, so clearing
--     a sub-city on an existing requirement leaves it in the city it is already
--     filed in instead of re-deriving one.
CREATE OR REPLACE FUNCTION public._normalize_requirement_criteria(
  p_criteria      jsonb,
  p_fallback_city uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_criteria   jsonb := coalesce(p_criteria, '{}'::jsonb);
  v_sub_city   uuid;
  v_city       uuid;
  v_cities     integer;
  v_purpose    text;
  v_types      jsonb;
  v_budget_min numeric;
  v_budget_max numeric;
  v_area_min   integer;
  v_area_max   integer;
BEGIN
  -- Where. The sub-city arrives from a customer-facing form, so it is
  -- untrusted: look it up both to validate it and to denormalize city_id, which
  -- is the only thing the intake queue can scope a listing-less requirement by.
  IF nullif(v_criteria ->> 'sub_city_id', '') IS NOT NULL THEN
    SELECT sc.id, sc.city_id INTO v_sub_city, v_city
      FROM public.sub_cities sc
     WHERE sc.id = (v_criteria ->> 'sub_city_id')::uuid;
  END IF;

  IF v_city IS NULL THEN
    v_city := p_fallback_city;
  END IF;

  -- One active city -> use it; two or more -> refuse rather than guess.
  -- Counted and selected separately because there is no min(uuid) in Postgres.
  IF v_city IS NULL THEN
    SELECT count(*) INTO v_cities FROM public.cities c WHERE c.is_active;
    IF v_cities <> 1 THEN
      RAISE EXCEPTION 'sub_city_required' USING ERRCODE = 'P0001',
        DETAIL = format('_normalize_requirement_criteria: a sub-city is required (%s active cities)', v_cities);
    END IF;
    SELECT c.id INTO v_city FROM public.cities c WHERE c.is_active;
  END IF;

  IF (v_criteria ->> 'purpose') IN ('sale', 'rent') THEN
    v_purpose := v_criteria ->> 'purpose';
  END IF;

  SELECT coalesce(jsonb_agg(t ORDER BY t), '[]'::jsonb)
    INTO v_types
    FROM (
      SELECT DISTINCT e AS t
        FROM jsonb_array_elements_text(
               CASE WHEN jsonb_typeof(v_criteria -> 'property_types') = 'array'
                    THEN v_criteria -> 'property_types' ELSE '[]'::jsonb END) e
       WHERE e IN ('house', 'apartment', 'condo', 'commercial', 'land')
    ) s;

  v_budget_min := nullif(v_criteria ->> 'budget_min', '')::numeric;
  v_budget_max := nullif(v_criteria ->> 'budget_max', '')::numeric;
  IF v_budget_min IS NOT NULL AND v_budget_max IS NOT NULL AND v_budget_min > v_budget_max THEN
    SELECT v_budget_max, v_budget_min INTO v_budget_min, v_budget_max;
  END IF;

  v_area_min := nullif(v_criteria ->> 'area_min', '')::integer;
  v_area_max := nullif(v_criteria ->> 'area_max', '')::integer;
  IF v_area_min IS NOT NULL AND v_area_max IS NOT NULL AND v_area_min > v_area_max THEN
    SELECT v_area_max, v_area_min INTO v_area_min, v_area_max;
  END IF;

  RETURN jsonb_build_object(
    'city_id',        v_city,
    'sub_city_id',    v_sub_city,
    'purpose',        v_purpose,
    'property_types', v_types,
    'budget_min',     v_budget_min,
    'budget_max',     v_budget_max,
    'bedrooms_min',   nullif(v_criteria ->> 'bedrooms_min', '')::integer,
    'bathrooms_min',  nullif(v_criteria ->> 'bathrooms_min', '')::integer,
    'area_min',       v_area_min,
    'area_max',       v_area_max,
    'move_in_from',   nullif(v_criteria ->> 'move_in_from', '')::date,
    'move_in_to',     nullif(v_criteria ->> 'move_in_to', '')::date,
    'occupant_count', nullif(v_criteria ->> 'occupant_count', '')::integer,
    'notes',          nullif(btrim(coalesce(v_criteria ->> 'notes', '')), ''));
END
$$;

COMMENT ON FUNCTION public._normalize_requirement_criteria(jsonb, uuid) IS
  'Phase 2.4: the one implementation of requirement-criteria coercion, band swapping '
  'and place resolution. Used by _create_requirement and _update_requirement_criteria '
  'so the create and patch paths cannot drift. service_role only.';

-- ===========================================================================
-- _create_requirement — Phase 2.3's function, on the shared rulebook
-- ===========================================================================

-- Same signature, same grants, same behaviour. The only change is that the
-- rules now come from _normalize_requirement_criteria instead of being inlined,
-- so `updateRequirementCriteria` applies the same ones.
--
-- The requirement lands in 'new': no advisor, no purpose requirement
-- (ck_req_owner_when_live / ck_req_purpose_when_live only bite at
-- active/paused). Qualification and advisor assignment are domain/requirements.ts.
CREATE OR REPLACE FUNCTION public._create_requirement(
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
  v_merged uuid;
  v_n      jsonb;
  v_id     uuid;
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

  -- NULL fallback: no sub-city -> the single-active-city rule, or sub_city_required.
  v_n := public._normalize_requirement_criteria(p_criteria, NULL);

  INSERT INTO public.property_requirements
    (customer_id, status, purpose, property_types, city_id, primary_sub_city_id,
     budget_min, budget_max, bedrooms_min, bathrooms_min, area_min, area_max,
     move_in_from, move_in_to, occupant_count, notes, created_by_id)
  VALUES
    (p_customer,
     'new',
     (v_n ->> 'purpose')::public."ListingPurpose",
     (SELECT coalesce(array_agg(e::public."PropertyType" ORDER BY e), '{}'::public."PropertyType"[])
        FROM jsonb_array_elements_text(v_n -> 'property_types') e),
     (v_n ->> 'city_id')::uuid,
     (v_n ->> 'sub_city_id')::uuid,
     (v_n ->> 'budget_min')::numeric,
     (v_n ->> 'budget_max')::numeric,
     (v_n ->> 'bedrooms_min')::integer,
     (v_n ->> 'bathrooms_min')::integer,
     (v_n ->> 'area_min')::integer,
     (v_n ->> 'area_max')::integer,
     (v_n ->> 'move_in_from')::date,
     (v_n ->> 'move_in_to')::date,
     (v_n ->> 'occupant_count')::integer,
     v_n ->> 'notes',
     p_actor)
  RETURNING id INTO v_id;

  RETURN v_id;
END
$$;

COMMENT ON FUNCTION public._create_requirement(uuid, jsonb, uuid) IS
  'Phase 2.3, rewritten in 2.4 onto _normalize_requirement_criteria: a '
  'PropertyRequirement in `new` seeded from explicit criteria, for the entry points '
  'that have no listing (find_me, phone_call, whatsapp, telegram, walk_in). The '
  'listing-seeded sibling is _find_or_create_requirement. service_role only.';

-- ===========================================================================
-- _update_requirement_criteria — the patch path
-- ===========================================================================

-- Applies the keys PRESENT in p_patch over the requirement's current criteria,
-- normalizes the merged whole (see deviation 2 above) and writes it. Never
-- touches `status`, `current_advisor_id`, `qualified_*` or any closure column:
-- those have their own sanctioned writers (_transition_requirement,
-- _assign_requirement_advisor), and trg_requirement_transition_guard would
-- refuse a status write from here anyway.
--
-- A key set to JSON null CLEARS the field; a key that is absent is left alone.
-- That distinction is the whole contract of a patch, and it is why the merge is
-- `current || patch` on the key set rather than `coalesce` per value.
--
-- Refusals:
--   requirement_not_found  no such row
--   requirement_closed     fulfilled / cancelled / expired: the record is history
--   purpose_required       clearing purpose on an active/paused requirement,
--                          which ck_req_purpose_when_live forbids — raised by
--                          name here so the form gets a field error rather than
--                          a constraint name
--   sub_city_required      from _normalize_requirement_criteria
CREATE OR REPLACE FUNCTION public._update_requirement_criteria(
  p_requirement uuid,
  p_patch       jsonb,
  p_actor       uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req     record;
  v_patch   jsonb := coalesce(p_patch, '{}'::jsonb);
  v_current jsonb;
  v_merged  jsonb;
  v_n       jsonb;
BEGIN
  SELECT r.id, r.status, r.purpose, r.property_types, r.city_id, r.primary_sub_city_id,
         r.budget_min, r.budget_max, r.bedrooms_min, r.bathrooms_min, r.area_min, r.area_max,
         r.move_in_from, r.move_in_to, r.occupant_count, r.notes
    INTO v_req
    FROM public.property_requirements r
   WHERE r.id = p_requirement
     FOR UPDATE;
  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'requirement_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_req.status IN ('fulfilled', 'cancelled', 'expired') THEN
    RAISE EXCEPTION 'requirement_closed' USING ERRCODE = 'P0001',
      DETAIL = format('requirement %s is %s', p_requirement, v_req.status);
  END IF;

  v_current := jsonb_build_object(
    'sub_city_id',    v_req.primary_sub_city_id,
    'purpose',        v_req.purpose,
    'property_types', to_jsonb(v_req.property_types),
    'budget_min',     v_req.budget_min,
    'budget_max',     v_req.budget_max,
    'bedrooms_min',   v_req.bedrooms_min,
    'bathrooms_min',  v_req.bathrooms_min,
    'area_min',       v_req.area_min,
    'area_max',       v_req.area_max,
    'move_in_from',   v_req.move_in_from,
    'move_in_to',     v_req.move_in_to,
    'occupant_count', v_req.occupant_count,
    'notes',          v_req.notes);

  -- `||` is a key-wise override: a key present in the patch wins (including an
  -- explicit null), a key absent from it keeps the current value.
  v_merged := v_current || v_patch;
  -- The row's own city is the fallback, so clearing a sub-city keeps the
  -- requirement where it is filed rather than re-running the create-time rule.
  v_n := public._normalize_requirement_criteria(v_merged, v_req.city_id);

  IF v_req.status IN ('active', 'paused') AND (v_n ->> 'purpose') IS NULL THEN
    RAISE EXCEPTION 'purpose_required' USING ERRCODE = 'P0001',
      DETAIL = format('requirement %s is %s and must keep a purpose', p_requirement, v_req.status);
  END IF;

  UPDATE public.property_requirements
     SET purpose             = (v_n ->> 'purpose')::public."ListingPurpose",
         property_types      = (SELECT coalesce(array_agg(e::public."PropertyType" ORDER BY e),
                                                '{}'::public."PropertyType"[])
                                  FROM jsonb_array_elements_text(v_n -> 'property_types') e),
         city_id             = (v_n ->> 'city_id')::uuid,
         primary_sub_city_id = (v_n ->> 'sub_city_id')::uuid,
         budget_min          = (v_n ->> 'budget_min')::numeric,
         budget_max          = (v_n ->> 'budget_max')::numeric,
         bedrooms_min        = (v_n ->> 'bedrooms_min')::integer,
         bathrooms_min       = (v_n ->> 'bathrooms_min')::integer,
         area_min            = (v_n ->> 'area_min')::integer,
         area_max            = (v_n ->> 'area_max')::integer,
         move_in_from        = (v_n ->> 'move_in_from')::date,
         move_in_to          = (v_n ->> 'move_in_to')::date,
         occupant_count      = (v_n ->> 'occupant_count')::integer,
         notes               = v_n ->> 'notes',
         updated_at          = now()
   WHERE id = p_requirement;
END
$$;

COMMENT ON FUNCTION public._update_requirement_criteria(uuid, jsonb, uuid) IS
  'Phase 2.4: apply a criteria PATCH to a PropertyRequirement through '
  '_normalize_requirement_criteria. Never writes status, advisor or closure '
  'columns. service_role only.';

-- ===========================================================================
-- RBAC — service_role only, like every other `_*` core function (Phase 1.7)
-- ===========================================================================

REVOKE ALL ON FUNCTION public._normalize_requirement_criteria(jsonb, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._update_requirement_criteria(uuid, jsonb, uuid) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner') THEN
    ALTER FUNCTION public._normalize_requirement_criteria(jsonb, uuid) OWNER TO gezalink_owner;
    ALTER FUNCTION public._update_requirement_criteria(uuid, jsonb, uuid) OWNER TO gezalink_owner;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public._normalize_requirement_criteria(jsonb, uuid) TO service_role;
    GRANT EXECUTE ON FUNCTION public._update_requirement_criteria(uuid, jsonb, uuid) TO service_role;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public._normalize_requirement_criteria(jsonb, uuid) FROM anon;
    REVOKE ALL ON FUNCTION public._update_requirement_criteria(uuid, jsonb, uuid) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public._normalize_requirement_criteria(jsonb, uuid) FROM authenticated;
    REVOKE ALL ON FUNCTION public._update_requirement_criteria(uuid, jsonb, uuid) FROM authenticated;
  END IF;
END
$$;
