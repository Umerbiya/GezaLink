-- A4: expand the public listings view with map coords, tier, demotion, and
-- lifecycle timestamps; give seeded rows real Addis Ababa coordinates.
-- (Real listing ingestion is portal/web-owned; this view already reads the live
-- `listings` table, so admin-created listings flow through automatically.)
-- Applied 2026-07-02 to shared Supabase (axsprpztosatvolqnyvm).

update public.listings set lat = 8.9950, lng = 38.7896 where id = 'a0000000-0000-4000-8000-000000000001';
update public.listings set lat = 8.9700, lng = 38.7400 where id = 'a0000000-0000-4000-8000-000000000002';
update public.listings set lat = 9.0000, lng = 38.7850 where id = 'a0000000-0000-4000-8000-000000000003';
update public.listings set lat = 9.0102, lng = 38.7600 where id = 'a0000000-0000-4000-8000-000000000004';
update public.listings set lat = 8.9650, lng = 38.7450 where id = 'a0000000-0000-4000-8000-000000000005';
update public.listings set lat = 8.9720, lng = 38.7420 where id = 'a0000000-0000-4000-8000-000000000006';

-- Adding columns mid-list requires a drop+recreate (CREATE OR REPLACE only appends).
begin;
drop view if exists public.mobile_listings;
create view public.mobile_listings as
select
  l.id, l.title, l.description, l.price, l.property_type, l.purpose,
  l.is_boosted, l.is_demoted, l.listing_tier, l.ownership_verification_status,
  l.lat, l.lng, l.activated_at, l.last_renewed_at, l.created_at,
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
where l.is_public = true and l.status = 'active' and l.deleted_at is null;
grant select on public.mobile_listings to anon, authenticated;
commit;
