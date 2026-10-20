-- Oct-19 plan P2.4 step 4 (docs/oct_19/implementation_plan.md): drop the legacy copies of staff
-- assignment status, now that staff_assignments (20261020140000) is the one source and every reader
-- and writer in the tree has moved to it.
--
-- Dropped from advisor_profiles, subcity_admin_profiles, city_admin_profiles, city_finance_profiles
-- and local_broker_profiles:
--   assignment_status, blocked_by_id (and its FK), blocked_at, block_reason
-- and from subcity_admin_profiles additionally blocked_from_showings (a boolean nothing wrote after
-- assignment_status replaced it).
--
-- KEPT, deliberately:
--   * profiles.assignment_status: the auth-gate projection the session claims, the revocation
--     deny-list and the portal middleware read. It is derived from the profile's PRIMARY-role
--     staff_assignments row by trg_staff_assignment_to_profile below, and by nothing else.
--   * the per-role is_active flags: still a live product toggle (broker Active/Inactive in the portal,
--     "selectable rep" pickers, get_broker_context for the mobile app), not a copy of assignment status.
--     Whether to fold them into staff_assignments is an open product question, not part of this drop.
--
-- The compatibility triggers from 20261020140000 are replaced by two much smaller ones:
--   * per-role table -> staff_assignments: creation, geography changes and deletion only
--     (provisioning code inserts the per-role row; the assignment row follows). Status is never copied.
--   * staff_assignments -> profiles.assignment_status, and the reverse for a writer that touches only
--     the mirror (IS DISTINCT FROM guards, so the two settle in one hop).

-- 1. Retire the status-copying triggers and their functions -----------------------------------------

DROP TRIGGER IF EXISTS "trg_advisor_staff_assignment"       ON "public"."advisor_profiles";
DROP TRIGGER IF EXISTS "trg_subcity_admin_staff_assignment" ON "public"."subcity_admin_profiles";
DROP TRIGGER IF EXISTS "trg_city_admin_staff_assignment"    ON "public"."city_admin_profiles";
DROP TRIGGER IF EXISTS "trg_city_finance_staff_assignment"  ON "public"."city_finance_profiles";
DROP TRIGGER IF EXISTS "trg_local_broker_staff_assignment"  ON "public"."local_broker_profiles";
DROP TRIGGER IF EXISTS "trg_staff_assignment_to_legacy"     ON "public"."staff_assignments";
DROP FUNCTION IF EXISTS public.fn_legacy_to_staff_assignment();
DROP FUNCTION IF EXISTS public.fn_staff_assignment_to_legacy();

-- 2. Drop the columns -------------------------------------------------------------------------------

ALTER TABLE "public"."advisor_profiles"
  DROP COLUMN "assignment_status", DROP COLUMN "blocked_by_id", DROP COLUMN "blocked_at", DROP COLUMN "block_reason";
ALTER TABLE "public"."subcity_admin_profiles"
  DROP COLUMN "assignment_status", DROP COLUMN "blocked_by_id", DROP COLUMN "blocked_at", DROP COLUMN "block_reason",
  DROP COLUMN "blocked_from_showings";
ALTER TABLE "public"."city_admin_profiles"
  DROP COLUMN "assignment_status", DROP COLUMN "blocked_by_id", DROP COLUMN "blocked_at", DROP COLUMN "block_reason";
ALTER TABLE "public"."city_finance_profiles"
  DROP COLUMN "assignment_status", DROP COLUMN "blocked_by_id", DROP COLUMN "blocked_at", DROP COLUMN "block_reason";
ALTER TABLE "public"."local_broker_profiles"
  DROP COLUMN "assignment_status", DROP COLUMN "blocked_by_id", DROP COLUMN "blocked_at", DROP COLUMN "block_reason";

-- 3. What replaces the copies ---------------------------------------------------------------------------

-- Per-role table -> staff_assignments: the assignment row exists exactly while the per-role row does,
-- and follows its geography. A new row takes the profile mirror's status; an existing row's status is never touched.
CREATE FUNCTION public.fn_per_role_to_staff_assignment()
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

  -- A new assignment starts at the status of the profile it belongs to (the mirror), so
  -- provisioning a per-role row for an already-blocked profile does not silently unblock it.
  INSERT INTO public.staff_assignments (profile_id, role, city_id, sub_city_id, status)
  VALUES (NEW.id, v_role, v_city, v_sub_city,
          coalesce((SELECT p.assignment_status FROM public.profiles p WHERE p.id = NEW.id), 'active'))
  ON CONFLICT (profile_id, role) DO UPDATE
     SET city_id = EXCLUDED.city_id, sub_city_id = EXCLUDED.sub_city_id, updated_at = now()
   WHERE (staff_assignments.city_id, staff_assignments.sub_city_id)
         IS DISTINCT FROM (EXCLUDED.city_id, EXCLUDED.sub_city_id);
  RETURN NULL;
END
$function$;

CREATE TRIGGER "trg_advisor_staff_assignment" AFTER INSERT OR DELETE OR UPDATE OF "assigned_sub_city_id" ON "public"."advisor_profiles"
    FOR EACH ROW EXECUTE FUNCTION public.fn_per_role_to_staff_assignment('advisor');
CREATE TRIGGER "trg_subcity_admin_staff_assignment" AFTER INSERT OR DELETE OR UPDATE OF "assigned_sub_city_id" ON "public"."subcity_admin_profiles"
    FOR EACH ROW EXECUTE FUNCTION public.fn_per_role_to_staff_assignment('subcity_admin');
CREATE TRIGGER "trg_city_admin_staff_assignment" AFTER INSERT OR DELETE OR UPDATE OF "assigned_city_id" ON "public"."city_admin_profiles"
    FOR EACH ROW EXECUTE FUNCTION public.fn_per_role_to_staff_assignment('city_admin');
CREATE TRIGGER "trg_city_finance_staff_assignment" AFTER INSERT OR DELETE OR UPDATE OF "assigned_city_id" ON "public"."city_finance_profiles"
    FOR EACH ROW EXECUTE FUNCTION public.fn_per_role_to_staff_assignment('city_finance');
CREATE TRIGGER "trg_local_broker_staff_assignment" AFTER INSERT OR DELETE OR UPDATE OF "primary_sub_city_id" ON "public"."local_broker_profiles"
    FOR EACH ROW EXECUTE FUNCTION public.fn_per_role_to_staff_assignment('local_broker');

-- staff_assignments -> the profiles.assignment_status auth-gate projection (primary role only).
CREATE FUNCTION public.fn_staff_assignment_to_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.profiles p SET assignment_status = NEW.status
   WHERE p.id = NEW.profile_id AND p.role = NEW.role AND p.assignment_status IS DISTINCT FROM NEW.status;
  RETURN NULL;
END
$function$;

CREATE TRIGGER "trg_staff_assignment_to_profile"
    AFTER INSERT OR UPDATE OF "status" ON "public"."staff_assignments"
    FOR EACH ROW EXECUTE FUNCTION public.fn_staff_assignment_to_profile();

DO $$
DECLARE
  f regprocedure;
  r text;
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname IN ('fn_per_role_to_staff_assignment', 'fn_staff_assignment_to_profile')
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
