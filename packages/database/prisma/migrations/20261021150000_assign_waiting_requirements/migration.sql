-- Oct-19 plan P3.5: a requirement that was qualified while no advisor was available is picked up
-- automatically when one becomes available (audit B1).
--
-- The waiting state is the one qualifyRequirement leaves behind when `no_advisor_available`
-- fires: status 'qualifying', qualified_at set, no current_advisor_id (domain/requirements.ts
-- isAwaitingAdvisor). Until now only a manual re-qualify moved it.
--
-- _assign_waiting_requirements(p_sub_city) walks those requirements oldest first, asks
-- resolve_requirement_advisor for the tiered pick, assigns (reason initial_assignment) and
-- activates, through the same _assign_requirement_advisor / _transition_requirement doors a
-- manual qualify uses. p_sub_city NULL = every waiting requirement (the hourly safety net);
-- otherwise only requirements whose sub-city is that one, or whose city contains it (the scope
-- a newly available advisor can actually serve first). One bad row (a missing customer name or
-- purpose) is skipped with its reason in the result, never aborting the batch.
-- Internal: service_role only, called from packages/api (role-assignment, users) and the cron.

CREATE FUNCTION public._assign_waiting_requirements(p_sub_city uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  r         record;
  v_advisor uuid;
  v_city    uuid;
  v_assigned integer := 0;
  v_waiting  integer := 0;
  v_skipped  jsonb := '[]'::jsonb;
BEGIN
  IF p_sub_city IS NOT NULL THEN
    SELECT sc.city_id INTO v_city FROM public.sub_cities sc WHERE sc.id = p_sub_city;
  END IF;

  FOR r IN
    SELECT pr.id
      FROM public.property_requirements pr
     WHERE pr.status = 'qualifying' AND pr.qualified_at IS NOT NULL AND pr.current_advisor_id IS NULL
       AND (p_sub_city IS NULL OR pr.primary_sub_city_id = p_sub_city OR pr.city_id = v_city)
     ORDER BY pr.qualified_at, pr.created_at
       FOR UPDATE OF pr SKIP LOCKED
  LOOP
    v_waiting := v_waiting + 1;
    v_advisor := public.resolve_requirement_advisor(r.id);
    IF v_advisor IS NULL THEN
      CONTINUE;  -- still nobody: it stays waiting
    END IF;
    BEGIN
      PERFORM public._assign_requirement_advisor(r.id, v_advisor, 'initial_assignment', NULL, 'Assigned automatically when an advisor became available', NULL);
      PERFORM public._transition_requirement(r.id, 'active', NULL);
      v_assigned := v_assigned + 1;
    EXCEPTION WHEN OTHERS THEN
      v_skipped := v_skipped || jsonb_build_object('requirement_id', r.id, 'reason', SQLERRM);
    END;
  END LOOP;

  RETURN jsonb_build_object('waiting', v_waiting, 'assigned', v_assigned, 'skipped', v_skipped);
END
$function$;

DO $$
DECLARE
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
  r text;
BEGIN
  IF has_owner THEN ALTER FUNCTION public._assign_waiting_requirements(uuid) OWNER TO gezalink_owner; END IF;
  REVOKE ALL ON FUNCTION public._assign_waiting_requirements(uuid) FROM PUBLIC;
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public._assign_waiting_requirements(uuid) FROM %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public._assign_waiting_requirements(uuid) TO service_role;
  END IF;
END
$$;
