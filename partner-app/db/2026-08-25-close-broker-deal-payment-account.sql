-- Gezalink mobile: Phase 9 / audit B2 + B1 (server half).
--
-- Supersedes close_broker_deal (partner-app/db/2026-08-17-close-broker-deal-tenant-confirm.sql)
-- and get_deal_commission_preview (partner-app/db/2026-07-19-deal-commission-preview.sql).
--
-- B2 — CONFIRMED REGRESSION, restored here.
--   `payment_account_id` (the specific company bank/wallet account the broker told the
--   buyer to pay into) has been declared, validated and INSERTed since
--   2026-07-19-company-payment-accounts.sql. The 2026-08-15 defer-commission rewrite
--   rebuilt this function from 2026-07-18-close-broker-deal-seller-fields.sql — which
--   PREDATES the payment-account work — and silently dropped all three pieces. Nobody
--   noticed because the client keeps sending the key in the JSONB payload, where an
--   unread key is simply ignored: every mobile close since 2026-08-15 wrote NULL, so
--   City Finance reconciled a bank reference against an unknown destination account,
--   and the is_active / city_id / kind validation was gone with it.
--   The three pieces are lifted verbatim from 2026-07-19-company-payment-accounts.sql
--   (:60 declare, :104-113 validate, :155 insert column).
--
-- B1 — no ETB value through a JS float.
--   partner-app now sends money as a decimal STRING (the no-float rule the offer path
--   has always followed — see services/offers.ts). `(p_payload->>'k')::numeric` reads a
--   JSON string and a JSON number identically, so the wire change needs nothing here —
--   BUT the old `v_price numeric := (...)::numeric` initializer sat in the DECLARE
--   block, where a malformed value raises a raw 22P02 the client can't map. Both money
--   and uuid extraction moved into the body behind a format check that raises the
--   normal `invalid_input`. >2 decimal places is now rejected rather than silently
--   rounded into the Decimal(15,2) column — silently rounding money is the defect.
--   get_deal_commission_preview returns total_commission as ::text so the one figure
--   the whole close screen hangs on arrives as an exact decimal, not a JSON number.
--
-- Everything else is carried through byte-for-byte from the 2026-08-17 version: the
-- premium gate, Agreement Code validation + consumption (§9 Phase 2), the §6
-- backup-excluded offer resolution, the frozen commission basis, tenant_confirmation_status
-- (§10 Phase 5), the tenant/finance notifications and the audit log. In particular the
-- 2026-08-15 commission DEFERRAL still holds: no transaction_ledger_entries, no
-- payout_requests, no performance_rating bump — those belong to the portal's verifyDeal.
--
-- No schema change (listing_transactions.payment_account_id already exists), no Prisma
-- migration. Idempotent. Apply to the Supabase project.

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
  -- B1: extracted in the body behind a format check, not cast in DECLARE.
  v_price_txt text;
  v_price numeric;
  v_buyer_name text := nullif(btrim(p_payload->>'buyer_name'), '');
  v_buyer_phone text := nullif(btrim(p_payload->>'buyer_phone'), '');
  v_seller_name text := nullif(btrim(p_payload->>'seller_name'), '');
  v_seller_phone text := nullif(btrim(p_payload->>'seller_phone'), '');
  v_pay_channel text := nullif(p_payload->>'payment_channel', '');
  -- B2: restored.
  v_pay_acct_txt text := nullif(btrim(p_payload->>'payment_account_id'), '');
  v_pay_account_id uuid;
  v_expected_kind text;
  v_account record;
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
  v_offer_count int;
  v_offer_id uuid;
  v_offer_amt numeric(15,2);
  v_no_offer_reason text;
  v_confirm_recipient uuid;
begin
  if v_tier <> 'premium' then raise exception 'not_premium' using errcode='P0001'; end if;

  -- B1: accept a decimal string (or a JSON number — ->> renders both as text) with at
  -- most 2 fraction digits, matching the Decimal(15,2) column. Anything else is
  -- invalid_input, never a raw cast error and never a silent round.
  v_price_txt := nullif(btrim(p_payload->>'closing_price'), '');
  if v_price_txt is null or v_price_txt !~ '^[0-9]+(\.[0-9]{1,2})?$' then
    raise exception 'invalid_input' using errcode='P0001';
  end if;
  v_price := v_price_txt::numeric;
  if v_price <= 0 then raise exception 'invalid_input' using errcode='P0001'; end if;

  if v_buyer_name is null or v_buyer_phone is null or v_seller_name is null or v_seller_phone is null
     or v_pay_channel is null or v_pay_ref is null or (p_payload->>'contract_type') is null
     or v_code_serial is null then
    raise exception 'invalid_input' using errcode='P0001';
  end if;
  v_contract := (p_payload->>'contract_type')::public."ContractType";

  -- B2/B1: same treatment for the account id — a malformed uuid is invalid_input.
  if v_pay_acct_txt is not null then
    if v_pay_acct_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'invalid_input' using errcode='P0001';
    end if;
    v_pay_account_id := v_pay_acct_txt::uuid;
  end if;

  select * into v_lead from public.leads where id = p_lead_id;
  if v_lead is null then raise exception 'not_found' using errcode='P0002'; end if;

  select l.id, l.sub_city_id, l.listing_source, l.purpose, l.title, sc.city_id as city_id
    into v_listing
    from public.listings l
    join public.sub_cities sc on sc.id = l.sub_city_id
   where l.id = v_lead.listing_id and l.local_broker_id = b;
  if v_listing is null then raise exception 'forbidden' using errcode='P0003'; end if;

  if exists (select 1 from public.listing_transactions where listing_id = v_listing.id) then
    raise exception 'duplicate_application' using errcode='P0004';
  end if;

  -- Agreement Code validation + consumption (§9, Phase 2) — unchanged.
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

  -- B2 (restored from 2026-07-19-company-payment-accounts.sql:104-113): the selected
  -- company payment account must be active, belong to THIS listing's city, and its kind
  -- must match the chosen channel. Skipped for cash and for the legacy telebirr/chapa
  -- values, which pre-date the account picker.
  if v_pay_account_id is not null then
    v_expected_kind := case v_pay_channel when 'bank_transfer' then 'bank' when 'wallet' then 'wallet' else null end;
    select * into v_account from public.company_payment_accounts
     where id = v_pay_account_id and is_active = true and city_id = v_city_id;
    if v_account is null then raise exception 'invalid_input' using errcode='P0001'; end if;
    if v_expected_kind is not null and v_account.kind::text <> v_expected_kind then
      raise exception 'invalid_input' using errcode='P0001';
    end if;
  end if;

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

  -- Frozen commission BASIS only. Deliberately no ledger, no payout, no rating bump
  -- (2026-08-15 defer-commission) — the portal's verifyDeal materializes all three.
  v_total := round(v_price * v_rule.total_commission_pct, 2);

  -- §1/§8 offer resolution (§6 backup-excluded) — unchanged.
  select count(*) into v_offer_count
    from public.offers where listing_id = v_listing.id and status = 'accepted' and backup_queued_at is null;
  if v_offer_count = 1 then
    select id, current_amount into v_offer_id, v_offer_amt
      from public.offers where listing_id = v_listing.id and status = 'accepted' and backup_queued_at is null;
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
    payment_channel, payment_account_id, payment_reference,   -- B2: payment_account_id restored
    remarks, total_commission, commission_rule_id, verification_status, lead_id,
    offer_id, accepted_offer_amount,
    tenant_confirmation_status   -- §10: premium close ⇒ mandatory tenant confirmation
  ) values (
    v_listing.id, v_price, now(), b, v_source,
    v_contract, v_buyer_name, v_buyer_phone, v_seller_name, v_seller_phone,
    v_pay_channel::public."PaymentChannel", v_pay_account_id, v_pay_ref,
    v_remarks, v_total, v_rule.id, 'pending_financial_verification', p_lead_id,
    v_offer_id, v_offer_amt,
    'pending'
  ) returning id into v_txn;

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

  -- §10 tenant-confirmation prompt — to the lead's authenticated prospect, else
  -- the linked offer's tenant. If neither resolves the status still holds and a
  -- City Admin variance approval is required at verify.
  v_confirm_recipient := coalesce(
    v_lead.authenticated_prospect_id,
    (select tenant_id from public.offers where id = v_offer_id)
  );
  if v_confirm_recipient is not null then
    insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      values (v_confirm_recipient, 'tenant_confirm_amount',
        jsonb_build_object('transaction_id', v_txn, 'listing_id', v_listing.id, 'amount', v_price),
        'Confirm your agreed amount',
        'Please confirm the agreed monthly rent for "' || v_listing.title || '" is ' || v_price::text || ' ETB.',
        '/offers/' || coalesce(v_offer_id::text, ''));
  end if;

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
        'payment_account_id', v_pay_account_id,
        'closed_without_offer', (v_offer_id is null), 'closed_without_offer_reason', v_no_offer_reason),
      'Deal closed by Premium Broker (mobile). Price: ETB ' || v_price::text);

  return jsonb_build_object('transaction_id', v_txn);
end $$;
grant execute on function public.close_broker_deal(uuid, jsonb) to authenticated;

-- ── B1: commission preview returns an exact decimal string ─────────────────
-- Body otherwise identical to 2026-07-19-deal-commission-preview.sql. Only the
-- return shape changes: total_commission is ::text so the close screen renders
-- the frozen basis exactly instead of round-tripping it through a JS double.
-- total_commission_pct stays a number — it is a rate, not money.
create or replace function public.get_deal_commission_preview(
  p_lead_id uuid, p_closing_price numeric, p_contract_type text
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b uuid := public._require_broker();
  v_listing record;
  v_contract public."ContractType";
  v_rule record;
  v_total numeric;
begin
  if p_closing_price is null or p_closing_price <= 0 then
    raise exception 'invalid_input' using errcode='P0001';
  end if;
  if p_contract_type is null then raise exception 'invalid_input' using errcode='P0001'; end if;
  v_contract := p_contract_type::public."ContractType";

  select l.id, l.sub_city_id, l.listing_source, sc.city_id as city_id
    into v_listing
    from public.leads ld
    join public.listings l on l.id = ld.listing_id
    join public.sub_cities sc on sc.id = l.sub_city_id
   where ld.id = p_lead_id and l.local_broker_id = b;
  if v_listing is null then raise exception 'forbidden' using errcode='P0003'; end if;

  select * into v_rule from public.commission_rules
   where contract_type = v_contract and listing_source = v_listing.listing_source
     and city_id = v_listing.city_id
     and effective_from <= now() and (effective_to is null or effective_to > now())
   order by effective_from desc limit 1;
  if v_rule is null then
    select * into v_rule from public.commission_rules
     where contract_type = v_contract and listing_source = v_listing.listing_source
       and city_id is null
       and effective_from <= now() and (effective_to is null or effective_to > now())
     order by effective_from desc limit 1;
  end if;
  if v_rule is null then raise exception 'no_commission_rule' using errcode='P0005'; end if;

  v_total := round(p_closing_price * v_rule.total_commission_pct, 2);

  return jsonb_build_object(
    'total_commission', v_total::text,
    'total_commission_pct', v_rule.total_commission_pct
  );
end $$;
grant execute on function public.get_deal_commission_preview(uuid, numeric, text) to authenticated;
