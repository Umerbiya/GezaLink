-- Offers and negotiation, broker side
-- (Phase 2.7 of docs/new/implementation_plan/stage-2.md; mirrors Prisma migration
-- 20261003150000_workflow_offers).
--
-- The PARTNER-CALLABLE half only. These call service_role-only core functions the Prisma
-- migration creates (`_apply_offer_response`, `_offer_party`, `_offer_requirement_ready`,
-- `_check_offer_terms`, `_notify_offer_advisor`) and read the `status_v2` column, so apply
-- the Prisma migration first. Idempotent, no backfill.
--
-- SIGNATURES UNCHANGED. Offers are keyed by the CUSTOMER and tied to a requirement; the
-- offer's advisor is the requirement's current advisor (it follows a reassignment). Every
-- row the read RPCs return keeps its legacy `status` (derived from status_v2 + ghost_at,
-- until Stage 5.3) and gains `state` (v2), `close_reason`, `ghost`, `requirement_id` and
-- `advisor_phone`. `actor_role` stays 'tenant' | 'owner'.
--
--   * respond_offer / report_fall_through / get_offer_thread / get_offer_contact /
--       owner_list_offers — the same functions marketplace-app mirrors (one database).
--       A premium broker is the property side of an offer on their listing.
begin;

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

commit;
