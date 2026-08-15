-- ============================================================================
-- Phase 2 (offer/showing/closing remediation) — Agreement Code system (§9),
-- mobile side. Mirrors packages/api/src/agreements.ts / agreement-codes.ts and
-- the Prisma migration 20260815130000_agreement_code_system, which is the
-- schema source of truth (this file assumes those tables already exist —
-- apply the Prisma migration to the shared DB first).
--
-- Actor population reuses _require_scheduler() (2026-07-16-partner-scheduler-
-- subcity-admin.sql): a subcity_admin or any-tier local_broker may start an
-- Agreement draft; only a premium broker can ever be ALLOCATED a code, so only
-- premium closes actually reach `verified`.
--
-- Covers: offline draft upsert, tenant/owner signature steps, photo
-- registration, and the close_broker_deal rewrite that requires + validates +
-- consumes the code (extends the Phase-1 commission-deferral rewrite in
-- 2026-08-15-close-broker-deal-defer-commission.sql — this create-or-replaces
-- it again, adding the code gate on top).
-- ============================================================================

-- ── Storage: agreement photos, self-owned folder (mirrors tenant-avatar.sql) ──
drop policy if exists "mobile_agreement_photo_upload" on storage.objects;
create policy "mobile_agreement_photo_upload"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = 'agreements'
    and (storage.foldername(name))[2] = auth.uid()::text
  );

-- ── save_agreement_draft — idempotent upsert on client_draft_id ─────────────
create or replace function public.save_agreement_draft(p_client_draft_id text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid := public._require_scheduler();
  v_role text;
  v_existing record;
  v_agreement uuid;
  v_filled boolean;
  v_device_at timestamptz := coalesce((p_payload->>'device_filled_at')::timestamptz, now());
  v_listing_id uuid := (p_payload->>'listing_id')::uuid;
begin
  select role into v_role from public.profiles where id = v_actor;
  if v_listing_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;

  v_filled := (p_payload->>'owner_name') is not null and (p_payload->>'owner_phone') is not null
    and (p_payload->>'tenant_name') is not null and (p_payload->>'tenant_phone') is not null
    and (p_payload->>'agreed_amount') is not null;

  select * into v_existing from public.agreements where client_draft_id = p_client_draft_id;

  if v_existing is null then
    insert into public.agreements (
      client_draft_id, listing_id, showing_request_id, lead_id, filled_by_id,
      owner_name, owner_phone, tenant_name, tenant_phone, agreed_amount,
      lease_period_months, other_terms, device_filled_at, fill_lat, fill_lng,
      status, updated_at
    ) values (
      p_client_draft_id, v_listing_id,
      nullif(p_payload->>'showing_request_id','')::uuid, nullif(p_payload->>'lead_id','')::uuid,
      v_actor,
      p_payload->>'owner_name', p_payload->>'owner_phone', p_payload->>'tenant_name', p_payload->>'tenant_phone',
      nullif(p_payload->>'agreed_amount','')::numeric,
      nullif(p_payload->>'lease_period_months','')::int, p_payload->>'other_terms',
      v_device_at, nullif(p_payload->>'fill_lat','')::numeric, nullif(p_payload->>'fill_lng','')::numeric,
      case when v_filled then 'filled' else 'draft' end, now()
    ) returning id into v_agreement;

    insert into public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
      values (v_agreement, v_actor, v_role::public."UserRole", 'drafted', v_device_at);
    if v_filled then
      insert into public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
        values (v_agreement, v_actor, v_role::public."UserRole", 'filled', v_device_at);
      -- Discrete, timestamped anti-leakage boundary event (Objective 3).
      insert into public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
        values (v_agreement, v_actor, v_role::public."UserRole", 'contact_exchanged', v_device_at);
    end if;
  else
    v_agreement := v_existing.id;
    update public.agreements set
      listing_id = v_listing_id,
      showing_request_id = coalesce(nullif(p_payload->>'showing_request_id','')::uuid, showing_request_id),
      lead_id = coalesce(nullif(p_payload->>'lead_id','')::uuid, lead_id),
      owner_name = coalesce(p_payload->>'owner_name', owner_name),
      owner_phone = coalesce(p_payload->>'owner_phone', owner_phone),
      tenant_name = coalesce(p_payload->>'tenant_name', tenant_name),
      tenant_phone = coalesce(p_payload->>'tenant_phone', tenant_phone),
      agreed_amount = coalesce(nullif(p_payload->>'agreed_amount','')::numeric, agreed_amount),
      lease_period_months = coalesce(nullif(p_payload->>'lease_period_months','')::int, lease_period_months),
      other_terms = coalesce(p_payload->>'other_terms', other_terms),
      device_filled_at = v_device_at,
      fill_lat = coalesce(nullif(p_payload->>'fill_lat','')::numeric, fill_lat),
      fill_lng = coalesce(nullif(p_payload->>'fill_lng','')::numeric, fill_lng),
      -- Never regress status — a later sync of an earlier draft edit must not
      -- undo tenant_signed/owner_signed/photo_uploaded already recorded.
      status = case when v_filled and status = 'draft' then 'filled'::public."AgreementStatus" else status end,
      updated_at = now()
    where id = v_existing.id;

    if v_filled and v_existing.status = 'draft' then
      insert into public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
        values (v_agreement, v_actor, v_role::public."UserRole", 'filled', v_device_at);
      insert into public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
        values (v_agreement, v_actor, v_role::public."UserRole", 'contact_exchanged', v_device_at);
    end if;
  end if;

  return jsonb_build_object('id', v_agreement, 'status',
    (select status from public.agreements where id = v_agreement));
end $$;
grant execute on function public.save_agreement_draft(text, jsonb) to authenticated;

-- ── Signature steps ──────────────────────────────────────────────────────────
create or replace function public._mark_agreement_signed(p_agreement_id uuid, p_which text, p_occurred_at timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid := public._require_scheduler();
  v_role text;
  v_agreement record;
  v_next public."AgreementStatus";
  v_event public."AgreementEventType";
begin
  select role into v_role from public.profiles where id = v_actor;
  select * into v_agreement from public.agreements where id = p_agreement_id;
  if v_agreement is null then raise exception 'not_found' using errcode = 'P0002'; end if;

  if p_which = 'tenant' then
    if v_agreement.status <> 'filled' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
    v_next := 'tenant_signed'; v_event := 'tenant_signed';
    update public.agreements set status = v_next, tenant_signed_at = p_occurred_at, updated_at = now() where id = p_agreement_id;
  else
    if v_agreement.status <> 'tenant_signed' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
    v_next := 'owner_signed'; v_event := 'owner_signed';
    update public.agreements set status = v_next, owner_signed_at = p_occurred_at, updated_at = now() where id = p_agreement_id;
  end if;

  insert into public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
    values (p_agreement_id, v_actor, v_role::public."UserRole", v_event, p_occurred_at);

  return jsonb_build_object('id', p_agreement_id, 'status', v_next);
end $$;

create or replace function public.mark_agreement_tenant_signed(p_agreement_id uuid, p_occurred_at timestamptz)
returns jsonb language sql security definer set search_path = public as $$
  select public._mark_agreement_signed(p_agreement_id, 'tenant', p_occurred_at);
$$;
grant execute on function public.mark_agreement_tenant_signed(uuid, timestamptz) to authenticated;

create or replace function public.mark_agreement_owner_signed(p_agreement_id uuid, p_occurred_at timestamptz)
returns jsonb language sql security definer set search_path = public as $$
  select public._mark_agreement_signed(p_agreement_id, 'owner', p_occurred_at);
$$;
grant execute on function public.mark_agreement_owner_signed(uuid, timestamptz) to authenticated;

-- ── Photo registration — client uploads to storage first, then registers ────
create or replace function public.register_agreement_photo(p_agreement_id uuid, p_storage_path text, p_file_hash text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid := public._require_scheduler();
  v_agreement record;
  v_doc uuid;
begin
  select * into v_agreement from public.agreements where id = p_agreement_id;
  if v_agreement is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_agreement.status <> 'owner_signed' then raise exception 'invalid_state' using errcode = 'P0001'; end if;

  insert into public.legal_documents (doc_type, listing_id, storage_url, file_hash, uploaded_by_id)
    values ('signed_agreement_photo', v_agreement.listing_id, p_storage_path, p_file_hash, v_actor)
    returning id into v_doc;

  update public.agreements set status = 'photo_uploaded', photo_document_id = v_doc, updated_at = now()
    where id = p_agreement_id;

  insert into public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
    values (p_agreement_id, v_actor, (select role from public.profiles where id = v_actor)::public."UserRole", 'photo_uploaded', now());

  return jsonb_build_object('id', p_agreement_id, 'status', 'photo_uploaded');
end $$;
grant execute on function public.register_agreement_photo(uuid, text, text) to authenticated;

-- ── close_broker_deal — extend with Agreement Code validation + consumption ──
-- Rebuilds on top of 2026-08-15-close-broker-deal-defer-commission.sql (which
-- already froze the commission rule + dropped ledger/payout creation, and
-- attempted a best-effort offer link that is superseded by explicit code entry
-- here — the Agreement Code IS the §1/§9 close-requires-evidence control).
create or replace function public.close_broker_deal(p_lead_id uuid, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b uuid := public._require_broker();
  v_tier text := public._broker_tier(b);
  v_lead record;
  v_listing record;
  v_city_id uuid;
  v_source public."ListingSource";
  v_contract public."ContractType";
  v_price numeric := (p_payload->>'closing_price')::numeric;
  v_buyer_name text := nullif(btrim(p_payload->>'buyer_name'), '');
  v_buyer_phone text := nullif(btrim(p_payload->>'buyer_phone'), '');
  v_seller_name text := nullif(btrim(p_payload->>'seller_name'), '');
  v_seller_phone text := nullif(btrim(p_payload->>'seller_phone'), '');
  v_pay_channel text := nullif(p_payload->>'payment_channel', '');
  v_pay_ref text := nullif(btrim(p_payload->>'payment_reference'), '');
  v_remarks text := nullif(btrim(p_payload->>'remarks'), '');
  v_code_serial text := nullif(btrim(p_payload->>'agreement_code'), '');
  v_rule record;
  v_total numeric;
  v_new_status public."ListingStatus";
  v_doc_type public."LegalDocumentType";
  v_doc text;
  v_txn uuid;
  v_fin record;
  v_code record;
  v_agreement record;
  -- Preserved from Phase 1 (2026-08-15-close-broker-deal-defer-commission.sql)
  -- — offer_id / accepted_offer_amount linking is independent of the Agreement
  -- Code gate added in this migration; both must survive this create-or-replace.
  v_offer_count int;
  v_offer_id uuid;
  v_offer_amt numeric(15,2);
  v_no_offer_reason text;
begin
  if v_tier <> 'premium' then raise exception 'not_premium' using errcode='P0001'; end if;
  if v_price is null or v_price <= 0 then raise exception 'invalid_input' using errcode='P0001'; end if;

  if v_buyer_name is null or v_buyer_phone is null or v_seller_name is null or v_seller_phone is null
     or v_pay_channel is null or v_pay_ref is null or (p_payload->>'contract_type') is null
     or v_code_serial is null then
    raise exception 'invalid_input' using errcode='P0001';
  end if;
  v_contract := (p_payload->>'contract_type')::public."ContractType";

  select * into v_lead from public.leads where id = p_lead_id;
  if v_lead is null then raise exception 'not_found' using errcode='P0002'; end if;

  select l.id, l.sub_city_id, l.listing_source, l.purpose, sc.city_id as city_id
    into v_listing
    from public.listings l
    join public.sub_cities sc on sc.id = l.sub_city_id
   where l.id = v_lead.listing_id and l.local_broker_id = b;
  if v_listing is null then raise exception 'forbidden' using errcode='P0003'; end if;

  if exists (select 1 from public.listing_transactions where listing_id = v_listing.id) then
    raise exception 'duplicate_application' using errcode='P0004';
  end if;

  -- ── Agreement Code validation + consumption (§9, Phase 2) ─────────────────
  -- Mirrors packages/api/src/agreements.ts validateAndConsumeAgreementCode.
  select * into v_code from public.agreement_codes where serial_number = v_code_serial;
  if v_code is null then raise exception 'unknown_code' using errcode='P0006'; end if;
  if v_code.status = 'voided' then raise exception 'code_voided' using errcode='P0007'; end if;
  if v_code.status = 'consumed_on_deal' then raise exception 'code_already_consumed' using errcode='P0008'; end if;
  if v_code.allocated_to_id is distinct from b then raise exception 'wrong_owner' using errcode='P0009'; end if;

  select * into v_agreement from public.agreements
   where listing_id = v_listing.id and filled_by_id = b and status = 'photo_uploaded' and transaction_id is null
   order by created_at desc limit 1;
  if v_agreement is null then raise exception 'no_agreement_for_actor' using errcode='P0010'; end if;

  v_city_id := v_listing.city_id;
  v_source := v_listing.listing_source;

  select * into v_rule from public.commission_rules
   where contract_type = v_contract and listing_source = v_source
     and city_id = v_city_id
     and effective_from <= now() and (effective_to is null or effective_to > now())
   order by effective_from desc limit 1;
  if v_rule is null then
    select * into v_rule from public.commission_rules
     where contract_type = v_contract and listing_source = v_source
       and city_id is null
       and effective_from <= now() and (effective_to is null or effective_to > now())
     order by effective_from desc limit 1;
  end if;
  if v_rule is null then raise exception 'no_commission_rule' using errcode='P0005'; end if;

  -- Freeze the total commission basis only — materialization happens at
  -- verification (finance.ts verifyDeal), not here.
  v_total := round(v_price * v_rule.total_commission_pct, 2);

  -- §1/§8 (Phase 1) — resolve the accepted offer for this listing, unrelated to
  -- the Agreement Code gate above. Exactly one → link and snapshot; zero or
  -- many → leave NULL and flag (never fabricate).
  select count(*) into v_offer_count
    from public.offers where listing_id = v_listing.id and status = 'accepted';
  if v_offer_count = 1 then
    select id, current_amount into v_offer_id, v_offer_amt
      from public.offers where listing_id = v_listing.id and status = 'accepted';
    v_no_offer_reason := null;
  elsif v_offer_count = 0 then
    v_offer_id := null; v_offer_amt := null; v_no_offer_reason := 'no_accepted_offer';
  else
    v_offer_id := null; v_offer_amt := null; v_no_offer_reason := 'ambiguous_accepted_offers';
  end if;

  v_new_status := (case when v_listing.purpose = 'rent' then 'rented' else 'sold' end)::public."ListingStatus";

  insert into public.listing_transactions (
    listing_id, closing_price, closed_at, executed_by_id, listing_source,
    contract_type, buyer_name, buyer_phone, seller_name, seller_phone,
    payment_channel, payment_reference,
    remarks, total_commission, commission_rule_id, verification_status, lead_id,
    offer_id, accepted_offer_amount
  ) values (
    v_listing.id, v_price, now(), b, v_source,
    v_contract, v_buyer_name, v_buyer_phone, v_seller_name, v_seller_phone,
    v_pay_channel::public."PaymentChannel", v_pay_ref,
    v_remarks, v_total, v_rule.id, 'pending_financial_verification', p_lead_id,
    v_offer_id, v_offer_amt
  ) returning id into v_txn;

  -- Consume the code + link the Agreement to this transaction, atomically with
  -- the transaction row above (same function, same implicit transaction).
  update public.agreement_codes set status = 'consumed_on_deal', agreement_id = v_agreement.id, consumed_at = now()
    where id = v_code.id;
  update public.agreements set transaction_id = v_txn, updated_at = now()
    where id = v_agreement.id;
  insert into public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
    values (v_agreement.id, b, 'local_broker'::public."UserRole", 'code_consumed', now());

  v_doc_type := (case when v_contract = 'sale' then 'title_deed' else 'lease_agreement' end)::public."LegalDocumentType";
  if jsonb_typeof(p_payload->'documents') = 'array' then
    for v_doc in select jsonb_array_elements_text(p_payload->'documents') loop
      insert into public.legal_documents (doc_type, listing_id, storage_url, uploaded_by_id)
        values (v_doc_type, v_listing.id, v_doc, b);
    end loop;
  end if;

  update public.listings set status = v_new_status, is_public = true, updated_at = now()
    where id = v_listing.id;
  update public.leads set status = 'converted' where id = p_lead_id;

  for v_fin in
    select id from public.city_finance_profiles
     where assigned_city_id = v_city_id and assignment_status = 'active'
  loop
    insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      values (v_fin.id, 'deal_pending_verification',
        jsonb_build_object('transaction_id', v_txn),
        'Deal awaiting financial verification',
        'A deal closed for ETB ' || v_price::text || ' is pending your verification.',
        '/dashboard/pending-deals');
  end loop;

  insert into public.audit_logs (action, entity_type, entity_id, actor_id, new_value, note)
    values ('listing_closeout_committed', 'listing_transaction', v_txn, b,
      jsonb_build_object('listing_id', v_listing.id, 'lead_id', p_lead_id, 'closing_price', v_price,
        'listing_source', v_source, 'new_status', v_new_status,
        'commission_rule_id', v_rule.id, 'total_commission', v_total,
        'agreement_id', v_agreement.id, 'agreement_code', v_code_serial,
        'offer_id', v_offer_id, 'accepted_offer_amount', v_offer_amt,
        'closed_without_offer', (v_offer_id is null), 'closed_without_offer_reason', v_no_offer_reason),
      'Deal closed by Premium Broker (mobile). Price: ETB ' || v_price::text);

  return jsonb_build_object('transaction_id', v_txn);
end $$;
grant execute on function public.close_broker_deal(uuid, jsonb) to authenticated;
