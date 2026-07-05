-- Gezalink mobile: owner self-listing + broker hub.
--
-- Adds the write-path the mobile app needs (it talks to Supabase directly, so
-- everything goes through SECURITY DEFINER RPCs scoped to auth.uid(), mirroring
-- submit_lead / request_showing). Idempotent — safe to re-run.
--
-- APPLY THIS to the shared Supabase project before shipping the owner/broker UI.
-- Review the role-promotion + listing-insert logic against your RLS posture.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Public sub-city lookup (for the listing-location picker).
-- ─────────────────────────────────────────────────────────────────────────────
create or replace view public.mobile_sub_cities as
  select sc.id, sc.name as subcity_name, c.name as city_name
  from public.sub_cities sc
  join public.cities c on c.id = sc.city_id;

grant select on public.mobile_sub_cities to anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Broker applications (self-serve request; admin activates later).
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.broker_applications (
  id           uuid primary key default gen_random_uuid(),
  applicant_id uuid not null references public.profiles(id) on delete cascade,
  phone        text not null,
  sub_city_id  uuid not null references public.sub_cities(id),
  note         text,
  status       text not null default 'pending',  -- pending | approved | rejected
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index if not exists uq_broker_app_pending
  on public.broker_applications (applicant_id)
  where status = 'pending';

alter table public.broker_applications enable row level security;
-- All access is via SECURITY DEFINER RPCs below; deny direct table access.
revoke all on public.broker_applications from anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Owner self-listing RPCs.
-- ─────────────────────────────────────────────────────────────────────────────

-- Promote the signed-in tenant to a direct_owner so they can self-list.
create or replace function public.become_owner()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public."UserRole";
begin
  if auth.uid() is null then
    raise exception 'unauthenticated';
  end if;

  select role into v_role from public.profiles where id = auth.uid();
  if v_role is null then
    raise exception 'profile_not_found';
  end if;

  -- Only elevate a plain tenant; never downgrade an admin/broker.
  if v_role = 'tenant' then
    update public.profiles
      set role = 'direct_owner', updated_at = now()
      where id = auth.uid();
    return 'direct_owner';
  end if;

  return v_role::text;
end;
$$;

-- Create a draft listing owned by the caller, plus its property metadata.
create or replace function public.owner_create_listing(
  p_title          text,
  p_description    text,
  p_price          numeric,
  p_property_type  text,
  p_purpose        text,
  p_sub_city_id    uuid,
  p_bedrooms       int  default 0,
  p_bathrooms      int  default 0,
  p_area_sqm       numeric default null,
  p_is_furnished   boolean default false,
  p_has_parking    boolean default false,
  p_has_generator  boolean default false,
  p_has_water_tank boolean default false,
  p_has_elevator   boolean default false,
  p_has_security_guard boolean default false,
  p_has_balcony_terrace boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public."UserRole";
  v_id   uuid;
begin
  if auth.uid() is null then
    raise exception 'unauthenticated';
  end if;

  select role into v_role from public.profiles where id = auth.uid();
  if v_role is null or v_role not in ('direct_owner', 'local_broker') then
    raise exception 'not_an_owner';
  end if;

  if p_title is null or length(trim(p_title)) < 10 then
    raise exception 'invalid_title';
  end if;
  if p_price is null or p_price <= 0 then
    raise exception 'invalid_price';
  end if;
  if not exists (select 1 from public.sub_cities where id = p_sub_city_id) then
    raise exception 'invalid_sub_city';
  end if;

  insert into public.listings (
    title, description, price, property_type, purpose, sub_city_id,
    status, listing_tier, is_public, listing_source, owner_id,
    last_renewed_at, created_at, updated_at
  ) values (
    trim(p_title), nullif(trim(coalesce(p_description, '')), ''), p_price,
    p_property_type::public."PropertyType", p_purpose::public."ListingPurpose", p_sub_city_id,
    'draft', 'tier_1_free', false, 'owner_self_listed', auth.uid(),
    now(), now(), now()
  )
  returning id into v_id;

  insert into public.property_metadata (
    id, bedrooms, bathrooms, area_sqm, is_furnished,
    has_parking, has_generator, has_water_tank, has_elevator,
    has_security_guard, has_balcony_terrace, created_at, updated_at
  ) values (
    v_id, coalesce(p_bedrooms, 0), coalesce(p_bathrooms, 0), p_area_sqm, coalesce(p_is_furnished, false),
    coalesce(p_has_parking, false), coalesce(p_has_generator, false), coalesce(p_has_water_tank, false),
    coalesce(p_has_elevator, false), coalesce(p_has_security_guard, false),
    coalesce(p_has_balcony_terrace, false), now(), now()
  );

  return v_id;
end;
$$;

-- Move a draft the caller owns into review.
create or replace function public.owner_submit_listing(p_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_status public."ListingStatus";
begin
  select owner_id, status into v_owner, v_status from public.listings where id = p_id;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if v_status <> 'draft' then
    raise exception 'invalid_status';
  end if;

  update public.listings
    set status = 'pending_verification', updated_at = now()
    where id = p_id;

  return 'pending_verification';
end;
$$;

-- Soft-delete a listing the caller owns.
create or replace function public.owner_delete_listing(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
begin
  select owner_id into v_owner from public.listings where id = p_id;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  update public.listings
    set deleted_at = now(), is_public = false, updated_at = now()
    where id = p_id;
end;
$$;

-- List the caller's own listings (owner or broker-sourced), newest first.
create or replace function public.get_my_listings()
returns json
language sql
security definer
set search_path = public
as $$
  select coalesce(json_agg(row_to_json(t) order by t.created_at desc), '[]'::json)
  from (
    select
      l.id, l.title, l.price::text as price, l.purpose::text as purpose,
      l.property_type::text as property_type, l.status::text as status,
      l.is_public, l.is_boosted, l.is_demoted, l.created_at,
      sc.name as subcity_name,
      (
        select m.storage_url from public.listing_media m
        where m.listing_id = l.id
        order by m.is_primary desc, m.created_at asc
        limit 1
      ) as cover_url
    from public.listings l
    join public.sub_cities sc on sc.id = l.sub_city_id
    where l.owner_id = auth.uid() and l.deleted_at is null
  ) t;
$$;

grant execute on function public.become_owner() to authenticated;
grant execute on function public.owner_create_listing(text, text, numeric, text, text, uuid, int, int, numeric, boolean, boolean, boolean, boolean, boolean, boolean, boolean) to authenticated;
grant execute on function public.owner_submit_listing(uuid) to authenticated;
grant execute on function public.owner_delete_listing(uuid) to authenticated;
grant execute on function public.get_my_listings() to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Broker RPCs.
-- ─────────────────────────────────────────────────────────────────────────────

-- Current user's broker standing: role + any pending/last application.
create or replace function public.get_broker_status()
returns json
language sql
security definer
set search_path = public
as $$
  select json_build_object(
    'role', (select role::text from public.profiles where id = auth.uid()),
    'application_status', (
      select status from public.broker_applications
      where applicant_id = auth.uid()
      order by created_at desc limit 1
    )
  );
$$;

-- Submit a broker application (activation is done later by an admin).
create or replace function public.apply_for_broker(
  p_phone       text,
  p_sub_city_id uuid,
  p_note        text default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public."UserRole";
begin
  if auth.uid() is null then
    raise exception 'unauthenticated';
  end if;

  select role into v_role from public.profiles where id = auth.uid();
  if v_role = 'local_broker' then
    raise exception 'already_broker';
  end if;
  if not exists (select 1 from public.sub_cities where id = p_sub_city_id) then
    raise exception 'invalid_sub_city';
  end if;
  if exists (
    select 1 from public.broker_applications
    where applicant_id = auth.uid() and status = 'pending'
  ) then
    raise exception 'application_pending';
  end if;

  insert into public.broker_applications (applicant_id, phone, sub_city_id, note)
    values (auth.uid(), p_phone, p_sub_city_id, nullif(trim(coalesce(p_note, '')), ''));

  return 'pending';
end;
$$;

-- Read-only broker dashboard (listing counts + profile facts).
create or replace function public.get_broker_dashboard()
returns json
language sql
security definer
set search_path = public
as $$
  select case
    when not exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'local_broker'
    ) then null
    else json_build_object(
      'full_name', (select full_name from public.profiles where id = auth.uid()),
      'tier', (select tier::text from public.local_broker_profiles where id = auth.uid()),
      'subcity_name', (
        select sc.name from public.local_broker_profiles b
        join public.sub_cities sc on sc.id = b.primary_sub_city_id
        where b.id = auth.uid()
      ),
      'performance_rating', (select performance_rating::text from public.local_broker_profiles where id = auth.uid()),
      'compliance_flag', (select compliance_flag from public.local_broker_profiles where id = auth.uid()),
      'active_listings', (
        select count(*) from public.listings
        where local_broker_id = auth.uid() and status = 'active' and deleted_at is null
      ),
      'pending_listings', (
        select count(*) from public.listings
        where local_broker_id = auth.uid() and status = 'pending_verification' and deleted_at is null
      ),
      'draft_listings', (
        select count(*) from public.listings
        where local_broker_id = auth.uid() and status = 'draft' and deleted_at is null
      )
    )
  end;
$$;

grant execute on function public.get_broker_status() to authenticated;
grant execute on function public.apply_for_broker(text, uuid, text) to authenticated;
grant execute on function public.get_broker_dashboard() to authenticated;

commit;
