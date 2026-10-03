-- Showings, customer side
-- (Phase 2.6 of docs/new/implementation_plan/stage-2.md; mirrors Prisma migration
-- 20261003140000_workflow_showings).
--
-- This is the MARKETPLACE-CALLABLE half only. `cancel_showing` calls `_cancel_showing`
-- (a service_role-only core function created by the Prisma migration), so apply the
-- Prisma migration first.
--
-- What marketplace-app sees change (SIGNATURES UNCHANGED):
--   * cancel_showing / confirm_showing — authorized through `_actor_customer()` and
--       the showing's `customer_id` instead of `client_id = auth.uid()`. Cancel goes
--       through the one SQL cancellation path, records `cancel_reason =
--       'customer_cancelled'`, and is refused once the visit is `in_progress`
--       (`showing_not_cancellable`). `not_found` / `not_authenticated`-style strings
--       unchanged except a guest now gets `unauthenticated` from `_actor_customer()`.
--   * get_my_appointments — keyed by the customer; every row keeps its keys and gains
--       `status_v2`, `cancel_reason`, `advisor` ({name, phone}) and `executor_name`.
--       `status` is still the legacy value, kept in step until Stage 5.3.
--   * request_showing — DROPPED (decision D2: no direct-tier self-booking; it was the
--       last caller of the old dispatch pipeline). `src/services/api/showings-repo.ts`
--       still references it and the route stays in apps/api's http-map.ts until Phase
--       2.10 / Stage 4.1 remove them; until then it answers with "function does not
--       exist". No shipped screen offers it for a managed listing, which is the only
--       kind the platform books.
--
begin;

CREATE OR REPLACE FUNCTION public.cancel_showing(p_showing_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer uuid := public._actor_customer();
  v_status   public."ShowingStatusV2";
BEGIN
  SELECT s.status_v2 INTO v_status FROM public.showing_requests s
   WHERE s.id = p_showing_id AND s.customer_id = v_customer FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002'; END IF;
  -- Only before the visit starts.
  IF v_status IS NULL OR v_status NOT IN ('requested', 'confirmed') THEN
    RAISE EXCEPTION 'showing_not_cancellable' USING ERRCODE = 'P0001';
  END IF;
  PERFORM public._cancel_showing(p_showing_id, 'customer_cancelled', auth.uid());
  RETURN jsonb_build_object('ok', true);
END
$$;

CREATE OR REPLACE FUNCTION public.confirm_showing(p_showing_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer uuid := public._actor_customer();
  v_rows     integer;
BEGIN
  UPDATE public.showing_requests
     SET client_confirmed = true, last_client_interaction_at = now(), updated_at = now()
   WHERE id = p_showing_id AND customer_id = v_customer;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN jsonb_build_object('ok', true);
END
$$;

CREATE OR REPLACE FUNCTION public.get_my_appointments()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer uuid := public._actor_customer();
  v_result   jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(app_row ORDER BY scheduled_at DESC NULLS LAST), '[]'::jsonb)
    INTO v_result
  FROM (
    SELECT
      s.scheduled_at,
      jsonb_build_object(
        'server_id', s.id,
        'status', s.status,
        'status_v2', s.status_v2,
        'cancel_reason', s.cancel_reason,
        'client_confirmed', s.client_confirmed,
        'owner_confirmed', s.owner_confirmed,
        'scheduled_at', s.scheduled_at,
        'listing_id', l.id,
        'listing_title', l.title,
        'subcity', sc.name,
        'city', c.name,
        'price', l.price,
        'purpose', l.purpose,
        'cover_image', (
          SELECT m.storage_url FROM public.listing_media m
           WHERE m.listing_id = l.id ORDER BY m.is_primary DESC, m.created_at ASC LIMIT 1),
        'advisor', CASE WHEN adv.id IS NOT NULL
          THEN jsonb_build_object('name', adv.full_name, 'phone', adv.phone_number) END,
        'executor_name', ex.full_name
      ) AS app_row
    FROM public.showing_requests s
    JOIN public.listings l ON l.id = s.listing_id
    JOIN public.sub_cities sc ON sc.id = l.sub_city_id
    JOIN public.cities c ON c.id = sc.city_id
    LEFT JOIN public.property_requirements r ON r.id = s.requirement_id
    LEFT JOIN public.profiles adv ON adv.id = r.current_advisor_id
    LEFT JOIN public.profiles ex ON ex.id = s.assigned_rep_id
    WHERE s.customer_id = v_customer
  ) t;
  RETURN v_result;
END
$$;

DROP FUNCTION IF EXISTS public.request_showing(uuid, date);

commit;
