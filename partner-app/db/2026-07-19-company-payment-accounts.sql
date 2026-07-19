-- ============================================================================
-- Company Payment Accounts (bank + wallet, city-scoped) — Deal Closure payment
-- step (pr.md). Rep picks Bank Transfer/Wallet/Cash, then (for bank/wallet)
-- which of the company's registered accounts for that city received the
-- funds; the account details are shown read-only for confirmation.
--
-- The `company_payment_accounts` table + `payment_account_id` FK on
-- `listing_transactions` + the `wallet` PaymentChannel enum value already
-- exist — applied via `prisma db push` from packages/database/schema.prisma
-- (same Supabase project; see project memory on Prisma/db push convention).
-- This file only adds the RPC surface partner-app needs.
--
-- Rebuilds close_broker_deal on top of the 2026-07-18 seller-fields version —
-- only the payment_account_id validation + insert column change.
--
-- Idempotent (create or replace). Apply to the Supabase project.
-- ============================================================================

-- ── Read: active accounts for the city of the lead's listing ────────────────
create or replace function public.list_deal_payment_accounts(p_lead_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b uuid := public._require_broker();
  v_city_id uuid;
begin
  select sc.city_id into v_city_id
    from public.leads ld
    join public.listings l on l.id = ld.listing_id
    join public.sub_cities sc on sc.id = l.sub_city_id
   where ld.id = p_lead_id and l.local_broker_id = b;

  if v_city_id is null then raise exception 'not_found' using errcode='P0002'; end if;

  return coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id, 'kind', a.kind, 'provider_name', a.provider_name,
    'account_name', a.account_name, 'account_number', a.account_number
  ) order by a.kind, a.sort_order), '[]'::jsonb)
  from public.company_payment_accounts a
  where a.city_id = v_city_id and a.is_active = true;
end $$;
grant execute on function public.list_deal_payment_accounts(uuid) to authenticated;

-- ── Write: close_broker_deal now accepts + validates payment_account_id ─────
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
  v_pay_account_id uuid := nullif(p_payload->>'payment_account_id', '')::uuid;
  v_pay_ref text := nullif(btrim(p_payload->>'payment_reference'), '');
  v_remarks text := nullif(btrim(p_payload->>'remarks'), '');
  v_expected_kind text;
  v_account record;
  v_rule record;
  v_total numeric;
  v_broker_amt numeric; v_subcity_amt numeric; v_city_amt numeric; v_company_amt numeric;
  v_subcity uuid; v_cityadmin uuid; v_company uuid;
  v_new_status public."ListingStatus";
  v_doc_type public."LegalDocumentType";
  v_doc text;
  v_txn uuid;
  v_fin record;
begin
  if v_tier <> 'premium' then raise exception 'not_premium' using errcode='P0001'; end if;
  if v_price is null or v_price <= 0 then raise exception 'invalid_input' using errcode='P0001'; end if;

  -- Required Deal-Closure Form fields (Stage 9). Only remarks & documents optional.
  if v_buyer_name is null or v_buyer_phone is null or v_seller_name is null or v_seller_phone is null
     or v_pay_channel is null or v_pay_ref is null or (p_payload->>'contract_type') is null then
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

  v_city_id := v_listing.city_id;
  v_source := v_listing.listing_source;

  -- Selected company payment account (bank/wallet) — validate it belongs to
  -- this listing's city, is active, and its kind matches the chosen channel.
  -- Skipped for cash and for legacy telebirr/chapa values (pre-dating this).
  if v_pay_account_id is not null then
    v_expected_kind := case v_pay_channel when 'bank_transfer' then 'bank' when 'wallet' then 'wallet' else null end;
    select * into v_account from public.company_payment_accounts
     where id = v_pay_account_id and is_active = true and city_id = v_city_id;
    if v_account is null then raise exception 'invalid_input' using errcode='P0001'; end if;
    if v_expected_kind is not null and v_account.kind::text <> v_expected_kind then
      raise exception 'invalid_input' using errcode='P0001';
    end if;
  end if;

  -- Effective versioned commission rule: city-scoped override first, else the
  -- platform default (city_id IS NULL). Frozen on the transaction below.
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

  -- total = price × total_commission_pct; each share = total × frac (HALF-UP to
  -- 2dp); company absorbs the rounding residual so the four sum to the total.
  v_total := round(v_price * v_rule.total_commission_pct, 2);
  v_broker_amt := round(v_total * v_rule.broker_pct, 2);
  v_subcity_amt := round(v_total * v_rule.subcity_pct, 2);
  v_city_amt := round(v_total * v_rule.city_pct, 2);
  v_company_amt := v_total - v_broker_amt - v_subcity_amt - v_city_amt;

  -- Payees resolved by the listing's geography (active party preferred).
  select id into v_subcity from public.subcity_admin_profiles
    where assigned_sub_city_id = v_listing.sub_city_id
    order by (assignment_status = 'active') desc, created_at asc limit 1;
  select id into v_cityadmin from public.city_admin_profiles
    where assigned_city_id = v_city_id
    order by (assignment_status = 'active') desc, created_at asc limit 1;
  select id into v_company from public.profiles
    where role = 'super_admin' order by created_at asc limit 1;

  v_new_status := (case when v_listing.purpose = 'rent' then 'rented' else 'sold' end)::public."ListingStatus";

  -- 1. Transaction (geo columns auto-filled by trg_txn_geo; financials locked after).
  insert into public.listing_transactions (
    listing_id, closing_price, closed_at, executed_by_id, listing_source,
    contract_type, buyer_name, buyer_phone, seller_name, seller_phone,
    payment_channel, payment_account_id, payment_reference,
    remarks, total_commission, commission_rule_id, verification_status, lead_id
  ) values (
    v_listing.id, v_price, now(), b, v_source,
    v_contract, v_buyer_name, v_buyer_phone, v_seller_name, v_seller_phone,
    v_pay_channel::public."PaymentChannel", v_pay_account_id, v_pay_ref,
    v_remarks, v_total, v_rule.id, 'pending_financial_verification', p_lead_id
  ) returning id into v_txn;

  -- 2. Broker share (a premium-broker source always has a broker payee = b).
  if v_broker_amt > 0 then
    insert into public.transaction_ledger_entries (transaction_id, recipient_id, amount, entry_type, note)
      values (v_txn, b, v_broker_amt, 'commission_credit', 'Broker share');
    insert into public.payout_requests (payee_id, transaction_id, amount, status, payout_type)
      values (b, v_txn, v_broker_amt, 'pending', 'broker');
    update public.local_broker_profiles
       set performance_rating = least(5.00, performance_rating + 0.1)
     where id = b;
  end if;

  -- 3. SubCity Admin share.
  if v_subcity_amt > 0 and v_subcity is not null then
    insert into public.transaction_ledger_entries (transaction_id, recipient_id, amount, entry_type, note)
      values (v_txn, v_subcity, v_subcity_amt, 'commission_credit', 'SubCity Admin share');
    insert into public.payout_requests (payee_id, transaction_id, amount, status, payout_type)
      values (v_subcity, v_txn, v_subcity_amt, 'pending', 'subcity_admin');
  end if;

  -- 4. City Admin share.
  if v_city_amt > 0 and v_cityadmin is not null then
    insert into public.transaction_ledger_entries (transaction_id, recipient_id, amount, entry_type, note)
      values (v_txn, v_cityadmin, v_city_amt, 'commission_credit', 'City Admin share');
    insert into public.payout_requests (payee_id, transaction_id, amount, status, payout_type)
      values (v_cityadmin, v_txn, v_city_amt, 'pending', 'city_admin');
  end if;

  -- 5. Company share.
  if v_company_amt > 0 and v_company is not null then
    insert into public.transaction_ledger_entries (transaction_id, recipient_id, amount, entry_type, note)
      values (v_txn, v_company, v_company_amt, 'commission_credit', 'Company share');
    insert into public.payout_requests (payee_id, transaction_id, amount, status, payout_type)
      values (v_company, v_txn, v_company_amt, 'pending', 'company');
  end if;

  -- 6. Supporting documents.
  v_doc_type := (case when v_contract = 'sale' then 'title_deed' else 'lease_agreement' end)::public."LegalDocumentType";
  if jsonb_typeof(p_payload->'documents') = 'array' then
    for v_doc in select jsonb_array_elements_text(p_payload->'documents') loop
      insert into public.legal_documents (doc_type, listing_id, storage_url, uploaded_by_id)
        values (v_doc_type, v_listing.id, v_doc, b);
    end loop;
  end if;

  -- 7. Transition the listing + advance the lead. Stage 8 negotiation was
  --    manual/off-platform — this close is the moment the lead is won.
  update public.listings set status = v_new_status, is_public = true, updated_at = now()
    where id = v_listing.id;
  update public.leads set status = 'converted' where id = p_lead_id;

  -- 8. Notify the City Finance team (Stage 9 → 10).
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

  -- 9. Audit trail.
  insert into public.audit_logs (action, entity_type, entity_id, actor_id, new_value, note)
    values ('listing_closeout_committed', 'listing_transaction', v_txn, b,
      jsonb_build_object('listing_id', v_listing.id, 'lead_id', p_lead_id, 'closing_price', v_price,
        'listing_source', v_source, 'new_status', v_new_status,
        'commission_rule_id', v_rule.id, 'total_commission', v_total),
      'Deal closed by Premium Broker (mobile). Price: ETB ' || v_price::text);

  return jsonb_build_object('transaction_id', v_txn);
end $$;
grant execute on function public.close_broker_deal(uuid, jsonb) to authenticated;
