-- Gezalink mobile: tenant offers / negotiation ("Send Offer").
--
-- A tenant submits a structured offer (amount + occupancy details, NO free-text)
-- on a listing; the owner/broker and tenant then Accept / Decline / Counter until
-- the thread reaches a terminal status. `offers` is the negotiation thread head;
-- `offer_events` is the append-only round history. Everything the mobile app does
-- goes through the SECURITY DEFINER RPCs below (scoped to auth.uid()), mirroring
-- submit_lead / owner_create_listing. RLS is on with no policies — the definer /
-- service_role bypass is the only access path. Idempotent — safe to re-run.
--
-- APPLY THIS to the shared Supabase project before shipping the offers UI.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Enums (guarded — create-type has no IF NOT EXISTS).
-- ─────────────────────────────────────────────────────────────────────────────
do $$ begin
  create type public."OfferStatus" as enum
    ('awaiting_owner', 'awaiting_tenant', 'accepted', 'declined', 'withdrawn', 'auto_declined');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public."OfferEventType" as enum
    ('offer', 'counter', 'accept', 'decline', 'withdraw', 'auto_decline');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public."OfferActorRole" as enum ('tenant', 'owner');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public."OccupantType" as enum ('family', 'individual', 'company', 'students', 'other');
exception when duplicate_object then null; end $$;

-- Accepting one offer auto-declines the rest only when the listing is a single unit.
alter table public.listings
  add column if not exists is_single_unit boolean not null default true;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Tables (mirror packages/database/prisma schema).
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.offers (
  id                    uuid primary key default gen_random_uuid(),
  listing_id            uuid not null references public.listings(id) on delete cascade,
  tenant_id             uuid not null references public.profiles(id) on delete cascade,
  occupant_count        int not null,
  move_in_date          date not null,
  move_in_end_date      date,
  lease_duration_months int,
  occupant_type         public."OccupantType",
  has_pets              boolean not null default false,
  initial_amount        numeric(15,2) not null,
  current_amount        numeric(15,2) not null,
  status                public."OfferStatus" not null default 'awaiting_owner',
  last_actor_role       public."OfferActorRole" not null default 'tenant',
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index if not exists offers_listing_id_status_idx on public.offers (listing_id, status);
create index if not exists offers_tenant_id_status_idx on public.offers (tenant_id, status);
-- Additive for any DB where an earlier version of this file was already applied.
alter table public.offers add column if not exists move_in_end_date date;

create table if not exists public.offer_events (
  id         uuid primary key default gen_random_uuid(),
  offer_id   uuid not null references public.offers(id) on delete cascade,
  actor_id   uuid not null,
  actor_role public."OfferActorRole" not null,
  type       public."OfferEventType" not null,
  amount     numeric(15,2),
  created_at timestamptz not null default now()
);
create index if not exists offer_events_offer_id_created_at_idx on public.offer_events (offer_id, created_at);

alter table public.offers enable row level security;
alter table public.offer_events enable row level security;
revoke all on public.offers from anon, authenticated;
revoke all on public.offer_events from anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. submit_offer — tenant creates a new negotiation thread.
--    Joke-offer guard: reject anything below 50% of the asking price.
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
  v_offer_id    uuid;
  v_tenant_name text;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;

  select price, owner_id into v_price, v_owner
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

  insert into public.offers (
    listing_id, tenant_id, occupant_count, move_in_date, move_in_end_date, lease_duration_months,
    occupant_type, has_pets, initial_amount, current_amount, status, last_actor_role, updated_at
  ) values (
    p_listing_id, v_uid, p_occupant_count, p_move_in_date, p_move_in_end, p_lease_duration_months,
    nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false),
    p_amount, p_amount, 'awaiting_owner', 'tenant', now()
  ) returning id into v_offer_id;

  insert into public.offer_events (offer_id, actor_id, actor_role, type, amount)
    values (v_offer_id, v_uid, 'tenant', 'offer', p_amount);

  select full_name into v_tenant_name from public.profiles where id = v_uid;
  insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    values (
      v_owner, 'offer_received',
      jsonb_build_object('offer_id', v_offer_id, 'listing_id', p_listing_id, 'amount', p_amount),
      'New offer received',
      coalesce(v_tenant_name, 'A tenant') || ' offered ' || to_char(p_amount, 'FM999,999,999') || ' ETB',
      '/offers/' || v_offer_id
    );

  return v_offer_id;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. respond_offer — accept / decline / counter, by whichever party's turn it is.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.respond_offer(
  p_offer_id       uuid,
  p_action         text,
  p_counter_amount numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid        uuid := auth.uid();
  v_listing_id uuid;
  v_tenant_id  uuid;
  v_status     public."OfferStatus";
  v_owner      uuid;
  v_price      numeric;
  v_single     boolean;
  v_role       public."OfferActorRole";
  v_recipient  uuid;
  v_new_status public."OfferStatus";
  v_actor_name text;
  r            record;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;

  select ofr.listing_id, ofr.tenant_id, ofr.status, l.owner_id, l.price, l.is_single_unit
    into v_listing_id, v_tenant_id, v_status, v_owner, v_price, v_single
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
   where ofr.id = p_offer_id;
  if v_listing_id is null then raise exception 'offer_not_found'; end if;

  if v_uid = v_tenant_id then v_role := 'tenant';
  elsif v_uid = v_owner then v_role := 'owner';
  else raise exception 'forbidden';
  end if;

  if v_status not in ('awaiting_owner', 'awaiting_tenant') then raise exception 'offer_closed'; end if;
  if v_status = 'awaiting_owner' and v_role <> 'owner' then raise exception 'not_your_turn'; end if;
  if v_status = 'awaiting_tenant' and v_role <> 'tenant' then raise exception 'not_your_turn'; end if;

  v_recipient := case when v_role = 'tenant' then v_owner else v_tenant_id end;

  if p_action = 'counter' then
    if p_counter_amount is null or p_counter_amount <= 0 then raise exception 'invalid_amount'; end if;
    if p_counter_amount < v_price * 0.5 then raise exception 'offer_too_low'; end if;
    if p_counter_amount > v_price * 5 then raise exception 'invalid_amount'; end if;
    v_new_status := case when v_role = 'tenant' then 'awaiting_owner' else 'awaiting_tenant' end;
    update public.offers
       set current_amount = p_counter_amount, status = v_new_status, last_actor_role = v_role, updated_at = now()
     where id = p_offer_id;
    insert into public.offer_events (offer_id, actor_id, actor_role, type, amount)
      values (p_offer_id, v_uid, v_role, 'counter', p_counter_amount);

  elsif p_action = 'accept' then
    v_new_status := 'accepted';
    update public.offers
       set status = 'accepted', last_actor_role = v_role, updated_at = now()
     where id = p_offer_id;
    insert into public.offer_events (offer_id, actor_id, actor_role, type)
      values (p_offer_id, v_uid, v_role, 'accept');

    -- Single-unit listing: accepting one offer closes out every other pending one.
    if v_single then
      for r in
        select id, tenant_id from public.offers
         where listing_id = v_listing_id and id <> p_offer_id
           and status in ('awaiting_owner', 'awaiting_tenant')
      loop
        update public.offers set status = 'auto_declined', updated_at = now() where id = r.id;
        insert into public.offer_events (offer_id, actor_id, actor_role, type)
          values (r.id, v_uid, v_role, 'auto_decline');
        insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
          values (
            r.tenant_id, 'offer_auto_declined',
            jsonb_build_object('offer_id', r.id, 'listing_id', v_listing_id),
            'Offer closed',
            'This listing is no longer available — another offer was accepted.',
            '/offers/' || r.id
          );
      end loop;
    end if;

  elsif p_action = 'decline' then
    v_new_status := 'declined';
    update public.offers
       set status = 'declined', last_actor_role = v_role, updated_at = now()
     where id = p_offer_id;
    insert into public.offer_events (offer_id, actor_id, actor_role, type)
      values (p_offer_id, v_uid, v_role, 'decline');

  else
    raise exception 'invalid_action';
  end if;

  -- Notify the counterparty of this action (push is sent separately by the client).
  select full_name into v_actor_name from public.profiles where id = v_uid;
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

  return jsonb_build_object('status', v_new_status::text, 'recipient_id', v_recipient);
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. withdraw_offer — tenant pulls a still-pending offer.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.withdraw_offer(p_offer_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_tenant    uuid;
  v_status    public."OfferStatus";
  v_owner     uuid;
  v_listing   uuid;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;
  select ofr.tenant_id, ofr.status, ofr.listing_id, l.owner_id
    into v_tenant, v_status, v_listing, v_owner
    from public.offers ofr join public.listings l on l.id = ofr.listing_id
   where ofr.id = p_offer_id;
  if v_tenant is null then raise exception 'offer_not_found'; end if;
  if v_tenant <> v_uid then raise exception 'forbidden'; end if;
  if v_status not in ('awaiting_owner', 'awaiting_tenant') then raise exception 'offer_closed'; end if;

  update public.offers set status = 'withdrawn', updated_at = now() where id = p_offer_id;
  insert into public.offer_events (offer_id, actor_id, actor_role, type)
    values (p_offer_id, v_uid, 'tenant', 'withdraw');
  insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    values (
      v_owner, 'offer_withdrawn',
      jsonb_build_object('offer_id', p_offer_id, 'listing_id', v_listing),
      'Offer withdrawn', 'A tenant withdrew their offer.', '/offers/' || p_offer_id
    );
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. get_my_offers — tenant's own threads, newest activity first.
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
      (
        select m.storage_url from public.listing_media m
        where m.listing_id = l.id and m.media_type = 'image'
        order by m.is_primary desc, m.created_at asc limit 1
      ) as cover_url
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
    where ofr.tenant_id = auth.uid()
  ) t;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. owner_list_offers — every offer on the caller's listings, with tenant name.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.owner_list_offers()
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
      p.full_name as tenant_name,
      l.title as listing_title, l.price::text as listing_price
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
    join public.profiles p on p.id = ofr.tenant_id
    where l.owner_id = auth.uid()
  ) t;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 8. get_offer_thread — header + full round history; party-scoped.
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
  where ofr.id = p_offer_id;

  return v_result;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 9. get_offer_contact — post-acceptance contact routing (anti-leakage).
--    High-value listings stay mediated (call center); below-threshold listings
--    reveal the counterparty's direct phone so the two can coordinate a viewing.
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
  v_target       uuid;
  v_name         text;
  v_phone        text;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;
  select ofr.tenant_id, ofr.status, l.owner_id, l.is_high_value
    into v_tenant, v_status, v_owner, v_high_value
    from public.offers ofr join public.listings l on l.id = ofr.listing_id
   where ofr.id = p_offer_id;
  if v_tenant is null then raise exception 'offer_not_found'; end if;
  if v_uid not in (v_tenant, v_owner) then raise exception 'forbidden'; end if;
  if v_status <> 'accepted' then raise exception 'not_accepted'; end if;

  -- Managed marketplace: never reveal direct contact for high-value listings.
  if v_high_value then
    return jsonb_build_object('mode', 'call_center');
  end if;

  -- Reveal the *other* party's direct line.
  v_target := case when v_uid = v_tenant then v_owner else v_tenant end;
  select full_name, phone_number into v_name, v_phone from public.profiles where id = v_target;
  return jsonb_build_object('mode', 'direct', 'name', v_name, 'phone', v_phone);
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 10. Single-unit flag helpers (self-contained; avoids touching the evolved
--     owner_create/update_listing signatures).
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.owner_get_single_unit(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare v_owner uuid; v_val boolean;
begin
  select owner_id, is_single_unit into v_owner, v_val from public.listings where id = p_id;
  if v_owner is null then raise exception 'not_found'; end if;
  if v_owner <> auth.uid() then raise exception 'forbidden'; end if;
  return v_val;
end;
$$;

create or replace function public.owner_set_single_unit(p_id uuid, p_value boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_owner uuid;
begin
  select owner_id into v_owner from public.listings where id = p_id;
  if v_owner is null then raise exception 'not_found'; end if;
  if v_owner <> auth.uid() then raise exception 'forbidden'; end if;
  update public.listings set is_single_unit = coalesce(p_value, true), updated_at = now() where id = p_id;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 11. Grants — all offer RPCs are authenticated-only.
-- ─────────────────────────────────────────────────────────────────────────────
grant execute on function public.submit_offer(uuid, numeric, int, date, int, text, boolean, date) to authenticated;
grant execute on function public.respond_offer(uuid, text, numeric) to authenticated;
grant execute on function public.withdraw_offer(uuid) to authenticated;
grant execute on function public.get_my_offers() to authenticated;
grant execute on function public.owner_list_offers() to authenticated;
grant execute on function public.get_offer_thread(uuid) to authenticated;
grant execute on function public.get_offer_contact(uuid) to authenticated;
grant execute on function public.owner_get_single_unit(uuid) to authenticated;
grant execute on function public.owner_set_single_unit(uuid, boolean) to authenticated;

commit;
