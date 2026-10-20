-- Workflow rewrite, Phase 2.9 follow-up: the `requirement_expiring` warning.
--
-- stage-2.md §2.9 registers the `requirement_expiring` template, and deviation 8
-- recorded that nothing sent it: it "needs a warned marker to avoid daily repeats".
-- No new column is needed. The marker is the notification itself:
--
--   a requirement is warned once per stretch of inactivity -- there is no
--   `requirement_expiring` row for it created after its `last_activity_at`.
--
-- Any activity moves `last_activity_at` forward, so a customer who goes quiet a
-- second time is warned a second time, and a cron that runs hourly never repeats
-- itself inside one stretch.
--
-- Scope: `active` / `paused` with a current advisor, inside the last `p_warn_days`
-- before the expiry cutoff and not yet past it, and NOT held alive by an offer or
-- showing in flight (the same guard `_expire_stale_requirements` applies -- a
-- requirement that will not expire must not be warned that it will). Intake
-- (`new` / `qualifying`) is not warned: it has no owner to act on it and the
-- inbox's SLA state already surfaces it.

CREATE FUNCTION public._warn_expiring_requirements(p_active_days integer, p_warn_days integer)
RETURNS TABLE (requirement_id uuid, expires_on date)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
  v_days int := greatest(p_active_days, 1);
  v_warn int := least(greatest(p_warn_days, 1), greatest(p_active_days, 1));
BEGIN
  FOR r IN
    SELECT pr.id, pr.current_advisor_id, pr.last_activity_at,
           coalesce(nullif(btrim(c.full_name), ''), 'A customer') AS customer_name
      FROM public.property_requirements pr
      LEFT JOIN public.customers c ON c.id = pr.customer_id
     WHERE pr.status IN ('active', 'paused')
       AND pr.current_advisor_id IS NOT NULL
       AND pr.last_activity_at <  now() - make_interval(days => v_days - v_warn)
       AND pr.last_activity_at >= now() - make_interval(days => v_days)
       AND NOT EXISTS (SELECT 1 FROM public.offers o
                        WHERE o.requirement_id = pr.id
                          AND o.status_v2 IN ('draft', 'submitted', 'countered', 'accepted'))
       AND NOT EXISTS (SELECT 1 FROM public.showing_requests s
                        WHERE s.requirement_id = pr.id
                          AND s.status_v2 IN ('requested', 'confirmed', 'in_progress'))
       AND NOT EXISTS (SELECT 1 FROM public.in_app_notifications n
                        WHERE n.template_id = 'requirement_expiring'
                          AND n.payload->>'requirement_id' = pr.id::text
                          AND n.created_at > pr.last_activity_at)
     ORDER BY pr.last_activity_at
  LOOP
    requirement_id := r.id;
    expires_on := (r.last_activity_at + make_interval(days => v_days))::date;

    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (r.current_advisor_id, 'requirement_expiring',
            jsonb_build_object('requirement_id', r.id, 'customer_name', r.customer_name, 'expires_on', expires_on),
            'Customer search expiring',
            r.customer_name || '''s search has had no activity for a while and will close automatically on '
              || to_char(expires_on, 'YYYY-MM-DD') || '. Follow up to keep it open.',
            '/admin/requirements/' || r.id);

    RETURN NEXT;
  END LOOP;
END
$$;

DO $$
DECLARE
  f regprocedure;
  r text;
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.proname = '_warn_expiring_requirements'
  LOOP
    IF has_owner THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO gezalink_owner', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', f, r);
      END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    END IF;
  END LOOP;
END
$$;
