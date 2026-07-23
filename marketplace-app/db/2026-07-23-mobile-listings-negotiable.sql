-- Expose is_negotiable on the mobile_listings view (2026-07-23).
--
-- The Property mapper (marketplace-app/src/services/supabase/listings-repo.ts) already
-- reads `is_negotiable`, but the view never selected it, so `select('*')` returned no such
-- column and EVERY listing mapped to isNegotiable=false. That silently broke the tenant
-- "Deals" screen's "Open to offers" section (always empty).
--
-- is_negotiable is a plain boolean with no location-leakage concern (unlike lat/lng/show_map),
-- so it's safe to surface directly. Appended at the END of the column list to satisfy the
-- CREATE OR REPLACE VIEW rule (existing columns must keep their order; new ones go last).

create or replace view public.mobile_listings as
select
  l.id, l.title, l.description, l.price, l.property_type, l.purpose,
  l.is_boosted, l.is_demoted, l.listing_tier, l.ownership_verification_status,
  l.lat, l.lng, l.activated_at, l.last_renewed_at, l.created_at,
  sc.name as subcity_name, c.name as city_name,
  pm.bedrooms, pm.bathrooms, pm.area_sqm,
  pm.has_parking, pm.has_generator, pm.has_water_tank, pm.has_elevator,
  pm.has_security_guard, pm.has_balcony_terrace, pm.is_furnished,
  o.full_name as owner_name,
  case when l.price < 40000 then o.phone_number else null end as owner_phone,
  l.is_negotiable
from public.listings l
join public.sub_cities sc on sc.id = l.sub_city_id
join public.cities c on c.id = sc.city_id
left join public.property_metadata pm on pm.id = l.id
left join public.profiles o on o.id = l.owner_id
where l.is_public = true and l.status = 'active' and l.deleted_at is null;

grant select on public.mobile_listings to anon, authenticated;
