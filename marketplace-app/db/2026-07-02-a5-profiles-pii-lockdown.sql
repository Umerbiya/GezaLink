-- A5: close anon PII leaks (project.md §2.6 Anti-Leak Protocol). Applied 2026-07-02.
--
-- Two leaks fixed:
--  1) public.profiles was anon-SELECTable on ALL columns (incl. phone_number).
--  2) public.mobile_listings exposed owner_phone for EVERY listing, defeating the
--     price-threshold gate that is meant to hide direct contact on high-value listings.
--
-- Safe for the web apps: their only anon-client profiles read is `select('id, role')`
-- and it runs post-session as the `authenticated` role (unchanged here). `authenticated`
-- and `service_role` keep full SELECT.

-- 1. Anon may read only non-PII profile columns (no phone_number / verification dates).
revoke select on public.profiles from anon;
grant select (id, full_name, role, identity_verification_status, created_at, updated_at)
  on public.profiles to anon;

-- 2. Owner phone is exposed through the public listings view ONLY for listings below
--    the anti-leak threshold (direct contact allowed). Above it, the phone is withheld
--    and the tenant must go through the submit_lead flow (§2.6.1). Threshold mirrors the
--    app's appConfig.antiLeakageThresholdEtb (40000); source from SystemConfiguration in prod.
create or replace view public.mobile_listings as
select
  l.id, l.title, l.description, l.price, l.property_type, l.purpose,
  l.is_boosted, l.ownership_verification_status, l.created_at,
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
