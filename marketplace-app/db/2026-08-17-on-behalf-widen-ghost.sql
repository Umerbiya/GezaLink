-- Gezalink: widen respond_offer_on_behalf for §4 ghost resolution (Phase 5).
--
-- Supersedes the Phase 4 respond_offer_on_behalf (2026-08-16-call-center-on-behalf.sql).
-- Two changes, both required before the ghost queue can call it:
--
--   1. WIDENED SCOPE (approved): the on-behalf path is no longer high-value-only.
--      Below-threshold offers have no assigned advisor, but the §4 SLA ladder and
--      ghost queue are listing-value-agnostic, so any active call_center_agent may
--      resolve a below-threshold ghost on-behalf. Advised (high-value) offers stay
--      scoped to their assigned advisor; super_admin acts on any. The old
--      `offer_not_managed` hard block is removed.
--
--   2. GHOST-AWARE: outcomes 2 (decline) & 3 (accept/counter) resolve offers whose
--      status is `ghost`, not `awaiting_*`. `ghost` froze the awaiting direction,
--      but last_actor_role encodes it losslessly (the waiting party is the last
--      actor, so the AWAITED party is the opposite). The turn check now derives the
--      awaited party for ghost offers, the status-write WHERE accepts `ghost`, and
--      resolving clears `ghost_at`.
--
-- The role gate (_require_call_center_agent) and the audit/call-record write are
-- unchanged from Phase 4. Idempotent. APPLY after 20260817120000_offer_sla_ghost_ladder
-- (references OfferStatus.ghost / offers.ghost_at).

begin;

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
  v_last_actor     public."OfferActorRole";
  v_owner          uuid;
  v_broker         uuid;
  v_responder      uuid;
  v_advisor        uuid;
  v_price          numeric;
  v_single         boolean;
  v_awaited        public."OfferActorRole";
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
  if p_on_behalf_of not in ('tenant', 'owner') then raise exception 'invalid_party'; end if;
  if p_verbal_consent is null or btrim(p_verbal_consent) = '' then raise exception 'consent_required'; end if;
  if p_call_outcome is null or p_call_outcome not in
     ('reached_declined', 'reached_continuing', 'unreachable_documented') then
    raise exception 'invalid_call_outcome';
  end if;

  select ofr.listing_id, ofr.tenant_id, ofr.status, ofr.last_actor_role, ofr.assigned_advisor_id,
         l.owner_id, l.local_broker_id, l.price, l.is_single_unit
    into v_listing_id, v_tenant_id, v_status, v_last_actor, v_advisor,
         v_owner, v_broker, v_price, v_single
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
   where ofr.id = p_offer_id
   for update;
  if v_listing_id is null then raise exception 'offer_not_found'; end if;

  -- Scoping (widened): only advised offers are advisor-scoped. Below-threshold
  -- offers (no advisor) are resolvable by any active call_center_agent.
  select role::text into v_agent_role from public.profiles where id = v_agent;
  if v_advisor is not null and v_agent_role = 'call_center_agent' and v_advisor <> v_agent then
    raise exception 'not_your_offer';
  end if;

  v_responder := coalesce(v_broker, v_owner);

  -- The party the ladder is awaiting. For a `ghost` offer the direction is frozen
  -- in last_actor_role (waiting party = last actor ⇒ awaited = opposite).
  if v_status = 'awaiting_owner' then
    v_awaited := 'owner';
  elsif v_status = 'awaiting_tenant' then
    v_awaited := 'tenant';
  elsif v_status = 'ghost' then
    v_awaited := case when v_last_actor = 'tenant' then 'owner'::public."OfferActorRole"
                                                   else 'tenant'::public."OfferActorRole" end;
  else
    raise exception 'offer_closed';
  end if;
  if p_on_behalf_of <> v_awaited::text then raise exception 'not_your_turn'; end if;
  v_role := v_awaited;

  if v_role = 'tenant' then
    v_actor_id := v_tenant_id;
    v_recipient := v_responder;
  else
    v_actor_id := v_responder;
    v_recipient := v_tenant_id;
  end if;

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

  -- Audit FIRST: the call record whose id the offer_events row references.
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
       set current_amount = p_counter_amount, status = v_new_status, last_actor_role = v_role,
           ghost_at = null, updated_at = now()
     where id = p_offer_id and status in ('awaiting_owner', 'awaiting_tenant', 'ghost');
    if not found then raise exception 'offer_closed'; end if;
    insert into public.offer_events (offer_id, actor_id, actor_role, type, amount, actor_type, on_behalf_agent_id, call_record_id)
      values (p_offer_id, v_actor_id, v_role, 'counter', p_counter_amount, 'call_center', v_agent, v_call_record);

  elsif p_action = 'accept' then
    v_new_status := 'accepted';
    update public.offers
       set status = 'accepted', last_actor_role = v_role, is_single_unit = v_single,
           ghost_at = null, updated_at = now()
     where id = p_offer_id and status in ('awaiting_owner', 'awaiting_tenant', 'ghost');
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
       set status = 'declined', last_actor_role = v_role, ghost_at = null, updated_at = now()
     where id = p_offer_id and status in ('awaiting_owner', 'awaiting_tenant', 'ghost');
    if not found then raise exception 'offer_closed'; end if;
    insert into public.offer_events (offer_id, actor_id, actor_role, type, actor_type, on_behalf_agent_id, call_record_id)
      values (p_offer_id, v_actor_id, v_role, 'decline', 'call_center', v_agent, v_call_record);
  end if;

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
