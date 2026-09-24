-- Gezalink: Advisor continuity inside the resolver (C2.3) + transitional legacy tier.
--
-- Supersedes resolve_offer_advisor() as defined in 2026-09-23-advisor-resolver-cutover.sql,
-- which must be applied BEFORE this file. Closes the last open item of the advisor
-- role split (docs/advisor-role-implementation-plan.md §9 step 5, "Not done, and
-- still open"): the first audit's C2.3 / Scenario 8 —
--
--   "a customer with an active Lead who submits a new Offer gets the SAME advisor."
--
-- Until now continuity existed only on the portal's Path-A side (qualifyLead, via
-- resolveOwningAdvisorId in packages/api/src/advisor-ownership.ts). An offer went
-- straight to least-loaded assignment, so a returning customer could be handed a
-- second advisor for a new offer while their existing case was still open — the
-- exact "two advisors both owning the same person" failure the audit's §13
-- Scenario 8 describes.
--
-- IDENTITY KEY. The audit specifies C2.3 as keyed on CustomerIdentity (C1.2),
-- which is Phase 2 and NOT BUILT. This implementation keys on the authenticated
-- tenant's `profiles.id` instead — the same identity signal the existing dedup
-- paths already trust (offers.tenant_id, leads.authenticated_prospect_id), and the
-- only one available today. When CustomerIdentity lands, the two `exists` clauses
-- in the `incumbent` CTE are the single place that widens to it; nothing else in
-- the tier structure changes.
--
-- SIGNATURE CHANGE. resolve_offer_advisor gains a second, defaulted parameter, so
-- the one-arg version is DROPPED first — keeping both would make every existing
-- one-arg call ambiguous ("function is not unique"), not backward-compatible.
-- p_tenant_id defaults to null, which degrades to exactly the pre-C2.3 behaviour
-- (no incumbent lookup), so any caller not yet passing it keeps working. Both real
-- callers are updated below to pass it.
--
-- Idempotent — safe to re-run. APPLY THIS to the shared Supabase project.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- resolve_offer_advisor — continuity first, then sub-city → city → platform,
-- then a transitional legacy tier.
--
--   0. INCUMBENT (C2.3, new). An advisor already working this customer — owning a
--      non-terminal Lead of theirs, or assigned to another of their open Offers.
--      Beats load-balancing on purpose: a customer keeps their person even if that
--      person is busier than a colleague. Gated on the incumbent still being an
--      active staff profile, so a blocked/revoked advisor is not handed new work.
--      Accepts a `call_center_agent` incumbent as well as an `advisor` one —
--      pre-split cases are legitimately owned by agents (plan §8, open decision 2
--      "keep access until closed"), and continuity is about the person, not the
--      role label.
--   1. sub-city — an active advisor assigned to the listing's own sub-city.
--   2. city     — none there? any active advisor in the same city.
--   3. platform — none in the city? any active advisor at all.
--   4. LEGACY (transitional, new). No active advisor exists ANYWHERE? Fall back to
--      an active call_center_agent, i.e. the pre-split pool.
--
-- WHY TIER 4 EXISTS. The cutover file's tier 3 was the guarantee that "a managed
-- offer never silently gets no advisor" — but that guarantee is void while zero
-- advisors have been provisioned, which is the actual state of the database this
-- ships to. Without tier 4 the cutover hands every new high-value offer
-- assigned_advisor_id = NULL, silently reproducing the bug
-- 2026-09-23-offer-advisor-assignment.sql just fixed, by a different route — the
-- precise hazard plan §8 flags as a sequencing requirement. Tier 4 turns that
-- requirement from "must provision advisors BEFORE applying" into "provision them
-- whenever"; agents still reach these offers, because call_center_agent is still
-- in getAdvisorOfferQueue's self-scoped branch. It is dead weight the moment one
-- active advisor exists (tier 3 always outranks it) and can be deleted once the
-- roster is real.
--
-- The tiers need no mutual-exclusion guards: `order by tier asc` already means a
-- lower tier wins whenever it has any row, and a profile qualifying for several
-- tiers is ranked by its best one. The load tiebreak applies within the winning
-- tier, unchanged.
-- ─────────────────────────────────────────────────────────────────────────────
drop function if exists public.resolve_offer_advisor(uuid);

create or replace function public.resolve_offer_advisor(
  p_listing_id uuid,
  p_tenant_id  uuid default null
)
returns uuid
language sql
security definer
set search_path = public
as $$
  with target as (
    select l.sub_city_id, sc.city_id
    from public.listings l
    join public.sub_cities sc on sc.id = l.sub_city_id
    where l.id = p_listing_id
  ),
  -- Tier 0 — C2.3. Null p_tenant_id short-circuits to no rows (pre-C2.3 behaviour).
  incumbent as (
    select pr.id
    from public.profiles pr
    where p_tenant_id is not null
      and pr.assignment_status::text = 'active'
      and pr.role::text in ('advisor', 'call_center_agent')
      and (
        exists (
          select 1 from public.leads l2
           where l2.authenticated_prospect_id = p_tenant_id
             and l2.owning_advisor_id = pr.id
             and l2.status::text not in ('converted', 'archived')
        )
        or exists (
          select 1 from public.offers o2
           where o2.tenant_id = p_tenant_id
             and o2.assigned_advisor_id = pr.id
             and o2.status::text in ('awaiting_owner', 'awaiting_tenant')
        )
      )
  ),
  active_advisors as (
    select p.id, ap.assigned_sub_city_id, sc.city_id
    from public.profiles p
    join public.advisor_profiles ap on ap.id = p.id
    join public.sub_cities sc on sc.id = ap.assigned_sub_city_id
    where p.role = 'advisor'
      and p.assignment_status::text = 'active'
  ),
  legacy_agents as (
    select p.id
    from public.profiles p
    where p.role::text = 'call_center_agent'
      and p.assignment_status::text = 'active'
  ),
  candidates as (
    select id, 0 as tier from incumbent
    union all
    select a.id, 1 from active_advisors a
      where a.assigned_sub_city_id = (select sub_city_id from target)
    union all
    select a.id, 2 from active_advisors a
      where a.city_id = (select city_id from target)
    union all
    select a.id, 3 from active_advisors a
    union all
    select la.id, 4 from legacy_agents la
      where not exists (select 1 from active_advisors)
  )
  select c.id
  from candidates c
  left join (
    select assigned_advisor_id, count(*)::int as load
    from public.offers
    where status in ('awaiting_owner', 'awaiting_tenant')
    group by assigned_advisor_id
  ) ld on ld.assigned_advisor_id = c.id
  order by c.tier asc, coalesce(ld.load, 0) asc, random()
  limit 1;
$$;

grant execute on function public.resolve_offer_advisor(uuid, uuid) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- Both call sites now pass the buyer, so C2.3 can actually fire. Bodies are
-- otherwise byte-for-byte the definitions installed by
-- 2026-09-23-offer-advisor-assignment.sql — the ONLY change in each is the
-- resolve_offer_advisor() argument list.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.submit_offer(
  p_listing_id uuid,
  p_amount numeric,
  p_occupant_count integer,
  p_move_in_date date,
  p_lease_duration_months integer default null::integer,
  p_occupant_type text default null::text,
  p_has_pets boolean default false,
  p_move_in_end date default null::date
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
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
  -- v_uid is passed so a returning buyer keeps the advisor already working their
  -- case (C2.3) instead of being handed a second one.
  if v_high_value then
    v_advisor_id := public.resolve_offer_advisor(p_listing_id, v_uid);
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
$function$;

create or replace function public.submit_offer_on_behalf(
  p_lead_id uuid,
  p_amount numeric,
  p_occupant_count integer,
  p_move_in_date date,
  p_verbal_consent text,
  p_lease_duration_months integer default null::integer,
  p_occupant_type text default null::text,
  p_has_pets boolean default false,
  p_move_in_end date default null::date,
  p_call_reference text default null::text
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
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
  -- v_tenant_id (the represented buyer, NOT the acting agent) drives C2.3.
  if v_high_value then
    v_advisor_id := public.resolve_offer_advisor(v_listing_id, v_tenant_id);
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
$function$;

commit;
