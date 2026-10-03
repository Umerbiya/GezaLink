-- Showing execution is an assignment, not a role
-- (Phase 2.6 of docs/new/implementation_plan/stage-2.md; mirrors Prisma migration
-- 20261003140000_workflow_showings).
--
-- This is the PARTNER-CALLABLE half only. The Prisma migration also creates
-- `_cancel_showing` and `_reschedule_showing` (service_role-only core functions,
-- like every other `_*` function — Phase 1.7) which the functions below CALL, so
-- apply the Prisma migration first; the Phase 1.7 core (`_require_showing_executor`,
-- `_transition_showing`, `_assign_showing_executor`) is a prerequisite as well.
--
-- What partner-app sees change (SIGNATURES UNCHANGED, so installed builds keep working):
--   * start_broker_showing / verify_broker_showing_code / complete_broker_showing /
--     reschedule_broker_showing / get_broker_showing
--       Authorized by `_require_showing_executor(p_showing_id)`: the caller must BE
--       the showing's assigned executor (an advisor, premium broker, SubCity Admin
--       or City Admin — whichever was chosen at booking). It replaces
--       `_require_scheduler()` plus the `assigned_rep_id = b OR assigned_broker_id = b`
--       predicate. super_admin is not an implicit executor (`not_executor`). Both
--       status columns move in step (status_v2 through `_transition_showing`).
--   * complete_broker_showing — outcome strings unchanged. Writes NO requirement
--       status and NO lead; `interested` / `not_interested` set the shortlist row,
--       `needs_follow_up` creates a 24-hour follow-up for the requirement's advisor,
--       and the requirement's current advisor is notified (unless they ran it)
--       instead of every call-center agent in the city. Error strings unchanged:
--       `invalid_input`, `showing_not_found`, `not_started`, `code_required`,
--       `reason_required`.
--   * reschedule_broker_showing — any executor may move the showing in their own
--       calendar; the old premium-only `_can_reschedule` (`not_premium`) is DROPPED.
--   * get_broker_showing — adds `customer_first_name`, the advisor (name + phone,
--       omitted when the caller IS the advisor) and the requirement summary. The
--       customer's PHONE is withheld until the OTP is verified; `tenant_name` is now
--       the first name. Keeps `lead_id` / `lead_ref` (legacy) until Stage 5.3.
--   * notify_overdue_showings — any executing role, keyed on the caller's own calendar.
--   * list_broker_slots / block_broker_slot / unblock_broker_slot — gated by
--       `_require_broker()` (partner-app brokers only); advisors and admins manage
--       their calendars through the portal.
--
-- New error code partner-app copy maps should learn: `not_executor` (also raised by
-- the five executor functions above), `already_started` (reschedule after the start).
-- `_require_scheduler` is NOT dropped here: the agreement RPCs still call it until Phase 2.8.

begin;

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

DROP FUNCTION IF EXISTS public._can_reschedule(uuid);

commit;
