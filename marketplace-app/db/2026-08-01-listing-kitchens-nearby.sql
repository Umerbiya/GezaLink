-- Gezalink mobile: add kitchens + nearby facilities (schools / hospitals / markets)
-- to property metadata, the public read view, and the owner self-listing RPCs.
--
-- SEED-THEN-DROP: the new columns are added WITH a default so every existing property
-- is backfilled (seeded) in one shot, then the default is dropped so NEW listings persist
-- exactly what the form supplies (or NULL) instead of silently inheriting the seed value.
--
-- This view definition is a SUPERSET of 2026-08-01-mobile-listings-floor-woreda-construction
-- (it also selects floor_count / woreda / construction_status), so applying just this file
-- fully updates the view. Idempotent; re-runnable.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. property_metadata columns — add + seed existing rows, then drop the default
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.property_metadata
  add column if not exists kitchens         int default 1,
  add column if not exists nearby_schools   int default 1,
  add column if not exists nearby_hospitals int default 1,
  add column if not exists nearby_markets   int default 1;

-- Backfill rows where the column already existed nullable (e.g. added via `prisma db
-- push` before this migration ran), so every current property ends up seeded.
update public.property_metadata set
  kitchens         = coalesce(kitchens, 1),
  nearby_schools   = coalesce(nearby_schools, 1),
  nearby_hospitals = coalesce(nearby_hospitals, 1),
  nearby_markets   = coalesce(nearby_markets, 1);

alter table public.property_metadata
  alter column kitchens         drop default,
  alter column nearby_schools   drop default,
  alter column nearby_hospitals drop default,
  alter column nearby_markets   drop default;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. mobile_listings view — expose the new details (superset of the earlier view)
-- ─────────────────────────────────────────────────────────────────────────────
drop view if exists public.mobile_listings;
create view public.mobile_listings as
select
  l.id, l.title, l.description, l.price, l.property_type, l.purpose,
  l.is_boosted, l.is_demoted, l.listing_tier, l.ownership_verification_status,
  l.construction_status, l.is_negotiable, l.show_map,
  case
    when l.show_map or l.lat is null then l.lat
    else l.lat + (j.dist_m * cos(j.angle)) / 111320.0
  end as lat,
  case
    when l.show_map or l.lng is null or l.lat is null then l.lng
    else l.lng + (j.dist_m * sin(j.angle)) / (111320.0 * cos(radians(l.lat)))
  end as lng,
  l.activated_at, l.last_renewed_at, l.created_at,
  sc.name as subcity_name, c.name as city_name,
  pm.bedrooms, pm.bathrooms, pm.kitchens, pm.area_sqm, pm.floor_count, pm.woreda,
  pm.nearby_schools, pm.nearby_hospitals, pm.nearby_markets,
  pm.has_parking, pm.has_generator, pm.has_water_tank, pm.has_elevator,
  pm.has_security_guard, pm.has_balcony_terrace, pm.is_furnished,
  o.full_name as owner_name,
  case when l.price < 40000 then o.phone_number else null end as owner_phone
from public.listings l
join public.sub_cities sc on sc.id = l.sub_city_id
join public.cities c on c.id = sc.city_id
left join public.property_metadata pm on pm.id = l.id
left join public.profiles o on o.id = l.owner_id
cross join lateral (
  select
    (abs((('x' || substr(md5(l.id::text || 'bearing'), 1, 8))::bit(32)::int)::bigint) % 100000)::float8
      / 100000.0 * 2 * pi() as angle,
    120.0 + (abs((('x' || substr(md5(l.id::text || 'dist'), 1, 8))::bit(32)::int)::bigint) % 100000)::float8
      / 100000.0 * 130.0 as dist_m
) j
where l.is_public = true and l.status = 'active' and l.deleted_at is null;
grant select on public.mobile_listings to anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. owner_create_listing — append p_kitchens + p_nearby_* (all optional)
-- ─────────────────────────────────────────────────────────────────────────────
drop function if exists public.owner_create_listing(text, text, numeric, text, text, uuid, int, int, numeric, boolean, boolean, boolean, boolean, boolean, boolean, boolean, numeric, numeric, int, text, boolean, text, int, int, int, int);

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
  p_construction_status text     default 'ready_to_move',
  p_kitchens            int      default null,
  p_nearby_schools      int      default null,
  p_nearby_hospitals    int      default null,
  p_nearby_markets      int      default null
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
    id, bedrooms, bathrooms, kitchens, area_sqm, floor_count, is_furnished, woreda,
    nearby_schools, nearby_hospitals, nearby_markets,
    has_parking, has_generator, has_water_tank, has_elevator,
    has_security_guard, has_balcony_terrace, created_at, updated_at
  ) values (
    v_id,
    coalesce(p_bedrooms, 0), coalesce(p_bathrooms, 0), p_kitchens, p_area_sqm,
    coalesce(p_floor_count, 0), coalesce(p_is_furnished, false),
    nullif(trim(coalesce(p_woreda, '')), ''),
    p_nearby_schools, p_nearby_hospitals, p_nearby_markets,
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
  numeric, numeric, int, text, boolean, text, int, int, int, int
) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. owner_update_listing — append p_kitchens + p_nearby_*
-- ─────────────────────────────────────────────────────────────────────────────
drop function if exists public.owner_update_listing(
  uuid, text, text, numeric, text, text, uuid, int, int, numeric,
  boolean, boolean, boolean, boolean, boolean, boolean, boolean,
  numeric, numeric, int, text, boolean, text, int, int, int, int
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
  p_construction_status text     default 'ready_to_move',
  p_kitchens            int      default null,
  p_nearby_schools      int      default null,
  p_nearby_hospitals    int      default null,
  p_nearby_markets      int      default null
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
    id, bedrooms, bathrooms, kitchens, area_sqm, floor_count, is_furnished, woreda,
    nearby_schools, nearby_hospitals, nearby_markets,
    has_parking, has_generator, has_water_tank, has_elevator,
    has_security_guard, has_balcony_terrace, created_at, updated_at
  ) values (
    p_id,
    coalesce(p_bedrooms, 0), coalesce(p_bathrooms, 0), p_kitchens, p_area_sqm,
    coalesce(p_floor_count, 0), coalesce(p_is_furnished, false),
    nullif(trim(coalesce(p_woreda, '')), ''),
    p_nearby_schools, p_nearby_hospitals, p_nearby_markets,
    coalesce(p_has_parking, false), coalesce(p_has_generator, false),
    coalesce(p_has_water_tank, false), coalesce(p_has_elevator, false),
    coalesce(p_has_security_guard, false), coalesce(p_has_balcony_terrace, false),
    now(), now()
  )
  on conflict (id) do update set
    bedrooms              = excluded.bedrooms,
    bathrooms             = excluded.bathrooms,
    kitchens              = excluded.kitchens,
    area_sqm              = excluded.area_sqm,
    floor_count           = excluded.floor_count,
    is_furnished          = excluded.is_furnished,
    woreda                = excluded.woreda,
    nearby_schools        = excluded.nearby_schools,
    nearby_hospitals      = excluded.nearby_hospitals,
    nearby_markets        = excluded.nearby_markets,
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
  numeric, numeric, int, text, boolean, text, int, int, int, int
) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. owner_get_listing — return the new fields for the edit form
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
      pm.bedrooms, pm.bathrooms, pm.kitchens, pm.area_sqm::text as area_sqm,
      pm.floor_count, pm.woreda,
      pm.nearby_schools, pm.nearby_hospitals, pm.nearby_markets,
      pm.is_furnished, pm.has_parking, pm.has_generator, pm.has_water_tank,
      pm.has_elevator, pm.has_security_guard, pm.has_balcony_terrace
    from public.listings l
    left join public.property_metadata pm on pm.id = l.id
    where l.id = p_id and l.owner_id = auth.uid() and l.deleted_at is null
  ) t;
$$;

grant execute on function public.owner_get_listing(uuid) to authenticated;

commit;
