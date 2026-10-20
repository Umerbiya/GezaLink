-- ============================================================================
-- Listing status moves only through _transition_listing (docs/oct_19/implementation_plan.md
-- P2.1; mirrors Prisma migration 20261020110000_listing_transition_guard).
--
-- Re-emits, in full, the RPCs below whose body changed. Each used to UPDATE
-- listings.status in place; each now calls public._transition_listing(...) (created by the
-- Prisma migration, together with the guard trigger and workflow_guard_mode) and updates
-- the other columns separately. Same signatures, same grants, same return values.
-- Behaviour change: upsert_broker_listing no longer flips a reserved / under_offer / rented /
-- sold / closed listing to active or pending_verification when it is edited.
-- Apply the Prisma migration first.
-- ============================================================================


-- upsert_broker_listing
CREATE OR REPLACE FUNCTION public.upsert_broker_listing(p_id uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  b uuid := public._require_broker();
  v_tier text := public._broker_tier(b);
  v_status text;
  v_public boolean;
  v_source text := case when v_tier = 'premium' then 'premium_broker_sourced' else 'standard_broker_sourced' end;
  v_id uuid := p_id;
  v_imgs jsonb := coalesce(p_payload->'images', '[]'::jsonb);
  v_key text;
  v_i int := 0;
  v_price numeric := (p_payload->>'price')::numeric;
  v_deal_price numeric := nullif(p_payload->>'deal_price', '')::numeric;
  v_deal_expires_at timestamptz := nullif(p_payload->>'deal_expires_at', '')::timestamptz;
  v_nearby_schools text[] := case when p_payload->'nearby_schools' is null then null
    else array(select jsonb_array_elements_text(p_payload->'nearby_schools')) end;
  v_nearby_hospitals text[] := case when p_payload->'nearby_hospitals' is null then null
    else array(select jsonb_array_elements_text(p_payload->'nearby_hospitals')) end;
  v_nearby_markets text[] := case when p_payload->'nearby_markets' is null then null
    else array(select jsonb_array_elements_text(p_payload->'nearby_markets')) end;
  v_prev_deal_price numeric;
  v_prev_deal_expiry timestamptz;
  v_deal_started_at timestamptz;
  v_cur public."ListingStatus";
  v_restatus boolean;
begin
  -- Standard → Pending Approval; Verified/Premium → Active immediately (pr-broker §7.2).
  v_status := case when v_tier = 'standard' then 'pending_verification' else 'active' end;
  v_public := (v_status = 'active');

  if v_deal_price is not null and (v_deal_price <= 0 or v_deal_price >= v_price) then
    raise exception 'invalid_deal_price' using errcode = 'P0001';
  end if;
  if v_deal_price is not null and v_deal_expires_at is null then
    raise exception 'deal_needs_expiry' using errcode = 'P0001';
  end if;
  if v_deal_expires_at is not null and v_deal_expires_at <= now() then
    raise exception 'deal_expiry_in_past' using errcode = 'P0001';
  end if;
  if v_deal_expires_at is not null and v_deal_expires_at > now() + interval '30 days' then
    raise exception 'deal_duration_too_long' using errcode = 'P0001';
  end if;

  if v_id is null then
    v_deal_started_at := case when v_deal_price is not null then now() else null end;

    insert into public.listings (
      title, description, price, is_negotiable, property_type, purpose, sub_city_id, listing_source,
      owner_id, local_broker_id, status, is_public, activated_at, updated_at, rejection_reason,
      lat, lng, deal_price, deal_expires_at, deal_started_at
    ) values (
      p_payload->>'title', nullif(p_payload->>'description', ''),
      v_price, coalesce((p_payload->>'is_negotiable')::boolean, false), (p_payload->>'property_type')::public."PropertyType",
      (p_payload->>'purpose')::public."ListingPurpose", (p_payload->>'subcity_id')::uuid, v_source::public."ListingSource",
      b, b, v_status::public."ListingStatus", v_public,
      case when v_public then now() else null end, now(), null,
      nullif(p_payload->>'lat', '')::numeric, nullif(p_payload->>'lng', '')::numeric,
      v_deal_price, v_deal_expires_at, v_deal_started_at
    ) returning id into v_id;
  else
    select deal_price, deal_expires_at into v_prev_deal_price, v_prev_deal_expiry
    from public.listings where id = v_id and local_broker_id = b and deleted_at is null;

    -- Reset the deal clock only when the deal is newly set or its terms changed;
    -- an unchanged deal keeps its original deal_started_at.
    v_deal_started_at := case
      when v_deal_price is null then null
      when v_prev_deal_price is distinct from v_deal_price
        or v_prev_deal_expiry is distinct from v_deal_expires_at then now()
      else (select deal_started_at from public.listings where id = v_id)
    end;

    -- P2.1: an edit re-submits a listing for review (standard tier) or keeps it live
    -- (premium) only when the listing is in a state an edit may move. A listing that is
    -- reserved, under offer, rented, sold or admin-closed keeps its status: before this,
    -- editing one silently flipped it to active and public.
    select status into v_cur from public.listings
     where id = v_id and local_broker_id = b and deleted_at is null for update;
    if not found then raise exception 'listing_not_found' using errcode='P0002'; end if;
    v_restatus := v_cur not in ('reserved', 'under_offer', 'rented', 'sold', 'closed');
    if v_restatus then
      perform public._transition_listing(v_id, v_status::public."ListingStatus");
    end if;

    update public.listings set
      title = p_payload->>'title',
      description = nullif(p_payload->>'description', ''),
      price = v_price,
      is_negotiable = coalesce((p_payload->>'is_negotiable')::boolean, false),
      property_type = (p_payload->>'property_type')::public."PropertyType",
      purpose = (p_payload->>'purpose')::public."ListingPurpose",
      sub_city_id = (p_payload->>'subcity_id')::uuid,
      is_public = case when v_restatus then v_public else is_public end,
      lat = nullif(p_payload->>'lat', '')::numeric,
      lng = nullif(p_payload->>'lng', '')::numeric,
      deal_price = v_deal_price,
      deal_expires_at = v_deal_expires_at,
      deal_started_at = v_deal_started_at,
      -- Keep prior rejection_reason so the SubCity review screen can show a
      -- "Resubmission" badge with context; it is cleared on approval.
      activated_at = case when v_restatus and v_public and activated_at is null then now() else activated_at end,
      updated_at = now()
    where id = v_id and local_broker_id = b and deleted_at is null;
    if not found then raise exception 'listing_not_found' using errcode='P0002'; end if;
  end if;

  -- property_metadata (1:1 with listing id)
  insert into public.property_metadata (
    id, woreda, bedrooms, bathrooms, kitchens, area_sqm, floor_count,
    nearby_schools, nearby_hospitals, nearby_markets,
    is_furnished, has_parking, has_generator, has_water_tank, has_elevator, has_security_guard, has_balcony_terrace,
    updated_at
  )
  values (
    v_id, p_payload->>'woreda',
    coalesce((p_payload->>'bedrooms')::int, 0), coalesce((p_payload->>'bathrooms')::int, 0),
    nullif(p_payload->>'kitchens', '')::int,
    nullif(p_payload->>'area_sqm','')::numeric, coalesce((p_payload->>'floor')::int, 0),
    v_nearby_schools, v_nearby_hospitals, v_nearby_markets,
    (p_payload->'amenities') ? 'Furnished',
    (p_payload->'amenities') ? 'Parking',
    (p_payload->'amenities') ? 'Generator',
    (p_payload->'amenities') ? 'Water Tank',
    (p_payload->'amenities') ? 'Elevator',
    (p_payload->'amenities') ? 'Security Guard',
    (p_payload->'amenities') ? 'Balcony / Terrace',
    now()
  )
  on conflict (id) do update set
    woreda = excluded.woreda, bedrooms = excluded.bedrooms, bathrooms = excluded.bathrooms,
    kitchens = excluded.kitchens,
    area_sqm = excluded.area_sqm, floor_count = excluded.floor_count,
    nearby_schools = excluded.nearby_schools, nearby_hospitals = excluded.nearby_hospitals,
    nearby_markets = excluded.nearby_markets,
    is_furnished = excluded.is_furnished, has_parking = excluded.has_parking,
    has_generator = excluded.has_generator, has_water_tank = excluded.has_water_tank,
    has_elevator = excluded.has_elevator, has_security_guard = excluded.has_security_guard,
    has_balcony_terrace = excluded.has_balcony_terrace,
    updated_at = now();

  -- Replace photos with the submitted ordered set. Scoped to media_type =
  -- 'image' so a video row uploaded via broker_request_video_upload survives
  -- unrelated listing edits.
  delete from public.listing_media where listing_id = v_id and media_type = 'image';
  for v_key in select jsonb_array_elements_text(v_imgs) loop
    insert into public.listing_media (listing_id, storage_url, upload_source, is_primary, sort_order, uploaded_by_id, media_type)
    values (v_id, v_key, 'owner_upload', v_i = 0, v_i, b, 'image');
    v_i := v_i + 1;
  end loop;

  return jsonb_build_object('id', v_id, 'status', v_status);
end $function$;

-- set_broker_listing_status
CREATE OR REPLACE FUNCTION public.set_broker_listing_status(p_id uuid, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  b uuid := public._require_broker();
  v_tier text := public._broker_tier(b);
  v_new text;
  v_public boolean;
  v_cur public."ListingStatus";
begin
  if p_status = 'reactivate' then
    v_new := case when v_tier = 'standard' then 'pending_verification' else 'active' end;
    v_public := (v_new = 'active');
  elsif p_status in ('rented_outside_platform','sold_outside_platform','temporarily_closed') then
    v_new := p_status;
    v_public := false;
  else
    raise exception 'invalid_input' using errcode='P0001';
  end if;

  select status into v_cur from public.listings
   where id = p_id and local_broker_id = b and deleted_at is null
     and status not in ('closed')  -- admin-suspended listings can't be self-changed
   for update;
  if not found then raise exception 'listing_not_found' using errcode='P0002'; end if;

  perform public._transition_listing(p_id, v_new::public."ListingStatus");
  update public.listings
     set is_public = v_public, updated_at = now(),
         activated_at = case when v_public and activated_at is null then now() else activated_at end
   where id = p_id;
  return jsonb_build_object('id', p_id, 'status', v_new);
end $function$;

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

-- report_fall_through
CREATE OR REPLACE FUNCTION public.report_fall_through(p_offer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid           uuid := auth.uid();
  v_o             record;
  v_role          public."OfferActorRole";
  v_recipient     uuid;
  v_actor_name    text;
  b               record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;

  SELECT o.id, o.listing_id, o.status, o.backup_queued_at,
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

  v_role := public._offer_actor_role(public._offer_party(p_offer_id, v_uid));
  IF v_role IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001'; END IF;
  IF v_o.status IS DISTINCT FROM 'accepted' THEN RAISE EXCEPTION 'not_accepted' USING ERRCODE = 'P0001'; END IF;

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
      IF public._transition_listing(v_o.listing_id, 'active', 'reserved') THEN
          UPDATE public.listings
             SET reserved_at = NULL, reserved_deadline_at = NULL,
                 reservation_extension_used = false, updated_at = now()
           WHERE id = v_o.listing_id;
        END IF;

      FOR b IN
        SELECT o2.id, c2.profile_id AS recipient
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
                      WHERE listing_id = v_o.listing_id AND status = 'accepted' AND id <> p_offer_id) THEN
        PERFORM public._transition_listing(v_o.listing_id, 'active', 'under_offer');
      END IF;
    END IF;
  END IF;

  -- Notify the counterparty ("not a terms rejection").
  v_recipient := CASE WHEN v_role = 'customer' THEN v_o.responder ELSE v_o.customer_profile END;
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
$function$;
