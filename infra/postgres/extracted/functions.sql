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
$function$
;

CREATE OR REPLACE FUNCTION public._actor_customer()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid      uuid := auth.uid();
  v_customer uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid) THEN
    RAISE EXCEPTION 'not_a_customer' USING ERRCODE = 'P0001';
  END IF;
  v_customer := public._link_customer_profile(v_uid);
  IF v_customer IS NULL THEN
    RAISE EXCEPTION 'not_a_customer' USING ERRCODE = 'P0001';
  END IF;
  RETURN v_customer;
END
$function$
;

CREATE OR REPLACE FUNCTION public._agreement_capturers(p_offer uuid)
 RETURNS TABLE(profile_id uuid, basis text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_o record;
BEGIN
  SELECT o.id, o.status, o.backup_queued_at, o.requirement_id, o.listing_id INTO v_o
    FROM public.offers o WHERE o.id = p_offer;
  IF v_o.id IS NULL THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_o.status IS DISTINCT FROM 'accepted' OR v_o.backup_queued_at IS NOT NULL THEN
    RAISE EXCEPTION 'offer_not_accepted' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY
  SELECT DISTINCT x.profile_id, x.basis
    FROM (
      SELECT r.current_advisor_id AS profile_id, 'advisor'::text AS basis
        FROM public.property_requirements r WHERE r.id = v_o.requirement_id
      UNION ALL
      SELECT s.executed_by_id, 'showing_executor'
        FROM public.showing_requests s
       WHERE s.requirement_id = v_o.requirement_id AND s.listing_id = v_o.listing_id
         AND s.status = 'completed' AND s.executed_by_id IS NOT NULL
      UNION ALL
      SELECT public._designated_closer(v_o.listing_id), 'closer'
    ) x
    JOIN public.profiles p ON p.id = x.profile_id
   WHERE p.assignment_status = 'active'
     AND p.deleted_at IS NULL
     AND p.role NOT IN ('super_admin', 'intake_agent')
   ORDER BY x.basis, x.profile_id;
END
$function$
;

CREATE OR REPLACE FUNCTION public._apply_offer_response(p_offer uuid, p_role "OfferActorRole", p_action text, p_amount numeric, p_actor uuid, p_agent uuid DEFAULT NULL::uuid, p_call_record uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_o            record;
  v_awaited      public."OfferActorRole";
  v_new          public."OfferStatus";
  v_reason       public."OfferCloseReason";
  v_recipient    uuid;
  v_event_actor  uuid;
  v_name         text;
  v_rounds       integer;
  v_max_rounds   constant integer := public._cfg('offer_counter_cap')::int;
BEGIN
  SELECT o.id, o.listing_id, o.status, o.customer_id,
         c.profile_id AS customer_profile,
         l.price, l.is_single_unit, coalesce(l.local_broker_id, l.owner_id) AS responder
    INTO v_o
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    LEFT JOIN public.customers c ON c.id = o.customer_id
   WHERE o.id = p_offer
     FOR UPDATE OF o;
  IF v_o.id IS NULL THEN RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002'; END IF;

  IF v_o.status IS NULL OR v_o.status NOT IN ('draft', 'submitted', 'countered') THEN
    RAISE EXCEPTION 'offer_closed' USING ERRCODE = 'P0001';
  END IF;
  IF v_o.status = 'draft' THEN
    RAISE EXCEPTION 'not_your_turn' USING ERRCODE = 'P0001';
  END IF;

  v_awaited := CASE v_o.status WHEN 'submitted' THEN 'property'::public."OfferActorRole"
                                  ELSE 'customer'::public."OfferActorRole" END;
  IF p_role <> v_awaited THEN RAISE EXCEPTION 'not_your_turn' USING ERRCODE = 'P0001'; END IF;

  v_recipient := CASE WHEN p_role = 'customer' THEN v_o.responder
                      ELSE v_o.customer_profile END;
  -- On behalf, the thread reads as the represented party acted ("tagged
  -- on-behalf"), not as the staff member.
  v_event_actor := CASE WHEN p_agent IS NULL THEN p_actor
                        WHEN p_role = 'customer' THEN v_o.customer_profile
                        ELSE v_o.responder END;

  IF p_action = 'counter' THEN
    IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'invalid_amount' USING ERRCODE = 'P0001'; END IF;
    IF p_amount < v_o.price * 0.5 THEN RAISE EXCEPTION 'offer_too_low' USING ERRCODE = 'P0001'; END IF;
    IF p_amount > v_o.price * 5 THEN RAISE EXCEPTION 'invalid_amount' USING ERRCODE = 'P0001'; END IF;
    SELECT count(*) INTO v_rounds FROM public.offer_events WHERE offer_id = p_offer AND type = 'counter';
    IF v_rounds >= v_max_rounds THEN RAISE EXCEPTION 'counter_limit_reached' USING ERRCODE = 'P0001'; END IF;

    -- A counter hands the move to the other side.
    v_new := CASE WHEN p_role = 'customer' THEN 'submitted' ELSE 'countered' END;
    UPDATE public.offers
       SET current_amount = p_amount, last_actor_role = p_role, ghost_at = NULL, updated_at = now()
     WHERE id = p_offer;
    PERFORM public._transition_offer(p_offer, v_new, p_actor);

  ELSIF p_action = 'accept' THEN
    -- Tier 1: accepting neither auto-declines rivals nor hard-locks the listing.
    -- Rivals negotiate in parallel until a tenant signs (Phase 2.8).
    v_new := 'accepted';
    UPDATE public.offers
       SET last_actor_role = p_role, is_single_unit = v_o.is_single_unit, ghost_at = NULL, updated_at = now()
     WHERE id = p_offer;
    PERFORM public._transition_offer(p_offer, v_new, p_actor);
    IF v_o.is_single_unit THEN
      PERFORM public._transition_listing(v_o.listing_id, 'under_offer', 'active');
    END IF;

  ELSIF p_action = 'decline' THEN
    v_new := 'rejected';
    v_reason := CASE WHEN p_role = 'property' THEN 'rejected_by_property' ELSE 'rejected_by_customer' END;
    UPDATE public.offers
       SET last_actor_role = p_role, ghost_at = NULL, updated_at = now()
     WHERE id = p_offer;
    PERFORM public._transition_offer(p_offer, v_new, p_actor, v_reason);

  ELSE
    RAISE EXCEPTION 'invalid_action' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type, amount, actor_type, on_behalf_agent_id, call_record_id)
  VALUES (p_offer, v_event_actor, p_role, p_action::public."OfferEventType",
          CASE WHEN p_action = 'counter' THEN p_amount END,
          CASE WHEN p_agent IS NULL THEN 'self' ELSE 'on_behalf' END::public."OfferActorType",
          p_agent, p_call_record);

  SELECT full_name INTO v_name FROM public.profiles WHERE id = v_event_actor;
  IF v_recipient IS NOT NULL THEN
  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  VALUES (
    v_recipient, 'offer_' || p_action,
    jsonb_build_object('offer_id', p_offer, 'listing_id', v_o.listing_id, 'amount', p_amount),
    CASE p_action WHEN 'accept' THEN 'Offer accepted' WHEN 'decline' THEN 'Offer declined' ELSE 'New counter-offer' END,
    CASE p_action
      WHEN 'counter' THEN coalesce(v_name, 'The other party') || ' countered at ' || to_char(p_amount, 'FM999,999,999') || ' ETB'
      WHEN 'accept'  THEN coalesce(v_name, 'The other party') || ' accepted the offer'
      ELSE                coalesce(v_name, 'The other party') || ' declined the offer'
    END,
    '/offers/' || p_offer);
  END IF;

  -- The advisor follows the negotiation; the actor and the notified party are skipped.
  PERFORM public._notify_offer_advisor(
    p_offer, 'offer_' || p_action || '_advisor',
    CASE p_action WHEN 'accept' THEN 'Offer accepted' WHEN 'decline' THEN 'Offer declined' ELSE 'New counter-offer' END,
    'An offer on your customer''s requirement was ' || CASE p_action WHEN 'counter' THEN 'countered' WHEN 'accept' THEN 'accepted' ELSE 'declined' END || '.',
    ARRAY[p_actor, p_agent, v_recipient]);

  RETURN jsonb_build_object(
    'state', v_new::text,
    'recipient_id', v_recipient);
END
$function$
;

CREATE OR REPLACE FUNCTION public._assert_listing_withdrawable(p_listing uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM public.listings l WHERE l.id = p_listing AND l.status = 'reserved')
     OR EXISTS (SELECT 1 FROM public.listing_transactions t
                 WHERE t.listing_id = p_listing
                   AND t.verification_status IN ('pending_financial_verification', 'correction_requested')) THEN
    RAISE EXCEPTION 'listing_has_live_deal' USING ERRCODE = 'P0003';
  END IF;
END
$function$
;

CREATE OR REPLACE FUNCTION public._assign_requirement_advisor(p_requirement uuid, p_advisor uuid, p_reason "AdvisorChangeReason", p_actor uuid, p_note text DEFAULT NULL::text, p_expected_current uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_status public."RequirementStatus";
  v_hit    uuid;
  v_note   text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  IF p_advisor IS NULL OR p_reason IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  IF p_reason = 'manual_reassignment' AND v_note IS NULL THEN
    RAISE EXCEPTION 'reassignment_note_required' USING ERRCODE = 'P0001';
  END IF;
  IF NOT public._active_advisor(p_advisor) THEN
    RAISE EXCEPTION 'advisor_not_eligible' USING ERRCODE = 'P0001', DETAIL = format('profile %s', p_advisor);
  END IF;

  SELECT r.status INTO v_status FROM public.property_requirements r WHERE r.id = p_requirement;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'requirement_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_status IN ('fulfilled', 'cancelled', 'expired') THEN
    RAISE EXCEPTION 'requirement_closed' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.property_requirements
     SET current_advisor_id = p_advisor, updated_at = now()
   WHERE id = p_requirement
     AND current_advisor_id IS NOT DISTINCT FROM p_expected_current
  RETURNING id INTO v_hit;
  IF v_hit IS NULL THEN
    RAISE EXCEPTION 'assignment_conflict' USING ERRCODE = 'P0001',
      DETAIL = format('requirement %s: expected advisor %s', p_requirement, coalesce(p_expected_current::text, 'none'));
  END IF;

  IF p_expected_current IS NOT DISTINCT FROM p_advisor THEN
    RETURN;  -- already the owner: no history row, no notification
  END IF;

  INSERT INTO public.requirement_advisor_events (requirement_id, from_advisor_id, to_advisor_id, reason, note, actor_id)
  VALUES (p_requirement, p_expected_current, p_advisor, p_reason, v_note, p_actor);

  IF p_expected_current IS NOT NULL THEN
    UPDATE public.follow_ups
       SET assigned_to_id = p_advisor, updated_at = now()
     WHERE requirement_id = p_requirement
       AND status = 'scheduled'
       AND assigned_to_id = p_expected_current;
  END IF;

  IF p_advisor IS DISTINCT FROM p_actor THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (p_advisor,
            CASE WHEN p_expected_current IS NULL THEN 'requirement_assigned' ELSE 'requirement_reassigned_to' END,
            jsonb_build_object('requirement_id', p_requirement, 'reason', p_reason),
            'New customer requirement',
            'A customer requirement has been assigned to you.',
            '/admin/requirements/' || p_requirement);
  END IF;
END
$function$
;

CREATE OR REPLACE FUNCTION public._assign_showing_executor(p_showing uuid, p_executor uuid, p_actor uuid, p_slot_start timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_s      record;
  v_slot   record;
  v_start  timestamptz;
  v_end    timestamptz;
  v_title  text;
BEGIN
  IF p_executor IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  SELECT s.id, s.status, s.executor_id, s.requirement_id, s.listing_id, s.scheduled_at
    INTO v_s
    FROM public.showing_requests s WHERE s.id = p_showing FOR UPDATE;
  IF v_s.id IS NULL THEN
    RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002';
  END IF;
  -- Same "started" test as trg_showing_executor_rules.
  IF v_s.status::text NOT IN ('requested', 'confirmed') THEN
    RAISE EXCEPTION 'executor_frozen' USING ERRCODE = 'P0001', DETAIL = format('showing %s', p_showing);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public._executor_candidates(v_s.requirement_id, v_s.listing_id) c
                  WHERE c.profile_id = p_executor) THEN
    RAISE EXCEPTION 'executor_not_eligible' USING ERRCODE = 'P0001', DETAIL = format('profile %s', p_executor);
  END IF;

  -- The slot: moved to the new executor's calendar (and time, if given).
  SELECT cs.id, cs.start_at, cs.end_at INTO v_slot
    FROM public.calendar_slots cs WHERE cs.showing_request_id = p_showing FOR UPDATE;
  v_start := coalesce(p_slot_start, v_slot.start_at, v_s.scheduled_at);
  IF v_start IS NOT NULL THEN
    v_end := v_start + coalesce(v_slot.end_at - v_slot.start_at, interval '3 hours');
    BEGIN
      IF v_slot.id IS NOT NULL THEN
        UPDATE public.calendar_slots
           SET owner_id = p_executor, start_at = v_start, end_at = v_end, updated_at = now()
         WHERE id = v_slot.id;
      ELSE
        INSERT INTO public.calendar_slots (owner_id, slot_type, start_at, end_at, showing_request_id)
        VALUES (p_executor, 'showing_scheduled', v_start, v_end, p_showing);
      END IF;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'slot_taken' USING ERRCODE = 'P0003';
    END;
  END IF;

  IF v_s.executor_id IS NOT DISTINCT FROM p_executor
     AND v_start IS NOT DISTINCT FROM v_s.scheduled_at THEN
    RETURN;
  END IF;

  -- gezalink.actor feeds trg_showing_executor_audit; reset after the UPDATE.
  PERFORM set_config('gezalink.actor', coalesce(p_actor::text, ''), true);
  UPDATE public.showing_requests
     SET executor_id           = p_executor,
         scheduled_at              = coalesce(v_start, scheduled_at),
         updated_at                = now()
   WHERE id = p_showing;
  PERFORM set_config('gezalink.actor', '', true);

  IF v_s.executor_id IS DISTINCT FROM p_executor THEN
    SELECT l.title INTO v_title FROM public.listings l WHERE l.id = v_s.listing_id;
    IF p_executor IS DISTINCT FROM p_actor THEN
      INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      VALUES (p_executor, 'showing_executor_assigned', jsonb_build_object('showing_id', p_showing),
              'Showing assigned to you',
              'You are now the representative for the showing of "' || coalesce(v_title, 'a property') || '".',
              NULL);
    END IF;
    IF v_s.executor_id IS NOT NULL AND v_s.executor_id IS DISTINCT FROM p_actor THEN
      INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      VALUES (v_s.executor_id, 'showing_executor_removed', jsonb_build_object('showing_id', p_showing),
              'Showing reassigned',
              'The showing of "' || coalesce(v_title, 'a property') || '" was reassigned to someone else.',
              NULL);
    END IF;
  END IF;
END
$function$
;

CREATE OR REPLACE FUNCTION public._assign_waiting_requirements(p_sub_city uuid DEFAULT NULL::uuid)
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
$function$
;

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
$function$
;

CREATE OR REPLACE FUNCTION public._bind_agreement_code(p_agreement uuid, p_serial text, p_actor uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_a    record;
  v_code record;
  v_role public."UserRole";
BEGIN
  IF p_actor IS NULL OR nullif(btrim(coalesce(p_serial, '')), '') IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  SELECT a.id, a.status, a.offer_id, a.filled_by_id INTO v_a
    FROM public.agreements a WHERE a.id = p_agreement FOR UPDATE;
  IF v_a.id IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_a.offer_id IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.offers o
        WHERE o.id = v_a.offer_id AND o.status = 'accepted' AND o.backup_queued_at IS NULL) THEN
    RAISE EXCEPTION 'offer_not_accepted' USING ERRCODE = 'P0001';
  END IF;
  IF v_a.status <> 'photo_uploaded' THEN
    RAISE EXCEPTION 'agreement_not_ready' USING ERRCODE = 'P0001';
  END IF;

  SELECT c.id, c.status, c.allocated_to_id, c.agreement_id INTO v_code
    FROM public.agreement_codes c WHERE c.serial_number = btrim(p_serial) FOR UPDATE;
  IF v_code.id IS NULL THEN
    RAISE EXCEPTION 'unknown_code' USING ERRCODE = 'P0006';
  END IF;
  IF v_code.status = 'voided' THEN
    RAISE EXCEPTION 'code_voided' USING ERRCODE = 'P0007';
  END IF;
  IF v_code.status = 'bound_to_agreement' AND v_code.agreement_id = p_agreement THEN
    RETURN v_code.id;  -- idempotent re-bind of the same form
  END IF;
  IF v_code.status IN ('consumed_on_deal', 'bound_to_agreement') THEN
    RAISE EXCEPTION 'code_already_consumed' USING ERRCODE = 'P0008';
  END IF;
  IF v_code.allocated_to_id IS NULL OR v_code.allocated_to_id IS DISTINCT FROM v_a.filled_by_id THEN
    RAISE EXCEPTION 'wrong_owner' USING ERRCODE = 'P0009';
  END IF;
  IF EXISTS (SELECT 1 FROM public.agreement_codes c WHERE c.agreement_id = p_agreement) THEN
    RAISE EXCEPTION 'agreement_already_bound' USING ERRCODE = 'P0001';
  END IF;

  -- Status and agreement_id must change in ONE statement (ck_code_bound), so this writer
  -- brackets its UPDATE with the sanctioned GUC itself instead of calling _transition_agreement_code.
  PERFORM set_config('gezalink.transition', 'agreement_code', true);
  UPDATE public.agreement_codes
     SET status = 'bound_to_agreement', agreement_id = p_agreement, bound_at = now(), bound_by_id = p_actor
   WHERE id = v_code.id;
  PERFORM set_config('gezalink.transition', '', true);

  SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = p_actor;
  INSERT INTO public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
  VALUES (p_agreement, p_actor, v_role, 'code_bound', now());

  RETURN v_code.id;
END
$function$
;

CREATE OR REPLACE FUNCTION public._broker_tier(p_broker uuid)
 RETURNS text
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select tier::text from public.local_broker_profiles where id = p_broker;
$function$
;

CREATE OR REPLACE FUNCTION public._cancel_showing(p_showing uuid, p_reason "ShowingCancelReason", p_actor uuid, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_s       record;
  v_title   text;
  v_advisor uuid;
BEGIN
  SELECT s.id, s.status, s.listing_id, s.executor_id, s.requirement_id, c.profile_id AS customer_profile
    INTO v_s FROM public.showing_requests s
    LEFT JOIN public.customers c ON c.id = s.customer_id
   WHERE s.id = p_showing FOR UPDATE OF s;
  IF v_s.id IS NULL THEN
    RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_s.status IS NULL OR v_s.status NOT IN ('requested', 'confirmed', 'in_progress') THEN
    RAISE EXCEPTION 'showing_not_cancellable' USING ERRCODE = 'P0001',
      DETAIL = format('showing %s is %s', p_showing, coalesce(v_s.status::text, 'unmapped'));
  END IF;

  -- Also deletes the calendar slot (_transition_showing, cancelled / no_show).
  PERFORM public._transition_showing(p_showing, 'cancelled', p_actor, p_reason);
  UPDATE public.showing_requests
     SET updated_at  = now(),
         last_client_interaction_at = CASE WHEN p_reason = 'customer_cancelled' THEN now()
                                           ELSE last_client_interaction_at END
   WHERE id = p_showing;

  IF p_reason = 'owner_cancelled' THEN
    UPDATE public.listings SET last_verified_at = NULL WHERE id = v_s.listing_id;
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('status_change', 'showing_request', p_showing, p_actor,
          jsonb_build_object('status', v_s.status),
          jsonb_build_object('status', 'cancelled', 'cancel_reason', p_reason),
          coalesce(nullif(btrim(p_note), ''), 'Showing cancelled (' || p_reason || ')'));

  SELECT l.title INTO v_title FROM public.listings l WHERE l.id = v_s.listing_id;
  SELECT r.current_advisor_id INTO v_advisor
    FROM public.property_requirements r WHERE r.id = v_s.requirement_id;

  -- The executor and the requirement's advisor hear about it unless they did it.
  IF v_s.executor_id IS NOT NULL AND v_s.executor_id IS DISTINCT FROM p_actor THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_s.executor_id, 'showing_cancelled', jsonb_build_object('showing_id', p_showing, 'reason', p_reason),
            'Showing cancelled',
            'The showing of "' || coalesce(v_title, 'a property') || '" was cancelled.', NULL);
  END IF;
  IF v_advisor IS NOT NULL AND v_advisor IS DISTINCT FROM p_actor
     AND v_advisor IS DISTINCT FROM v_s.executor_id THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_advisor, 'showing_cancelled', jsonb_build_object('showing_id', p_showing, 'reason', p_reason),
            'Showing cancelled',
            'A showing of "' || coalesce(v_title, 'a property') || '" for your customer was cancelled ('
              || replace(p_reason::text, '_', ' ') || ').', NULL);
  END IF;
  -- The customer, when someone else cancelled.
  IF p_reason <> 'customer_cancelled' AND v_s.customer_profile IS NOT NULL
     AND v_s.customer_profile IS DISTINCT FROM p_actor THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_s.customer_profile, 'showing_cancelled', jsonb_build_object('showing_id', p_showing, 'reason', p_reason),
            'Showing cancelled',
            'Your showing of "' || coalesce(v_title, 'the property') || '" was cancelled. Your advisor will be in touch.',
            '/applications');
  END IF;
END
$function$
;

CREATE OR REPLACE FUNCTION public._cfg(p_key text)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  s record;
  v numeric;
BEGIN
  IF p_key NOT IN ('offer_reminder_hours', 'offer_ghost_hours', 'ghost_exit_calls', 'ghost_exit_days',
                   'offer_counter_cap', 'reserve_ttl_hours', 'lease_renewal_lead_days',
                   'requirement_budget_band_pct', 'variance_tolerance_pct') THEN
    RAISE EXCEPTION 'unknown_setting' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO s FROM public.system_configuration ORDER BY created_at DESC LIMIT 1;
  v := CASE p_key
    WHEN 'offer_reminder_hours' THEN s.offer_reminder_hours
    WHEN 'offer_ghost_hours' THEN s.offer_ghost_hours
    WHEN 'ghost_exit_calls' THEN s.ghost_exit_calls
    WHEN 'ghost_exit_days' THEN s.ghost_exit_days
    WHEN 'offer_counter_cap' THEN s.offer_counter_cap
    WHEN 'reserve_ttl_hours' THEN s.reserve_ttl_hours
    WHEN 'lease_renewal_lead_days' THEN s.lease_renewal_lead_days
    WHEN 'requirement_budget_band_pct' THEN s.requirement_budget_band_pct
    WHEN 'variance_tolerance_pct' THEN s.variance_tolerance_pct
  END;
  RETURN coalesce(v, CASE p_key
    WHEN 'offer_reminder_hours' THEN 12 WHEN 'offer_ghost_hours' THEN 48
    WHEN 'ghost_exit_calls' THEN 3 WHEN 'ghost_exit_days' THEN 5
    WHEN 'offer_counter_cap' THEN 10 WHEN 'reserve_ttl_hours' THEN 72
    WHEN 'lease_renewal_lead_days' THEN 60 WHEN 'requirement_budget_band_pct' THEN 20
    WHEN 'variance_tolerance_pct' THEN 2 END);
END
$function$
;

CREATE OR REPLACE FUNCTION public._check_offer_terms(p_price numeric, p_amount numeric, p_occupants integer, p_move_in date, p_move_in_end date)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'invalid_amount' USING ERRCODE = 'P0001'; END IF;
  IF p_amount < p_price * 0.5 THEN RAISE EXCEPTION 'offer_too_low' USING ERRCODE = 'P0001'; END IF;
  IF p_amount > p_price * 5 THEN RAISE EXCEPTION 'invalid_amount' USING ERRCODE = 'P0001'; END IF;
  IF p_occupants IS NULL OR p_occupants < 1 OR p_occupants > 50 THEN
    RAISE EXCEPTION 'invalid_occupants' USING ERRCODE = 'P0001';
  END IF;
  IF p_move_in IS NULL OR p_move_in < current_date THEN
    RAISE EXCEPTION 'invalid_move_in_date' USING ERRCODE = 'P0001';
  END IF;
  IF p_move_in_end IS NOT NULL AND p_move_in_end < p_move_in THEN
    RAISE EXCEPTION 'invalid_move_in_date' USING ERRCODE = 'P0001';
  END IF;
END
$function$
;

CREATE OR REPLACE FUNCTION public._create_requirement(p_customer uuid, p_criteria jsonb, p_actor uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_merged uuid;
  v_n      jsonb;
  v_id     uuid;
BEGIN
  IF p_customer IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001',
      DETAIL = '_create_requirement: p_customer is required';
  END IF;

  SELECT c.merged_into_id INTO v_merged FROM public.customers c WHERE c.id = p_customer;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'customer_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_merged IS NOT NULL THEN
    RAISE EXCEPTION 'customer_merged' USING ERRCODE = 'P0001',
      DETAIL = format('customer %s was merged into %s', p_customer, v_merged);
  END IF;

  -- NULL fallback: no sub-city -> the single-active-city rule, or sub_city_required.
  v_n := public._normalize_requirement_criteria(p_criteria, NULL);

  INSERT INTO public.property_requirements
    (customer_id, status, purpose, property_types, city_id, primary_sub_city_id,
     budget_min, budget_max, bedrooms_min, bathrooms_min, area_min, area_max,
     move_in_from, move_in_to, occupant_count, notes, created_by_id)
  VALUES
    (p_customer,
     'new',
     (v_n ->> 'purpose')::public."ListingPurpose",
     (SELECT coalesce(array_agg(e::public."PropertyType" ORDER BY e), '{}'::public."PropertyType"[])
        FROM jsonb_array_elements_text(v_n -> 'property_types') e),
     (v_n ->> 'city_id')::uuid,
     (v_n ->> 'sub_city_id')::uuid,
     (v_n ->> 'budget_min')::numeric,
     (v_n ->> 'budget_max')::numeric,
     (v_n ->> 'bedrooms_min')::integer,
     (v_n ->> 'bathrooms_min')::integer,
     (v_n ->> 'area_min')::integer,
     (v_n ->> 'area_max')::integer,
     (v_n ->> 'move_in_from')::date,
     (v_n ->> 'move_in_to')::date,
     (v_n ->> 'occupant_count')::integer,
     v_n ->> 'notes',
     p_actor)
  RETURNING id INTO v_id;

  RETURN v_id;
END
$function$
;

CREATE OR REPLACE FUNCTION public._customer_survivor(p_customer uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id   uuid := p_customer;
  v_next uuid;
  i      int := 0;
BEGIN
  LOOP
    SELECT c.merged_into_id INTO v_next FROM public.customers c WHERE c.id = v_id;
    EXIT WHEN v_next IS NULL;
    v_id := v_next;
    i := i + 1;
    IF i > 32 THEN
      RAISE EXCEPTION 'customer_merge_cycle' USING ERRCODE = 'P0001', DETAIL = format('customer %s', p_customer);
    END IF;
  END LOOP;
  RETURN v_id;
END
$function$
;

CREATE OR REPLACE FUNCTION public._deal_agreed_variance(p_offer uuid, p_closing numeric)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN a.agreed_amount IS NULL OR a.agreed_amount = 0 THEN NULL
              ELSE round((p_closing - a.agreed_amount) / a.agreed_amount * 100, 2) END
    FROM public.agreements a
   WHERE a.offer_id = p_offer AND a.status IN ('photo_uploaded', 'verified')
   ORDER BY a.created_at DESC
   LIMIT 1
$function$
;

CREATE OR REPLACE FUNCTION public._designated_closer(p_listing uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT c.profile_id FROM public._assignment_chain(p_listing) c LIMIT 1;
$function$
;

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
$function$
;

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
$function$
;

CREATE OR REPLACE FUNCTION public._extend_reservation(p_listing uuid, p_by uuid, p_extension interval)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_row public.listing_reservations;
  v_base timestamptz;
BEGIN
  SELECT * INTO v_row FROM public.listing_reservations
   WHERE listing_id = p_listing AND released_at IS NULL FOR UPDATE;
  IF NOT FOUND OR v_row.extended_at IS NOT NULL THEN
    RETURN NULL;
  END IF;
  -- Extend from the later of (now, current deadline), so an extension near the wire is a full window.
  v_base := greatest(v_row.deadline_at, now());
  UPDATE public.listing_reservations
     SET deadline_at = v_base + p_extension, extended_at = now(), extended_by_id = p_by
   WHERE id = v_row.id;
  RETURN v_base + p_extension;
END
$function$
;

CREATE OR REPLACE FUNCTION public._find_or_create_customer(p_profile_id uuid, p_phone text, p_whatsapp text, p_telegram text, p_email text, p_name text, p_actor uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_phone     text := public._normalize_phone(p_phone);
  v_whatsapp  text := public._normalize_phone(p_whatsapp);
  v_telegram  text := nullif(lower(regexp_replace(btrim(coalesce(p_telegram, '')), '^@+', '')), '');
  v_email     text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_name      text := nullif(btrim(coalesce(p_name, '')), '');
  v_vphone    text;
  v_vemail    text;
  v_key       text;
  v_winner    uuid;
  v_by_profile uuid;
  v_matches   jsonb;
  v_conflicts jsonb;
  v_owner     uuid;
  r           record;
BEGIN
  -- (1) Normalize and validate. A key that was given but does not normalize is an
  -- error, not a silently dropped key.
  IF nullif(btrim(coalesce(p_phone, '')), '') IS NOT NULL AND v_phone IS NULL THEN
    RAISE EXCEPTION 'invalid_phone' USING ERRCODE = 'P0001';
  END IF;
  IF nullif(btrim(coalesce(p_whatsapp, '')), '') IS NOT NULL AND v_whatsapp IS NULL THEN
    RAISE EXCEPTION 'invalid_phone' USING ERRCODE = 'P0001';
  END IF;
  IF v_email IS NOT NULL AND v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
    RAISE EXCEPTION 'invalid_email' USING ERRCODE = 'P0001';
  END IF;
  IF v_telegram IS NOT NULL AND v_telegram !~ '^[a-z0-9_]{2,64}$' THEN
    RAISE EXCEPTION 'invalid_telegram' USING ERRCODE = 'P0001';
  END IF;
  IF p_profile_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_profile_id) THEN
    RAISE EXCEPTION 'profile_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF p_profile_id IS NULL AND v_phone IS NULL AND v_whatsapp IS NULL AND v_email IS NULL AND v_telegram IS NULL THEN
    RAISE EXCEPTION 'customer_key_required' USING ERRCODE = 'P0001';
  END IF;

  IF p_profile_id IS NOT NULL THEN
    SELECT c.phone, c.email INTO v_vphone, v_vemail FROM public._profile_verified_contacts(p_profile_id) c;
  END IF;

  -- (2) One advisory lock per key, in sorted order (no deadlock). The profile's
  -- verified contacts are included so the nested _link_customer_profile only
  -- re-enters locks this transaction already holds.
  FOR v_key IN
    SELECT DISTINCT k FROM unnest(ARRAY[
      'profile:' || p_profile_id::text,
      'phone:' || v_phone, 'phone:' || v_whatsapp, 'phone:' || v_vphone,
      'email:' || v_email, 'email:' || v_vemail,
      'telegram:' || v_telegram]) k
     WHERE k IS NOT NULL ORDER BY k
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext('cust:' || v_key));
  END LOOP;

  -- (3) Profile first (linking it through verified contacts only), then contacts.
  IF p_profile_id IS NOT NULL THEN
    v_by_profile := public._link_customer_profile(p_profile_id);
  END IF;

  -- Every customer a contact key matched (merges followed), strongest basis first.
  SELECT coalesce(jsonb_agg(jsonb_build_object('customer_id', m.customer_id, 'basis', m.basis)
                            ORDER BY m.strength, m.customer_id), '[]'::jsonb)
    INTO v_matches
    FROM (
      SELECT DISTINCT ON (x.customer_id) x.customer_id, x.strength, x.basis
        FROM (
          SELECT public._customer_survivor(cc.customer_id) AS customer_id,
                 CASE WHEN cc.kind = 'phone' AND cc.value = v_phone THEN 2
                      WHEN cc.kind = 'phone'                        THEN 3
                      WHEN cc.kind = 'email'                        THEN 4
                      ELSE 5 END AS strength,
                 CASE WHEN cc.kind = 'phone' AND cc.value = v_phone THEN 'phone'
                      WHEN cc.kind = 'phone'                        THEN 'whatsapp'
                      ELSE cc.kind::text END AS basis
            FROM public.customer_contacts cc
           WHERE (cc.kind = 'phone'    AND cc.value IN (v_phone, v_whatsapp))
              OR (cc.kind = 'email'    AND cc.value = v_email)
              OR (cc.kind = 'telegram' AND cc.value = v_telegram)
        ) x
       ORDER BY x.customer_id, x.strength
    ) m;

  -- With a profile, the profile's customer wins (NULL: one is created for it) and
  -- every other matched customer is a conflict (deviation 3). Without one, the
  -- strongest match wins: phone > WhatsApp > email > Telegram.
  IF p_profile_id IS NOT NULL THEN
    v_winner := v_by_profile;
  ELSE
    v_winner := (v_matches -> 0 ->> 'customer_id')::uuid;
  END IF;

  SELECT coalesce(jsonb_agg(e), '[]'::jsonb) INTO v_conflicts
    FROM jsonb_array_elements(v_matches) e
   WHERE (e ->> 'customer_id')::uuid IS DISTINCT FROM v_winner;

  -- (4) None -> create. One -> enrich. Several -> keep the strongest, report.
  IF v_winner IS NULL THEN
    INSERT INTO public.customers (full_name, profile_id, created_by_id)
    VALUES (v_name, p_profile_id, p_actor)
    RETURNING id INTO v_winner;
  ELSIF v_name IS NOT NULL THEN
    UPDATE public.customers SET full_name = v_name, updated_at = now()
     WHERE id = v_winner AND full_name IS NULL;
  END IF;

  -- Attach every key no other customer owns. A key owned by another customer is
  -- the conflicting contact: never moved, never duplicated.
  FOR r IN
    SELECT k.kind, k.value, k.is_whatsapp FROM (VALUES
      (1, 'phone'::public."ContactKind",    v_phone,    v_whatsapp IS NOT DISTINCT FROM v_phone),
      (2, 'phone'::public."ContactKind",    CASE WHEN v_whatsapp IS DISTINCT FROM v_phone THEN v_whatsapp END, true),
      (3, 'email'::public."ContactKind",    v_email,    false),
      (4, 'telegram'::public."ContactKind", v_telegram, false)
    ) AS k(ord, kind, value, is_whatsapp)
    WHERE k.value IS NOT NULL
    ORDER BY k.ord
  LOOP
    SELECT cc.customer_id INTO v_owner
      FROM public.customer_contacts cc WHERE cc.kind = r.kind AND cc.value = r.value;
    IF v_owner IS NULL THEN
      INSERT INTO public.customer_contacts (customer_id, kind, value, is_whatsapp, is_primary)
      VALUES (v_winner, r.kind, r.value, r.is_whatsapp,
              NOT EXISTS (SELECT 1 FROM public.customer_contacts p
                           WHERE p.customer_id = v_winner AND p.kind = r.kind AND p.is_primary));
    ELSIF public._customer_survivor(v_owner) = v_winner AND r.is_whatsapp THEN
      UPDATE public.customer_contacts SET is_whatsapp = true
       WHERE kind = r.kind AND value = r.value AND NOT is_whatsapp;
    END IF;
  END LOOP;

  IF jsonb_array_length(v_conflicts) > 0 THEN
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value, note)
    VALUES ('customer_merge_review', 'customer', v_winner, p_actor,
            jsonb_build_object('profile_id', p_profile_id, 'chosen_customer_id', v_winner, 'candidates', v_conflicts),
            'find_or_create_customer: contact keys matched more than one customer; nothing was merged');
  END IF;

  -- Marks the profile's verified contacts on its (possibly new) customer.
  IF p_profile_id IS NOT NULL THEN
    PERFORM public._link_customer_profile(p_profile_id);
  END IF;

  RETURN v_winner;
END
$function$
;

CREATE OR REPLACE FUNCTION public._find_or_create_requirement(p_customer uuid, p_listing uuid, p_channel "InquiryChannel", p_actor uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_merged      uuid;
  v_listing     record;
  v_requirement uuid;
  v_source      public."RequirementListingSource" :=
                  CASE WHEN p_channel = 'send_offer' THEN 'offer' ELSE 'inquiry' END;
BEGIN
  SELECT c.merged_into_id INTO v_merged FROM public.customers c WHERE c.id = p_customer;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'customer_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_merged IS NOT NULL THEN
    RAISE EXCEPTION 'customer_merged' USING ERRCODE = 'P0001',
      DETAIL = format('customer %s was merged into %s', p_customer, v_merged);
  END IF;

  SELECT l.id, l.purpose, l.property_type, l.sub_city_id, sc.city_id, l.price
    INTO v_listing
    FROM public.listings l
    JOIN public.sub_cities sc ON sc.id = l.sub_city_id
   WHERE l.id = p_listing;
  IF v_listing.id IS NULL THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('req:' || p_customer::text));

  SELECT r.id INTO v_requirement
    FROM public.property_requirements r
   WHERE r.customer_id = p_customer
     AND r.status IN ('new', 'qualifying', 'active', 'paused')
     AND (r.purpose = v_listing.purpose OR r.purpose IS NULL)
   ORDER BY r.updated_at DESC, r.created_at DESC, r.id DESC
   LIMIT 1;

  IF v_requirement IS NULL THEN
    INSERT INTO public.property_requirements
      (customer_id, status, purpose, property_types, city_id, primary_sub_city_id,
       budget_min, budget_max, created_by_id)
    VALUES
      (p_customer, 'new', v_listing.purpose, ARRAY[v_listing.property_type], v_listing.city_id,
       v_listing.sub_city_id, round(v_listing.price * (1 - public._cfg('requirement_budget_band_pct') / 100), 2),
            round(v_listing.price * (1 + public._cfg('requirement_budget_band_pct') / 100), 2), p_actor)
    RETURNING id INTO v_requirement;
  END IF;

  INSERT INTO public.requirement_listings (requirement_id, listing_id, status, source, added_by_id)
  VALUES (v_requirement, p_listing, 'interested', v_source, p_actor)
  ON CONFLICT (requirement_id, listing_id) DO UPDATE
     SET status = CASE WHEN requirement_listings.status = 'suggested' THEN 'interested'::public."RequirementListingStatus"
                       ELSE requirement_listings.status END,
         updated_at = now();

  RETURN v_requirement;
END
$function$
;

CREATE OR REPLACE FUNCTION public._guest_hash(p_value text, p_salt text DEFAULT ''::text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$ SELECT encode(sha256(convert_to(p_salt || ':' || p_value, 'UTF8')), 'hex') $function$
;

CREATE OR REPLACE FUNCTION public._guest_offer_authority(p_uid uuid, p_requirement uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role  public."UserRole";
  v_req   record;
BEGIN
  IF p_uid IS NULL OR NOT public._profile_active(p_uid) THEN RETURN false; END IF;
  SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = p_uid;
  SELECT r.id, r.city_id, r.current_advisor_id INTO v_req FROM public.property_requirements r WHERE r.id = p_requirement;
  IF v_req.id IS NULL THEN RETURN false; END IF;

  RETURN CASE v_role
    WHEN 'super_admin' THEN true
    WHEN 'advisor' THEN v_req.current_advisor_id = p_uid AND public._staff_active(p_uid, 'advisor')
    WHEN 'intake_agent' THEN public._staff_active(p_uid, 'intake_agent')
      AND EXISTS (SELECT 1 FROM public.intake_city_assignments a WHERE a.profile_id = p_uid AND a.city_id = v_req.city_id)
    WHEN 'city_admin' THEN public._staff_active(p_uid, 'city_admin')
      AND EXISTS (SELECT 1 FROM public.city_admin_profiles ca WHERE ca.id = p_uid AND ca.assigned_city_id = v_req.city_id)
    ELSE false
  END;
END
$function$
;

CREATE OR REPLACE FUNCTION public._is_my_customer(p_customer uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.customers c WHERE c.id = p_customer AND c.profile_id = auth.uid())
$function$
;

CREATE OR REPLACE FUNCTION public._issue_offer_guest_token(p_offer uuid, p_actor uuid, p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_o     record;
  v_phone text;
  v_exp   timestamptz := now() + interval '24 hours';
BEGIN
  IF p_token IS NULL OR length(p_token) < 32 THEN RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001'; END IF;
  SELECT o.id, o.status, o.requirement_id, o.customer_id, o.current_amount, c.profile_id, l.title
    INTO v_o
    FROM public.offers o JOIN public.customers c ON c.id = o.customer_id JOIN public.listings l ON l.id = o.listing_id
   WHERE o.id = p_offer;
  IF v_o.id IS NULL OR v_o.status IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'offer_draft_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_o.profile_id IS NOT NULL THEN RAISE EXCEPTION 'customer_registered' USING ERRCODE = 'P0001'; END IF;
  IF NOT public._guest_offer_authority(p_actor, v_o.requirement_id) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0003'; END IF;

  SELECT cc.value INTO v_phone FROM public.customer_contacts cc
   WHERE cc.customer_id = v_o.customer_id AND cc.kind = 'phone' AND cc.verified_at IS NOT NULL
   ORDER BY cc.is_primary DESC, cc.created_at LIMIT 1;
  IF v_phone IS NULL THEN RAISE EXCEPTION 'customer_phone_unverified' USING ERRCODE = 'P0001'; END IF;

  -- One live link per draft.
  UPDATE public.offer_guest_tokens SET used_at = now() WHERE offer_id = p_offer AND used_at IS NULL;
  INSERT INTO public.offer_guest_tokens (offer_id, token_hash, phone, created_by_id, expires_at)
  VALUES (p_offer, public._guest_hash(p_token), v_phone, p_actor, v_exp);

  RETURN jsonb_build_object('phone', v_phone, 'expires_at', v_exp, 'amount', v_o.current_amount, 'listing_title', v_o.title);
END
$function$
;

CREATE OR REPLACE FUNCTION public._link_customer_profile(p_profile_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_phone     text;
  v_email     text;
  v_customer  uuid;
  v_by_phone  uuid;
  v_by_email  uuid;
  v_cand      uuid;
  v_conflicts jsonb := '[]'::jsonb;
  v_key       text;
BEGIN
  IF p_profile_id IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_profile_id) THEN
    RAISE EXCEPTION 'profile_not_found' USING ERRCODE = 'P0002';
  END IF;

  SELECT c.phone, c.email INTO v_phone, v_email FROM public._profile_verified_contacts(p_profile_id) c;

  -- Same lock namespace and order as _find_or_create_customer (re-entrant there).
  FOR v_key IN
    SELECT k FROM unnest(ARRAY['profile:' || p_profile_id::text, 'phone:' || v_phone, 'email:' || v_email]) k
     WHERE k IS NOT NULL ORDER BY k
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext('cust:' || v_key));
  END LOOP;

  SELECT c.id INTO v_customer FROM public.customers c WHERE c.profile_id = p_profile_id;

  IF v_customer IS NULL THEN
    SELECT public._customer_survivor(cc.customer_id) INTO v_by_phone
      FROM public.customer_contacts cc WHERE cc.kind = 'phone' AND cc.value = v_phone;
    SELECT public._customer_survivor(cc.customer_id) INTO v_by_email
      FROM public.customer_contacts cc WHERE cc.kind = 'email' AND cc.value = v_email;

    -- Strongest verified key first (phone > email). Only an UNLINKED customer is
    -- adopted; one already linked to another profile is a conflict, never taken.
    FOREACH v_cand IN ARRAY ARRAY[v_by_phone, v_by_email] LOOP
      CONTINUE WHEN v_cand IS NULL;
      IF v_customer IS NULL THEN
        UPDATE public.customers
           SET profile_id = p_profile_id, updated_at = now()
         WHERE id = v_cand AND profile_id IS NULL
        RETURNING id INTO v_customer;
        IF v_customer IS NULL THEN
          v_conflicts := v_conflicts || jsonb_build_object('customer_id', v_cand, 'basis', 'linked_to_other_profile');
        END IF;
      ELSIF v_cand <> v_customer THEN
        v_conflicts := v_conflicts || jsonb_build_object('customer_id', v_cand, 'basis', 'verified_contact_elsewhere');
      END IF;
    END LOOP;

    IF jsonb_array_length(v_conflicts) > 0 THEN
      INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value, note)
      VALUES ('customer_merge_review', 'customer', coalesce(v_customer, (v_conflicts -> 0 ->> 'customer_id')::uuid),
              p_profile_id,
              jsonb_build_object('profile_id', p_profile_id, 'linked_customer_id', v_customer, 'candidates', v_conflicts),
              'link_customer_profile: verified contact belongs to another customer');
    END IF;
  END IF;

  IF v_customer IS NOT NULL THEN
    UPDATE public.customer_contacts
       SET verified_at = now()
     WHERE customer_id = v_customer
       AND verified_at IS NULL
       AND ((kind = 'phone' AND value = v_phone) OR (kind = 'email' AND value = v_email));

    UPDATE public.inquiries
       SET profile_id = p_profile_id
     WHERE customer_id = v_customer AND profile_id IS NULL;
  END IF;

  RETURN v_customer;
END
$function$
;

CREATE OR REPLACE FUNCTION public._listing_unavailable_cascade(p_listing uuid, p_actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
     WHERE o.listing_id = p_listing AND o.status IN ('draft', 'submitted', 'countered')
     ORDER BY o.created_at
  LOOP
    PERFORM public._transition_offer(r.id, 'rejected', p_actor, 'listing_unavailable');
    IF r.requirement_id IS NOT NULL THEN
      v_reqs := v_reqs || r.requirement_id;
    END IF;
  END LOOP;

  -- Accepted offers that never became a deal -> fell_through; the customer is told. An accepted
  -- offer that HAS a deal keeps its status: the deal is the record (a verified deal's listing
  -- closes out through this same cascade when the FOMO window ends).
  FOR r IN
    SELECT o.id, o.requirement_id, c.profile_id AS customer_profile
      FROM public.offers o
      LEFT JOIN public.customers c ON c.id = o.customer_id
     WHERE o.listing_id = p_listing AND o.status = 'accepted'
       AND NOT EXISTS (SELECT 1 FROM public.listing_transactions t WHERE t.offer_id = o.id)
     ORDER BY o.created_at
  LOOP
    PERFORM public._transition_offer(r.id, 'fell_through', p_actor);
    IF r.requirement_id IS NOT NULL THEN
      v_reqs := v_reqs || r.requirement_id;
    END IF;
    IF r.customer_profile IS NOT NULL THEN
      INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      VALUES (r.customer_profile, 'offer_fell_through',
              jsonb_build_object('offer_id', r.id, 'listing_id', p_listing),
              'Arrangement fell through',
              '"' || coalesce(v_title, 'The property') || '" is no longer available, so your accepted offer fell through. This is not a rejection of your terms.',
              '/offers/' || r.id);
    END IF;
  END LOOP;

  -- An open reservation has nothing left to hold.
  PERFORM public._release_reservation(p_listing, 'withdrawn');

  -- Unstarted showings -> cancelled(listing_unavailable); the slot is released by
  -- _transition_showing. An in-progress visit is left to finish: the executor is
  -- standing in the property, and completing it is how the outcome gets recorded.
  FOR r IN
    SELECT s.id, s.requirement_id
      FROM public.showing_requests s
     WHERE s.listing_id = p_listing AND s.status IN ('requested', 'confirmed')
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
$function$
;

CREATE OR REPLACE FUNCTION public._mark_agreement_signed(p_agreement_id uuid, p_which text, p_occurred_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor     uuid;
  v_role      public."UserRole";
  v_agreement record;
  v_next      public."AgreementStatus";
  v_event     public."AgreementEventType";
  v_listing   record;
  v_winner    uuid;
BEGIN
  IF p_which NOT IN ('tenant', 'owner') THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  v_actor := public._require_agreement_capturer(
    p_agreement_id, CASE WHEN p_which = 'tenant' THEN 'tenant_signed' ELSE 'owner_signed' END);
  SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = v_actor;
  SELECT * INTO v_agreement FROM public.agreements WHERE id = p_agreement_id FOR UPDATE;

  IF p_which = 'tenant' THEN
    IF v_agreement.status <> 'filled' THEN RAISE EXCEPTION 'invalid_state' USING ERRCODE = 'P0001'; END IF;
    v_next := 'tenant_signed'; v_event := 'tenant_signed';
    PERFORM public._transition_agreement(p_agreement_id, v_next, 'filled');
    UPDATE public.agreements SET tenant_signed_at = p_occurred_at, updated_at = now() WHERE id = p_agreement_id;
  ELSE
    IF v_agreement.status <> 'tenant_signed' THEN RAISE EXCEPTION 'invalid_state' USING ERRCODE = 'P0001'; END IF;
    v_next := 'owner_signed'; v_event := 'owner_signed';
    PERFORM public._transition_agreement(p_agreement_id, v_next, 'tenant_signed');
    UPDATE public.agreements SET owner_signed_at = p_occurred_at, updated_at = now() WHERE id = p_agreement_id;
  END IF;

  INSERT INTO public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
  VALUES (p_agreement_id, v_actor, v_role, v_event, p_occurred_at);

  -- §6 Tier 2 (tenant signature only).
  IF p_which = 'tenant' THEN
    -- Serialize concurrent signatures on the same listing.
    SELECT l.id, l.is_single_unit, l.status INTO v_listing
      FROM public.listings l WHERE l.id = v_agreement.listing_id FOR UPDATE;

    IF v_listing.is_single_unit THEN
      IF v_listing.status = 'reserved' THEN
        -- Tie-break: record a conflict against the current reserve holder.
        SELECT a.id INTO v_winner
          FROM public.agreements a
         WHERE a.listing_id = v_agreement.listing_id AND a.id <> p_agreement_id
           AND a.status IN ('tenant_signed', 'owner_signed', 'photo_uploaded', 'verified')
         ORDER BY a.tenant_signed_at ASC NULLS LAST LIMIT 1;
        IF v_winner IS NOT NULL THEN
          INSERT INTO public.reservation_conflicts (listing_id, winning_agreement_id, losing_agreement_id)
          VALUES (v_agreement.listing_id, v_winner, p_agreement_id);
        END IF;
      ELSE
        -- First signer wins the hard reserve (72h TTL).
        PERFORM public._transition_listing(v_agreement.listing_id, 'reserved');
        PERFORM public._open_reservation(v_agreement.listing_id, p_agreement_id, p_occurred_at);
        UPDATE public.listings SET updated_at = now() WHERE id = v_agreement.listing_id;

        -- Every OTHER live offer on the listing is suspended as a backup. The winner
        -- is the agreement's own offer, exactly.
        UPDATE public.offers
           SET backup_queued_at = p_occurred_at
         WHERE listing_id = v_agreement.listing_id AND backup_queued_at IS NULL
           AND status IN ('accepted', 'submitted', 'countered')
           AND id <> v_agreement.offer_id;
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object('id', p_agreement_id, 'status', v_next);
END
$function$
;

CREATE OR REPLACE FUNCTION public._normalize_phone(p_raw text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v     text;
  v_out text;
BEGIN
  IF p_raw IS NULL THEN
    RETURN NULL;
  END IF;
  v := regexp_replace(p_raw, '[ \t\n\r\f\v().-]', '', 'g');
  IF v = '' THEN
    RETURN NULL;
  END IF;

  IF left(v, 1) = '+' THEN
    v_out := v;
  ELSE
    IF left(v, 2) = '00' THEN
      v := substr(v, 3);
    END IF;
    IF left(v, 3) = '251' THEN
      v_out := '+' || v;
    ELSIF left(v, 1) = '0' THEN
      v_out := '+251' || substr(v, 2);
    ELSIF v ~ '^[79][0-9]{8}$' THEN
      v_out := '+251' || v;
    ELSE
      RETURN NULL;
    END IF;
  END IF;

  IF v_out ~ '^\+251[0-9]{9}$' THEN
    RETURN v_out;
  END IF;
  RETURN NULL;
END
$function$
;

CREATE OR REPLACE FUNCTION public._normalize_requirement_criteria(p_criteria jsonb, p_fallback_city uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_criteria   jsonb := coalesce(p_criteria, '{}'::jsonb);
  v_sub_city   uuid;
  v_city       uuid;
  v_cities     integer;
  v_purpose    text;
  v_types      jsonb;
  v_budget_min numeric;
  v_budget_max numeric;
  v_area_min   integer;
  v_area_max   integer;
BEGIN
  -- Where. The sub-city arrives from a customer-facing form, so it is
  -- untrusted: look it up both to validate it and to denormalize city_id, which
  -- is the only thing the intake queue can scope a listing-less requirement by.
  IF nullif(v_criteria ->> 'sub_city_id', '') IS NOT NULL THEN
    SELECT sc.id, sc.city_id INTO v_sub_city, v_city
      FROM public.sub_cities sc
     WHERE sc.id = (v_criteria ->> 'sub_city_id')::uuid;
  END IF;

  IF v_city IS NULL THEN
    v_city := p_fallback_city;
  END IF;

  -- One active city -> use it; two or more -> refuse rather than guess.
  -- Counted and selected separately because there is no min(uuid) in Postgres.
  IF v_city IS NULL THEN
    SELECT count(*) INTO v_cities FROM public.cities c WHERE c.is_active;
    IF v_cities <> 1 THEN
      RAISE EXCEPTION 'sub_city_required' USING ERRCODE = 'P0001',
        DETAIL = format('_normalize_requirement_criteria: a sub-city is required (%s active cities)', v_cities);
    END IF;
    SELECT c.id INTO v_city FROM public.cities c WHERE c.is_active;
  END IF;

  IF (v_criteria ->> 'purpose') IN ('sale', 'rent') THEN
    v_purpose := v_criteria ->> 'purpose';
  END IF;

  SELECT coalesce(jsonb_agg(t ORDER BY t), '[]'::jsonb)
    INTO v_types
    FROM (
      SELECT DISTINCT e AS t
        FROM jsonb_array_elements_text(
               CASE WHEN jsonb_typeof(v_criteria -> 'property_types') = 'array'
                    THEN v_criteria -> 'property_types' ELSE '[]'::jsonb END) e
       WHERE e IN ('house', 'apartment', 'condo', 'commercial', 'land')
    ) s;

  v_budget_min := nullif(v_criteria ->> 'budget_min', '')::numeric;
  v_budget_max := nullif(v_criteria ->> 'budget_max', '')::numeric;
  IF v_budget_min IS NOT NULL AND v_budget_max IS NOT NULL AND v_budget_min > v_budget_max THEN
    SELECT v_budget_max, v_budget_min INTO v_budget_min, v_budget_max;
  END IF;

  v_area_min := nullif(v_criteria ->> 'area_min', '')::integer;
  v_area_max := nullif(v_criteria ->> 'area_max', '')::integer;
  IF v_area_min IS NOT NULL AND v_area_max IS NOT NULL AND v_area_min > v_area_max THEN
    SELECT v_area_max, v_area_min INTO v_area_min, v_area_max;
  END IF;

  RETURN jsonb_build_object(
    'city_id',        v_city,
    'sub_city_id',    v_sub_city,
    'purpose',        v_purpose,
    'property_types', v_types,
    'budget_min',     v_budget_min,
    'budget_max',     v_budget_max,
    'bedrooms_min',   nullif(v_criteria ->> 'bedrooms_min', '')::integer,
    'bathrooms_min',  nullif(v_criteria ->> 'bathrooms_min', '')::integer,
    'area_min',       v_area_min,
    'area_max',       v_area_max,
    'move_in_from',   nullif(v_criteria ->> 'move_in_from', '')::date,
    'move_in_to',     nullif(v_criteria ->> 'move_in_to', '')::date,
    'occupant_count', nullif(v_criteria ->> 'occupant_count', '')::integer,
    'notes',          nullif(btrim(coalesce(v_criteria ->> 'notes', '')), ''));
END
$function$
;

CREATE OR REPLACE FUNCTION public._notify_offer_advisor(p_offer uuid, p_template text, p_title text, p_body text, p_skip uuid[] DEFAULT '{}'::uuid[])
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  SELECT r.current_advisor_id, p_template,
         jsonb_build_object('offer_id', o.id, 'listing_id', o.listing_id, 'requirement_id', o.requirement_id),
         p_title, p_body, '/offers/' || o.id
    FROM public.offers o
    JOIN public.property_requirements r ON r.id = o.requirement_id
   WHERE o.id = p_offer
     AND r.current_advisor_id IS NOT NULL
     -- array_remove: `x = ANY (ARRAY[…, NULL])` is NULL, not false, when x matches
     -- nothing, and NOT NULL filters the row out. An on-behalf call has no agent.
     AND NOT (r.current_advisor_id = ANY (array_remove(coalesce(p_skip, '{}'::uuid[]), NULL)));
$function$
;

CREATE OR REPLACE FUNCTION public._offer_actor_role(p_side text)
 RETURNS "OfferActorRole"
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT (CASE p_side
            WHEN 'tenant'   THEN 'customer'
            WHEN 'customer' THEN 'customer'
            WHEN 'owner'    THEN 'property'
            WHEN 'property' THEN 'property'
          END)::public."OfferActorRole"
$function$
;

CREATE OR REPLACE FUNCTION public._offer_party(p_offer uuid, p_uid uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_responder uuid;
  v_profile   uuid;
BEGIN
  IF p_uid IS NULL THEN RETURN NULL; END IF;
  SELECT coalesce(l.local_broker_id, l.owner_id), c.profile_id
    INTO v_responder, v_profile
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    LEFT JOIN public.customers c ON c.id = o.customer_id
   WHERE o.id = p_offer;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_uid = v_responder THEN RETURN 'owner'; END IF;
  IF p_uid = v_profile THEN RETURN 'tenant'; END IF;
  RETURN NULL;
END
$function$
;

CREATE OR REPLACE FUNCTION public._offer_requirement_ready(p_requirement uuid, p_actor uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_req     record;
  v_advisor uuid;
BEGIN
  SELECT r.id, r.status, r.purpose, r.current_advisor_id INTO v_req
    FROM public.property_requirements r WHERE r.id = p_requirement FOR UPDATE;
  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'requirement_not_found' USING ERRCODE = 'P0002';
  END IF;

  v_advisor := v_req.current_advisor_id;
  IF v_advisor IS NULL AND v_req.status IN ('new', 'qualifying', 'active', 'paused') THEN
    v_advisor := public.resolve_requirement_advisor(p_requirement);
    IF v_advisor IS NOT NULL THEN
      PERFORM public._assign_requirement_advisor(p_requirement, v_advisor, 'initial_assignment', p_actor, NULL, NULL);
    END IF;
  END IF;

  IF v_advisor IS NOT NULL AND v_req.status IN ('new', 'qualifying') THEN
    PERFORM public._transition_requirement(p_requirement, 'active', p_actor);
  END IF;
  RETURN v_advisor;
END
$function$
;

CREATE OR REPLACE FUNCTION public._open_reservation(p_listing uuid, p_agreement uuid, p_reserved_at timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  UPDATE public.listing_reservations SET released_at = now(), release_reason = 'withdrawn'
   WHERE listing_id = p_listing AND released_at IS NULL;
  INSERT INTO public.listing_reservations (listing_id, agreement_id, reserved_at, deadline_at)
  VALUES (p_listing, p_agreement, p_reserved_at, p_reserved_at + make_interval(hours => public._cfg('reserve_ttl_hours')::int))
  RETURNING id INTO v_id;
  RETURN v_id;
END
$function$
;

CREATE OR REPLACE FUNCTION public._profile_active(p_profile uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = p_profile
       AND p.assignment_status = 'active'
       AND p.deleted_at IS NULL);
$function$
;

CREATE OR REPLACE FUNCTION public._profile_verified_contacts(p_profile uuid, OUT phone text, OUT email text)
 RETURNS record
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  SELECT CASE WHEN u."phoneNumberVerified" THEN public._normalize_phone(u."phoneNumber") END,
         CASE WHEN u."emailVerified" AND lower(btrim(u.email)) NOT LIKE '%@phone.gezalink.invalid'
              THEN nullif(lower(btrim(u.email)), '') END
    INTO phone, email
    FROM public.ba_user u
   WHERE u.id = p_profile;
END
$function$
;

CREATE OR REPLACE FUNCTION public._register_agreement_photo(p_agreement_id uuid, p_storage_path text, p_file_hash text, p_serial text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor     uuid;
  v_role      public."UserRole";
  v_agreement record;
  v_doc       uuid;
BEGIN
  v_actor := public._require_agreement_capturer(p_agreement_id, 'photo');
  SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = v_actor;
  SELECT * INTO v_agreement FROM public.agreements WHERE id = p_agreement_id FOR UPDATE;
  IF v_agreement.status <> 'owner_signed' THEN
    RAISE EXCEPTION 'invalid_state' USING ERRCODE = 'P0001';
  END IF;
  -- The 4-arg form needs a serial before anything is written.
  IF p_serial IS NOT NULL AND nullif(btrim(p_serial), '') IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.legal_documents (doc_type, listing_id, storage_url, file_hash, uploaded_by_id)
  VALUES ('signed_agreement_photo', v_agreement.listing_id, p_storage_path, p_file_hash, v_actor)
  RETURNING id INTO v_doc;

  PERFORM public._transition_agreement(p_agreement_id, 'photo_uploaded', 'owner_signed');
  UPDATE public.agreements SET photo_document_id = v_doc, updated_at = now() WHERE id = p_agreement_id;

  INSERT INTO public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
  VALUES (p_agreement_id, v_actor, v_role, 'photo_uploaded', now());

  IF p_serial IS NOT NULL THEN
    -- Allocated -> bound_to_agreement; wrong_owner / code_already_consumed /
    -- code_voided / unknown_code raise and roll the photo back with them.
    PERFORM public._bind_agreement_code(p_agreement_id, p_serial, v_actor);
  END IF;

  RETURN jsonb_build_object('id', p_agreement_id, 'status', 'photo_uploaded');
END
$function$
;

CREATE OR REPLACE FUNCTION public._reject_open_payouts(p_transaction_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_n integer;
BEGIN
  PERFORM set_config('gezalink.transition', 'payout', true);
  UPDATE public.payout_requests SET status = 'rejected'
   WHERE transaction_id = p_transaction_id AND status IN ('pending', 'approved', 'payment_submitted');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN v_n;
END
$function$
;

CREATE OR REPLACE FUNCTION public._release_reservation(p_listing uuid, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_n integer;
BEGIN
  UPDATE public.listing_reservations SET released_at = now(), release_reason = p_reason
   WHERE listing_id = p_listing AND released_at IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n > 0;
END
$function$
;

CREATE OR REPLACE FUNCTION public._require_agreement_capturer(p_agreement uuid, p_step text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_a   record;
  v_ok  boolean;
BEGIN
  IF p_step NOT IN ('create', 'edit', 'tenant_signed', 'owner_signed', 'photo') THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  SELECT a.id, a.offer_id, a.filled_by_id, a.listing_id INTO v_a
    FROM public.agreements a WHERE a.id = p_agreement;
  IF v_a.id IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_uid IS NULL OR NOT public._profile_active(v_uid) THEN
    RAISE EXCEPTION 'not_agreement_capturer' USING ERRCODE = 'P0001';
  END IF;
  IF v_a.offer_id IS NULL THEN
    RAISE EXCEPTION 'offer_not_accepted' USING ERRCODE = 'P0001';
  END IF;

  IF p_step = 'create' THEN
    -- raises offer_not_accepted itself
    v_ok := EXISTS (SELECT 1 FROM public._agreement_capturers(v_a.offer_id) c WHERE c.profile_id = v_uid);
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.offers o
                    WHERE o.id = v_a.offer_id AND o.status = 'accepted' AND o.backup_queued_at IS NULL) THEN
      RAISE EXCEPTION 'offer_not_accepted' USING ERRCODE = 'P0001';
    END IF;
    IF p_step IN ('edit', 'tenant_signed') THEN
      v_ok := v_uid = v_a.filled_by_id;
    ELSE
      v_ok := v_uid = v_a.filled_by_id OR v_uid = public._designated_closer(v_a.listing_id);
    END IF;
  END IF;

  IF NOT coalesce(v_ok, false) THEN
    RAISE EXCEPTION 'not_agreement_capturer' USING ERRCODE = 'P0001';
  END IF;
  RETURN v_uid;
END
$function$
;

CREATE OR REPLACE FUNCTION public._require_broker()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v uuid;
begin
  select p.id into v
    from public.profiles p
    join public.local_broker_profiles lb on lb.id = p.id
   where p.id = auth.uid() and p.role = 'local_broker';
  if v is null then raise exception 'not_broker' using errcode = 'P0001'; end if;
  return v;
end $function$
;

CREATE OR REPLACE FUNCTION public._require_showing_executor(p_showing uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NOT NULL AND EXISTS (
       SELECT 1
         FROM public.showing_requests s
         JOIN public.profiles p ON p.id = s.executor_id
        WHERE s.id = p_showing
          AND s.executor_id = v_uid
          AND p.role IN ('advisor', 'local_broker', 'subcity_admin', 'city_admin')
          AND p.assignment_status = 'active'
          AND p.deleted_at IS NULL) THEN
    RETURN v_uid;
  END IF;
  RAISE EXCEPTION 'not_executor' USING ERRCODE = 'P0001';
END
$function$
;

CREATE OR REPLACE FUNCTION public._require_staff(p_roles text[])
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v     uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001';
  END IF;
  SELECT p.id INTO v
    FROM public.profiles p
   WHERE p.id = v_uid
     AND p.role::text = ANY (p_roles)
     AND p.assignment_status <> 'revoked'
     AND p.deleted_at IS NULL;
  IF v IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
  END IF;
  RETURN v;
END
$function$
;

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
$function$
;

CREATE OR REPLACE FUNCTION public._requirement_terminal_cascade(p_requirement uuid, p_to "RequirementStatus", p_deal uuid, p_actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_deal_offer uuid;
  r            record;
  b            record;
  v_title      text;
  v_customer_profile uuid;
BEGIN
  IF p_deal IS NOT NULL THEN
    SELECT t.offer_id INTO v_deal_offer FROM public.listing_transactions t WHERE t.id = p_deal;
  END IF;

  -- Blocking conditions first, before anything moves.
  IF EXISTS (SELECT 1 FROM public.showing_requests s
              WHERE s.requirement_id = p_requirement AND s.status = 'in_progress') THEN
    RAISE EXCEPTION 'showing_in_progress' USING ERRCODE = 'P0001';
  END IF;
  IF p_to IN ('cancelled', 'expired') AND EXISTS (
       SELECT 1 FROM public.offers o
         JOIN public.agreements a ON a.offer_id = o.id
        WHERE o.requirement_id = p_requirement AND o.status = 'accepted'
          AND a.status IN ('tenant_signed', 'owner_signed', 'photo_uploaded', 'verified')) THEN
    RAISE EXCEPTION 'requirement_has_signed_agreement' USING ERRCODE = 'P0001';
  END IF;

  SELECT c.profile_id INTO v_customer_profile
    FROM public.property_requirements pr JOIN public.customers c ON c.id = pr.customer_id
   WHERE pr.id = p_requirement;

  -- Open offers -> withdrawn(requirement_closed); the property side is told.
  FOR r IN
    SELECT o.id, o.listing_id, coalesce(l.local_broker_id, l.owner_id) AS responder
      FROM public.offers o JOIN public.listings l ON l.id = o.listing_id
     WHERE o.requirement_id = p_requirement AND o.status IN ('draft', 'submitted', 'countered')
     ORDER BY o.created_at
  LOOP
    PERFORM public._transition_offer(r.id, 'withdrawn', p_actor, 'requirement_closed');
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (r.responder, 'offer_withdrawn', jsonb_build_object('offer_id', r.id, 'listing_id', r.listing_id),
            'Offer withdrawn', 'A customer''s search closed, so their offer was withdrawn.', '/offers/' || r.id);
  END LOOP;

  -- Accepted offers other than the deal's -> fell_through, with the
  -- report_fall_through listing reopen (B3 guard: only the reserve holder reopens).
  FOR r IN
    SELECT o.id, o.listing_id, o.backup_queued_at, l.is_single_unit, l.status AS listing_status, l.title,
           coalesce(l.local_broker_id, l.owner_id) AS responder
      FROM public.offers o JOIN public.listings l ON l.id = o.listing_id
     WHERE o.requirement_id = p_requirement AND o.status = 'accepted'
       AND o.id IS DISTINCT FROM v_deal_offer
     ORDER BY o.created_at
       FOR UPDATE OF l
  LOOP
    PERFORM public._transition_offer(r.id, 'fell_through', p_actor);

    IF r.is_single_unit AND r.backup_queued_at IS NULL THEN
      IF r.listing_status = 'reserved' THEN
        IF public._transition_listing(r.listing_id, 'active', 'reserved') THEN
          PERFORM public._release_reservation(r.listing_id, 'fell_through');
        END IF;
        FOR b IN
          SELECT o2.id, c2.profile_id AS recipient
            FROM public.offers o2 LEFT JOIN public.customers c2 ON c2.id = o2.customer_id
           WHERE o2.listing_id = r.listing_id AND o2.backup_queued_at IS NOT NULL
        LOOP
          UPDATE public.offers SET backup_queued_at = NULL, updated_at = now() WHERE id = b.id;
          INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
          VALUES (b.recipient, 'reservation_lapsed', jsonb_build_object('offer_id', b.id, 'listing_id', r.listing_id),
                  'Listing available again',
                  'A reservation on a listing you offered on fell through — the listing is open again and your offer is active.',
                  '/offers/' || b.id);
        END LOOP;
      ELSIF r.listing_status = 'under_offer' AND NOT EXISTS (
              SELECT 1 FROM public.offers o3
               WHERE o3.listing_id = r.listing_id AND o3.id <> r.id AND o3.status = 'accepted') THEN
        PERFORM public._transition_listing(r.listing_id, 'active', 'under_offer');
      END IF;
    END IF;

    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (r.responder, 'offer_fell_through', jsonb_build_object('offer_id', r.id, 'listing_id', r.listing_id),
            'Arrangement fell through',
            'The customer''s search closed, so their accepted offer on "' || coalesce(r.title, 'a listing')
              || '" fell through — this is not a rejection of your terms.',
            '/offers/' || r.id);
  END LOOP;

  -- Showings not yet started -> cancelled(requirement_closed); slot released by
  -- _transition_showing; executor and customer told.
  FOR r IN
    SELECT s.id, s.executor_id, l.title
      FROM public.showing_requests s JOIN public.listings l ON l.id = s.listing_id
     WHERE s.requirement_id = p_requirement AND s.status IN ('requested', 'confirmed')
     ORDER BY s.created_at
  LOOP
    PERFORM public._transition_showing(r.id, 'cancelled', p_actor, 'requirement_closed');
    IF r.executor_id IS NOT NULL THEN
      INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      VALUES (r.executor_id, 'showing_cancelled_rep', jsonb_build_object('showing_id', r.id),
              'Showing cancelled',
              'The showing for "' || coalesce(r.title, 'the property') || '" was cancelled: the customer''s search closed.',
              NULL);
    END IF;
    IF v_customer_profile IS NOT NULL THEN
      INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      VALUES (v_customer_profile, 'showing_cancelled_tenant', jsonb_build_object('showing_id', r.id),
              'Showing cancelled',
              'Your showing for "' || coalesce(r.title, 'the property') || '" was cancelled.',
              '/appointments');
    END IF;
  END LOOP;

  UPDATE public.follow_ups
     SET status = 'cancelled', completed_at = now(), updated_at = now()
   WHERE requirement_id = p_requirement AND status = 'scheduled';

  -- Lister verification tasks stay open (about the listing); the customer is never changed.
END
$function$
;

CREATE OR REPLACE FUNCTION public._reschedule_showing(p_showing uuid, p_start timestamp with time zone, p_actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  SELECT s.id, s.status, s.listing_id, s.executor_id, s.requirement_id,
         s.scheduled_at, s.code_verified_at, c.profile_id AS customer_profile
    INTO v_s FROM public.showing_requests s
    LEFT JOIN public.customers c ON c.id = s.customer_id
   WHERE s.id = p_showing FOR UPDATE OF s;
  IF v_s.id IS NULL THEN
    RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_s.status::text NOT IN ('requested', 'confirmed')
     OR v_s.code_verified_at IS NOT NULL THEN
    RAISE EXCEPTION 'already_started' USING ERRCODE = 'P0001', DETAIL = format('showing %s', p_showing);
  END IF;
  IF v_s.executor_id IS NULL THEN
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
      VALUES (v_s.executor_id, 'showing_scheduled', p_start, v_end, p_showing);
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

  IF v_s.customer_profile IS NOT NULL AND v_s.customer_profile IS DISTINCT FROM p_actor THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_s.customer_profile, 'showing_rescheduled', jsonb_build_object('showing_id', p_showing),
            'Showing rescheduled',
            'Your showing for ' || coalesce(v_title, 'the property') || ' has been moved to '
              || to_char(p_start, 'Mon DD, HH24:MI') || '.', NULL);
  END IF;
  -- The conductor hears about a move someone else made; so does the advisor.
  IF v_s.executor_id IS DISTINCT FROM p_actor THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_s.executor_id, 'showing_rescheduled_rep', jsonb_build_object('showing_id', p_showing),
            'Showing rescheduled',
            'The showing for "' || coalesce(v_title, 'the property') || '" was moved to '
              || to_char(p_start, 'Mon DD, HH24:MI') || '.', NULL);
  END IF;
  IF v_advisor IS NOT NULL AND v_advisor IS DISTINCT FROM p_actor
     AND v_advisor IS DISTINCT FROM v_s.executor_id THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_advisor, 'showing_rescheduled_rep', jsonb_build_object('showing_id', p_showing),
            'Showing rescheduled',
            'A showing of "' || coalesce(v_title, 'a property') || '" for your customer was moved to '
              || to_char(p_start, 'Mon DD, HH24:MI') || '.', NULL);
  END IF;
END
$function$
;

CREATE OR REPLACE FUNCTION public._set_listing_deal(p_listing uuid, p_price numeric, p_expires_at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cur public.listing_promotions;
BEGIN
  SELECT * INTO v_cur FROM public.listing_promotions
   WHERE listing_id = p_listing AND kind = 'deal' AND cleared_at IS NULL FOR UPDATE;

  IF p_price IS NULL THEN
    IF FOUND THEN
      UPDATE public.listing_promotions SET cleared_at = now() WHERE id = v_cur.id;
    END IF;
    RETURN;
  END IF;

  IF FOUND THEN
    IF v_cur.price IS NOT DISTINCT FROM p_price AND v_cur.ends_at IS NOT DISTINCT FROM p_expires_at THEN
      RETURN;
    END IF;
    UPDATE public.listing_promotions SET cleared_at = now() WHERE id = v_cur.id;
  END IF;
  INSERT INTO public.listing_promotions (listing_id, kind, price, starts_at, ends_at)
  VALUES (p_listing, 'deal', p_price, now(), coalesce(p_expires_at, now()));
END
$function$
;

CREATE OR REPLACE FUNCTION public._slot_bounds(p_date date, p_idx integer, OUT start_at timestamp with time zone, OUT end_at timestamp with time zone)
 RETURNS record
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
begin
  case p_idx
    when 1 then start_at := (p_date || ' 06:00')::timestamptz; end_at := (p_date || ' 09:00')::timestamptz;
    when 2 then start_at := (p_date || ' 09:00')::timestamptz; end_at := (p_date || ' 12:00')::timestamptz;
    when 3 then start_at := (p_date || ' 14:00')::timestamptz; end_at := (p_date || ' 17:00')::timestamptz;
    when 4 then start_at := (p_date || ' 17:00')::timestamptz; end_at := (p_date || ' 20:00')::timestamptz;
    else raise exception 'invalid_input' using errcode = 'P0001';
  end case;
end $function$
;

CREATE OR REPLACE FUNCTION public._slot_index(p_ts timestamp with time zone)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case extract(hour from p_ts)::int
           when 6 then 1 when 9 then 2 when 14 then 3 when 17 then 4 else 0 end;
$function$
;

CREATE OR REPLACE FUNCTION public._staff_active(p_profile uuid, p_role "UserRole")
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.staff_assignments s
     WHERE s.profile_id = p_profile AND s.role = p_role AND s.status = 'active');
$function$
;

CREATE OR REPLACE FUNCTION public._store_customer_phone_otp(p_requirement uuid, p_actor uuid, p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_req     record;
  v_contact record;
  v_salt    text := md5(random()::text || clock_timestamp()::text);
  v_exp     timestamptz := now() + interval '10 minutes';
BEGIN
  IF p_code IS NULL OR p_code !~ '^[0-9]{6}$' THEN RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001'; END IF;
  IF NOT public._guest_offer_authority(p_actor, p_requirement) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0003';
  END IF;

  SELECT r.id, r.status, r.customer_id, c.profile_id INTO v_req
    FROM public.property_requirements r JOIN public.customers c ON c.id = r.customer_id
   WHERE r.id = p_requirement;
  IF v_req.profile_id IS NOT NULL THEN RAISE EXCEPTION 'customer_registered' USING ERRCODE = 'P0001'; END IF;
  IF v_req.status NOT IN ('active', 'paused') THEN RAISE EXCEPTION 'requirement_not_active' USING ERRCODE = 'P0001'; END IF;

  SELECT cc.id, cc.value INTO v_contact
    FROM public.customer_contacts cc
   WHERE cc.customer_id = v_req.customer_id AND cc.kind = 'phone'
   ORDER BY cc.is_primary DESC, cc.created_at LIMIT 1;
  IF v_contact.id IS NULL THEN RAISE EXCEPTION 'customer_has_no_phone' USING ERRCODE = 'P0001'; END IF;

  IF (SELECT count(*) FROM public.customer_phone_otps o
       WHERE o.customer_id = v_req.customer_id AND o.created_at > now() - interval '1 hour') >= 5 THEN
    RAISE EXCEPTION 'otp_rate_limited' USING ERRCODE = 'P0001';
  END IF;

  -- Only the newest code is live.
  UPDATE public.customer_phone_otps SET consumed_at = now()
   WHERE customer_id = v_req.customer_id AND requirement_id = p_requirement AND consumed_at IS NULL;

  INSERT INTO public.customer_phone_otps (customer_id, requirement_id, contact_id, issued_by_id, code_salt, code_hash, expires_at)
  VALUES (v_req.customer_id, p_requirement, v_contact.id, p_actor, v_salt, public._guest_hash(p_code, v_salt), v_exp);

  RETURN jsonb_build_object('phone', v_contact.value, 'expires_at', v_exp);
END
$function$
;

CREATE OR REPLACE FUNCTION public._transition_agreement(p_id uuid, p_to "AgreementStatus", p_from "AgreementStatus" DEFAULT NULL::"AgreementStatus")
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cur public."AgreementStatus";
BEGIN
  SELECT a.status INTO v_cur FROM public.agreements a WHERE a.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'agreement_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_cur IS NOT DISTINCT FROM p_to OR (p_from IS NOT NULL AND v_cur IS DISTINCT FROM p_from) THEN
    RETURN false;
  END IF;
  PERFORM set_config('gezalink.transition', 'agreement', true);
  UPDATE public.agreements SET status = p_to, updated_at = now() WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN true;
END
$function$
;

CREATE OR REPLACE FUNCTION public._transition_agreement_code(p_id uuid, p_to "AgreementCodeStatus", p_from "AgreementCodeStatus" DEFAULT NULL::"AgreementCodeStatus")
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cur public."AgreementCodeStatus";
BEGIN
  SELECT c.status INTO v_cur FROM public.agreement_codes c WHERE c.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'code_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_cur IS NOT DISTINCT FROM p_to OR (p_from IS NOT NULL AND v_cur IS DISTINCT FROM p_from) THEN
    RETURN false;
  END IF;
  PERFORM set_config('gezalink.transition', 'agreement_code', true);
  UPDATE public.agreement_codes SET status = p_to WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN true;
END
$function$
;

CREATE OR REPLACE FUNCTION public._transition_customer(p_id uuid, p_to "CustomerStatus", p_actor uuid, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_from   public."CustomerStatus";
  v_merged uuid;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  SELECT c.status, c.merged_into_id INTO v_from, v_merged FROM public.customers c WHERE c.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'customer_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_from = p_to THEN
    RAISE EXCEPTION 'illegal_transition' USING ERRCODE = 'P0001',
      DETAIL = format('customer %s: %s -> %s', p_id, v_from, p_to);
  END IF;
  IF v_merged IS NOT NULL AND p_to <> 'inactive' THEN
    RAISE EXCEPTION 'customer_merged' USING ERRCODE = 'P0001', DETAIL = format('customer %s', p_id);
  END IF;
  IF p_to = 'blocked' AND v_reason IS NULL THEN
    RAISE EXCEPTION 'block_reason_required' USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('gezalink.transition', 'customer', true);
  UPDATE public.customers
     SET status = p_to,
         blocked_reason = CASE WHEN p_to = 'blocked' THEN v_reason END,
         updated_at = now()
   WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('customer_status_changed', 'customer', p_id, p_actor,
          jsonb_build_object('status', v_from), jsonb_build_object('status', p_to), v_reason);
END
$function$
;

CREATE OR REPLACE FUNCTION public._transition_deal(p_id uuid, p_to "DealVerificationStatus", p_from "DealVerificationStatus" DEFAULT NULL::"DealVerificationStatus")
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cur public."DealVerificationStatus";
BEGIN
  SELECT t.verification_status INTO v_cur FROM public.listing_transactions t WHERE t.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'deal_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_cur IS NOT DISTINCT FROM p_to OR (p_from IS NOT NULL AND v_cur IS DISTINCT FROM p_from) THEN
    RETURN false;
  END IF;
  PERFORM set_config('gezalink.transition', 'deal', true);
  UPDATE public.listing_transactions SET verification_status = p_to WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN true;
END
$function$
;

CREATE OR REPLACE FUNCTION public._transition_listing(p_id uuid, p_to "ListingStatus", p_from "ListingStatus" DEFAULT NULL::"ListingStatus")
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cur public."ListingStatus";
BEGIN
  SELECT l.status INTO v_cur FROM public.listings l WHERE l.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_cur IS NOT DISTINCT FROM p_to OR (p_from IS NOT NULL AND v_cur IS DISTINCT FROM p_from) THEN
    RETURN false;
  END IF;

  PERFORM set_config('gezalink.transition', 'listing', true);
  UPDATE public.listings SET status = p_to, updated_at = now() WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN true;
END
$function$
;

CREATE OR REPLACE FUNCTION public._transition_listings(p_ids uuid[], p_to "ListingStatus", p_from "ListingStatus")
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_n integer;
BEGIN
  PERFORM set_config('gezalink.transition', 'listing', true);
  UPDATE public.listings SET status = p_to, updated_at = now()
   WHERE id = ANY (p_ids) AND status = p_from AND p_from IS DISTINCT FROM p_to;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN v_n;
END
$function$
;

CREATE OR REPLACE FUNCTION public._transition_offer(p_id uuid, p_to "OfferStatus", p_actor uuid, p_close_reason "OfferCloseReason" DEFAULT NULL::"OfferCloseReason")
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_from public."OfferStatus";
BEGIN
  SELECT o.status INTO v_from FROM public.offers o WHERE o.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_from IS NOT DISTINCT FROM p_to THEN
    RAISE EXCEPTION 'illegal_transition' USING ERRCODE = 'P0001',
      DETAIL = format('offer %s: %s -> %s', p_id, coalesce(v_from::text, 'NULL'), p_to);
  END IF;
  -- The three ends that need a why (Phase 1.5 status table); no other target takes one.
  IF p_to IN ('rejected', 'withdrawn', 'expired') AND p_close_reason IS NULL THEN
    RAISE EXCEPTION 'close_reason_required' USING ERRCODE = 'P0001';
  END IF;
  IF p_to NOT IN ('rejected', 'withdrawn', 'expired') AND p_close_reason IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('gezalink.transition', 'offer', true);
  UPDATE public.offers
     SET status = p_to, close_reason = p_close_reason, updated_at = now()
   WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);
END
$function$
;

CREATE OR REPLACE FUNCTION public._transition_payout(p_id uuid, p_to "PayoutStatus", p_from "PayoutStatus" DEFAULT NULL::"PayoutStatus")
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cur public."PayoutStatus";
BEGIN
  SELECT p.status INTO v_cur FROM public.payout_requests p WHERE p.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'payout_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_cur IS NOT DISTINCT FROM p_to OR (p_from IS NOT NULL AND v_cur IS DISTINCT FROM p_from) THEN
    RETURN false;
  END IF;
  PERFORM set_config('gezalink.transition', 'payout', true);
  UPDATE public.payout_requests SET status = p_to WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN true;
END
$function$
;

CREATE OR REPLACE FUNCTION public._transition_requirement(p_id uuid, p_to "RequirementStatus", p_actor uuid, p_reason "RequirementCloseReason" DEFAULT NULL::"RequirementCloseReason", p_note text DEFAULT NULL::text, p_deal uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_req       record;
  v_note      text := nullif(btrim(coalesce(p_note, '')), '');
  v_terminal  boolean := p_to IN ('fulfilled', 'cancelled', 'expired');
  v_deal      record;
BEGIN
  SELECT r.id, r.status, r.customer_id, r.current_advisor_id, r.purpose INTO v_req
    FROM public.property_requirements r WHERE r.id = p_id FOR UPDATE;
  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'requirement_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_req.status = p_to THEN
    RAISE EXCEPTION 'illegal_transition' USING ERRCODE = 'P0001',
      DETAIL = format('requirement %s: %s -> %s', p_id, v_req.status, p_to);
  END IF;

  -- Argument shape: a reason only for cancelled/expired, a deal only for fulfilled.
  IF p_reason IS NOT NULL AND p_to NOT IN ('cancelled', 'expired') THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  IF p_deal IS NOT NULL AND p_to <> 'fulfilled' THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  -- Preconditions.
  IF p_to = 'active' THEN
    IF v_req.current_advisor_id IS NULL THEN
      RAISE EXCEPTION 'advisor_required' USING ERRCODE = 'P0001';
    END IF;
    IF v_req.purpose IS NULL THEN
      RAISE EXCEPTION 'purpose_required' USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.customers c
                    WHERE c.id = v_req.customer_id AND nullif(btrim(c.full_name), '') IS NOT NULL) THEN
      RAISE EXCEPTION 'customer_name_required' USING ERRCODE = 'P0001';
    END IF;
  ELSIF p_to = 'fulfilled' THEN
    IF p_deal IS NULL THEN
      RAISE EXCEPTION 'deal_required' USING ERRCODE = 'P0001';
    END IF;
    SELECT t.id, t.offer_id, o.requirement_id INTO v_deal
      FROM public.listing_transactions t LEFT JOIN public.offers o ON o.id = t.offer_id
     WHERE t.id = p_deal;
    IF v_deal.id IS NULL THEN
      RAISE EXCEPTION 'deal_not_found' USING ERRCODE = 'P0002';
    END IF;
    -- A deal with an offer must be this requirement's. An offer-less deal is the
    -- pre-workflow legacy shape.
    IF v_deal.offer_id IS NOT NULL AND v_deal.requirement_id IS DISTINCT FROM p_id THEN
      RAISE EXCEPTION 'deal_requirement_mismatch' USING ERRCODE = 'P0001';
    END IF;
  ELSIF p_to = 'cancelled' THEN
    IF p_reason IS NULL THEN
      RAISE EXCEPTION 'close_reason_required' USING ERRCODE = 'P0001';
    END IF;
    IF p_reason = 'other' AND v_note IS NULL THEN
      RAISE EXCEPTION 'close_note_required' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  PERFORM set_config('gezalink.transition', 'requirement', true);
  UPDATE public.property_requirements
     SET status            = p_to,
         closed_at         = CASE WHEN v_terminal THEN now() END,
         closed_by_id      = CASE WHEN v_terminal THEN p_actor END,
         close_reason      = CASE WHEN v_terminal THEN p_reason END,
         close_note        = CASE WHEN v_terminal THEN v_note END,
         fulfilled_deal_id = CASE WHEN p_to = 'fulfilled' THEN p_deal END,
         updated_at        = now()
   WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);

  -- Deviation 7: the cascade, except while Phase 1.8 re-creates history.
  IF v_terminal AND coalesce(current_setting('gezalink.backfill', true), '') <> 'on' THEN
    PERFORM public._requirement_terminal_cascade(p_id, p_to, p_deal, p_actor);
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('requirement_status_changed', 'property_requirement', p_id, p_actor,
          jsonb_build_object('status', v_req.status),
          jsonb_strip_nulls(jsonb_build_object('status', p_to, 'close_reason', p_reason, 'fulfilled_deal_id', p_deal)),
          v_note);
END
$function$
;

CREATE OR REPLACE FUNCTION public._transition_showing(p_id uuid, p_to "ShowingStatus", p_actor uuid, p_cancel_reason "ShowingCancelReason" DEFAULT NULL::"ShowingCancelReason")
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_from     public."ShowingStatus";
  v_executor uuid;
  v_executed uuid;
BEGIN
  SELECT s.status, s.executor_id, s.executed_by_id INTO v_from, v_executor, v_executed
    FROM public.showing_requests s WHERE s.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_from IS NOT DISTINCT FROM p_to THEN
    RAISE EXCEPTION 'illegal_transition' USING ERRCODE = 'P0001',
      DETAIL = format('showing %s: %s -> %s', p_id, coalesce(v_from::text, 'NULL'), p_to);
  END IF;
  IF p_to = 'cancelled' AND p_cancel_reason IS NULL THEN
    RAISE EXCEPTION 'cancel_reason_required' USING ERRCODE = 'P0001';
  END IF;
  IF p_to <> 'cancelled' AND p_cancel_reason IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  -- Deviation 6: who ran it is stamped by the transition that starts it.
  IF p_to = 'in_progress' AND v_executed IS NULL AND v_executor IS NULL
     AND coalesce(current_setting('gezalink.backfill', true), '') <> 'on' THEN
    RAISE EXCEPTION 'executor_required' USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('gezalink.transition', 'showing', true);
  UPDATE public.showing_requests
     SET status      = p_to,
         cancel_reason  = p_cancel_reason,
         executed_by_id = CASE WHEN p_to = 'in_progress' THEN coalesce(executed_by_id, executor_id)
                               ELSE executed_by_id END,
         updated_at     = now()
   WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);

  IF p_to IN ('cancelled', 'no_show') THEN
    DELETE FROM public.calendar_slots WHERE showing_request_id = p_id;
  END IF;
END
$function$
;

CREATE OR REPLACE FUNCTION public._trg_deal_agreed_variance()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.agreed_amount_variance_pct := public._deal_agreed_variance(NEW.offer_id, NEW.closing_price);
  RETURN NEW;
END
$function$
;

CREATE OR REPLACE FUNCTION public._trg_payout_dispute_hold()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.status IN ('approved', 'payment_submitted', 'settled')
     AND EXISTS (SELECT 1 FROM public.disputes d
                  WHERE d.subject_type = 'payout' AND d.subject_id = NEW.id AND d.status = 'pending') THEN
    RAISE EXCEPTION 'payout_on_hold' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$function$
;

CREATE OR REPLACE FUNCTION public._update_requirement_criteria(p_requirement uuid, p_patch jsonb, p_actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_req     record;
  v_patch   jsonb := coalesce(p_patch, '{}'::jsonb);
  v_current jsonb;
  v_merged  jsonb;
  v_n       jsonb;
BEGIN
  SELECT r.id, r.status, r.purpose, r.property_types, r.city_id, r.primary_sub_city_id,
         r.budget_min, r.budget_max, r.bedrooms_min, r.bathrooms_min, r.area_min, r.area_max,
         r.move_in_from, r.move_in_to, r.occupant_count, r.notes
    INTO v_req
    FROM public.property_requirements r
   WHERE r.id = p_requirement
     FOR UPDATE;
  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'requirement_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_req.status IN ('fulfilled', 'cancelled', 'expired') THEN
    RAISE EXCEPTION 'requirement_closed' USING ERRCODE = 'P0001',
      DETAIL = format('requirement %s is %s', p_requirement, v_req.status);
  END IF;

  v_current := jsonb_build_object(
    'sub_city_id',    v_req.primary_sub_city_id,
    'purpose',        v_req.purpose,
    'property_types', to_jsonb(v_req.property_types),
    'budget_min',     v_req.budget_min,
    'budget_max',     v_req.budget_max,
    'bedrooms_min',   v_req.bedrooms_min,
    'bathrooms_min',  v_req.bathrooms_min,
    'area_min',       v_req.area_min,
    'area_max',       v_req.area_max,
    'move_in_from',   v_req.move_in_from,
    'move_in_to',     v_req.move_in_to,
    'occupant_count', v_req.occupant_count,
    'notes',          v_req.notes);

  -- `||` is a key-wise override: a key present in the patch wins (including an
  -- explicit null), a key absent from it keeps the current value.
  v_merged := v_current || v_patch;
  -- The row's own city is the fallback, so clearing a sub-city keeps the
  -- requirement where it is filed rather than re-running the create-time rule.
  v_n := public._normalize_requirement_criteria(v_merged, v_req.city_id);

  IF v_req.status IN ('active', 'paused') AND (v_n ->> 'purpose') IS NULL THEN
    RAISE EXCEPTION 'purpose_required' USING ERRCODE = 'P0001',
      DETAIL = format('requirement %s is %s and must keep a purpose', p_requirement, v_req.status);
  END IF;

  UPDATE public.property_requirements
     SET purpose             = (v_n ->> 'purpose')::public."ListingPurpose",
         property_types      = (SELECT coalesce(array_agg(e::public."PropertyType" ORDER BY e),
                                                '{}'::public."PropertyType"[])
                                  FROM jsonb_array_elements_text(v_n -> 'property_types') e),
         city_id             = (v_n ->> 'city_id')::uuid,
         primary_sub_city_id = (v_n ->> 'sub_city_id')::uuid,
         budget_min          = (v_n ->> 'budget_min')::numeric,
         budget_max          = (v_n ->> 'budget_max')::numeric,
         bedrooms_min        = (v_n ->> 'bedrooms_min')::integer,
         bathrooms_min       = (v_n ->> 'bathrooms_min')::integer,
         area_min            = (v_n ->> 'area_min')::integer,
         area_max            = (v_n ->> 'area_max')::integer,
         move_in_from        = (v_n ->> 'move_in_from')::date,
         move_in_to          = (v_n ->> 'move_in_to')::date,
         occupant_count      = (v_n ->> 'occupant_count')::integer,
         notes               = v_n ->> 'notes',
         updated_at          = now()
   WHERE id = p_requirement;
END
$function$
;

CREATE OR REPLACE FUNCTION public._warn_expiring_requirements(p_active_days integer, p_warn_days integer)
 RETURNS TABLE(requirement_id uuid, expires_on date)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
                          AND o.status IN ('draft', 'submitted', 'countered', 'accepted'))
       AND NOT EXISTS (SELECT 1 FROM public.showing_requests s
                        WHERE s.requirement_id = pr.id
                          AND s.status IN ('requested', 'confirmed', 'in_progress'))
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
$function$
;

CREATE OR REPLACE FUNCTION public.abandon_deal(p_deal_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b            uuid := auth.uid();
  v_role       public."UserRole";
  v_reason     text := nullif(btrim(p_reason), '');
  v_t          record;
  v_listing    record;
  v_offer      record;
  v_code       record;
  v_reopened   boolean := false;
  v_unqueued   integer := 0;
  r            record;
BEGIN
  IF b IS NULL OR NOT public._profile_active(b) THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = 'P0001';
  END IF;
  SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = b;

  SELECT * INTO v_t FROM public.listing_transactions t WHERE t.id = p_deal_id FOR UPDATE;
  IF v_t.id IS NULL THEN RAISE EXCEPTION 'deal_not_found' USING ERRCODE = 'P0002'; END IF;

  -- The listing row serializes this against any other writer of the same listing.
  SELECT l.id, l.title, l.status, l.is_single_unit, l.deleted_at, sc.city_id AS city_id
    INTO v_listing
    FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id
   WHERE l.id = v_t.listing_id FOR UPDATE OF l;

  IF b IS DISTINCT FROM v_t.executed_by_id
     AND public._designated_closer(v_t.listing_id) IS DISTINCT FROM b
     AND v_role IS DISTINCT FROM 'super_admin'
     AND NOT (v_role = 'city_admin' AND public._staff_active(b, 'city_admin') AND EXISTS (
            SELECT 1 FROM public.city_admin_profiles ca WHERE ca.id = b AND ca.assigned_city_id = v_listing.city_id)) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0003';
  END IF;
  IF v_reason IS NULL THEN RAISE EXCEPTION 'reason_required' USING ERRCODE = 'P0001'; END IF;
  IF v_t.verification_status IS DISTINCT FROM 'correction_requested' THEN
    RAISE EXCEPTION 'deal_not_correctable' USING ERRCODE = 'P0001';
  END IF;

  SELECT o.id, o.status, o.backup_queued_at, o.customer_id INTO v_offer
    FROM public.offers o WHERE o.id = v_t.offer_id FOR UPDATE;

  PERFORM public._transition_deal(p_deal_id, 'abandoned', 'correction_requested');
  UPDATE public.listing_transactions
     SET abandoned_at = now(), abandoned_by_id = b, abandon_reason = v_reason
   WHERE id = p_deal_id;
  PERFORM public._reject_open_payouts(p_deal_id);

  IF v_offer.status = 'accepted' THEN
    PERFORM public._transition_offer(v_offer.id, 'fell_through', b);
    INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type)
    VALUES (v_offer.id, b, 'property', 'fell_through');
  END IF;

  -- Reverse the close: the listing returns to the market and the single-unit queue moves up.
  IF v_listing.deleted_at IS NULL AND v_listing.status IN ('rented', 'sold', 'closed') THEN
    v_reopened := public._transition_listing(v_listing.id, 'active', v_listing.status);
    IF v_reopened THEN
      UPDATE public.listings
         SET is_public = true, expires_at = now() + interval '30 days', updated_at = now()
       WHERE id = v_listing.id;
    END IF;
  END IF;
  PERFORM public._release_reservation(v_listing.id, 'fell_through');

  IF v_reopened AND v_listing.is_single_unit THEN
    FOR r IN
      SELECT o2.id, c2.profile_id AS recipient
        FROM public.offers o2 LEFT JOIN public.customers c2 ON c2.id = o2.customer_id
       WHERE o2.listing_id = v_listing.id AND o2.backup_queued_at IS NOT NULL AND o2.id <> v_offer.id
    LOOP
      UPDATE public.offers SET backup_queued_at = NULL, updated_at = now() WHERE id = r.id;
      v_unqueued := v_unqueued + 1;
      -- A phone-only customer has no profile to notify.
      IF r.recipient IS NOT NULL THEN
        INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
        VALUES (r.recipient, 'reservation_lapsed',
                jsonb_build_object('offer_id', r.id, 'listing_id', v_listing.id),
                'Listing available again',
                'A deal on a listing you offered on fell through — the listing is open again and your offer is active.',
                '/offers/' || r.id);
      END IF;
    END LOOP;
  END IF;

  -- The paper agreement's code is spent on a dead deal: void it (ck_code_bound requires the
  -- agreement link to go with the bound states, so it is released in the same statement).
  SELECT c.id INTO v_code FROM public.agreement_codes c
    JOIN public.agreements a ON a.id = c.agreement_id
   WHERE a.transaction_id = p_deal_id AND c.status = 'consumed_on_deal' FOR UPDATE OF c;
  IF v_code.id IS NOT NULL THEN
    PERFORM set_config('gezalink.transition', 'agreement_code', true);
    UPDATE public.agreement_codes
       SET status = 'voided', agreement_id = NULL, voided_at = now(), voided_by_id = b,
           void_reason = 'deal_abandoned: ' || v_reason
     WHERE id = v_code.id;
    PERFORM set_config('gezalink.transition', '', true);
  END IF;

  UPDATE public.lease_contracts SET is_active = false, updated_at = now() WHERE transaction_id = p_deal_id;

  -- Who hears about it: the closer, the advisor on the requirement, and the customer.
  IF v_t.executed_by_id IS DISTINCT FROM b THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_t.executed_by_id, 'deal_abandoned',
            jsonb_build_object('transaction_id', p_deal_id, 'listing_id', v_listing.id),
            'Deal abandoned',
            'The deal on "' || coalesce(v_listing.title, 'a listing') || '" was abandoned: ' || v_reason,
            '/admin/transactions/' || p_deal_id::text);
  END IF;
  PERFORM public._notify_offer_advisor(v_offer.id, 'deal_abandoned_advisor', 'Deal abandoned',
    'The deal on "' || coalesce(v_listing.title, 'a listing') || '" was abandoned (' || v_reason
      || '). The customer''s search is still open.', ARRAY[b]);
  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  SELECT c.profile_id, 'offer_fell_through',
         jsonb_build_object('offer_id', v_offer.id, 'listing_id', v_listing.id),
         'Arrangement fell through',
         'The deal on "' || coalesce(v_listing.title, 'a listing') || '" did not go through. Your GezaLink advisor will follow up.',
         '/offers/' || v_offer.id::text
    FROM public.customers c WHERE c.id = v_offer.customer_id AND c.profile_id IS NOT NULL;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('status_change', 'listing_transaction', p_deal_id, b,
    jsonb_build_object('verification_status', 'correction_requested', 'listing_status', v_listing.status),
    jsonb_build_object('verification_status', 'abandoned', 'reason', v_reason,
      'listing_reopened', v_reopened, 'offer_id', v_offer.id, 'code_voided', v_code.id IS NOT NULL,
      'backup_offers_unqueued', v_unqueued),
    'Deal abandoned: ' || v_reason);

  RETURN jsonb_build_object('transaction_id', p_deal_id, 'status', 'abandoned',
                            'listing_reopened', v_reopened, 'backup_offers_unqueued', v_unqueued);
END
$function$
;

CREATE OR REPLACE FUNCTION public.apply_for_broker(p_phone text, p_sub_city_id uuid, p_note text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_role public."UserRole";
begin
  if auth.uid() is null then
    raise exception 'unauthenticated';
  end if;

  select role into v_role from public.profiles where id = auth.uid();
  if v_role = 'local_broker' then
    raise exception 'already_broker';
  end if;
  if not exists (select 1 from public.sub_cities where id = p_sub_city_id) then
    raise exception 'invalid_sub_city';
  end if;
  if exists (
    select 1 from public.broker_applications
    where applicant_id = auth.uid() and status = 'pending'
  ) then
    raise exception 'application_pending';
  end if;

  insert into public.broker_applications (applicant_id, phone, sub_city_id, note)
    values (auth.uid(), p_phone, p_sub_city_id, nullif(trim(coalesce(p_note, '')), ''));

  return 'pending';
end;
$function$
;

CREATE OR REPLACE FUNCTION public.approve_boost(p_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_role    public."UserRole";
  v_listing uuid;
  v_status  public."PaymentStatus";
  v_days    int;
  v_subcity uuid;
  v_cap     int;
  v_active  int;
begin
  select role into v_role from public.profiles where id = auth.uid();
  if v_role is null or v_role not in ('super_admin', 'city_admin', 'subcity_admin') then
    raise exception 'forbidden';
  end if;

  select listing_id, status, duration_days into v_listing, v_status, v_days
  from public.listing_boost_records where id = p_id;
  if v_listing is null then
    raise exception 'not_found';
  end if;
  if v_status <> 'pending' then
    raise exception 'invalid_status';
  end if;

  select sub_city_id into v_subcity from public.listings where id = v_listing;
  select boost_cap_per_subcity into v_cap from public.system_configuration where id = 'GLOBAL_SETTINGS';
  v_cap := coalesce(v_cap, 10);
  if v_cap <= 0 then
    raise exception 'boosting_disabled';
  end if;

  select count(*) into v_active
  from public.listings
  where sub_city_id = v_subcity and is_boosted = true and deleted_at is null;
  if v_active >= v_cap then
    raise exception 'subcity_boost_cap_reached';
  end if;

  update public.listing_boost_records
    set status = 'confirmed', approved_by_id = auth.uid(), approved_at = now(),
        expires_at = now() + make_interval(days => coalesce(v_days, 7))
    where id = p_id;

  update public.listings
    set is_boosted = true, boosted_at = now(), updated_at = now()
    where id = v_listing;

  return 'confirmed';
end;
$function$
;

CREATE OR REPLACE FUNCTION public.become_owner()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid      uuid;
  v_role     public."UserRole";
  v_is_owner boolean;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'unauthenticated';
  end if;

  select role, is_owner into v_role, v_is_owner from public.profiles where id = v_uid;

  if v_role is null then
    begin
      insert into public.profiles (
        id, full_name, phone_number, role, is_owner, identity_verification_status, created_at, updated_at
      )
      select
        v_uid,
        coalesce(
          nullif(u.raw_user_meta_data ->> 'full_name', ''),
          nullif(u.raw_user_meta_data ->> 'name', ''),
          nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
          'Gezalink User'
        ),
        coalesce(
          nullif(u.phone, ''),
          nullif(u.raw_user_meta_data ->> 'phone', ''),
          'pending:' || v_uid::text
        ),
        'tenant', true, 'unverified', now(), now()
      from (select * from auth.users where id = v_uid) u
      on conflict (id) do nothing;
    exception when unique_violation then
      insert into public.profiles (
        id, full_name, phone_number, role, is_owner, identity_verification_status, created_at, updated_at
      ) values (
        v_uid, 'Gezalink User', 'pending:' || v_uid::text, 'tenant', true, 'unverified', now(), now()
      )
      on conflict (id) do nothing;
    end;

    if not exists (select 1 from public.profiles where id = v_uid) then
      insert into public.profiles (
        id, full_name, phone_number, role, is_owner, identity_verification_status, created_at, updated_at
      ) values (
        v_uid, 'Gezalink User', 'pending:' || v_uid::text, 'tenant', true, 'unverified', now(), now()
      )
      on conflict (id) do nothing;
    end if;

    return 'tenant';
  end if;

  if v_is_owner then
    return v_role::text;
  end if;

  update public.profiles set is_owner = true, updated_at = now() where id = v_uid;
  return v_role::text;
end;
$function$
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

CREATE OR REPLACE FUNCTION public.broker_delete_listing_video(p_media_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker();
begin
  delete from public.listing_media
  where id = p_media_id and media_type = 'video' and listing_id in (
    select id from public.listings where local_broker_id = b
  );
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
end $function$
;

CREATE OR REPLACE FUNCTION public.broker_request_video_upload(p_listing_id uuid, p_content_type text, p_size_bytes integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  b uuid := public._require_broker();
  v_ext text;
  v_key text;
  v_id uuid;
begin
  if not exists (
    select 1 from public.listings where id = p_listing_id and local_broker_id = b and deleted_at is null
  ) then
    raise exception 'listing_not_found' using errcode = 'P0002';
  end if;

  if p_content_type not in ('video/mp4', 'video/webm') then
    raise exception 'unsupported_format' using errcode = 'P0001';
  end if;

  if p_size_bytes is null or p_size_bytes <= 0 or p_size_bytes > 50 * 1024 * 1024 then
    raise exception 'file_too_large' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.listing_media
    where listing_id = p_listing_id and media_type = 'video' and status <> 'failed'
  ) then
    raise exception 'video_already_exists' using errcode = 'P0001';
  end if;

  v_ext := case when p_content_type = 'video/webm' then 'webm' else 'mp4' end;
  v_key := 'videos/' || p_listing_id || '/' || extract(epoch from now())::bigint || '-' || substr(md5(random()::text), 1, 8) || '.' || v_ext;

  insert into public.listing_media (
    listing_id, storage_url, watermark_status, watermarked_url, upload_source,
    is_primary, sort_order, uploaded_by_id, media_type, provider, status, size_bytes
  ) values (
    p_listing_id, v_key, 'applied', v_key, 'owner_upload',
    false, -1, b, 'video', 'r2', 'pending', p_size_bytes
  ) returning id into v_id;

  return jsonb_build_object('media_id', v_id, 'object_key', v_key, 'content_type', p_content_type);
end $function$
;

CREATE OR REPLACE FUNCTION public.cancel_guest_offer_draft(p_offer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_o   record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;

  SELECT o.id, o.status, o.listing_id, o.requirement_id, o.current_amount, c.profile_id
    INTO v_o
    FROM public.offers o JOIN public.customers c ON c.id = o.customer_id
   WHERE o.id = p_offer_id
     FOR UPDATE OF o;
  IF v_o.id IS NULL OR v_o.status IS DISTINCT FROM 'draft' OR v_o.profile_id IS NOT NULL THEN
    RAISE EXCEPTION 'offer_draft_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public._guest_offer_authority(v_uid, v_o.requirement_id) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0003';
  END IF;

  UPDATE public.offer_guest_tokens SET used_at = now() WHERE offer_id = p_offer_id AND used_at IS NULL;
  PERFORM public._transition_offer(p_offer_id, 'withdrawn', v_uid, 'customer_withdrew');

  INSERT INTO public.on_behalf_actions (agent_id, offer_id, listing_id, action_type, on_behalf_of, counter_amount,
                                        call_outcome, verbal_consent_note)
  VALUES (v_uid, p_offer_id, v_o.listing_id, 'guest_offer_cancel', 'tenant', v_o.current_amount, 'reached_continuing',
          'Staff cancelled the unconfirmed guest offer draft; its confirmation link no longer works.');

  RETURN jsonb_build_object('offer_id', p_offer_id, 'state', 'withdrawn');
END
$function$
;

CREATE OR REPLACE FUNCTION public.cancel_my_requirement(p_requirement_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.cancel_showing(p_showing_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_customer uuid := public._actor_customer();
  v_status   public."ShowingStatus";
BEGIN
  SELECT s.status INTO v_status FROM public.showing_requests s
   WHERE s.id = p_showing_id AND s.customer_id = v_customer FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002'; END IF;
  -- Only before the visit starts.
  IF v_status IS NULL OR v_status NOT IN ('requested', 'confirmed') THEN
    RAISE EXCEPTION 'showing_not_cancellable' USING ERRCODE = 'P0001';
  END IF;
  PERFORM public._cancel_showing(p_showing_id, 'customer_cancelled', auth.uid());
  RETURN jsonb_build_object('ok', true);
END
$function$
;

CREATE OR REPLACE FUNCTION public.capture_signed_agreement(p_offer_id uuid, p_client_draft_id text, p_payload jsonb, p_photo_key text, p_file_hash text, p_code_serial text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor    uuid := auth.uid();
  v_existing record;
  v_id       uuid;
  v_status   public."AgreementStatus";
  v_at       timestamptz;
  v_payload  jsonb;
BEGIN
  IF v_actor IS NULL OR NOT public._profile_active(v_actor) THEN
    RAISE EXCEPTION 'not_agreement_capturer' USING ERRCODE = 'P0001';
  END IF;
  IF p_offer_id IS NULL
     OR nullif(btrim(coalesce(p_client_draft_id, '')), '') IS NULL
     OR nullif(btrim(coalesce(p_photo_key, '')), '') IS NULL
     OR nullif(btrim(coalesce(p_code_serial, '')), '') IS NULL
     OR p_payload IS NULL
     OR (p_payload->>'owner_name') IS NULL OR (p_payload->>'owner_phone') IS NULL
     OR (p_payload->>'tenant_name') IS NULL OR (p_payload->>'tenant_phone') IS NULL
     OR (p_payload->>'agreed_amount') IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  BEGIN
    v_at := coalesce(nullif(p_payload->>'signed_at', '')::timestamptz,
                     nullif(p_payload->>'device_filled_at', '')::timestamptz, now());
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END;
  IF v_at > now() + interval '1 day' THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_existing FROM public.agreements WHERE client_draft_id = p_client_draft_id;
  IF v_existing.id IS NOT NULL AND v_existing.offer_id IS DISTINCT FROM p_offer_id THEN
    RAISE EXCEPTION 'agreement_frozen_field' USING ERRCODE = 'P0001';
  END IF;

  IF v_existing.id IS NULL OR v_existing.status = 'draft' THEN
    v_payload := p_payload || jsonb_build_object('offer_id', p_offer_id);
    IF (v_payload->>'device_filled_at') IS NULL THEN
      v_payload := v_payload || jsonb_build_object('device_filled_at', v_at);
    END IF;
    -- Runs the capturer gate (and 'agreement_exists' for a second paper on the offer).
    v_id := (public.save_agreement_draft(p_client_draft_id, v_payload) ->> 'id')::uuid;
  ELSE
    v_id := v_existing.id;
    -- Later steps check the gate themselves; do it up front so a stranger learns nothing.
    PERFORM public._require_agreement_capturer(v_id, 'edit');
  END IF;

  SELECT a.status INTO v_status FROM public.agreements a WHERE a.id = v_id FOR UPDATE;

  IF v_status = 'filled' THEN
    PERFORM public._mark_agreement_signed(v_id, 'tenant', v_at);
    v_status := 'tenant_signed';
  END IF;
  IF v_status = 'tenant_signed' THEN
    PERFORM public._mark_agreement_signed(v_id, 'owner', v_at);
    v_status := 'owner_signed';
  END IF;
  IF v_status = 'owner_signed' THEN
    PERFORM public._register_agreement_photo(v_id, btrim(p_photo_key), p_file_hash, btrim(p_code_serial));
    v_status := 'photo_uploaded';
  END IF;
  IF v_status <> 'photo_uploaded' THEN
    RAISE EXCEPTION 'invalid_state' USING ERRCODE = 'P0001';
  END IF;

  RETURN jsonb_build_object(
    'id', v_id,
    'status', v_status,
    'events', (SELECT count(*) FROM public.agreement_events e WHERE e.agreement_id = v_id));
END
$function$
;

CREATE OR REPLACE FUNCTION public.clear_broker_deal(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker();
begin
  perform 1 from public.listings where id = p_id and local_broker_id = b and deleted_at is null;
  if not found then raise exception 'listing_not_found' using errcode='P0002'; end if;
  perform public._set_listing_deal(p_id, null, null);
  update public.listings set updated_at = now() where id = p_id;
end $function$
;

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
     OR v_pay_channel IS NULL OR v_pay_ref IS NULL OR (p_payload->>'contract_type') IS NULL THEN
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

  -- P4.3: when ONE person captured the paper (so the code was bound by them at photo
  -- time) and is the designated closer, re-typing the serial proves nothing new: the
  -- bound code is used. Anyone else (another closer, a support close) must enter it.
  IF v_code_serial IS NULL THEN
    IF b IS DISTINCT FROM v_agreement.filled_by_id
       OR b IS DISTINCT FROM public._designated_closer(v_offer.listing_id) THEN
      RAISE EXCEPTION 'code_not_entered' USING ERRCODE = 'P0001';
    END IF;
    SELECT c.serial_number INTO v_code_serial
      FROM public.agreement_codes c WHERE c.agreement_id = v_agreement.id;
    IF v_code_serial IS NULL THEN
      RAISE EXCEPTION 'code_not_bound' USING ERRCODE = 'P0001';
    END IF;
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
      listing_id, transaction_id, customer_id, closed_by_id, lease_start, lease_end, renewal_due_at)
    VALUES (
      v_listing.id, v_txn, v_offer.customer_id, b,
      v_lease_start, v_lease_end, v_lease_end - make_interval(days => public._cfg('lease_renewal_lead_days')::int));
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
$function$
;

CREATE OR REPLACE FUNCTION public.complete_broker_showing(p_showing_id uuid, p_outcome text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  IF v_sr.status IS DISTINCT FROM 'in_progress' THEN RAISE EXCEPTION 'not_started' USING ERRCODE = 'P0001'; END IF;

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
     SET outcome     = CASE WHEN p_outcome IN ('interested', 'not_interested', 'needs_follow_up')
                            THEN p_outcome::public."ShowingOutcome" END,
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
$function$
;

CREATE OR REPLACE FUNCTION public.confirm_closing_amount(p_transaction_id uuid, p_agrees boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_txn    record;
  v_ok     boolean;
  v_status public."TenantConfirmationStatus";
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;

  SELECT t.id, t.tenant_confirmation_status, t.offer_id INTO v_txn
    FROM public.listing_transactions t WHERE t.id = p_transaction_id FOR UPDATE;
  IF v_txn.id IS NULL THEN RAISE EXCEPTION 'not_found'; END IF;
  IF v_txn.tenant_confirmation_status <> 'pending' THEN RAISE EXCEPTION 'not_pending'; END IF;

  -- The caller is the offer's customer (the registered profile behind it).
  SELECT EXISTS (
    SELECT 1 FROM public.offers o
      LEFT JOIN public.customers c ON c.id = o.customer_id
     WHERE o.id = v_txn.offer_id AND c.profile_id = v_uid
  ) INTO v_ok;
  IF NOT v_ok THEN RAISE EXCEPTION 'forbidden'; END IF;

  v_status := (CASE WHEN p_agrees THEN 'confirmed' ELSE 'mismatch' END)::public."TenantConfirmationStatus";
  UPDATE public.listing_transactions
     SET tenant_confirmation_status = v_status, tenant_confirmed_at = now()
   WHERE id = p_transaction_id;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, note)
  VALUES ('tenant_confirmation_recorded', 'listing_transaction', p_transaction_id, v_uid,
    CASE WHEN p_agrees THEN 'Tenant confirmed the closing amount'
                       ELSE 'Tenant reported a MISMATCH on the closing amount' END);

  RETURN jsonb_build_object('status', v_status::text);
END
$function$
;

CREATE OR REPLACE FUNCTION public.confirm_guest_offer(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_t    record;
  v_call uuid;
BEGIN
  SELECT t.id AS token_id, t.created_by_id AS agent, t.phone, o.id AS offer_id, o.listing_id, o.customer_id,
         o.requirement_id, o.status, o.current_amount, c.full_name, c.profile_id,
         coalesce(l.local_broker_id, l.owner_id) AS responder, l.status AS listing_status, l.is_public, l.deleted_at
    INTO v_t
    FROM public.offer_guest_tokens t
    JOIN public.offers o ON o.id = t.offer_id
    JOIN public.customers c ON c.id = o.customer_id
    JOIN public.listings l ON l.id = o.listing_id
   WHERE t.token_hash = public._guest_hash(coalesce(p_token, '')) AND t.used_at IS NULL AND t.expires_at > now()
     FOR UPDATE OF t, o;
  IF v_t.token_id IS NULL OR v_t.status IS DISTINCT FROM 'draft' OR v_t.profile_id IS NOT NULL THEN
    RAISE EXCEPTION 'guest_token_invalid' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.customer_contacts cc
                  WHERE cc.customer_id = v_t.customer_id AND cc.kind = 'phone' AND cc.value = v_t.phone AND cc.verified_at IS NOT NULL) THEN
    RAISE EXCEPTION 'customer_phone_unverified' USING ERRCODE = 'P0001';
  END IF;
  IF NOT v_t.is_public OR v_t.deleted_at IS NOT NULL OR v_t.listing_status NOT IN ('active', 'under_offer') THEN
    RAISE EXCEPTION 'listing_not_available' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.offer_guest_tokens SET used_at = now() WHERE id = v_t.token_id;

  INSERT INTO public.on_behalf_actions (agent_id, offer_id, listing_id, action_type, on_behalf_of, counter_amount,
                                        call_outcome, verbal_consent_note)
  VALUES (v_t.agent, v_t.offer_id, v_t.listing_id, 'guest_offer_confirm', 'tenant', v_t.current_amount, 'reached_continuing',
          'Customer confirmed the offer on the one-time SMS link (token ' || v_t.token_id::text || ') sent to their verified phone.')
  RETURNING id INTO v_call;

  PERFORM set_config('gezalink.actor_kind', 'customer', true);
  PERFORM public._transition_offer(v_t.offer_id, 'submitted', v_t.agent);
  UPDATE public.offers SET last_actor_role = 'customer', updated_at = now() WHERE id = v_t.offer_id;

  -- The customer has no profile to be the event's actor, so the staff member who drafted is,
  -- marked on_behalf and pointing at the consent record.
  INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type, amount, actor_type, on_behalf_agent_id, call_record_id)
  VALUES (v_t.offer_id, v_t.agent, 'customer', 'offer', v_t.current_amount, 'on_behalf', v_t.agent, v_call);

  INSERT INTO public.requirement_listings (requirement_id, listing_id, status, source, added_by_id)
  VALUES (v_t.requirement_id, v_t.listing_id, 'interested', 'offer', v_t.agent)
  ON CONFLICT (requirement_id, listing_id) DO UPDATE
     SET status = CASE WHEN requirement_listings.status = 'suggested' THEN 'interested'::public."RequirementListingStatus"
                       ELSE requirement_listings.status END,
         updated_at = now();

  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  VALUES (v_t.responder, 'offer_received',
          jsonb_build_object('offer_id', v_t.offer_id, 'listing_id', v_t.listing_id, 'amount', v_t.current_amount),
          'New offer received',
          coalesce(v_t.full_name, 'A tenant') || ' offered ' || to_char(v_t.current_amount, 'FM999,999,999') || ' ETB',
          '/offers/' || v_t.offer_id);
  PERFORM public._notify_offer_advisor(v_t.offer_id, 'offer_confirmed', 'Offer confirmed',
          coalesce(v_t.full_name, 'Your customer') || ' confirmed the offer on the SMS link.',
          ARRAY[v_t.responder]);

  RETURN jsonb_build_object('offer_id', v_t.offer_id, 'state', 'submitted');
END
$function$
;

CREATE OR REPLACE FUNCTION public.confirm_offer_draft(p_offer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid       uuid := auth.uid();
  v_customer  uuid := public._actor_customer();
  v_o         record;
  v_name      text;
  v_recipient uuid;
BEGIN
  SELECT o.id, o.listing_id, o.customer_id, o.requirement_id, o.status, o.current_amount,
         coalesce(l.local_broker_id, l.owner_id) AS responder, l.status AS listing_status,
         l.is_public, l.deleted_at
    INTO v_o
    FROM public.offers o JOIN public.listings l ON l.id = o.listing_id
   WHERE o.id = p_offer_id
     FOR UPDATE OF o;
  -- Somebody else's draft, a missing one and one that is no longer a draft all
  -- read the same: nothing leaks about an offer that is not yours.
  IF v_o.id IS NULL OR v_o.customer_id IS DISTINCT FROM v_customer OR v_o.status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'offer_draft_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT v_o.is_public OR v_o.deleted_at IS NOT NULL OR v_o.listing_status NOT IN ('active', 'under_offer') THEN
    RAISE EXCEPTION 'listing_not_available' USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('gezalink.actor_kind', 'customer', true);
  PERFORM public._transition_offer(p_offer_id, 'submitted', v_uid);
  UPDATE public.offers SET last_actor_role = 'customer', updated_at = now() WHERE id = p_offer_id;

  INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type, amount)
  VALUES (p_offer_id, v_uid, 'customer', 'offer', v_o.current_amount);

  INSERT INTO public.requirement_listings (requirement_id, listing_id, status, source, added_by_id)
  VALUES (v_o.requirement_id, v_o.listing_id, 'interested', 'offer', v_uid)
  ON CONFLICT (requirement_id, listing_id) DO UPDATE
     SET status = CASE WHEN requirement_listings.status = 'suggested' THEN 'interested'::public."RequirementListingStatus"
                       ELSE requirement_listings.status END,
         updated_at = now();

  SELECT p.full_name INTO v_name FROM public.profiles p WHERE p.id = v_uid;
  v_recipient := v_o.responder;
  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  VALUES (v_recipient, 'offer_received',
          jsonb_build_object('offer_id', p_offer_id, 'listing_id', v_o.listing_id, 'amount', v_o.current_amount),
          'New offer received',
          coalesce(v_name, 'A tenant') || ' offered ' || to_char(v_o.current_amount, 'FM999,999,999') || ' ETB',
          '/offers/' || p_offer_id);
  PERFORM public._notify_offer_advisor(
    p_offer_id, 'offer_confirmed', 'Offer confirmed',
    coalesce(v_name, 'Your customer') || ' confirmed the offer you drafted — follow up with the owner.',
    ARRAY[v_uid, v_recipient]);

  RETURN jsonb_build_object('offer_id', p_offer_id, 'state', 'submitted');
END
$function$
;

CREATE OR REPLACE FUNCTION public.confirm_showing(p_showing_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.create_find_me_request(p_contact text, p_name text DEFAULT NULL::text, p_purpose text DEFAULT NULL::text, p_property_types text[] DEFAULT NULL::text[], p_sub_city_id uuid DEFAULT NULL::uuid, p_budget_min numeric DEFAULT NULL::numeric, p_budget_max numeric DEFAULT NULL::numeric, p_bedrooms_min integer DEFAULT NULL::integer, p_bathrooms_min integer DEFAULT NULL::integer, p_area_min integer DEFAULT NULL::integer, p_area_max integer DEFAULT NULL::integer, p_move_in_from date DEFAULT NULL::date, p_move_in_to date DEFAULT NULL::date, p_occupant_count integer DEFAULT NULL::integer, p_notes text DEFAULT NULL::text, p_saved_search_id uuid DEFAULT NULL::uuid, p_device_id text DEFAULT NULL::text, p_sub_city_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid         uuid := auth.uid();
  v_contact     text;
  v_phone       text;
  v_telegram    text;
  v_device      text := nullif(btrim(coalesce(p_device_id, '')), '');
  v_name        text := nullif(btrim(coalesce(p_name, '')), '');
  v_notes       text := nullif(btrim(coalesce(p_notes, '')), '');
  v_sub_city    uuid;
  v_saved       uuid;
  v_recent      integer;
  v_customer    uuid;
  v_requirement uuid;
begin
  v_contact := nullif(btrim(coalesce(p_contact, '')), '');
  if v_contact is null then
    raise exception 'contact_required' using errcode = 'P0001';
  end if;

  -- Normalize through the one reference implementation (parity: core-sdk
  -- normalizeEthiopianPhone, fixture packages/core-sdk/src/__fixtures__/msisdn.json).
  -- The hand-rolled regexp this replaces accepted the same shapes but stored its
  -- own spelling, which is how one person became two identities.
  v_phone := public._normalize_phone(v_contact);
  if v_phone is null then
    -- Not phone-shaped: try it as a Telegram handle, the only other key space a
    -- customer can be reached on. Anything else is kept as contact_value on the
    -- inquiry so the agent can still read it, but is not an identity key.
    v_telegram := nullif(lower(regexp_replace(btrim(v_contact), '^@+', '')), '');
    if v_telegram !~ '^[a-z0-9_]{2,64}$' then
      v_telegram := null;
    end if;
  end if;

  -- Per-device velocity guard, now over `inquiries`. Lower than create_inquiry's
  -- 10/hour: a brief is a considered request, not a tap, so a burst is far more
  -- likely abuse.
  if v_device is not null then
    select count(*) into v_recent
      from public.inquiries i
     where i.device_id = v_device
       and i.channel = 'find_me'
       and i.created_at > now() - interval '1 hour';
    if v_recent >= 3 then
      raise exception 'rate_limited' using errcode = 'P0003';
    end if;
  end if;

  -- Validate the sub-city. An unrecognised one is DROPPED, not fatal: losing one
  -- filter degrades the brief, rejecting it loses the customer. _create_requirement
  -- then applies the single-active-city rule (deviation 5).
  if p_sub_city_id is not null then
    select sc.id into v_sub_city from public.sub_cities sc where sc.id = p_sub_city_id;
  elsif nullif(btrim(coalesce(p_sub_city_name, '')), '') is not null then
    select sc.id into v_sub_city
      from public.sub_cities sc
     where lower(sc.name) = lower(btrim(p_sub_city_name))
     order by sc.is_active desc
     limit 1;
  end if;

  -- Saved-search provenance, only when it really belongs to the caller.
  if p_saved_search_id is not null and v_uid is not null then
    select ss.id into v_saved
      from public.saved_searches ss
     where ss.id = p_saved_search_id and ss.profile_id = v_uid;
  end if;

  -- Identity. Unlike the dial tap, find-me COLLECTS a contact, so it is the one
  -- public path that can identify a guest immediately — v_uid may be null here and
  -- the contact key carries it.
  v_customer := public._find_or_create_customer(v_uid, v_phone, null, v_telegram, null, v_name, v_uid);

  -- Always a new requirement (D5). The criteria come from the arguments; enum
  -- coercion, band swapping and the city rule all live in _create_requirement, so
  -- this path and linkInquiry's cannot drift.
  v_requirement := public._create_requirement(
    v_customer,
    jsonb_strip_nulls(jsonb_build_object(
      'purpose',        p_purpose,
      'property_types', to_jsonb(coalesce(p_property_types, '{}'::text[])),
      'sub_city_id',    v_sub_city,
      'budget_min',     p_budget_min,
      'budget_max',     p_budget_max,
      'bedrooms_min',   p_bedrooms_min,
      'bathrooms_min',  p_bathrooms_min,
      'area_min',       p_area_min,
      'area_max',       p_area_max,
      'move_in_from',   p_move_in_from,
      'move_in_to',     p_move_in_to,
      'occupant_count', p_occupant_count,
      'notes',          v_notes
    )),
    v_uid);

  insert into public.inquiries (
    channel, customer_id, requirement_id, profile_id,
    device_id, contact_value, contact_name, saved_search_id, message,
    handled_at, handled_by_id, outcome
  ) values (
    'find_me', v_customer, v_requirement, v_uid,
    v_device, coalesce(v_phone, v_telegram, v_contact), v_name, v_saved, v_notes,
    now(), null, 'linked'
  );

  -- `property_request_id` is the key the installed builds read, `requirement_id` is the
  -- honest one, and `merged` is kept because the client reads it. It is always false.
  return jsonb_build_object(
    'request_id', v_requirement,
    'property_request_id', v_requirement,
    'requirement_id', v_requirement,
    'merged', false
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.create_inquiry(p_listing_id uuid, p_device_id text DEFAULT NULL::text, p_ip text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid         uuid := auth.uid();
  v_ttl         integer;
  v_phone       text;
  v_whatsapp    text;
  v_telegram    text;
  v_listing     record;
  v_device      text := nullif(btrim(coalesce(p_device_id, '')), '');
  v_ip          text := nullif(btrim(coalesce(p_ip, '')), '');
  v_contact     text;
  v_name        text;
  v_recent      integer;
  v_customer    uuid;
  v_requirement uuid;
  v_id          uuid;
BEGIN
  -- Runtime config. ORDER BY created_at DESC, not `id = 'GLOBAL_SETTINGS'`:
  -- system_configuration is append-only-versioned and the current config is the
  -- NEWEST row (deviation 9). Same coalesce defaults as the function this replaces.
  SELECT coalesce(sc.contact_attempt_ttl_hours, 24),
         sc.call_center_phone, sc.company_whatsapp, sc.company_telegram
    INTO v_ttl, v_phone, v_whatsapp, v_telegram
    FROM public.system_configuration sc
   ORDER BY sc.created_at DESC
   LIMIT 1;
  v_ttl := coalesce(v_ttl, 24);

  -- Listing must be publicly visible.
  SELECT l.id, l.is_high_value INTO v_listing
    FROM public.listings l
   WHERE l.id = p_listing_id
     AND public.listing_is_discoverable(l.is_public, l.status, l.deleted_at);
  IF v_listing.id IS NULL THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- Only managed-tier listings route through GezaLink (D1). Deviation 6: the
  -- FROZEN column, never a live threshold comparison.
  IF NOT v_listing.is_high_value THEN
    RAISE EXCEPTION 'not_high_value' USING ERRCODE = 'P0001';
  END IF;

  -- The signed-in caller's own contact, for the per-contact velocity cap and for
  -- the inquiry's contact_value. Verified only: an unverified profile phone is not
  -- an identity (D7).
  IF v_uid IS NOT NULL THEN
    SELECT c.phone INTO v_contact FROM public._profile_verified_contacts(v_uid) c;
    SELECT p.full_name INTO v_name FROM public.profiles p WHERE p.id = v_uid;
  END IF;

  -- Velocity guards, all three over `inquiries` (Phase 1.4's ix_inquiries_device /
  -- _contact / _ip): per device 10/h, per contact 5/h, per IP 30/h. A guard whose key is
  -- NULL is skipped, not failed.
  IF v_device IS NOT NULL THEN
    SELECT count(*) INTO v_recent FROM public.inquiries i
     WHERE i.device_id = v_device AND i.created_at > now() - interval '1 hour';
    IF v_recent >= 10 THEN RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'P0003'; END IF;
  END IF;
  IF v_contact IS NOT NULL THEN
    SELECT count(*) INTO v_recent FROM public.inquiries i
     WHERE i.contact_value = v_contact AND i.created_at > now() - interval '1 hour';
    IF v_recent >= 5 THEN RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'P0003'; END IF;
  END IF;
  IF v_ip IS NOT NULL THEN
    SELECT count(*) INTO v_recent FROM public.inquiries i
     WHERE i.ip = v_ip AND i.created_at > now() - interval '1 hour';
    IF v_recent >= 30 THEN RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'P0003'; END IF;
  END IF;

  IF v_uid IS NOT NULL THEN
    -- _actor_customer() is strict and would raise not_a_customer for a first-time
    -- caller; a path that CREATES work uses _find_or_create_customer instead
    -- (Phase 1.7 deviation 4). Contact keys are left NULL on purpose: the function
    -- derives the profile's VERIFIED phone and email itself.
    v_customer := public._find_or_create_customer(v_uid, NULL, NULL, NULL, NULL, v_name, v_uid);
    -- D5's attach-or-create rule, plus the requirement_listings upsert.
    v_requirement := public._find_or_create_requirement(v_customer, v_listing.id, 'contact_property', v_uid);
  END IF;

  -- ck_inquiry_handled is biconditional, so handled_at and outcome are written
  -- together or not at all. handled_by_id NULL means "the system auto-linked it",
  -- which is what distinguishes this from intake's linkInquiry.
  INSERT INTO public.inquiries (
    channel, listing_id, customer_id, requirement_id, profile_id,
    device_id, contact_value, contact_name, ip,
    expires_at, handled_at, handled_by_id, outcome
  ) VALUES (
    'contact_property', v_listing.id, v_customer, v_requirement, v_uid,
    v_device, v_contact, nullif(btrim(coalesce(v_name, '')), ''), v_ip,
    CASE WHEN v_uid IS NULL THEN now() + make_interval(hours => v_ttl) END,
    CASE WHEN v_uid IS NULL THEN NULL ELSE now() END,
    NULL,
    CASE WHEN v_uid IS NULL THEN NULL ELSE 'linked'::public."InquiryOutcome" END
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'inquiry_id', v_id,
    -- Deviation 2: the key installed marketplace builds read. Dropped in 5.3.
    'contact_attempt_id', v_id,
    'requirement_id', v_requirement,
    'call_center_phone', nullif(v_phone, ''),
    'company_whatsapp', nullif(v_whatsapp, ''),
    'company_telegram', nullif(v_telegram, '')
  );
END
$function$
;

CREATE OR REPLACE FUNCTION public.delete_broker_listing(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  b uuid := public._require_broker();
  v_active int;
begin
  -- A verified deal is history the listing cannot walk away from.
  select count(*) into v_active
    from public.listing_transactions t
   where t.listing_id = p_id
     and t.verification_status = 'verified';
  if v_active > 0 then
    raise exception 'listing_has_active_deal' using errcode = 'P0003';
  end if;

  if not exists (select 1 from public.listings
                  where id = p_id and local_broker_id = b and deleted_at is null and status <> 'closed') then
    raise exception 'listing_not_found' using errcode = 'P0002';
  end if;

  -- Reserved, or a deal awaiting verification / correction: listing_has_live_deal.
  perform public._assert_listing_withdrawable(p_id);
  perform public._transition_listing(p_id, 'closed');

  update public.listings
     set deleted_at = now(), is_public = false, updated_at = now()
   where id = p_id and local_broker_id = b and deleted_at is null;
  if not found then raise exception 'listing_not_found' using errcode = 'P0002'; end if;

  return jsonb_build_object('id', p_id, 'deleted', true);
end $function$
;

CREATE OR REPLACE FUNCTION public.delete_notification(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  delete from public.in_app_notifications where id = p_id and recipient_id = v_uid;
  return jsonb_build_object('ok', true);
end; $function$
;

CREATE OR REPLACE FUNCTION public.draft_offer(p_requirement_id uuid, p_listing_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_lease_duration_months integer DEFAULT NULL::integer, p_occupant_type text DEFAULT NULL::text, p_has_pets boolean DEFAULT false, p_move_in_end date DEFAULT NULL::date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid  uuid := public._require_staff(ARRAY['advisor', 'super_admin']);
  v_req  record;
  v_l    record;
  v_offer uuid;
BEGIN
  SELECT r.id, r.status, r.customer_id, r.current_advisor_id, c.profile_id AS customer_profile
    INTO v_req
    FROM public.property_requirements r
    JOIN public.customers c ON c.id = r.customer_id
   WHERE r.id = p_requirement_id;
  IF v_req.id IS NULL THEN RAISE EXCEPTION 'requirement_not_found' USING ERRCODE = 'P0002'; END IF;

  -- The current advisor drafts; super_admin may too (recorded as themselves).
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_uid AND p.role = 'super_admin')
     AND v_req.current_advisor_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
  END IF;
  IF v_req.status NOT IN ('active', 'paused') THEN
    RAISE EXCEPTION 'requirement_not_active' USING ERRCODE = 'P0001';
  END IF;
  -- A customer with no account cannot confirm a draft (and has no one to be told), so a
  -- draft needs a registered profile. This is a rule now, no longer a column constraint.
  IF v_req.customer_profile IS NULL THEN
    RAISE EXCEPTION 'customer_not_registered' USING ERRCODE = 'P0001';
  END IF;

  SELECT l.id, l.price, l.is_single_unit INTO v_l
    FROM public.listings l
   WHERE l.id = p_listing_id
     AND public.listing_accepts_offers(l.is_public, l.status, l.deleted_at);
  IF v_l.id IS NULL THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM public._check_offer_terms(v_l.price, p_amount, p_occupant_count, p_move_in_date, p_move_in_end);

  IF EXISTS (SELECT 1 FROM public.offers o
              WHERE o.listing_id = p_listing_id AND o.customer_id = v_req.customer_id
                AND o.status IN ('draft', 'submitted', 'countered')) THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END IF;

  BEGIN
    INSERT INTO public.offers (
      listing_id, customer_id, requirement_id, occupant_count, move_in_date, move_in_end_date,
      lease_duration_months, occupant_type, has_pets, initial_amount, current_amount,
      status, last_actor_role, is_single_unit, updated_at
    ) VALUES (
      p_listing_id, v_req.customer_id, p_requirement_id, p_occupant_count,
      p_move_in_date, p_move_in_end, p_lease_duration_months,
      nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false), p_amount, p_amount,
      'draft', 'customer', coalesce(v_l.is_single_unit, true), now()
    ) RETURNING id INTO v_offer;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END;

  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  VALUES (v_req.customer_profile, 'offer_draft_ready',
          jsonb_build_object('offer_id', v_offer, 'listing_id', p_listing_id, 'amount', p_amount),
          'Your advisor prepared an offer',
          'Your advisor prepared an offer of ' || to_char(p_amount, 'FM999,999,999') || ' ETB. Review it and confirm to send it.',
          '/offers/' || v_offer);

  RETURN v_offer;
END
$function$
;

CREATE OR REPLACE FUNCTION public.draft_offer_for_guest(p_requirement_id uuid, p_listing_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_verbal_consent text, p_lease_duration_months integer DEFAULT NULL::integer, p_occupant_type text DEFAULT NULL::text, p_has_pets boolean DEFAULT false, p_move_in_end date DEFAULT NULL::date, p_call_reference text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_req   record;
  v_l     record;
  v_offer uuid;
  v_call  uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;
  IF NOT public._guest_offer_authority(v_uid, p_requirement_id) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0003';
  END IF;
  IF p_verbal_consent IS NULL OR btrim(p_verbal_consent) = '' THEN
    RAISE EXCEPTION 'consent_required' USING ERRCODE = 'P0001';
  END IF;

  SELECT r.id, r.status, r.customer_id, c.profile_id AS customer_profile INTO v_req
    FROM public.property_requirements r JOIN public.customers c ON c.id = r.customer_id
   WHERE r.id = p_requirement_id;
  IF v_req.customer_profile IS NOT NULL THEN RAISE EXCEPTION 'customer_registered' USING ERRCODE = 'P0001'; END IF;
  IF v_req.status NOT IN ('active', 'paused') THEN RAISE EXCEPTION 'requirement_not_active' USING ERRCODE = 'P0001'; END IF;

  -- The proof of consent: a code read back within the last 30 minutes, on a phone that is now verified.
  IF NOT EXISTS (
       SELECT 1 FROM public.customer_phone_otps o
         JOIN public.customer_contacts cc ON cc.id = o.contact_id
        WHERE o.customer_id = v_req.customer_id AND o.requirement_id = p_requirement_id
          AND o.consumed_at > now() - interval '30 minutes' AND cc.verified_at IS NOT NULL) THEN
    RAISE EXCEPTION 'customer_phone_unverified' USING ERRCODE = 'P0001';
  END IF;

  SELECT l.id, l.price, l.is_single_unit INTO v_l
    FROM public.listings l
   WHERE l.id = p_listing_id
     AND public.listing_accepts_offers(l.is_public, l.status, l.deleted_at);
  IF v_l.id IS NULL THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM public._check_offer_terms(v_l.price, p_amount, p_occupant_count, p_move_in_date, p_move_in_end);

  IF EXISTS (SELECT 1 FROM public.offers o
              WHERE o.listing_id = p_listing_id AND o.customer_id = v_req.customer_id
                AND o.status IN ('draft', 'submitted', 'countered', 'accepted')) THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END IF;

  BEGIN
    INSERT INTO public.offers (
      listing_id, customer_id, requirement_id, occupant_count, move_in_date, move_in_end_date,
      lease_duration_months, occupant_type, has_pets, initial_amount, current_amount,
      status, last_actor_role, is_single_unit, updated_at
    ) VALUES (
      p_listing_id, v_req.customer_id, p_requirement_id, p_occupant_count,
      p_move_in_date, p_move_in_end, p_lease_duration_months,
      nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false), p_amount, p_amount,
      'draft', 'customer', coalesce(v_l.is_single_unit, true), now()
    ) RETURNING id INTO v_offer;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END;

  INSERT INTO public.on_behalf_actions (agent_id, offer_id, listing_id, action_type, on_behalf_of, counter_amount,
                                        call_outcome, verbal_consent_note, call_reference)
  VALUES (v_uid, v_offer, p_listing_id, 'guest_offer_draft', 'tenant', p_amount, 'reached_continuing',
          btrim(p_verbal_consent), nullif(btrim(coalesce(p_call_reference, '')), ''))
  RETURNING id INTO v_call;

  RETURN jsonb_build_object('offer_id', v_offer, 'call_record_id', v_call);
END
$function$
;

CREATE OR REPLACE FUNCTION public.fn_agreement_rules()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF (OLD.filled_by_id IS NOT NULL AND OLD.filled_by_id IS DISTINCT FROM NEW.filled_by_id
      AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.filled_by_id))
  OR (OLD.offer_id IS NOT NULL AND OLD.offer_id IS DISTINCT FROM NEW.offer_id
      AND EXISTS (SELECT 1 FROM public.offers o WHERE o.id = OLD.offer_id))
  THEN
    RAISE EXCEPTION 'agreement_frozen_field' USING ERRCODE = 'P0001', DETAIL = format('agreement %s', NEW.id);
  END IF;
  RETURN NEW;
END
$function$
;

CREATE OR REPLACE FUNCTION public.fn_audit_legacy_actions()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.action::text ~ '^(lead|contact_attempt|property_request|callback)_' THEN
    RAISE EXCEPTION 'legacy_audit_action' USING ERRCODE = 'P0001', DETAIL = NEW.action::text;
  END IF;
  RETURN NEW;
END
$function$
;

CREATE OR REPLACE FUNCTION public.fn_customer_blocked()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF coalesce(current_setting('gezalink.actor_kind', true), '') = 'customer'
     AND EXISTS (SELECT 1 FROM public.customers c
                  WHERE c.id = NEW.customer_id AND c.status = 'blocked' FOR SHARE)
  THEN
    RAISE EXCEPTION 'customer_blocked' USING ERRCODE = 'P0001', DETAIL = format('customer %s', NEW.customer_id);
  END IF;
  RETURN NEW;
END
$function$
;

CREATE OR REPLACE FUNCTION public.fn_customer_merged_readonly()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_merged_into uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.customer_id IS NOT DISTINCT FROM NEW.customer_id THEN
    RETURN NEW;
  END IF;

  -- FOR SHARE: waits for, and then sees, a concurrent merge of this customer.
  SELECT c.merged_into_id INTO v_merged_into
    FROM public.customers c WHERE c.id = NEW.customer_id FOR SHARE;

  IF v_merged_into IS NOT NULL THEN
    RAISE EXCEPTION 'customer_merged' USING
      ERRCODE = 'P0001',
      DETAIL  = format('customer %s was merged into %s', NEW.customer_id, v_merged_into);
  END IF;
  RETURN NEW;
END
$function$
;

CREATE OR REPLACE FUNCTION public.fn_guard_backfill_only()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF coalesce(current_setting('gezalink.backfill', true), '') = 'on' THEN
    RETURN NEW;
  END IF;

  -- Nested, not `AND`-ed: only `activities` has a `type` column, and PL/pgSQL
  -- would resolve NEW.type on the other two tables regardless of the guard.
  IF TG_TABLE_NAME = 'activities' THEN
    IF NEW.type = 'legacy_event' THEN
      RAISE EXCEPTION 'backfill_only_write' USING ERRCODE = 'P0001',
        DETAIL = 'legacy_event activities may only be inserted by the Phase 1.8 backfill';
    END IF;
  END IF;

  IF NEW.created_at < now() - interval '1 minute' THEN
    RAISE EXCEPTION 'backfill_only_write' USING ERRCODE = 'P0001',
      DETAIL = format('%s.created_at back-dated outside the Phase 1.8 backfill', TG_TABLE_NAME);
  END IF;

  RETURN NEW;
END
$function$
;

CREATE OR REPLACE FUNCTION public.fn_guard_status_transition()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_entity text := TG_ARGV[0];
  v_col    text := TG_ARGV[1];
  v_from   text := to_jsonb(OLD) ->> v_col;
  v_to     text := to_jsonb(NEW) ->> v_col;
  v_reason text;
  v_mode   text;
  v_actor  uuid;
BEGIN
  IF v_from IS NOT DISTINCT FROM v_to THEN
    RETURN NEW;
  END IF;

  v_reason := CASE
    WHEN v_to IS NULL THEN 'null_target'
    WHEN coalesce(current_setting('gezalink.transition', true), '') <> v_entity THEN 'unsanctioned_writer'
    WHEN v_from IS NOT NULL AND NOT EXISTS (
           SELECT 1 FROM public.workflow_transitions t
            WHERE t.entity = v_entity AND t.from_status = v_from AND t.to_status = v_to) THEN 'illegal_edge'
  END;
  IF v_reason IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT m.mode INTO v_mode FROM public.workflow_guard_mode m WHERE m.entity = v_entity;
  v_mode := coalesce(v_mode, 'enforce');

  IF v_mode = 'off' THEN
    RETURN NEW;
  ELSIF v_mode = 'log' THEN
    BEGIN
      v_actor := coalesce(
        nullif(current_setting('gezalink.actor', true), ''),
        nullif(coalesce(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', ''))::uuid;
    EXCEPTION WHEN others THEN
      v_actor := NULL;  -- a malformed actor must not fail the caller's write
    END;
    INSERT INTO public.workflow_transition_violations
           (entity, row_id, from_status, to_status, reason, actor_id, query)
    VALUES (v_entity, NEW.id, v_from, v_to, v_reason, v_actor, left(current_query(), 400));
    RAISE WARNING 'illegal_transition (log-only) %: % -> % [%]', v_entity, coalesce(v_from, 'NULL'), v_to, v_reason;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'illegal_transition' USING
    ERRCODE = 'P0001',
    DETAIL  = format('%s %s: %s -> %s', v_entity, NEW.id, coalesce(v_from, 'NULL'), coalesce(v_to, 'NULL'));
END
$function$
;

CREATE OR REPLACE FUNCTION public.fn_listing_deal_below_price()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM public.listing_promotions p
              WHERE p.listing_id = NEW.id AND p.kind = 'deal' AND p.cleared_at IS NULL AND p.price >= NEW.price) THEN
    RAISE EXCEPTION 'invalid_deal_price' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$function$
;

CREATE OR REPLACE FUNCTION public.fn_listing_unavailable_cascade()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.fn_lock_invoice_identity()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF OLD.invoice_number IS DISTINCT FROM NEW.invoice_number THEN
    RAISE EXCEPTION 'invoice_number is immutable';
  END IF;
  IF OLD.transaction_id IS DISTINCT FROM NEW.transaction_id THEN
    RAISE EXCEPTION 'invoice transaction_id is immutable';
  END IF;
  RETURN NEW;
END; $function$
;

CREATE OR REPLACE FUNCTION public.fn_lock_transaction_financials()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF OLD.closing_price IS DISTINCT FROM NEW.closing_price
     AND OLD.verification_status IS DISTINCT FROM 'correction_requested' THEN
    RAISE EXCEPTION 'closing_price is immutable once a deal is closed';
  END IF;
  IF OLD.commission_rule_id IS NOT NULL AND OLD.commission_rule_id IS DISTINCT FROM NEW.commission_rule_id THEN
    RAISE EXCEPTION 'commission_rule_id is frozen once set';
  END IF;
  RETURN NEW;
END; $function$
;

CREATE OR REPLACE FUNCTION public.fn_notify_in_app_notification()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'notifications:' || NEW.recipient_id)::text);
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.fn_notify_listing_transaction_change()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'verifications:all')::text);
  RETURN COALESCE(NEW, OLD);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.fn_notify_requirement_change()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.fn_per_role_to_staff_assignment()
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
$function$
;

CREATE OR REPLACE FUNCTION public.fn_profile_to_staff_assignment()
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
$function$
;

CREATE OR REPLACE FUNCTION public.fn_requirement_touch()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_requirement uuid;
  v_at          timestamptz := (to_jsonb(NEW) ->> 'created_at')::timestamptz;
BEGIN
  IF TG_TABLE_NAME = 'offer_events' THEN
    SELECT o.requirement_id INTO v_requirement FROM public.offers o WHERE o.id = NEW.offer_id;
  ELSE
    v_requirement := (to_jsonb(NEW) ->> 'requirement_id')::uuid;
  END IF;

  IF v_requirement IS NOT NULL AND v_at IS NOT NULL THEN
    UPDATE public.property_requirements
       SET last_activity_at = v_at
     WHERE id = v_requirement
       AND last_activity_at < v_at;
  END IF;

  RETURN NULL;
END
$function$
;

CREATE OR REPLACE FUNCTION public.fn_set_geo_from_listing()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  SELECT l.sub_city_id, sc.city_id INTO NEW.sub_city_id, NEW.city_id
  FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id
  WHERE l.id = NEW.listing_id;
  RETURN NEW;
END; $function$
;

CREATE OR REPLACE FUNCTION public.fn_set_geo_from_transaction()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  SELECT t.sub_city_id, t.city_id INTO NEW.sub_city_id, NEW.city_id
  FROM public.listing_transactions t WHERE t.id = NEW.transaction_id;
  RETURN NEW;
END; $function$
;

CREATE OR REPLACE FUNCTION public.fn_showing_executor_audit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_txt text := nullif(current_setting('gezalink.actor', true), '');
  v_actor     uuid;
BEGIN
  IF v_actor_txt ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_actor := v_actor_txt::uuid;
  ELSE
    v_actor := auth.uid();
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value)
  VALUES ('showing_executor_changed', 'showing_request', NEW.id, v_actor,
          jsonb_build_object('executor_id', OLD.executor_id),
          jsonb_build_object('executor_id', NEW.executor_id));

  RETURN NULL;
END
$function$
;

CREATE OR REPLACE FUNCTION public.fn_showing_executor_rules()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_started_states text[] := ARRAY['in_progress', 'completed', 'cancelled', 'no_show'];
BEGIN
  -- (a)
  IF OLD.executor_id IS DISTINCT FROM NEW.executor_id
     AND (OLD.status::text = ANY (v_started_states) OR NEW.status::text = ANY (v_started_states))
     AND NOT (OLD.executor_id IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.executor_id))
  THEN
    RAISE EXCEPTION 'executor_frozen' USING ERRCODE = 'P0001', DETAIL = format('showing %s', NEW.id);
  END IF;

  IF OLD.executed_by_id IS DISTINCT FROM NEW.executed_by_id THEN
    IF OLD.executed_by_id IS NOT NULL THEN
      -- (c)
      IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.executed_by_id) THEN
        RAISE EXCEPTION 'executed_by_frozen' USING ERRCODE = 'P0001', DETAIL = format('showing %s', NEW.id);
      END IF;
    ELSIF NEW.executed_by_id IS DISTINCT FROM NEW.executor_id
       OR NOT (   (NEW.status IS NOT DISTINCT FROM 'in_progress' AND OLD.status IS DISTINCT FROM 'in_progress')
               OR coalesce(current_setting('gezalink.backfill', true), '') = 'on')
    THEN
      -- (b)
      RAISE EXCEPTION 'executed_by_mismatch' USING ERRCODE = 'P0001', DETAIL = format('showing %s', NEW.id);
    END IF;
  END IF;

  RETURN NEW;
END
$function$
;

CREATE OR REPLACE FUNCTION public.fn_staff_assignment_to_profile()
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
$function$
;

CREATE OR REPLACE FUNCTION public.get_boost_options()
 RETURNS json
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select json_build_object(
    'packages', (
      select coalesce(
        json_agg(
          json_build_object(
            'id', id, 'label', label,
            'duration_days', duration_days, 'price_etb', price_etb::text
          ) order by sort_order
        ), '[]'::json)
      from public.boost_packages where is_active
    ),
    'banks', (
      select coalesce(
        json_agg(
          json_build_object(
            'id', id, 'bank_name', bank_name,
            'account_name', account_name, 'account_number', account_number
          ) order by sort_order
        ), '[]'::json)
      from public.boost_bank_accounts where is_active
    )
  );
$function$
;

CREATE OR REPLACE FUNCTION public.get_broker_context()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v uuid := auth.uid();
  v_prof record;
  v_lb record;
  v_app record;
  v_email text;
begin
  if v is null then return null; end if;
  select * into v_prof from public.profiles where id = v;
  if v_prof is null then return jsonb_build_object('application_status', 'none'); end if;

  select lb.*, sc.name as subcity_name into v_lb
    from public.local_broker_profiles lb
    left join public.sub_cities sc on sc.id = lb.primary_sub_city_id
   where lb.id = v;

  select * into v_app
    from public.broker_applications
   where applicant_id = v or phone = v_prof.phone_number
   order by created_at desc limit 1;

  select email into v_email from auth.users where id = v;

  return jsonb_build_object(
    'profile_id', v_prof.id,
    'full_name', v_prof.full_name,
    'phone', v_prof.phone_number,
    'email', v_email,
    'avatar_url', coalesce(v_prof.avatar_url, v_app.profile_photo_url),
    'role', v_prof.role,
    'tier', v_lb.tier,
    'subcity_id', v_lb.primary_sub_city_id,
    'subcity_name', v_lb.subcity_name,
    'is_active', coalesce(v_lb.is_active, false),
    'is_blocked', coalesce(v_lb.compliance_flag, false),
    'member_since', v_prof.created_at,
    'identity_status', v_prof.identity_verification_status,
    'license_status', null,
    'application_status', coalesce(
      v_app.status,
      case when v_lb.id is not null then 'approved' else 'none' end
    ),
    'application_reason', v_app.rejection_reason,
    'application_reference', case
      when v_app.id is not null
      then 'KL-' || to_char(v_app.created_at, 'YYYY') || '-' ||
           lpad((abs(hashtext(v_app.id::text)) % 100000)::text, 5, '0')
      else null end
  );
end $function$
;

CREATE OR REPLACE FUNCTION public.get_broker_dashboard()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  b uuid := public._require_broker();
  v_result jsonb;
begin
  select jsonb_build_object(
    'total_deals', (select count(*) from public.payout_requests where payee_id = b and payout_type = 'broker'),
    'total_received', (select coalesce(sum(amount),0) from public.payout_requests where payee_id = b and payout_type='broker' and status = 'settled'),
    'pending_payment', (
      select coalesce(sum(pr.amount),0) from public.payout_requests pr
        join public.listing_transactions t on t.id = pr.transaction_id
       where pr.payee_id = b and pr.payout_type='broker'
         and t.verification_status = 'verified'
         and pr.status in ('pending','approved','payment_submitted')),
    'deals_pending', (
      select count(*) from public.listing_transactions t
       where t.executed_by_id = b
         and t.verification_status = 'pending_financial_verification'),
    'deals_needing_correction', (
      select count(*) from public.listing_transactions t
       where t.executed_by_id = b
         and t.verification_status = 'correction_requested'),
    'deals_active', (
      select count(*) from public.payout_requests pr
        join public.listing_transactions t on t.id = pr.transaction_id
       where pr.payee_id = b and pr.payout_type='broker' and t.verification_status='verified'
         and pr.status in ('pending','approved','payment_submitted')),
    'deals_paid', (select count(*) from public.payout_requests where payee_id=b and payout_type='broker' and status='settled'),
    'listings_active', (select count(*) from public.listings where local_broker_id=b and status='active' and deleted_at is null),
    'listings_pending', (select count(*) from public.listings where local_broker_id=b and status='pending_verification' and deleted_at is null),
    'listings_rejected', (select count(*) from public.listings where local_broker_id=b and status='draft' and rejection_reason is not null and deleted_at is null),
    'recent_activity', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', n.id, 'title', n.title, 'body', n.body, 'created_at', n.created_at
      ) order by n.created_at desc), '[]'::jsonb)
      from (select * from public.in_app_notifications where recipient_id = b order by created_at desc limit 8) n)
  ) into v_result;
  return v_result;
end $function$
;

CREATE OR REPLACE FUNCTION public.get_broker_deal(p_payout_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker(); v jsonb;
begin
  select jsonb_build_object(
    'payout_id', pr.id, 'transaction_id', t.id, 'listing_id', l.id, 'listing_title', l.title,
    'closing_price', t.closing_price, 'commission_amount', pr.amount, 'total_commission', t.total_commission,
    'contract_type', t.contract_type, 'payment_channel', pr.payment_channel,
    'payment_reference', pr.payment_reference, 'payment_date', pr.payment_date,
    'invoice_number', inv.invoice_number, 'invoice_status', inv.status,
    'verification_status', t.verification_status, 'commission_status', pr.status,
    'buyer_name', t.buyer_name, 'buyer_phone', t.buyer_phone,
    'seller_name', t.seller_name, 'seller_phone', t.seller_phone, 'closed_at', t.closed_at,
    'correction_reason', t.correction_reason, 'abandon_reason', t.abandon_reason,
    'bucket', case
      when t.verification_status='pending_financial_verification' then 'pending'
      when t.verification_status='correction_requested' then 'correction'
      when t.verification_status in ('abandoned','rejected') then 'abandoned'
      when pr.status='settled' then 'paid' else 'active' end
  ) into v
  from public.listing_transactions t
  join public.listings l on l.id = t.listing_id
  left join public.payout_requests pr
    on pr.transaction_id = t.id and pr.payee_id = b and pr.payout_type = 'broker'
  left join public.invoices inv on inv.transaction_id = t.id
  where (pr.id is not null or t.executed_by_id = b)
    and (pr.id = p_payout_id or (pr.id is null and t.id = p_payout_id));
  if v is null then raise exception 'not_found' using errcode='P0002'; end if;
  return v;
end $function$
;

CREATE OR REPLACE FUNCTION public.get_broker_listing(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker(); v jsonb;
begin
  select jsonb_build_object(
    'id', l.id, 'title', l.title, 'description', l.description, 'price', l.price,
    'purpose', l.purpose, 'property_type', l.property_type,
    'status', case when l.status='draft' and l.rejection_reason is not null then 'rejected' else l.status::text end,
    'subcity_id', l.sub_city_id, 'subcity_name', sc.name, 'woreda', pm.woreda,
    'bedrooms', pm.bedrooms, 'bathrooms', pm.bathrooms, 'kitchens', pm.kitchens, 'area_sqm', pm.area_sqm,
    'floor_count', pm.floor_count,
    'nearby_schools', pm.nearby_schools, 'nearby_hospitals', pm.nearby_hospitals, 'nearby_markets', pm.nearby_markets,
    'amenities', (
      select coalesce(jsonb_agg(val), '[]'::jsonb)
      from (
        select 'Parking' as val where pm.has_parking
        union all select 'Generator' where pm.has_generator
        union all select 'Water Tank' where pm.has_water_tank
        union all select 'Elevator' where pm.has_elevator
        union all select 'Security Guard' where pm.has_security_guard
        union all select 'Balcony / Terrace' where pm.has_balcony_terrace
        union all select 'Furnished' where pm.is_furnished
      ) a
    ),
    'cover_url', (select storage_url from public.listing_media m where m.listing_id=l.id and m.media_type = 'image' order by is_primary desc, sort_order asc limit 1),
    'images', coalesce((select jsonb_agg(storage_url order by sort_order) from public.listing_media m where m.listing_id=l.id and m.media_type = 'image'), '[]'::jsonb),
    'video', (
      select jsonb_build_object('id', m.id, 'storage_url', m.storage_url, 'status', m.status::text)
      from public.listing_media m
      where m.listing_id = l.id and m.media_type = 'video' and m.status <> 'failed'
      limit 1
    ),
    'open_offers', (select count(*) from public.offers o where o.listing_id = l.id and o.status in ('submitted', 'countered')),
    'rejection_reason', l.rejection_reason, 'suspended', (l.status='closed'),
    'is_negotiable', l.is_negotiable, 'is_high_value', l.is_high_value,
    'deal_price', (select d.deal_price from public.listing_current_deals d where d.listing_id = l.id), 'deal_expires_at', (select d.deal_expires_at from public.listing_current_deals d where d.listing_id = l.id)
  ) into v
  from public.listings l
  left join public.sub_cities sc on sc.id = l.sub_city_id
  left join public.property_metadata pm on pm.id = l.id
  where l.id = p_id and l.local_broker_id = b and l.deleted_at is null;
  if v is null then raise exception 'listing_not_found' using errcode='P0002'; end if;
  return v;
end $function$
;

CREATE OR REPLACE FUNCTION public.get_broker_notifications()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker();
begin
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', n.id, 'title', n.title, 'body', n.body, 'deep_link', n.deep_link,
      'is_read', n.is_read, 'created_at', n.created_at
    ) order by n.created_at desc), '[]'::jsonb)
    from (select * from public.in_app_notifications where recipient_id = b order by created_at desc limit 100) n
  );
end $function$
;

CREATE OR REPLACE FUNCTION public.get_broker_showing(p_showing_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b uuid := public._require_showing_executor(p_showing_id);
  v jsonb;
BEGIN
  SELECT jsonb_build_object(
    'id', sr.id, 'status', sr.status, 'outcome', sr.outcome,
    '@@status', sr.status, '@@outcome', sr.outcome,
    'started_at', sr.started_at, 'code_verified', (sr.code_verified_at IS NOT NULL),
    'scheduled_at', sr.scheduled_at,
    'listing_id', l.id, 'property_title', l.title,
    'requirement_id', sr.requirement_id,
    -- The requirement's accepted, non-backup offer on this listing: what the agreement
    -- and the deal are keyed by. NULL until an offer is accepted.
    'accepted_offer_id', (
      SELECT o.id FROM public.offers o
       WHERE o.requirement_id = sr.requirement_id AND o.listing_id = sr.listing_id
         AND o.status = 'accepted' AND o.backup_queued_at IS NULL
       ORDER BY o.updated_at DESC LIMIT 1),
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
  LEFT JOIN public.listings l ON l.id = sr.listing_id
  LEFT JOIN public.customers c ON c.id = sr.customer_id
  LEFT JOIN public.profiles cp ON cp.id = c.profile_id
  LEFT JOIN public.property_requirements r ON r.id = sr.requirement_id
  LEFT JOIN public.profiles ap ON ap.id = r.current_advisor_id
  WHERE sr.id = p_showing_id;
  IF v IS NULL THEN RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN v;
END
$function$
;

CREATE OR REPLACE FUNCTION public.get_broker_status()
 RETURNS json
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select json_build_object(
    'role', (select role::text from public.profiles where id = auth.uid()),
    'application_status', (
      select status from public.broker_applications
      where applicant_id = auth.uid()
      order by created_at desc limit 1
    )
  );
$function$
;

CREATE OR REPLACE FUNCTION public.get_deal_commission_preview_v2(p_offer_id uuid, p_closing_price numeric, p_contract_type text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b          uuid := public._require_broker();
  v_listing  record;
  v_contract public."ContractType";
  v_rule     record;
  v_total    numeric;
BEGIN
  IF p_closing_price IS NULL OR p_closing_price <= 0 THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  IF p_contract_type IS NULL THEN RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001'; END IF;
  v_contract := p_contract_type::public."ContractType";

  SELECT l.id, l.sub_city_id, l.listing_source, sc.city_id AS city_id
    INTO v_listing
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    JOIN public.sub_cities sc ON sc.id = l.sub_city_id
   WHERE o.id = p_offer_id AND l.local_broker_id = b;
  IF v_listing.id IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0003'; END IF;

  SELECT * INTO v_rule FROM public.commission_rules
   WHERE contract_type = v_contract AND listing_source = v_listing.listing_source
     AND city_id = v_listing.city_id
     AND effective_from <= now() AND (effective_to IS NULL OR effective_to > now())
   ORDER BY effective_from DESC LIMIT 1;
  IF v_rule.id IS NULL THEN
    SELECT * INTO v_rule FROM public.commission_rules
     WHERE contract_type = v_contract AND listing_source = v_listing.listing_source
       AND city_id IS NULL
       AND effective_from <= now() AND (effective_to IS NULL OR effective_to > now())
     ORDER BY effective_from DESC LIMIT 1;
  END IF;
  IF v_rule.id IS NULL THEN RAISE EXCEPTION 'no_commission_rule' USING ERRCODE = 'P0005'; END IF;

  v_total := round(p_closing_price * v_rule.total_commission_pct, 2);

  RETURN jsonb_build_object(
    'total_commission', v_total::text,
    'total_commission_pct', v_rule.total_commission_pct
  );
END
$function$
;

CREATE OR REPLACE FUNCTION public.get_guest_offer_for_token(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_t record;
BEGIN
  SELECT t.id, t.expires_at, o.id AS offer_id, o.status, o.current_amount, o.occupant_count, o.move_in_date,
         o.lease_duration_months, l.title, l.status AS listing_status
    INTO v_t
    FROM public.offer_guest_tokens t JOIN public.offers o ON o.id = t.offer_id JOIN public.listings l ON l.id = o.listing_id
   WHERE t.token_hash = public._guest_hash(coalesce(p_token, '')) AND t.used_at IS NULL AND t.expires_at > now();
  IF v_t.id IS NULL OR v_t.status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'guest_token_invalid' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('offer_id', v_t.offer_id, 'listing_title', v_t.title, 'amount', v_t.current_amount,
                            'occupant_count', v_t.occupant_count, 'move_in_date', v_t.move_in_date,
                            'lease_duration_months', v_t.lease_duration_months, 'expires_at', v_t.expires_at,
                            'listing_available', v_t.listing_status IN ('active', 'under_offer'));
END
$function$
;

CREATE OR REPLACE FUNCTION public.get_legacy_record(p_source_table text, p_source_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_map     jsonb;
  v_archive jsonb;
BEGIN
  PERFORM public._require_staff(ARRAY['super_admin']);

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'target_table', m.target_table, 'target_id', m.target_id,
           'relation', m.relation, 'note', m.note, 'migrated_at', m.migrated_at)
           ORDER BY m.migrated_at), '[]'::jsonb)
    INTO v_map
    FROM public.legacy_record_map m
   WHERE m.source_table = p_source_table AND m.source_id = p_source_id;

  SELECT a.row_data INTO v_archive
    FROM public.legacy_crm_archive a
   WHERE a.source_table = p_source_table AND a.source_id = p_source_id
   ORDER BY a.archived_at DESC
   LIMIT 1;

  RETURN jsonb_build_object('source_table', p_source_table, 'source_id', p_source_id,
                             'map', v_map, 'archive', v_archive);
END
$function$
;

CREATE OR REPLACE FUNCTION public.get_my_appointments()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
        '@@status', s.status,
        'cancel_reason', s.cancel_reason,
        'client_confirmed', s.client_confirmed,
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
    LEFT JOIN public.profiles ex ON ex.id = s.executor_id
    WHERE s.customer_id = v_customer
  ) t;
  RETURN v_result;
END
$function$
;

CREATE OR REPLACE FUNCTION public.get_my_avatar_url()
 RETURNS text
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select avatar_url from public.profiles where id = auth.uid();
$function$
;

CREATE OR REPLACE FUNCTION public.get_my_boost_requests()
 RETURNS json
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(row_to_json(t) order by t.created_at desc), '[]'::json)
  from (
    select
      r.id, r.status::text as status, r.amount::text as amount, r.duration_days,
      r.bank_name, r.bank_reference, r.created_at, r.expires_at,
      l.title as listing_title, l.id as listing_id,
      pk.label as package_label
    from public.listing_boost_records r
    join public.listings l on l.id = r.listing_id
    left join public.boost_packages pk on pk.id = r.package_id
    where r.requested_by_id = auth.uid()
  ) t;
$function$
;

CREATE OR REPLACE FUNCTION public.get_my_last_broker_application()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v uuid := auth.uid();
  v_phone text;
  v_app record;
begin
  if v is null then return null; end if;
  select phone_number into v_phone from public.profiles where id = v;

  select * into v_app
    from public.broker_applications
   where applicant_id = v or phone = v_phone
   order by created_at desc limit 1;

  if v_app.id is null then return null; end if;

  return jsonb_build_object(
    'status', v_app.status,
    'full_name', v_app.full_name,
    'phone', v_app.phone,
    'email', v_app.email,
    'subcity_id', v_app.sub_city_id,
    'company_name', v_app.company_name,
    'years_experience', v_app.years_experience,
    'national_id_number', v_app.national_id_number,
    'business_license_no', v_app.business_license_no,
    'national_id_url', v_app.national_id_url,
    'profile_photo_url', v_app.profile_photo_url,
    'business_license_url', v_app.business_license_url,
    'additional_doc_urls', coalesce(v_app.additional_docs, '[]'::jsonb)
  );
end $function$
;

CREATE OR REPLACE FUNCTION public.get_my_listings()
 RETURNS json
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(row_to_json(t) order by t.created_at desc), '[]'::json)
  from (
    select
      l.id, l.title, l.price::text as price, l.purpose::text as purpose,
      l.property_type::text as property_type, l.status::text as status,
      l.is_public, l.is_boosted, l.is_demoted, l.created_at,
      l.last_renewed_at, l.activated_at,
      (select d.deal_price from public.listing_current_deals d where d.listing_id = l.id)::text as deal_price, (select d.deal_expires_at from public.listing_current_deals d where d.listing_id = l.id),
      sc.name as subcity_name,
      (
        select m.storage_url from public.listing_media m
        where m.listing_id = l.id
        order by m.is_primary desc, m.created_at asc
        limit 1
      ) as cover_url
    from public.listings l
    join public.sub_cities sc on sc.id = l.sub_city_id
    where l.owner_id = auth.uid() and l.deleted_at is null
  ) t;
$function$
;

CREATE OR REPLACE FUNCTION public.get_my_notifications()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := auth.uid(); v jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'title', title, 'body', body, 'deep_link', deep_link,
           'is_read', is_read, 'created_at', created_at) order by created_at desc), '[]'::jsonb)
    into v from public.in_app_notifications where recipient_id = v_uid;
  return v;
end; $function$
;

CREATE OR REPLACE FUNCTION public.get_my_offers(p_limit integer DEFAULT 20, p_cursor_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_id uuid DEFAULT NULL::uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(json_agg(row_to_json(t) ORDER BY t.updated_at DESC, t.id DESC), '[]'::json)
  FROM (
    SELECT
      ofr.id, ofr.listing_id,
      ofr.current_amount::text AS current_amount,
      ofr.status::text AS state,
      ofr.close_reason::text AS close_reason,
      (ofr.ghost_at IS NOT NULL) AS ghost,
      ofr.last_actor_role::text AS last_actor_role,
      ofr.occupant_count, ofr.move_in_date, ofr.move_in_end_date, ofr.updated_at,
      l.title AS listing_title, l.price::text AS listing_price,
      adv.full_name AS advisor_name,
      adv.phone_number AS advisor_phone,
      ofr.requirement_id,
      (
        SELECT m.storage_url FROM public.listing_media m
         WHERE m.listing_id = l.id AND m.media_type = 'image'
         ORDER BY m.is_primary DESC, m.created_at ASC LIMIT 1
      ) AS cover_url
    FROM public.offers ofr
    JOIN public.listings l ON l.id = ofr.listing_id
    LEFT JOIN public.property_requirements r ON r.id = ofr.requirement_id
    LEFT JOIN public.profiles adv ON adv.id = r.current_advisor_id
    WHERE ofr.customer_id IN (SELECT c.id FROM public.customers c WHERE c.profile_id = auth.uid())
      AND (p_cursor_updated_at IS NULL OR (ofr.updated_at, ofr.id) < (p_cursor_updated_at, p_cursor_id))
    ORDER BY ofr.updated_at DESC, ofr.id DESC
    LIMIT least(greatest(coalesce(p_limit, 20), 1), 50)
  ) t;
$function$
;

CREATE OR REPLACE FUNCTION public.get_my_requirements()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
          WHERE s.requirement_id = r.id AND s.status IN ('requested', 'confirmed', 'in_progress'))::int AS open_showings,
        (SELECT count(*) FROM public.showing_requests s
          WHERE s.requirement_id = r.id)::int AS total_showings,
        (SELECT count(*) FROM public.offers o
          WHERE o.requirement_id = r.id AND o.status IN ('draft', 'submitted', 'countered', 'accepted'))::int AS open_offers,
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
$function$
;

CREATE OR REPLACE FUNCTION public.get_notification_prefs()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v uuid := auth.uid();
  v_prefs jsonb;
begin
  if v is null then raise exception 'unauthorized'; end if;
  select notification_prefs into v_prefs from public.profiles where id = v;
  return jsonb_build_object(
    'push_enabled', coalesce((v_prefs->>'push_enabled')::boolean, true),
    'listings',     coalesce((v_prefs->>'listings')::boolean, true),
    'deals',        coalesce((v_prefs->>'deals')::boolean, true),
    'showings',     coalesce((v_prefs->>'showings')::boolean, true),
    'account',      coalesce((v_prefs->>'account')::boolean, true)
  );
end $function$
;

CREATE OR REPLACE FUNCTION public.get_offer_agreement(p_offer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b          uuid := auth.uid();
  v_listing  uuid;
  v_closer   uuid;
  v_a        record;
  v_by_name  text;
BEGIN
  IF b IS NULL OR NOT public._profile_active(b) THEN
    RAISE EXCEPTION 'not_agreement_capturer' USING ERRCODE = 'P0001';
  END IF;
  SELECT o.listing_id INTO v_listing FROM public.offers o WHERE o.id = p_offer_id;
  IF v_listing IS NULL THEN RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002'; END IF;

  -- Raises offer_not_accepted itself when the offer is not accepted / is a backup.
  IF NOT EXISTS (SELECT 1 FROM public._agreement_capturers(p_offer_id) c WHERE c.profile_id = b) THEN
    RAISE EXCEPTION 'not_agreement_capturer' USING ERRCODE = 'P0001';
  END IF;
  v_closer := public._designated_closer(v_listing);

  SELECT a.id, a.status, a.filled_by_id, a.tenant_signed_at, a.owner_signed_at,
         (a.photo_document_id IS NOT NULL) AS has_photo, (a.transaction_id IS NOT NULL) AS has_deal,
         EXISTS (SELECT 1 FROM public.agreement_codes c WHERE c.agreement_id = a.id) AS code_bound
    INTO v_a
    FROM public.agreements a
   WHERE a.offer_id = p_offer_id
   ORDER BY a.created_at DESC LIMIT 1;

  IF v_a.id IS NOT NULL THEN
    SELECT p.full_name INTO v_by_name FROM public.profiles p WHERE p.id = v_a.filled_by_id;
  END IF;

  RETURN jsonb_build_object(
    'offer_id', p_offer_id,
    'is_closer', (v_closer IS NOT DISTINCT FROM b),
    'agreement', CASE WHEN v_a.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', v_a.id, 'status', v_a.status,
      'filled_by_id', v_a.filled_by_id, 'filled_by_name', v_by_name,
      'filled_by_me', (v_a.filled_by_id IS NOT DISTINCT FROM b),
      'tenant_signed_at', v_a.tenant_signed_at, 'owner_signed_at', v_a.owner_signed_at,
      'photo_uploaded', v_a.has_photo, 'code_bound', v_a.code_bound, 'closed', v_a.has_deal) END
  );
END
$function$
;

CREATE OR REPLACE FUNCTION public.get_offer_contact(p_offer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid          uuid := auth.uid();
  v_side         text;
  v_o            record;
  v_target       uuid;
  v_name         text;
  v_phone        text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;
  SELECT o.id, o.status, c.profile_id AS customer_profile,
         coalesce(l.local_broker_id, l.owner_id) AS responder, l.is_high_value, adv.full_name AS advisor_name
    INTO v_o
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    LEFT JOIN public.customers c ON c.id = o.customer_id
    LEFT JOIN public.property_requirements r ON r.id = o.requirement_id
    LEFT JOIN public.profiles adv ON adv.id = r.current_advisor_id
   WHERE o.id = p_offer_id;
  IF v_o.id IS NULL THEN RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002'; END IF;
  v_side := public._offer_party(p_offer_id, v_uid);
  IF v_side IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001'; END IF;
  IF v_o.status IS DISTINCT FROM 'accepted' THEN RAISE EXCEPTION 'not_accepted' USING ERRCODE = 'P0001'; END IF;

  IF v_o.is_high_value THEN
    RETURN jsonb_build_object('mode', 'call_center', 'advisor_name', v_o.advisor_name);
  END IF;

  v_target := CASE WHEN v_side = 'tenant' THEN v_o.responder ELSE v_o.customer_profile END;
  SELECT full_name, phone_number INTO v_name, v_phone FROM public.profiles WHERE id = v_target;
  RETURN jsonb_build_object('mode', 'direct', 'name', v_name, 'phone', v_phone);
END
$function$
;

CREATE OR REPLACE FUNCTION public.get_offer_thread(p_offer_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_side   text;
  v_state  public."OfferStatus";
  v_result json;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;
  SELECT o.status INTO v_state FROM public.offers o WHERE o.id = p_offer_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002'; END IF;
  v_side := public._offer_party(p_offer_id, v_uid);
  IF v_side IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001'; END IF;
  -- A draft is between the customer and their advisor; the property side has not been told.
  IF v_side = 'owner' AND v_state = 'draft' THEN RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002'; END IF;

  SELECT json_build_object(
    'id', ofr.id,
    'listing_id', ofr.listing_id,
    'listing_title', l.title,
    'listing_price', l.price::text,
    'is_high_value', l.is_high_value,
    'tenant_id', c.profile_id,
    'tenant_name', coalesce(c.full_name, p.full_name),
    'owner_id', coalesce(l.local_broker_id, l.owner_id),
    'advisor_name', adv.full_name,
    'advisor_phone', adv.phone_number,
    'requirement_id', ofr.requirement_id,
    'occupant_count', ofr.occupant_count,
    'move_in_date', ofr.move_in_date,
    'move_in_end_date', ofr.move_in_end_date,
    'lease_duration_months', ofr.lease_duration_months,
    'occupant_type', ofr.occupant_type::text,
    'has_pets', ofr.has_pets,
    'initial_amount', ofr.initial_amount::text,
    'current_amount', ofr.current_amount::text,
    'state', ofr.status::text,
    'close_reason', ofr.close_reason::text,
    'ghost', (ofr.ghost_at IS NOT NULL),
    'last_actor_role', ofr.last_actor_role::text,
    'backup_queued_at', ofr.backup_queued_at,
    'viewer_role', CASE v_side WHEN 'tenant' THEN 'customer' WHEN 'owner' THEN 'property' END,
    'events', (
      SELECT coalesce(json_agg(json_build_object(
        'id', e.id, 'actor_role', e.actor_role::text, 'type', e.type::text,
        'amount', e.amount::text, 'created_at', e.created_at
      ) ORDER BY e.created_at ASC), '[]'::json)
      FROM public.offer_events e WHERE e.offer_id = ofr.id
    )
  )
  INTO v_result
  FROM public.offers ofr
  JOIN public.listings l ON l.id = ofr.listing_id
  JOIN public.customers c ON c.id = ofr.customer_id
  LEFT JOIN public.profiles p ON p.id = c.profile_id
  LEFT JOIN public.property_requirements r ON r.id = ofr.requirement_id
  LEFT JOIN public.profiles adv ON adv.id = r.current_advisor_id
  WHERE ofr.id = p_offer_id;

  RETURN v_result;
END
$function$
;

CREATE OR REPLACE FUNCTION public.get_public_offer_counts(p_listing_ids uuid[])
 RETURNS TABLE(listing_id uuid, offer_count integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT o.listing_id, count(*)::int AS offer_count
    FROM public.offers o
   WHERE o.listing_id = ANY (p_listing_ids)
     AND o.status IN ('submitted', 'countered')
   GROUP BY o.listing_id;
$function$
;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  insert into public.profiles (
    id, full_name, phone_number, role, identity_verification_status, created_at, updated_at
  ) values (
    new.id,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'full_name', ''),
      nullif(new.raw_user_meta_data ->> 'name', ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      'Gezalink User'
    ),
    coalesce(
      nullif(new.phone, ''),
      nullif(new.raw_user_meta_data ->> 'phone', ''),
      'pending:' || new.id::text
    ),
    'tenant',
    'unverified',
    now(),
    now()
  )
  on conflict (id) do nothing;

  return new;
exception
  when others then
    -- Never abort the auth signup because of profile creation.
    raise warning 'handle_new_user failed for %: %', new.id, sqlerrm;
    return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.list_broker_deals(p_bucket text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker();
begin
  return (
    select coalesce(jsonb_agg(row order by row->>'closed_at' desc nulls last), '[]'::jsonb) from (
      select jsonb_build_object(
        'payout_id', pr.id, 'transaction_id', t.id, 'listing_id', l.id, 'listing_title', l.title,
        'closing_price', t.closing_price, 'commission_amount', pr.amount, 'total_commission', t.total_commission,
        'contract_type', t.contract_type, 'payment_channel', pr.payment_channel,
        'payment_reference', pr.payment_reference, 'payment_date', pr.payment_date,
        'invoice_number', inv.invoice_number, 'invoice_status', inv.status,
        'verification_status', t.verification_status, 'commission_status', pr.status,
        'buyer_name', t.buyer_name, 'buyer_phone', t.buyer_phone, 'closed_at', t.closed_at,
        'correction_reason', t.correction_reason, 'abandon_reason', t.abandon_reason,
        'bucket', case
          when t.verification_status = 'pending_financial_verification' then 'pending'
          when t.verification_status = 'correction_requested' then 'correction'
          when t.verification_status in ('abandoned', 'rejected') then 'abandoned'
          when pr.status = 'settled' then 'paid' else 'active' end
      ) as row
      from public.listing_transactions t
      join public.listings l on l.id = t.listing_id
      -- Payee predicates belong in the JOIN, not the WHERE: in the WHERE they
      -- would turn this back into an inner join and re-hide pre-payout deals.
      left join public.payout_requests pr
        on pr.transaction_id = t.id and pr.payee_id = b and pr.payout_type = 'broker'
      left join public.invoices inv on inv.transaction_id = t.id
      where (pr.id is not null or t.executed_by_id = b)
        and case p_bucket
              when 'all' then true
              when 'pending' then t.verification_status = 'pending_financial_verification'
              when 'correction' then t.verification_status = 'correction_requested'
              when 'abandoned' then t.verification_status in ('abandoned', 'rejected')
              when 'paid' then pr.status = 'settled'
              else t.verification_status = 'verified' and pr.status in ('pending','approved','payment_submitted')
            end
    ) q
  );
end $function$
;

CREATE OR REPLACE FUNCTION public.list_broker_listings(p_status text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker();
begin
  return (
    select coalesce(jsonb_agg(row order by row->>'created_at' desc), '[]'::jsonb) from (
      select jsonb_build_object(
        'id', l.id, 'title', l.title, 'description', l.description, 'price', l.price,
        'purpose', l.purpose, 'property_type', l.property_type,
        'status', case when l.status = 'draft' and l.rejection_reason is not null then 'rejected' else l.status::text end,
        'subcity_id', l.sub_city_id, 'subcity_name', sc.name, 'woreda', pm.woreda,
        'bedrooms', pm.bedrooms, 'bathrooms', pm.bathrooms, 'kitchens', pm.kitchens, 'area_sqm', pm.area_sqm,
        'floor_count', pm.floor_count,
        'nearby_schools', pm.nearby_schools, 'nearby_hospitals', pm.nearby_hospitals, 'nearby_markets', pm.nearby_markets,
        'amenities', (
          select coalesce(jsonb_agg(val), '[]'::jsonb)
          from (
            select 'Parking' as val where pm.has_parking
            union all select 'Generator' where pm.has_generator
            union all select 'Water Tank' where pm.has_water_tank
            union all select 'Elevator' where pm.has_elevator
            union all select 'Security Guard' where pm.has_security_guard
            union all select 'Balcony / Terrace' where pm.has_balcony_terrace
            union all select 'Furnished' where pm.is_furnished
          ) a
        ),
        'cover_url', (select storage_url from public.listing_media m where m.listing_id = l.id and m.media_type = 'image' order by is_primary desc, sort_order asc limit 1),
        'images', '[]'::jsonb,
        'open_offers', (select count(*) from public.offers o where o.listing_id = l.id and o.status in ('submitted', 'countered')),
        'rejection_reason', l.rejection_reason,
        'suspended', (l.status = 'closed'),
        'is_negotiable', l.is_negotiable,
        'is_high_value', l.is_high_value,
        'deal_price', (select d.deal_price from public.listing_current_deals d where d.listing_id = l.id), 'deal_expires_at', (select d.deal_expires_at from public.listing_current_deals d where d.listing_id = l.id),
        'created_at', l.created_at
      ) as row
      from public.listings l
      left join public.sub_cities sc on sc.id = l.sub_city_id
      left join public.property_metadata pm on pm.id = l.id
      where l.local_broker_id = b and l.deleted_at is null
        and (
          p_status is null
          or (p_status = 'rejected' and l.status = 'draft' and l.rejection_reason is not null)
          or (p_status <> 'rejected' and l.status::text = p_status)
        )
    ) q
  );
end $function$
;

CREATE OR REPLACE FUNCTION public.list_broker_slots(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE b uuid := public._require_broker();
BEGIN
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', cs.id, 'slot_index', public._slot_index(cs.start_at),
      'slot_type', CASE
        WHEN cs.slot_type = 'showing_scheduled' AND sr.status = 'completed' THEN 'completed'
        ELSE cs.slot_type::text END,
      'start_at', cs.start_at, 'end_at', cs.end_at, 'note', cs.note,
      'showing_request_id', cs.showing_request_id,
      'showing_status', sr.status, 'showing_outcome', sr.outcome,
      'listing_id', l.id, 'property_title', l.title,
      'tenant_name', nullif(split_part(coalesce(c.full_name, cp.full_name, ''), ' ', 1), ''),
      'tenant_phone', CASE WHEN sr.code_verified_at IS NOT NULL
        THEN coalesce((SELECT cc.value FROM public.customer_contacts cc
                        WHERE cc.customer_id = sr.customer_id AND cc.kind = 'phone'
                        ORDER BY cc.is_primary DESC, cc.created_at LIMIT 1), cp.phone_number) END
    )), '[]'::jsonb)
      FROM public.calendar_slots cs
      LEFT JOIN public.showing_requests sr ON sr.id = cs.showing_request_id
      LEFT JOIN public.listings l ON l.id = sr.listing_id
      LEFT JOIN public.customers c ON c.id = sr.customer_id
      LEFT JOIN public.profiles cp ON cp.id = c.profile_id
     WHERE cs.owner_id = b
       AND cs.start_at >= p_from::timestamptz
       AND cs.start_at < (p_to + 1)::timestamptz
  );
END
$function$
;

CREATE OR REPLACE FUNCTION public.list_cities()
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name
  ) order by c.name), '[]'::jsonb)
  from public.cities c
  where c.is_active = true;
$function$
;

CREATE OR REPLACE FUNCTION public.list_deal_payment_accounts_v2(p_offer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b         uuid := public._require_broker();
  v_city_id uuid;
BEGIN
  SELECT sc.city_id INTO v_city_id
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    JOIN public.sub_cities sc ON sc.id = l.sub_city_id
   WHERE o.id = p_offer_id AND l.local_broker_id = b;

  IF v_city_id IS NULL THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002'; END IF;

  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', a.id, 'kind', a.kind, 'provider_name', a.provider_name,
      'account_name', a.account_name, 'account_number', a.account_number
    ) ORDER BY a.kind, a.sort_order)
      FROM public.company_payment_accounts a
     WHERE a.city_id = v_city_id AND a.is_active = true
  ), '[]'::jsonb);
END
$function$
;

CREATE OR REPLACE FUNCTION public.list_sub_cities()
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', sc.id, 'name', sc.name, 'city_id', sc.city_id, 'city_name', c.name
  ) order by c.name, sc.name), '[]'::jsonb)
  from public.sub_cities sc
  join public.cities c on c.id = sc.city_id
  where sc.is_active = true;
$function$
;

CREATE OR REPLACE FUNCTION public.listing_accepts_offers(p_is_public boolean, p_status "ListingStatus", p_deleted_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$ SELECT p_is_public IS TRUE AND p_status IN ('active', 'under_offer') AND p_deleted_at IS NULL $function$
;

CREATE OR REPLACE FUNCTION public.listing_is_discoverable(p_is_public boolean, p_status "ListingStatus", p_deleted_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$ SELECT p_is_public IS TRUE AND p_status = 'active' AND p_deleted_at IS NULL $function$
;

CREATE OR REPLACE FUNCTION public.mark_agreement_owner_signed(p_agreement_id uuid, p_occurred_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select public._mark_agreement_signed(p_agreement_id, 'owner', p_occurred_at);
$function$
;

CREATE OR REPLACE FUNCTION public.mark_agreement_tenant_signed(p_agreement_id uuid, p_occurred_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select public._mark_agreement_signed(p_agreement_id, 'tenant', p_occurred_at);
$function$
;

CREATE OR REPLACE FUNCTION public.mark_all_broker_notifications_read()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker();
begin
  update public.in_app_notifications set is_read = true, read_at = now()
   where recipient_id = b and is_read = false;
  return jsonb_build_object('ok', true);
end $function$
;

CREATE OR REPLACE FUNCTION public.mark_all_notifications_read()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.in_app_notifications set is_read = true, read_at = now()
   where recipient_id = v_uid and is_read = false;
  return jsonb_build_object('ok', true);
end; $function$
;

CREATE OR REPLACE FUNCTION public.mark_broker_notification_read(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker();
begin
  update public.in_app_notifications set is_read = true, read_at = now()
   where id = p_id and recipient_id = b;
  return jsonb_build_object('ok', true);
end $function$
;

CREATE OR REPLACE FUNCTION public.mark_notification_read(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.in_app_notifications set is_read = true, read_at = now()
   where id = p_id and recipient_id = v_uid;
  return jsonb_build_object('ok', true);
end; $function$
;

CREATE OR REPLACE FUNCTION public.notify_overdue_showings()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
       AND sr.executor_id = b
       AND sr.status IN ('requested', 'confirmed')   -- not yet started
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
      FROM public.intake_city_assignments cca
     WHERE cca.city_id = v_rec.city_id
       AND NOT EXISTS (
         SELECT 1 FROM public.in_app_notifications n3
          WHERE n3.recipient_id = cca.profile_id AND n3.template_id = 'showing_overdue'
            AND (n3.payload->>'showing_id')::uuid = v_rec.showing_id
            AND n3.created_at > now() - interval '8 hours');
  END LOOP;

  RETURN jsonb_build_object('notified', v_count);
END
$function$
;

CREATE OR REPLACE FUNCTION public.notify_saved_search_matches()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record;
  v_count integer;
  v_notified integer := 0;
  v_types text[];
begin
  for r in select * from public.saved_searches loop
    v_types := case when jsonb_typeof(r.filters -> 'types') = 'array'
                    then array(select lower(jsonb_array_elements_text(r.filters -> 'types'))) end;

    select count(*) into v_count
    from public.listings l
    join public.sub_cities sc on sc.id = l.sub_city_id
    left join public.property_metadata pm on pm.id = l.id
    where public.listing_is_discoverable(l.is_public, l.status, l.deleted_at)
      and (r.last_notified_at is null or l.created_at > r.last_notified_at)
      and (v_types is null or array_length(v_types, 1) is null or l.property_type::text = any (v_types))
      and (r.filters ->> 'purpose' is null or l.purpose::text = (r.filters ->> 'purpose'))
      and ((r.filters ->> 'priceMin') is null or l.price >= (r.filters ->> 'priceMin')::numeric)
      and ((r.filters ->> 'priceMax') is null or l.price <= (r.filters ->> 'priceMax')::numeric)
      and ((r.filters ->> 'minBeds') is null or coalesce(pm.bedrooms, 0) >= (r.filters ->> 'minBeds')::int)
      and ((r.filters ->> 'subcity') is null or sc.name ilike '%' || (r.filters ->> 'subcity') || '%');

    if v_count > 0 then
      insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      values (
        r.profile_id, 'saved_search_match',
        jsonb_build_object('saved_search_id', r.id, 'match_count', v_count),
        'New matches for “' || r.name || '”',
        v_count || ' new ' || case when v_count = 1 then 'listing matches' else 'listings match' end || ' your saved search.',
        '/saved-searches'
      );
      update public.saved_searches set last_notified_at = now() where id = r.id;
      v_notified := v_notified + 1;
    end if;
  end loop;
  return jsonb_build_object('notified', v_notified);
end; $function$
;

CREATE OR REPLACE FUNCTION public.owner_add_listing_media(p_listing_id uuid, p_storage_url text, p_is_primary boolean DEFAULT false, p_sort_order integer DEFAULT 0)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner uuid;
  v_id    uuid;
begin
  if auth.uid() is null then
    raise exception 'unauthenticated';
  end if;
  if exists (select 1 from public.profiles where id = auth.uid() and role = 'local_broker') then
    raise exception 'broker_not_allowed';
  end if;

  select owner_id into v_owner from public.listings where id = p_listing_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  if p_is_primary then
    update public.listing_media set is_primary = false where listing_id = p_listing_id;
  end if;

  insert into public.listing_media (
    listing_id, storage_url, watermark_status, watermarked_url,
    upload_source, is_primary, sort_order, uploaded_by_id, created_at
  ) values (
    p_listing_id, p_storage_url, 'applied', p_storage_url,
    'owner_upload', p_is_primary, coalesce(p_sort_order, 0), auth.uid(), now()
  )
  returning id into v_id;

  return v_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_clear_deal(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner uuid;
begin
  select owner_id into v_owner from public.listings where id = p_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  perform public._set_listing_deal(p_id, null, null);
  update public.listings set updated_at = now() where id = p_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_create_listing(p_title text, p_description text, p_price numeric, p_property_type text, p_purpose text, p_sub_city_id uuid, p_bedrooms integer DEFAULT 0, p_bathrooms integer DEFAULT 0, p_area_sqm numeric DEFAULT NULL::numeric, p_is_furnished boolean DEFAULT false, p_has_parking boolean DEFAULT false, p_has_generator boolean DEFAULT false, p_has_water_tank boolean DEFAULT false, p_has_elevator boolean DEFAULT false, p_has_security_guard boolean DEFAULT false, p_has_balcony_terrace boolean DEFAULT false, p_lat numeric DEFAULT NULL::numeric, p_lng numeric DEFAULT NULL::numeric, p_floor_count integer DEFAULT 0, p_woreda text DEFAULT NULL::text, p_is_negotiable boolean DEFAULT false, p_construction_status text DEFAULT 'ready_to_move'::text, p_kitchens integer DEFAULT NULL::integer, p_nearby_schools text[] DEFAULT NULL::text[], p_nearby_hospitals text[] DEFAULT NULL::text[], p_nearby_markets text[] DEFAULT NULL::text[], p_deal_price numeric DEFAULT NULL::numeric, p_deal_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_role     public."UserRole";
  v_is_owner boolean;
  v_id       uuid;
begin
  if auth.uid() is null then
    raise exception 'unauthenticated';
  end if;

  select role, is_owner into v_role, v_is_owner from public.profiles where id = auth.uid();
  if v_role is null then
    raise exception 'not_an_owner';
  end if;
  -- Brokers list exclusively via partner-app; never through the marketplace flow.
  if v_role = 'local_broker' then
    raise exception 'broker_not_allowed';
  end if;
  if coalesce(v_is_owner, false) = false then
    raise exception 'not_an_owner';
  end if;

  if p_title is null or length(trim(p_title)) < 10 then
    raise exception 'invalid_title';
  end if;
  if p_price is null or p_price <= 0 then
    raise exception 'invalid_price';
  end if;
  if not exists (select 1 from public.sub_cities where id = p_sub_city_id) then
    raise exception 'invalid_sub_city';
  end if;
  if p_lat is not null and (p_lat < -90 or p_lat > 90) then
    raise exception 'invalid_coordinates';
  end if;
  if p_lng is not null and (p_lng < -180 or p_lng > 180) then
    raise exception 'invalid_coordinates';
  end if;
  if p_deal_price is not null and (p_deal_price <= 0 or p_deal_price >= p_price) then
    raise exception 'invalid_deal_price';
  end if;
  if p_deal_price is not null and p_deal_expires_at is null then
    raise exception 'deal_needs_expiry';
  end if;
  if p_deal_expires_at is not null and p_deal_expires_at <= now() then
    raise exception 'deal_expiry_in_past';
  end if;
  if p_deal_expires_at is not null and p_deal_expires_at > now() + interval '30 days' then
    raise exception 'deal_duration_too_long';
  end if;

  insert into public.listings (
    title, description, price, property_type, purpose, sub_city_id,
    is_negotiable, construction_status,
    lat, lng,
    status, listing_tier, is_public, listing_source, owner_id,
    last_renewed_at, created_at, updated_at
  ) values (
    trim(p_title),
    nullif(trim(coalesce(p_description, '')), ''),
    p_price,
    p_property_type::public."PropertyType",
    p_purpose::public."ListingPurpose",
    p_sub_city_id,
    coalesce(p_is_negotiable, false),
    coalesce(p_construction_status, 'ready_to_move')::public."ConstructionStatus",
    p_lat, p_lng,
    'draft', 'tier_1_free', false, 'owner_self_listed', auth.uid(),
    now(), now(), now()
  )
  returning id into v_id;

  perform public._set_listing_deal(v_id, p_deal_price, p_deal_expires_at);

  insert into public.property_metadata (
    id, bedrooms, bathrooms, kitchens, area_sqm, floor_count, is_furnished, woreda,
    nearby_schools, nearby_hospitals, nearby_markets,
    has_parking, has_generator, has_water_tank, has_elevator,
    has_security_guard, has_balcony_terrace, created_at, updated_at
  ) values (
    v_id,
    coalesce(p_bedrooms, 0), coalesce(p_bathrooms, 0), p_kitchens, p_area_sqm,
    coalesce(p_floor_count, 0), coalesce(p_is_furnished, false),
    nullif(trim(coalesce(p_woreda, '')), ''),
    p_nearby_schools, p_nearby_hospitals, p_nearby_markets,
    coalesce(p_has_parking, false), coalesce(p_has_generator, false),
    coalesce(p_has_water_tank, false), coalesce(p_has_elevator, false),
    coalesce(p_has_security_guard, false), coalesce(p_has_balcony_terrace, false),
    now(), now()
  );

  return v_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_delete_listing(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner uuid;
begin
  select owner_id into v_owner from public.listings where id = p_id;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  perform public._assert_listing_withdrawable(p_id);
  -- Closing first fires the demand-side cascade (offers, showings, shortlist, advisors).
  perform public._transition_listing(p_id, 'closed');

  update public.listings
    set deleted_at = now(), is_public = false, updated_at = now()
    where id = p_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_delete_listing_media(p_media_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner   uuid;
  v_listing uuid;
  v_primary boolean;
begin
  select l.owner_id, m.listing_id, m.is_primary
    into v_owner, v_listing, v_primary
  from public.listing_media m
  join public.listings l on l.id = m.listing_id
  where m.id = p_media_id and l.deleted_at is null;

  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  delete from public.listing_media where id = p_media_id;

  -- If the cover was removed, promote the next photo so a cover always exists.
  if v_primary then
    update public.listing_media set is_primary = true
    where id = (
      select id from public.listing_media
      where listing_id = v_listing
      order by sort_order asc, created_at asc
      limit 1
    );
  end if;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_delete_listing_video(p_media_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner uuid;
  v_uid   uuid := auth.uid();
begin
  select l.owner_id into v_owner
  from public.listing_media m
  join public.listings l on l.id = m.listing_id
  where m.id = p_media_id and m.media_type = 'video' and l.deleted_at is null;

  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> v_uid then
    raise exception 'forbidden';
  end if;

  delete from public.listing_media where id = p_media_id and media_type = 'video';
end;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_get_listing(p_id uuid)
 RETURNS json
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select row_to_json(t)
  from (
    select
      l.id, l.title, l.description, l.price::text as price,
      l.property_type::text as property_type, l.purpose::text as purpose,
      l.sub_city_id, l.status::text as status,
      l.lat::text as lat, l.lng::text as lng,
      l.is_negotiable,
      l.construction_status::text as construction_status,
      (select d.deal_price from public.listing_current_deals d where d.listing_id = l.id)::text as deal_price, (select d.deal_expires_at from public.listing_current_deals d where d.listing_id = l.id),
      pm.bedrooms, pm.bathrooms, pm.kitchens, pm.area_sqm::text as area_sqm,
      pm.floor_count, pm.woreda,
      pm.nearby_schools, pm.nearby_hospitals, pm.nearby_markets,
      pm.is_furnished, pm.has_parking, pm.has_generator, pm.has_water_tank,
      pm.has_elevator, pm.has_security_guard, pm.has_balcony_terrace
    from public.listings l
    left join public.property_metadata pm on pm.id = l.id
    where l.id = p_id and l.owner_id = auth.uid() and l.deleted_at is null
  ) t;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_get_listing_video(p_listing_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner uuid;
  v_out   jsonb;
begin
  select owner_id into v_owner
  from public.listings
  where id = p_listing_id and deleted_at is null;

  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  select jsonb_build_object('id', m.id, 'storage_url', m.storage_url, 'status', m.status::text)
    into v_out
  from public.listing_media m
  where m.listing_id = p_listing_id and m.media_type = 'video' and m.status <> 'failed'
  limit 1;

  return v_out; -- null when the listing has no video
end;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_get_single_unit(p_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_owner uuid; v_val boolean;
begin
  select owner_id, is_single_unit into v_owner, v_val from public.listings where id = p_id;
  if v_owner is null then raise exception 'not_found'; end if;
  if v_owner <> auth.uid() then raise exception 'forbidden'; end if;
  return v_val;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_list_listing_media(p_listing_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner uuid;
  v_out   json;
begin
  select owner_id into v_owner from public.listings where id = p_listing_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  select coalesce(json_agg(row_to_json(t) order by t.is_primary desc, t.sort_order asc, t.created_at asc), '[]'::json)
    into v_out
  from (
    select id, storage_url, is_primary, sort_order, created_at
    from public.listing_media
    where listing_id = p_listing_id and media_type = 'image'
  ) t;
  return v_out;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_list_offers(p_limit integer DEFAULT 20, p_cursor_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_id uuid DEFAULT NULL::uuid, p_bucket text DEFAULT 'all'::text)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(json_agg(row_to_json(t) ORDER BY t.updated_at DESC, t.id DESC), '[]'::json)
  FROM (
    SELECT
      ofr.id, ofr.listing_id,
      ofr.current_amount::text AS current_amount,
      ofr.status::text AS state,
      ofr.close_reason::text AS close_reason,
      (ofr.ghost_at IS NOT NULL) AS ghost,
      ofr.last_actor_role::text AS last_actor_role,
      ofr.occupant_count, ofr.move_in_date, ofr.move_in_end_date, ofr.updated_at,
      ofr.backup_queued_at,
      coalesce(c.full_name, p.full_name) AS tenant_name,
      adv.full_name AS advisor_name,
      adv.phone_number AS advisor_phone,
      l.title AS listing_title, l.price::text AS listing_price
    FROM public.offers ofr
    JOIN public.listings l ON l.id = ofr.listing_id
    JOIN public.customers c ON c.id = ofr.customer_id
    LEFT JOIN public.profiles p ON p.id = c.profile_id
    LEFT JOIN public.property_requirements r ON r.id = ofr.requirement_id
    LEFT JOIN public.profiles adv ON adv.id = r.current_advisor_id
    WHERE coalesce(l.local_broker_id, l.owner_id) = auth.uid()
      -- A draft is between the customer and their advisor.
      AND ofr.status IS DISTINCT FROM 'draft'
      AND (
        coalesce(p_bucket, 'all') = 'all'
        OR (p_bucket = 'pending' AND ofr.status IN ('submitted', 'countered'))
        OR (p_bucket = 'accepted' AND ofr.status = 'accepted')
        OR (p_bucket = 'declined' AND ofr.status IN ('rejected', 'withdrawn', 'fell_through', 'expired'))
      )
      AND (p_cursor_updated_at IS NULL OR (ofr.updated_at, ofr.id) < (p_cursor_updated_at, p_cursor_id))
    ORDER BY ofr.updated_at DESC, ofr.id DESC
    LIMIT least(greatest(coalesce(p_limit, 20), 1), 50)
  ) t;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_notify_self(p_template text, p_title text, p_body text, p_deep_link text, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then
    return;
  end if;
  insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  values (auth.uid(), p_template, coalesce(p_payload, '{}'::jsonb), p_title, p_body, p_deep_link);
exception when others then
  -- Best-effort: a notification failure must never abort the owner's action.
  null;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_renew_listing(p_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner  uuid;
  v_status public."ListingStatus";
  v_title  text;
begin
  select owner_id, status, title into v_owner, v_status, v_title
  from public.listings where id = p_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if v_status <> 'active' then
    raise exception 'invalid_status';
  end if;

  update public.listings
    set last_renewed_at = now(), is_demoted = false, updated_at = now()
    where id = p_id;

  perform public.owner_notify_self(
    'listing_renewed',
    'Listing renewed',
    '“' || v_title || '” is renewed and back in top placement for the next 30 days.',
    '/owner',
    jsonb_build_object('listing_id', p_id)
  );

  return 'renewed';
end;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_request_video_upload(p_listing_id uuid, p_content_type text, p_size_bytes integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner uuid;
  v_uid   uuid := auth.uid();
  v_ext   text;
  v_key   text;
  v_id    uuid;
begin
  if v_uid is null then
    raise exception 'unauthenticated';
  end if;
  if exists (select 1 from public.profiles where id = v_uid and role = 'local_broker') then
    raise exception 'broker_not_allowed';
  end if;

  select owner_id into v_owner
  from public.listings
  where id = p_listing_id and deleted_at is null;

  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> v_uid then
    raise exception 'forbidden';
  end if;

  if p_content_type not in ('video/mp4', 'video/webm') then
    raise exception 'unsupported_format';
  end if;

  if p_size_bytes is null or p_size_bytes <= 0 or p_size_bytes > 50 * 1024 * 1024 then
    raise exception 'file_too_large';
  end if;

  if exists (
    select 1 from public.listing_media
    where listing_id = p_listing_id and media_type = 'video' and status <> 'failed'
  ) then
    raise exception 'video_already_exists';
  end if;

  v_ext := case when p_content_type = 'video/webm' then 'webm' else 'mp4' end;
  v_key := 'videos/' || p_listing_id || '/' || extract(epoch from now())::bigint || '-' || substr(md5(random()::text), 1, 8) || '.' || v_ext;

  insert into public.listing_media (
    listing_id, storage_url, watermark_status, watermarked_url, upload_source,
    is_primary, sort_order, uploaded_by_id, media_type, provider, status, size_bytes
  ) values (
    p_listing_id, v_key, 'applied', v_key, 'owner_upload',
    false, -1, v_uid, 'video', 'r2', 'pending', p_size_bytes
  ) returning id into v_id;

  return jsonb_build_object('media_id', v_id, 'object_key', v_key, 'content_type', p_content_type);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_set_media_order(p_listing_id uuid, p_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner uuid;
begin
  select owner_id into v_owner from public.listings where id = p_listing_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  update public.listing_media m
     set sort_order = t.ord - 1
  from unnest(p_ids) with ordinality as t(mid, ord)
  where m.id = t.mid and m.listing_id = p_listing_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_set_primary_media(p_media_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner   uuid;
  v_listing uuid;
begin
  select l.owner_id, m.listing_id into v_owner, v_listing
  from public.listing_media m
  join public.listings l on l.id = m.listing_id
  where m.id = p_media_id and l.deleted_at is null;

  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  update public.listing_media set is_primary = false where listing_id = v_listing;
  update public.listing_media set is_primary = true  where id = p_media_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_set_single_unit(p_id uuid, p_value boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_owner uuid;
begin
  select owner_id into v_owner from public.listings where id = p_id;
  if v_owner is null then raise exception 'not_found'; end if;
  if v_owner <> auth.uid() then raise exception 'forbidden'; end if;
  update public.listings set is_single_unit = coalesce(p_value, true), updated_at = now() where id = p_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_submit_listing(p_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner uuid;
  v_status public."ListingStatus";
begin
  select owner_id, status into v_owner, v_status from public.listings where id = p_id;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if v_status <> 'draft' then
    raise exception 'invalid_status';
  end if;

  perform public._transition_listing(p_id, 'pending_verification', 'draft');

  return 'pending_verification';
end;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_update_listing(p_id uuid, p_title text, p_description text, p_price numeric, p_property_type text, p_purpose text, p_sub_city_id uuid, p_bedrooms integer DEFAULT 0, p_bathrooms integer DEFAULT 0, p_area_sqm numeric DEFAULT NULL::numeric, p_is_furnished boolean DEFAULT false, p_has_parking boolean DEFAULT false, p_has_generator boolean DEFAULT false, p_has_water_tank boolean DEFAULT false, p_has_elevator boolean DEFAULT false, p_has_security_guard boolean DEFAULT false, p_has_balcony_terrace boolean DEFAULT false, p_lat numeric DEFAULT NULL::numeric, p_lng numeric DEFAULT NULL::numeric, p_floor_count integer DEFAULT 0, p_woreda text DEFAULT NULL::text, p_is_negotiable boolean DEFAULT false, p_construction_status text DEFAULT 'ready_to_move'::text, p_kitchens integer DEFAULT NULL::integer, p_nearby_schools text[] DEFAULT NULL::text[], p_nearby_hospitals text[] DEFAULT NULL::text[], p_nearby_markets text[] DEFAULT NULL::text[], p_deal_price numeric DEFAULT NULL::numeric, p_deal_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner            uuid;
  v_status           public."ListingStatus";
  v_new              public."ListingStatus";
  begin
  select owner_id, status
    into v_owner, v_status
  from public.listings where id = p_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if v_status not in ('draft', 'pending_verification', 'active') then
    raise exception 'invalid_status';
  end if;

  if p_title is null or length(trim(p_title)) < 10 then
    raise exception 'invalid_title';
  end if;
  if p_price is null or p_price <= 0 then
    raise exception 'invalid_price';
  end if;
  if not exists (select 1 from public.sub_cities where id = p_sub_city_id) then
    raise exception 'invalid_sub_city';
  end if;
  if p_lat is not null and (p_lat < -90 or p_lat > 90) then
    raise exception 'invalid_coordinates';
  end if;
  if p_lng is not null and (p_lng < -180 or p_lng > 180) then
    raise exception 'invalid_coordinates';
  end if;
  if p_deal_price is not null and (p_deal_price <= 0 or p_deal_price >= p_price) then
    raise exception 'invalid_deal_price';
  end if;
  if p_deal_price is not null and p_deal_expires_at is null then
    raise exception 'deal_needs_expiry';
  end if;
  if p_deal_expires_at is not null and p_deal_expires_at <= now() then
    raise exception 'deal_expiry_in_past';
  end if;
  if p_deal_expires_at is not null and p_deal_expires_at > now() + interval '30 days' then
    raise exception 'deal_duration_too_long';
  end if;

  v_new := case when v_status = 'active'
                then 'pending_verification'::public."ListingStatus"
                else v_status end;

  -- The deal clock resets only when the terms change: _set_listing_deal keeps the current promotion
  -- row (and its starts_at) when price and expiry are unchanged.
  perform public._set_listing_deal(p_id, p_deal_price, p_deal_expires_at);

  -- v_new equals v_status unless an active listing is edited (then it goes back to
  -- review); an unchanged status is a no-op inside _transition_listing.
  perform public._transition_listing(p_id, v_new);

  update public.listings set
    title                = trim(p_title),
    description          = nullif(trim(coalesce(p_description, '')), ''),
    price                = p_price,
    property_type        = p_property_type::public."PropertyType",
    purpose              = p_purpose::public."ListingPurpose",
    sub_city_id          = p_sub_city_id,
    is_negotiable        = coalesce(p_is_negotiable, false),
    construction_status  = coalesce(p_construction_status, 'ready_to_move')::public."ConstructionStatus",
    lat                  = p_lat,
    lng                  = p_lng,
    
    updated_at           = now()
  where id = p_id;

  insert into public.property_metadata (
    id, bedrooms, bathrooms, kitchens, area_sqm, floor_count, is_furnished, woreda,
    nearby_schools, nearby_hospitals, nearby_markets,
    has_parking, has_generator, has_water_tank, has_elevator,
    has_security_guard, has_balcony_terrace, created_at, updated_at
  ) values (
    p_id,
    coalesce(p_bedrooms, 0), coalesce(p_bathrooms, 0), p_kitchens, p_area_sqm,
    coalesce(p_floor_count, 0), coalesce(p_is_furnished, false),
    nullif(trim(coalesce(p_woreda, '')), ''),
    p_nearby_schools, p_nearby_hospitals, p_nearby_markets,
    coalesce(p_has_parking, false), coalesce(p_has_generator, false),
    coalesce(p_has_water_tank, false), coalesce(p_has_elevator, false),
    coalesce(p_has_security_guard, false), coalesce(p_has_balcony_terrace, false),
    now(), now()
  )
  on conflict (id) do update set
    bedrooms              = excluded.bedrooms,
    bathrooms             = excluded.bathrooms,
    kitchens              = excluded.kitchens,
    area_sqm              = excluded.area_sqm,
    floor_count           = excluded.floor_count,
    is_furnished          = excluded.is_furnished,
    woreda                = excluded.woreda,
    nearby_schools        = excluded.nearby_schools,
    nearby_hospitals      = excluded.nearby_hospitals,
    nearby_markets        = excluded.nearby_markets,
    has_parking           = excluded.has_parking,
    has_generator         = excluded.has_generator,
    has_water_tank        = excluded.has_water_tank,
    has_elevator          = excluded.has_elevator,
    has_security_guard    = excluded.has_security_guard,
    has_balcony_terrace   = excluded.has_balcony_terrace,
    updated_at            = now();

  return v_new::text;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.raise_dispute(p_subject_type text, p_subject_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b          uuid := auth.uid();
  v_role     public."UserRole";
  v_reason   text := nullif(btrim(coalesce(p_reason, '')), '');
  v_payout   record;
  v_deal     record;
  v_city     uuid;
  v_payee    uuid;
  v_txn      uuid;
  v_amount   numeric;
  v_allowed  boolean;
  v_id       uuid;
BEGIN
  IF b IS NULL OR NOT public._profile_active(b) THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = 'P0001';
  END IF;
  IF p_subject_type IS NULL OR p_subject_type NOT IN ('deal', 'payout') OR p_subject_id IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  IF v_reason IS NULL OR length(v_reason) < 5 THEN
    RAISE EXCEPTION 'reason_required' USING ERRCODE = 'P0001';
  END IF;
  SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = b;

  IF p_subject_type = 'payout' THEN
    SELECT pr.id, pr.payee_id, pr.amount, pr.status, pr.transaction_id, pr.city_id INTO v_payout
      FROM public.payout_requests pr WHERE pr.id = p_subject_id FOR UPDATE;
    IF v_payout.id IS NULL THEN RAISE EXCEPTION 'payout_not_found' USING ERRCODE = 'P0002'; END IF;
    v_city := v_payout.city_id; v_payee := v_payout.payee_id; v_txn := v_payout.transaction_id;
    v_amount := v_payout.amount;
  ELSE
    SELECT t.id, t.city_id, t.executed_by_id INTO v_deal
      FROM public.listing_transactions t WHERE t.id = p_subject_id;
    IF v_deal.id IS NULL THEN RAISE EXCEPTION 'deal_not_found' USING ERRCODE = 'P0002'; END IF;
    v_city := v_deal.city_id; v_payee := v_deal.executed_by_id; v_txn := v_deal.id;
  END IF;

  v_allowed := b = v_payee
    OR v_role = 'super_admin'
    OR (v_role = 'city_admin' AND public._staff_active(b, 'city_admin')
        AND EXISTS (SELECT 1 FROM public.city_admin_profiles c WHERE c.id = b AND c.assigned_city_id = v_city))
    OR (v_role = 'city_finance' AND public._staff_active(b, 'city_finance')
        AND EXISTS (SELECT 1 FROM public.city_finance_profiles c WHERE c.id = b AND c.assigned_city_id = v_city));
  IF NOT v_allowed THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0003';
  END IF;

  IF p_subject_type = 'payout' AND v_payout.status NOT IN ('pending', 'approved', 'payment_submitted') THEN
    RAISE EXCEPTION 'payout_not_disputable' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.disputes d
              WHERE d.subject_type = p_subject_type::public."DisputeSubjectType"
                AND d.subject_id = p_subject_id AND d.status = 'pending') THEN
    RAISE EXCEPTION 'dispute_exists' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.disputes (subject_type, subject_id, city_id, raised_by_id, frozen_amount, reason, status)
  VALUES (p_subject_type::public."DisputeSubjectType", p_subject_id, v_city, b, v_amount, v_reason, 'pending')
  RETURNING id INTO v_id;

  IF p_subject_type = 'payout' THEN
    INSERT INTO public.transaction_ledger_entries (transaction_id, recipient_id, amount, entry_type, note)
    VALUES (v_txn, v_payee, v_amount, 'dispute_hold',
            'Payout on hold. Dispute ID: ' || v_id::text);
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value, note)
  VALUES ('dispute_initiated', 'dispute', v_id, b,
          jsonb_build_object('subject_type', p_subject_type, 'subject_id', p_subject_id,
                             'frozen_amount', v_amount, 'transaction_id', v_txn),
          'Dispute raised on a ' || p_subject_type || ': ' || v_reason);

  RETURN jsonb_build_object('id', v_id, 'subject_type', p_subject_type, 'frozen_amount', v_amount);
END
$function$
;

CREATE OR REPLACE FUNCTION public.register_agreement_photo(p_agreement_id uuid, p_storage_path text, p_file_hash text, p_code_serial text)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public._register_agreement_photo(
    p_agreement_id, p_storage_path, p_file_hash,
    coalesce(nullif(btrim(p_code_serial), ''), '')::text);
$function$
;

CREATE OR REPLACE FUNCTION public.register_push_token(p_token text, p_platform text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if coalesce(p_token, '') = '' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  insert into public.device_push_tokens (profile_id, expo_token, platform, updated_at)
  values (v_uid, p_token, p_platform, now())
  on conflict (expo_token) do update
    set profile_id = excluded.profile_id, platform = excluded.platform, updated_at = now();
  return jsonb_build_object('ok', true);
end; $function$
;

CREATE OR REPLACE FUNCTION public.reject_boost(p_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_role public."UserRole";
begin
  select role into v_role from public.profiles where id = auth.uid();
  if v_role is null or v_role not in ('super_admin', 'city_admin', 'subcity_admin') then
    raise exception 'forbidden';
  end if;

  update public.listing_boost_records
    set status = 'failed', approved_by_id = auth.uid(), approved_at = now()
    where id = p_id and status = 'pending';

  return 'failed';
end;
$function$
;

CREATE OR REPLACE FUNCTION public.renew_broker_listing(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  b uuid := public._require_broker();
  v_status public."ListingStatus";
begin
  select status into v_status
  from public.listings where id = p_id and local_broker_id = b and deleted_at is null;
  if v_status is null then raise exception 'listing_not_found' using errcode = 'P0002'; end if;
  if v_status <> 'active' then raise exception 'invalid_status' using errcode = 'P0001'; end if;

  update public.listings
    set last_renewed_at = now(), is_demoted = false, updated_at = now()
    where id = p_id;

  return jsonb_build_object('id', p_id, 'renewed', true);
end $function$
;

CREATE OR REPLACE FUNCTION public.report_fall_through(p_offer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid           uuid := auth.uid();
  v_o             record;
  v_role          public."OfferActorRole";
  v_recipient     uuid;
  v_actor_name    text;
  b               record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;

  SELECT o.id, o.listing_id, o.status, o.backup_queued_at,
         c.profile_id AS customer_profile,
         coalesce(l.local_broker_id, l.owner_id) AS responder,
         l.is_single_unit, l.is_high_value, l.title, l.status AS listing_status
    INTO v_o
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    LEFT JOIN public.customers c ON c.id = o.customer_id
   WHERE o.id = p_offer_id
     FOR UPDATE OF o;
  IF v_o.id IS NULL THEN RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002'; END IF;

  v_role := public._offer_actor_role(public._offer_party(p_offer_id, v_uid));
  IF v_role IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001'; END IF;
  IF v_o.status IS DISTINCT FROM 'accepted' THEN RAISE EXCEPTION 'not_accepted' USING ERRCODE = 'P0001'; END IF;

  -- The offer itself always closes — a backup tenant's arrangement genuinely can
  -- collapse, and that report must be recorded either way (audit trail).
  PERFORM public._transition_offer(p_offer_id, 'fell_through', v_uid);
  UPDATE public.offers SET last_actor_role = v_role WHERE id = p_offer_id;
  INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type)
  VALUES (p_offer_id, v_uid, v_role, 'fell_through');

  -- Tier-aware reopen. B3 GUARD: only the offer that HOLDS the reserve may collapse
  -- it. A backup-queued offer is by definition not the holder; reporting its
  -- fall-through leaves the listing, the reserve and the rest of the queue alone.
  IF v_o.is_single_unit AND v_o.backup_queued_at IS NULL THEN
    IF v_o.listing_status = 'reserved' THEN
      IF public._transition_listing(v_o.listing_id, 'active', 'reserved') THEN
          PERFORM public._release_reservation(v_o.listing_id, 'fell_through');
        END IF;

      FOR b IN
        SELECT o2.id, c2.profile_id AS recipient
          FROM public.offers o2 LEFT JOIN public.customers c2 ON c2.id = o2.customer_id
         WHERE o2.listing_id = v_o.listing_id AND o2.backup_queued_at IS NOT NULL
      LOOP
        UPDATE public.offers SET backup_queued_at = NULL, updated_at = now() WHERE id = b.id;
        INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
        VALUES (b.recipient, 'reservation_lapsed',
                jsonb_build_object('offer_id', b.id, 'listing_id', v_o.listing_id),
                'Listing available again',
                'A reservation on a listing you offered on fell through — the listing is open again and your offer is active.',
                '/offers/' || b.id);
      END LOOP;

    ELSIF v_o.listing_status = 'under_offer' THEN
      -- Tier 1: reopen to active only if no other accepted offer remains.
      IF NOT EXISTS (SELECT 1 FROM public.offers
                      WHERE listing_id = v_o.listing_id AND status = 'accepted' AND id <> p_offer_id) THEN
        PERFORM public._transition_listing(v_o.listing_id, 'active', 'under_offer');
      END IF;
    END IF;
  END IF;

  -- Notify the counterparty ("not a terms rejection").
  v_recipient := CASE WHEN v_role = 'customer' THEN v_o.responder ELSE v_o.customer_profile END;
  SELECT full_name INTO v_actor_name FROM public.profiles WHERE id = v_uid;
  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  VALUES (v_recipient, 'offer_fell_through',
          jsonb_build_object('offer_id', p_offer_id, 'listing_id', v_o.listing_id),
          'Arrangement fell through',
          coalesce(v_actor_name, 'The other party')
            || ' reported the accepted offer fell through — this is not a rejection of your terms. '
            || CASE WHEN v_o.backup_queued_at IS NOT NULL
                    THEN 'This offer was a backup — the listing stays reserved for the tenant who signed first.'
                    WHEN v_o.is_high_value THEN 'Your GezaLink advisor will follow up on next steps.'
                    ELSE 'The listing is open again for new offers.' END,
          '/offers/' || p_offer_id);

  PERFORM public._notify_offer_advisor(
    p_offer_id, 'offer_fell_through_advisor', 'Accepted offer fell through',
    CASE WHEN v_o.backup_queued_at IS NOT NULL
         THEN 'A BACKUP offer on "' || coalesce(v_o.title, 'a listing')
              || '" fell through — the listing''s reserve is unaffected and still held by the signing tenant.'
         ELSE 'An accepted offer on "' || coalesce(v_o.title, 'a listing')
              || '" fell through — re-coordinate with the parties and re-market the listing.' END,
    ARRAY[v_uid, v_recipient]);

  RETURN jsonb_build_object('status', 'fell_through', 'state', 'fell_through',
                            'recipient_id', v_recipient, 'backup_queued', (v_o.backup_queued_at IS NOT NULL));
END
$function$
;

CREATE OR REPLACE FUNCTION public.report_listing(p_listing_id uuid, p_reasons text[], p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_id   uuid;
begin
  if not exists (
    select 1 from public.listings
    where id = p_listing_id and deleted_at is null
  ) then
    raise exception 'not_found';
  end if;

  if (p_reasons is null or array_length(p_reasons, 1) is null) and v_note is null then
    raise exception 'empty_report';
  end if;

  insert into public.listing_reports (listing_id, reporter_id, reasons, note)
  values (p_listing_id, auth.uid(), coalesce(p_reasons, '{}'), v_note)
  returning id into v_id;

  return v_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.request_boost(p_listing_id uuid, p_package_id uuid, p_bank_account_id uuid, p_bank_reference text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner    uuid;
  v_status   public."ListingStatus";
  v_price    numeric;
  v_days     int;
  v_bankname text;
  v_id       uuid;
begin
  if auth.uid() is null then
    raise exception 'unauthenticated';
  end if;
  if p_bank_reference is null or length(trim(p_bank_reference)) < 3 then
    raise exception 'invalid_reference';
  end if;

  select owner_id, status into v_owner, v_status
  from public.listings where id = p_listing_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if v_status <> 'active' then
    raise exception 'listing_not_active';
  end if;

  select price_etb, duration_days into v_price, v_days
  from public.boost_packages where id = p_package_id and is_active;
  if v_price is null then
    raise exception 'invalid_package';
  end if;

  select bank_name into v_bankname
  from public.boost_bank_accounts where id = p_bank_account_id and is_active;
  if v_bankname is null then
    raise exception 'invalid_bank';
  end if;

  -- Block a second pending/active request for the same listing.
  if exists (
    select 1 from public.listing_boost_records
    where listing_id = p_listing_id and status = 'pending'
  ) then
    raise exception 'boost_pending';
  end if;

  insert into public.listing_boost_records (
    listing_id, requested_by_id, amount, duration_days, status,
    package_id, bank_account_id, bank_name, bank_reference, payment_channel, created_at
  ) values (
    p_listing_id, auth.uid(), v_price, v_days, 'pending',
    p_package_id, p_bank_account_id, v_bankname, trim(p_bank_reference), 'bank_transfer', now()
  )
  returning id into v_id;

  return v_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.request_broker_boost(p_listing_id uuid, p_package_id uuid, p_bank_account_id uuid, p_bank_reference text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  b uuid := public._require_broker();
  v_status   public."ListingStatus";
  v_price    numeric;
  v_days     int;
  v_bankname text;
  v_id       uuid;
begin
  if p_bank_reference is null or length(trim(p_bank_reference)) < 3 then
    raise exception 'invalid_reference' using errcode = 'P0001';
  end if;

  select status into v_status
  from public.listings where id = p_listing_id and local_broker_id = b and deleted_at is null;
  if v_status is null then raise exception 'listing_not_found' using errcode = 'P0002'; end if;
  if v_status <> 'active' then raise exception 'listing_not_active' using errcode = 'P0001'; end if;

  select price_etb, duration_days into v_price, v_days
  from public.boost_packages where id = p_package_id and is_active;
  if v_price is null then raise exception 'invalid_package' using errcode = 'P0001'; end if;

  select bank_name into v_bankname
  from public.boost_bank_accounts where id = p_bank_account_id and is_active;
  if v_bankname is null then raise exception 'invalid_bank' using errcode = 'P0001'; end if;

  -- Block a second pending request for the same listing.
  if exists (
    select 1 from public.listing_boost_records
    where listing_id = p_listing_id and status = 'pending'
  ) then
    raise exception 'boost_pending' using errcode = 'P0001';
  end if;

  insert into public.listing_boost_records (
    listing_id, requested_by_id, amount, duration_days, status,
    package_id, bank_account_id, bank_name, bank_reference, payment_channel, created_at
  ) values (
    p_listing_id, b, v_price, v_days, 'pending',
    p_package_id, p_bank_account_id, v_bankname, trim(p_bank_reference), 'bank_transfer', now()
  )
  returning id into v_id;

  return v_id;
end $function$
;

CREATE OR REPLACE FUNCTION public.reschedule_broker_showing(p_showing_id uuid, p_date date, p_slot_index integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b uuid := public._require_showing_executor(p_showing_id);
  s timestamptz;
  e timestamptz;
BEGIN
  SELECT start_at, end_at INTO s, e FROM public._slot_bounds(p_date, p_slot_index);
  PERFORM public._reschedule_showing(p_showing_id, s, b);
  RETURN jsonb_build_object('ok', true);
END
$function$
;

CREATE OR REPLACE FUNCTION public.resolve_requirement_advisor(p_requirement uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_result uuid;
BEGIN
  -- `_requirement_advisor_candidates` raises requirement_not_found for an
  -- unknown id, which is the behaviour Phase 1.7 had.
  SELECT c.advisor_id INTO v_result
    FROM public._requirement_advisor_candidates(p_requirement) c
   ORDER BY c.advisor_tier, c.advisor_load, random()
   LIMIT 1;
  RETURN v_result;
END
$function$
;

CREATE OR REPLACE FUNCTION public.respond_offer(p_offer_id uuid, p_action text, p_counter_amount numeric DEFAULT NULL::numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_side text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;
  -- A missing offer and one the caller is not a party to are different codes, as
  -- they always were (offer_not_found / forbidden).
  IF NOT EXISTS (SELECT 1 FROM public.offers WHERE id = p_offer_id) THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;
  v_side := public._offer_party(p_offer_id, v_uid);
  IF v_side IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001'; END IF;

  IF v_side = 'tenant' THEN PERFORM set_config('gezalink.actor_kind', 'customer', true); END IF;
  RETURN public._apply_offer_response(p_offer_id, public._offer_actor_role(v_side), p_action, p_counter_amount, v_uid);
END
$function$
;

CREATE OR REPLACE FUNCTION public.respond_offer_on_behalf(p_offer_id uuid, p_on_behalf_of text, p_action text, p_counter_amount numeric DEFAULT NULL::numeric, p_call_outcome text DEFAULT NULL::text, p_verbal_consent text DEFAULT NULL::text, p_call_reference text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid     uuid := auth.uid();
  v_role    text;
  v_o       record;
  v_call    uuid;
  v_type    public."OnBehalfActionType";
  v_result  jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;
  SELECT p.role::text INTO v_role FROM public.profiles p
   WHERE p.id = v_uid AND p.assignment_status <> 'revoked' AND p.deleted_at IS NULL;
  IF v_role IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001'; END IF;

  IF p_on_behalf_of NOT IN ('tenant', 'owner') THEN RAISE EXCEPTION 'invalid_party' USING ERRCODE = 'P0001'; END IF;
  IF p_verbal_consent IS NULL OR btrim(p_verbal_consent) = '' THEN
    RAISE EXCEPTION 'consent_required' USING ERRCODE = 'P0001';
  END IF;
  IF p_call_outcome IS NULL OR p_call_outcome NOT IN ('reached_declined', 'reached_continuing', 'unreachable_documented') THEN
    RAISE EXCEPTION 'invalid_call_outcome' USING ERRCODE = 'P0001';
  END IF;
  IF p_action NOT IN ('counter', 'accept', 'decline') THEN
    RAISE EXCEPTION 'invalid_action' USING ERRCODE = 'P0001';
  END IF;

  SELECT o.id, o.listing_id, r.current_advisor_id, l.sub_city_id, sc.city_id
    INTO v_o
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    JOIN public.sub_cities sc ON sc.id = l.sub_city_id
    LEFT JOIN public.property_requirements r ON r.id = o.requirement_id
   WHERE o.id = p_offer_id;
  IF v_o.id IS NULL THEN RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002'; END IF;

  IF p_on_behalf_of = 'owner' THEN
    IF v_role = 'advisor' THEN
      RAISE EXCEPTION 'advisor_cannot_act_for_property_side' USING ERRCODE = 'P0001';
    ELSIF v_role = 'intake_agent' THEN
      IF NOT EXISTS (SELECT 1 FROM public.intake_city_assignments a
                      WHERE a.profile_id = v_uid AND a.city_id = v_o.city_id) THEN
        RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
      END IF;
    ELSIF v_role = 'subcity_admin' THEN
      IF NOT EXISTS (SELECT 1 FROM public.subcity_admin_profiles s
                      WHERE s.id = v_uid AND s.assigned_sub_city_id = v_o.sub_city_id) THEN
        RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
      END IF;
    ELSIF v_role <> 'super_admin' THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    IF v_role = 'advisor' THEN
      IF v_o.current_advisor_id IS DISTINCT FROM v_uid THEN
        RAISE EXCEPTION 'not_your_offer' USING ERRCODE = 'P0001';
      END IF;
    ELSIF v_role <> 'super_admin' THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  v_type := CASE p_action WHEN 'counter' THEN 'offer_counter' WHEN 'accept' THEN 'offer_accept' ELSE 'offer_reject' END;

  -- Audit FIRST: the call record the offer_events row references. A refused
  -- response (wrong turn, closed offer) rolls it back with the rest.
  INSERT INTO public.on_behalf_actions (
    agent_id, offer_id, listing_id, action_type, on_behalf_of, counter_amount,
    call_outcome, verbal_consent_note, call_reference
  ) VALUES (
    v_uid, p_offer_id, v_o.listing_id, v_type, p_on_behalf_of::public."OnBehalfParty",
    CASE WHEN p_action = 'counter' THEN p_counter_amount END,
    p_call_outcome::public."OnBehalfActionOutcome", btrim(p_verbal_consent),
    nullif(btrim(coalesce(p_call_reference, '')), '')
  ) RETURNING id INTO v_call;

  v_result := public._apply_offer_response(
    p_offer_id, public._offer_actor_role(p_on_behalf_of), p_action, p_counter_amount, v_uid, v_uid, v_call);
  RETURN v_result || jsonb_build_object('call_record_id', v_call);
END
$function$
;

CREATE OR REPLACE FUNCTION public.resubmit_broker_deal(p_deal_id uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b              uuid := auth.uid();
  v_role         public."UserRole";
  v_t            record;
  v_listing      record;
  v_offer        record;
  v_rule         record;
  v_price_txt    text := nullif(btrim(p_payload->>'closing_price'), '');
  v_price        numeric;
  v_new_price    numeric;
  v_channel      text := nullif(p_payload->>'payment_channel', '');
  v_acct_txt     text := nullif(btrim(p_payload->>'payment_account_id'), '');
  v_acct_id      uuid;
  v_account      record;
  v_expected_kind text;
  v_lease_start  timestamptz;
  v_lease_end    timestamptz;
  v_doc          text;
  v_doc_type     public."LegalDocumentType";
  v_fin          record;
  v_old          jsonb;
  v_recipient    uuid;
  v_conf         public."TenantConfirmationStatus";
BEGIN
  IF b IS NULL OR NOT public._profile_active(b) THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = 'P0001';
  END IF;
  SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = b;

  SELECT * INTO v_t FROM public.listing_transactions t WHERE t.id = p_deal_id FOR UPDATE;
  IF v_t.id IS NULL THEN RAISE EXCEPTION 'deal_not_found' USING ERRCODE = 'P0002'; END IF;

  -- Same people who may close: the designated closer, the staff member who closed it (and was
  -- told to fix it), or a super_admin for support. Anyone else learns nothing about the deal.
  IF b IS DISTINCT FROM v_t.executed_by_id
     AND public._designated_closer(v_t.listing_id) IS DISTINCT FROM b
     AND v_role IS DISTINCT FROM 'super_admin' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0003';
  END IF;
  IF v_t.verification_status IS DISTINCT FROM 'correction_requested' THEN
    RAISE EXCEPTION 'deal_not_correctable' USING ERRCODE = 'P0001';
  END IF;

  SELECT o.id, o.customer_id, o.listing_id INTO v_offer FROM public.offers o WHERE o.id = v_t.offer_id;
  SELECT l.id, l.title, l.purpose, sc.city_id AS city_id INTO v_listing
    FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id WHERE l.id = v_t.listing_id;

  v_new_price := v_t.closing_price;
  IF v_price_txt IS NOT NULL THEN
    IF v_price_txt !~ '^[0-9]+(\.[0-9]{1,2})?$' THEN RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001'; END IF;
    v_price := v_price_txt::numeric;
    IF v_price <= 0 THEN RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001'; END IF;
    v_new_price := v_price;
  END IF;

  IF v_channel IS NOT NULL AND v_channel NOT IN (SELECT unnest(enum_range(NULL::public."PaymentChannel"))::text) THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  v_acct_id := v_t.payment_account_id;
  IF v_acct_txt IS NOT NULL THEN
    IF v_acct_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
    END IF;
    v_acct_id := v_acct_txt::uuid;
  END IF;
  IF v_acct_id IS NOT NULL AND (v_acct_txt IS NOT NULL OR v_channel IS NOT NULL) THEN
    v_expected_kind := CASE coalesce(v_channel, v_t.payment_channel::text)
                         WHEN 'bank_transfer' THEN 'bank' WHEN 'wallet' THEN 'wallet' ELSE NULL END;
    SELECT * INTO v_account FROM public.company_payment_accounts
     WHERE id = v_acct_id AND is_active = true AND city_id = v_listing.city_id;
    IF v_account.id IS NULL THEN RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001'; END IF;
    IF v_expected_kind IS NOT NULL AND v_account.kind::text <> v_expected_kind THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF nullif(btrim(p_payload->>'lease_start'), '') IS NOT NULL
     AND nullif(btrim(p_payload->>'lease_end'), '') IS NOT NULL THEN
    IF v_listing.purpose IS DISTINCT FROM 'rent' THEN RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001'; END IF;
    BEGIN
      v_lease_start := (p_payload->>'lease_start')::timestamptz;
      v_lease_end   := (p_payload->>'lease_end')::timestamptz;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
    END;
    IF v_lease_end <= v_lease_start THEN RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001'; END IF;
  END IF;

  -- The commission rule stays the one frozen at close; only the amount follows the price.
  SELECT * INTO v_rule FROM public.commission_rules WHERE id = v_t.commission_rule_id;

  v_old := jsonb_build_object(
    'closing_price', v_t.closing_price, 'total_commission', v_t.total_commission,
    'payment_channel', v_t.payment_channel, 'payment_account_id', v_t.payment_account_id,
    'payment_reference', v_t.payment_reference, 'buyer_name', v_t.buyer_name, 'buyer_phone', v_t.buyer_phone,
    'seller_name', v_t.seller_name, 'seller_phone', v_t.seller_phone, 'remarks', v_t.remarks,
    'tenant_confirmation_status', v_t.tenant_confirmation_status);

  -- Tenant confirmation is re-run when a confirmable amount changes: the customer confirmed
  -- (or mismatched) the OLD figure, so it goes back to pending and the variance approval, which
  -- was granted against the old figure, is cleared.
  v_conf := v_t.tenant_confirmation_status;
  IF v_t.tenant_confirmation_status <> 'not_required' AND v_new_price IS DISTINCT FROM v_t.closing_price THEN
    v_conf := 'pending';
  END IF;

  -- Fields first (the price trigger only allows the change while the deal is correction_requested),
  -- then the state change.
  UPDATE public.listing_transactions SET
      closing_price      = v_new_price,
      total_commission   = CASE WHEN v_rule.id IS NOT NULL THEN round(v_new_price * v_rule.total_commission_pct, 2)
                                ELSE total_commission END,
      payment_channel    = coalesce(v_channel::public."PaymentChannel", payment_channel),
      payment_account_id = v_acct_id,
      payment_reference  = coalesce(nullif(btrim(p_payload->>'payment_reference'), ''), payment_reference),
      buyer_name         = coalesce(nullif(btrim(p_payload->>'buyer_name'), ''), buyer_name),
      buyer_phone        = coalesce(nullif(btrim(p_payload->>'buyer_phone'), ''), buyer_phone),
      seller_name        = coalesce(nullif(btrim(p_payload->>'seller_name'), ''), seller_name),
      seller_phone       = coalesce(nullif(btrim(p_payload->>'seller_phone'), ''), seller_phone),
      remarks            = coalesce(nullif(p_payload->>'remarks', ''), remarks),
      tenant_confirmation_status = v_conf,
      tenant_confirmed_at     = CASE WHEN v_conf = 'pending' AND v_t.tenant_confirmation_status <> 'pending' THEN NULL ELSE tenant_confirmed_at END,
      variance_approved_by_id = CASE WHEN v_new_price IS DISTINCT FROM v_t.closing_price THEN NULL ELSE variance_approved_by_id END,
      variance_approved_at    = CASE WHEN v_new_price IS DISTINCT FROM v_t.closing_price THEN NULL ELSE variance_approved_at END,
      variance_approval_reason = CASE WHEN v_new_price IS DISTINCT FROM v_t.closing_price THEN NULL ELSE variance_approval_reason END,
      resubmitted_at     = now()
   WHERE id = p_deal_id;

  PERFORM public._transition_deal(p_deal_id, 'pending_financial_verification', 'correction_requested');

  v_doc_type := (CASE WHEN v_t.contract_type = 'sale' THEN 'title_deed' ELSE 'lease_agreement' END)::public."LegalDocumentType";
  IF jsonb_typeof(p_payload->'documents') = 'array' THEN
    FOR v_doc IN SELECT jsonb_array_elements_text(p_payload->'documents') LOOP
      INSERT INTO public.legal_documents (doc_type, listing_id, storage_url, uploaded_by_id)
      VALUES (v_doc_type, v_listing.id, v_doc, b);
    END LOOP;
  END IF;

  IF v_lease_start IS NOT NULL THEN
    UPDATE public.lease_contracts
       SET lease_start = v_lease_start, lease_end = v_lease_end,
           renewal_due_at = v_lease_end - make_interval(days => public._cfg('lease_renewal_lead_days')::int), is_active = true,
           renewal_status = 'upcoming', renewal_notified_at = NULL, updated_at = now()
     WHERE transaction_id = p_deal_id;
    IF NOT FOUND THEN
      INSERT INTO public.lease_contracts (listing_id, transaction_id, customer_id, closed_by_id,
                                          lease_start, lease_end, renewal_due_at)
      VALUES (v_listing.id, p_deal_id, v_offer.customer_id, b, v_lease_start, v_lease_end,
              v_lease_end - make_interval(days => public._cfg('lease_renewal_lead_days')::int));
    END IF;
  END IF;

  IF v_conf = 'pending' AND v_t.tenant_confirmation_status IS DISTINCT FROM 'pending' THEN
    v_recipient := (SELECT c.profile_id FROM public.customers c WHERE c.id = v_offer.customer_id);
    IF v_recipient IS NOT NULL THEN
      INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      VALUES (v_recipient, 'tenant_confirm_amount',
        jsonb_build_object('transaction_id', p_deal_id, 'listing_id', v_listing.id, 'amount', v_new_price),
        'Confirm your agreed amount',
        'The agreed amount for "' || v_listing.title || '" was corrected to ' || v_new_price::text || ' ETB. Please confirm it.',
        '/offers/' || v_offer.id::text);
    END IF;
  END IF;

  FOR v_fin IN
    SELECT id FROM public.city_finance_profiles
     WHERE assigned_city_id = v_listing.city_id AND public._staff_active(id, 'city_finance')
  LOOP
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_fin.id, 'deal_resubmitted',
      jsonb_build_object('transaction_id', p_deal_id),
      'Corrected deal awaiting verification',
      'A deal you sent back for correction (ETB ' || v_new_price::text || ') was resubmitted.',
      '/admin/finance/verifications');
  END LOOP;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('status_change', 'listing_transaction', p_deal_id, b, v_old,
    jsonb_build_object('verification_status', 'pending_financial_verification',
      'closing_price', v_new_price, 'total_commission',
      CASE WHEN v_rule.id IS NOT NULL THEN round(v_new_price * v_rule.total_commission_pct, 2) ELSE v_t.total_commission END,
      'payment_channel', coalesce(v_channel, v_t.payment_channel::text),
      'payment_account_id', v_acct_id, 'tenant_confirmation_status', v_conf,
      'lease_updated', v_lease_start IS NOT NULL),
    'Deal resubmitted after correction. Price: ETB ' || v_new_price::text);

  RETURN jsonb_build_object('transaction_id', p_deal_id, 'status', 'pending_financial_verification',
                            'tenant_confirmation_required', v_conf = 'pending');
END
$function$
;

CREATE OR REPLACE FUNCTION public.save_agreement_draft(p_client_draft_id text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor     uuid := auth.uid();
  v_role      public."UserRole";
  v_existing  record;
  v_offer     record;
  v_offer_id  uuid;
  v_txt       text := nullif(btrim(coalesce(p_payload->>'offer_id', '')), '');
  v_agreement uuid;
  v_dup       uuid;
  v_filled    boolean;
  v_device_at timestamptz := coalesce((p_payload->>'device_filled_at')::timestamptz, now());
  v_uuid_re   constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  IF v_actor IS NULL OR NOT public._profile_active(v_actor) THEN
    RAISE EXCEPTION 'not_agreement_capturer' USING ERRCODE = 'P0001';
  END IF;
  IF nullif(btrim(coalesce(p_client_draft_id, '')), '') IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = v_actor;

  IF v_txt IS NULL OR v_txt !~* v_uuid_re THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  v_offer_id := v_txt::uuid;

  SELECT o.id, o.listing_id INTO v_offer FROM public.offers o WHERE o.id = v_offer_id;
  IF v_offer.id IS NULL THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;

  v_filled := (p_payload->>'owner_name') IS NOT NULL AND (p_payload->>'owner_phone') IS NOT NULL
    AND (p_payload->>'tenant_name') IS NOT NULL AND (p_payload->>'tenant_phone') IS NOT NULL
    AND (p_payload->>'agreed_amount') IS NOT NULL;

  SELECT * INTO v_existing FROM public.agreements WHERE client_draft_id = p_client_draft_id FOR UPDATE;

  IF v_existing.id IS NULL THEN
    -- P2.2: one Agreement per offer. The capturer gate runs FIRST so that a caller who
    -- may not capture this offer learns nothing about whether a paper exists for it;
    -- the same check re-runs on the inserted row below (it is the authority on 'create').
    IF NOT EXISTS (SELECT 1 FROM public._agreement_capturers(v_offer.id) c WHERE c.profile_id = v_actor) THEN
      RAISE EXCEPTION 'not_agreement_capturer' USING ERRCODE = 'P0001';
    END IF;
    SELECT a.id INTO v_dup FROM public.agreements a WHERE a.offer_id = v_offer.id;
    IF v_dup IS NOT NULL THEN
      -- The id rides in DETAIL (never the message: the code is the wire contract), so the
      -- second capturer's client can be pointed at the paper that already exists.
      RAISE EXCEPTION 'agreement_exists' USING ERRCODE = 'P0001', DETAIL = format('agreement_id=%s', v_dup);
    END IF;

    -- showing_request_id is deprecated (P2.2): the offer is the only link, and it is
    -- no longer written. The column stays for history.
    BEGIN
    INSERT INTO public.agreements (
      client_draft_id, listing_id, showing_request_id, offer_id, filled_by_id,
      owner_name, owner_phone, tenant_name, tenant_phone, agreed_amount,
      lease_period_months, other_terms, device_filled_at, fill_lat, fill_lng,
      status, updated_at
    ) VALUES (
      p_client_draft_id, v_offer.listing_id,
      NULL, v_offer.id,
      v_actor,
      p_payload->>'owner_name', p_payload->>'owner_phone', p_payload->>'tenant_name', p_payload->>'tenant_phone',
      nullif(p_payload->>'agreed_amount', '')::numeric,
      nullif(p_payload->>'lease_period_months', '')::int, p_payload->>'other_terms',
      v_device_at, nullif(p_payload->>'fill_lat', '')::numeric, nullif(p_payload->>'fill_lng', '')::numeric,
      CASE WHEN v_filled THEN 'filled' ELSE 'draft' END::public."AgreementStatus", now()
    ) RETURNING id INTO v_agreement;
    EXCEPTION WHEN unique_violation THEN
      -- Two capturers racing past the pre-check: uq_agreements_offer is the backstop.
      SELECT a.id INTO v_dup FROM public.agreements a WHERE a.offer_id = v_offer.id;
      IF v_dup IS NULL THEN RAISE; END IF;
      RAISE EXCEPTION 'agreement_exists' USING ERRCODE = 'P0001', DETAIL = format('agreement_id=%s', v_dup);
    END;

    -- The gate reads the row just inserted; a refusal rolls the insert back.
    PERFORM public._require_agreement_capturer(v_agreement, 'create');

    INSERT INTO public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
    VALUES (v_agreement, v_actor, v_role, 'drafted', v_device_at);
    IF v_filled THEN
      INSERT INTO public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
      VALUES (v_agreement, v_actor, v_role, 'filled', v_device_at);
      -- Discrete, timestamped anti-leakage boundary event (Objective 3).
      INSERT INTO public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
      VALUES (v_agreement, v_actor, v_role, 'contact_exchanged', v_device_at);
    END IF;
  ELSE
    v_agreement := v_existing.id;
    -- Someone else's draft: never editable, never adoptable.
    IF v_existing.filled_by_id IS DISTINCT FROM v_actor THEN
      RAISE EXCEPTION 'not_agreement_capturer' USING ERRCODE = 'P0001';
    END IF;
    IF v_existing.offer_id IS DISTINCT FROM v_offer.id THEN
      RAISE EXCEPTION 'agreement_frozen_field' USING ERRCODE = 'P0001';
    END IF;
    PERFORM public._require_agreement_capturer(v_agreement, 'edit');

    -- Never regress status: a later sync of an earlier draft edit must not undo
    -- tenant_signed / owner_signed / photo_uploaded already recorded. Only draft -> filled
    -- happens here, and only through _transition_agreement.
    IF v_filled AND v_existing.status = 'draft' THEN
      PERFORM public._transition_agreement(v_existing.id, 'filled', 'draft');
    END IF;

    UPDATE public.agreements SET
      owner_name = coalesce(p_payload->>'owner_name', owner_name),
      owner_phone = coalesce(p_payload->>'owner_phone', owner_phone),
      tenant_name = coalesce(p_payload->>'tenant_name', tenant_name),
      tenant_phone = coalesce(p_payload->>'tenant_phone', tenant_phone),
      agreed_amount = coalesce(nullif(p_payload->>'agreed_amount', '')::numeric, agreed_amount),
      lease_period_months = coalesce(nullif(p_payload->>'lease_period_months', '')::int, lease_period_months),
      other_terms = coalesce(p_payload->>'other_terms', other_terms),
      device_filled_at = v_device_at,
      fill_lat = coalesce(nullif(p_payload->>'fill_lat', '')::numeric, fill_lat),
      fill_lng = coalesce(nullif(p_payload->>'fill_lng', '')::numeric, fill_lng),
      updated_at = now()
    WHERE id = v_existing.id;

    IF v_filled AND v_existing.status = 'draft' THEN
      INSERT INTO public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
      VALUES (v_agreement, v_actor, v_role, 'filled', v_device_at);
      INSERT INTO public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
      VALUES (v_agreement, v_actor, v_role, 'contact_exchanged', v_device_at);
    END IF;
  END IF;

  RETURN jsonb_build_object('id', v_agreement, 'status',
    (SELECT a.status FROM public.agreements a WHERE a.id = v_agreement));
END
$function$
;

CREATE OR REPLACE FUNCTION public.set_broker_listing_status(p_id uuid, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  b uuid := public._require_broker();
  v_tier text := public._broker_tier(b);
  v_new text;
  v_public boolean;
  v_cur public."ListingStatus";
begin
  if p_status = 'reactivate' then
    v_new := case when v_tier = 'standard' then 'pending_verification' else 'active' end;
    v_public := (v_new = 'active');
  elsif p_status in ('rented_outside_platform','sold_outside_platform','temporarily_closed') then
    v_new := p_status;
    v_public := false;
  else
    raise exception 'invalid_input' using errcode='P0001';
  end if;

  select status into v_cur from public.listings
   where id = p_id and local_broker_id = b and deleted_at is null
     and status not in ('closed')  -- admin-suspended listings can't be self-changed
   for update;
  if not found then raise exception 'listing_not_found' using errcode='P0002'; end if;

  perform public._transition_listing(p_id, v_new::public."ListingStatus");
  update public.listings
     set is_public = v_public, updated_at = now(),
         activated_at = case when v_public and activated_at is null then now() else activated_at end
   where id = p_id;
  return jsonb_build_object('id', p_id, 'status', v_new);
end $function$
;

CREATE OR REPLACE FUNCTION public.set_listing_high_value()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  thr numeric;
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.status::text = 'active')
     OR (TG_OP = 'UPDATE' AND NEW.status::text = 'active' AND OLD.status IS DISTINCT FROM NEW.status) THEN
    SELECT anti_leakage_threshold_etb INTO thr
      FROM public.system_configuration
      ORDER BY created_at DESC
      LIMIT 1;
    NEW.is_high_value := (NEW.price >= COALESCE(thr, 30000));
  END IF;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.start_broker_showing(p_showing_id uuid, p_lat numeric, p_lng numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b            uuid := public._require_showing_executor(p_showing_id);
  v_sr         record;
  v_dist       numeric := NULL;
  v_suspicious boolean := true;   -- an unverifiable location is suspicious
  v_started    timestamptz;
  v_code       text;
  v_title      text;
BEGIN
  SELECT sr.id, sr.status, sr.started_at, sr.start_lat, c.profile_id AS customer_profile, sr.verification_code,
         l.lat AS list_lat, l.lng AS list_lng, l.title AS list_title
    INTO v_sr
    FROM public.showing_requests sr
    JOIN public.listings l ON l.id = sr.listing_id
    LEFT JOIN public.customers c ON c.id = sr.customer_id
   WHERE sr.id = p_showing_id;
  IF v_sr.id IS NULL THEN
    RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_sr.status IN ('completed', 'cancelled', 'no_show') THEN
    RAISE EXCEPTION 'already_finished' USING ERRCODE = 'P0001';
  END IF;
  -- Idempotent: a repeat tap must not overwrite the recorded start time / GPS / flag.
  IF v_sr.status = 'in_progress' THEN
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
  IF v_sr.status = 'requested' THEN
    PERFORM public._transition_showing(p_showing_id, 'confirmed', b);
  END IF;
  -- Stamps executed_by_id = the executor (_transition_showing).
  PERFORM public._transition_showing(p_showing_id, 'in_progress', b);
  UPDATE public.showing_requests
     SET started_at = v_started, start_lat = p_lat, start_lng = p_lng,
         is_suspicious_location = v_suspicious, updated_at = now()
   WHERE id = p_showing_id
   RETURNING verification_code INTO v_code;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
  VALUES ('showing_started', 'showing_request', p_showing_id, b,
          jsonb_build_object('status', 'in_progress', 'started_at', v_started, 'lat', p_lat, 'lng', p_lng,
                             'distance_m', round(v_dist), 'location_verified', NOT v_suspicious));

  v_title := v_sr.list_title;
  IF v_sr.customer_profile IS NOT NULL THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_sr.customer_profile, 'showing_started',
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
$function$
;

CREATE OR REPLACE FUNCTION public.submit_broker_application(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v uuid := auth.uid();
  v_phone text := regexp_replace(coalesce(p_payload->>'phone', ''), '\s', '', 'g');
  v_subcity uuid := (p_payload->>'subcity_id')::uuid;
  v_id uuid;
  v_dup int;
begin
  if length(coalesce(p_payload->>'full_name','')) = 0
     or length(v_phone) = 0 or v_subcity is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  select count(*) into v_dup from public.broker_applications
   where phone = v_phone and status = 'pending';
  if v_dup > 0 then raise exception 'duplicate_application' using errcode = 'P0002'; end if;

  insert into public.broker_applications (
    applicant_id, phone, sub_city_id, status,
    full_name, email, company_name, years_experience,
    national_id_number, business_license_no,
    national_id_url, profile_photo_url, business_license_url, additional_docs,
    note
  ) values (
    v, v_phone, v_subcity, 'pending',
    p_payload->>'full_name', p_payload->>'email', p_payload->>'company_name',
    p_payload->>'years_experience', p_payload->>'national_id_number',
    p_payload->>'business_license_no', p_payload->>'national_id_url',
    p_payload->>'profile_photo_url', p_payload->>'business_license_url',
    coalesce(p_payload->'additional_doc_urls', '[]'::jsonb),
    coalesce(p_payload->>'company_name','')
  )
  returning id into v_id;

  return jsonb_build_object(
    'application_id', v_id,
    'reference', 'KL-' || to_char(now(), 'YYYY') || '-' ||
                 lpad((abs(hashtext(v_id::text)) % 100000)::text, 5, '0')
  );
end $function$
;

CREATE OR REPLACE FUNCTION public.submit_offer(p_listing_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_lease_duration_months integer DEFAULT NULL::integer, p_occupant_type text DEFAULT NULL::text, p_has_pets boolean DEFAULT false, p_move_in_end date DEFAULT NULL::date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid       uuid := auth.uid();
  v_l         record;
  v_recipient uuid;
  v_name      text;
  v_customer  uuid;
  v_req       uuid;
  v_advisor   uuid;
  v_offer     uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;

  -- Tier 1: a listing under offer still takes new offers; only `reserved` blocks them.
  SELECT l.id, l.price, l.owner_id, l.local_broker_id, l.is_single_unit, l.purpose INTO v_l
    FROM public.listings l
   WHERE l.id = p_listing_id
     AND public.listing_accepts_offers(l.is_public, l.status, l.deleted_at);
  IF v_l.id IS NULL THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;

  v_recipient := coalesce(v_l.local_broker_id, v_l.owner_id);
  IF v_recipient = v_uid THEN RAISE EXCEPTION 'own_listing' USING ERRCODE = 'P0001'; END IF;
  PERFORM public._check_offer_terms(v_l.price, p_amount, p_occupant_count, p_move_in_date, p_move_in_end);

  PERFORM set_config('gezalink.actor_kind', 'customer', true);
  SELECT p.full_name INTO v_name FROM public.profiles p WHERE p.id = v_uid;
  v_customer := public._find_or_create_customer(v_uid, NULL, NULL, NULL, NULL, v_name, v_uid);

  IF EXISTS (SELECT 1 FROM public.offers o
              WHERE o.listing_id = p_listing_id
                AND o.customer_id = v_customer
                AND o.status IN ('draft', 'submitted', 'countered')) THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END IF;

  v_req := public._find_or_create_requirement(v_customer, p_listing_id, 'send_offer', v_uid);
  -- `active` needs a purpose, and a requirement attached under D5 can predate it
  -- (NULL until qualified): the offer's own listing supplies it.
  UPDATE public.property_requirements SET purpose = v_l.purpose WHERE id = v_req AND purpose IS NULL;
  v_advisor := public._offer_requirement_ready(v_req, v_uid);

  BEGIN
    INSERT INTO public.offers (
      listing_id, customer_id, requirement_id, occupant_count, move_in_date, move_in_end_date,
      lease_duration_months, occupant_type, has_pets, initial_amount, current_amount,
      status, last_actor_role, is_single_unit, updated_at
    ) VALUES (
      p_listing_id, v_customer, v_req, p_occupant_count, p_move_in_date, p_move_in_end,
      p_lease_duration_months, nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false),
      p_amount, p_amount,
      'submitted', 'customer', coalesce(v_l.is_single_unit, true), now()
    ) RETURNING id INTO v_offer;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END;

  INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type, amount)
  VALUES (v_offer, v_uid, 'customer', 'offer', p_amount);

  INSERT INTO public.inquiries (channel, listing_id, customer_id, requirement_id, profile_id, contact_name,
                                handled_at, handled_by_id, outcome)
  VALUES ('send_offer', p_listing_id, v_customer, v_req, v_uid, nullif(btrim(coalesce(v_name, '')), ''),
          now(), NULL, 'linked');

  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  VALUES (v_recipient, 'offer_received',
          jsonb_build_object('offer_id', v_offer, 'listing_id', p_listing_id, 'amount', p_amount),
          'New offer received',
          coalesce(v_name, 'A tenant') || ' offered ' || to_char(p_amount, 'FM999,999,999') || ' ETB',
          '/offers/' || v_offer);
  PERFORM public._notify_offer_advisor(
    v_offer, 'offer_assigned', 'New offer to advise',
    coalesce(v_name, 'A buyer') || ' submitted an offer — follow up with the owner.',
    ARRAY[v_uid, v_recipient]);

  RETURN v_offer;
END
$function$
;

CREATE OR REPLACE FUNCTION public.submit_offer_on_behalf(p_requirement_id uuid, p_listing_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_verbal_consent text, p_lease_duration_months integer DEFAULT NULL::integer, p_occupant_type text DEFAULT NULL::text, p_has_pets boolean DEFAULT false, p_move_in_end date DEFAULT NULL::date, p_call_reference text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid       uuid := public._require_staff(ARRAY['advisor', 'super_admin']);
  v_req       record;
  v_l         record;
  v_recipient uuid;
  v_offer     uuid;
  v_call      uuid;
  v_name      text;
BEGIN
  IF p_verbal_consent IS NULL OR btrim(p_verbal_consent) = '' THEN
    RAISE EXCEPTION 'consent_required' USING ERRCODE = 'P0001';
  END IF;

  SELECT r.id, r.status, r.customer_id, r.current_advisor_id, c.profile_id AS customer_profile, c.full_name
    INTO v_req
    FROM public.property_requirements r JOIN public.customers c ON c.id = r.customer_id
   WHERE r.id = p_requirement_id;
  IF v_req.id IS NULL THEN RAISE EXCEPTION 'requirement_not_found' USING ERRCODE = 'P0002'; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_uid AND p.role = 'super_admin')
     AND v_req.current_advisor_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
  END IF;
  IF v_req.status NOT IN ('active', 'paused') THEN
    RAISE EXCEPTION 'requirement_not_active' USING ERRCODE = 'P0001';
  END IF;
  IF v_req.customer_profile IS NULL THEN
    RAISE EXCEPTION 'customer_not_registered' USING ERRCODE = 'P0001';
  END IF;

  SELECT l.id, l.price, l.is_single_unit, coalesce(l.local_broker_id, l.owner_id) AS responder INTO v_l
    FROM public.listings l
   WHERE l.id = p_listing_id AND l.status IN ('active', 'under_offer') AND l.deleted_at IS NULL;
  IF v_l.id IS NULL THEN RAISE EXCEPTION 'listing_not_available' USING ERRCODE = 'P0001'; END IF;
  v_recipient := v_l.responder;
  PERFORM public._check_offer_terms(v_l.price, p_amount, p_occupant_count, p_move_in_date, p_move_in_end);

  IF EXISTS (SELECT 1 FROM public.offers o
              WHERE o.listing_id = p_listing_id AND o.customer_id = v_req.customer_id
                AND o.status IN ('draft', 'submitted', 'countered', 'accepted')) THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END IF;

  -- Audit FIRST: the call record the offer_events row references.
  INSERT INTO public.on_behalf_actions (
    agent_id, offer_id, listing_id, action_type, on_behalf_of, counter_amount,
    call_outcome, verbal_consent_note, call_reference
  ) VALUES (
    v_uid, NULL, p_listing_id, 'offer_submit', 'tenant', p_amount,
    'reached_continuing', btrim(p_verbal_consent), nullif(btrim(coalesce(p_call_reference, '')), '')
  ) RETURNING id INTO v_call;

  BEGIN
    INSERT INTO public.offers (
      listing_id, customer_id, requirement_id, occupant_count, move_in_date, move_in_end_date,
      lease_duration_months, occupant_type, has_pets, initial_amount, current_amount,
      status, last_actor_role, is_single_unit, updated_at
    ) VALUES (
      p_listing_id, v_req.customer_id, p_requirement_id, p_occupant_count,
      p_move_in_date, p_move_in_end, p_lease_duration_months,
      nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false), p_amount, p_amount,
      'submitted', 'customer', coalesce(v_l.is_single_unit, true), now()
    ) RETURNING id INTO v_offer;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END;

  UPDATE public.on_behalf_actions SET offer_id = v_offer WHERE id = v_call;

  INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type, amount, actor_type, on_behalf_agent_id, call_record_id)
  VALUES (v_offer, v_req.customer_profile, 'customer', 'offer', p_amount, 'on_behalf', v_uid, v_call);

  INSERT INTO public.requirement_listings (requirement_id, listing_id, status, source, added_by_id)
  VALUES (p_requirement_id, p_listing_id, 'interested', 'offer', v_uid)
  ON CONFLICT (requirement_id, listing_id) DO UPDATE
     SET status = CASE WHEN requirement_listings.status = 'suggested' THEN 'interested'::public."RequirementListingStatus"
                       ELSE requirement_listings.status END,
         updated_at = now();

  v_name := coalesce(v_req.full_name, 'A tenant');
  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  VALUES (v_recipient, 'offer_received',
          jsonb_build_object('offer_id', v_offer, 'listing_id', p_listing_id, 'amount', p_amount),
          'New offer received',
          v_name || ' offered ' || to_char(p_amount, 'FM999,999,999') || ' ETB',
          '/offers/' || v_offer);
  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  VALUES (v_req.customer_profile, 'offer_submitted_on_behalf',
          jsonb_build_object('offer_id', v_offer, 'listing_id', p_listing_id, 'amount', p_amount),
          'Offer sent on your behalf',
          'Your advisor sent an offer of ' || to_char(p_amount, 'FM999,999,999') || ' ETB, as you agreed on the call.',
          '/offers/' || v_offer);
  PERFORM public._notify_offer_advisor(v_offer, 'offer_assigned', 'Offer submitted',
          'An offer was submitted on your customer''s requirement.', ARRAY[v_uid, v_recipient]);

  RETURN jsonb_build_object('offer_id', v_offer, 'call_record_id', v_call);
END
$function$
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

CREATE OR REPLACE FUNCTION public.update_my_avatar(p_avatar_url text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.profiles set avatar_url = p_avatar_url, updated_at = now() where id = auth.uid();
  return jsonb_build_object('ok', true);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.update_notification_prefs(p_prefs jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v uuid := auth.uid();
begin
  if v is null then raise exception 'unauthorized'; end if;
  update public.profiles
     set notification_prefs = coalesce(notification_prefs, '{}'::jsonb) || jsonb_build_object(
           'push_enabled', coalesce((p_prefs->>'push_enabled')::boolean, true),
           'listings',     coalesce((p_prefs->>'listings')::boolean, true),
           'deals',        coalesce((p_prefs->>'deals')::boolean, true),
           'showings',     coalesce((p_prefs->>'showings')::boolean, true),
           'account',      coalesce((p_prefs->>'account')::boolean, true)
         ),
         updated_at = now()
   where id = v;
  return jsonb_build_object('ok', true);
end $function$
;

CREATE OR REPLACE FUNCTION public.update_partner_profile(p_full_name text DEFAULT NULL::text, p_avatar_url text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  update public.profiles set
    full_name = coalesce(nullif(trim(coalesce(p_full_name, '')), ''), full_name),
    avatar_url = coalesce(p_avatar_url, avatar_url),
    updated_at = now()
  where id = auth.uid();
  return jsonb_build_object('ok', true);
end $function$
;

CREATE OR REPLACE FUNCTION public.upsert_broker_listing(p_id uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  b uuid := public._require_broker();
  v_tier text := public._broker_tier(b);
  v_status text;
  v_public boolean;
  v_source text := case when v_tier = 'premium' then 'premium_broker_sourced' else 'standard_broker_sourced' end;
  v_id uuid := p_id;
  v_imgs jsonb := coalesce(p_payload->'images', '[]'::jsonb);
  v_key text;
  v_i int := 0;
  v_price numeric := (p_payload->>'price')::numeric;
  v_deal_price numeric := nullif(p_payload->>'deal_price', '')::numeric;
  v_deal_expires_at timestamptz := nullif(p_payload->>'deal_expires_at', '')::timestamptz;
  v_nearby_schools text[] := case when p_payload->'nearby_schools' is null then null
    else array(select jsonb_array_elements_text(p_payload->'nearby_schools')) end;
  v_nearby_hospitals text[] := case when p_payload->'nearby_hospitals' is null then null
    else array(select jsonb_array_elements_text(p_payload->'nearby_hospitals')) end;
  v_nearby_markets text[] := case when p_payload->'nearby_markets' is null then null
    else array(select jsonb_array_elements_text(p_payload->'nearby_markets')) end;
  
  v_cur public."ListingStatus";
  v_restatus boolean;
begin
  -- Standard → Pending Approval; Verified/Premium → Active immediately (pr-broker §7.2).
  v_status := case when v_tier = 'standard' then 'pending_verification' else 'active' end;
  v_public := (v_status = 'active');

  if v_deal_price is not null and (v_deal_price <= 0 or v_deal_price >= v_price) then
    raise exception 'invalid_deal_price' using errcode = 'P0001';
  end if;
  if v_deal_price is not null and v_deal_expires_at is null then
    raise exception 'deal_needs_expiry' using errcode = 'P0001';
  end if;
  if v_deal_expires_at is not null and v_deal_expires_at <= now() then
    raise exception 'deal_expiry_in_past' using errcode = 'P0001';
  end if;
  if v_deal_expires_at is not null and v_deal_expires_at > now() + interval '30 days' then
    raise exception 'deal_duration_too_long' using errcode = 'P0001';
  end if;

  if v_id is null then
    insert into public.listings (
      title, description, price, is_negotiable, property_type, purpose, sub_city_id, listing_source,
      owner_id, local_broker_id, status, is_public, activated_at, updated_at, rejection_reason,
      lat, lng
    ) values (
      p_payload->>'title', nullif(p_payload->>'description', ''),
      v_price, coalesce((p_payload->>'is_negotiable')::boolean, false), (p_payload->>'property_type')::public."PropertyType",
      (p_payload->>'purpose')::public."ListingPurpose", (p_payload->>'subcity_id')::uuid, v_source::public."ListingSource",
      b, b, v_status::public."ListingStatus", v_public,
      case when v_public then now() else null end, now(), null,
      nullif(p_payload->>'lat', '')::numeric, nullif(p_payload->>'lng', '')::numeric
    ) returning id into v_id;
  else
    -- P2.1: an edit re-submits a listing for review (standard tier) or keeps it live
    -- (premium) only when the listing is in a state an edit may move. A listing that is
    -- reserved, under offer, rented, sold or admin-closed keeps its status: before this,
    -- editing one silently flipped it to active and public.
    select status into v_cur from public.listings
     where id = v_id and local_broker_id = b and deleted_at is null for update;
    if not found then raise exception 'listing_not_found' using errcode='P0002'; end if;
    v_restatus := v_cur not in ('reserved', 'under_offer', 'rented', 'sold', 'closed');
    if v_restatus then
      perform public._transition_listing(v_id, v_status::public."ListingStatus");
    end if;

    update public.listings set
      title = p_payload->>'title',
      description = nullif(p_payload->>'description', ''),
      price = v_price,
      is_negotiable = coalesce((p_payload->>'is_negotiable')::boolean, false),
      property_type = (p_payload->>'property_type')::public."PropertyType",
      purpose = (p_payload->>'purpose')::public."ListingPurpose",
      sub_city_id = (p_payload->>'subcity_id')::uuid,
      is_public = case when v_restatus then v_public else is_public end,
      lat = nullif(p_payload->>'lat', '')::numeric,
      lng = nullif(p_payload->>'lng', '')::numeric,
      
      -- Keep prior rejection_reason so the SubCity review screen can show a
      -- "Resubmission" badge with context; it is cleared on approval.
      activated_at = case when v_restatus and v_public and activated_at is null then now() else activated_at end,
      updated_at = now()
    where id = v_id and local_broker_id = b and deleted_at is null;
    if not found then raise exception 'listing_not_found' using errcode='P0002'; end if;
  end if;

  -- The deal lives in listing_promotions (P2.5); the clock resets only when the terms change.
  perform public._set_listing_deal(v_id, v_deal_price, v_deal_expires_at);

  -- property_metadata (1:1 with listing id)
  insert into public.property_metadata (
    id, woreda, bedrooms, bathrooms, kitchens, area_sqm, floor_count,
    nearby_schools, nearby_hospitals, nearby_markets,
    is_furnished, has_parking, has_generator, has_water_tank, has_elevator, has_security_guard, has_balcony_terrace,
    updated_at
  )
  values (
    v_id, p_payload->>'woreda',
    coalesce((p_payload->>'bedrooms')::int, 0), coalesce((p_payload->>'bathrooms')::int, 0),
    nullif(p_payload->>'kitchens', '')::int,
    nullif(p_payload->>'area_sqm','')::numeric, coalesce((p_payload->>'floor')::int, 0),
    v_nearby_schools, v_nearby_hospitals, v_nearby_markets,
    (p_payload->'amenities') ? 'Furnished',
    (p_payload->'amenities') ? 'Parking',
    (p_payload->'amenities') ? 'Generator',
    (p_payload->'amenities') ? 'Water Tank',
    (p_payload->'amenities') ? 'Elevator',
    (p_payload->'amenities') ? 'Security Guard',
    (p_payload->'amenities') ? 'Balcony / Terrace',
    now()
  )
  on conflict (id) do update set
    woreda = excluded.woreda, bedrooms = excluded.bedrooms, bathrooms = excluded.bathrooms,
    kitchens = excluded.kitchens,
    area_sqm = excluded.area_sqm, floor_count = excluded.floor_count,
    nearby_schools = excluded.nearby_schools, nearby_hospitals = excluded.nearby_hospitals,
    nearby_markets = excluded.nearby_markets,
    is_furnished = excluded.is_furnished, has_parking = excluded.has_parking,
    has_generator = excluded.has_generator, has_water_tank = excluded.has_water_tank,
    has_elevator = excluded.has_elevator, has_security_guard = excluded.has_security_guard,
    has_balcony_terrace = excluded.has_balcony_terrace,
    updated_at = now();

  -- Replace photos with the submitted ordered set. Scoped to media_type =
  -- 'image' so a video row uploaded via broker_request_video_upload survives
  -- unrelated listing edits.
  delete from public.listing_media where listing_id = v_id and media_type = 'image';
  for v_key in select jsonb_array_elements_text(v_imgs) loop
    insert into public.listing_media (listing_id, storage_url, upload_source, is_primary, sort_order, uploaded_by_id, media_type)
    values (v_id, v_key, 'owner_upload', v_i = 0, v_i, b, 'image');
    v_i := v_i + 1;
  end loop;

  return jsonb_build_object('id', v_id, 'status', v_status);
end $function$
;

CREATE OR REPLACE FUNCTION public.verify_broker_showing_code(p_showing_id uuid, p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b    uuid := public._require_showing_executor(p_showing_id);
  v_sr record;
BEGIN
  SELECT id, status, verification_code, code_verified_at INTO v_sr
    FROM public.showing_requests WHERE id = p_showing_id;
  IF v_sr.id IS NULL THEN RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_sr.code_verified_at IS NOT NULL THEN RETURN jsonb_build_object('verified', true); END IF;
  IF v_sr.status IS DISTINCT FROM 'in_progress' THEN RAISE EXCEPTION 'not_started' USING ERRCODE = 'P0001'; END IF;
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
$function$
;

CREATE OR REPLACE FUNCTION public.verify_customer_phone_otp(p_requirement_id uuid, p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_req record;
  v_otp record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;
  IF NOT public._guest_offer_authority(v_uid, p_requirement_id) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0003';
  END IF;
  SELECT r.id, r.customer_id INTO v_req FROM public.property_requirements r WHERE r.id = p_requirement_id;

  SELECT * INTO v_otp FROM public.customer_phone_otps o
   WHERE o.customer_id = v_req.customer_id AND o.requirement_id = p_requirement_id AND o.consumed_at IS NULL
   ORDER BY o.created_at DESC LIMIT 1
   FOR UPDATE;
  IF v_otp.id IS NULL THEN
    RETURN jsonb_build_object('verified', false, 'reason', 'otp_not_requested');
  END IF;
  IF v_otp.expires_at < now() THEN
    RETURN jsonb_build_object('verified', false, 'reason', 'otp_expired');
  END IF;
  IF v_otp.attempts >= 5 THEN
    RETURN jsonb_build_object('verified', false, 'reason', 'otp_attempts_exceeded');
  END IF;

  IF public._guest_hash(coalesce(btrim(p_code), ''), v_otp.code_salt) IS DISTINCT FROM v_otp.code_hash THEN
    UPDATE public.customer_phone_otps SET attempts = attempts + 1 WHERE id = v_otp.id;
    RETURN jsonb_build_object('verified', false, 'reason', 'otp_invalid', 'attempts_left', 4 - v_otp.attempts);
  END IF;

  UPDATE public.customer_phone_otps SET consumed_at = now() WHERE id = v_otp.id;
  UPDATE public.customer_contacts SET verified_at = now() WHERE id = v_otp.contact_id;
  INSERT INTO public.on_behalf_actions (agent_id, action_type, on_behalf_of, call_outcome, verbal_consent_note)
  VALUES (v_uid, 'guest_phone_verify', 'tenant', 'reached_continuing',
          'Customer read back the one-time code sent to their phone (requirement ' || p_requirement_id::text || ').');
  RETURN jsonb_build_object('verified', true);
END
$function$
;

CREATE OR REPLACE FUNCTION public.withdraw_offer(p_offer_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid       uuid := auth.uid();
  v_o         record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;
  SELECT o.id, o.listing_id, o.status, coalesce(l.local_broker_id, l.owner_id) AS responder INTO v_o
    FROM public.offers o JOIN public.listings l ON l.id = o.listing_id
   WHERE o.id = p_offer_id FOR UPDATE OF o;
  IF v_o.id IS NULL THEN RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002'; END IF;
  IF public._offer_party(p_offer_id, v_uid) IS DISTINCT FROM 'tenant' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
  END IF;
  IF v_o.status IS NULL OR v_o.status NOT IN ('draft', 'submitted', 'countered') THEN
    RAISE EXCEPTION 'offer_closed' USING ERRCODE = 'P0001';
  END IF;

  PERFORM public._transition_offer(p_offer_id, 'withdrawn', v_uid, 'customer_withdrew');
  INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type)
  VALUES (p_offer_id, v_uid, 'customer', 'withdraw');

  -- The property side never saw a draft, so it is not told one was withdrawn.
  IF v_o.status <> 'draft' THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_o.responder, 'offer_withdrawn',
            jsonb_build_object('offer_id', p_offer_id, 'listing_id', v_o.listing_id),
            'Offer withdrawn', 'A tenant withdrew their offer.', '/offers/' || p_offer_id);
  END IF;
  PERFORM public._notify_offer_advisor(p_offer_id, 'offer_withdrawn_advisor', 'Offer withdrawn',
          'Your customer withdrew their offer.', ARRAY[v_uid, v_o.responder]);
END
$function$
;

