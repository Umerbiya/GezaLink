-- ============================================================================
-- Add is_negotiable, construction_status to owner self-listing RPCs
-- and expose city_id in mobile_sub_cities view.
-- ============================================================================

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. mobile_sub_cities — add city_id for client-side city→subcity cascade
-- ─────────────────────────────────────────────────────────────────────────────
create or replace view public.mobile_sub_cities as
  select sc.id, sc.city_id, sc.name as subcity_name, c.name as city_name
  from public.sub_cities sc
  join public.cities c on c.id = sc.city_id;

grant select on public.mobile_sub_cities to anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. list_cities — lightweight RPC for the city selector
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.list_cities()
returns json
language sql
security definer
set search_path = public
as $$
  select coalesce(json_agg(row_to_json(t) order by t.name), '[]'::json)
  from (select id, name from public.cities) t;
$$;

grant execute on function public.list_cities() to anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. owner_create_listing — add p_is_negotiable, p_construction_status
-- ─────────────────────────────────────────────────────────────────────────────
drop function if exists public.owner_create_listing(text, text, numeric, text, text, uuid, int, int, numeric, boolean, boolean, boolean, boolean, boolean, boolean, boolean);
drop function if exists public.owner_create_listing(text, text, numeric, text, text, uuid, int, int, numeric, boolean, boolean, boolean, boolean, boolean, boolean, boolean, numeric, numeric, int, text);

create or replace function public.owner_create_listing(
  p_title               text,
  p_description         text,
  p_price               numeric,
  p_property_type       text,
  p_purpose             text,
  p_sub_city_id         uuid,
  p_bedrooms            int      default 0,
  p_bathrooms           int      default 0,
  p_area_sqm            numeric  default null,
  p_is_furnished        boolean  default false,
  p_has_parking         boolean  default false,
  p_has_generator       boolean  default false,
  p_has_water_tank      boolean  default false,
  p_has_elevator        boolean  default false,
  p_has_security_guard  boolean  default false,
  p_has_balcony_terrace boolean  default false,
  p_lat                 numeric  default null,
  p_lng                 numeric  default null,
  p_floor_count         int      default 0,
  p_woreda              text     default null,
  p_is_negotiable       boolean  default false,
  p_construction_status text     default 'ready_to_move'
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
  if p_lat is not null and (p_lat < -90 or p_lat > 90) then
    raise exception 'invalid_coordinates';
  end if;
  if p_lng is not null and (p_lng < -180 or p_lng > 180) then
    raise exception 'invalid_coordinates';
  end if;

  insert into public.listings (
    title, description, price, property_type, purpose, sub_city_id,
    is_negotiable, construction_status,
    lat, lng,
    status, listing_tier, is_public, listing_source, owner_id,
    last_renewed_at, created_at, updated_at
  ) values (
    trim(p_title),
    nullif(trim(coalesce(p_description, '')), ''),
    p_price,
    p_property_type::public."PropertyType",
    p_purpose::public."ListingPurpose",
    p_sub_city_id,
    coalesce(p_is_negotiable, false),
    coalesce(p_construction_status, 'ready_to_move')::public."ConstructionStatus",
    p_lat, p_lng,
    'draft', 'tier_1_free', false, 'owner_self_listed', auth.uid(),
    now(), now(), now()
  )
  returning id into v_id;

  insert into public.property_metadata (
    id, bedrooms, bathrooms, area_sqm, floor_count, is_furnished, woreda,
    has_parking, has_generator, has_water_tank, has_elevator,
    has_security_guard, has_balcony_terrace, created_at, updated_at
  ) values (
    v_id,
    coalesce(p_bedrooms, 0), coalesce(p_bathrooms, 0), p_area_sqm,
    coalesce(p_floor_count, 0), coalesce(p_is_furnished, false),
    nullif(trim(coalesce(p_woreda, '')), ''),
    coalesce(p_has_parking, false), coalesce(p_has_generator, false),
    coalesce(p_has_water_tank, false), coalesce(p_has_elevator, false),
    coalesce(p_has_security_guard, false), coalesce(p_has_balcony_terrace, false),
    now(), now()
  );

  return v_id;
end;
$$;

grant execute on function public.owner_create_listing(
  text, text, numeric, text, text, uuid,
  int, int, numeric, boolean, boolean, boolean, boolean, boolean, boolean, boolean,
  numeric, numeric, int, text, boolean, text
) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. owner_update_listing — add p_is_negotiable, p_construction_status
-- ─────────────────────────────────────────────────────────────────────────────
drop function if exists public.owner_update_listing(
  uuid, text, text, numeric, text, text, uuid, int, int, numeric,
  boolean, boolean, boolean, boolean, boolean, boolean, boolean,
  numeric, numeric, int, text
);

create or replace function public.owner_update_listing(
  p_id                  uuid,
  p_title               text,
  p_description         text,
  p_price               numeric,
  p_property_type       text,
  p_purpose             text,
  p_sub_city_id         uuid,
  p_bedrooms            int      default 0,
  p_bathrooms           int      default 0,
  p_area_sqm            numeric  default null,
  p_is_furnished        boolean  default false,
  p_has_parking         boolean  default false,
  p_has_generator       boolean  default false,
  p_has_water_tank      boolean  default false,
  p_has_elevator        boolean  default false,
  p_has_security_guard  boolean  default false,
  p_has_balcony_terrace boolean  default false,
  p_lat                 numeric  default null,
  p_lng                 numeric  default null,
  p_floor_count         int      default 0,
  p_woreda              text     default null,
  p_is_negotiable       boolean  default false,
  p_construction_status text     default 'ready_to_move'
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner   uuid;
  v_status  public."ListingStatus";
  v_new     public."ListingStatus";
begin
  select owner_id, status into v_owner, v_status
  from public.listings where id = p_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if v_status not in ('draft', 'pending_verification', 'active') then
    raise exception 'invalid_status';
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
  if p_lat is not null and (p_lat < -90 or p_lat > 90) then
    raise exception 'invalid_coordinates';
  end if;
  if p_lng is not null and (p_lng < -180 or p_lng > 180) then
    raise exception 'invalid_coordinates';
  end if;

  v_new := case when v_status = 'active'
                then 'pending_verification'::public."ListingStatus"
                else v_status end;

  update public.listings set
    title                = trim(p_title),
    description          = nullif(trim(coalesce(p_description, '')), ''),
    price                = p_price,
    property_type        = p_property_type::public."PropertyType",
    purpose              = p_purpose::public."ListingPurpose",
    sub_city_id          = p_sub_city_id,
    is_negotiable        = coalesce(p_is_negotiable, false),
    construction_status  = coalesce(p_construction_status, 'ready_to_move')::public."ConstructionStatus",
    lat                  = p_lat,
    lng                  = p_lng,
    status               = v_new,
    updated_at           = now()
  where id = p_id;

  insert into public.property_metadata (
    id, bedrooms, bathrooms, area_sqm, floor_count, is_furnished, woreda,
    has_parking, has_generator, has_water_tank, has_elevator,
    has_security_guard, has_balcony_terrace, created_at, updated_at
  ) values (
    p_id,
    coalesce(p_bedrooms, 0), coalesce(p_bathrooms, 0), p_area_sqm,
    coalesce(p_floor_count, 0), coalesce(p_is_furnished, false),
    nullif(trim(coalesce(p_woreda, '')), ''),
    coalesce(p_has_parking, false), coalesce(p_has_generator, false),
    coalesce(p_has_water_tank, false), coalesce(p_has_elevator, false),
    coalesce(p_has_security_guard, false), coalesce(p_has_balcony_terrace, false),
    now(), now()
  )
  on conflict (id) do update set
    bedrooms              = excluded.bedrooms,
    bathrooms             = excluded.bathrooms,
    area_sqm              = excluded.area_sqm,
    floor_count           = excluded.floor_count,
    is_furnished          = excluded.is_furnished,
    woreda                = excluded.woreda,
    has_parking           = excluded.has_parking,
    has_generator         = excluded.has_generator,
    has_water_tank        = excluded.has_water_tank,
    has_elevator          = excluded.has_elevator,
    has_security_guard    = excluded.has_security_guard,
    has_balcony_terrace   = excluded.has_balcony_terrace,
    updated_at            = now();

  return v_new::text;
end;
$$;

grant execute on function public.owner_update_listing(
  uuid, text, text, numeric, text, text, uuid,
  int, int, numeric, boolean, boolean, boolean, boolean, boolean, boolean, boolean,
  numeric, numeric, int, text, boolean, text
) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. owner_get_listing — include is_negotiable, construction_status
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.owner_get_listing(p_id uuid)
returns json
language sql
security definer
set search_path = public
as $$
  select row_to_json(t)
  from (
    select
      l.id, l.title, l.description, l.price::text as price,
      l.property_type::text as property_type, l.purpose::text as purpose,
      l.sub_city_id, l.status::text as status,
      l.lat::text as lat, l.lng::text as lng,
      l.is_negotiable,
      l.construction_status::text as construction_status,
      pm.bedrooms, pm.bathrooms, pm.area_sqm::text as area_sqm,
      pm.floor_count, pm.woreda,
      pm.is_furnished, pm.has_parking, pm.has_generator, pm.has_water_tank,
      pm.has_elevator, pm.has_security_guard, pm.has_balcony_terrace
    from public.listings l
    left join public.property_metadata pm on pm.id = l.id
    where l.id = p_id and l.owner_id = auth.uid() and l.deleted_at is null
  ) t;
$$;

grant execute on function public.owner_get_listing(uuid) to authenticated;

commit;
