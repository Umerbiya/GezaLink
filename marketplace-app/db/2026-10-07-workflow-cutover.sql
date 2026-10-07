-- Mirrors Prisma migration 20261007120000_workflow_cutover (Stage 5.2). Applied as part of the cutover release, not by hand on its own.
-- Renames call_center_assignments -> intake_city_assignments, call_center_on_behalf_actions -> on_behalf_actions,
-- "CallCenterActionType" -> "OnBehalfActionType" (offer_decline -> offer_reject), moves role rows, and re-creates the five
-- function bodies that named them. See the Prisma migration header for the full rationale.

-- Stage 5, Phase 5.2 (docs/new/implementation_plan/stage-5.md): the cutover.
--
-- ONE release with the portal + apps/api builds that reference only the new names. Do not apply this on
-- its own against a deployment still running the old code, and do not deploy the new code without it.
--
--   1. Role data       profiles.role  call_center_agent -> intake_agent
--                      profiles       direct_owner      -> tenant + is_owner   (only where the label still exists)
--                      ba_session.portalRole follows, so no live session keeps the old role string
--                      (the same stamp `syncSessionClaims()` writes; the 5-minute cookie cache is the only lag)
--   2. Table renames   call_center_assignments       -> intake_city_assignments
--                      call_center_on_behalf_actions -> on_behalf_actions
--                      with every index / constraint name moved to the Prisma default for the new name
--   3. Enum rename     "CallCenterActionType" -> "OnBehalfActionType", value offer_decline -> offer_reject.
--                      RENAME TYPE / RENAME VALUE rather than the plan's recreate: identical end state, no table
--                      rewrite, and on_behalf_actions history keeps its meaning with no USING cast.
--   4. Function bodies the five that still named a renamed table, type, label or role. plpgsql resolves
--                      names at run time, so a rename that skipped these would pass here and fail on the
--                      first on-behalf offer response.
--
-- NOT done here (Phase 5.3): dropping `call_center_agent` / `direct_owner` from "UserRole", dropping
-- `_require_call_center_agent` and `resolve_offer_advisor` (uncalled; they still name the old role), and
-- every other legacy structure. Until 5.3 the enum still carries the old labels, but no row uses them.
--
-- The 4th bullet's owner_create_listing also fixes a latent bug: after the direct_owner label was dropped
-- from the enum, `v_role <> 'direct_owner'` raised 22P02 for any non-owner instead of `not_an_owner`.
--
-- Idempotent where it can be (role updates, CREATE OR REPLACE, renames guarded on existence) so a retry
-- after a partial failure on a non-transactional runner is safe; under `psql --single-transaction` it is
-- all-or-nothing anyway.

-- ---------------------------------------------------------------------------
-- 1. Role data
-- ---------------------------------------------------------------------------
UPDATE public.profiles
   SET role = 'intake_agent', updated_at = now()
 WHERE role::text = 'call_center_agent';

-- `direct_owner` was already normalised to tenant + is_owner at every write site, and the label is gone from
-- the enum on any database that has applied 20261002120000. Production has not, so guard on the label.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
              WHERE t.typname = 'UserRole' AND e.enumlabel = 'direct_owner') THEN
    UPDATE public.profiles
       SET role = 'tenant', is_owner = true, updated_at = now()
     WHERE role::text = 'direct_owner';
  END IF;
END $$;

-- Live sessions carry the role they were created with. Same write as syncSessionClaims().
UPDATE public.ba_session s
   SET "portalRole" = p.role::text, "updatedAt" = now()
  FROM public.profiles p
 WHERE p.id = s."userId"
   AND s."portalRole" IN ('call_center_agent', 'direct_owner');

-- Nothing left on either old value (5.3 recreates the enum and would fail on a stray row).
DO $$
DECLARE n bigint;
BEGIN
  SELECT count(*) INTO n FROM public.profiles WHERE role::text IN ('call_center_agent', 'direct_owner');
  IF n > 0 THEN RAISE EXCEPTION 'cutover: % profiles still hold a retired role', n; END IF;
  SELECT count(*) INTO n FROM public.ba_session WHERE "portalRole" IN ('call_center_agent', 'direct_owner');
  IF n > 0 THEN RAISE EXCEPTION 'cutover: % sessions still carry a retired role', n; END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Table renames (+ index / constraint names to the Prisma defaults)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.call_center_assignments') IS NOT NULL THEN
    ALTER TABLE public.call_center_assignments RENAME TO intake_city_assignments;
  END IF;
  IF to_regclass('public.call_center_on_behalf_actions') IS NOT NULL THEN
    ALTER TABLE public.call_center_on_behalf_actions RENAME TO on_behalf_actions;
  END IF;
END $$;

ALTER TABLE public.intake_city_assignments RENAME CONSTRAINT call_center_assignments_pkey TO intake_city_assignments_pkey;
ALTER TABLE public.intake_city_assignments RENAME CONSTRAINT fk_call_center_assignment_city TO fk_intake_city_assignment_city;
ALTER INDEX public.call_center_assignments_profile_id_city_id_key RENAME TO intake_city_assignments_profile_id_city_id_key;
ALTER INDEX public.call_center_assignments_profile_id_idx RENAME TO intake_city_assignments_profile_id_idx;

ALTER TABLE public.on_behalf_actions RENAME CONSTRAINT call_center_on_behalf_actions_pkey TO on_behalf_actions_pkey;
ALTER INDEX public.call_center_on_behalf_actions_agent_id_created_at_idx RENAME TO on_behalf_actions_agent_id_created_at_idx;
ALTER INDEX public.call_center_on_behalf_actions_listing_id_created_at_idx RENAME TO on_behalf_actions_listing_id_created_at_idx;
ALTER INDEX public.call_center_on_behalf_actions_offer_id_created_at_idx RENAME TO on_behalf_actions_offer_id_created_at_idx;
-- fk_on_behalf_action_{agent,listing,offer} and offer_events.fk_offer_event_call_record already carry
-- neutral names and follow the table by OID.

-- ---------------------------------------------------------------------------
-- 3. Enum
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CallCenterActionType' AND typnamespace = 'public'::regnamespace) THEN
    ALTER TYPE public."CallCenterActionType" RENAME TO "OnBehalfActionType";
  END IF;
  IF EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
              WHERE t.typname = 'OnBehalfActionType' AND e.enumlabel = 'offer_decline') THEN
    ALTER TYPE public."OnBehalfActionType" RENAME VALUE 'offer_decline' TO 'offer_reject';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Function bodies
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._agreement_capturers(p_offer uuid)
 RETURNS TABLE(profile_id uuid, basis text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_o record;
BEGIN
  SELECT o.id, o.status_v2, o.backup_queued_at, o.requirement_id, o.listing_id INTO v_o
    FROM public.offers o WHERE o.id = p_offer;
  IF v_o.id IS NULL THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_o.status_v2 IS DISTINCT FROM 'accepted' OR v_o.backup_queued_at IS NOT NULL THEN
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
         AND s.status_v2 = 'completed' AND s.executed_by_id IS NOT NULL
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
    v_uid, p_offer_id, v_o.listing_id, v_type, p_on_behalf_of::public."CallCenterOnBehalfParty",
    CASE WHEN p_action = 'counter' THEN p_counter_amount END,
    p_call_outcome::public."CallCenterActionOutcome", btrim(p_verbal_consent),
    nullif(btrim(coalesce(p_call_reference, '')), '')
  ) RETURNING id INTO v_call;

  v_result := public._apply_offer_response(
    p_offer_id, p_on_behalf_of::public."OfferActorRole", p_action, p_counter_amount, v_uid, v_uid, v_call);
  RETURN v_result || jsonb_build_object('call_record_id', v_call);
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
                AND o.status_v2 IN ('draft', 'submitted', 'countered', 'accepted')) THEN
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
      listing_id, tenant_id, customer_id, requirement_id, occupant_count, move_in_date, move_in_end_date,
      lease_duration_months, occupant_type, has_pets, initial_amount, current_amount,
      status_v2, last_actor_role, is_single_unit, assigned_advisor_id, updated_at
    ) VALUES (
      p_listing_id, v_req.customer_profile, v_req.customer_id, p_requirement_id, p_occupant_count,
      p_move_in_date, p_move_in_end, p_lease_duration_months,
      nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false), p_amount, p_amount,
      'submitted', 'tenant', coalesce(v_l.is_single_unit, true), v_req.current_advisor_id, now()
    ) RETURNING id INTO v_offer;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END;

  UPDATE public.on_behalf_actions SET offer_id = v_offer WHERE id = v_call;

  INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type, amount, actor_type, on_behalf_agent_id, call_record_id)
  VALUES (v_offer, v_req.customer_profile, 'tenant', 'offer', p_amount, 'call_center', v_uid, v_call);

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
    last_renewed_at, created_at, updated_at,
    deal_price, deal_expires_at, deal_started_at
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
    now(), now(), now(),
    p_deal_price, p_deal_expires_at, case when p_deal_price is not null then now() else null end
  )
  returning id into v_id;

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

