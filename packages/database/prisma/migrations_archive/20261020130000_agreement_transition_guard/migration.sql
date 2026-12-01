-- Oct-19 plan P2.1, part 3 of 3 (docs/oct_19/implementation_plan.md): transition guards for
-- AGREEMENT (agreements.status) and AGREEMENT CODE (agreement_codes.status). Builds on
-- 20261020110000_listing_transition_guard; both entities ship in LOG mode.
--
-- Edges (the paper lifecycle is strictly linear in the SQL, so these are exact, not permissive):
--   agreement       draft -> filled -> tenant_signed -> owner_signed -> photo_uploaded -> verified
--   agreement_code  issued -> allocated_to_actor | voided
--                   allocated_to_actor -> bound_to_agreement | voided
--                   bound_to_agreement -> consumed_on_deal
--                   (consumed_on_deal and voided are terminal; a bound code cannot be voided,
--                   by agreement-codes.ts, and the guard now agrees.)
--
-- Writers routed through the new _transition_agreement / _transition_agreement_code:
--   _mark_agreement_signed (filled -> tenant_signed -> owner_signed), _register_agreement_photo,
--   save_agreement_draft (draft -> filled on a re-save), _bind_agreement_code,
--   close_broker_deal_v2 (code consumed). TS: finance.ts (agreement verified) and
--   agreement-codes.ts (allocate, void). Inserts are not guarded.
--
-- Mobile-facing RPCs re-emitted (save_agreement_draft, close_broker_deal_v2; the rest are
-- internal helpers) are mirrored in partner-app/db/2026-10-20-agreement-transition-guard.sql.

INSERT INTO "public"."workflow_transitions" ("entity", "from_status", "to_status") VALUES
    ('agreement', 'draft',          'filled'),
    ('agreement', 'filled',         'tenant_signed'),
    ('agreement', 'tenant_signed',  'owner_signed'),
    ('agreement', 'owner_signed',   'photo_uploaded'),
    ('agreement', 'photo_uploaded', 'verified'),
    ('agreement_code', 'issued',             'allocated_to_actor'),
    ('agreement_code', 'issued',             'voided'),
    ('agreement_code', 'allocated_to_actor', 'bound_to_agreement'),
    ('agreement_code', 'allocated_to_actor', 'voided'),
    ('agreement_code', 'bound_to_agreement', 'consumed_on_deal');

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM public.workflow_transitions WHERE entity IN ('agreement', 'agreement_code') LOOP
    IF r.entity = 'agreement' THEN
      PERFORM r.from_status::public."AgreementStatus", r.to_status::public."AgreementStatus";
    ELSE
      PERFORM r.from_status::public."AgreementCodeStatus", r.to_status::public."AgreementCodeStatus";
    END IF;
  END LOOP;
END
$$;

INSERT INTO "public"."workflow_guard_mode" ("entity", "mode") VALUES ('agreement', 'log'), ('agreement_code', 'log');

CREATE FUNCTION public._transition_agreement(
  p_id   uuid,
  p_to   "AgreementStatus",
  p_from "AgreementStatus" DEFAULT NULL
)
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
$function$;

CREATE FUNCTION public._transition_agreement_code(
  p_id   uuid,
  p_to   "AgreementCodeStatus",
  p_from "AgreementCodeStatus" DEFAULT NULL
)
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
$function$;

CREATE TRIGGER "trg_agreement_transition_guard"
    BEFORE UPDATE OF "status" ON "public"."agreements"
    FOR EACH ROW WHEN (OLD."status" IS DISTINCT FROM NEW."status")
    EXECUTE FUNCTION public.fn_guard_status_transition('agreement', 'status');

CREATE TRIGGER "trg_agreement_code_transition_guard"
    BEFORE UPDATE OF "status" ON "public"."agreement_codes"
    FOR EACH ROW WHEN (OLD."status" IS DISTINCT FROM NEW."status")
    EXECUTE FUNCTION public.fn_guard_status_transition('agreement_code', 'status');

DO $$
DECLARE
  f regprocedure;
  r text;
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname IN ('_transition_agreement', '_transition_agreement_code')
  LOOP
    IF has_owner THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO gezalink_owner', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', f, r);
      END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    END IF;
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- Writers routed through the new functions (full bodies; owner and grants kept)
-- ---------------------------------------------------------------------------

-- _mark_agreement_signed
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
        UPDATE public.listings
           SET reserved_at = p_occurred_at,
               reserved_deadline_at = p_occurred_at + interval '72 hours',
               reservation_extension_used = false,
               updated_at = now()
         WHERE id = v_agreement.listing_id;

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
$function$;

-- _register_agreement_photo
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
$function$;

-- _bind_agreement_code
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
$function$;

-- close_broker_deal_v2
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
     OR v_pay_channel IS NULL OR v_pay_ref IS NULL OR (p_payload->>'contract_type') IS NULL
     OR v_code_serial IS NULL THEN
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
      listing_id, closing_subcity_admin_id, lease_start, lease_end, renewal_due_at)
    VALUES (
      v_listing.id,
      (SELECT sa.id FROM public.subcity_admin_profiles sa WHERE sa.id = b),
      v_lease_start, v_lease_end, v_lease_end - interval '60 days');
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
     WHERE assigned_city_id = v_city_id AND assignment_status = 'active'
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
$function$;

-- save_agreement_draft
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
$function$;
