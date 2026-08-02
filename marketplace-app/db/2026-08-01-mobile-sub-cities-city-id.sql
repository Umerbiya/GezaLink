-- Fix: `mobile_sub_cities` (db/2026-07-05-owner-broker-self-listing.sql) never
-- exposed `city_id`, but the mobile client's `fetchSubCities()`
-- (marketplace-app/src/services/supabase/geography-repo.ts) selects
-- `id,city_id,subcity_name,city_name` — every call has been failing with a
-- PostgREST 400 (column city_id does not exist). This breaks the city/subcity
-- picker in the create/edit listing form and, transitively, any screen that
-- bundles `fetchSubCities()` into a Promise.all with other required data
-- (e.g. the owner listing detail screen).
--
-- Purely additive: adds one column to the view, no data/behavior change for
-- existing consumers. APPLY to the shared Supabase project.

begin;

-- New columns must be appended at the end for `create or replace view` to be
-- legal (PostgreSQL rejects reordering/renaming existing view columns).
create or replace view public.mobile_sub_cities as
  select sc.id, sc.name as subcity_name, c.name as city_name, sc.city_id
  from public.sub_cities sc
  join public.cities c on c.id = sc.city_id;

commit;
