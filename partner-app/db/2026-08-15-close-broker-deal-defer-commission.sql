-- ============================================================================
-- Phase 1 (offer/showing/closing remediation) — mobile Premium-Broker close.
--
-- Two changes, matching the portal (packages/api/src/transactions.ts +
-- packages/api/src/finance.ts):
--
--   1. Commission is DEFERRED to financial verification (§9/§10). This RPC no
--      longer creates transaction_ledger_entries / payout_requests and no longer
--      bumps the broker rating. It still resolves + FREEZES the commission rule
--      and total_commission on the transaction, which is the immutable basis the
--      portal's verifyDeal recomputes the split from when City Finance verifies
--      the deal. A deal that is rejected instead never gets any commission rows.
--
--   2. The transaction is LINKED to the accepted Offer and snapshots its agreed
--      amount (§1/§8). We link only when exactly ONE accepted offer resolves for
--      the listing; zero or several (multi-unit) leave offer_id NULL and are
--      audit-flagged `closed_without_offer` — never fabricated. accepted_offer_amount
--      is distinct from closing_price and never overwrites it.
--
-- Rebuilds close_broker_deal on top of 2026-07-18-close-broker-deal-seller-fields.
-- The offer_id / accepted_offer_amount columns are the source-of-truth Prisma
-- migration 20260815120000_txn_offer_link; the ADD COLUMN IF NOT EXISTS below is
-- an idempotent guard so this file applies cleanly regardless of ordering.
--
-- Idempotent (create or replace). Apply to the Supabase project.
-- ============================================================================

alter table public.listing_transactions
  add column if not exists offer_id uuid,
  add column if not exists accepted_offer_amount numeric(15,2);

do $$ begin
  alter table public.listing_transactions
    add constraint fk_listing_transaction_offer
    foreign key (offer_id) references public.offers(id)
    on delete restrict on update cascade;
exception when duplicate_object then null; end $$;

create unique index if not exists listing_transactions_offer_id_key
  on public.listing_transactions(offer_id);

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
  v_rule record;
  v_total numeric;
  v_new_status public."ListingStatus";
  v_doc_type public."LegalDocumentType";
  v_doc text;
  v_txn uuid;
  v_fin record;
  -- Accepted-offer link (§1/§8).
  v_offer_count int;
  v_offer_id uuid;
  v_offer_amt numeric(15,2);
  v_no_offer_reason text;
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

  -- Effective versioned commission rule: city-scoped override first, else the
  -- platform default (city_id IS NULL). Frozen on the transaction below — the
  -- portal's verifyDeal recomputes the payout split from this at verification.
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

  -- Freeze the total commission basis only. Per-payee amounts + ledger/payout
  -- rows are NOT created here — they are materialized at verification.
  v_total := round(v_price * v_rule.total_commission_pct, 2);

  -- Resolve the accepted offer for this listing (§1/§8). Exactly one → link and
  -- snapshot; zero or many → leave NULL and flag (never fabricate).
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

  -- 1. Transaction (geo columns auto-filled by trg_txn_geo). Commission rule +
  --    total frozen; offer link + accepted amount snapshotted. No payout rows yet.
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

  -- 2. Supporting documents.
  v_doc_type := (case when v_contract = 'sale' then 'title_deed' else 'lease_agreement' end)::public."LegalDocumentType";
  if jsonb_typeof(p_payload->'documents') = 'array' then
    for v_doc in select jsonb_array_elements_text(p_payload->'documents') loop
      insert into public.legal_documents (doc_type, listing_id, storage_url, uploaded_by_id)
        values (v_doc_type, v_listing.id, v_doc, b);
    end loop;
  end if;

  -- 3. Transition the listing + advance the lead. Stage 8 negotiation was
  --    manual/off-platform — this close is the moment the lead is won.
  update public.listings set status = v_new_status, is_public = true, updated_at = now()
    where id = v_listing.id;
  update public.leads set status = 'converted' where id = p_lead_id;

  -- 4. Notify the City Finance team (Stage 9 → 10).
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

  -- 5. Audit trail (commission NOT materialized here — see verifyDeal).
  insert into public.audit_logs (action, entity_type, entity_id, actor_id, new_value, note)
    values ('listing_closeout_committed', 'listing_transaction', v_txn, b,
      jsonb_build_object('listing_id', v_listing.id, 'lead_id', p_lead_id, 'closing_price', v_price,
        'listing_source', v_source, 'new_status', v_new_status,
        'commission_rule_id', v_rule.id, 'total_commission', v_total,
        'offer_id', v_offer_id, 'accepted_offer_amount', v_offer_amt,
        'closed_without_offer', (v_offer_id is null), 'closed_without_offer_reason', v_no_offer_reason),
      'Deal closed by Premium Broker (mobile). Price: ETB ' || v_price::text);

  return jsonb_build_object('transaction_id', v_txn);
end $$;
grant execute on function public.close_broker_deal(uuid, jsonb) to authenticated;
