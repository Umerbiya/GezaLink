-- Gezalink Phase 6 (Objective 3) — submit an Offer on the tenant's behalf.
--
-- §3 Path A fallback: a showing completed with no offer on record, and the tenant
-- can't/won't submit one in-app, so the call-center agent creates it for them
-- (verbal offer captured on the call). Structurally identical to
-- respond_offer_on_behalf (§11): a SESSION-BOUND call makes auth.uid() the acting
-- agent, _require_call_center_agent() gates it, and a call_center_on_behalf_actions
-- "call record" (agent, outcome, mandatory verbal consent) is written FIRST and
-- referenced by the resulting offer_events row. NOT a second on-behalf mechanism —
-- the same audit path, with action_type = 'offer_submit'.
--
-- The offer is attached to the existing Path-A Lead (offers.lead_id = p_lead_id),
-- so the Agreement→winner resolution stays exact and no second lead is forked. The
-- represented tenant is the lead's authenticated_prospect_id — a guest lead (null)
-- cannot have an offer created for it (offers.tenant_id references a real profile),
-- surfaced as `tenant_not_registered`.
--
-- Prereq: migration 20260818130000_offer_submit_on_behalf (the enum value). Also
-- assumes the offer→lead bridge (offers.lead_id) from 20260818120000.

begin;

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
  select price, owner_id, local_broker_id, is_single_unit
    into v_price, v_owner, v_broker, v_single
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
    status, last_actor_role, is_single_unit, updated_at
  ) values (
    v_listing_id, v_tenant_id, p_lead_id, p_occupant_count, p_move_in_date, p_move_in_end,
    p_lease_duration_months, nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false),
    p_amount, p_amount, 'awaiting_owner', 'tenant', coalesce(v_single, true), now()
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

  return jsonb_build_object('offer_id', v_offer_id, 'call_record_id', v_call_record);
end;
$$;

grant execute on function public.submit_offer_on_behalf(uuid, numeric, int, date, text, int, text, boolean, date, text) to authenticated;

commit;
