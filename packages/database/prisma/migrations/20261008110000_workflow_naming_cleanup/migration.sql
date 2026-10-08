-- Stage 5, Phase 5.4: the last legacy names in the type system.
--
--   "CallCenterActionOutcome" -> "OnBehalfActionOutcome"
--   "CallCenterOnBehalfParty" -> "OnBehalfParty"
--   OfferActorType.call_center -> on_behalf
--   DROP fn_notify_lead_change() (orphan)
--
-- Pure renames (the labels are unchanged). plpgsql resolves type names at run time, so the one function body that
-- spells them (respond_offer_on_behalf) is re-created in the same transaction.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CallCenterActionOutcome' AND typnamespace = 'public'::regnamespace) THEN
    ALTER TYPE public."CallCenterActionOutcome" RENAME TO "OnBehalfActionOutcome";
  END IF;
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CallCenterOnBehalfParty' AND typnamespace = 'public'::regnamespace) THEN
    ALTER TYPE public."CallCenterOnBehalfParty" RENAME TO "OnBehalfParty";
  END IF;
END
$$;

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

-- OfferActorType.call_center -> on_behalf (offer_events.actor_type; get_offer_contact's `mode: 'call_center'`
-- output string is a separate contract with the shipped mobile builds and is NOT touched).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
              WHERE t.typname = 'OfferActorType' AND e.enumlabel = 'call_center') THEN
    ALTER TYPE public."OfferActorType" RENAME VALUE 'call_center' TO 'on_behalf';
  END IF;
END
$$;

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
  v_max_rounds   constant integer := 10;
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
      UPDATE public.listings SET status = 'under_offer', updated_at = now()
       WHERE id = v_o.listing_id AND status = 'active';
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

-- Comment-only rewrites: four function bodies still described the retired model in their comments.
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
  SELECT coalesce(sc.contact_attempt_ttl_hours, 2),
         sc.call_center_phone, sc.company_whatsapp, sc.company_telegram
    INTO v_ttl, v_phone, v_whatsapp, v_telegram
    FROM public.system_configuration sc
   ORDER BY sc.created_at DESC
   LIMIT 1;
  v_ttl := coalesce(v_ttl, 2);

  -- Listing must be publicly visible.
  SELECT l.id, l.is_high_value INTO v_listing
    FROM public.listings l
   WHERE l.id = p_listing_id
     AND l.is_public = true AND l.status = 'active' AND l.deleted_at IS NULL;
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

-- Orphan from the realtime migration: its trigger went with the `leads` table in 5.3, and the topic it emitted
-- (`leads:<id>`) no longer exists. Only requirements:<id>, notifications:<id> and verifications:all remain.
DROP FUNCTION IF EXISTS public.fn_notify_lead_change();

DO $$
DECLARE n bigint;
BEGIN
  SELECT count(*) INTO n FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND pg_get_functiondef(p.oid) ~ 'CallCenter(ActionOutcome|OnBehalfParty)';
  IF n > 0 THEN RAISE EXCEPTION '5.4 post-check: % function(s) still name a CallCenter* type', n; END IF;
END
$$;
