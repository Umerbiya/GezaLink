-- Hand-run log mirror of migrations 20261023100000..20261023130000 (Oct-19 plan P4.3, P4.4/P4.5, P4.7).
-- Run the four sections as separate transactions: 20261023120000 adds enum values that 20261023130000 and resolveDispute use.

-- ===== 20261023100000_capture_signed_agreement =====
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

-- ===== 20261023110000_system_settings_and_variance =====
-- Oct-19 plan P4.4 + P4.5.
--
-- P4.5 (audit F4 / §3.6): operating constants that were buried in code become columns of the
-- append-only system_configuration, each defaulting to today's value, and are read in SQL through
-- one helper, `_cfg(key)`, and in TypeScript through `getSystemSettings()`.
--   offer_reminder_hours 12     offer SMS reminder (cron/offer-expiry.ts)
--   offer_ghost_hours 48        offer goes quiet -> ghost
--   ghost_exit_calls 3          logged calls that expire a ghost offer
--   ghost_exit_days 5           days in ghost that expire it
--   offer_counter_cap 10        counter-offer rounds           (_apply_offer_response)
--   reserve_ttl_hours 72        hard-reserve window            (_open_reservation, extension)
--   lease_renewal_lead_days 60  renewal reminder lead          (close_broker_deal_v2, resubmit_broker_deal)
--   requirement_budget_band_pct 20  +- band of an auto requirement (_find_or_create_requirement)
--   variance_tolerance_pct 2    P4.4: allowed gap, paper amount vs closing price
-- company_commission_percentage is dropped: it set the rate of a bypass dispute's frozen amount
-- only, while every real commission comes from commission_rules. flagBypass now reads the rule.
--
-- P4.4 (audit E6): the gap between the agreement's agreed_amount and the deal's closing_price is
-- stored on the deal (agreed_amount_variance_pct, positive = closed above the paper) by a trigger,
-- so close, resubmit and any future writer share one computation. verifyDeal refuses when
-- |variance| exceeds variance_tolerance_pct and no supervisor approval exists
-- (`variance_approval_required`, in TypeScript).

ALTER TABLE public.system_configuration
  ADD COLUMN offer_reminder_hours        integer       NOT NULL DEFAULT 12,
  ADD COLUMN offer_ghost_hours           integer       NOT NULL DEFAULT 48,
  ADD COLUMN ghost_exit_calls            integer       NOT NULL DEFAULT 3,
  ADD COLUMN ghost_exit_days             integer       NOT NULL DEFAULT 5,
  ADD COLUMN offer_counter_cap           integer       NOT NULL DEFAULT 10,
  ADD COLUMN reserve_ttl_hours           integer       NOT NULL DEFAULT 72,
  ADD COLUMN lease_renewal_lead_days     integer       NOT NULL DEFAULT 60,
  ADD COLUMN requirement_budget_band_pct integer       NOT NULL DEFAULT 20,
  ADD COLUMN variance_tolerance_pct      numeric(5,2)  NOT NULL DEFAULT 2.00;

ALTER TABLE public.system_configuration
  ADD CONSTRAINT ck_sysconfig_offer_hours CHECK (offer_reminder_hours > 0 AND offer_ghost_hours > offer_reminder_hours),
  ADD CONSTRAINT ck_sysconfig_ghost_exit CHECK (ghost_exit_calls > 0 AND ghost_exit_days > 0),
  ADD CONSTRAINT ck_sysconfig_counter_cap CHECK (offer_counter_cap BETWEEN 1 AND 50),
  ADD CONSTRAINT ck_sysconfig_reserve_ttl CHECK (reserve_ttl_hours BETWEEN 1 AND 720),
  ADD CONSTRAINT ck_sysconfig_lease_lead CHECK (lease_renewal_lead_days BETWEEN 1 AND 365),
  ADD CONSTRAINT ck_sysconfig_budget_band CHECK (requirement_budget_band_pct BETWEEN 1 AND 90),
  ADD CONSTRAINT ck_sysconfig_variance_tol CHECK (variance_tolerance_pct >= 0 AND variance_tolerance_pct <= 100);

ALTER TABLE public.system_configuration DROP COLUMN company_commission_percentage;

-- ---------------------------------------------------------------------------
-- _cfg(key): the current value of one numeric setting. Unknown keys raise; an empty table
-- (a fresh database before the first config row) falls back to the defaults above.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._cfg(p_key text) RETURNS numeric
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
$function$;

-- Internal helper: no client may call it (the definer functions that use it run as the owner).
DO $$
DECLARE
  f text := 'public._cfg(text)';
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
  r text;
BEGIN
  IF has_owner THEN EXECUTE format('ALTER FUNCTION %s OWNER TO gezalink_owner', f); END IF;
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', f, r); END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- Functions that read the settings. Each is patched from its current definition, and aborts if
-- the text it expects is not there (so a drifted definition is noticed, not silently skipped).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION pg_temp._patch_fn(p_sig regprocedure, p_from text, p_to text) RETURNS void
 LANGUAGE plpgsql AS $$
DECLARE v_def text;
BEGIN
  v_def := pg_get_functiondef(p_sig);
  IF position(p_from IN v_def) = 0 THEN
    RAISE EXCEPTION 'expected text not found in %: %', p_sig, p_from;
  END IF;
  EXECUTE replace(v_def, p_from, p_to);
END
$$;

SELECT pg_temp._patch_fn('public._open_reservation(uuid,uuid,timestamptz)',
  $a$p_reserved_at + interval '72 hours'$a$,
  $b$p_reserved_at + make_interval(hours => public._cfg('reserve_ttl_hours')::int)$b$);

SELECT pg_temp._patch_fn('public._apply_offer_response(uuid,"OfferActorRole",text,numeric,uuid,uuid,uuid)',
  $a$v_max_rounds   constant integer := 10;$a$,
  $b$v_max_rounds   constant integer := public._cfg('offer_counter_cap')::int;$b$);

SELECT pg_temp._patch_fn('public._find_or_create_requirement(uuid,uuid,"InquiryChannel",uuid)',
  $a$round(v_listing.price * 0.8, 2), round(v_listing.price * 1.2, 2)$a$,
  $b$round(v_listing.price * (1 - public._cfg('requirement_budget_band_pct') / 100), 2),
            round(v_listing.price * (1 + public._cfg('requirement_budget_band_pct') / 100), 2)$b$);

SELECT pg_temp._patch_fn('public.close_broker_deal_v2(uuid,jsonb)',
  $a$v_lease_end - interval '60 days'$a$,
  $b$v_lease_end - make_interval(days => public._cfg('lease_renewal_lead_days')::int)$b$);

SELECT pg_temp._patch_fn('public.resubmit_broker_deal(uuid,jsonb)',
  $a$interval '60 days'$a$,
  $b$make_interval(days => public._cfg('lease_renewal_lead_days')::int)$b$);

-- ---------------------------------------------------------------------------
-- P4.4: the paper-vs-closing variance, computed in one place.
-- ---------------------------------------------------------------------------
ALTER TABLE public.listing_transactions
  ADD COLUMN agreed_amount_variance_pct numeric(8,2);

CREATE OR REPLACE FUNCTION public._deal_agreed_variance(p_offer uuid, p_closing numeric) RETURNS numeric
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
$function$;

CREATE OR REPLACE FUNCTION public._trg_deal_agreed_variance() RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.agreed_amount_variance_pct := public._deal_agreed_variance(NEW.offer_id, NEW.closing_price);
  RETURN NEW;
END
$function$;

CREATE TRIGGER trg_deal_agreed_variance
  BEFORE INSERT OR UPDATE OF closing_price ON public.listing_transactions
  FOR EACH ROW EXECUTE FUNCTION public._trg_deal_agreed_variance();

-- Existing deals: fill the new column from their agreement (the column only; no other trigger fires).
UPDATE public.listing_transactions t
   SET agreed_amount_variance_pct = public._deal_agreed_variance(t.offer_id, t.closing_price)
 WHERE t.offer_id IS NOT NULL;

-- Internal helpers, like _cfg: not callable by clients.
DO $$
DECLARE
  f text;
  r text;
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  FOREACH f IN ARRAY ARRAY['public._deal_agreed_variance(uuid,numeric)', 'public._trg_deal_agreed_variance()'] LOOP
    IF has_owner THEN EXECUTE format('ALTER FUNCTION %s OWNER TO gezalink_owner', f); END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', f, r); END IF;
    END LOOP;
  END LOOP;
END
$$;

-- ===== 20261023120000_dispute_resolution_values =====
-- Oct-19 plan P4.7, part 1 of 2: the resolutions a deal or payout dispute can end in.
-- Kept in its own migration because a value added with ALTER TYPE ... ADD VALUE cannot be used
-- until the adding transaction commits (20261023130000 and resolveDispute use them).
--   no_action        a deal dispute reviewed with no money involved
--   payout_released  the hold on a payout is lifted and the payout may proceed
--   payout_rejected  the hold is lifted and the payout is rejected
ALTER TYPE "public"."DisputeResolution" ADD VALUE IF NOT EXISTS 'no_action';
ALTER TYPE "public"."DisputeResolution" ADD VALUE IF NOT EXISTS 'payout_released';
ALTER TYPE "public"."DisputeResolution" ADD VALUE IF NOT EXISTS 'payout_rejected';

-- ===== 20261023130000_dispute_subjects =====
-- Oct-19 plan P4.7 (audit G3): a dispute can be about a showing, a deal or a payout.
--
-- Before: disputes were keyed to showing_request_id only, with a mandatory frozen_amount, so a
-- disagreement about a deal's commission or a broker's payout had nowhere to live.
-- After: subject_type + subject_id name the object; showing_request_id stays for showing disputes
-- (and for existing rows) and is NULL for the others. frozen_amount is optional: showing (bypass)
-- and payout disputes freeze money (a dispute_hold ledger entry); deal disputes freeze nothing.
-- A payout under an open dispute cannot be approved, submitted or settled (trigger below, so no
-- writer can skip it); rejecting it is still allowed.
--
-- raise_dispute is the one writer for deal and payout disputes (showing disputes are still raised
-- by the bypass flag). Who may raise: super_admin, the city's admin and finance, and the payee
-- (the payout's payee; for a deal, its closer).

CREATE TYPE "public"."DisputeSubjectType" AS ENUM ('showing', 'deal', 'payout');

ALTER TABLE public.disputes
  ADD COLUMN subject_type "public"."DisputeSubjectType" NOT NULL DEFAULT 'showing',
  ADD COLUMN subject_id   uuid,
  ADD COLUMN city_id      uuid REFERENCES public.cities(id) ON DELETE SET NULL,
  ADD COLUMN raised_by_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

UPDATE public.disputes d
   SET subject_id = d.showing_request_id,
       city_id = (SELECT sc.city_id FROM public.showing_requests s
                    JOIN public.listings l ON l.id = s.listing_id
                    JOIN public.sub_cities sc ON sc.id = l.sub_city_id
                   WHERE s.id = d.showing_request_id);

ALTER TABLE public.disputes
  ALTER COLUMN subject_id SET NOT NULL,
  ALTER COLUMN showing_request_id DROP NOT NULL,
  ALTER COLUMN frozen_amount DROP NOT NULL,
  ADD CONSTRAINT ck_dispute_subject CHECK (
    (subject_type = 'showing' AND showing_request_id IS NOT NULL AND subject_id = showing_request_id)
    OR (subject_type <> 'showing' AND showing_request_id IS NULL)),
  ADD CONSTRAINT ck_dispute_frozen CHECK (
    (subject_type = 'showing' AND frozen_amount IS NOT NULL)
    OR (subject_type = 'payout' AND frozen_amount IS NOT NULL)
    OR (subject_type = 'deal' AND frozen_amount IS NULL));

-- One open dispute per object.
CREATE UNIQUE INDEX uq_dispute_open_subject ON public.disputes (subject_type, subject_id) WHERE status = 'pending';
CREATE INDEX disputes_city_id_idx ON public.disputes (city_id);

-- A payout in dispute cannot move forward (reject stays possible).
CREATE OR REPLACE FUNCTION public._trg_payout_dispute_hold() RETURNS trigger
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
$function$;

CREATE TRIGGER trg_payout_dispute_hold
  BEFORE UPDATE OF status ON public.payout_requests
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public._trg_payout_dispute_hold();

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
$function$;

DO $$
DECLARE
  f text;
  r text;
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  FOREACH f IN ARRAY ARRAY['public.raise_dispute(text,uuid,text)', 'public._trg_payout_dispute_hold()'] LOOP
    IF has_owner THEN EXECUTE format('ALTER FUNCTION %s OWNER TO gezalink_owner', f); END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', f); END IF;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.raise_dispute(text,uuid,text) TO %I', r);
    END IF;
  END LOOP;
END
$$;
