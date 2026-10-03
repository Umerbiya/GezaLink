-- ---------------------------------------------------------------------------
-- Phase 2.10 — the two consumer requirement RPCs the mobile registry needs.
--
--   get_my_requirements()                  the caller's requirements, with advisor card and counts
--   cancel_my_requirement(p_requirement_id) the customer closes their own requirement
--
-- stage-2.md §2.10 lists both under "Add" but no earlier phase created them, and the
-- registry is generated from the catalog, so they have to exist before they can be routed.
--
-- Both resolve the caller through _actor_customer() (strict: not_a_customer / unauthenticated),
-- so a profile with no customer row gets an error, not an empty list that looks like "none yet".
-- A requirement that is not the caller's answers `requirement_not_found`, the same as one that
-- does not exist — the id of someone else's requirement is not confirmed to exist.
--
-- cancel_my_requirement never writes property_requirements.status itself: it calls
-- _transition_requirement(→cancelled, 'customer_cancelled'), which carries the guard, the
-- terminal cascade (open offers/showings/follow-ups, advisor notice) and the audit row.
-- A requirement already fulfilled/cancelled/expired is `requirement_not_active`.
-- Merged-away requirements (merged_into_id set) are history, not the customer's list.
-- ---------------------------------------------------------------------------

CREATE FUNCTION public.get_my_requirements()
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

CREATE FUNCTION public.cancel_my_requirement(p_requirement_id uuid)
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

COMMENT ON FUNCTION public.get_my_requirements() IS
  'Consumer: the caller''s requirements (status, criteria, areas, advisor card, showing/offer counts).';
COMMENT ON FUNCTION public.cancel_my_requirement(uuid) IS
  'Consumer: the caller cancels their own requirement via _transition_requirement(customer_cancelled).';

REVOKE ALL ON FUNCTION public.get_my_requirements() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cancel_my_requirement(uuid) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner') THEN
    ALTER FUNCTION public.get_my_requirements() OWNER TO gezalink_owner;
    ALTER FUNCTION public.cancel_my_requirement(uuid) OWNER TO gezalink_owner;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.get_my_requirements() TO service_role;
    GRANT EXECUTE ON FUNCTION public.cancel_my_requirement(uuid) TO service_role;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.get_my_requirements() TO authenticated;
    GRANT EXECUTE ON FUNCTION public.cancel_my_requirement(uuid) TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.get_my_requirements() FROM anon;
    REVOKE ALL ON FUNCTION public.cancel_my_requirement(uuid) FROM anon;
  END IF;
END
$$;

DO $$
BEGIN
  IF to_regproc('public.get_my_requirements') IS NULL OR to_regproc('public.cancel_my_requirement') IS NULL THEN
    RAISE EXCEPTION 'phase 2.10: expected get_my_requirements and cancel_my_requirement';
  END IF;
END
$$;
