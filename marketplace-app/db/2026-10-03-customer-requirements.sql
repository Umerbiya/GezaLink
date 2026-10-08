-- My requests: the customer's own requirements
-- (Phase 2.10 of docs/new/implementation_plan/stage-2.md; mirrors Prisma migration
-- 20261003180000_workflow_customer_requirements).
--
-- The CONSUMER-CALLABLE half, and all of it: two NEW functions the "My requests" screen
-- (`src/app/requests/index.tsx`) calls. They read `property_requirements` and call
-- `_actor_customer()` / `_transition_requirement()` (service_role-only core functions the
-- Prisma migrations create), so apply the Prisma migrations first. Idempotent, no backfill.
--
--   * get_my_requirements() — the caller's requirements (merged-away ones are history, not
--       listed) with status, criteria, areas, the CURRENT ADVISOR's card (name, phone, avatar)
--       and showing / offer / shortlist counts. Newest activity first.
--   * cancel_my_requirement(p_requirement_id) — the customer closes their own requirement via
--       `_transition_requirement(→cancelled, 'customer_cancelled')`, which carries the guard,
--       the cascade (open offers and viewings cancelled, advisor told) and the audit row.
--
-- Error codes, matched verbatim by `src/services/api/requirements-repo.ts` callers:
-- `requirement_not_found` (missing or not yours — indistinguishable on purpose),
-- `requirement_not_active` (already fulfilled / cancelled / expired), and from
-- `_actor_customer()` `unauthenticated` / `not_a_customer`.
begin;

CREATE OR REPLACE FUNCTION public.get_my_requirements()
RETURNS json
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer uuid := public._actor_customer();
BEGIN
  RETURN (
    SELECT coalesce(json_agg(row_to_json(t) ORDER BY t.updated_at DESC, t.id DESC), '[]'::json)
    FROM (
      SELECT
        r.id,
        r.status::text AS status,
        r.purpose::text AS purpose,
        r.property_types::text[] AS property_types,
        r.city_id, c.name AS city_name,
        r.budget_min::text AS budget_min,
        r.budget_max::text AS budget_max,
        r.bedrooms_min, r.bathrooms_min, r.area_min, r.area_max,
        r.move_in_from, r.move_in_to, r.occupant_count, r.notes,
        coalesce((
          SELECT json_agg(json_build_object('id', sc.id, 'name', sc.name) ORDER BY sc.name)
            FROM public.requirement_areas ra
            JOIN public.sub_cities sc ON sc.id = ra.sub_city_id
           WHERE ra.requirement_id = r.id
        ), '[]'::json) AS areas,
        r.close_reason::text AS close_reason,
        r.closed_at,
        r.created_at, r.updated_at,
        CASE WHEN adv.id IS NULL THEN NULL ELSE json_build_object(
          'id', adv.id, 'name', adv.full_name, 'phone', adv.phone_number, 'avatar_url', adv.avatar_url
        ) END AS advisor,
        (SELECT count(*) FROM public.showing_requests s
          WHERE s.requirement_id = r.id AND s.status_v2 IN ('requested', 'confirmed', 'in_progress'))::int AS open_showings,
        (SELECT count(*) FROM public.showing_requests s
          WHERE s.requirement_id = r.id)::int AS total_showings,
        (SELECT count(*) FROM public.offers o
          WHERE o.requirement_id = r.id AND o.status_v2 IN ('draft', 'submitted', 'countered', 'accepted'))::int AS open_offers,
        (SELECT count(*) FROM public.offers o
          WHERE o.requirement_id = r.id)::int AS total_offers,
        (SELECT count(*) FROM public.requirement_listings rl
          WHERE rl.requirement_id = r.id AND rl.status IN ('suggested', 'interested'))::int AS shortlisted_listings
      FROM public.property_requirements r
      JOIN public.cities c ON c.id = r.city_id
      LEFT JOIN public.profiles adv ON adv.id = r.current_advisor_id
      WHERE r.customer_id = v_customer
        AND r.merged_into_id IS NULL
    ) t
  );
END
$$;

CREATE OR REPLACE FUNCTION public.cancel_my_requirement(p_requirement_id uuid)
RETURNS json
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer uuid := public._actor_customer();
  v_status   public."RequirementStatus";
BEGIN
  SELECT r.status INTO v_status
    FROM public.property_requirements r
   WHERE r.id = p_requirement_id AND r.customer_id = v_customer AND r.merged_into_id IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'requirement_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_status IN ('fulfilled', 'cancelled', 'expired') THEN
    RAISE EXCEPTION 'requirement_not_active' USING ERRCODE = 'P0001';
  END IF;

  PERFORM public._transition_requirement(p_requirement_id, 'cancelled', auth.uid(), 'customer_cancelled');

  RETURN json_build_object('id', p_requirement_id, 'status', 'cancelled');
END
$$;

REVOKE ALL ON FUNCTION public.get_my_requirements() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cancel_my_requirement(uuid) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.get_my_requirements() TO authenticated;
    GRANT EXECUTE ON FUNCTION public.cancel_my_requirement(uuid) TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.get_my_requirements() TO service_role;
    GRANT EXECUTE ON FUNCTION public.cancel_my_requirement(uuid) TO service_role;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.get_my_requirements() FROM anon;
    REVOKE ALL ON FUNCTION public.cancel_my_requirement(uuid) FROM anon;
  END IF;
END
$$;

commit;
