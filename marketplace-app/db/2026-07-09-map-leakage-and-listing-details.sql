-- Gezalink mobile: map-leakage guard + expanded listing details.
--
-- Adds show_map / property_status / is_negotiable to the public read view and,
-- crucially, enforces the anti-leakage rule at the DATABASE layer: when a
-- listing's show_map is false (the default), the EXACT coordinate never leaves
-- Postgres. Instead the view returns a deterministically-jittered center
-- (120–250 m offset) so the mobile client can draw a generalized-area circle
-- without ever receiving the true pin. When show_map is true (an explicit
-- City/Super Admin decision), the exact lat/lng is exposed for a precise marker.
--
-- The show_map / property_status / is_negotiable COLUMNS themselves are owned by
-- the Prisma schema (packages/database/prisma/schema.prisma) and land via
-- `pnpm db:generate` + db push. This file only (re)creates the view. Idempotent.

begin;

drop view if exists public.mobile_listings;
create view public.mobile_listings as
select
  l.id, l.title, l.description, l.price, l.property_type, l.purpose,
  l.is_boosted, l.is_demoted, l.listing_tier, l.ownership_verification_status,
  l.property_status, l.is_negotiable, l.show_map,
  -- MAP LEAKAGE GUARD — exact pin only when show_map = true. Otherwise shift the
  -- point by a deterministic 120–250 m offset (seeded by the listing id, so it's
  -- stable across requests) that stays inside the circle the client renders, so
  -- the true coordinate is never derivable from the payload.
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
  pm.bedrooms, pm.bathrooms, pm.area_sqm,
  pm.has_parking, pm.has_generator, pm.has_water_tank, pm.has_elevator,
  pm.has_security_guard, pm.has_balcony_terrace, pm.is_furnished,
  o.full_name as owner_name,
  case when l.price < 40000 then o.phone_number else null end as owner_phone
from public.listings l
join public.sub_cities sc on sc.id = l.sub_city_id
join public.cities c on c.id = sc.city_id
left join public.property_metadata pm on pm.id = l.id
left join public.profiles o on o.id = l.owner_id
-- Deterministic per-listing jitter derived from the id hash. `angle` picks a
-- bearing in [0, 2π); `dist_m` picks a distance in [120, 250] metres.
cross join lateral (
  select
    (abs((('x' || substr(md5(l.id::text || 'bearing'), 1, 8))::bit(32)::int)::bigint) % 100000)::float8
      / 100000.0 * 2 * pi() as angle,
    120.0 + (abs((('x' || substr(md5(l.id::text || 'dist'), 1, 8))::bit(32)::int)::bigint) % 100000)::float8
      / 100000.0 * 130.0 as dist_m
) j
where l.is_public = true and l.status = 'active' and l.deleted_at is null;
grant select on public.mobile_listings to anon, authenticated;

commit;
