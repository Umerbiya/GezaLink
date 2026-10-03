-- ---------------------------------------------------------------------------
-- Phase 2.9 — lifecycle cascades and crons (docs/new/implementation_plan/stage-2.md).
--
--   _listing_unavailable_cascade   what a listing leaving the market does to the work on it
--   trg_listing_unavailable_cascade  fires it from every path that moves listings.status
--   _expire_stale_requirements     the requirement-expiry cron's body
--   system_configuration.requirement_expiry_days / intake_abandon_days
--   property_requirements realtime trigger (topic requirements:<advisor id>)
--
-- The requirement terminal cascade (the first table of §2.9) already lives in
-- _transition_requirement / _requirement_terminal_cascade from Phase 1.7; this phase
-- adds its tests, not a second copy.
--
-- -------------------------------------------------------------------------
-- Deviation 1: the listing cascade is a trigger, not a call in listings.ts.
-- -------------------------------------------------------------------------
-- §2.9 says "in listings.ts lifecycle transitions … and cron/listing-lifecycle.ts".
-- listings.status is written by TS actions, by two crons, by SECURITY DEFINER RPCs
-- (respond_offer, report_fall_through, resolve ghost-off-platform) and by
-- availability reports. A call placed in each is one forgotten path away from a
-- shortlist that still offers a property that is gone — the failure the old code had
-- three of. An AFTER UPDATE OF status trigger is the single place that is true for
-- all of them, and it is the same shape as 1.6's guards. It fires only on the
-- EDGE (outside the set -> inside it), so a repeated UPDATE is a no-op, and it is
-- skipped while gezalink.backfill = 'on' (Phase 1.8 re-creates history; each child
-- row gets its own mapped state there).
--
-- Only OPEN offers are rejected (draft/submitted/countered). An accepted offer is an
-- arrangement, not an open question: it is closed by deal close or fall-through, and
-- a listing that goes `closed` because its deal closed must not unwind that deal.
--
-- -------------------------------------------------------------------------
-- Deviation 2: intake abandonment reads created_at AND last_activity_at.
-- -------------------------------------------------------------------------
-- §2.9 says new/qualifying requirements "older than intake_abandon_days". A brief an
-- intake agent touched yesterday is not abandoned just because it was opened 15 days
-- ago, so both must be past the cutoff. A requirement nobody touched satisfies both,
-- which is the case the rule exists for.
--
-- -------------------------------------------------------------------------
-- Deviation 2b: two new edges in workflow_transitions.
-- -------------------------------------------------------------------------
-- Stage 1.6's requirement table has no way out of new/qualifying except `active` or
-- `cancelled`, so §2.9's "new/qualifying older than intake_abandon_days -> expired"
-- was unreachable: _transition_requirement raised illegal_transition on it. The
-- two edges are added here (reference data, not code), and stage-1.md's table and
-- transition-guards.db.test.ts's SPEC are updated in the same change.
--
-- -------------------------------------------------------------------------
-- Deviation 3: realtime replaces the leads trigger instead of adding to it.
-- -------------------------------------------------------------------------
-- 20260929120000 notified `leads:<assigned_subcity_admin_id>`. Nothing writes leads
-- any more, so that trigger is dropped here and `requirements:<current_advisor_id>`
-- takes its place (fires on INSERT, and on UPDATE of current_advisor_id / status).
-- A requirement reassigned away also notifies the previous advisor, so their list
-- drops it without a reload.
-- ---------------------------------------------------------------------------

ALTER TABLE "public"."system_configuration"
  ADD COLUMN IF NOT EXISTS "requirement_expiry_days" integer NOT NULL DEFAULT 60,
  ADD COLUMN IF NOT EXISTS "intake_abandon_days"     integer NOT NULL DEFAULT 14;

INSERT INTO public.workflow_transitions (entity, from_status, to_status) VALUES
  ('requirement', 'new',        'expired'),
  ('requirement', 'qualifying', 'expired')
ON CONFLICT DO NOTHING;

-- ===========================================================================
-- Listing-unavailable cascade
-- ===========================================================================

CREATE FUNCTION public._listing_unavailable_cascade(p_listing uuid, p_actor uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r       record;
  v_title text;
  v_reqs  uuid[] := ARRAY[]::uuid[];
BEGIN
  SELECT l.title INTO v_title FROM public.listings l WHERE l.id = p_listing;

  -- Shortlist rows -> unavailable. A customer's own `rejected` is a fact about the
  -- customer's taste and stays.
  FOR r IN
    UPDATE public.requirement_listings rl
       SET status = 'unavailable', updated_at = now()
     WHERE rl.listing_id = p_listing AND rl.status IN ('suggested', 'interested')
    RETURNING rl.requirement_id
  LOOP
    v_reqs := v_reqs || r.requirement_id;
  END LOOP;

  -- Open offers -> rejected(listing_unavailable).
  FOR r IN
    SELECT o.id, o.requirement_id
      FROM public.offers o
     WHERE o.listing_id = p_listing AND o.status_v2 IN ('draft', 'submitted', 'countered')
     ORDER BY o.created_at
  LOOP
    PERFORM public._transition_offer(r.id, 'rejected', p_actor, 'listing_unavailable');
    IF r.requirement_id IS NOT NULL THEN
      v_reqs := v_reqs || r.requirement_id;
    END IF;
  END LOOP;

  -- Unstarted showings -> cancelled(listing_unavailable); the slot is released by
  -- _transition_showing. An in-progress visit is left to finish: the executor is
  -- standing in the property, and completing it is how the outcome gets recorded.
  FOR r IN
    SELECT s.id, s.requirement_id
      FROM public.showing_requests s
     WHERE s.listing_id = p_listing AND s.status_v2 IN ('requested', 'confirmed')
     ORDER BY s.created_at
  LOOP
    PERFORM public._transition_showing(r.id, 'cancelled', p_actor, 'listing_unavailable');
    IF r.requirement_id IS NOT NULL THEN
      v_reqs := v_reqs || r.requirement_id;
    END IF;
  END LOOP;

  -- Tell each affected LIVE requirement's advisor, once. The requirement itself is
  -- never moved: "the property disappears" is an edge case of a request, not its end.
  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  SELECT pr.current_advisor_id, 'listing_unavailable_advisor',
         jsonb_build_object('listing_id', p_listing, 'requirement_id', pr.id),
         'Property no longer available',
         '"' || coalesce(v_title, 'A property') || '" is no longer available. Offers and showings on it were closed; the customer''s search is still open.',
         '/admin/requirements/' || pr.id
    FROM public.property_requirements pr
   WHERE pr.id = ANY (v_reqs)
     AND pr.current_advisor_id IS NOT NULL
     AND pr.status IN ('new', 'qualifying', 'active', 'paused');
END
$$;

CREATE FUNCTION public.fn_listing_unavailable_cascade()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_set public."ListingStatus"[] := ARRAY['unavailable', 'closed', 'temporarily_closed',
                                          'sold_outside_platform', 'rented_outside_platform', 'expired']::public."ListingStatus"[];
BEGIN
  IF coalesce(current_setting('gezalink.backfill', true), '') = 'on' THEN
    RETURN NULL;
  END IF;
  IF NEW.status = ANY (v_set) AND NOT (OLD.status = ANY (v_set)) THEN
    PERFORM public._listing_unavailable_cascade(
      NEW.id, (nullif(coalesce(current_setting('request.jwt.claims', true), ''), '')::jsonb ->> 'sub')::uuid);
  END IF;
  RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS trg_listing_unavailable_cascade ON public.listings;
CREATE TRIGGER trg_listing_unavailable_cascade
AFTER UPDATE OF status ON public.listings
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION public.fn_listing_unavailable_cascade();

-- ===========================================================================
-- requirement-expiry
-- ===========================================================================

CREATE FUNCTION public._expire_stale_requirements(p_active_days integer, p_abandon_days integer)
RETURNS TABLE (requirement_id uuid, stage text, ok boolean, error text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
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
                          AND o.status_v2 IN ('draft', 'submitted', 'countered', 'accepted'))
       AND NOT EXISTS (SELECT 1 FROM public.showing_requests s
                        WHERE s.requirement_id = pr.id
                          AND s.status_v2 IN ('requested', 'confirmed', 'in_progress'))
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
         WHERE sa.assigned_sub_city_id = r.primary_sub_city_id AND sa.assignment_status = 'active';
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
$$;

-- ===========================================================================
-- Realtime: requirements:<advisor id> replaces leads:<sub-city admin id>
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.fn_notify_requirement_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.current_advisor_id IS NOT NULL THEN
    PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'requirements:' || NEW.current_advisor_id)::text);
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.current_advisor_id IS NOT NULL
     AND OLD.current_advisor_id IS DISTINCT FROM NEW.current_advisor_id THEN
    PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'requirements:' || OLD.current_advisor_id)::text);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_requirement_change ON public.property_requirements;
CREATE TRIGGER trg_notify_requirement_change
AFTER INSERT OR UPDATE OF current_advisor_id, status ON public.property_requirements
FOR EACH ROW EXECUTE FUNCTION public.fn_notify_requirement_change();

DROP TRIGGER IF EXISTS trg_notify_lead_change ON public.leads;
DROP FUNCTION IF EXISTS public.fn_notify_lead_change();

-- ===========================================================================
-- Grants: the two cascade/cron functions are service_role only
-- ===========================================================================

DO $$
DECLARE
  f regprocedure;
  r text;
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname IN ('_listing_unavailable_cascade', '_expire_stale_requirements')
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

DO $$
BEGIN
  IF to_regproc('public._listing_unavailable_cascade') IS NULL
     OR to_regproc('public._expire_stale_requirements') IS NULL THEN
    RAISE EXCEPTION 'phase 2.9: expected the listing cascade and the requirement-expiry function';
  END IF;
END
$$;
