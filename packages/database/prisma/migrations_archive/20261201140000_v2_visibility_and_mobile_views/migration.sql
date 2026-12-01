-- v2 S2.4: the kept SQL, rewritten for the v2 statuses (docs/nov_30/implementation_plan/stage-2-data-model.md §S2.4,
-- spec/listing-lifecycle.md §1, spec/roles-and-permissions.md §5).
--
--   1. listing_is_discoverable()  : status in (active, under_offer) and not soft-deleted. An accepted offer keeps the listing
--                                   on the map and in search (the "Under offer" badge); it is only the offer door that closes.
--   2. listing_accepts_offers()   : status = active and not soft-deleted. under_offer no longer takes rival offers (the
--                                   accepted offer is the one; `reopenListing` goes back to active).
--   3. mobile_listings            : adds ranked_at (the feed's sort key), trust_badges, listing_badges, agency_slug and
--                                   agency_name. Drops is_boosted, is_demoted and listing_tier (inert constants since S2.3;
--                                   boosts return as `listing_badges` with S4.5). KEEPS deal_price / deal_expires_at (typed NULLs)
--                                   and ownership_verification_status for installed builds until the compatibility window ends
--                                   (decision R7 / master_plan §8: min_supported_version raised + 14 days).
--
-- No data is touched. No down migration (rollback is the pre-migration dump, as for S2.2 and S2.3).
-- S2.3 (20261201120000_v2_core_identity_listings) must have run.

DO $$
BEGIN
  IF to_regclass('public.verifications') IS NULL OR to_regclass('public.agency_profiles') IS NULL THEN
    RAISE EXCEPTION 'v2_visibility: 20261201120000_v2_core_identity_listings must be applied first';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'mobile_listings' AND column_name = 'trust_badges') THEN
    RAISE EXCEPTION 'v2_visibility: already applied (mobile_listings.trust_badges exists)';
  END IF;
END $$;

-- =========================================================================================================
-- 1. The two predicates. Same signatures and grants as S2.3, so every caller (the views, notify_saved_search_matches,
--    packages/api's listing-visibility.ts mirror) is unchanged. listing-visibility.db.test.ts pins SQL to TypeScript.
-- =========================================================================================================
CREATE OR REPLACE FUNCTION public.listing_is_discoverable(p_status public."ListingStatus", p_deleted_at timestamptz)
RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT p_status IN ('active', 'under_offer') AND p_deleted_at IS NULL
$$;

CREATE OR REPLACE FUNCTION public.listing_accepts_offers(p_status public."ListingStatus", p_deleted_at timestamptz)
RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT p_status = 'active' AND p_deleted_at IS NULL
$$;

-- =========================================================================================================
-- 2. mobile_listings. Columns are dropped, so the view is recreated (CREATE OR REPLACE can only append). Nothing depends on
--    it (checked against pg_depend), and the grants are re-stated below. The view stays owner-privileged (not
--    security_invoker): anon reads verifications and agency_profiles only through it, and only what it projects.
--
--    trust_badges   : the lister's trust badges (spec §5 `getListingBadges`, which excludes phone_verified). Derived from an
--                     approved, unexpired verification; a revoked one is no longer `approved`, so it drops out on its own.
--                     There is no is_verified column anywhere. identity -> verified_owner, business_license -> verified_agency.
--    listing_badges : status badges of the listing itself. under_offer from the status; price_reduced for 14 days after a
--                     decrease of at least 5% (spec listing-lifecycle §1, R4), provided the price is still below the pre-drop
--                     price (a later increase back cancels it). premium and featured arrive with S4.5 (listing_boosts).
--    agency_slug / agency_name : the lister's agency page, NULL for an individual.
-- =========================================================================================================
DROP VIEW public.mobile_listings;

CREATE VIEW public.mobile_listings AS
 SELECT l.id,
    l.title,
    l.description,
    l.price,
    l.property_type,
    l.purpose,
    CASE WHEN EXISTS (SELECT 1 FROM public.verifications v
                       WHERE v.profile_id = l.owner_id AND v.kind = 'identity' AND v.status = 'approved')
         THEN 'verified' ELSE 'unverified' END AS ownership_verification_status,
    l.construction_status,
    l.is_negotiable,
    l.show_map,
        CASE
            WHEN (l.show_map OR (l.lat IS NULL)) THEN (l.lat)::double precision
            ELSE ((l.lat)::double precision + ((j.dist_m * cos(j.angle)) / (111320.0)::double precision))
        END AS lat,
        CASE
            WHEN (l.show_map OR (l.lng IS NULL) OR (l.lat IS NULL)) THEN (l.lng)::double precision
            ELSE ((l.lng)::double precision + ((j.dist_m * sin(j.angle)) / ((111320.0)::double precision * cos(radians((l.lat)::double precision)))))
        END AS lng,
    l.activated_at,
    l.last_renewed_at,
    l.created_at,
    sc.name AS subcity_name,
    c.name AS city_name,
    pm.bedrooms,
    pm.bathrooms,
    pm.kitchens,
    pm.area_sqm,
    pm.floor_count,
    pm.woreda,
    pm.nearby_schools,
    pm.nearby_hospitals,
    pm.nearby_markets,
    pm.has_parking,
    pm.has_generator,
    pm.has_water_tank,
    pm.has_elevator,
    pm.has_security_guard,
    pm.has_balcony_terrace,
    pm.is_furnished,
    o.full_name AS owner_name,
        CASE
            WHEN (l.price < (40000)::numeric) THEN o.phone_number
            ELSE NULL::text
        END AS owner_phone,
    NULL::numeric AS deal_price,
    NULL::timestamp with time zone AS deal_expires_at,
    l.ranked_at,
    ARRAY(SELECT CASE v.kind WHEN 'identity' THEN 'verified_owner' ELSE 'verified_agency' END
            FROM public.verifications v
           WHERE v.profile_id = l.owner_id
             AND v.kind IN ('identity', 'business_license')
             AND v.status = 'approved'
             AND (v.expires_on IS NULL OR v.expires_on >= current_date)
           ORDER BY 1) AS trust_badges,
    ARRAY(SELECT b.badge FROM (
            SELECT 'under_offer'::text AS badge, 1 AS ord WHERE l.status = 'under_offer'
            UNION ALL
            SELECT 'price_reduced', 2
             WHERE EXISTS (SELECT 1 FROM public.listing_price_history h
                            WHERE h.listing_id = l.id
                              AND h.changed_at > now() - interval '14 days'
                              AND h.new_price <= h.old_price * 0.95
                              AND l.price < h.old_price)
          ) b ORDER BY b.ord) AS listing_badges,
    ap.slug AS agency_slug,
    ap.business_name AS agency_name
   FROM ((((((public.listings l
     JOIN public.sub_cities sc ON ((sc.id = l.sub_city_id)))
     JOIN public.cities c ON ((c.id = sc.city_id)))
     LEFT JOIN public.property_metadata pm ON ((pm.id = l.id)))
     LEFT JOIN public.profiles o ON ((o.id = l.owner_id)))
     LEFT JOIN public.agency_profiles ap ON ((ap.profile_id = l.owner_id)))
     CROSS JOIN LATERAL ( SELECT (((((abs((((('x'::text || substr(md5(((l.id)::text || 'bearing'::text)), 1, 8)))::bit(32))::integer)::bigint) % (100000)::bigint))::double precision / (100000.0)::double precision) * (2)::double precision) * pi()) AS angle,
            ((120.0)::double precision + ((((abs((((('x'::text || substr(md5(((l.id)::text || 'dist'::text)), 1, 8)))::bit(32))::integer)::bigint) % (100000)::bigint))::double precision / (100000.0)::double precision) * (130.0)::double precision)) AS dist_m) j)
  WHERE public.listing_is_discoverable(l.status, l.deleted_at);

GRANT SELECT ON public.mobile_listings TO anon, authenticated;
GRANT ALL ON public.mobile_listings TO service_role;

-- post-conditions: abort the commit if the view is not what the clients now expect
DO $$
DECLARE
  v_cols text[];
BEGIN
  SELECT array_agg(column_name::text) INTO v_cols
    FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'mobile_listings';
  IF NOT v_cols @> ARRAY['ranked_at', 'trust_badges', 'listing_badges', 'agency_slug', 'agency_name',
                         'deal_price', 'deal_expires_at', 'ownership_verification_status'] THEN
    RAISE EXCEPTION 'v2_visibility: mobile_listings is missing a column the clients read';
  END IF;
  IF v_cols && ARRAY['is_boosted', 'is_demoted', 'listing_tier'] THEN
    RAISE EXCEPTION 'v2_visibility: mobile_listings still carries a tier or boost column';
  END IF;
  IF NOT public.listing_is_discoverable('under_offer', NULL)
     OR public.listing_accepts_offers('under_offer', NULL)
     OR NOT public.listing_accepts_offers('active', NULL)
     OR public.listing_is_discoverable('active', now()) THEN
    RAISE EXCEPTION 'v2_visibility: the visibility predicates are not the v2 ones';
  END IF;
END $$;
