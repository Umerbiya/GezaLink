-- Gezalink: call-center on-behalf offer responses (§11, Phase 4).
--
-- When a party goes silent and the call center dials them (§4 ghost resolution,
-- outcomes 2 "declined on their behalf" and 3 "continue — counter/accept on their
-- behalf"), the agent drives the offer FOR that party. §11 requires this to be a
-- STRUCTURALLY SEPARATE SECURITY DEFINER RPC from the self-serve respond_offer —
-- gated by an RLS/role check on the call-center role, not an actor_type flag on
-- the shared function — so the audit trail is unambiguous by construction.
--
-- This file adds:
--   • _require_call_center_agent() — role gate (call_center_agent OR super_admin),
--     mirroring _require_scheduler()'s shape.
--   • respond_offer_on_behalf() — the separate on-behalf responder. It reproduces
--     respond_offer's state machine (turn validation, counter cap, Tier-1
--     under_offer transition, recipient notification — kept in sync with
--     2026-08-16-two-tier-reserve.sql) but: (a) the caller is the AGENT, not a
--     party; (b) the represented party comes from p_on_behalf_of; (c) it writes a
--     call_center_on_behalf_actions "call record" (agent, outcome, mandatory
--     verbal consent) and stamps the offer_events row with
--     actor_type='call_center' + on_behalf_agent_id + call_record_id.
--
-- The portal invokes this via a session-bound Supabase client (staff JWT →
-- auth.uid() = the agent), exactly like public respondToOffer wraps respond_offer.
-- Called from packages/api/src/public/offers.ts (respondToOfferOnBehalf).
--
-- Schema half mirrored in Prisma migration 20260816120000_call_center_on_behalf.
-- Idempotent. APPLY to the shared Supabase project AFTER that migration
-- (references offer_events.actor_type / call_center_on_behalf_actions).

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- Role gate: the caller must be an active call-center agent (or a super_admin
-- escalation, matching the portal advisor authorization in offers.ts). Returns
-- the agent's uid, or raises — same contract as _require_scheduler().
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public._require_call_center_agent()
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  select p.id into v
    from public.profiles p
   where p.id = auth.uid()
     and p.role in ('call_center_agent', 'super_admin')
     and p.assignment_status::text <> 'revoked';
  if v is null then raise exception 'not_call_center' using errcode = 'P0001'; end if;
  return v;
end $$;
grant execute on function public._require_call_center_agent() to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- respond_offer_on_behalf — the §11 on-behalf responder.
--   p_offer_id       the offer being acted on
--   p_on_behalf_of   'tenant' | 'owner' — the party whose decision this is
--   p_action         'accept' | 'decline' | 'counter'
--   p_counter_amount required for 'counter'
--   p_call_outcome   'reached_declined' | 'reached_continuing' |
--                    'unreachable_documented' (structured call outcome)
--   p_verbal_consent MANDATORY non-empty note capturing the verbal consent
--   p_call_reference optional external call-log/recording reference
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.respond_offer_on_behalf(
  p_offer_id       uuid,
  p_on_behalf_of   text,
  p_action         text,
  p_counter_amount numeric default null,
  p_call_outcome   text    default null,
  p_verbal_consent text    default null,
  p_call_reference text    default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agent          uuid := public._require_call_center_agent();
  v_agent_role     text;
  v_listing_id     uuid;
  v_tenant_id      uuid;
  v_status         public."OfferStatus";
  v_owner          uuid;
  v_broker         uuid;
  v_responder      uuid;
  v_advisor        uuid;
  v_price          numeric;
  v_single         boolean;
  v_role           public."OfferActorRole";
  v_actor_id       uuid;
  v_recipient      uuid;
  v_new_status     public."OfferStatus";
  v_actor_name     text;
  v_counter_rounds int;
  v_max_counter_rounds constant int := 10;
  v_action_type    public."CallCenterActionType";
  v_call_record    uuid;
begin
  -- Represented party + verbal consent are mandatory for an on-behalf write.
  if p_on_behalf_of not in ('tenant', 'owner') then raise exception 'invalid_party'; end if;
  if p_verbal_consent is null or btrim(p_verbal_consent) = '' then raise exception 'consent_required'; end if;
  if p_call_outcome is null or p_call_outcome not in
     ('reached_declined', 'reached_continuing', 'unreachable_documented') then
    raise exception 'invalid_call_outcome';
  end if;

  select ofr.listing_id, ofr.tenant_id, ofr.status, ofr.assigned_advisor_id,
         l.owner_id, l.local_broker_id, l.price, l.is_single_unit
    into v_listing_id, v_tenant_id, v_status, v_advisor,
         v_owner, v_broker, v_price, v_single
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
   where ofr.id = p_offer_id
   for update;
  if v_listing_id is null then raise exception 'offer_not_found'; end if;

  -- Scoping: a call_center_agent may only act on offers assigned to them;
  -- super_admin may act on any advised offer. Below-threshold owner-direct offers
  -- (no advisor) are out of the managed on-behalf path.
  select role::text into v_agent_role from public.profiles where id = v_agent;
  if v_advisor is null then raise exception 'offer_not_managed'; end if;
  if v_agent_role = 'call_center_agent' and v_advisor <> v_agent then
    raise exception 'not_your_offer';
  end if;

  v_responder := coalesce(v_broker, v_owner);

  -- The represented party maps to a negotiation role + the concrete actor_id
  -- recorded on the thread (the party's own id, so the thread reads naturally).
  if p_on_behalf_of = 'tenant' then
    v_role := 'tenant';
    v_actor_id := v_tenant_id;
    v_recipient := v_responder;
  else
    v_role := 'owner';
    v_actor_id := v_responder;
    v_recipient := v_tenant_id;
  end if;

  if v_status not in ('awaiting_owner', 'awaiting_tenant') then raise exception 'offer_closed'; end if;
  if v_status = 'awaiting_owner' and v_role <> 'owner' then raise exception 'not_your_turn'; end if;
  if v_status = 'awaiting_tenant' and v_role <> 'tenant' then raise exception 'not_your_turn'; end if;

  if p_action = 'counter' then
    v_action_type := 'offer_counter';
    if p_counter_amount is null or p_counter_amount <= 0 then raise exception 'invalid_amount'; end if;
    if p_counter_amount < v_price * 0.5 then raise exception 'offer_too_low'; end if;
    if p_counter_amount > v_price * 5 then raise exception 'invalid_amount'; end if;

    select count(*) into v_counter_rounds
      from public.offer_events where offer_id = p_offer_id and type = 'counter';
    if v_counter_rounds >= v_max_counter_rounds then
      raise exception 'counter_limit_reached';
    end if;
  elsif p_action = 'accept' then
    v_action_type := 'offer_accept';
  elsif p_action = 'decline' then
    v_action_type := 'offer_decline';
  else
    raise exception 'invalid_action';
  end if;

  -- Audit FIRST: one call_center_on_behalf_actions row is the "call record"
  -- (agent, party, action, outcome, verbal consent). Its id is referenced by the
  -- offer_events row we write next, so the negotiation event is never silent.
  insert into public.call_center_on_behalf_actions (
    agent_id, offer_id, action_type, on_behalf_of, counter_amount,
    call_outcome, verbal_consent_note, call_reference
  ) values (
    v_agent, p_offer_id, v_action_type, p_on_behalf_of::public."CallCenterOnBehalfParty",
    case when p_action = 'counter' then p_counter_amount else null end,
    p_call_outcome::public."CallCenterActionOutcome", btrim(p_verbal_consent), nullif(btrim(p_call_reference), '')
  ) returning id into v_call_record;

  if p_action = 'counter' then
    v_new_status := case when v_role = 'tenant' then 'awaiting_owner' else 'awaiting_tenant' end;
    update public.offers
       set current_amount = p_counter_amount, status = v_new_status, last_actor_role = v_role, updated_at = now()
     where id = p_offer_id;
    insert into public.offer_events (offer_id, actor_id, actor_role, type, amount, actor_type, on_behalf_agent_id, call_record_id)
      values (p_offer_id, v_actor_id, v_role, 'counter', p_counter_amount, 'call_center', v_agent, v_call_record);

  elsif p_action = 'accept' then
    -- Tier 1 (§6): accepting does NOT auto-decline rivals and does NOT hard-lock.
    v_new_status := 'accepted';
    update public.offers
       set status = 'accepted', last_actor_role = v_role, is_single_unit = v_single, updated_at = now()
     where id = p_offer_id and status in ('awaiting_owner', 'awaiting_tenant');
    if not found then raise exception 'offer_closed'; end if;
    insert into public.offer_events (offer_id, actor_id, actor_role, type, actor_type, on_behalf_agent_id, call_record_id)
      values (p_offer_id, v_actor_id, v_role, 'accept', 'call_center', v_agent, v_call_record);

    if v_single then
      update public.listings
         set status = 'under_offer', updated_at = now()
       where id = v_listing_id and status = 'active';
    end if;

  else -- decline
    v_new_status := 'declined';
    update public.offers
       set status = 'declined', last_actor_role = v_role, updated_at = now()
     where id = p_offer_id;
    insert into public.offer_events (offer_id, actor_id, actor_role, type, actor_type, on_behalf_agent_id, call_record_id)
      values (p_offer_id, v_actor_id, v_role, 'decline', 'call_center', v_agent, v_call_record);
  end if;

  -- Notify the OTHER party. The decision is the represented party's; the
  -- on-behalf mechanics stay internal (audit), so the notification copy matches
  -- the self-serve respond_offer.
  select full_name into v_actor_name from public.profiles where id = v_actor_id;
  insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    values (
      v_recipient, 'offer_' || p_action,
      jsonb_build_object('offer_id', p_offer_id, 'listing_id', v_listing_id, 'amount', p_counter_amount),
      case p_action when 'accept' then 'Offer accepted'
                    when 'decline' then 'Offer declined'
                    else 'New counter-offer' end,
      case p_action
        when 'counter' then coalesce(v_actor_name, 'The other party') || ' countered at '
                            || to_char(p_counter_amount, 'FM999,999,999') || ' ETB'
        when 'accept'  then coalesce(v_actor_name, 'The other party') || ' accepted the offer'
        else                coalesce(v_actor_name, 'The other party') || ' declined the offer'
      end,
      '/offers/' || p_offer_id
    );

  return jsonb_build_object('status', v_new_status::text, 'recipient_id', v_recipient, 'call_record_id', v_call_record);
end;
$$;

grant execute on function public.respond_offer_on_behalf(uuid, text, text, numeric, text, text, text) to authenticated;

commit;
