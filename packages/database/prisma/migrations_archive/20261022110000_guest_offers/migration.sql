-- Oct-19 plan P3.3: offers for phone-only customers (audit D1).
--
-- Business rules (approved 2026-10-21):
--   1. An OTP the customer reads back over the phone is proof of consent for drafting an offer.
--   2. The guest's equivalent of confirm_offer_draft is a one-time token page reached by SMS link.
--   3. Only advisor (own requirement), intake_agent (own city), city_admin (own city) and
--      super_admin may trigger the OTP or draft for a guest. Brokers, SubCity Admins and finance
--      are refused.
--
-- Flow (the secrets never reach the staff member's client):
--   _store_customer_phone_otp   service_role   TS generates the code, SQL stores salt+hash, TS SMSes the customer
--   verify_customer_phone_otp   authenticated  staff types what the customer read back; marks the phone verified
--   draft_offer_for_guest       authenticated  needs a fresh verified OTP (else customer_phone_unverified)
--   _issue_offer_guest_token    service_role   TS generates the token, SQL stores its hash, TS SMSes the link
--   get_guest_offer_for_token / confirm_guest_offer   service_role   the public confirm page
-- Every step is written to on_behalf_actions (guest_phone_verify / guest_offer_draft /
-- guest_offer_confirm). Contact exchange is untouched: get_offer_contact still needs an accepted
-- offer, and the anti-leakage moment is still the agreement reaching `filled`.
--
-- New error codes (bare snake_case; customer_not_registered is kept for the registered-customer
-- draft_offer / submit_offer_on_behalf): customer_phone_unverified, customer_has_no_phone,
-- customer_registered, otp_rate_limited, guest_token_invalid.
-- A wrong / expired / exhausted OTP is a RESULT (verified=false, reason), not an exception, so the
-- attempt counter survives the call.

CREATE TABLE public.customer_phone_otps (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id     uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  requirement_id  uuid NOT NULL REFERENCES public.property_requirements(id) ON DELETE CASCADE,
  contact_id      uuid NOT NULL REFERENCES public.customer_contacts(id) ON DELETE CASCADE,
  issued_by_id    uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  code_salt       text NOT NULL,
  code_hash       text NOT NULL,
  attempts        integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  consumed_at     timestamptz
);
CREATE INDEX customer_phone_otps_lookup_idx ON public.customer_phone_otps (customer_id, requirement_id, created_at DESC);

CREATE TABLE public.offer_guest_tokens (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id       uuid NOT NULL REFERENCES public.offers(id) ON DELETE CASCADE,
  token_hash     text NOT NULL UNIQUE,
  phone          text NOT NULL,
  created_by_id  uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  used_at        timestamptz
);
CREATE INDEX offer_guest_tokens_offer_idx ON public.offer_guest_tokens (offer_id);

ALTER TABLE public.customer_phone_otps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offer_guest_tokens ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner') THEN
    ALTER TABLE public.customer_phone_otps OWNER TO gezalink_owner;
    ALTER TABLE public.offer_guest_tokens OWNER TO gezalink_owner;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.customer_phone_otps, public.offer_guest_tokens FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.customer_phone_otps, public.offer_guest_tokens FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT ALL ON public.customer_phone_otps, public.offer_guest_tokens TO service_role;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- Who may act for a guest on a requirement.
-- ---------------------------------------------------------------------------
CREATE FUNCTION public._guest_offer_authority(p_uid uuid, p_requirement uuid)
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
$function$;

CREATE FUNCTION public._guest_hash(p_value text, p_salt text DEFAULT '')
RETURNS text
LANGUAGE sql IMMUTABLE
AS $$ SELECT encode(sha256(convert_to(p_salt || ':' || p_value, 'UTF8')), 'hex') $$;

-- ---------------------------------------------------------------------------
-- 1. Store an OTP (service_role). The TypeScript action generated `p_code`, checked the caller's
--    matrix cell, and sends the SMS; the code is never returned or readable afterwards.
-- ---------------------------------------------------------------------------
CREATE FUNCTION public._store_customer_phone_otp(p_requirement uuid, p_actor uuid, p_code text)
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
$function$;

-- ---------------------------------------------------------------------------
-- 2. The staff member types what the customer read back.
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.verify_customer_phone_otp(p_requirement_id uuid, p_code text)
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
$function$;

-- ---------------------------------------------------------------------------
-- 3. Draft an offer for a customer with no app account.
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.draft_offer_for_guest(
  p_requirement_id uuid, p_listing_id uuid, p_amount numeric, p_occupant_count integer,
  p_move_in_date date, p_verbal_consent text,
  p_lease_duration_months integer DEFAULT NULL, p_occupant_type text DEFAULT NULL,
  p_has_pets boolean DEFAULT false, p_move_in_end date DEFAULT NULL, p_call_reference text DEFAULT NULL)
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
   WHERE l.id = p_listing_id AND l.is_public = true AND l.status IN ('active', 'under_offer') AND l.deleted_at IS NULL;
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
$function$;

-- ---------------------------------------------------------------------------
-- 4. Issue the confirmation token (service_role; TS generated it and sends the link).
-- ---------------------------------------------------------------------------
CREATE FUNCTION public._issue_offer_guest_token(p_offer uuid, p_actor uuid, p_token text)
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
$function$;

-- ---------------------------------------------------------------------------
-- 5. The public confirm page: read, then confirm. One error for every bad token.
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.get_guest_offer_for_token(p_token text)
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
$function$;

CREATE FUNCTION public.confirm_guest_offer(p_token text)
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
$function$;

-- ---------------------------------------------------------------------------
-- Grants: the two staff-facing functions are authenticated; everything else is service_role only.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  f text;
  r text;
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
  internal text[] := ARRAY[
    'public._guest_offer_authority(uuid,uuid)', 'public._guest_hash(text,text)',
    'public._store_customer_phone_otp(uuid,uuid,text)', 'public._issue_offer_guest_token(uuid,uuid,text)',
    'public.get_guest_offer_for_token(text)', 'public.confirm_guest_offer(text)'];
  staff text[] := ARRAY[
    'public.verify_customer_phone_otp(uuid,text)',
    'public.draft_offer_for_guest(uuid,uuid,numeric,integer,date,text,integer,text,boolean,date,text)'];
BEGIN
  FOREACH f IN ARRAY internal || staff LOOP
    IF has_owner THEN EXECUTE format('ALTER FUNCTION %s OWNER TO gezalink_owner', f); END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', f, r); END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    FOREACH f IN ARRAY staff LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f); END LOOP;
  END IF;
END
$$;
