-- Gezalink mobile: managed-marketplace advisor on offers.
--
-- On a HIGH-VALUE ("managed") listing, the instant a buyer submits an offer we
-- auto-assign a `call_center_agent` as their advisor — the single named human
-- who represents the buyer, chases the owner for a response, and (post-accept)
-- coordinates the viewing. This is the SAME population that already owns the
-- ContactAttempt -> Lead -> scheduling relationship, so the buyer sees one
-- consistent person end-to-end. Below-threshold listings stay owner-direct and
-- carry no advisor.
--
-- The broker / subcity-admin assignment cascade is unchanged — it still fires
-- LATER, when the advisor schedules the physical showing (Stage 6). This file
-- only inserts the advisor into the *offer* loop.
--
-- Idempotent — safe to re-run. APPLY THIS to the shared Supabase project.

begin;

-- Additive column (mirrors prisma migration 20260802000000_offer_advisor) so
-- this file can be applied standalone to the shared project.
alter table public.offers add column if not exists assigned_advisor_id uuid;
do $$ begin
  alter table public.offers
    add constraint fk_offer_advisor
    foreign key (assigned_advisor_id) references public.profiles(id) on delete set null;
exception when duplicate_object then null; end $$;
create index if not exists offers_assigned_advisor_id_status_idx
  on public.offers (assigned_advisor_id, status);

-- ─────────────────────────────────────────────────────────────────────────────
-- resolve_offer_advisor — pick the least-loaded active call-center agent serving
-- the listing's city. City scope comes from listing -> sub_city -> city_id,
-- matched against call_center_assignments. If NO agent is scoped to that city we
-- fall back to any active agent (the call-center queue is city-optional today),
-- so a managed offer always gets an advisor rather than silently getting none.
-- "Load" = the agent's current count of open offers, giving round-robin-ish
-- spread with random() as the tiebreak.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.resolve_offer_advisor(p_listing_id uuid)
returns uuid
language sql
security definer
set search_path = public
as $$
  with city as (
    select sc.city_id
    from public.listings l
    join public.sub_cities sc on sc.id = l.sub_city_id
    where l.id = p_listing_id
  ),
  candidates as (
    select p.id
    from public.profiles p
    where p.role = 'call_center_agent'
      and p.assignment_status::text = 'active'
      and (
        exists (
          select 1 from public.call_center_assignments a
          where a.profile_id = p.id
            and a.city_id = (select city_id from city)
        )
        or not exists (
          select 1 from public.call_center_assignments a2
          where a2.city_id = (select city_id from city)
        )
      )
  )
  select c.id
  from candidates c
  left join (
    select assigned_advisor_id, count(*)::int as load
    from public.offers
    where status in ('awaiting_owner', 'awaiting_tenant')
    group by assigned_advisor_id
  ) ld on ld.assigned_advisor_id = c.id
  order by coalesce(ld.load, 0) asc, random()
  limit 1;
$$;

grant execute on function public.resolve_offer_advisor(uuid) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- submit_offer — now also assigns an advisor on high-value listings and pings
-- them so the queue is worked promptly. Owner still receives the offer and still
-- makes the accept/decline/counter decision; the advisor represents the buyer.
-- (Full body re-declared — create-or-replace has no partial patch.)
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
  v_uid          uuid := auth.uid();
  v_price        numeric;
  v_owner        uuid;
  v_high_value   boolean;
  v_offer_id     uuid;
  v_advisor_id   uuid;
  v_tenant_name  text;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;

  select price, owner_id, is_high_value into v_price, v_owner, v_high_value
    from public.listings
   where id = p_listing_id and is_public = true and status = 'active' and deleted_at is null;
  if v_price is null then raise exception 'listing_not_found'; end if;
  if v_owner = v_uid then raise exception 'own_listing'; end if;

  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount'; end if;
  if p_amount < v_price * 0.5 then raise exception 'offer_too_low'; end if;
  if p_amount > v_price * 5 then raise exception 'invalid_amount'; end if; -- typo / fat-finger guard
  if p_occupant_count is null or p_occupant_count < 1 or p_occupant_count > 50 then
    raise exception 'invalid_occupants';
  end if;
  if p_move_in_date is null or p_move_in_date < current_date then
    raise exception 'invalid_move_in_date';
  end if;
  if p_move_in_end is not null and p_move_in_end < p_move_in_date then
    raise exception 'invalid_move_in_date';
  end if;

  -- One active negotiation per tenant × listing — reuse the existing thread.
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

  insert into public.offers (
    listing_id, tenant_id, occupant_count, move_in_date, move_in_end_date, lease_duration_months,
    occupant_type, has_pets, initial_amount, current_amount, status, last_actor_role,
    assigned_advisor_id, updated_at
  ) values (
    p_listing_id, v_uid, p_occupant_count, p_move_in_date, p_move_in_end, p_lease_duration_months,
    nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false),
    p_amount, p_amount, 'awaiting_owner', 'tenant',
    v_advisor_id, now()
  ) returning id into v_offer_id;

  insert into public.offer_events (offer_id, actor_id, actor_role, type, amount)
    values (v_offer_id, v_uid, 'tenant', 'offer', p_amount);

  select full_name into v_tenant_name from public.profiles where id = v_uid;

  -- Notify the owner (they decide) …
  insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    values (
      v_owner, 'offer_received',
      jsonb_build_object('offer_id', v_offer_id, 'listing_id', p_listing_id, 'amount', p_amount),
      'New offer received',
      coalesce(v_tenant_name, 'A tenant') || ' offered ' || to_char(p_amount, 'FM999,999,999') || ' ETB',
      '/offers/' || v_offer_id
    );

  -- … and the assigned advisor (they represent the buyer + chase the owner).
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

-- ─────────────────────────────────────────────────────────────────────────────
-- get_my_offers — expose the buyer's advisor so the list can show "Your advisor"
-- instead of "Awaiting owner".
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.get_my_offers()
returns json
language sql
security definer
set search_path = public
as $$
  select coalesce(json_agg(row_to_json(t) order by t.updated_at desc), '[]'::json)
  from (
    select
      ofr.id, ofr.listing_id,
      ofr.current_amount::text as current_amount,
      ofr.status::text as status, ofr.last_actor_role::text as last_actor_role,
      ofr.occupant_count, ofr.move_in_date, ofr.move_in_end_date, ofr.updated_at,
      l.title as listing_title, l.price::text as listing_price,
      adv.full_name as advisor_name,
      (
        select m.storage_url from public.listing_media m
        where m.listing_id = l.id and m.media_type = 'image'
        order by m.is_primary desc, m.created_at asc limit 1
      ) as cover_url
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
    left join public.profiles adv on adv.id = ofr.assigned_advisor_id
    where ofr.tenant_id = auth.uid()
  ) t;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- get_offer_thread — expose the advisor on the negotiation header.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.get_offer_thread(p_offer_id uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_tenant    uuid;
  v_owner     uuid;
  v_result    json;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;
  select ofr.tenant_id, l.owner_id into v_tenant, v_owner
    from public.offers ofr join public.listings l on l.id = ofr.listing_id
   where ofr.id = p_offer_id;
  if v_tenant is null then raise exception 'offer_not_found'; end if;
  if v_uid not in (v_tenant, v_owner) then raise exception 'forbidden'; end if;

  select json_build_object(
    'id', ofr.id,
    'listing_id', ofr.listing_id,
    'listing_title', l.title,
    'listing_price', l.price::text,
    'is_high_value', l.is_high_value,
    'tenant_id', ofr.tenant_id,
    'tenant_name', p.full_name,
    'owner_id', l.owner_id,
    'advisor_name', adv.full_name,
    'occupant_count', ofr.occupant_count,
    'move_in_date', ofr.move_in_date,
    'move_in_end_date', ofr.move_in_end_date,
    'lease_duration_months', ofr.lease_duration_months,
    'occupant_type', ofr.occupant_type::text,
    'has_pets', ofr.has_pets,
    'initial_amount', ofr.initial_amount::text,
    'current_amount', ofr.current_amount::text,
    'status', ofr.status::text,
    'last_actor_role', ofr.last_actor_role::text,
    'viewer_role', case when v_uid = ofr.tenant_id then 'tenant' else 'owner' end,
    'events', (
      select coalesce(json_agg(json_build_object(
        'id', e.id, 'actor_role', e.actor_role::text, 'type', e.type::text,
        'amount', e.amount::text, 'created_at', e.created_at
      ) order by e.created_at asc), '[]'::json)
      from public.offer_events e where e.offer_id = ofr.id
    )
  )
  into v_result
  from public.offers ofr
  join public.listings l on l.id = ofr.listing_id
  join public.profiles p on p.id = ofr.tenant_id
  left join public.profiles adv on adv.id = ofr.assigned_advisor_id
  where ofr.id = p_offer_id;

  return v_result;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- get_offer_contact — managed (high-value) listings return the advisor's name
-- alongside mode='call_center' so the buyer sees WHO is arranging their viewing,
-- not a faceless "call the call center".
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.get_offer_contact(p_offer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid          uuid := auth.uid();
  v_tenant       uuid;
  v_owner        uuid;
  v_status       public."OfferStatus";
  v_high_value   boolean;
  v_advisor_name text;
  v_target       uuid;
  v_name         text;
  v_phone        text;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;
  select ofr.tenant_id, ofr.status, l.owner_id, l.is_high_value, adv.full_name
    into v_tenant, v_status, v_owner, v_high_value, v_advisor_name
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
    left join public.profiles adv on adv.id = ofr.assigned_advisor_id
   where ofr.id = p_offer_id;
  if v_tenant is null then raise exception 'offer_not_found'; end if;
  if v_uid not in (v_tenant, v_owner) then raise exception 'forbidden'; end if;
  if v_status <> 'accepted' then raise exception 'not_accepted'; end if;

  -- Managed marketplace: never reveal direct contact for high-value listings.
  if v_high_value then
    return jsonb_build_object('mode', 'call_center', 'advisor_name', v_advisor_name);
  end if;

  -- Reveal the *other* party's direct line.
  v_target := case when v_uid = v_tenant then v_owner else v_tenant end;
  select full_name, phone_number into v_name, v_phone from public.profiles where id = v_target;
  return jsonb_build_object('mode', 'direct', 'name', v_name, 'phone', v_phone);
end;
$$;

commit;
