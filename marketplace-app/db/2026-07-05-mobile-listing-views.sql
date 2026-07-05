-- Gezalink mobile: public listing read views, WITHOUT the environment-specific demo seed.
--
-- The original view DDL lived inside 2026-07-02-listings-public-read-and-seed.sql (base),
-- a4-listings-view-expand.sql (coords/tier/demotion), and a5-profiles-pii-lockdown.sql
-- (owner_phone gating). Those seed rows hard-code sub_city_id/owner_id from a DIFFERENT
-- Supabase instance, so they FK-fail on axsprpztosatvolqnyvm. This file reproduces only
-- the final view + grant + profiles-PII-lockdown DDL (a4's mobile_listings already includes
-- the a5 owner_phone gating), so public browse reads REAL (owner-created) listings. Idempotent.

begin;

-- Final mobile_listings (a4): map coords, tier, demotion + PII-gated owner_phone.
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

-- mobile_listing_media (base): media for public+active listings (no watermark filter,
-- so owner-uploaded photos — stored with watermark_status='applied' — surface).
create or replace view public.mobile_listing_media as
select lm.listing_id, lm.storage_url, lm.is_primary
from public.listing_media lm
join public.listings l on l.id = lm.listing_id
where l.is_public = true and l.status = 'active' and l.deleted_at is null;
grant select on public.mobile_listing_media to anon, authenticated;

-- a5 profiles PII lockdown: anon may read only non-PII profile columns.
revoke select on public.profiles from anon;
grant select (id, full_name, role, identity_verification_status, created_at, updated_at)
  on public.profiles to anon;

commit;
