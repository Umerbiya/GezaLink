-- Oct-19 plan P2.4 (docs/oct_19/implementation_plan.md): ONE source for staff assignment status.
-- Audit §3.1. Today a staff member's status is copied six times (profiles + the per-role
-- profile table + ...) and every writer must update all of them; this introduces
-- public.staff_assignments(profile_id, role) as the source and makes room for one person to
-- hold more than one staff role without a second account.
--
-- This migration is steps 1-3 of the plan:
--   1. staff_assignments + backfill from the five per-role tables and from intake agents
--      (a count check aborts the migration if the backfill is short).
--   2. role-assignment.ts#setAssignment writes ONLY staff_assignments (TS change, same PR);
--      triggers keep the legacy columns in step for ONE release as read compatibility:
--        staff_assignments -> per-role table + profiles.assignment_status (the auth-gate mirror)
--        per-role table / profiles.assignment_status -> staff_assignments (for any writer that has
--        not moved yet). Every sync statement is guarded by IS DISTINCT FROM, so the two
--        directions settle in one hop and never loop.
--      New per-role rows (users.ts provisioning, seeds) get their staff_assignments row from an
--      AFTER INSERT trigger; deleting a per-role row deletes it.
--   3. The SQL resolvers read staff_assignments through _staff_active(profile, role):
--      _assignment_chain, _executor_candidates, _active_advisor, _requirement_advisor_candidates,
--      _expire_stale_requirements, close_broker_deal_v2 (finance recipients).
--
-- NOT in this migration (step 4, a follow-up once nothing reads them): dropping the per-role
-- assignment_status / blocked_* / is_active columns. The TypeScript readers that still select
-- them through Prisma relations (dashboard.ts, subcity-field.ts, domain/oversight.ts,
-- domain/assignment.ts, users.ts, brokers.ts, finance.ts) keep working because of the sync, and
-- are listed in the PR notes for that follow-up. Out of scope here, as in the plan: letting one
-- profile hold two roles in the UI. This only removes the blocker.
--
-- Roles: intake_agent has no per-role table; its row carries the profile's status and no
-- geography (the cities stay in intake_city_assignments).

CREATE TABLE "public"."staff_assignments" (
    "id"            UUID NOT NULL DEFAULT gen_random_uuid(),
    "profile_id"    UUID NOT NULL,
    "role"          "UserRole" NOT NULL,
    "city_id"       UUID,
    "sub_city_id"   UUID,
    "status"        "AssignmentStatus" NOT NULL DEFAULT 'active',
    "blocked_by_id" UUID,
    "blocked_at"    TIMESTAMPTZ(6),
    "block_reason"  TEXT,
    "created_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "staff_assignments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "uq_staff_assignment_profile_role" UNIQUE ("profile_id", "role"),
    CONSTRAINT "ck_staff_assignment_role"
        CHECK ("role" IN ('city_admin', 'city_finance', 'subcity_admin', 'local_broker', 'intake_agent', 'advisor')),
    CONSTRAINT "fk_staff_assignment_profile" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT "fk_staff_assignment_city" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON UPDATE CASCADE ON DELETE SET NULL,
    CONSTRAINT "fk_staff_assignment_sub_city" FOREIGN KEY ("sub_city_id") REFERENCES "public"."sub_cities"("id") ON UPDATE CASCADE ON DELETE SET NULL,
    CONSTRAINT "fk_staff_assignment_blocked_by" FOREIGN KEY ("blocked_by_id") REFERENCES "public"."profiles"("id") ON UPDATE CASCADE ON DELETE SET NULL
);

CREATE INDEX "ix_staff_assignments_role_city" ON "public"."staff_assignments" ("role", "city_id", "status");
CREATE INDEX "ix_staff_assignments_role_sub_city" ON "public"."staff_assignments" ("role", "sub_city_id", "status");

-- Backfill ------------------------------------------------------------------

INSERT INTO public.staff_assignments (profile_id, role, city_id, sub_city_id, status, blocked_by_id, blocked_at, block_reason, created_at)
SELECT a.id, 'advisor', sc.city_id, a.assigned_sub_city_id, a.assignment_status, a.blocked_by_id, a.blocked_at, a.block_reason, a.created_at
  FROM public.advisor_profiles a JOIN public.sub_cities sc ON sc.id = a.assigned_sub_city_id;
INSERT INTO public.staff_assignments (profile_id, role, city_id, sub_city_id, status, blocked_by_id, blocked_at, block_reason, created_at)
SELECT a.id, 'subcity_admin', sc.city_id, a.assigned_sub_city_id, a.assignment_status, a.blocked_by_id, a.blocked_at, a.block_reason, a.created_at
  FROM public.subcity_admin_profiles a JOIN public.sub_cities sc ON sc.id = a.assigned_sub_city_id;
INSERT INTO public.staff_assignments (profile_id, role, city_id, status, blocked_by_id, blocked_at, block_reason, created_at)
SELECT a.id, 'city_admin', a.assigned_city_id, a.assignment_status, a.blocked_by_id, a.blocked_at, a.block_reason, a.created_at
  FROM public.city_admin_profiles a;
INSERT INTO public.staff_assignments (profile_id, role, city_id, status, blocked_by_id, blocked_at, block_reason, created_at)
SELECT a.id, 'city_finance', a.assigned_city_id, a.assignment_status, a.blocked_by_id, a.blocked_at, a.block_reason, a.created_at
  FROM public.city_finance_profiles a;
INSERT INTO public.staff_assignments (profile_id, role, city_id, sub_city_id, status, blocked_by_id, blocked_at, block_reason, created_at)
SELECT a.id, 'local_broker', sc.city_id, a.primary_sub_city_id, a.assignment_status, a.blocked_by_id, a.blocked_at, a.block_reason, a.created_at
  FROM public.local_broker_profiles a JOIN public.sub_cities sc ON sc.id = a.primary_sub_city_id;
INSERT INTO public.staff_assignments (profile_id, role, status, created_at)
SELECT p.id, 'intake_agent', p.assignment_status, p.created_at
  FROM public.profiles p WHERE p.role = 'intake_agent';

DO $$
DECLARE
  v_expected bigint;
  v_actual   bigint;
BEGIN
  SELECT (SELECT count(*) FROM public.advisor_profiles)
       + (SELECT count(*) FROM public.subcity_admin_profiles)
       + (SELECT count(*) FROM public.city_admin_profiles)
       + (SELECT count(*) FROM public.city_finance_profiles)
       + (SELECT count(*) FROM public.local_broker_profiles)
       + (SELECT count(*) FROM public.profiles WHERE role = 'intake_agent')
    INTO v_expected;
  SELECT count(*) INTO v_actual FROM public.staff_assignments;
  IF v_expected <> v_actual THEN
    RAISE EXCEPTION 'P2.4 backfill: expected % staff_assignments rows (per-role tables + intake agents), got %', v_expected, v_actual;
  END IF;
END
$$;

-- Reader helper --------------------------------------------------------------

CREATE FUNCTION public._staff_active(p_profile uuid, p_role "UserRole")
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.staff_assignments s
     WHERE s.profile_id = p_profile AND s.role = p_role AND s.status = 'active');
$function$;

-- Sync: staff_assignments -> legacy columns -----------------------------------

CREATE FUNCTION public.fn_staff_assignment_to_legacy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.role = 'advisor' THEN
    UPDATE public.advisor_profiles t SET assignment_status = NEW.status, blocked_by_id = NEW.blocked_by_id,
           blocked_at = NEW.blocked_at, block_reason = NEW.block_reason
     WHERE t.id = NEW.profile_id
       AND (t.assignment_status, t.blocked_by_id, t.blocked_at, t.block_reason)
           IS DISTINCT FROM (NEW.status, NEW.blocked_by_id, NEW.blocked_at, NEW.block_reason);
  ELSIF NEW.role = 'subcity_admin' THEN
    UPDATE public.subcity_admin_profiles t SET assignment_status = NEW.status, blocked_by_id = NEW.blocked_by_id,
           blocked_at = NEW.blocked_at, block_reason = NEW.block_reason
     WHERE t.id = NEW.profile_id
       AND (t.assignment_status, t.blocked_by_id, t.blocked_at, t.block_reason)
           IS DISTINCT FROM (NEW.status, NEW.blocked_by_id, NEW.blocked_at, NEW.block_reason);
  ELSIF NEW.role = 'city_admin' THEN
    UPDATE public.city_admin_profiles t SET assignment_status = NEW.status, blocked_by_id = NEW.blocked_by_id,
           blocked_at = NEW.blocked_at, block_reason = NEW.block_reason
     WHERE t.id = NEW.profile_id
       AND (t.assignment_status, t.blocked_by_id, t.blocked_at, t.block_reason)
           IS DISTINCT FROM (NEW.status, NEW.blocked_by_id, NEW.blocked_at, NEW.block_reason);
  ELSIF NEW.role = 'city_finance' THEN
    UPDATE public.city_finance_profiles t SET assignment_status = NEW.status, blocked_by_id = NEW.blocked_by_id,
           blocked_at = NEW.blocked_at, block_reason = NEW.block_reason
     WHERE t.id = NEW.profile_id
       AND (t.assignment_status, t.blocked_by_id, t.blocked_at, t.block_reason)
           IS DISTINCT FROM (NEW.status, NEW.blocked_by_id, NEW.blocked_at, NEW.block_reason);
  ELSIF NEW.role = 'local_broker' THEN
    UPDATE public.local_broker_profiles t SET assignment_status = NEW.status, blocked_by_id = NEW.blocked_by_id,
           blocked_at = NEW.blocked_at, block_reason = NEW.block_reason
     WHERE t.id = NEW.profile_id
       AND (t.assignment_status, t.blocked_by_id, t.blocked_at, t.block_reason)
           IS DISTINCT FROM (NEW.status, NEW.blocked_by_id, NEW.blocked_at, NEW.block_reason);
  END IF;

  -- The auth-gate mirror follows the profile's PRIMARY role (profiles.role).
  UPDATE public.profiles p SET assignment_status = NEW.status
   WHERE p.id = NEW.profile_id AND p.role = NEW.role AND p.assignment_status IS DISTINCT FROM NEW.status;
  RETURN NULL;
END
$function$;

CREATE TRIGGER "trg_staff_assignment_to_legacy"
    AFTER INSERT OR UPDATE OF "status", "blocked_by_id", "blocked_at", "block_reason" ON "public"."staff_assignments"
    FOR EACH ROW EXECUTE FUNCTION public.fn_staff_assignment_to_legacy();

-- Sync: legacy per-role tables -> staff_assignments ---------------------------
-- TG_ARGV[0] = role. Insert creates the row; update of the status/blocked columns or of the
-- geography follows; delete removes it.

CREATE FUNCTION public.fn_legacy_to_staff_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_role     public."UserRole" := TG_ARGV[0]::public."UserRole";
  v_sub_city uuid;
  v_city     uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.staff_assignments WHERE profile_id = OLD.id AND role = v_role;
    RETURN NULL;
  END IF;

  v_sub_city := CASE v_role
    WHEN 'advisor' THEN to_jsonb(NEW) ->> 'assigned_sub_city_id'
    WHEN 'subcity_admin' THEN to_jsonb(NEW) ->> 'assigned_sub_city_id'
    WHEN 'local_broker' THEN to_jsonb(NEW) ->> 'primary_sub_city_id'
    ELSE NULL END::uuid;
  v_city := CASE
    WHEN v_sub_city IS NOT NULL THEN (SELECT sc.city_id FROM public.sub_cities sc WHERE sc.id = v_sub_city)
    ELSE (to_jsonb(NEW) ->> 'assigned_city_id')::uuid END;

  INSERT INTO public.staff_assignments (profile_id, role, city_id, sub_city_id, status, blocked_by_id, blocked_at, block_reason)
  VALUES (NEW.id, v_role, v_city, v_sub_city, NEW.assignment_status, NEW.blocked_by_id, NEW.blocked_at, NEW.block_reason)
  ON CONFLICT (profile_id, role) DO UPDATE
     SET city_id = EXCLUDED.city_id, sub_city_id = EXCLUDED.sub_city_id, status = EXCLUDED.status,
         blocked_by_id = EXCLUDED.blocked_by_id, blocked_at = EXCLUDED.blocked_at,
         block_reason = EXCLUDED.block_reason, updated_at = now()
   WHERE (staff_assignments.city_id, staff_assignments.sub_city_id, staff_assignments.status,
          staff_assignments.blocked_by_id, staff_assignments.blocked_at, staff_assignments.block_reason)
         IS DISTINCT FROM (EXCLUDED.city_id, EXCLUDED.sub_city_id, EXCLUDED.status,
                           EXCLUDED.blocked_by_id, EXCLUDED.blocked_at, EXCLUDED.block_reason);
  RETURN NULL;
END
$function$;

CREATE TRIGGER "trg_advisor_staff_assignment" AFTER INSERT OR DELETE OR UPDATE OF "assignment_status", "blocked_by_id", "blocked_at", "block_reason", "assigned_sub_city_id" ON "public"."advisor_profiles"
    FOR EACH ROW EXECUTE FUNCTION public.fn_legacy_to_staff_assignment('advisor');
CREATE TRIGGER "trg_subcity_admin_staff_assignment" AFTER INSERT OR DELETE OR UPDATE OF "assignment_status", "blocked_by_id", "blocked_at", "block_reason", "assigned_sub_city_id" ON "public"."subcity_admin_profiles"
    FOR EACH ROW EXECUTE FUNCTION public.fn_legacy_to_staff_assignment('subcity_admin');
CREATE TRIGGER "trg_city_admin_staff_assignment" AFTER INSERT OR DELETE OR UPDATE OF "assignment_status", "blocked_by_id", "blocked_at", "block_reason", "assigned_city_id" ON "public"."city_admin_profiles"
    FOR EACH ROW EXECUTE FUNCTION public.fn_legacy_to_staff_assignment('city_admin');
CREATE TRIGGER "trg_city_finance_staff_assignment" AFTER INSERT OR DELETE OR UPDATE OF "assignment_status", "blocked_by_id", "blocked_at", "block_reason", "assigned_city_id" ON "public"."city_finance_profiles"
    FOR EACH ROW EXECUTE FUNCTION public.fn_legacy_to_staff_assignment('city_finance');
CREATE TRIGGER "trg_local_broker_staff_assignment" AFTER INSERT OR DELETE OR UPDATE OF "assignment_status", "blocked_by_id", "blocked_at", "block_reason", "primary_sub_city_id" ON "public"."local_broker_profiles"
    FOR EACH ROW EXECUTE FUNCTION public.fn_legacy_to_staff_assignment('local_broker');

-- Sync: profiles (the auth-gate mirror, and intake agents) -> staff_assignments --

CREATE FUNCTION public.fn_profile_to_staff_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.role = 'intake_agent' THEN
    INSERT INTO public.staff_assignments (profile_id, role, status)
    VALUES (NEW.id, 'intake_agent', NEW.assignment_status)
    ON CONFLICT (profile_id, role) DO UPDATE SET status = EXCLUDED.status, updated_at = now()
     WHERE staff_assignments.status IS DISTINCT FROM EXCLUDED.status;
  ELSE
    -- A writer that only touched the mirror: carry it to the profile's primary-role row.
    UPDATE public.staff_assignments s SET status = NEW.assignment_status, updated_at = now()
     WHERE s.profile_id = NEW.id AND s.role = NEW.role AND s.status IS DISTINCT FROM NEW.assignment_status;
  END IF;
  RETURN NULL;
END
$function$;

CREATE TRIGGER "trg_profile_staff_assignment"
    AFTER INSERT OR UPDATE OF "assignment_status", "role" ON "public"."profiles"
    FOR EACH ROW WHEN (NEW."role" IN ('city_admin', 'city_finance', 'subcity_admin', 'local_broker', 'intake_agent', 'advisor'))
    EXECUTE FUNCTION public.fn_profile_to_staff_assignment();

-- RBAC ------------------------------------------------------------------------

DO $$
DECLARE
  f regprocedure;
  r text;
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  ALTER TABLE public.staff_assignments ENABLE ROW LEVEL SECURITY;
  IF has_owner THEN
    ALTER TABLE public.staff_assignments OWNER TO gezalink_owner;
  END IF;
  REVOKE ALL ON public.staff_assignments FROM PUBLIC;
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON public.staff_assignments FROM %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.staff_assignments TO service_role;
  END IF;

  FOR f IN
    SELECT p.oid::regprocedure FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname IN ('_staff_active', 'fn_staff_assignment_to_legacy', 'fn_legacy_to_staff_assignment', 'fn_profile_to_staff_assignment')
  LOOP
    IF has_owner THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO gezalink_owner', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END
$$;

-- Resolvers now read staff_assignments (full bodies; owner and grants kept) -------

-- _active_advisor
CREATE OR REPLACE FUNCTION public._active_advisor(p_profile uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
      JOIN public.advisor_profiles ap ON ap.id = p.id
     WHERE p.id = p_profile
       AND p.role = 'advisor'
       AND p.assignment_status = 'active'
       AND p.deleted_at IS NULL
       AND public._staff_active(ap.id, 'advisor'));
$function$;

-- _requirement_advisor_candidates
CREATE OR REPLACE FUNCTION public._requirement_advisor_candidates(p_requirement uuid)
 RETURNS TABLE(advisor_id uuid, advisor_tier integer, advisor_load integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_req record;
BEGIN
  SELECT r.id, r.customer_id, r.city_id, r.primary_sub_city_id INTO v_req
    FROM public.property_requirements r WHERE r.id = p_requirement;
  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'requirement_not_found' USING ERRCODE = 'P0002';
  END IF;

  RETURN QUERY
  WITH advisors AS (
    SELECT p.id, p.full_name, ap.assigned_sub_city_id, sc.city_id
      FROM public.profiles p
      JOIN public.advisor_profiles ap ON ap.id = p.id
      JOIN public.sub_cities sc ON sc.id = ap.assigned_sub_city_id
     WHERE p.role = 'advisor' AND p.assignment_status = 'active' AND p.deleted_at IS NULL
       AND public._staff_active(ap.id, 'advisor')
  ),
  candidates AS (
    SELECT a.id, 0 AS tier FROM advisors a
     WHERE EXISTS (SELECT 1 FROM public.property_requirements o
                    WHERE o.customer_id = v_req.customer_id AND o.id <> v_req.id
                      AND o.current_advisor_id = a.id
                      AND o.status IN ('new', 'qualifying', 'active', 'paused'))
    UNION ALL
    SELECT a.id, 1 FROM advisors a WHERE a.assigned_sub_city_id = v_req.primary_sub_city_id
    UNION ALL
    SELECT a.id, 2 FROM advisors a WHERE a.city_id = v_req.city_id
    UNION ALL
    SELECT a.id, 3 FROM advisors a
  ),
  loads AS (
    SELECT o.current_advisor_id AS id, count(*)::int AS n
      FROM public.property_requirements o
     WHERE o.status IN ('new', 'qualifying', 'active', 'paused') AND o.current_advisor_id IS NOT NULL
     GROUP BY o.current_advisor_id
  )
  SELECT c.id, min(c.tier)::int, coalesce(max(l.n), 0)::int
    FROM candidates c
    JOIN advisors a ON a.id = c.id
    LEFT JOIN loads l ON l.id = c.id
   GROUP BY c.id, a.full_name
   ORDER BY min(c.tier), coalesce(max(l.n), 0), a.full_name;
END
$function$;

-- _executor_candidates
CREATE OR REPLACE FUNCTION public._executor_candidates(p_requirement uuid, p_listing uuid)
 RETURNS TABLE(profile_id uuid, kind text, tier integer, is_default boolean, fallback_reason text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH lst AS (
    SELECT l.id, l.sub_city_id, sc.city_id, l.local_broker_id
      FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id
     WHERE l.id = p_listing
  ),
  req AS (
    SELECT r.current_advisor_id FROM public.property_requirements r WHERE r.id = p_requirement
  ),
  dflt AS (
    SELECT c.profile_id, c.fallback_reason FROM public._assignment_chain(p_listing) c
  ),
  pool AS (
    SELECT req.current_advisor_id AS profile_id, 'current_advisor'::text AS kind, 0 AS tier, NULL::timestamptz AS since
      FROM req WHERE public._active_advisor(req.current_advisor_id)
    UNION ALL
    SELECT lb.id, 'premium_broker', 1, lb.created_at
      FROM lst JOIN public.local_broker_profiles lb ON lb.id = lst.local_broker_id
     WHERE lb.tier = 'premium' AND public._staff_active(lb.id, 'local_broker') AND public._profile_active(lb.id)
    UNION ALL
    SELECT sa.id, 'subcity_admin', 2, sa.created_at
      FROM lst JOIN public.subcity_admin_profiles sa ON sa.assigned_sub_city_id = lst.sub_city_id
     WHERE public._staff_active(sa.id, 'subcity_admin') AND public._profile_active(sa.id)
    UNION ALL
    SELECT ca.id, 'city_admin', 3, ca.created_at
      FROM lst JOIN public.city_admin_profiles ca ON ca.assigned_city_id = lst.city_id
     WHERE public._staff_active(ca.id, 'city_admin') AND public._profile_active(ca.id)
    UNION ALL
    SELECT ap.id, 'cover_advisor', 4, ap.created_at
      FROM lst
      JOIN public.sub_cities asc_ ON asc_.city_id = lst.city_id
      JOIN public.advisor_profiles ap ON ap.assigned_sub_city_id = asc_.id
     WHERE public._active_advisor(ap.id)
  ),
  one_per_person AS (
    SELECT DISTINCT ON (pool.profile_id) pool.profile_id, pool.kind, pool.tier, pool.since
      FROM pool
     WHERE pool.profile_id IS NOT NULL
     ORDER BY pool.profile_id, pool.tier
  )
  SELECT o.profile_id, o.kind, o.tier,
         (d.profile_id IS NOT NULL) AS is_default,
         d.fallback_reason
    FROM one_per_person o
    LEFT JOIN dflt d ON d.profile_id = o.profile_id
   ORDER BY o.tier, o.since NULLS FIRST, o.profile_id;
$function$;

-- _assignment_chain
CREATE OR REPLACE FUNCTION public._assignment_chain(p_listing uuid)
 RETURNS TABLE(profile_id uuid, kind text, fallback_reason text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_listing  record;
  v_skip     text;
  v_broker   record;
  v_id       uuid;
  v_any      boolean;
BEGIN
  SELECT l.id, l.sub_city_id, sc.city_id, l.local_broker_id INTO v_listing
    FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id
   WHERE l.id = p_listing;
  IF v_listing.id IS NULL THEN
    RETURN;
  END IF;

  SELECT lb.id, lb.tier INTO v_broker
    FROM public.local_broker_profiles lb WHERE lb.id = v_listing.local_broker_id;
  IF v_broker.id IS NOT NULL AND v_broker.tier = 'premium' THEN
    IF public._staff_active(v_broker.id, 'local_broker') THEN
      RETURN QUERY SELECT v_broker.id, 'premium_broker'::text, NULL::text;
      RETURN;
    END IF;
    v_skip := 'Premium Broker blocked by City Admin';
  END IF;

  SELECT sa.id INTO v_id
    FROM public.subcity_admin_profiles sa
   WHERE sa.assigned_sub_city_id = v_listing.sub_city_id AND public._staff_active(sa.id, 'subcity_admin')
   ORDER BY sa.created_at ASC
   LIMIT 1;
  IF v_id IS NOT NULL THEN
    RETURN QUERY SELECT v_id, 'subcity_admin'::text, v_skip;
    RETURN;
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.subcity_admin_profiles sa
                  WHERE sa.assigned_sub_city_id = v_listing.sub_city_id) INTO v_any;
  IF v_any THEN
    v_skip := 'SubCity Admin blocked by City Admin';
  END IF;

  SELECT ca.id INTO v_id
    FROM public.city_admin_profiles ca
   WHERE ca.assigned_city_id = v_listing.city_id AND public._staff_active(ca.id, 'city_admin')
   ORDER BY ca.created_at ASC
   LIMIT 1;
  IF v_id IS NOT NULL THEN
    RETURN QUERY SELECT v_id, 'city_admin'::text, v_skip;
  END IF;
END
$function$;

-- _expire_stale_requirements
CREATE OR REPLACE FUNCTION public._expire_stale_requirements(p_active_days integer, p_abandon_days integer)
 RETURNS TABLE(requirement_id uuid, stage text, ok boolean, error text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r record;
  v_active_cut  timestamptz := now() - make_interval(days => greatest(p_active_days, 1));
  v_abandon_cut timestamptz := now() - make_interval(days => greatest(p_abandon_days, 1));
BEGIN
  FOR r IN
    SELECT pr.id, pr.status, pr.current_advisor_id, pr.primary_sub_city_id, pr.city_id,
           CASE WHEN pr.status IN ('active', 'paused') THEN 'active' ELSE 'intake' END AS stage
      FROM public.property_requirements pr
     WHERE (
             (pr.status IN ('active', 'paused') AND pr.last_activity_at < v_active_cut)
          OR (pr.status IN ('new', 'qualifying') AND pr.created_at < v_abandon_cut AND pr.last_activity_at < v_abandon_cut)
           )
       -- Anything in flight keeps it alive: an accepted offer is an arrangement
       -- about to become a deal, and a showing is a visit someone is attending.
       AND NOT EXISTS (SELECT 1 FROM public.offers o
                        WHERE o.requirement_id = pr.id
                          AND o.status IN ('draft', 'submitted', 'countered', 'accepted'))
       AND NOT EXISTS (SELECT 1 FROM public.showing_requests s
                        WHERE s.requirement_id = pr.id
                          AND s.status IN ('requested', 'confirmed', 'in_progress'))
     ORDER BY pr.last_activity_at
  LOOP
    BEGIN
      PERFORM public._transition_requirement(r.id, 'expired', NULL);

      IF r.current_advisor_id IS NOT NULL THEN
        INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
        VALUES (r.current_advisor_id, 'requirement_expired',
                jsonb_build_object('requirement_id', r.id, 'stage', r.stage),
                'Customer search expired',
                'A customer search with no activity was closed automatically. Reopen it from the customer''s page if they are still looking.',
                '/admin/requirements/' || r.id);
      ELSE
        -- No advisor yet: tell the intake desk for the requirement's place.
        INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
        SELECT p.id, 'requirement_expired',
               jsonb_build_object('requirement_id', r.id, 'stage', r.stage),
               'Intake request expired',
               'An intake request nobody picked up was closed automatically.',
               '/admin/requirements/' || r.id
          FROM public.subcity_admin_profiles sa
          JOIN public.profiles p ON p.id = sa.id
         WHERE sa.assigned_sub_city_id = r.primary_sub_city_id AND public._staff_active(sa.id, 'subcity_admin');
      END IF;

      requirement_id := r.id; stage := r.stage; ok := true; error := NULL;
      RETURN NEXT;
    EXCEPTION WHEN OTHERS THEN
      -- One bad row must not block the batch; the failure is reported to the caller.
      requirement_id := r.id; stage := r.stage; ok := false; error := SQLERRM;
      RETURN NEXT;
    END;
  END LOOP;
END
$function$;

-- close_broker_deal_v2
CREATE OR REPLACE FUNCTION public.close_broker_deal_v2(p_offer_id uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b              uuid := auth.uid();
  v_role         public."UserRole";
  v_is_premium   boolean;
  v_offer        record;
  v_listing      record;
  v_city_id      uuid;
  v_source       public."ListingSource";
  v_contract     public."ContractType";
  v_price_txt    text;
  v_price        numeric;
  v_closed_at    timestamptz := now();
  v_buyer_name   text := nullif(btrim(p_payload->>'buyer_name'), '');
  v_buyer_phone  text := nullif(btrim(p_payload->>'buyer_phone'), '');
  v_seller_name  text := nullif(btrim(p_payload->>'seller_name'), '');
  v_seller_phone text := nullif(btrim(p_payload->>'seller_phone'), '');
  v_pay_channel  text := nullif(p_payload->>'payment_channel', '');
  v_pay_acct_txt text := nullif(btrim(p_payload->>'payment_account_id'), '');
  v_pay_account_id uuid;
  v_expected_kind text;
  v_account      record;
  v_pay_ref      text := nullif(btrim(p_payload->>'payment_reference'), '');
  v_remarks      text := nullif(p_payload->>'remarks', '');
  v_code_serial  text := nullif(btrim(p_payload->>'agreement_code'), '');
  v_showing_txt  text := nullif(btrim(p_payload->>'showing_request_id'), '');
  v_showing_id   uuid;
  v_lease_start  timestamptz;
  v_lease_end    timestamptz;
  v_rule         record;
  v_total        numeric;
  v_new_status   public."ListingStatus";
  v_fomo_days    integer;
  v_doc_type     public."LegalDocumentType";
  v_doc          text;
  v_txn          uuid;
  v_fin          record;
  v_entered      record;
  v_bound_id     uuid;
  v_agreement    record;
  v_confirm_recipient uuid;
BEGIN
  IF b IS NULL OR NOT public._profile_active(b) THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = 'P0001';
  END IF;
  SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = b;
  v_is_premium := v_role = 'local_broker' AND EXISTS (
    SELECT 1 FROM public.local_broker_profiles lb WHERE lb.id = b AND lb.tier = 'premium');

  SELECT o.id, o.listing_id, o.status, o.backup_queued_at, o.current_amount, o.customer_id
    INTO v_offer FROM public.offers o WHERE o.id = p_offer_id;
  IF v_offer.id IS NULL THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- D10 / D4: the designated closer closes, whatever their role; a super_admin may
  -- close for support. An advisor or an unrelated broker is 'forbidden' whatever
  -- the offer's state, so the refusal leaks nothing about it.
  IF public._designated_closer(v_offer.listing_id) IS DISTINCT FROM b AND v_role IS DISTINCT FROM 'super_admin' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0003';
  END IF;

  IF v_offer.status IS DISTINCT FROM 'accepted' OR v_offer.backup_queued_at IS NOT NULL THEN
    RAISE EXCEPTION 'offer_not_accepted' USING ERRCODE = 'P0001';
  END IF;

  -- Accept a decimal string (or a JSON number) with at most 2 fraction digits,
  -- matching the Decimal(15,2) column: anything else is invalid_input, never a raw
  -- cast error and never a silent round.
  v_price_txt := nullif(btrim(p_payload->>'closing_price'), '');
  IF v_price_txt IS NULL OR v_price_txt !~ '^[0-9]+(\.[0-9]{1,2})?$' THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  v_price := v_price_txt::numeric;
  IF v_price <= 0 THEN RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001'; END IF;

  IF v_buyer_name IS NULL OR v_buyer_phone IS NULL OR v_seller_name IS NULL OR v_seller_phone IS NULL
     OR v_pay_channel IS NULL OR v_pay_ref IS NULL OR (p_payload->>'contract_type') IS NULL
     OR v_code_serial IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  v_contract := (p_payload->>'contract_type')::public."ContractType";

  -- Optional close date (the portal form's date picker). Not in the future.
  IF nullif(btrim(p_payload->>'closed_at'), '') IS NOT NULL THEN
    BEGIN
      v_closed_at := (p_payload->>'closed_at')::timestamptz;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
    END;
    IF v_closed_at > now() + interval '1 day' THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF v_pay_acct_txt IS NOT NULL THEN
    IF v_pay_acct_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
    END IF;
    v_pay_account_id := v_pay_acct_txt::uuid;
  END IF;

  IF v_showing_txt IS NOT NULL THEN
    IF v_showing_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
    END IF;
    v_showing_id := v_showing_txt::uuid;
  END IF;

  -- The listing row is locked so two closers on two accepted offers of one
  -- single-unit listing serialize here, and the second sees it already closed.
  SELECT l.id, l.sub_city_id, l.listing_source, l.purpose, l.title, l.status, l.deleted_at,
         sc.city_id AS city_id
    INTO v_listing
    FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id
   WHERE l.id = v_offer.listing_id
   FOR UPDATE OF l;
  IF v_listing.id IS NULL THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;

  -- One deal per offer. (Per listing it no longer is: a relisted listing can be
  -- dealt again.)
  IF EXISTS (SELECT 1 FROM public.listing_transactions t WHERE t.offer_id = p_offer_id) THEN
    RAISE EXCEPTION 'deal_exists' USING ERRCODE = 'P0004';
  END IF;

  -- A managed deal closes while the listing is active, under_offer (Tier 1) or
  -- reserved (Tier 2). Anything else (rented, sold, deleted, …) is a double
  -- submission or a withdrawn listing.
  IF v_listing.deleted_at IS NOT NULL
     OR v_listing.status NOT IN ('active', 'under_offer', 'reserved') THEN
    RAISE EXCEPTION 'listing_not_closeable' USING ERRCODE = 'P0001';
  END IF;

  IF v_showing_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.showing_requests s
        WHERE s.id = v_showing_id AND s.listing_id = v_listing.id AND s.status = 'completed') THEN
    RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_listing.purpose = 'rent'
     AND nullif(btrim(p_payload->>'lease_start'), '') IS NOT NULL
     AND nullif(btrim(p_payload->>'lease_end'), '') IS NOT NULL THEN
    BEGIN
      v_lease_start := (p_payload->>'lease_start')::timestamptz;
      v_lease_end   := (p_payload->>'lease_end')::timestamptz;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
    END;
    IF v_lease_end <= v_lease_start THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- D10: the agreement is the one for THIS offer, photographed. Whoever filled it.
  SELECT * INTO v_agreement FROM public.agreements a
   WHERE a.offer_id = p_offer_id AND a.status = 'photo_uploaded' AND a.transaction_id IS NULL
   ORDER BY a.created_at DESC LIMIT 1
   FOR UPDATE;
  IF v_agreement.id IS NULL THEN
    RAISE EXCEPTION 'agreement_not_ready' USING ERRCODE = 'P0001';
  END IF;

  -- The entered serial must be a live code before it is compared with anything.
  SELECT c.id, c.status, c.agreement_id INTO v_entered
    FROM public.agreement_codes c WHERE c.serial_number = v_code_serial FOR UPDATE;
  IF v_entered.id IS NULL THEN RAISE EXCEPTION 'unknown_code' USING ERRCODE = 'P0006'; END IF;
  IF v_entered.status = 'voided' THEN RAISE EXCEPTION 'code_voided' USING ERRCODE = 'P0007'; END IF;
  IF v_entered.status = 'consumed_on_deal' THEN RAISE EXCEPTION 'code_already_consumed' USING ERRCODE = 'P0008'; END IF;

  SELECT c.id INTO v_bound_id FROM public.agreement_codes c WHERE c.agreement_id = v_agreement.id;
  IF v_bound_id IS NULL THEN
    RAISE EXCEPTION 'code_not_bound' USING ERRCODE = 'P0001';
  ELSIF v_bound_id <> v_entered.id THEN
    RAISE EXCEPTION 'code_mismatch' USING ERRCODE = 'P0001';
  END IF;

  v_city_id := v_listing.city_id;
  v_source := v_listing.listing_source;

  -- The selected company payment account must be active, belong to THIS listing's
  -- city, and match the chosen channel (skipped for cash and the legacy
  -- telebirr / chapa values, which pre-date the account picker).
  IF v_pay_account_id IS NOT NULL THEN
    v_expected_kind := CASE v_pay_channel WHEN 'bank_transfer' THEN 'bank' WHEN 'wallet' THEN 'wallet' ELSE NULL END;
    SELECT * INTO v_account FROM public.company_payment_accounts
     WHERE id = v_pay_account_id AND is_active = true AND city_id = v_city_id;
    IF v_account.id IS NULL THEN RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001'; END IF;
    IF v_expected_kind IS NOT NULL AND v_account.kind::text <> v_expected_kind THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- The rule effective at the close date: the city's own, else the platform default.
  SELECT * INTO v_rule FROM public.commission_rules
   WHERE contract_type = v_contract AND listing_source = v_source AND city_id = v_city_id
     AND effective_from <= v_closed_at AND (effective_to IS NULL OR effective_to > v_closed_at)
   ORDER BY effective_from DESC LIMIT 1;
  IF v_rule.id IS NULL THEN
    SELECT * INTO v_rule FROM public.commission_rules
     WHERE contract_type = v_contract AND listing_source = v_source AND city_id IS NULL
       AND effective_from <= v_closed_at AND (effective_to IS NULL OR effective_to > v_closed_at)
     ORDER BY effective_from DESC LIMIT 1;
  END IF;
  IF v_rule.id IS NULL THEN RAISE EXCEPTION 'no_commission_rule' USING ERRCODE = 'P0005'; END IF;
  IF abs(v_rule.company_pct + v_rule.city_pct + v_rule.subcity_pct + v_rule.broker_pct - 1) > 0.0001 THEN
    RAISE EXCEPTION 'commission_split_invalid' USING ERRCODE = 'P0001';
  END IF;

  -- Frozen commission BASIS only. Deliberately no ledger, no payout, no rating bump:
  -- the portal's verifyDeal materializes all three.
  v_total := round(v_price * v_rule.total_commission_pct, 2);

  v_new_status := (CASE WHEN v_listing.purpose = 'rent' THEN 'rented' ELSE 'sold' END)::public."ListingStatus";
  v_fomo_days := coalesce(
    (SELECT fomo_duration_days FROM public.system_configuration ORDER BY created_at DESC LIMIT 1), 5);

  INSERT INTO public.listing_transactions (
    listing_id, closing_price, closed_at, executed_by_id, listing_source,
    contract_type, buyer_name, buyer_phone, seller_name, seller_phone,
    payment_channel, payment_account_id, payment_reference,
    remarks, total_commission, commission_rule_id, verification_status,
    offer_id, accepted_offer_amount, tenant_confirmation_status
  ) VALUES (
    v_listing.id, v_price, v_closed_at, b, v_source,
    v_contract, v_buyer_name, v_buyer_phone, v_seller_name, v_seller_phone,
    v_pay_channel::public."PaymentChannel", v_pay_account_id, v_pay_ref,
    v_remarks, v_total, v_rule.id, 'pending_financial_verification',
    v_offer.id, v_offer.current_amount,
    (CASE WHEN v_is_premium THEN 'pending' ELSE 'not_required' END)::public."TenantConfirmationStatus"
  ) RETURNING id INTO v_txn;

  PERFORM public._transition_agreement_code(v_bound_id, 'consumed_on_deal', 'bound_to_agreement');
  UPDATE public.agreement_codes SET consumed_at = now() WHERE id = v_bound_id;
  UPDATE public.agreements SET transaction_id = v_txn, updated_at = now() WHERE id = v_agreement.id;
  INSERT INTO public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
  VALUES (v_agreement.id, b, v_role, 'code_consumed', now());

  v_doc_type := (CASE WHEN v_contract = 'sale' THEN 'title_deed' ELSE 'lease_agreement' END)::public."LegalDocumentType";
  IF jsonb_typeof(p_payload->'documents') = 'array' THEN
    FOR v_doc IN SELECT jsonb_array_elements_text(p_payload->'documents') LOOP
      INSERT INTO public.legal_documents (doc_type, listing_id, storage_url, uploaded_by_id)
      VALUES (v_doc_type, v_listing.id, v_doc, b);
    END LOOP;
  END IF;

  -- FOMO close-out window: the closed listing stays public until expires_at, then
  -- the fomo-closeout cron makes it non-public.
  PERFORM public._transition_listing(v_listing.id, v_new_status);
  UPDATE public.listings
     SET is_public = true,
         expires_at = now() + make_interval(days => v_fomo_days), updated_at = now()
   WHERE id = v_listing.id;

  IF v_showing_id IS NOT NULL THEN
    UPDATE public.showing_requests SET listing_transaction_id = v_txn WHERE id = v_showing_id;
  END IF;

  IF v_lease_start IS NOT NULL THEN
    INSERT INTO public.lease_contracts (
      listing_id, closing_subcity_admin_id, lease_start, lease_end, renewal_due_at)
    VALUES (
      v_listing.id,
      (SELECT sa.id FROM public.subcity_admin_profiles sa WHERE sa.id = b),
      v_lease_start, v_lease_end, v_lease_end - interval '60 days');
  END IF;

  -- §10 tenant-confirmation prompt: only a premium-broker close needs it. A
  -- customer with no profile still holds the status; a City Admin variance
  -- approval is then required at verify.
  IF v_is_premium THEN
    v_confirm_recipient := (SELECT c.profile_id FROM public.customers c WHERE c.id = v_offer.customer_id);
    IF v_confirm_recipient IS NOT NULL THEN
      INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      VALUES (v_confirm_recipient, 'tenant_confirm_amount',
        jsonb_build_object('transaction_id', v_txn, 'listing_id', v_listing.id, 'amount', v_price),
        'Confirm your agreed amount',
        'Please confirm the agreed amount for "' || v_listing.title || '" is ' || v_price::text || ' ETB.',
        '/offers/' || v_offer.id::text);
    END IF;
  END IF;

  FOR v_fin IN
    SELECT id FROM public.city_finance_profiles
     WHERE assigned_city_id = v_city_id AND public._staff_active(id, 'city_finance')
  LOOP
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_fin.id, 'deal_pending_verification',
      jsonb_build_object('transaction_id', v_txn),
      'Deal awaiting financial verification',
      'A deal closed for ETB ' || v_price::text || ' is pending your verification.',
      '/admin/finance/verifications');
  END LOOP;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value, note)
  VALUES ('listing_closeout_committed', 'listing_transaction', v_txn, b,
    jsonb_build_object('listing_id', v_listing.id, 'offer_id', v_offer.id, 'closing_price', v_price,
      'listing_source', v_source, 'new_status', v_new_status,
      'commission_rule_id', v_rule.id, 'total_commission', v_total,
      'agreement_id', v_agreement.id, 'agreement_code', v_code_serial,
      'accepted_offer_amount', v_offer.current_amount,
      'payment_account_id', v_pay_account_id,
      'agreement_filled_by_id', v_agreement.filled_by_id,
      'showing_request_id', v_showing_id,
      'lease_created', v_lease_start IS NOT NULL),
    'Deal closed by ' || v_role::text || '. Price: ETB ' || v_price::text);

  RETURN jsonb_build_object(
    'transaction_id', v_txn,
    'tenant_confirmation_required', v_is_premium);
END
$function$;
