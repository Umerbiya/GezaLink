-- ============================================================================
-- Deal close lives once, in SQL (docs/oct_19/implementation_plan.md P1.3).
--
-- Before this, a deal was closed by two implementations that had drifted:
--   * close_broker_deal_v2 (partner-app): premium broker only; never set the
--     FOMO expires_at, never checked the listing was closeable, never created
--     a lease, and linked finance to the dead /dashboard/pending-deals route.
--   * packages/api/src/transactions.ts#closeListingDeal (portal, ~350 lines of
--     TS): its own closer cascade, and a lease insert that violated
--     fk_lease_closing_subcity_admin for any closer without a SubCity Admin
--     profile (audit E3).
--
-- This function is now the only implementation. The portal calls it as the
-- signed-in user through packages/api/src/rpc.ts, exactly as partner-app does
-- through apps/api. Same signature, so existing grants are kept.
--
-- Behaviour, in order:
--   1. Caller must be active and be the listing's designated closer
--      (_designated_closer: Premium Broker -> SubCity Admin -> City Admin), or a
--      super_admin closing for support (accepted 2026-10-08, Phase 6.2 F2).
--   2. Offer accepted and not backup-queued; listing not deleted and in
--      active / under_offer / reserved (listing_not_closeable); one deal per offer.
--   3. Agreement for this offer at photo_uploaded, with the entered serial equal
--      to its bound code; the code is consumed.
--   4. Commission rule effective at closed_at is frozen (split must sum to 1).
--   5. Listing -> rented | sold, public, with the FOMO expiry from
--      system_configuration.fomo_duration_days.
--   6. Optional: documents, a completed showing on this listing, and for rentals
--      a lease (lease_start < lease_end). closing_subcity_admin_id is set only
--      when the closer has a SubCity Admin profile.
--   7. Tenant confirmation is required only when a premium broker closes (no
--      staff witness), as the portal path already did.
--
-- New error codes (all bare snake_case, none renamed): listing_not_closeable,
-- commission_split_invalid, showing_not_found. Existing codes are unchanged.
-- ============================================================================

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

  UPDATE public.agreement_codes
     SET status = 'consumed_on_deal', consumed_at = now()
   WHERE id = v_bound_id;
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
  UPDATE public.listings
     SET status = v_new_status, is_public = true,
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
