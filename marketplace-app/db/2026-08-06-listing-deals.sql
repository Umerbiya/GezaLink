-- Gezalink mobile: real "Deals" — owner-set, time-limited price drops + a public
-- signal of live negotiation activity (offer counts) on negotiable listings.
--
-- "Active deal" is a pure function of two columns (deal_price, deal_expires_at) compared
-- against now() — no cron/background sweep needed to "flip" anything; the view and the
-- mobile client both compute it at read time. Mirrors how is_demoted/boost expiry are
-- already time-comparisons rather than cron-flipped state elsewhere in this schema.
--
-- Offer counts are served by a dedicated narrow RPC (get_public_offer_counts), NOT baked
-- into mobile_listings, so the hot-path listing browse query never pays for a
-- count(*) over offers — only screens that actually show the count call it.
--
-- RLS pattern: listings already has broad read access via mobile_listings; offers stays
-- locked (RLS on, zero policies, SECURITY DEFINER only) per db/2026-08-01-offers.sql —
-- this file adds one more definer RPC on top rather than opening a policy.
--
-- Idempotent — safe to re-run. APPLY THIS to the shared Supabase project before shipping
-- the deals UI.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. listings — deal_price / deal_expires_at / deal_started_at.
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.listings
  add column if not exists deal_price numeric,
  add column if not exists deal_expires_at timestamptz,
  add column if not exists deal_started_at timestamptz;

do $$ begin
  alter table public.listings
    add constraint listings_deal_price_below_asking
    check (deal_price is null or deal_price < price);
exception when duplicate_object then null; end $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. mobile_listings — expose deal_price / deal_expires_at (superset of the
--    2026-08-02-nearby-facility-names.sql view; appended at the end).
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
  case when l.price < 40000 then o.phone_number else null end as owner_phone,
  l.deal_price, l.deal_expires_at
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
-- 3. owner_create_listing — append p_deal_price, p_deal_expires_at.
--    Current live signature per 2026-08-06-restrict-broker-owner-listing.sql.
-- ─────────────────────────────────────────────────────────────────────────────
drop function if exists public.owner_create_listing(
  text, text, numeric, text, text, uuid,
  int, int, numeric, boolean, boolean, boolean, boolean, boolean, boolean, boolean,
  numeric, numeric, int, text, boolean, text, int, text[], text[], text[]
);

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
  p_nearby_schools      text[]   default null,
  p_nearby_hospitals    text[]   default null,
  p_nearby_markets      text[]   default null,
  p_deal_price          numeric  default null,
  p_deal_expires_at     timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role     public."UserRole";
  v_is_owner boolean;
  v_id       uuid;
begin
  if auth.uid() is null then
    raise exception 'unauthenticated';
  end if;

  select role, is_owner into v_role, v_is_owner from public.profiles where id = auth.uid();
  if v_role is null then
    raise exception 'not_an_owner';
  end if;
  -- Brokers list exclusively via partner-app; never through the marketplace flow.
  if v_role = 'local_broker' then
    raise exception 'broker_not_allowed';
  end if;
  if coalesce(v_is_owner, false) = false and v_role <> 'direct_owner' then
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
  if p_deal_price is not null and (p_deal_price <= 0 or p_deal_price >= p_price) then
    raise exception 'invalid_deal_price';
  end if;
  if p_deal_price is not null and p_deal_expires_at is null then
    raise exception 'deal_needs_expiry';
  end if;
  if p_deal_expires_at is not null and p_deal_expires_at <= now() then
    raise exception 'deal_expiry_in_past';
  end if;
  if p_deal_expires_at is not null and p_deal_expires_at > now() + interval '30 days' then
    raise exception 'deal_duration_too_long';
  end if;

  insert into public.listings (
    title, description, price, property_type, purpose, sub_city_id,
    is_negotiable, construction_status,
    lat, lng,
    status, listing_tier, is_public, listing_source, owner_id,
    last_renewed_at, created_at, updated_at,
    deal_price, deal_expires_at, deal_started_at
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
    now(), now(), now(),
    p_deal_price, p_deal_expires_at, case when p_deal_price is not null then now() else null end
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
  numeric, numeric, int, text, boolean, text, int, text[], text[], text[], numeric, timestamptz
) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. owner_update_listing — append p_deal_price, p_deal_expires_at. Clearing a
--    deal is done by passing p_deal_price := null (owner_clear_deal below is a
--    lighter one-tap path that doesn't require resubmitting the whole form).
-- ─────────────────────────────────────────────────────────────────────────────
drop function if exists public.owner_update_listing(
  uuid, text, text, numeric, text, text, uuid,
  int, int, numeric, boolean, boolean, boolean, boolean, boolean, boolean, boolean,
  numeric, numeric, int, text, boolean, text, int, text[], text[], text[]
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
  p_nearby_schools      text[]   default null,
  p_nearby_hospitals    text[]   default null,
  p_nearby_markets      text[]   default null,
  p_deal_price          numeric  default null,
  p_deal_expires_at     timestamptz default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner            uuid;
  v_status           public."ListingStatus";
  v_new              public."ListingStatus";
  v_prev_deal_price  numeric;
  v_prev_deal_expiry timestamptz;
  v_deal_started_at  timestamptz;
begin
  select owner_id, status, deal_price, deal_expires_at
    into v_owner, v_status, v_prev_deal_price, v_prev_deal_expiry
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
  if p_deal_price is not null and (p_deal_price <= 0 or p_deal_price >= p_price) then
    raise exception 'invalid_deal_price';
  end if;
  if p_deal_price is not null and p_deal_expires_at is null then
    raise exception 'deal_needs_expiry';
  end if;
  if p_deal_expires_at is not null and p_deal_expires_at <= now() then
    raise exception 'deal_expiry_in_past';
  end if;
  if p_deal_expires_at is not null and p_deal_expires_at > now() + interval '30 days' then
    raise exception 'deal_duration_too_long';
  end if;

  v_new := case when v_status = 'active'
                then 'pending_verification'::public."ListingStatus"
                else v_status end;

  -- Reset the deal clock only when the deal is newly set or its terms changed;
  -- an unchanged deal keeps its original deal_started_at.
  v_deal_started_at := case
    when p_deal_price is null then null
    when v_prev_deal_price is distinct from p_deal_price
      or v_prev_deal_expiry is distinct from p_deal_expires_at then now()
    else (select deal_started_at from public.listings where id = p_id)
  end;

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
    deal_price           = p_deal_price,
    deal_expires_at      = p_deal_expires_at,
    deal_started_at      = v_deal_started_at,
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
  numeric, numeric, int, text, boolean, text, int, text[], text[], text[], numeric, timestamptz
) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. owner_get_listing — include deal_price / deal_expires_at for the edit form.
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
      l.deal_price::text as deal_price, l.deal_expires_at,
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

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. owner_clear_deal — one-tap "End deal now" (mirrors owner_renew_listing).
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.owner_clear_deal(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
begin
  select owner_id into v_owner from public.listings where id = p_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  update public.listings
    set deal_price = null, deal_expires_at = null, deal_started_at = null, updated_at = now()
    where id = p_id;
end;
$$;

grant execute on function public.owner_clear_deal(uuid) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. get_public_offer_counts — safe aggregate (no PII) of live negotiation
--    activity per listing, for the tenant-facing "N people negotiating" signal.
--    offers/offer_events stay RLS-locked with zero policies (2026-08-01-offers.sql);
--    this is one more SECURITY DEFINER RPC on top, scoped to a count only.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.get_public_offer_counts(p_listing_ids uuid[])
returns table(listing_id uuid, offer_count int)
language sql
security definer
set search_path = public
as $$
  select o.listing_id, count(*)::int as offer_count
  from public.offers o
  where o.listing_id = any(p_listing_ids)
    and o.status in ('awaiting_owner', 'awaiting_tenant')
  group by o.listing_id;
$$;

grant execute on function public.get_public_offer_counts(uuid[]) to anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 8. get_my_listings — include deal_price / deal_expires_at ("My Listings" badge
--    + "End deal now" action). Otherwise identical to 2026-07-06-owner-listing-manage.sql.
-- ─────────────────────────────────────────────────────────────────────────────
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
      l.last_renewed_at, l.activated_at,
      l.deal_price::text as deal_price, l.deal_expires_at,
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

grant execute on function public.get_my_listings() to authenticated;

commit;
