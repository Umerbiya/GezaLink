-- Workflow rewrite, Phase 2.7: offers and negotiation
-- (docs/new/implementation_plan/stage-2.md §Phase 2.7).
--
-- Offers are keyed by CUSTOMER and tied to a REQUIREMENT, and the offer's advisor
-- is the requirement's current advisor (target §4B, D4). Every status move goes
-- through _transition_offer (Phase 1.7); no RPC here writes offers.status_v2
-- directly, and nothing writes property_requirements.status except through
-- _transition_requirement.
--
-- Rewritten (same signature, so CREATE OR REPLACE keeps every grant):
--   submit_offer / respond_offer / respond_offer_on_behalf / withdraw_offer
--   report_fall_through
--   get_my_offers / get_offer_thread / get_offer_contact / owner_list_offers
--   get_public_offer_counts
-- Replaced (signature changes, old one dropped):
--   submit_offer_on_behalf (p_lead_id -> p_requirement_id, p_listing_id)
-- Added:
--   draft_offer, confirm_offer_draft                       (the advisor drafts, the customer confirms)
--   _apply_offer_response    the ONE accept/counter/decline implementation (below)
--   _offer_party             which side of an offer a profile is on
--   _check_offer_terms       the amount / occupant / date rules, once
--   _notify_offer_advisor    the requirement's current advisor, told
--   _offer_legacy_status + trg_offer_legacy_status  (below)
-- Not touched, on purpose: _attach_or_create_offer_lead and resolve_offer_advisor
-- are uncalled after this phase and are dropped in Stage 5.3 (stage-2.md §2.7).
--
-- ---------------------------------------------------------------------------
-- Expand phase: offers carries BOTH status columns until Stage 5.3
-- ---------------------------------------------------------------------------
-- The old readers (get_public_offer_counts's mobile callers, the portal's offer
-- screens, offers_participant_select) still read the legacy `status`. Rather
-- than make every writer keep two columns in step by hand, one BEFORE trigger
-- derives `status` from status_v2 + ghost_at + close_reason whenever status_v2 is
-- set. It is the inverse of the Phase 1.5 backfill table:
--
--   draft      -> awaiting_tenant    (the customer's move: confirm it)
--   submitted  -> awaiting_owner     (ghost when ghost_at is set)
--   countered  -> awaiting_tenant    (ghost when ghost_at is set)
--   accepted   -> accepted           rejected    -> declined (auto_declined for
--   withdrawn  -> withdrawn                          competing_offer_won)
--   expired    -> expired            fell_through-> fell_through
--
-- Skipped while gezalink.backfill = 'on' (Phase 1.8 re-creates history and must
-- not rewrite the legacy column it is reading from). A write that sets only the
-- legacy `status` on a row that has a status_v2 is overridden by this trigger:
-- every such writer is rewritten in this phase (ghost-offers.ts, the offer-expiry
-- cron), and the ones that are not (agreements.ts, reserve-expiry.ts) are
-- 2.8 / 2.9's, recorded in stage-2.md.
--
-- Whose turn it is lives in status_v2 alone: submitted = the property side's,
-- countered = the customer's, ghost_at only says nobody has answered for a while.

-- ===========================================================================
-- Legacy status derivation
-- ===========================================================================

CREATE FUNCTION public._offer_legacy_status(
  p_status       public."OfferStatusV2",
  p_ghost_at     timestamptz,
  p_close_reason public."OfferCloseReason")
RETURNS public."OfferStatus"
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT (CASE p_status
    WHEN 'draft'        THEN 'awaiting_tenant'
    WHEN 'submitted'    THEN CASE WHEN p_ghost_at IS NULL THEN 'awaiting_owner' ELSE 'ghost' END
    WHEN 'countered'    THEN CASE WHEN p_ghost_at IS NULL THEN 'awaiting_tenant' ELSE 'ghost' END
    WHEN 'accepted'     THEN 'accepted'
    WHEN 'rejected'     THEN CASE WHEN p_close_reason = 'competing_offer_won' THEN 'auto_declined' ELSE 'declined' END
    WHEN 'withdrawn'    THEN 'withdrawn'
    WHEN 'expired'      THEN 'expired'
    WHEN 'fell_through' THEN 'fell_through'
  END)::public."OfferStatus"
$$;

CREATE FUNCTION public.fn_offer_legacy_status()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status_v2 IS NOT NULL
     AND coalesce(current_setting('gezalink.backfill', true), '') <> 'on' THEN
    NEW.status := public._offer_legacy_status(NEW.status_v2, NEW.ghost_at, NEW.close_reason);
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "trg_offer_legacy_status"
    BEFORE INSERT OR UPDATE ON "public"."offers"
    FOR EACH ROW EXECUTE FUNCTION public.fn_offer_legacy_status();

-- ===========================================================================
-- Shared helpers
-- ===========================================================================

-- Which side of the offer is `p_uid` on? 'owner' = the property side
-- (coalesce(local_broker_id, owner_id), the responder rule every offer RPC has
-- always used); 'tenant' = the customer's profile (customers.profile_id, or the
-- legacy tenant_id). NULL = neither. The property side wins when one profile is
-- both (own listing). Deliberately NOT _actor_customer(): that is strict and
-- links a profile as a side effect, and a read RPC must not create anything.
CREATE FUNCTION public._offer_party(p_offer uuid, p_uid uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_responder uuid;
  v_tenant    uuid;
  v_profile   uuid;
BEGIN
  IF p_uid IS NULL THEN RETURN NULL; END IF;
  SELECT coalesce(l.local_broker_id, l.owner_id), o.tenant_id, c.profile_id
    INTO v_responder, v_tenant, v_profile
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    LEFT JOIN public.customers c ON c.id = o.customer_id
   WHERE o.id = p_offer;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_uid = v_responder THEN RETURN 'owner'; END IF;
  IF p_uid = v_profile OR p_uid = v_tenant THEN RETURN 'tenant'; END IF;
  RETURN NULL;
END
$$;

-- The offer's terms, validated once: submit_offer, draft_offer and
-- submit_offer_on_behalf used to carry three copies. The bounds are unchanged.
CREATE FUNCTION public._check_offer_terms(
  p_price       numeric,
  p_amount      numeric,
  p_occupants   integer,
  p_move_in     date,
  p_move_in_end date)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
AS $$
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
$$;

-- Tell the requirement's current advisor, unless they are one of `p_skip` (the
-- actor, or the party already being notified). A no-op for an offer with no
-- requirement or a requirement with no advisor.
CREATE FUNCTION public._notify_offer_advisor(
  p_offer    uuid,
  p_template text,
  p_title    text,
  p_body     text,
  p_skip     uuid[] DEFAULT '{}')
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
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
$$;

-- The requirement an offer attaches to must have an owner before it carries
-- money. No advisor yet -> resolve one (tier 0 continuity, then sub-city, city,
-- platform) and assign it; a requirement still in intake goes straight to
-- `active` (Send Offer skips intake, target §4B). If no advisor exists at all the
-- offer is still taken: the requirement stays `new` and shows up in the intake
-- inbox as "no advisor". Returns the requirement's current advisor, or NULL.
CREATE FUNCTION public._offer_requirement_ready(p_requirement uuid, p_actor uuid)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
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
$$;

-- ===========================================================================
-- _apply_offer_response — the ONE accept / counter / decline implementation
-- ===========================================================================
-- respond_offer (a party, for themselves) and respond_offer_on_behalf (staff, with
-- recorded consent) used to carry two near-identical 100-line bodies marked
-- "PARITY CONTRACT". Same move as 2.4's _normalize_requirement_criteria and 2.6's
-- _cancel_showing: the callers authorize and write the audit row, this decides.
--
--   p_role    the side that is RESPONDING ('tenant' = the customer, 'owner' = the property)
--   p_actor   the profile that pressed the button; becomes the event's actor
--   p_agent   the staff member acting on a party's behalf, or NULL
--   p_call_record  the call_center_on_behalf_actions row backing an on-behalf action
--
-- The turn comes from status_v2: submitted is the property side's, countered is
-- the customer's. A draft is nobody's turn to respond (the customer confirms it);
-- a terminal offer is `offer_closed`.
CREATE FUNCTION public._apply_offer_response(
  p_offer       uuid,
  p_role        public."OfferActorRole",
  p_action      text,
  p_amount      numeric,
  p_actor       uuid,
  p_agent       uuid DEFAULT NULL,
  p_call_record uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_o            record;
  v_awaited      public."OfferActorRole";
  v_new          public."OfferStatusV2";
  v_reason       public."OfferCloseReason";
  v_recipient    uuid;
  v_event_actor  uuid;
  v_name         text;
  v_rounds       integer;
  v_max_rounds   constant integer := 10;
BEGIN
  SELECT o.id, o.listing_id, o.status_v2, o.tenant_id, o.customer_id,
         c.profile_id AS customer_profile,
         l.price, l.is_single_unit, coalesce(l.local_broker_id, l.owner_id) AS responder
    INTO v_o
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    LEFT JOIN public.customers c ON c.id = o.customer_id
   WHERE o.id = p_offer
     FOR UPDATE OF o;
  IF v_o.id IS NULL THEN RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002'; END IF;

  IF v_o.status_v2 IS NULL OR v_o.status_v2 NOT IN ('draft', 'submitted', 'countered') THEN
    RAISE EXCEPTION 'offer_closed' USING ERRCODE = 'P0001';
  END IF;
  IF v_o.status_v2 = 'draft' THEN
    RAISE EXCEPTION 'not_your_turn' USING ERRCODE = 'P0001';
  END IF;

  v_awaited := CASE v_o.status_v2 WHEN 'submitted' THEN 'owner'::public."OfferActorRole"
                                  ELSE 'tenant'::public."OfferActorRole" END;
  IF p_role <> v_awaited THEN RAISE EXCEPTION 'not_your_turn' USING ERRCODE = 'P0001'; END IF;

  v_recipient := CASE WHEN p_role = 'tenant' THEN v_o.responder
                      ELSE coalesce(v_o.customer_profile, v_o.tenant_id) END;
  -- On behalf, the thread reads as the represented party acted ("tagged
  -- call_center"), not as the staff member.
  v_event_actor := CASE WHEN p_agent IS NULL THEN p_actor
                        WHEN p_role = 'tenant' THEN coalesce(v_o.customer_profile, v_o.tenant_id)
                        ELSE v_o.responder END;

  IF p_action = 'counter' THEN
    IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'invalid_amount' USING ERRCODE = 'P0001'; END IF;
    IF p_amount < v_o.price * 0.5 THEN RAISE EXCEPTION 'offer_too_low' USING ERRCODE = 'P0001'; END IF;
    IF p_amount > v_o.price * 5 THEN RAISE EXCEPTION 'invalid_amount' USING ERRCODE = 'P0001'; END IF;
    SELECT count(*) INTO v_rounds FROM public.offer_events WHERE offer_id = p_offer AND type = 'counter';
    IF v_rounds >= v_max_rounds THEN RAISE EXCEPTION 'counter_limit_reached' USING ERRCODE = 'P0001'; END IF;

    -- A counter hands the move to the other side.
    v_new := CASE WHEN p_role = 'tenant' THEN 'submitted' ELSE 'countered' END;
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
    v_reason := CASE WHEN p_role = 'owner' THEN 'rejected_by_property' ELSE 'rejected_by_customer' END;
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
          CASE WHEN p_agent IS NULL THEN 'self' ELSE 'call_center' END::public."OfferActorType",
          p_agent, p_call_record);

  SELECT full_name INTO v_name FROM public.profiles WHERE id = v_event_actor;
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

  -- The advisor follows the negotiation; the actor and the notified party are skipped.
  PERFORM public._notify_offer_advisor(
    p_offer, 'offer_' || p_action || '_advisor',
    CASE p_action WHEN 'accept' THEN 'Offer accepted' WHEN 'decline' THEN 'Offer declined' ELSE 'New counter-offer' END,
    'An offer on your customer''s requirement was ' || CASE p_action WHEN 'counter' THEN 'countered' WHEN 'accept' THEN 'accepted' ELSE 'declined' END || '.',
    ARRAY[p_actor, p_agent, v_recipient]);

  RETURN jsonb_build_object(
    'status', public._offer_legacy_status(v_new, NULL, v_reason)::text,
    'state', v_new::text,
    'recipient_id', v_recipient);
END
$$;

-- ===========================================================================
-- submit_offer (consumer)
-- ===========================================================================
-- The customer is found or created from the profile (the first offer a person
-- makes may be their first contact with us, so _actor_customer()'s strict
-- not_a_customer would be wrong here; the same choice create_inquiry makes), the
-- offer attaches to their open requirement per D5 or creates one, and an advisor
-- is assigned if the requirement has none.

CREATE OR REPLACE FUNCTION public.submit_offer(
  p_listing_id           uuid,
  p_amount               numeric,
  p_occupant_count       integer,
  p_move_in_date         date,
  p_lease_duration_months integer DEFAULT NULL,
  p_occupant_type        text DEFAULT NULL,
  p_has_pets             boolean DEFAULT false,
  p_move_in_end          date DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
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
   WHERE l.id = p_listing_id AND l.is_public = true
     AND l.status IN ('active', 'under_offer') AND l.deleted_at IS NULL;
  IF v_l.id IS NULL THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;

  v_recipient := coalesce(v_l.local_broker_id, v_l.owner_id);
  IF v_recipient = v_uid THEN RAISE EXCEPTION 'own_listing' USING ERRCODE = 'P0001'; END IF;
  PERFORM public._check_offer_terms(v_l.price, p_amount, p_occupant_count, p_move_in_date, p_move_in_end);

  PERFORM set_config('gezalink.actor_kind', 'customer', true);
  SELECT p.full_name INTO v_name FROM public.profiles p WHERE p.id = v_uid;
  v_customer := public._find_or_create_customer(v_uid, NULL, NULL, NULL, NULL, v_name, v_uid);

  IF EXISTS (SELECT 1 FROM public.offers o
              WHERE o.listing_id = p_listing_id
                AND (o.customer_id = v_customer OR o.tenant_id = v_uid)
                AND (o.status_v2 IN ('draft', 'submitted', 'countered')
                     OR (o.status_v2 IS NULL AND o.status IN ('awaiting_owner', 'awaiting_tenant')))) THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END IF;

  v_req := public._find_or_create_requirement(v_customer, p_listing_id, 'send_offer', v_uid);
  -- `active` needs a purpose, and a requirement attached under D5 can predate it
  -- (NULL until qualified): the offer's own listing supplies it.
  UPDATE public.property_requirements SET purpose = v_l.purpose WHERE id = v_req AND purpose IS NULL;
  v_advisor := public._offer_requirement_ready(v_req, v_uid);

  BEGIN
    INSERT INTO public.offers (
      listing_id, tenant_id, customer_id, requirement_id, occupant_count, move_in_date, move_in_end_date,
      lease_duration_months, occupant_type, has_pets, initial_amount, current_amount,
      status_v2, last_actor_role, is_single_unit, assigned_advisor_id, updated_at
    ) VALUES (
      p_listing_id, v_uid, v_customer, v_req, p_occupant_count, p_move_in_date, p_move_in_end,
      p_lease_duration_months, nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false),
      p_amount, p_amount,
      'submitted', 'tenant', coalesce(v_l.is_single_unit, true), v_advisor, now()
    ) RETURNING id INTO v_offer;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END;

  INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type, amount)
  VALUES (v_offer, v_uid, 'tenant', 'offer', p_amount);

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
$$;

-- ===========================================================================
-- draft_offer / confirm_offer_draft — the advisor drafts, the customer confirms
-- ===========================================================================
-- Portal-only (not in apps/api's http-map): the advisor acts as themselves. The
-- draft is visible to the customer and the advisor only; the property side hears
-- nothing until the customer confirms.

CREATE FUNCTION public.draft_offer(
  p_requirement_id       uuid,
  p_listing_id           uuid,
  p_amount               numeric,
  p_occupant_count       integer,
  p_move_in_date         date,
  p_lease_duration_months integer DEFAULT NULL,
  p_occupant_type        text DEFAULT NULL,
  p_has_pets             boolean DEFAULT false,
  p_move_in_end          date DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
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
  -- offers.tenant_id is NOT NULL until Stage 5.3, so a customer with no account
  -- cannot hold an offer yet (and could not confirm a draft either).
  IF v_req.customer_profile IS NULL THEN
    RAISE EXCEPTION 'customer_not_registered' USING ERRCODE = 'P0001';
  END IF;

  SELECT l.id, l.price, l.is_single_unit INTO v_l
    FROM public.listings l
   WHERE l.id = p_listing_id AND l.is_public = true
     AND l.status IN ('active', 'under_offer') AND l.deleted_at IS NULL;
  IF v_l.id IS NULL THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM public._check_offer_terms(v_l.price, p_amount, p_occupant_count, p_move_in_date, p_move_in_end);

  IF EXISTS (SELECT 1 FROM public.offers o
              WHERE o.listing_id = p_listing_id AND o.customer_id = v_req.customer_id
                AND o.status_v2 IN ('draft', 'submitted', 'countered')) THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END IF;

  BEGIN
    INSERT INTO public.offers (
      listing_id, tenant_id, customer_id, requirement_id, occupant_count, move_in_date, move_in_end_date,
      lease_duration_months, occupant_type, has_pets, initial_amount, current_amount,
      status_v2, last_actor_role, is_single_unit, assigned_advisor_id, updated_at
    ) VALUES (
      p_listing_id, v_req.customer_profile, v_req.customer_id, p_requirement_id, p_occupant_count,
      p_move_in_date, p_move_in_end, p_lease_duration_months,
      nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false), p_amount, p_amount,
      'draft', 'tenant', coalesce(v_l.is_single_unit, true), v_req.current_advisor_id, now()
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
$$;

CREATE FUNCTION public.confirm_offer_draft(p_offer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid       uuid := auth.uid();
  v_customer  uuid := public._actor_customer();
  v_o         record;
  v_name      text;
  v_recipient uuid;
BEGIN
  SELECT o.id, o.listing_id, o.customer_id, o.requirement_id, o.status_v2, o.current_amount,
         coalesce(l.local_broker_id, l.owner_id) AS responder, l.status AS listing_status,
         l.is_public, l.deleted_at
    INTO v_o
    FROM public.offers o JOIN public.listings l ON l.id = o.listing_id
   WHERE o.id = p_offer_id
     FOR UPDATE OF o;
  -- Somebody else's draft, a missing one and one that is no longer a draft all
  -- read the same: nothing leaks about an offer that is not yours.
  IF v_o.id IS NULL OR v_o.customer_id IS DISTINCT FROM v_customer OR v_o.status_v2 IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'offer_draft_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT v_o.is_public OR v_o.deleted_at IS NOT NULL OR v_o.listing_status NOT IN ('active', 'under_offer') THEN
    RAISE EXCEPTION 'listing_not_available' USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('gezalink.actor_kind', 'customer', true);
  PERFORM public._transition_offer(p_offer_id, 'submitted', v_uid);
  UPDATE public.offers SET last_actor_role = 'tenant', updated_at = now() WHERE id = p_offer_id;

  INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type, amount)
  VALUES (p_offer_id, v_uid, 'tenant', 'offer', v_o.current_amount);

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
$$;

-- ===========================================================================
-- submit_offer_on_behalf (portal-only; the SIGNATURE changes)
-- ===========================================================================
-- Offers are keyed by customer now, so the lead argument becomes the requirement
-- and the listing. The actor must be the requirement's current advisor (or
-- super_admin). There is no tenant_not_registered: any customer with an account
-- can hold an offer, and one without gets customer_not_registered (see draft_offer).

DROP FUNCTION IF EXISTS public.submit_offer_on_behalf(
  uuid, numeric, integer, date, text, integer, text, boolean, date, text);

CREATE FUNCTION public.submit_offer_on_behalf(
  p_requirement_id       uuid,
  p_listing_id           uuid,
  p_amount               numeric,
  p_occupant_count       integer,
  p_move_in_date         date,
  p_verbal_consent       text,
  p_lease_duration_months integer DEFAULT NULL,
  p_occupant_type        text DEFAULT NULL,
  p_has_pets             boolean DEFAULT false,
  p_move_in_end          date DEFAULT NULL,
  p_call_reference       text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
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
  INSERT INTO public.call_center_on_behalf_actions (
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

  UPDATE public.call_center_on_behalf_actions SET offer_id = v_offer WHERE id = v_call;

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
$$;

-- ===========================================================================
-- respond_offer (a party, for themselves)
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.respond_offer(
  p_offer_id       uuid,
  p_action         text,
  p_counter_amount numeric DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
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
  RETURN public._apply_offer_response(p_offer_id, v_side::public."OfferActorRole", p_action, p_counter_amount, v_uid);
END
$$;

-- ===========================================================================
-- respond_offer_on_behalf (staff, with recorded consent)
-- ===========================================================================
-- p_on_behalf_of = 'tenant': the requirement's current advisor, or super_admin.
-- p_on_behalf_of = 'owner' : an intake agent (their city), a SubCity Admin (their
--                            sub-city) or super_admin. NEVER the advisor (D4: the
--                            advisor represents the customer, and speaking for the
--                            property side as well is a conflict of interest).

CREATE OR REPLACE FUNCTION public.respond_offer_on_behalf(
  p_offer_id       uuid,
  p_on_behalf_of   text,
  p_action         text,
  p_counter_amount numeric DEFAULT NULL,
  p_call_outcome   text DEFAULT NULL,
  p_verbal_consent text DEFAULT NULL,
  p_call_reference text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_role    text;
  v_o       record;
  v_call    uuid;
  v_type    public."CallCenterActionType";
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
      IF NOT EXISTS (SELECT 1 FROM public.call_center_assignments a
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

  v_type := CASE p_action WHEN 'counter' THEN 'offer_counter' WHEN 'accept' THEN 'offer_accept' ELSE 'offer_decline' END;

  -- Audit FIRST: the call record the offer_events row references. A refused
  -- response (wrong turn, closed offer) rolls it back with the rest.
  INSERT INTO public.call_center_on_behalf_actions (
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
$$;

-- ===========================================================================
-- withdraw_offer / report_fall_through
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.withdraw_offer(p_offer_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid       uuid := auth.uid();
  v_o         record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;
  SELECT o.id, o.listing_id, o.status_v2, coalesce(l.local_broker_id, l.owner_id) AS responder INTO v_o
    FROM public.offers o JOIN public.listings l ON l.id = o.listing_id
   WHERE o.id = p_offer_id FOR UPDATE OF o;
  IF v_o.id IS NULL THEN RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002'; END IF;
  IF public._offer_party(p_offer_id, v_uid) IS DISTINCT FROM 'tenant' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
  END IF;
  IF v_o.status_v2 IS NULL OR v_o.status_v2 NOT IN ('draft', 'submitted', 'countered') THEN
    RAISE EXCEPTION 'offer_closed' USING ERRCODE = 'P0001';
  END IF;

  PERFORM public._transition_offer(p_offer_id, 'withdrawn', v_uid, 'customer_withdrew');
  INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type)
  VALUES (p_offer_id, v_uid, 'tenant', 'withdraw');

  -- The property side never saw a draft, so it is not told one was withdrawn.
  IF v_o.status_v2 <> 'draft' THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_o.responder, 'offer_withdrawn',
            jsonb_build_object('offer_id', p_offer_id, 'listing_id', v_o.listing_id),
            'Offer withdrawn', 'A tenant withdrew their offer.', '/offers/' || p_offer_id);
  END IF;
  PERFORM public._notify_offer_advisor(p_offer_id, 'offer_withdrawn_advisor', 'Offer withdrawn',
          'Your customer withdrew their offer.', ARRAY[v_uid, v_o.responder]);
END
$$;

CREATE OR REPLACE FUNCTION public.report_fall_through(p_offer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid           uuid := auth.uid();
  v_o             record;
  v_role          public."OfferActorRole";
  v_recipient     uuid;
  v_actor_name    text;
  b               record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;

  SELECT o.id, o.listing_id, o.status_v2, o.backup_queued_at, o.tenant_id,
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

  v_role := public._offer_party(p_offer_id, v_uid)::public."OfferActorRole";
  IF v_role IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001'; END IF;
  IF v_o.status_v2 IS DISTINCT FROM 'accepted' THEN RAISE EXCEPTION 'not_accepted' USING ERRCODE = 'P0001'; END IF;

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
      UPDATE public.listings
         SET status = 'active', reserved_at = NULL, reserved_deadline_at = NULL,
             reservation_extension_used = false, updated_at = now()
       WHERE id = v_o.listing_id AND status = 'reserved';

      FOR b IN
        SELECT o2.id, coalesce(c2.profile_id, o2.tenant_id) AS recipient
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
                      WHERE listing_id = v_o.listing_id AND status_v2 = 'accepted' AND id <> p_offer_id) THEN
        UPDATE public.listings SET status = 'active', updated_at = now()
         WHERE id = v_o.listing_id AND status = 'under_offer';
      END IF;
    END IF;
  END IF;

  -- Notify the counterparty ("not a terms rejection").
  v_recipient := CASE WHEN v_role = 'tenant' THEN v_o.responder ELSE coalesce(v_o.customer_profile, v_o.tenant_id) END;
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
$$;

-- ===========================================================================
-- Reads. Compat window: each row carries the legacy `status` (derived, above)
-- AND `state` (v2) + `close_reason`. Stage 5.3 drops `status`. actor_role stays
-- 'tenant' | 'owner'.
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.get_my_offers(
  p_limit             integer DEFAULT 20,
  p_cursor_updated_at timestamptz DEFAULT NULL,
  p_cursor_id         uuid DEFAULT NULL)
RETURNS json
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(json_agg(row_to_json(t) ORDER BY t.updated_at DESC, t.id DESC), '[]'::json)
  FROM (
    SELECT
      ofr.id, ofr.listing_id,
      ofr.current_amount::text AS current_amount,
      ofr.status::text AS status,
      ofr.status_v2::text AS state,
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
    LEFT JOIN public.profiles adv ON adv.id = coalesce(r.current_advisor_id, ofr.assigned_advisor_id)
    WHERE (ofr.tenant_id = auth.uid()
           OR ofr.customer_id IN (SELECT c.id FROM public.customers c WHERE c.profile_id = auth.uid()))
      AND (p_cursor_updated_at IS NULL OR (ofr.updated_at, ofr.id) < (p_cursor_updated_at, p_cursor_id))
    ORDER BY ofr.updated_at DESC, ofr.id DESC
    LIMIT least(greatest(coalesce(p_limit, 20), 1), 50)
  ) t;
$$;

CREATE OR REPLACE FUNCTION public.get_offer_thread(p_offer_id uuid)
RETURNS json
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_side   text;
  v_state  public."OfferStatusV2";
  v_result json;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;
  SELECT o.status_v2 INTO v_state FROM public.offers o WHERE o.id = p_offer_id;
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
    'tenant_id', coalesce(c.profile_id, ofr.tenant_id),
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
    'status', ofr.status::text,
    'state', ofr.status_v2::text,
    'close_reason', ofr.close_reason::text,
    'ghost', (ofr.ghost_at IS NOT NULL),
    'last_actor_role', ofr.last_actor_role::text,
    'backup_queued_at', ofr.backup_queued_at,
    'viewer_role', v_side,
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
  JOIN public.profiles p ON p.id = ofr.tenant_id
  LEFT JOIN public.customers c ON c.id = ofr.customer_id
  LEFT JOIN public.property_requirements r ON r.id = ofr.requirement_id
  LEFT JOIN public.profiles adv ON adv.id = coalesce(r.current_advisor_id, ofr.assigned_advisor_id)
  WHERE ofr.id = p_offer_id;

  RETURN v_result;
END
$$;

CREATE OR REPLACE FUNCTION public.get_offer_contact(p_offer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid          uuid := auth.uid();
  v_side         text;
  v_o            record;
  v_target       uuid;
  v_name         text;
  v_phone        text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;
  SELECT o.id, o.status_v2, o.tenant_id, c.profile_id AS customer_profile,
         coalesce(l.local_broker_id, l.owner_id) AS responder, l.is_high_value, adv.full_name AS advisor_name
    INTO v_o
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    LEFT JOIN public.customers c ON c.id = o.customer_id
    LEFT JOIN public.property_requirements r ON r.id = o.requirement_id
    LEFT JOIN public.profiles adv ON adv.id = coalesce(r.current_advisor_id, o.assigned_advisor_id)
   WHERE o.id = p_offer_id;
  IF v_o.id IS NULL THEN RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002'; END IF;
  v_side := public._offer_party(p_offer_id, v_uid);
  IF v_side IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001'; END IF;
  IF v_o.status_v2 IS DISTINCT FROM 'accepted' THEN RAISE EXCEPTION 'not_accepted' USING ERRCODE = 'P0001'; END IF;

  IF v_o.is_high_value THEN
    RETURN jsonb_build_object('mode', 'call_center', 'advisor_name', v_o.advisor_name);
  END IF;

  v_target := CASE WHEN v_side = 'tenant' THEN v_o.responder ELSE coalesce(v_o.customer_profile, v_o.tenant_id) END;
  SELECT full_name, phone_number INTO v_name, v_phone FROM public.profiles WHERE id = v_target;
  RETURN jsonb_build_object('mode', 'direct', 'name', v_name, 'phone', v_phone);
END
$$;

CREATE OR REPLACE FUNCTION public.owner_list_offers(
  p_limit             integer DEFAULT 20,
  p_cursor_updated_at timestamptz DEFAULT NULL,
  p_cursor_id         uuid DEFAULT NULL,
  p_bucket            text DEFAULT 'all')
RETURNS json
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(json_agg(row_to_json(t) ORDER BY t.updated_at DESC, t.id DESC), '[]'::json)
  FROM (
    SELECT
      ofr.id, ofr.listing_id,
      ofr.current_amount::text AS current_amount,
      ofr.status::text AS status,
      ofr.status_v2::text AS state,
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
    JOIN public.profiles p ON p.id = ofr.tenant_id
    LEFT JOIN public.customers c ON c.id = ofr.customer_id
    LEFT JOIN public.property_requirements r ON r.id = ofr.requirement_id
    LEFT JOIN public.profiles adv ON adv.id = coalesce(r.current_advisor_id, ofr.assigned_advisor_id)
    WHERE coalesce(l.local_broker_id, l.owner_id) = auth.uid()
      -- A draft is between the customer and their advisor.
      AND ofr.status_v2 IS DISTINCT FROM 'draft'
      AND (
        coalesce(p_bucket, 'all') = 'all'
        OR (p_bucket = 'pending' AND ofr.status IN ('awaiting_owner', 'awaiting_tenant', 'ghost'))
        OR (p_bucket = 'accepted' AND ofr.status = 'accepted')
        OR (p_bucket = 'declined' AND ofr.status IN ('declined', 'withdrawn', 'auto_declined', 'fell_through', 'expired'))
      )
      AND (p_cursor_updated_at IS NULL OR (ofr.updated_at, ofr.id) < (p_cursor_updated_at, p_cursor_id))
    ORDER BY ofr.updated_at DESC, ofr.id DESC
    LIMIT least(greatest(coalesce(p_limit, 20), 1), 50)
  ) t;
$$;

CREATE OR REPLACE FUNCTION public.get_public_offer_counts(p_listing_ids uuid[])
RETURNS TABLE (listing_id uuid, offer_count integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT o.listing_id, count(*)::int AS offer_count
    FROM public.offers o
   WHERE o.listing_id = ANY (p_listing_ids)
     AND o.status IN ('awaiting_owner', 'awaiting_tenant')
     AND o.status_v2 IS DISTINCT FROM 'draft'
   GROUP BY o.listing_id;
$$;

-- ===========================================================================
-- RBAC
-- ===========================================================================
-- The core helpers are service_role only (Phase 1.7 posture). draft_offer,
-- confirm_offer_draft and the new submit_offer_on_behalf are callable by a
-- signed-in profile (the portal runs them through callRpcAs as the actor) but
-- never by anon, and draft_offer / submit_offer_on_behalf are deliberately NOT in
-- apps/api's http-map: the mobile apps do not draft or submit for anyone.

REVOKE ALL ON FUNCTION public._offer_legacy_status(public."OfferStatusV2", timestamptz, public."OfferCloseReason") FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_offer_legacy_status() FROM PUBLIC;
REVOKE ALL ON FUNCTION public._offer_party(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._check_offer_terms(numeric, numeric, integer, date, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._notify_offer_advisor(uuid, text, text, text, uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._offer_requirement_ready(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._apply_offer_response(uuid, public."OfferActorRole", text, numeric, uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.draft_offer(uuid, uuid, numeric, integer, date, integer, text, boolean, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.confirm_offer_draft(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_offer_on_behalf(uuid, uuid, numeric, integer, date, text, integer, text, boolean, date, text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner') THEN
    ALTER FUNCTION public._offer_legacy_status(public."OfferStatusV2", timestamptz, public."OfferCloseReason") OWNER TO gezalink_owner;
    ALTER FUNCTION public.fn_offer_legacy_status() OWNER TO gezalink_owner;
    ALTER FUNCTION public._offer_party(uuid, uuid) OWNER TO gezalink_owner;
    ALTER FUNCTION public._check_offer_terms(numeric, numeric, integer, date, date) OWNER TO gezalink_owner;
    ALTER FUNCTION public._notify_offer_advisor(uuid, text, text, text, uuid[]) OWNER TO gezalink_owner;
    ALTER FUNCTION public._offer_requirement_ready(uuid, uuid) OWNER TO gezalink_owner;
    ALTER FUNCTION public._apply_offer_response(uuid, public."OfferActorRole", text, numeric, uuid, uuid, uuid) OWNER TO gezalink_owner;
    ALTER FUNCTION public.draft_offer(uuid, uuid, numeric, integer, date, integer, text, boolean, date) OWNER TO gezalink_owner;
    ALTER FUNCTION public.confirm_offer_draft(uuid) OWNER TO gezalink_owner;
    ALTER FUNCTION public.submit_offer_on_behalf(uuid, uuid, numeric, integer, date, text, integer, text, boolean, date, text) OWNER TO gezalink_owner;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public._offer_legacy_status(public."OfferStatusV2", timestamptz, public."OfferCloseReason") TO service_role;
    GRANT EXECUTE ON FUNCTION public._offer_party(uuid, uuid) TO service_role;
    GRANT EXECUTE ON FUNCTION public._check_offer_terms(numeric, numeric, integer, date, date) TO service_role;
    GRANT EXECUTE ON FUNCTION public._notify_offer_advisor(uuid, text, text, text, uuid[]) TO service_role;
    GRANT EXECUTE ON FUNCTION public._offer_requirement_ready(uuid, uuid) TO service_role;
    GRANT EXECUTE ON FUNCTION public._apply_offer_response(uuid, public."OfferActorRole", text, numeric, uuid, uuid, uuid) TO service_role;
    GRANT EXECUTE ON FUNCTION public.draft_offer(uuid, uuid, numeric, integer, date, integer, text, boolean, date) TO service_role;
    GRANT EXECUTE ON FUNCTION public.confirm_offer_draft(uuid) TO service_role;
    GRANT EXECUTE ON FUNCTION public.submit_offer_on_behalf(uuid, uuid, numeric, integer, date, text, integer, text, boolean, date, text) TO service_role;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.draft_offer(uuid, uuid, numeric, integer, date, integer, text, boolean, date) TO authenticated;
    GRANT EXECUTE ON FUNCTION public.confirm_offer_draft(uuid) TO authenticated;
    GRANT EXECUTE ON FUNCTION public.submit_offer_on_behalf(uuid, uuid, numeric, integer, date, text, integer, text, boolean, date, text) TO authenticated;
    REVOKE ALL ON FUNCTION public._offer_legacy_status(public."OfferStatusV2", timestamptz, public."OfferCloseReason") FROM authenticated;
    REVOKE ALL ON FUNCTION public._offer_party(uuid, uuid) FROM authenticated;
    REVOKE ALL ON FUNCTION public._check_offer_terms(numeric, numeric, integer, date, date) FROM authenticated;
    REVOKE ALL ON FUNCTION public._notify_offer_advisor(uuid, text, text, text, uuid[]) FROM authenticated;
    REVOKE ALL ON FUNCTION public._offer_requirement_ready(uuid, uuid) FROM authenticated;
    REVOKE ALL ON FUNCTION public._apply_offer_response(uuid, public."OfferActorRole", text, numeric, uuid, uuid, uuid) FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public._offer_legacy_status(public."OfferStatusV2", timestamptz, public."OfferCloseReason") FROM anon;
    REVOKE ALL ON FUNCTION public._offer_party(uuid, uuid) FROM anon;
    REVOKE ALL ON FUNCTION public._check_offer_terms(numeric, numeric, integer, date, date) FROM anon;
    REVOKE ALL ON FUNCTION public._notify_offer_advisor(uuid, text, text, text, uuid[]) FROM anon;
    REVOKE ALL ON FUNCTION public._offer_requirement_ready(uuid, uuid) FROM anon;
    REVOKE ALL ON FUNCTION public._apply_offer_response(uuid, public."OfferActorRole", text, numeric, uuid, uuid, uuid) FROM anon;
    REVOKE ALL ON FUNCTION public.draft_offer(uuid, uuid, numeric, integer, date, integer, text, boolean, date) FROM anon;
    REVOKE ALL ON FUNCTION public.confirm_offer_draft(uuid) FROM anon;
    REVOKE ALL ON FUNCTION public.submit_offer_on_behalf(uuid, uuid, numeric, integer, date, text, integer, text, boolean, date, text) FROM anon;
  END IF;
END
$$;

DO $$
BEGIN
  IF to_regproc('public._apply_offer_response') IS NULL OR to_regproc('public.draft_offer') IS NULL
     OR to_regproc('public.confirm_offer_draft') IS NULL THEN
    RAISE EXCEPTION 'phase 2.7: expected the offer core, draft_offer and confirm_offer_draft';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.proname = 'submit_offer_on_behalf'
                AND pg_get_function_identity_arguments(p.oid) LIKE 'p_lead_id%') THEN
    RAISE EXCEPTION 'phase 2.7: the p_lead_id submit_offer_on_behalf should be gone';
  END IF;
END
$$;
