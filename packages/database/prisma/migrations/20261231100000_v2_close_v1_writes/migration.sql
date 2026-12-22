-- dec-22 SEC-01: the nine v1 `owner_*` write functions become `gone_upgrade_required` stubs.
--
-- They were still executable by `authenticated` and still routed (`/v1/owner/...`), next to the v2 doors, and they skipped what those
-- doors enforce: `owner_update_listing` rewrote a live listing with no revision, no review and no text policy; `owner_renew_listing`
-- moved `ranked_at` (the paid Refresh boost) for free and without limit; `owner_submit_listing` skipped the verified phone, the checks
-- and the posting fee; the media ones changed the photos of a live listing with no review (R3.5).
--
-- No current client calls them (the lister screens use the contract-first `listings.*` endpoints), so only an old build loses anything.
-- Same signatures and defaults, so the routes, `signatures.generated.ts` and the generated client do not change, and privileges are kept
-- by CREATE OR REPLACE. apps/api answers 410 until S7.3 removes the routes and the functions. The `owner_*` reads are not touched.

CREATE OR REPLACE FUNCTION public.owner_create_listing(p_title text, p_description text, p_price numeric, p_property_type text, p_purpose text, p_sub_city_id uuid, p_bedrooms integer DEFAULT 0, p_bathrooms integer DEFAULT 0, p_area_sqm numeric DEFAULT NULL::numeric, p_is_furnished boolean DEFAULT false, p_has_parking boolean DEFAULT false, p_has_generator boolean DEFAULT false, p_has_water_tank boolean DEFAULT false, p_has_elevator boolean DEFAULT false, p_has_security_guard boolean DEFAULT false, p_has_balcony_terrace boolean DEFAULT false, p_lat numeric DEFAULT NULL::numeric, p_lng numeric DEFAULT NULL::numeric, p_floor_count integer DEFAULT 0, p_woreda text DEFAULT NULL::text, p_is_negotiable boolean DEFAULT false, p_construction_status text DEFAULT 'ready_to_move'::text, p_kitchens integer DEFAULT NULL::integer, p_nearby_schools text[] DEFAULT NULL::text[], p_nearby_hospitals text[] DEFAULT NULL::text[], p_nearby_markets text[] DEFAULT NULL::text[], p_deal_price numeric DEFAULT NULL::numeric, p_deal_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.owner_update_listing(p_id uuid, p_title text, p_description text, p_price numeric, p_property_type text, p_purpose text, p_sub_city_id uuid, p_bedrooms integer DEFAULT 0, p_bathrooms integer DEFAULT 0, p_area_sqm numeric DEFAULT NULL::numeric, p_is_furnished boolean DEFAULT false, p_has_parking boolean DEFAULT false, p_has_generator boolean DEFAULT false, p_has_water_tank boolean DEFAULT false, p_has_elevator boolean DEFAULT false, p_has_security_guard boolean DEFAULT false, p_has_balcony_terrace boolean DEFAULT false, p_lat numeric DEFAULT NULL::numeric, p_lng numeric DEFAULT NULL::numeric, p_floor_count integer DEFAULT 0, p_woreda text DEFAULT NULL::text, p_is_negotiable boolean DEFAULT false, p_construction_status text DEFAULT 'ready_to_move'::text, p_kitchens integer DEFAULT NULL::integer, p_nearby_schools text[] DEFAULT NULL::text[], p_nearby_hospitals text[] DEFAULT NULL::text[], p_nearby_markets text[] DEFAULT NULL::text[], p_deal_price numeric DEFAULT NULL::numeric, p_deal_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS text
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.owner_submit_listing(p_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.owner_renew_listing(p_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.owner_delete_listing(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.owner_delete_listing_media(p_media_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.owner_delete_listing_video(p_media_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.owner_set_primary_media(p_media_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.owner_set_media_order(p_listing_id uuid, p_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

