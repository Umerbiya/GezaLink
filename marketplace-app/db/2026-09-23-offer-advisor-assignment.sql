-- Gezalink: restore/extend advisor assignment on offer creation.
--
-- §9 of doc/crm_domain_architecture_third_order_review_sep23.md (Phase 0b),
-- widened after re-reading the current function bodies this pass:
--
--   1. submit_offer_on_behalf (2026-08-20-submit-offer-on-behalf.sql) never
--      called resolve_offer_advisor() or set assigned_advisor_id — on-behalf
--      offers were permanently invisible to getAdvisorOfferQueue.
--   2. submit_offer ALSO no longer does this. The advisor call was added in
--      2026-08-02-offer-advisor.sql, then silently dropped when
--      2026-08-08-offer-accept-locking.sql redefined submit_offer for
--      concurrency hardening (its own header doesn't mention advisor logic —
--      a regression, not an intentional removal). Every later redefinition
--      (2026-08-09-offer-notify-broker-and-inapp-realtime.sql, then
--      2026-08-16-two-tier-reserve.sql, the version this file supersedes)
--      carried the advisor-less body forward. So today NEITHER offer-creation
--      path assigns an advisor, tenant-initiated or on-behalf.
--
-- This file restores the 2026-08-02 advisor logic on submit_offer and adds
-- the identical logic to submit_offer_on_behalf, gated the same way
-- (is_high_value on the listing). resolve_offer_advisor() itself is
-- untouched — correct and never superseded since 2026-08-02-offer-advisor.sql.
--
-- Both bodies are otherwise reproduced verbatim from their current source
-- (submit_offer: 2026-08-16-two-tier-reserve.sql; submit_offer_on_behalf:
-- 2026-08-20-submit-offer-on-behalf.sql) — no other behavior change.
-- Function bodies only, no schema change, no Prisma migration. Idempotent.
-- APPLY to the shared Supabase project.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- submit_offer — now also resolves + assigns the buyer's advisor on
-- high-value listings (restored from 2026-08-02-offer-advisor.sql).
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.submit_offer(
  p_listing_id           uuid,
  p_amount               numeric,
  p_occupant_count       int,
  p_move_in_date         date,
  p_lease_duration_months int     default null,
  p_occupant_type        text     default null,
  p_has_pets             boolean  default false,
  p_move_in_end          date     default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid         uuid := auth.uid();
  v_price       numeric;
  v_owner       uuid;
  v_broker      uuid;
  v_recipient   uuid;
  v_single      boolean;
  v_high_value  boolean;
  v_advisor_id  uuid;
  v_offer_id    uuid;
  v_tenant_name text;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;

  -- Tier 1: a listing under offer still takes new offers (rivals negotiate in
  -- parallel until one tenant signs). Only the hard `reserved` lock blocks new offers.
  select price, owner_id, local_broker_id, is_single_unit, is_high_value
    into v_price, v_owner, v_broker, v_single, v_high_value
    from public.listings
   where id = p_listing_id and is_public = true
     and status in ('active', 'under_offer') and deleted_at is null;
  if v_price is null then raise exception 'listing_not_found'; end if;

  v_recipient := coalesce(v_broker, v_owner);
  if v_recipient = v_uid then raise exception 'own_listing'; end if;

  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount'; end if;
  if p_amount < v_price * 0.5 then raise exception 'offer_too_low'; end if;
  if p_amount > v_price * 5 then raise exception 'invalid_amount'; end if;
  if p_occupant_count is null or p_occupant_count < 1 or p_occupant_count > 50 then
    raise exception 'invalid_occupants';
  end if;
  if p_move_in_date is null or p_move_in_date < current_date then
    raise exception 'invalid_move_in_date';
  end if;
  if p_move_in_end is not null and p_move_in_end < p_move_in_date then
    raise exception 'invalid_move_in_date';
  end if;

  if exists (
    select 1 from public.offers
     where listing_id = p_listing_id and tenant_id = v_uid
       and status in ('awaiting_owner', 'awaiting_tenant')
  ) then
    raise exception 'offer_exists';
  end if;

  -- Managed marketplace: assign the buyer's advisor up front so they never see
  -- a "waiting" void. Below-threshold listings leave this null (owner-direct).
  if v_high_value then
    v_advisor_id := public.resolve_offer_advisor(p_listing_id);
  end if;

  begin
    insert into public.offers (
      listing_id, tenant_id, occupant_count, move_in_date, move_in_end_date, lease_duration_months,
      occupant_type, has_pets, initial_amount, current_amount, status, last_actor_role,
      is_single_unit, assigned_advisor_id, updated_at
    ) values (
      p_listing_id, v_uid, p_occupant_count, p_move_in_date, p_move_in_end, p_lease_duration_months,
      nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false),
      p_amount, p_amount, 'awaiting_owner', 'tenant',
      coalesce(v_single, true), v_advisor_id, now()
    ) returning id into v_offer_id;
  exception when unique_violation then
    raise exception 'offer_exists';
  end;

  insert into public.offer_events (offer_id, actor_id, actor_role, type, amount)
    values (v_offer_id, v_uid, 'tenant', 'offer', p_amount);

  select full_name into v_tenant_name from public.profiles where id = v_uid;
  insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    values (
      v_recipient, 'offer_received',
      jsonb_build_object('offer_id', v_offer_id, 'listing_id', p_listing_id, 'amount', p_amount),
      'New offer received',
      coalesce(v_tenant_name, 'A tenant') || ' offered ' || to_char(p_amount, 'FM999,999,999') || ' ETB',
      '/offers/' || v_offer_id
    );

  -- ...and the assigned advisor (they represent the buyer + chase the owner).
  if v_advisor_id is not null then
    insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      values (
        v_advisor_id, 'offer_assigned',
        jsonb_build_object('offer_id', v_offer_id, 'listing_id', p_listing_id, 'amount', p_amount),
        'New offer to advise',
        coalesce(v_tenant_name, 'A buyer') || ' submitted an offer — follow up with the owner.',
        '/offers/' || v_offer_id
      );
  end if;

  return v_offer_id;
end;
$$;

grant execute on function public.submit_offer(uuid, numeric, int, date, int, text, boolean, date) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- submit_offer_on_behalf — same advisor resolution/assignment as submit_offer,
-- so a call-center-created offer is no longer invisible to the advisor queue.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.submit_offer_on_behalf(
  p_lead_id               uuid,
  p_amount                numeric,
  p_occupant_count        int,
  p_move_in_date          date,
  p_verbal_consent        text,
  p_lease_duration_months int     default null,
  p_occupant_type         text    default null,
  p_has_pets              boolean default false,
  p_move_in_end           date    default null,
  p_call_reference        text    default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agent       uuid := public._require_call_center_agent();
  v_listing_id  uuid;
  v_tenant_id   uuid;
  v_lead_status public."LeadStatus";
  v_price       numeric;
  v_owner       uuid;
  v_broker      uuid;
  v_single      boolean;
  v_high_value  boolean;
  v_advisor_id  uuid;
  v_recipient   uuid;
  v_offer_id    uuid;
  v_call_record uuid;
  v_tenant_name text;
begin
  if p_verbal_consent is null or btrim(p_verbal_consent) = '' then raise exception 'consent_required'; end if;

  -- The lead this offer belongs to (its tenant + listing).
  select listing_id, authenticated_prospect_id, status
    into v_listing_id, v_tenant_id, v_lead_status
    from public.leads where id = p_lead_id;
  if v_listing_id is null then raise exception 'lead_not_found'; end if;
  if v_lead_status in ('converted', 'archived') then raise exception 'lead_closed'; end if;
  if v_tenant_id is null then raise exception 'tenant_not_registered'; end if;

  -- Listing must still be takeable (Tier 1 `under_offer` still accepts new offers;
  -- only the hard `reserved` lock blocks them — same rule as submit_offer).
  select price, owner_id, local_broker_id, is_single_unit, is_high_value
    into v_price, v_owner, v_broker, v_single, v_high_value
    from public.listings
   where id = v_listing_id and status in ('active', 'under_offer') and deleted_at is null;
  if v_price is null then raise exception 'listing_not_available'; end if;

  v_recipient := coalesce(v_broker, v_owner);

  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount'; end if;
  if p_amount < v_price * 0.5 then raise exception 'offer_too_low'; end if;
  if p_amount > v_price * 5 then raise exception 'invalid_amount'; end if;
  if p_occupant_count is null or p_occupant_count < 1 or p_occupant_count > 50 then
    raise exception 'invalid_occupants';
  end if;
  if p_move_in_date is null or p_move_in_date < current_date then
    raise exception 'invalid_move_in_date';
  end if;
  if p_move_in_end is not null and p_move_in_end < p_move_in_date then
    raise exception 'invalid_move_in_date';
  end if;

  -- One live offer per (tenant, listing) — mirrors submit_offer's guard.
  if exists (
    select 1 from public.offers
     where listing_id = v_listing_id and tenant_id = v_tenant_id
       and status in ('awaiting_owner', 'awaiting_tenant', 'accepted', 'ghost')
  ) then
    raise exception 'offer_exists';
  end if;

  -- Managed marketplace: assign the buyer's advisor up front, same as
  -- submit_offer — an on-behalf offer is otherwise never picked up by anyone.
  if v_high_value then
    v_advisor_id := public.resolve_offer_advisor(v_listing_id);
  end if;

  -- Audit FIRST: the call record the offer_events row references (§11).
  insert into public.call_center_on_behalf_actions (
    agent_id, offer_id, action_type, on_behalf_of, counter_amount,
    call_outcome, verbal_consent_note, call_reference
  ) values (
    v_agent, null, 'offer_submit', 'tenant', p_amount,
    'reached_continuing', btrim(p_verbal_consent), nullif(btrim(p_call_reference), '')
  ) returning id into v_call_record;

  insert into public.offers (
    listing_id, tenant_id, lead_id, occupant_count, move_in_date, move_in_end_date,
    lease_duration_months, occupant_type, has_pets, initial_amount, current_amount,
    status, last_actor_role, is_single_unit, assigned_advisor_id, updated_at
  ) values (
    v_listing_id, v_tenant_id, p_lead_id, p_occupant_count, p_move_in_date, p_move_in_end,
    p_lease_duration_months, nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false),
    p_amount, p_amount, 'awaiting_owner', 'tenant', coalesce(v_single, true), v_advisor_id, now()
  ) returning id into v_offer_id;

  -- Back-link the call record to its offer (parity with the response RPCs, whose
  -- call record carries offer_id from the start).
  update public.call_center_on_behalf_actions set offer_id = v_offer_id where id = v_call_record;

  -- The negotiation-thread round: actor is the represented TENANT (so the thread
  -- reads naturally), tagged call_center with the acting agent + call record.
  insert into public.offer_events (
    offer_id, actor_id, actor_role, type, amount, actor_type, on_behalf_agent_id, call_record_id
  ) values (
    v_offer_id, v_tenant_id, 'tenant', 'offer', p_amount, 'call_center', v_agent, v_call_record
  );

  select full_name into v_tenant_name from public.profiles where id = v_tenant_id;
  insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    values (
      v_recipient, 'offer_received',
      jsonb_build_object('offer_id', v_offer_id, 'listing_id', v_listing_id, 'amount', p_amount),
      'New offer received',
      coalesce(v_tenant_name, 'A tenant') || ' offered ' || to_char(p_amount, 'FM999,999,999') || ' ETB',
      '/offers/' || v_offer_id
    );

  -- ...and the assigned advisor, same as submit_offer.
  if v_advisor_id is not null then
    insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      values (
        v_advisor_id, 'offer_assigned',
        jsonb_build_object('offer_id', v_offer_id, 'listing_id', v_listing_id, 'amount', p_amount),
        'New offer to advise',
        coalesce(v_tenant_name, 'A buyer') || ' submitted an offer — follow up with the owner.',
        '/offers/' || v_offer_id
      );
  end if;

  return jsonb_build_object('offer_id', v_offer_id, 'call_record_id', v_call_record);
end;
$$;

grant execute on function public.submit_offer_on_behalf(uuid, numeric, int, date, text, int, text, boolean, date, text) to authenticated;

commit;
