-- Workflow rewrite, Phase 2.8: deals and the finance boundary
-- (docs/new/implementation_plan/stage-2.md §Phase 2.8, decision D10).
--
-- A deal is keyed by the OFFER it closes, not by the listing and not by a lead.
-- The agreement is captured by whoever is a capturer for that offer
-- (_require_agreement_capturer, Phase 1.7), the paper form's serial is BOUND to
-- the agreement at the photo step (_bind_agreement_code), and the closer — the
-- listing's designated closer, never an advisor — enters the same serial at close
-- (code_mismatch otherwise). The agreement's filled_by_id no longer has to be the
-- closer: an advisor can capture and a Premium Broker can close.
--
-- Schema
--   listing_transactions.listing_id is no longer unique (a listing can be dealt
--   again after it is relisted); offer_id stays unique, so a deal is one-per-offer.
--   ck_deal_offer_required: a NEW deal must name its offer (NOT VALID, so legacy
--   offer-less deals are not re-checked; tightened fully in 5.3).
--
-- Added
--   _resolve_lead_offer(lead, listing)  compat: a lead's requirement's single
--                                       accepted, non-backup offer on that listing
--   _register_agreement_photo           the one photo implementation (both overloads)
--   close_broker_deal_v2(offer, payload)
-- Rewritten
--   close_broker_deal(p_lead_id, …)     now a compat wrapper over v2 (removed in 5.3)
--   save_agreement_draft / _mark_agreement_signed / register_agreement_photo
--   (the 4-arg form is new, the 3-arg form stays as a compat overload)
--   confirm_closing_amount              authorized through the offer's customer
-- Dropped
--   _require_scheduler                  its last three callers are the functions above
--
-- Deviations from the spec's text, recorded in stage-2.md §Phase 2.8 "Deviations":
--   1. code_not_bound is reserved. While the 3-arg register_agreement_photo overload
--      exists, an agreement can reach photo_uploaded with no bound code; v2 binds it
--      at close (the spec's own compat sentence) instead of raising. Phase 5.3 removes
--      the overload and turns the missing-bind case into code_not_bound.
--   2. The entered serial is validated (unknown / voided / consumed) BEFORE it is
--      compared with the bound code, so reusing a consumed code reads
--      code_already_consumed (the acceptance criterion) rather than code_mismatch.

-- ===========================================================================
-- Schema
-- ===========================================================================

DO $$
DECLARE
  v_name text;
BEGIN
  SELECT c.conname INTO v_name
    FROM pg_constraint c
   WHERE c.conrelid = 'public.listing_transactions'::regclass AND c.contype = 'u'
     AND (SELECT array_agg(a.attname::text) FROM pg_attribute a
           WHERE a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)) = ARRAY['listing_id'];
  IF v_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.listing_transactions DROP CONSTRAINT %I', v_name);
  ELSE
    DROP INDEX IF EXISTS public.listing_transactions_listing_id_key;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS ix_listing_transactions_listing ON public.listing_transactions (listing_id);

-- listing_transactions has no created_at; closed_at is the deal's timestamp.
ALTER TABLE public.listing_transactions
  ADD CONSTRAINT ck_deal_offer_required
  CHECK (offer_id IS NOT NULL OR closed_at < '2026-10-03 16:00:00+00') NOT VALID;

-- ===========================================================================
-- Compat: lead -> accepted offer
-- ===========================================================================

-- The Phase 1.8 backfill maps every lead to a requirement in legacy_record_map. A
-- lead the backfill has not reached has none (not_found, as a missing lead was).
CREATE FUNCTION public._resolve_lead_offer(p_lead uuid, p_listing uuid)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req   uuid;
  v_ids   uuid[];
BEGIN
  SELECT m.target_id INTO v_req
    FROM public.legacy_record_map m
   WHERE m.source_table = 'leads' AND m.source_id = p_lead
     AND m.target_table = 'property_requirements' AND m.relation = 'requirement'
   LIMIT 1;
  IF v_req IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;

  SELECT array_agg(o.id ORDER BY o.created_at) INTO v_ids
    FROM public.offers o
   WHERE o.requirement_id = v_req AND o.listing_id = p_listing
     AND o.status_v2 = 'accepted' AND o.backup_queued_at IS NULL;

  IF v_ids IS NULL THEN
    RAISE EXCEPTION 'offer_not_accepted' USING ERRCODE = 'P0001';
  END IF;
  IF array_length(v_ids, 1) > 1 THEN
    RAISE EXCEPTION 'ambiguous_accepted_offers' USING ERRCODE = 'P0001';
  END IF;
  RETURN v_ids[1];
END
$$;

-- ===========================================================================
-- save_agreement_draft — D10 rule 3 (create / edit)
-- ===========================================================================

-- Same signature as the live function. The payload now carries offer_id; during the
-- compatibility window an installed build still sends lead_id, which is mapped to
-- the requirement's accepted offer on payload.listing_id. listing_id is derived from
-- the offer and is never trusted from the payload. A client_draft_id that already
-- belongs to someone else is not_agreement_capturer (this closes the hijack: the old
-- upsert let any scheduler overwrite another's draft and take filled_by_id).
CREATE OR REPLACE FUNCTION public.save_agreement_draft(p_client_draft_id text, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor     uuid := auth.uid();
  v_role      public."UserRole";
  v_existing  record;
  v_offer     record;
  v_offer_id  uuid;
  v_txt       text := nullif(btrim(coalesce(p_payload->>'offer_id', '')), '');
  v_lead_txt  text := nullif(btrim(coalesce(p_payload->>'lead_id', '')), '');
  v_list_txt  text := nullif(btrim(coalesce(p_payload->>'listing_id', '')), '');
  v_agreement uuid;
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

  IF (v_txt IS NOT NULL AND v_txt !~* v_uuid_re)
     OR (v_lead_txt IS NOT NULL AND v_lead_txt !~* v_uuid_re)
     OR (v_list_txt IS NOT NULL AND v_list_txt !~* v_uuid_re) THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  IF v_txt IS NOT NULL THEN
    v_offer_id := v_txt::uuid;
  ELSIF v_lead_txt IS NOT NULL AND v_list_txt IS NOT NULL THEN
    v_offer_id := public._resolve_lead_offer(v_lead_txt::uuid, v_list_txt::uuid);
  ELSE
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  SELECT o.id, o.listing_id INTO v_offer FROM public.offers o WHERE o.id = v_offer_id;
  IF v_offer.id IS NULL THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;

  v_filled := (p_payload->>'owner_name') IS NOT NULL AND (p_payload->>'owner_phone') IS NOT NULL
    AND (p_payload->>'tenant_name') IS NOT NULL AND (p_payload->>'tenant_phone') IS NOT NULL
    AND (p_payload->>'agreed_amount') IS NOT NULL;

  SELECT * INTO v_existing FROM public.agreements WHERE client_draft_id = p_client_draft_id FOR UPDATE;

  IF v_existing.id IS NULL THEN
    INSERT INTO public.agreements (
      client_draft_id, listing_id, showing_request_id, offer_id, filled_by_id,
      owner_name, owner_phone, tenant_name, tenant_phone, agreed_amount,
      lease_period_months, other_terms, device_filled_at, fill_lat, fill_lng,
      status, updated_at
    ) VALUES (
      p_client_draft_id, v_offer.listing_id,
      nullif(p_payload->>'showing_request_id', '')::uuid, v_offer.id,
      v_actor,
      p_payload->>'owner_name', p_payload->>'owner_phone', p_payload->>'tenant_name', p_payload->>'tenant_phone',
      nullif(p_payload->>'agreed_amount', '')::numeric,
      nullif(p_payload->>'lease_period_months', '')::int, p_payload->>'other_terms',
      v_device_at, nullif(p_payload->>'fill_lat', '')::numeric, nullif(p_payload->>'fill_lng', '')::numeric,
      CASE WHEN v_filled THEN 'filled' ELSE 'draft' END::public."AgreementStatus", now()
    ) RETURNING id INTO v_agreement;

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
      showing_request_id = coalesce(nullif(p_payload->>'showing_request_id', '')::uuid, showing_request_id),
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
$$;

-- ===========================================================================
-- _mark_agreement_signed — one implementation, exact winner
-- ===========================================================================

-- The caller is gated per step (tenant_signed: filled_by only; owner_signed:
-- filled_by or the designated closer). The winner offer is agreements.offer_id —
-- exact; the tenant-phone guess is gone. The two-tier reserve, the tie-break
-- conflict and backup queueing are unchanged.
CREATE OR REPLACE FUNCTION public._mark_agreement_signed(
  p_agreement_id uuid, p_which text, p_occurred_at timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
    UPDATE public.agreements
       SET status = v_next, tenant_signed_at = p_occurred_at, updated_at = now()
     WHERE id = p_agreement_id;
  ELSE
    IF v_agreement.status <> 'tenant_signed' THEN RAISE EXCEPTION 'invalid_state' USING ERRCODE = 'P0001'; END IF;
    v_next := 'owner_signed'; v_event := 'owner_signed';
    UPDATE public.agreements
       SET status = v_next, owner_signed_at = p_occurred_at, updated_at = now()
     WHERE id = p_agreement_id;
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
        UPDATE public.listings
           SET status = 'reserved',
               reserved_at = p_occurred_at,
               reserved_deadline_at = p_occurred_at + interval '72 hours',
               reservation_extension_used = false,
               updated_at = now()
         WHERE id = v_agreement.listing_id;

        -- Every OTHER live offer on the listing is suspended as a backup. The winner
        -- is the agreement's own offer, exactly.
        UPDATE public.offers
           SET backup_queued_at = p_occurred_at
         WHERE listing_id = v_agreement.listing_id AND backup_queued_at IS NULL
           AND status_v2 IN ('accepted', 'submitted', 'countered')
           AND id <> v_agreement.offer_id;
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object('id', p_agreement_id, 'status', v_next);
END
$$;

-- ===========================================================================
-- register_agreement_photo — one implementation, two signatures
-- ===========================================================================

-- p_serial NULL is the legacy 3-arg shape: the photo is recorded and the code stays
-- unbound (the closer binds it at close, during the window).
CREATE FUNCTION public._register_agreement_photo(
  p_agreement_id uuid, p_storage_path text, p_file_hash text, p_serial text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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

  UPDATE public.agreements
     SET status = 'photo_uploaded', photo_document_id = v_doc, updated_at = now()
   WHERE id = p_agreement_id;

  INSERT INTO public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
  VALUES (p_agreement_id, v_actor, v_role, 'photo_uploaded', now());

  IF p_serial IS NOT NULL THEN
    -- Allocated -> bound_to_agreement; wrong_owner / code_already_consumed /
    -- code_voided / unknown_code raise and roll the photo back with them.
    PERFORM public._bind_agreement_code(p_agreement_id, p_serial, v_actor);
  END IF;

  RETURN jsonb_build_object('id', p_agreement_id, 'status', 'photo_uploaded');
END
$$;

CREATE FUNCTION public.register_agreement_photo(
  p_agreement_id uuid, p_storage_path text, p_file_hash text, p_code_serial text)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public._register_agreement_photo(
    p_agreement_id, p_storage_path, p_file_hash,
    coalesce(nullif(btrim(p_code_serial), ''), '')::text);
$$;

-- Compat overload for installed partner builds: the code stays unbound.
CREATE OR REPLACE FUNCTION public.register_agreement_photo(
  p_agreement_id uuid, p_storage_path text, p_file_hash text)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public._register_agreement_photo(p_agreement_id, p_storage_path, p_file_hash, NULL);
$$;

-- ===========================================================================
-- close_broker_deal_v2 — the offer is explicit
-- ===========================================================================

CREATE FUNCTION public.close_broker_deal_v2(p_offer_id uuid, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  b              uuid := auth.uid();
  v_offer        record;
  v_listing      record;
  v_city_id      uuid;
  v_source       public."ListingSource";
  v_contract     public."ContractType";
  v_price_txt    text;
  v_price        numeric;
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
  v_rule         record;
  v_total        numeric;
  v_new_status   public."ListingStatus";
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

  SELECT o.id, o.listing_id, o.status_v2, o.backup_queued_at, o.current_amount, o.customer_id, o.tenant_id
    INTO v_offer FROM public.offers o WHERE o.id = p_offer_id;
  IF v_offer.id IS NULL THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- D10 / D4: only the listing's designated closer closes, and over mobile that is
  -- a Premium Broker. An advisor, a SubCity Admin and an unrelated broker are all
  -- 'forbidden', whatever the offer's state.
  IF public._designated_closer(v_offer.listing_id) IS DISTINCT FROM b
     OR NOT EXISTS (SELECT 1 FROM public.profiles p
                      JOIN public.local_broker_profiles lb ON lb.id = p.id
                     WHERE p.id = b AND p.role = 'local_broker' AND lb.tier = 'premium') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0003';
  END IF;

  IF v_offer.status_v2 IS DISTINCT FROM 'accepted' OR v_offer.backup_queued_at IS NOT NULL THEN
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

  IF v_pay_acct_txt IS NOT NULL THEN
    IF v_pay_acct_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
    END IF;
    v_pay_account_id := v_pay_acct_txt::uuid;
  END IF;

  SELECT l.id, l.sub_city_id, l.listing_source, l.purpose, l.title, sc.city_id AS city_id
    INTO v_listing
    FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id
   WHERE l.id = v_offer.listing_id;
  IF v_listing.id IS NULL THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;

  -- One deal per offer. (Per listing it no longer is: a relisted listing can be
  -- dealt again.)
  IF EXISTS (SELECT 1 FROM public.listing_transactions t WHERE t.offer_id = p_offer_id) THEN
    RAISE EXCEPTION 'deal_exists' USING ERRCODE = 'P0004';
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
    -- Compat window (deviation 1): the 3-arg photo call left the code unbound. Bind it
    -- now; it must be allocated to the agreement's filled_by_id (wrong_owner).
    PERFORM public._bind_agreement_code(v_agreement.id, v_code_serial, b);
    v_bound_id := v_entered.id;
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

  SELECT * INTO v_rule FROM public.commission_rules
   WHERE contract_type = v_contract AND listing_source = v_source AND city_id = v_city_id
     AND effective_from <= now() AND (effective_to IS NULL OR effective_to > now())
   ORDER BY effective_from DESC LIMIT 1;
  IF v_rule.id IS NULL THEN
    SELECT * INTO v_rule FROM public.commission_rules
     WHERE contract_type = v_contract AND listing_source = v_source AND city_id IS NULL
       AND effective_from <= now() AND (effective_to IS NULL OR effective_to > now())
     ORDER BY effective_from DESC LIMIT 1;
  END IF;
  IF v_rule.id IS NULL THEN RAISE EXCEPTION 'no_commission_rule' USING ERRCODE = 'P0005'; END IF;

  -- Frozen commission BASIS only. Deliberately no ledger, no payout, no rating bump:
  -- the portal's verifyDeal materializes all three.
  v_total := round(v_price * v_rule.total_commission_pct, 2);

  v_new_status := (CASE WHEN v_listing.purpose = 'rent' THEN 'rented' ELSE 'sold' END)::public."ListingStatus";

  INSERT INTO public.listing_transactions (
    listing_id, closing_price, closed_at, executed_by_id, listing_source,
    contract_type, buyer_name, buyer_phone, seller_name, seller_phone,
    payment_channel, payment_account_id, payment_reference,
    remarks, total_commission, commission_rule_id, verification_status,
    offer_id, accepted_offer_amount,
    tenant_confirmation_status   -- §10: a premium close is mandatory tenant confirmation
  ) VALUES (
    v_listing.id, v_price, now(), b, v_source,
    v_contract, v_buyer_name, v_buyer_phone, v_seller_name, v_seller_phone,
    v_pay_channel::public."PaymentChannel", v_pay_account_id, v_pay_ref,
    v_remarks, v_total, v_rule.id, 'pending_financial_verification',
    v_offer.id, v_offer.current_amount,
    'pending'
  ) RETURNING id INTO v_txn;

  UPDATE public.agreement_codes
     SET status = 'consumed_on_deal', consumed_at = now()
   WHERE id = v_bound_id;
  UPDATE public.agreements SET transaction_id = v_txn, updated_at = now() WHERE id = v_agreement.id;
  INSERT INTO public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
  VALUES (v_agreement.id, b, 'local_broker'::public."UserRole", 'code_consumed', now());

  v_doc_type := (CASE WHEN v_contract = 'sale' THEN 'title_deed' ELSE 'lease_agreement' END)::public."LegalDocumentType";
  IF jsonb_typeof(p_payload->'documents') = 'array' THEN
    FOR v_doc IN SELECT jsonb_array_elements_text(p_payload->'documents') LOOP
      INSERT INTO public.legal_documents (doc_type, listing_id, storage_url, uploaded_by_id)
      VALUES (v_doc_type, v_listing.id, v_doc, b);
    END LOOP;
  END IF;

  UPDATE public.listings SET status = v_new_status, is_public = true, updated_at = now()
   WHERE id = v_listing.id;

  -- §10 tenant-confirmation prompt: the offer's customer. A customer with no profile
  -- still holds the status; a City Admin variance approval is then required at verify.
  v_confirm_recipient := coalesce(
    (SELECT c.profile_id FROM public.customers c WHERE c.id = v_offer.customer_id),
    v_offer.tenant_id);
  IF v_confirm_recipient IS NOT NULL THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_confirm_recipient, 'tenant_confirm_amount',
      jsonb_build_object('transaction_id', v_txn, 'listing_id', v_listing.id, 'amount', v_price),
      'Confirm your agreed amount',
      'Please confirm the agreed monthly rent for "' || v_listing.title || '" is ' || v_price::text || ' ETB.',
      '/offers/' || v_offer.id::text);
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
      '/dashboard/pending-deals');
  END LOOP;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value, note)
  VALUES ('listing_closeout_committed', 'listing_transaction', v_txn, b,
    jsonb_build_object('listing_id', v_listing.id, 'offer_id', v_offer.id, 'closing_price', v_price,
      'listing_source', v_source, 'new_status', v_new_status,
      'commission_rule_id', v_rule.id, 'total_commission', v_total,
      'agreement_id', v_agreement.id, 'agreement_code', v_code_serial,
      'accepted_offer_amount', v_offer.current_amount,
      'payment_account_id', v_pay_account_id,
      'agreement_filled_by_id', v_agreement.filled_by_id),
    'Deal closed by Premium Broker (mobile). Price: ETB ' || v_price::text);

  RETURN jsonb_build_object('transaction_id', v_txn);
END
$$;

-- ===========================================================================
-- close_broker_deal(p_lead_id, …) — compat wrapper for installed partner builds
-- ===========================================================================

-- Same signature as the live function. Maps the lead to the requirement's single
-- accepted offer on the lead's listing, then runs v2 and translates the two codes
-- the old build's copy map knows under their old names. Removed in 5.3.
CREATE OR REPLACE FUNCTION public.close_broker_deal(p_lead_id uuid, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_listing uuid;
  v_offer   uuid;
BEGIN
  SELECT l.listing_id INTO v_listing FROM public.leads l WHERE l.id = p_lead_id;
  IF v_listing IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  v_offer := public._resolve_lead_offer(p_lead_id, v_listing);

  BEGIN
    RETURN public.close_broker_deal_v2(v_offer, p_payload);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'deal_exists' THEN
      RAISE EXCEPTION 'duplicate_application' USING ERRCODE = 'P0004';
    ELSIF SQLERRM = 'agreement_not_ready' THEN
      RAISE EXCEPTION 'no_agreement_for_actor' USING ERRCODE = 'P0010';
    END IF;
    RAISE;
  END;
END
$$;

-- ===========================================================================
-- confirm_closing_amount — authorized through the offer's customer
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.confirm_closing_amount(p_transaction_id uuid, p_agrees boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_txn    record;
  v_ok     boolean;
  v_status public."TenantConfirmationStatus";
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;

  SELECT t.id, t.tenant_confirmation_status, t.offer_id INTO v_txn
    FROM public.listing_transactions t WHERE t.id = p_transaction_id FOR UPDATE;
  IF v_txn.id IS NULL THEN RAISE EXCEPTION 'not_found'; END IF;
  IF v_txn.tenant_confirmation_status <> 'pending' THEN RAISE EXCEPTION 'not_pending'; END IF;

  -- The caller is the offer's customer (the registered profile behind it).
  SELECT EXISTS (
    SELECT 1 FROM public.offers o
      LEFT JOIN public.customers c ON c.id = o.customer_id
     WHERE o.id = v_txn.offer_id AND coalesce(c.profile_id, o.tenant_id) = v_uid
  ) INTO v_ok;
  IF NOT v_ok THEN RAISE EXCEPTION 'forbidden'; END IF;

  v_status := (CASE WHEN p_agrees THEN 'confirmed' ELSE 'mismatch' END)::public."TenantConfirmationStatus";
  UPDATE public.listing_transactions
     SET tenant_confirmation_status = v_status, tenant_confirmed_at = now()
   WHERE id = p_transaction_id;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, note)
  VALUES ('tenant_confirmation_recorded', 'listing_transaction', p_transaction_id, v_uid,
    CASE WHEN p_agrees THEN 'Tenant confirmed the closing amount'
                       ELSE 'Tenant reported a MISMATCH on the closing amount' END);

  RETURN jsonb_build_object('status', v_status::text);
END
$$;

-- ===========================================================================
-- _require_scheduler is gone: nothing calls it
-- ===========================================================================

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p
              WHERE p.proname <> '_require_scheduler' AND p.prosrc LIKE '%_require_scheduler%') THEN
    RAISE EXCEPTION 'phase 2.8: a function still calls _require_scheduler';
  END IF;
END
$$;

DROP FUNCTION public._require_scheduler();

-- ===========================================================================
-- Ownership and grants
-- ===========================================================================

DO $$
DECLARE
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  IF has_owner THEN
    ALTER FUNCTION public._resolve_lead_offer(uuid, uuid) OWNER TO gezalink_owner;
    ALTER FUNCTION public._register_agreement_photo(uuid, text, text, text) OWNER TO gezalink_owner;
    ALTER FUNCTION public.register_agreement_photo(uuid, text, text, text) OWNER TO gezalink_owner;
    ALTER FUNCTION public.close_broker_deal_v2(uuid, jsonb) OWNER TO gezalink_owner;
  END IF;

  REVOKE ALL ON FUNCTION public._resolve_lead_offer(uuid, uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public._register_agreement_photo(uuid, text, text, text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.register_agreement_photo(uuid, text, text, text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.close_broker_deal_v2(uuid, jsonb) FROM PUBLIC;
  -- The signature helper is internal now: the two mark_* wrappers (SECURITY DEFINER)
  -- are the entry points.
  REVOKE ALL ON FUNCTION public._mark_agreement_signed(uuid, text, timestamptz) FROM PUBLIC;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public._resolve_lead_offer(uuid, uuid) TO service_role;
    GRANT EXECUTE ON FUNCTION public._register_agreement_photo(uuid, text, text, text) TO service_role;
    GRANT EXECUTE ON FUNCTION public.register_agreement_photo(uuid, text, text, text) TO service_role;
    GRANT EXECUTE ON FUNCTION public.close_broker_deal_v2(uuid, jsonb) TO service_role;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.register_agreement_photo(uuid, text, text, text) TO authenticated;
    GRANT EXECUTE ON FUNCTION public.close_broker_deal_v2(uuid, jsonb) TO authenticated;
    REVOKE ALL ON FUNCTION public._resolve_lead_offer(uuid, uuid) FROM authenticated;
    REVOKE ALL ON FUNCTION public._register_agreement_photo(uuid, text, text, text) FROM authenticated;
    REVOKE ALL ON FUNCTION public._mark_agreement_signed(uuid, text, timestamptz) FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public._resolve_lead_offer(uuid, uuid) FROM anon;
    REVOKE ALL ON FUNCTION public._register_agreement_photo(uuid, text, text, text) FROM anon;
    REVOKE ALL ON FUNCTION public.register_agreement_photo(uuid, text, text, text) FROM anon;
    REVOKE ALL ON FUNCTION public.close_broker_deal_v2(uuid, jsonb) FROM anon;
    REVOKE ALL ON FUNCTION public._mark_agreement_signed(uuid, text, timestamptz) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public._mark_agreement_signed(uuid, text, timestamptz) TO service_role;
  END IF;
END
$$;

DO $$
BEGIN
  IF to_regproc('public.close_broker_deal_v2') IS NULL OR to_regproc('public._resolve_lead_offer') IS NULL THEN
    RAISE EXCEPTION 'phase 2.8: expected close_broker_deal_v2 and _resolve_lead_offer';
  END IF;
  IF to_regproc('public._require_scheduler') IS NOT NULL THEN
    RAISE EXCEPTION 'phase 2.8: _require_scheduler should be gone';
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE proname = 'register_agreement_photo') <> 2 THEN
    RAISE EXCEPTION 'phase 2.8: expected both register_agreement_photo overloads';
  END IF;
END
$$;
