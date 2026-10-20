-- Oct-19 plan P3.1: a deal finance cannot verify goes back to the closer for correction, or is
-- abandoned. Before this a rejected deal was a dead end (audit F1): offer_id is UNIQUE so a
-- re-close raised deal_exists, and the listing stayed rented/sold, the code consumed and the
-- offer accepted. The only way out was a database edit.
--
-- States (DealVerificationStatus values were added in 20261021100000):
--   pending_financial_verification -> verified | correction_requested
--   correction_requested           -> pending_financial_verification (resubmit) | abandoned
-- 'rejected' stays in the enum for history but has no edges any more; existing rejected deals
-- are moved to correction_requested below so their closers can act on them.
--
-- Decision recorded (plan P3.1 step 5, F2): the listing still becomes rented/sold AT CLOSE, not
-- at verification. A `closing` hold status would touch every discoverability filter in four
-- apps. Abandonment is therefore an explicit reversal (rented|sold -> active) done inside
-- abandon_deal, and the fomo-closeout cron no longer closes a listing whose deal is awaiting
-- verification or correction (so the reversal stays possible).
--
-- New SQL: resubmit_broker_deal(p_deal_id, p_payload), abandon_deal(p_deal_id, p_reason).
-- New error codes (bare snake_case, none renamed): deal_not_correctable, reason_required.

-- ---------------------------------------------------------------------------
-- Edges
-- ---------------------------------------------------------------------------
DELETE FROM public.workflow_transitions
 WHERE entity = 'deal' AND from_status = 'pending_financial_verification' AND to_status = 'rejected';

INSERT INTO public.workflow_transitions (entity, from_status, to_status) VALUES
  ('deal', 'pending_financial_verification', 'correction_requested'),
  ('deal', 'correction_requested',            'pending_financial_verification'),
  ('deal', 'correction_requested',            'abandoned'),
  ('agreement_code', 'consumed_on_deal',      'voided');

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM public.workflow_transitions WHERE entity = 'deal' LOOP
    PERFORM r.from_status::public."DealVerificationStatus", r.to_status::public."DealVerificationStatus";
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- Columns: why, when and by whom
-- ---------------------------------------------------------------------------
ALTER TABLE public.listing_transactions
  ADD COLUMN correction_reason          text,
  ADD COLUMN correction_requested_at    timestamptz,
  ADD COLUMN correction_requested_by_id uuid,
  ADD COLUMN resubmitted_at             timestamptz,
  ADD COLUMN abandoned_at               timestamptz,
  ADD COLUMN abandoned_by_id            uuid,
  ADD COLUMN abandon_reason             text,
  ADD CONSTRAINT fk_txn_correction_requested_by FOREIGN KEY (correction_requested_by_id)
      REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL,
  ADD CONSTRAINT fk_txn_abandoned_by FOREIGN KEY (abandoned_by_id)
      REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;

-- closing_price stays immutable except while the deal is out for correction (resubmit only).
CREATE OR REPLACE FUNCTION public.fn_lock_transaction_financials()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF OLD.closing_price IS DISTINCT FROM NEW.closing_price
     AND OLD.verification_status IS DISTINCT FROM 'correction_requested' THEN
    RAISE EXCEPTION 'closing_price is immutable once a deal is closed';
  END IF;
  IF OLD.commission_rule_id IS NOT NULL AND OLD.commission_rule_id IS DISTINCT FROM NEW.commission_rule_id THEN
    RAISE EXCEPTION 'commission_rule_id is frozen once set';
  END IF;
  RETURN NEW;
END; $function$;

-- Deals already rejected become correctable (guard bypassed once, as the transition helpers do).
DO $$
BEGIN
  PERFORM set_config('gezalink.transition', 'deal', true);
  UPDATE public.listing_transactions
     SET verification_status = 'correction_requested',
         correction_requested_at = coalesce(correction_requested_at, now())
   WHERE verification_status = 'rejected';
  PERFORM set_config('gezalink.transition', '', true);
END
$$;

-- ---------------------------------------------------------------------------
-- resubmit_broker_deal: the closer fixes the correctable fields and resends the deal.
-- Payload keys are all optional (absent = keep): closing_price, payment_channel,
-- payment_account_id, payment_reference, buyer_name, buyer_phone, seller_name, seller_phone,
-- remarks, documents[], lease_start, lease_end.
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.resubmit_broker_deal(p_deal_id uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b              uuid := auth.uid();
  v_role         public."UserRole";
  v_t            record;
  v_listing      record;
  v_offer        record;
  v_rule         record;
  v_price_txt    text := nullif(btrim(p_payload->>'closing_price'), '');
  v_price        numeric;
  v_new_price    numeric;
  v_channel      text := nullif(p_payload->>'payment_channel', '');
  v_acct_txt     text := nullif(btrim(p_payload->>'payment_account_id'), '');
  v_acct_id      uuid;
  v_account      record;
  v_expected_kind text;
  v_lease_start  timestamptz;
  v_lease_end    timestamptz;
  v_doc          text;
  v_doc_type     public."LegalDocumentType";
  v_fin          record;
  v_old          jsonb;
  v_recipient    uuid;
  v_conf         public."TenantConfirmationStatus";
BEGIN
  IF b IS NULL OR NOT public._profile_active(b) THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = 'P0001';
  END IF;
  SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = b;

  SELECT * INTO v_t FROM public.listing_transactions t WHERE t.id = p_deal_id FOR UPDATE;
  IF v_t.id IS NULL THEN RAISE EXCEPTION 'deal_not_found' USING ERRCODE = 'P0002'; END IF;

  -- Same people who may close: the designated closer, the staff member who closed it (and was
  -- told to fix it), or a super_admin for support. Anyone else learns nothing about the deal.
  IF b IS DISTINCT FROM v_t.executed_by_id
     AND public._designated_closer(v_t.listing_id) IS DISTINCT FROM b
     AND v_role IS DISTINCT FROM 'super_admin' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0003';
  END IF;
  IF v_t.verification_status IS DISTINCT FROM 'correction_requested' THEN
    RAISE EXCEPTION 'deal_not_correctable' USING ERRCODE = 'P0001';
  END IF;

  SELECT o.id, o.customer_id, o.listing_id INTO v_offer FROM public.offers o WHERE o.id = v_t.offer_id;
  SELECT l.id, l.title, l.purpose, sc.city_id AS city_id INTO v_listing
    FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id WHERE l.id = v_t.listing_id;

  v_new_price := v_t.closing_price;
  IF v_price_txt IS NOT NULL THEN
    IF v_price_txt !~ '^[0-9]+(\.[0-9]{1,2})?$' THEN RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001'; END IF;
    v_price := v_price_txt::numeric;
    IF v_price <= 0 THEN RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001'; END IF;
    v_new_price := v_price;
  END IF;

  IF v_channel IS NOT NULL AND v_channel NOT IN (SELECT unnest(enum_range(NULL::public."PaymentChannel"))::text) THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  v_acct_id := v_t.payment_account_id;
  IF v_acct_txt IS NOT NULL THEN
    IF v_acct_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
    END IF;
    v_acct_id := v_acct_txt::uuid;
  END IF;
  IF v_acct_id IS NOT NULL AND (v_acct_txt IS NOT NULL OR v_channel IS NOT NULL) THEN
    v_expected_kind := CASE coalesce(v_channel, v_t.payment_channel::text)
                         WHEN 'bank_transfer' THEN 'bank' WHEN 'wallet' THEN 'wallet' ELSE NULL END;
    SELECT * INTO v_account FROM public.company_payment_accounts
     WHERE id = v_acct_id AND is_active = true AND city_id = v_listing.city_id;
    IF v_account.id IS NULL THEN RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001'; END IF;
    IF v_expected_kind IS NOT NULL AND v_account.kind::text <> v_expected_kind THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF nullif(btrim(p_payload->>'lease_start'), '') IS NOT NULL
     AND nullif(btrim(p_payload->>'lease_end'), '') IS NOT NULL THEN
    IF v_listing.purpose IS DISTINCT FROM 'rent' THEN RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001'; END IF;
    BEGIN
      v_lease_start := (p_payload->>'lease_start')::timestamptz;
      v_lease_end   := (p_payload->>'lease_end')::timestamptz;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
    END;
    IF v_lease_end <= v_lease_start THEN RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001'; END IF;
  END IF;

  -- The commission rule stays the one frozen at close; only the amount follows the price.
  SELECT * INTO v_rule FROM public.commission_rules WHERE id = v_t.commission_rule_id;

  v_old := jsonb_build_object(
    'closing_price', v_t.closing_price, 'total_commission', v_t.total_commission,
    'payment_channel', v_t.payment_channel, 'payment_account_id', v_t.payment_account_id,
    'payment_reference', v_t.payment_reference, 'buyer_name', v_t.buyer_name, 'buyer_phone', v_t.buyer_phone,
    'seller_name', v_t.seller_name, 'seller_phone', v_t.seller_phone, 'remarks', v_t.remarks,
    'tenant_confirmation_status', v_t.tenant_confirmation_status);

  -- Tenant confirmation is re-run when a confirmable amount changes: the customer confirmed
  -- (or mismatched) the OLD figure, so it goes back to pending and the variance approval, which
  -- was granted against the old figure, is cleared.
  v_conf := v_t.tenant_confirmation_status;
  IF v_t.tenant_confirmation_status <> 'not_required' AND v_new_price IS DISTINCT FROM v_t.closing_price THEN
    v_conf := 'pending';
  END IF;

  -- Fields first (the price trigger only allows the change while the deal is correction_requested),
  -- then the state change.
  UPDATE public.listing_transactions SET
      closing_price      = v_new_price,
      total_commission   = CASE WHEN v_rule.id IS NOT NULL THEN round(v_new_price * v_rule.total_commission_pct, 2)
                                ELSE total_commission END,
      payment_channel    = coalesce(v_channel::public."PaymentChannel", payment_channel),
      payment_account_id = v_acct_id,
      payment_reference  = coalesce(nullif(btrim(p_payload->>'payment_reference'), ''), payment_reference),
      buyer_name         = coalesce(nullif(btrim(p_payload->>'buyer_name'), ''), buyer_name),
      buyer_phone        = coalesce(nullif(btrim(p_payload->>'buyer_phone'), ''), buyer_phone),
      seller_name        = coalesce(nullif(btrim(p_payload->>'seller_name'), ''), seller_name),
      seller_phone       = coalesce(nullif(btrim(p_payload->>'seller_phone'), ''), seller_phone),
      remarks            = coalesce(nullif(p_payload->>'remarks', ''), remarks),
      tenant_confirmation_status = v_conf,
      tenant_confirmed_at     = CASE WHEN v_conf = 'pending' AND v_t.tenant_confirmation_status <> 'pending' THEN NULL ELSE tenant_confirmed_at END,
      variance_approved_by_id = CASE WHEN v_new_price IS DISTINCT FROM v_t.closing_price THEN NULL ELSE variance_approved_by_id END,
      variance_approved_at    = CASE WHEN v_new_price IS DISTINCT FROM v_t.closing_price THEN NULL ELSE variance_approved_at END,
      variance_approval_reason = CASE WHEN v_new_price IS DISTINCT FROM v_t.closing_price THEN NULL ELSE variance_approval_reason END,
      resubmitted_at     = now()
   WHERE id = p_deal_id;

  PERFORM public._transition_deal(p_deal_id, 'pending_financial_verification', 'correction_requested');

  v_doc_type := (CASE WHEN v_t.contract_type = 'sale' THEN 'title_deed' ELSE 'lease_agreement' END)::public."LegalDocumentType";
  IF jsonb_typeof(p_payload->'documents') = 'array' THEN
    FOR v_doc IN SELECT jsonb_array_elements_text(p_payload->'documents') LOOP
      INSERT INTO public.legal_documents (doc_type, listing_id, storage_url, uploaded_by_id)
      VALUES (v_doc_type, v_listing.id, v_doc, b);
    END LOOP;
  END IF;

  IF v_lease_start IS NOT NULL THEN
    UPDATE public.lease_contracts
       SET lease_start = v_lease_start, lease_end = v_lease_end,
           renewal_due_at = v_lease_end - interval '60 days', is_active = true,
           renewal_status = 'upcoming', renewal_notified_at = NULL, updated_at = now()
     WHERE transaction_id = p_deal_id;
    IF NOT FOUND THEN
      INSERT INTO public.lease_contracts (listing_id, transaction_id, customer_id, closed_by_id,
                                          lease_start, lease_end, renewal_due_at)
      VALUES (v_listing.id, p_deal_id, v_offer.customer_id, b, v_lease_start, v_lease_end,
              v_lease_end - interval '60 days');
    END IF;
  END IF;

  IF v_conf = 'pending' AND v_t.tenant_confirmation_status IS DISTINCT FROM 'pending' THEN
    v_recipient := (SELECT c.profile_id FROM public.customers c WHERE c.id = v_offer.customer_id);
    IF v_recipient IS NOT NULL THEN
      INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      VALUES (v_recipient, 'tenant_confirm_amount',
        jsonb_build_object('transaction_id', p_deal_id, 'listing_id', v_listing.id, 'amount', v_new_price),
        'Confirm your agreed amount',
        'The agreed amount for "' || v_listing.title || '" was corrected to ' || v_new_price::text || ' ETB. Please confirm it.',
        '/offers/' || v_offer.id::text);
    END IF;
  END IF;

  FOR v_fin IN
    SELECT id FROM public.city_finance_profiles
     WHERE assigned_city_id = v_listing.city_id AND public._staff_active(id, 'city_finance')
  LOOP
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_fin.id, 'deal_resubmitted',
      jsonb_build_object('transaction_id', p_deal_id),
      'Corrected deal awaiting verification',
      'A deal you sent back for correction (ETB ' || v_new_price::text || ') was resubmitted.',
      '/admin/finance/verifications');
  END LOOP;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('status_change', 'listing_transaction', p_deal_id, b, v_old,
    jsonb_build_object('verification_status', 'pending_financial_verification',
      'closing_price', v_new_price, 'total_commission',
      CASE WHEN v_rule.id IS NOT NULL THEN round(v_new_price * v_rule.total_commission_pct, 2) ELSE v_t.total_commission END,
      'payment_channel', coalesce(v_channel, v_t.payment_channel::text),
      'payment_account_id', v_acct_id, 'tenant_confirmation_status', v_conf,
      'lease_updated', v_lease_start IS NOT NULL),
    'Deal resubmitted after correction. Price: ETB ' || v_new_price::text);

  RETURN jsonb_build_object('transaction_id', p_deal_id, 'status', 'pending_financial_verification',
                            'tenant_confirmation_required', v_conf = 'pending');
END
$function$;

-- ---------------------------------------------------------------------------
-- abandon_deal: formal end of a deal that cannot be corrected. Reverses the close.
--   offer accepted -> fell_through; listing rented|sold -> active (reservation released, backup
--   offers un-queued and told); code consumed_on_deal -> voided; the lease is deactivated.
--   The requirement is left live: the customer is not penalised for a deal that fell apart.
-- Allowed to the closer (designated, or who closed), the City Admin of the listing's city, and a
-- super_admin. A reason is mandatory.
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.abandon_deal(p_deal_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b            uuid := auth.uid();
  v_role       public."UserRole";
  v_reason     text := nullif(btrim(p_reason), '');
  v_t          record;
  v_listing    record;
  v_offer      record;
  v_code       record;
  v_reopened   boolean := false;
  v_unqueued   integer := 0;
  r            record;
BEGIN
  IF b IS NULL OR NOT public._profile_active(b) THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = 'P0001';
  END IF;
  SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = b;

  SELECT * INTO v_t FROM public.listing_transactions t WHERE t.id = p_deal_id FOR UPDATE;
  IF v_t.id IS NULL THEN RAISE EXCEPTION 'deal_not_found' USING ERRCODE = 'P0002'; END IF;

  -- The listing row serializes this against any other writer of the same listing.
  SELECT l.id, l.title, l.status, l.is_single_unit, l.deleted_at, sc.city_id AS city_id
    INTO v_listing
    FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id
   WHERE l.id = v_t.listing_id FOR UPDATE OF l;

  IF b IS DISTINCT FROM v_t.executed_by_id
     AND public._designated_closer(v_t.listing_id) IS DISTINCT FROM b
     AND v_role IS DISTINCT FROM 'super_admin'
     AND NOT (v_role = 'city_admin' AND public._staff_active(b, 'city_admin') AND EXISTS (
            SELECT 1 FROM public.city_admin_profiles ca WHERE ca.id = b AND ca.assigned_city_id = v_listing.city_id)) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0003';
  END IF;
  IF v_reason IS NULL THEN RAISE EXCEPTION 'reason_required' USING ERRCODE = 'P0001'; END IF;
  IF v_t.verification_status IS DISTINCT FROM 'correction_requested' THEN
    RAISE EXCEPTION 'deal_not_correctable' USING ERRCODE = 'P0001';
  END IF;

  SELECT o.id, o.status, o.backup_queued_at, o.customer_id INTO v_offer
    FROM public.offers o WHERE o.id = v_t.offer_id FOR UPDATE;

  PERFORM public._transition_deal(p_deal_id, 'abandoned', 'correction_requested');
  UPDATE public.listing_transactions
     SET abandoned_at = now(), abandoned_by_id = b, abandon_reason = v_reason
   WHERE id = p_deal_id;
  PERFORM public._reject_open_payouts(p_deal_id);

  IF v_offer.status = 'accepted' THEN
    PERFORM public._transition_offer(v_offer.id, 'fell_through', b);
    INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type)
    VALUES (v_offer.id, b, 'property', 'fell_through');
  END IF;

  -- Reverse the close: the listing returns to the market and the single-unit queue moves up.
  IF v_listing.deleted_at IS NULL AND v_listing.status IN ('rented', 'sold', 'closed') THEN
    v_reopened := public._transition_listing(v_listing.id, 'active', v_listing.status);
    IF v_reopened THEN
      UPDATE public.listings
         SET is_public = true, expires_at = now() + interval '30 days', updated_at = now()
       WHERE id = v_listing.id;
    END IF;
  END IF;
  PERFORM public._release_reservation(v_listing.id, 'fell_through');

  IF v_reopened AND v_listing.is_single_unit THEN
    FOR r IN
      SELECT o2.id, c2.profile_id AS recipient
        FROM public.offers o2 LEFT JOIN public.customers c2 ON c2.id = o2.customer_id
       WHERE o2.listing_id = v_listing.id AND o2.backup_queued_at IS NOT NULL AND o2.id <> v_offer.id
    LOOP
      UPDATE public.offers SET backup_queued_at = NULL, updated_at = now() WHERE id = r.id;
      v_unqueued := v_unqueued + 1;
      -- A phone-only customer has no profile to notify.
      IF r.recipient IS NOT NULL THEN
        INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
        VALUES (r.recipient, 'reservation_lapsed',
                jsonb_build_object('offer_id', r.id, 'listing_id', v_listing.id),
                'Listing available again',
                'A deal on a listing you offered on fell through — the listing is open again and your offer is active.',
                '/offers/' || r.id);
      END IF;
    END LOOP;
  END IF;

  -- The paper agreement's code is spent on a dead deal: void it (ck_code_bound requires the
  -- agreement link to go with the bound states, so it is released in the same statement).
  SELECT c.id INTO v_code FROM public.agreement_codes c
    JOIN public.agreements a ON a.id = c.agreement_id
   WHERE a.transaction_id = p_deal_id AND c.status = 'consumed_on_deal' FOR UPDATE OF c;
  IF v_code.id IS NOT NULL THEN
    PERFORM set_config('gezalink.transition', 'agreement_code', true);
    UPDATE public.agreement_codes
       SET status = 'voided', agreement_id = NULL, voided_at = now(), voided_by_id = b,
           void_reason = 'deal_abandoned: ' || v_reason
     WHERE id = v_code.id;
    PERFORM set_config('gezalink.transition', '', true);
  END IF;

  UPDATE public.lease_contracts SET is_active = false, updated_at = now() WHERE transaction_id = p_deal_id;

  -- Who hears about it: the closer, the advisor on the requirement, and the customer.
  IF v_t.executed_by_id IS DISTINCT FROM b THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_t.executed_by_id, 'deal_abandoned',
            jsonb_build_object('transaction_id', p_deal_id, 'listing_id', v_listing.id),
            'Deal abandoned',
            'The deal on "' || coalesce(v_listing.title, 'a listing') || '" was abandoned: ' || v_reason,
            '/admin/transactions/' || p_deal_id::text);
  END IF;
  PERFORM public._notify_offer_advisor(v_offer.id, 'deal_abandoned_advisor', 'Deal abandoned',
    'The deal on "' || coalesce(v_listing.title, 'a listing') || '" was abandoned (' || v_reason
      || '). The customer''s search is still open.', ARRAY[b]);
  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  SELECT c.profile_id, 'offer_fell_through',
         jsonb_build_object('offer_id', v_offer.id, 'listing_id', v_listing.id),
         'Arrangement fell through',
         'The deal on "' || coalesce(v_listing.title, 'a listing') || '" did not go through. Your GezaLink advisor will follow up.',
         '/offers/' || v_offer.id::text
    FROM public.customers c WHERE c.id = v_offer.customer_id AND c.profile_id IS NOT NULL;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('status_change', 'listing_transaction', p_deal_id, b,
    jsonb_build_object('verification_status', 'correction_requested', 'listing_status', v_listing.status),
    jsonb_build_object('verification_status', 'abandoned', 'reason', v_reason,
      'listing_reopened', v_reopened, 'offer_id', v_offer.id, 'code_voided', v_code.id IS NOT NULL,
      'backup_offers_unqueued', v_unqueued),
    'Deal abandoned: ' || v_reason);

  RETURN jsonb_build_object('transaction_id', p_deal_id, 'status', 'abandoned',
                            'listing_reopened', v_reopened, 'backup_offers_unqueued', v_unqueued);
END
$function$;

-- Same access shape as close_broker_deal_v2: signed-in callers; authorization is inside.
DO $$
DECLARE
  f text;
  r text;
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  FOREACH f IN ARRAY ARRAY['public.resubmit_broker_deal(uuid,jsonb)', 'public.abandon_deal(uuid,text)'] LOOP
    IF has_owner THEN EXECUTE format('ALTER FUNCTION %s OWNER TO gezalink_owner', f); END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['anon'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', f, r); END IF;
    END LOOP;
    FOREACH r IN ARRAY ARRAY['authenticated', 'service_role'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', f, r); END IF;
    END LOOP;
  END LOOP;
END
$$;
