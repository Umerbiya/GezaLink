-- Oct-19 plan P4.3: agreement capture in one sitting, and a shorter close (audit E5).
--
-- 1. capture_signed_agreement(...) runs the whole paper capture in ONE transaction by
--    composing the existing step functions, so every guard, every agreement_events row
--    and the 72 h reserve are exactly what the step-wise path produces:
--      save_agreement_draft            -> 'drafted' (+ 'filled', 'contact_exchanged')
--      _mark_agreement_signed tenant   -> 'tenant_signed', takes the reserve (_open_reservation)
--      _mark_agreement_signed owner    -> 'owner_signed'
--      _register_agreement_photo       -> 'photo_uploaded', binds the code ('code_bound')
--    It resumes: a draft that is already `filled` / `tenant_signed` / `owner_signed` (the
--    step-wise path, or a retry after a dropped connection) continues from where it is,
--    and a finished one returns unchanged. Same capturer gate as the steps (the function
--    never checks roles itself).
--
-- 2. close_broker_deal_v2: the agreement code is bound to the paper when the photo is
--    registered, so re-typing the serial at close adds nothing when the same person
--    captured the paper and is the designated closer. The serial may then be omitted. For
--    anyone else (another closer, a support close by a super_admin) it stays required and
--    a missing one raises the new code `code_not_entered`.

CREATE OR REPLACE FUNCTION public.capture_signed_agreement(
  p_offer_id        uuid,
  p_client_draft_id text,
  p_payload         jsonb,
  p_photo_key       text,
  p_file_hash       text,
  p_code_serial     text
) RETURNS jsonb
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
$function$;

DO $$
DECLARE
  f text := 'public.capture_signed_agreement(uuid,text,jsonb,text,text,text)';
  r text;
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  IF has_owner THEN EXECUTE format('ALTER FUNCTION %s OWNER TO gezalink_owner', f); END IF;
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', f);
  END IF;
  FOREACH r IN ARRAY ARRAY['authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', f, r); END IF;
  END LOOP;
END
$$;

-- close_broker_deal_v2: the serial is optional when the capturer is the closer.
DO $$
DECLARE
  v_def text;
BEGIN
  v_def := pg_get_functiondef('public.close_broker_deal_v2(uuid,jsonb)'::regprocedure);

  IF position($a$
     OR v_code_serial IS NULL THEN$a$ IN v_def) = 0 THEN
    RAISE EXCEPTION 'serial check in close_broker_deal_v2 not found; migration needs updating';
  END IF;
  v_def := replace(v_def, $a$
     OR v_code_serial IS NULL THEN$a$, ' THEN');

  IF position($a$  -- The entered serial must be a live code before it is compared with anything.$a$ IN v_def) = 0 THEN
    RAISE EXCEPTION 'entered-serial block in close_broker_deal_v2 not found; migration needs updating';
  END IF;
  v_def := replace(v_def,
$a$  -- The entered serial must be a live code before it is compared with anything.$a$,
$b$  -- P4.3: when ONE person captured the paper (so the code was bound by them at photo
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

  -- The entered serial must be a live code before it is compared with anything.$b$);
  EXECUTE v_def;
END
$$;
