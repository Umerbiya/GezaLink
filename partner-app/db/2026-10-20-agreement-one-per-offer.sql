-- ============================================================================
-- One Agreement per offer (docs/oct_19/implementation_plan.md P2.2; mirrors Prisma
-- migration 20261020100000_agreement_one_per_offer).
--
-- Re-emits save_agreement_draft in full. Changes against 2026-10-19-drop-mobile-1-1-compat:
--   * After the capturer gate, creating a draft for an offer that already has an
--     Agreement raises the NEW code `agreement_exists` (the existing id is in DETAIL).
--     Two capturers racing are caught by UNIQUE (offer_id) and get the same code.
--   * showing_request_id is no longer written (deprecated; the offer is the only link).
-- The schema half (UNIQUE offer_id, composite FK to offers) lives in the Prisma
-- migration only: it is DDL, not a function body.
-- ============================================================================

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
      -- Never regress status: a later sync of an earlier draft edit must not undo
      -- tenant_signed / owner_signed / photo_uploaded already recorded.
      status = CASE WHEN v_filled AND status = 'draft' THEN 'filled'::public."AgreementStatus" ELSE status END,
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
