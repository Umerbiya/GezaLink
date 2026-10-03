-- Workflow rewrite, Phase 2.6: showings
-- (docs/new/implementation_plan/stage-2.md §Phase 2.6).
--
-- Execution is an assignment, not a role (D6): every physical-workflow RPC now
-- authorizes through _require_showing_executor (auth.uid() must BE the showing's
-- executor, assigned_rep_id) instead of _require_scheduler + an
-- "assigned_rep_id = b OR assigned_broker_id = b" predicate. super_admin is no
-- longer an implicit executor.
--
-- Rewritten (same signatures, so CREATE OR REPLACE keeps every grant):
--   start_broker_showing / verify_broker_showing_code / complete_broker_showing
--   reschedule_broker_showing / get_broker_showing / notify_overdue_showings
--   cancel_showing / confirm_showing / get_my_appointments        (customer side)
--   list_broker_slots / block_broker_slot / unblock_broker_slot   (gate only)
-- Added (service_role only, like every `_*` core function):
--   _reschedule_showing   the one slot-move implementation, called by the broker
--                         RPC and by the portal's booker-side reschedule
--   _cancel_showing       the one cancellation implementation (customer RPC,
--                         portal staff cancel, owner-cancelled outcome, bypass)
-- Dropped: request_showing (D2), _can_reschedule (its only caller was
-- reschedule_broker_showing). _require_scheduler STAYS: agreement RPCs still
-- call it until Phase 2.8 (stage-2.md §Phase 2.6 says "deleted at the end of
-- Stage 2").
--
-- Expand phase: showing_requests carries BOTH status columns until Stage 5.3.
-- Writers move status_v2 through _transition_showing and keep the legacy
-- `status` / `outcome` in step in the same statement, because the old readers
-- (list_broker_slots, the portal's showing screens, get_my_appointments for the
-- mobile apps) still read them. Nothing here writes `leads`, and nothing here
-- writes property_requirements.
--
-- Legacy status for each v2 outcome:
--   confirmed     -> scheduled      in_progress -> in_progress
--   completed     -> completed      no_show     -> completed (outcome tenant_did_not_attend)
--   cancelled     -> cancelled      cancelled(bypassed) -> bypassed

-- ===========================================================================
-- _cancel_showing — the single cancellation path
-- ===========================================================================

CREATE FUNCTION public._cancel_showing(
  p_showing uuid,
  p_reason  public."ShowingCancelReason",
  p_actor   uuid,
  p_note    text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_s       record;
  v_title   text;
  v_advisor uuid;
BEGIN
  SELECT s.id, s.status_v2, s.listing_id, s.client_id, s.assigned_rep_id, s.requirement_id
    INTO v_s FROM public.showing_requests s WHERE s.id = p_showing FOR UPDATE;
  IF v_s.id IS NULL THEN
    RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_s.status_v2 IS NULL OR v_s.status_v2 NOT IN ('requested', 'confirmed', 'in_progress') THEN
    RAISE EXCEPTION 'showing_not_cancellable' USING ERRCODE = 'P0001',
      DETAIL = format('showing %s is %s', p_showing, coalesce(v_s.status_v2::text, 'unmapped'));
  END IF;

  -- Also deletes the calendar slot (_transition_showing, cancelled / no_show).
  PERFORM public._transition_showing(p_showing, 'cancelled', p_actor, p_reason);
  UPDATE public.showing_requests
     SET status      = CASE WHEN p_reason = 'bypassed' THEN 'bypassed' ELSE 'cancelled' END::public."ShowingStatus",
         updated_at  = now(),
         last_client_interaction_at = CASE WHEN p_reason = 'customer_cancelled' THEN now()
                                           ELSE last_client_interaction_at END
   WHERE id = p_showing;

  IF p_reason = 'owner_cancelled' THEN
    UPDATE public.listings SET last_verified_at = NULL WHERE id = v_s.listing_id;
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('status_change', 'showing_request', p_showing, p_actor,
          jsonb_build_object('status_v2', v_s.status_v2),
          jsonb_build_object('status_v2', 'cancelled', 'cancel_reason', p_reason),
          coalesce(nullif(btrim(p_note), ''), 'Showing cancelled (' || p_reason || ')'));

  SELECT l.title INTO v_title FROM public.listings l WHERE l.id = v_s.listing_id;
  SELECT r.current_advisor_id INTO v_advisor
    FROM public.property_requirements r WHERE r.id = v_s.requirement_id;

  -- The executor and the requirement's advisor hear about it unless they did it.
  IF v_s.assigned_rep_id IS NOT NULL AND v_s.assigned_rep_id IS DISTINCT FROM p_actor THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_s.assigned_rep_id, 'showing_cancelled', jsonb_build_object('showing_id', p_showing, 'reason', p_reason),
            'Showing cancelled',
            'The showing of "' || coalesce(v_title, 'a property') || '" was cancelled.', NULL);
  END IF;
  IF v_advisor IS NOT NULL AND v_advisor IS DISTINCT FROM p_actor
     AND v_advisor IS DISTINCT FROM v_s.assigned_rep_id THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_advisor, 'showing_cancelled', jsonb_build_object('showing_id', p_showing, 'reason', p_reason),
            'Showing cancelled',
            'A showing of "' || coalesce(v_title, 'a property') || '" for your customer was cancelled ('
              || replace(p_reason::text, '_', ' ') || ').', NULL);
  END IF;
  -- The customer, when someone else cancelled.
  IF p_reason <> 'customer_cancelled' AND v_s.client_id IS DISTINCT FROM p_actor THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_s.client_id, 'showing_cancelled', jsonb_build_object('showing_id', p_showing, 'reason', p_reason),
            'Showing cancelled',
            'Your showing of "' || coalesce(v_title, 'the property') || '" was cancelled. Your advisor will be in touch.',
            '/applications');
  END IF;
END
$$;

-- ===========================================================================
-- _reschedule_showing — the single slot-move path
-- ===========================================================================

CREATE FUNCTION public._reschedule_showing(
  p_showing uuid,
  p_start   timestamptz,
  p_actor   uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_s       record;
  v_slot    record;
  v_end     timestamptz;
  v_title   text;
  v_advisor uuid;
BEGIN
  IF p_start IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  SELECT s.id, s.status, s.status_v2, s.listing_id, s.client_id, s.assigned_rep_id, s.requirement_id,
         s.scheduled_at, s.code_verified_at
    INTO v_s FROM public.showing_requests s WHERE s.id = p_showing FOR UPDATE;
  IF v_s.id IS NULL THEN
    RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF coalesce(v_s.status_v2::text, 'requested') NOT IN ('requested', 'confirmed')
     OR v_s.status::text IN ('in_progress', 'completed', 'cancelled', 'bypassed')
     OR v_s.code_verified_at IS NOT NULL THEN
    RAISE EXCEPTION 'already_started' USING ERRCODE = 'P0001', DETAIL = format('showing %s', p_showing);
  END IF;
  IF v_s.assigned_rep_id IS NULL THEN
    RAISE EXCEPTION 'executor_required' USING ERRCODE = 'P0001';
  END IF;

  SELECT cs.id, cs.start_at, cs.end_at INTO v_slot
    FROM public.calendar_slots cs WHERE cs.showing_request_id = p_showing FOR UPDATE;
  v_end := p_start + coalesce(v_slot.end_at - v_slot.start_at, interval '3 hours');
  BEGIN
    IF v_slot.id IS NOT NULL THEN
      UPDATE public.calendar_slots SET start_at = p_start, end_at = v_end, updated_at = now() WHERE id = v_slot.id;
    ELSE
      INSERT INTO public.calendar_slots (owner_id, slot_type, start_at, end_at, showing_request_id)
      VALUES (v_s.assigned_rep_id, 'showing_scheduled', p_start, v_end, p_showing);
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'slot_taken' USING ERRCODE = 'P0003';
  END;

  UPDATE public.showing_requests
     SET scheduled_at = p_start, last_client_interaction_at = now(), updated_at = now()
   WHERE id = p_showing;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('status_change', 'showing_request', p_showing, p_actor,
          jsonb_build_object('scheduled_at', v_s.scheduled_at),
          jsonb_build_object('scheduled_at', p_start),
          'Showing rescheduled');

  SELECT l.title INTO v_title FROM public.listings l WHERE l.id = v_s.listing_id;
  SELECT r.current_advisor_id INTO v_advisor
    FROM public.property_requirements r WHERE r.id = v_s.requirement_id;

  IF v_s.client_id IS DISTINCT FROM p_actor THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_s.client_id, 'showing_rescheduled', jsonb_build_object('showing_id', p_showing),
            'Showing rescheduled',
            'Your showing for ' || coalesce(v_title, 'the property') || ' has been moved to '
              || to_char(p_start, 'Mon DD, HH24:MI') || '.', NULL);
  END IF;
  -- The conductor hears about a move someone else made; so does the advisor.
  IF v_s.assigned_rep_id IS DISTINCT FROM p_actor THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_s.assigned_rep_id, 'showing_rescheduled_rep', jsonb_build_object('showing_id', p_showing),
            'Showing rescheduled',
            'The showing for "' || coalesce(v_title, 'the property') || '" was moved to '
              || to_char(p_start, 'Mon DD, HH24:MI') || '.', NULL);
  END IF;
  IF v_advisor IS NOT NULL AND v_advisor IS DISTINCT FROM p_actor
     AND v_advisor IS DISTINCT FROM v_s.assigned_rep_id THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_advisor, 'showing_rescheduled_rep', jsonb_build_object('showing_id', p_showing),
            'Showing rescheduled',
            'A showing of "' || coalesce(v_title, 'a property') || '" for your customer was moved to '
              || to_char(p_start, 'Mon DD, HH24:MI') || '.', NULL);
  END IF;
END
$$;

-- ===========================================================================
-- Executor RPCs (partner-app and portal share these)
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.start_broker_showing(p_showing_id uuid, p_lat numeric, p_lng numeric)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  b            uuid := public._require_showing_executor(p_showing_id);
  v_sr         record;
  v_dist       numeric := NULL;
  v_suspicious boolean := true;   -- an unverifiable location is suspicious
  v_started    timestamptz;
  v_code       text;
  v_title      text;
BEGIN
  SELECT sr.id, sr.status, sr.status_v2, sr.started_at, sr.start_lat, sr.client_id, sr.verification_code,
         l.lat AS list_lat, l.lng AS list_lng, l.title AS list_title
    INTO v_sr
    FROM public.showing_requests sr
    JOIN public.listings l ON l.id = sr.listing_id
   WHERE sr.id = p_showing_id;
  IF v_sr.id IS NULL THEN
    RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_sr.status_v2 IN ('completed', 'cancelled', 'no_show') OR v_sr.status::text IN ('completed', 'cancelled', 'bypassed') THEN
    RAISE EXCEPTION 'already_finished' USING ERRCODE = 'P0001';
  END IF;
  -- Idempotent: a repeat tap must not overwrite the recorded start time / GPS / flag.
  IF v_sr.status_v2 = 'in_progress' THEN
    RETURN jsonb_build_object('started_at', v_sr.started_at, 'located', (v_sr.start_lat IS NOT NULL), 'fresh', false);
  END IF;

  -- Soft geofence (~300 m). Missing GPS or missing listing coordinates stays flagged.
  IF p_lat IS NOT NULL AND p_lng IS NOT NULL AND v_sr.list_lat IS NOT NULL AND v_sr.list_lng IS NOT NULL THEN
    v_dist := 2 * 6371000 * asin(sqrt(
      power(sin(radians(v_sr.list_lat - p_lat) / 2), 2) +
      cos(radians(p_lat)) * cos(radians(v_sr.list_lat)) *
      power(sin(radians(v_sr.list_lng - p_lng) / 2), 2)));
    v_suspicious := v_dist > 300;
  END IF;

  v_started := now();
  -- A showing booked before Phase 2.6 may still be `requested`; the legal path
  -- to in_progress goes through confirmed.
  IF v_sr.status_v2 = 'requested' THEN
    PERFORM public._transition_showing(p_showing_id, 'confirmed', b);
  END IF;
  -- Stamps executed_by_id = the executor (_transition_showing).
  PERFORM public._transition_showing(p_showing_id, 'in_progress', b);
  UPDATE public.showing_requests
     SET status = 'in_progress', started_at = v_started, start_lat = p_lat, start_lng = p_lng,
         is_suspicious_location = v_suspicious, updated_at = now()
   WHERE id = p_showing_id
   RETURNING verification_code INTO v_code;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
  VALUES ('showing_started', 'showing_request', p_showing_id, b,
          jsonb_build_object('status', 'in_progress', 'started_at', v_started, 'lat', p_lat, 'lng', p_lng,
                             'distance_m', round(v_dist), 'location_verified', NOT v_suspicious));

  v_title := v_sr.list_title;
  IF v_sr.client_id IS NOT NULL THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_sr.client_id, 'showing_started',
            jsonb_build_object('showing_id', p_showing_id, 'code', coalesce(v_code, '')),
            'Your representative has arrived',
            'Your Gezalink representative is at "' || coalesce(v_title, 'the property') || '". '
              || CASE WHEN v_code IS NOT NULL THEN 'Show them your code: ' || v_code || '.'
                      ELSE 'Have your showing code ready.' END,
            '/applications');
  END IF;

  RETURN jsonb_build_object('started_at', v_started, 'located', (p_lat IS NOT NULL),
                            'location_verified', NOT v_suspicious, 'fresh', true);
END
$$;

CREATE OR REPLACE FUNCTION public.verify_broker_showing_code(p_showing_id uuid, p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  b    uuid := public._require_showing_executor(p_showing_id);
  v_sr record;
BEGIN
  SELECT id, status_v2, verification_code, code_verified_at INTO v_sr
    FROM public.showing_requests WHERE id = p_showing_id;
  IF v_sr.id IS NULL THEN RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_sr.code_verified_at IS NOT NULL THEN RETURN jsonb_build_object('verified', true); END IF;
  IF v_sr.status_v2 IS DISTINCT FROM 'in_progress' THEN RAISE EXCEPTION 'not_started' USING ERRCODE = 'P0001'; END IF;
  IF v_sr.verification_code IS NULL THEN RAISE EXCEPTION 'no_code' USING ERRCODE = 'P0001'; END IF;
  IF v_sr.verification_code <> regexp_replace(coalesce(p_code, ''), '\s', '', 'g') THEN
    RAISE EXCEPTION 'code_mismatch' USING ERRCODE = 'P0003';
  END IF;

  UPDATE public.showing_requests
     SET client_confirmed = true, code_verified_at = now(),
         last_client_interaction_at = now(), updated_at = now()
   WHERE id = p_showing_id;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
  VALUES ('showing_verified', 'showing_request', p_showing_id, b, jsonb_build_object('code_verified', true));

  RETURN jsonb_build_object('verified', true);
END
$$;

CREATE OR REPLACE FUNCTION public.complete_broker_showing(p_showing_id uuid, p_outcome text, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  b         uuid := public._require_showing_executor(p_showing_id);
  v_sr      record;
  v_advisor uuid;
  v_title   text;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN
     ('interested', 'not_interested', 'needs_follow_up', 'owner_cancelled', 'tenant_did_not_attend') THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO v_sr FROM public.showing_requests WHERE id = p_showing_id;
  IF v_sr.id IS NULL THEN RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_sr.status_v2 IS DISTINCT FROM 'in_progress' THEN RAISE EXCEPTION 'not_started' USING ERRCODE = 'P0001'; END IF;

  -- Attendance rule: a no-show is only valid when the code was never verified,
  -- any other outcome requires a verified code, and a no-show needs a reason.
  IF p_outcome = 'tenant_did_not_attend' AND v_sr.code_verified_at IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  IF p_outcome <> 'tenant_did_not_attend' AND v_sr.code_verified_at IS NULL THEN
    RAISE EXCEPTION 'code_required' USING ERRCODE = 'P0003';
  END IF;
  IF p_outcome = 'tenant_did_not_attend' AND coalesce(btrim(p_note), '') = '' THEN
    RAISE EXCEPTION 'reason_required' USING ERRCODE = 'P0003';
  END IF;

  IF p_outcome = 'owner_cancelled' THEN
    -- cancelled(owner_cancelled) + slot delete + listings.last_verified_at = NULL
    PERFORM public._cancel_showing(p_showing_id, 'owner_cancelled', b, p_note);
  ELSIF p_outcome = 'tenant_did_not_attend' THEN
    PERFORM public._transition_showing(p_showing_id, 'no_show', b);
  ELSE
    PERFORM public._transition_showing(p_showing_id, 'completed', b);
  END IF;

  UPDATE public.showing_requests
     SET status      = CASE WHEN p_outcome = 'owner_cancelled' THEN 'cancelled' ELSE 'completed' END::public."ShowingStatus",
         outcome     = p_outcome::public."ShowingOutcome",
         outcome_v2  = CASE WHEN p_outcome IN ('interested', 'not_interested', 'needs_follow_up')
                            THEN p_outcome::public."ShowingOutcomeV2" END,
         tenant_note = coalesce(p_note, tenant_note),
         updated_at  = now()
   WHERE id = p_showing_id;

  -- The verdict lands on the shortlist row only. NEVER on the requirement
  -- (stage-2.md §2.6: showing outcomes never change requirement status).
  IF v_sr.requirement_id IS NOT NULL AND p_outcome IN ('interested', 'not_interested') THEN
    UPDATE public.requirement_listings
       SET status = CASE p_outcome WHEN 'interested' THEN 'interested' ELSE 'rejected' END::public."RequirementListingStatus"
     WHERE requirement_id = v_sr.requirement_id AND listing_id = v_sr.listing_id;
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('showing_completed', 'showing_request', p_showing_id, b,
          jsonb_build_object('status', v_sr.status),
          jsonb_build_object('outcome', p_outcome, 'executed_by_id', coalesce(v_sr.executed_by_id, b)),
          p_note);

  SELECT r.current_advisor_id INTO v_advisor
    FROM public.property_requirements r WHERE r.id = v_sr.requirement_id;
  SELECT l.title INTO v_title FROM public.listings l WHERE l.id = v_sr.listing_id;

  -- Tell the requirement's CURRENT advisor, unless they ran it themselves (an
  -- owner-cancelled outcome already notified them through _cancel_showing).
  -- Replaces the broadcast to every call-center agent in the city.
  IF v_advisor IS NOT NULL AND v_advisor IS DISTINCT FROM b AND p_outcome <> 'owner_cancelled' THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_advisor, 'showing_outcome',
            jsonb_build_object('showing_id', p_showing_id, 'outcome', p_outcome, 'requirement_id', v_sr.requirement_id),
            'Showing outcome recorded',
            'The showing of "' || coalesce(v_title, 'a property') || '" was marked "'
              || replace(p_outcome, '_', ' ') || '".', NULL);
  END IF;

  IF p_outcome = 'needs_follow_up' AND v_sr.requirement_id IS NOT NULL AND v_advisor IS NOT NULL THEN
    INSERT INTO public.follow_ups (customer_id, requirement_id, reason, due_at, notes, assigned_to_id, created_by_id)
    VALUES (v_sr.customer_id, v_sr.requirement_id, 'internal_follow_up', now() + interval '24 hours',
            coalesce(nullif(btrim(p_note), ''), 'Showing of "' || coalesce(v_title, 'a property') || '" needs a follow-up'),
            v_advisor, b);
  END IF;

  RETURN jsonb_build_object('ok', true, 'outcome', p_outcome);
END
$$;

CREATE OR REPLACE FUNCTION public.reschedule_broker_showing(p_showing_id uuid, p_date date, p_slot_index integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  b uuid := public._require_showing_executor(p_showing_id);
  s timestamptz;
  e timestamptz;
BEGIN
  SELECT start_at, end_at INTO s, e FROM public._slot_bounds(p_date, p_slot_index);
  PERFORM public._reschedule_showing(p_showing_id, s, b);
  RETURN jsonb_build_object('ok', true);
END
$$;

CREATE OR REPLACE FUNCTION public.get_broker_showing(p_showing_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  b uuid := public._require_showing_executor(p_showing_id);
  v jsonb;
BEGIN
  SELECT jsonb_build_object(
    'id', sr.id, 'status', sr.status, 'outcome', sr.outcome,
    'status_v2', sr.status_v2, 'outcome_v2', sr.outcome_v2,
    'started_at', sr.started_at, 'code_verified', (sr.code_verified_at IS NOT NULL),
    'scheduled_at', sr.scheduled_at,
    'lead_id', sr.lead_id,
    'lead_ref', CASE WHEN ld.id IS NOT NULL
      THEN 'LD-' || to_char(ld.created_at, 'YYYY') || '-' || lpad((abs(hashtext(ld.id::text)) % 100000)::text, 5, '0') END,
    'listing_id', l.id, 'property_title', l.title,
    'requirement_id', sr.requirement_id,
    -- First name only. The phone is released after the OTP handshake and not
    -- before: the anti-leakage rule is unchanged.
    'customer_first_name', split_part(coalesce(c.full_name, cp.full_name, ''), ' ', 1),
    'tenant_name', split_part(coalesce(c.full_name, cp.full_name, ''), ' ', 1),
    'tenant_phone', CASE WHEN sr.code_verified_at IS NOT NULL
      THEN coalesce((SELECT cc.value FROM public.customer_contacts cc
                      WHERE cc.customer_id = sr.customer_id AND cc.kind = 'phone'
                      ORDER BY cc.is_primary DESC, cc.created_at LIMIT 1), cp.phone_number) END,
    -- For coordination. Omitted when the executor IS the advisor.
    'advisor', CASE WHEN r.current_advisor_id IS NOT NULL AND r.current_advisor_id <> b
      THEN jsonb_build_object('id', ap.id, 'name', ap.full_name, 'phone', ap.phone_number) END,
    'requirement', CASE WHEN r.id IS NOT NULL
      THEN jsonb_build_object('occupants', r.occupant_count, 'move_in_from', r.move_in_from, 'move_in_to', r.move_in_to) END
  ) INTO v
  FROM public.showing_requests sr
  LEFT JOIN public.leads ld ON ld.id = sr.lead_id
  LEFT JOIN public.listings l ON l.id = sr.listing_id
  LEFT JOIN public.profiles cp ON cp.id = sr.client_id
  LEFT JOIN public.customers c ON c.id = sr.customer_id
  LEFT JOIN public.property_requirements r ON r.id = sr.requirement_id
  LEFT JOIN public.profiles ap ON ap.id = r.current_advisor_id
  WHERE sr.id = p_showing_id;
  IF v IS NULL THEN RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN v;
END
$$;

CREATE OR REPLACE FUNCTION public.notify_overdue_showings()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  -- Executor field: any executing role, keyed on the caller's own calendar.
  b       uuid := auth.uid();
  v_rec   record;
  v_count int := 0;
BEGIN
  IF b IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.profiles p
        WHERE p.id = b AND p.role IN ('advisor', 'local_broker', 'subcity_admin', 'city_admin')
          AND p.assignment_status = 'active' AND p.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'not_executor' USING ERRCODE = 'P0001';
  END IF;

  FOR v_rec IN
    SELECT sr.id AS showing_id, l.title AS listing_title, l.sub_city_id, sc.city_id
      FROM public.calendar_slots cs
      JOIN public.showing_requests sr ON sr.id = cs.showing_request_id
      JOIN public.listings l ON l.id = sr.listing_id
      JOIN public.sub_cities sc ON sc.id = l.sub_city_id
     WHERE cs.owner_id = b
       AND cs.slot_type = 'showing_scheduled'
       AND sr.assigned_rep_id = b
       AND sr.status_v2 IN ('requested', 'confirmed')   -- not yet started
       AND cs.end_at < now()
       AND NOT EXISTS (
         SELECT 1 FROM public.in_app_notifications n
          WHERE n.recipient_id = b AND n.template_id = 'showing_overdue'
            AND (n.payload->>'showing_id')::uuid = sr.id
            AND n.created_at > now() - interval '8 hours')
  LOOP
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (b, 'showing_overdue', jsonb_build_object('showing_id', v_rec.showing_id),
            'Showing time passed',
            'Your showing for ' || coalesce(v_rec.listing_title, 'the property')
              || ' was not started on time. Please reschedule or start now if the customer is present.', NULL);
    v_count := v_count + 1;

    -- City admins of the listing's city (deduped per showing).
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    SELECT cap.id, 'showing_overdue', jsonb_build_object('showing_id', v_rec.showing_id, 'rep_id', b),
           'Showing not started on time',
           'A scheduled showing for ' || coalesce(v_rec.listing_title, 'a property') || ' was not started on time.', NULL
      FROM public.city_admin_profiles cap
     WHERE cap.assigned_city_id = v_rec.city_id AND cap.id <> b
       AND NOT EXISTS (
         SELECT 1 FROM public.in_app_notifications n2
          WHERE n2.recipient_id = cap.id AND n2.template_id = 'showing_overdue'
            AND (n2.payload->>'showing_id')::uuid = v_rec.showing_id
            AND n2.created_at > now() - interval '8 hours');

    -- Intake agents of the city (deduped per showing).
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    SELECT cca.profile_id, 'showing_overdue', jsonb_build_object('showing_id', v_rec.showing_id, 'rep_id', b),
           'Showing not started on time',
           'A scheduled showing for ' || coalesce(v_rec.listing_title, 'a property') || ' was not started on time.', NULL
      FROM public.call_center_assignments cca
     WHERE cca.city_id = v_rec.city_id
       AND NOT EXISTS (
         SELECT 1 FROM public.in_app_notifications n3
          WHERE n3.recipient_id = cca.profile_id AND n3.template_id = 'showing_overdue'
            AND (n3.payload->>'showing_id')::uuid = v_rec.showing_id
            AND n3.created_at > now() - interval '8 hours');
  END LOOP;

  RETURN jsonb_build_object('notified', v_count);
END
$$;

-- ===========================================================================
-- Customer RPCs — authorized through _actor_customer() and showing.customer_id
-- ===========================================================================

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

-- ===========================================================================
-- Broker calendar — _require_broker (partner-app only). Advisors and admins
-- manage their calendars through the portal's calendar-slots actions.
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.list_broker_slots(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker();
begin
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', cs.id, 'slot_index', public._slot_index(cs.start_at),
      'slot_type', case
        when cs.slot_type = 'showing_scheduled' and sr.status = 'completed' then 'completed'
        else cs.slot_type::text end,
      'start_at', cs.start_at, 'end_at', cs.end_at, 'note', cs.note,
      'showing_request_id', cs.showing_request_id,
      'showing_status', sr.status, 'showing_outcome', sr.outcome,
      'lead_ref', case when ld.id is not null
        then 'LD-' || to_char(ld.created_at,'YYYY') || '-' || lpad((abs(hashtext(ld.id::text)) % 100000)::text,5,'0') end,
      'listing_id', l.id, 'property_title', l.title,
      'tenant_name', coalesce(ld.prospect_name, cp.full_name),
      'tenant_phone', coalesce(ld.prospect_contact, cp.phone_number)
    )), '[]'::jsonb)
    from public.calendar_slots cs
    left join public.showing_requests sr on sr.id = cs.showing_request_id
    left join public.leads ld on ld.id = sr.lead_id
    left join public.listings l on l.id = sr.listing_id
    left join public.profiles cp on cp.id = sr.client_id
    where cs.owner_id = b
      and cs.start_at >= p_from::timestamptz
      and cs.start_at < (p_to + 1)::timestamptz
  );
end $function$
;

CREATE OR REPLACE FUNCTION public.block_broker_slot(p_date date, p_slot_index integer, p_type text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  b uuid := public._require_broker();
  s timestamptz; e timestamptz; v_id uuid;
begin
  if p_type not in ('personal_time','company_activity') then raise exception 'invalid_input' using errcode='P0001'; end if;
  select start_at, end_at into s, e from public._slot_bounds(p_date, p_slot_index);

  if exists (
    select 1 from public.calendar_slots
     where owner_id = b and start_at = s and slot_type = 'showing_scheduled'
  ) then raise exception 'slot_taken' using errcode='P0002'; end if;

  delete from public.calendar_slots
   where owner_id = b and start_at = s and slot_type in ('personal_time','company_activity');

  insert into public.calendar_slots (owner_id, slot_type, start_at, end_at, updated_at)
  values (b, p_type::public."CalendarSlotType", s, e, now())
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end $function$
;

CREATE OR REPLACE FUNCTION public.unblock_broker_slot(p_slot_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker();
begin
  delete from public.calendar_slots
   where id = p_slot_id and owner_id = b and slot_type in ('personal_time','company_activity');
  if not found then raise exception 'not_found' using errcode='P0002'; end if;
  return jsonb_build_object('ok', true);
end $function$
;

-- ===========================================================================
-- Removals (D2)
-- ===========================================================================

DROP FUNCTION IF EXISTS public.request_showing(uuid, date);
DROP FUNCTION IF EXISTS public._can_reschedule(uuid);

-- ===========================================================================
-- RBAC — the two new core functions are service_role only (Phase 1.7 posture)
-- ===========================================================================

REVOKE ALL ON FUNCTION public._cancel_showing(uuid, public."ShowingCancelReason", uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._reschedule_showing(uuid, timestamptz, uuid) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner') THEN
    ALTER FUNCTION public._cancel_showing(uuid, public."ShowingCancelReason", uuid, text) OWNER TO gezalink_owner;
    ALTER FUNCTION public._reschedule_showing(uuid, timestamptz, uuid) OWNER TO gezalink_owner;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public._cancel_showing(uuid, public."ShowingCancelReason", uuid, text) TO service_role;
    GRANT EXECUTE ON FUNCTION public._reschedule_showing(uuid, timestamptz, uuid) TO service_role;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public._cancel_showing(uuid, public."ShowingCancelReason", uuid, text) FROM anon;
    REVOKE ALL ON FUNCTION public._reschedule_showing(uuid, timestamptz, uuid) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public._cancel_showing(uuid, public."ShowingCancelReason", uuid, text) FROM authenticated;
    REVOKE ALL ON FUNCTION public._reschedule_showing(uuid, timestamptz, uuid) FROM authenticated;
  END IF;
END
$$;

DO $$
BEGIN
  IF to_regproc('public.request_showing') IS NOT NULL OR to_regproc('public._can_reschedule') IS NOT NULL THEN
    RAISE EXCEPTION 'phase 2.6: request_showing / _can_reschedule should be gone';
  END IF;
  IF to_regproc('public._cancel_showing') IS NULL OR to_regproc('public._reschedule_showing') IS NULL THEN
    RAISE EXCEPTION 'phase 2.6: expected both showing core functions';
  END IF;
END
$$;
