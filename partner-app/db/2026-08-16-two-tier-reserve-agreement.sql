-- Gezalink mobile: two-tier reserve (§6, Phase 3) — agreement-signature trigger.
--
-- Supersedes _mark_agreement_signed from 2026-08-15-agreement-code-system.sql.
-- The tenant-signature branch now takes the Tier-2 hard `reserved` lock on a
-- single-unit listing — this is the §6 trigger, replacing the old lock-at-offer-
-- acceptance (see marketplace-app/db/2026-08-16-two-tier-reserve.sql for the
-- accept side, which now only takes the soft `under_offer` Tier-1 state).
--
-- Mirrors packages/api/src/agreements.ts applyTierTwoReserveOnTenantSigned:
--   • FOR UPDATE lock on the listing row so simultaneous signatures serialize.
--   • First single-unit signer → reserved + reserved_at + reserved_deadline_at
--     (now + 72h) + reservation_extension_used = false; every OTHER live offer is
--     flagged backup_queued_at (SLA suspended), best-effort excluding the winner's
--     own offer (matched by the Agreement's captured tenant phone).
--   • A second signature while already `reserved` records a reservation_conflicts
--     row for admin tie-break — never silently overwrites the first reserve.
--
-- The wrapper RPCs mark_agreement_tenant_signed / mark_agreement_owner_signed
-- from the Phase-2 file are unchanged (they just call this). Idempotent.
-- APPLY to the shared Supabase project (after the Prisma migration 20260815150000).

create or replace function public._mark_agreement_signed(p_agreement_id uuid, p_which text, p_occurred_at timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid := public._require_scheduler();
  v_role text;
  v_agreement record;
  v_next public."AgreementStatus";
  v_event public."AgreementEventType";
  v_listing record;
  v_winner uuid;
  v_winner_offer uuid;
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

  -- ── §6 Tier 2 trigger (tenant signature only) ─────────────────────────────
  if p_which = 'tenant' then
    -- Serialize concurrent signatures on the same listing.
    select id, is_single_unit, status into v_listing
      from public.listings where id = v_agreement.listing_id for update;

    if v_listing.is_single_unit then
      if v_listing.status = 'reserved' then
        -- Tie-break: record a conflict against the current reserve holder.
        select a.id into v_winner
          from public.agreements a
         where a.listing_id = v_agreement.listing_id and a.id <> p_agreement_id
           and a.status in ('tenant_signed','owner_signed','photo_uploaded','verified')
         order by a.tenant_signed_at asc nulls last limit 1;
        if v_winner is not null then
          insert into public.reservation_conflicts (listing_id, winning_agreement_id, losing_agreement_id)
            values (v_agreement.listing_id, v_winner, p_agreement_id);
        end if;
      else
        -- First signer wins the hard reserve (72h TTL).
        update public.listings
           set status = 'reserved',
               reserved_at = p_occurred_at,
               reserved_deadline_at = p_occurred_at + interval '72 hours',
               reservation_extension_used = false,
               updated_at = now()
         where id = v_agreement.listing_id;

        -- Best-effort winner-offer identification by the Agreement's tenant phone.
        select o.id into v_winner_offer
          from public.offers o
          join public.profiles p on p.id = o.tenant_id
         where o.listing_id = v_agreement.listing_id and o.status = 'accepted'
           and v_agreement.tenant_phone is not null and p.phone_number = v_agreement.tenant_phone
         order by o.updated_at desc limit 1;

        update public.offers
           set backup_queued_at = p_occurred_at
         where listing_id = v_agreement.listing_id and backup_queued_at is null
           and status in ('accepted','awaiting_owner','awaiting_tenant')
           and (v_winner_offer is null or id <> v_winner_offer);
      end if;
    end if;
  end if;

  return jsonb_build_object('id', p_agreement_id, 'status', v_next);
end $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- close_broker_deal — offer resolution now excludes backup-queued offers (§6).
--
-- Supersedes 2026-08-15-agreement-code-system.sql. The ONLY change vs. that
-- version is the accepted-offer resolution: with Tier-1 allowing multiple
-- accepted offers, the winner is the single accepted offer that is NOT
-- backup_queued (rivals were suspended when the tenant signed). Without this,
-- close would see several accepted offers and drop the link (Phase 1 null-offer
-- path). Everything else (Agreement Code gate, commission-deferral, notifications,
-- audit) is byte-for-byte identical to the Phase-2 version.
-- ─────────────────────────────────────────────────────────────────────────────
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

  v_total := round(v_price * v_rule.total_commission_pct, 2);

  -- §1/§8 offer resolution — CHANGED for §6: exclude backup-queued rivals so the
  -- single non-backup accepted offer (the reserve winner) is linked cleanly.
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
