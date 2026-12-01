CREATE OR REPLACE VIEW public.mobile_listing_media AS
 SELECT lm.listing_id,
    lm.storage_url,
    lm.is_primary,
    lm.sort_order,
    lm.media_type
   FROM (listing_media lm
     JOIN listings l ON ((l.id = lm.listing_id)))
  WHERE (listing_is_discoverable(l.status, l.deleted_at) AND (lm.status = 'ready'::"MediaAssetStatus"));
CREATE OR REPLACE VIEW public.mobile_listings AS
 SELECT l.id,
    l.title,
    l.description,
    l.price,
    l.property_type,
    l.purpose,
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM verifications v
              WHERE ((v.profile_id = l.owner_id) AND (v.kind = 'identity'::"VerificationKind") AND (v.status = 'approved'::"VerificationStatus")))) THEN 'verified'::text
            ELSE 'unverified'::text
        END AS ownership_verification_status,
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
    ARRAY( SELECT
                CASE v.kind
                    WHEN 'identity'::"VerificationKind" THEN 'verified_owner'::text
                    ELSE 'verified_agency'::text
                END AS "case"
           FROM verifications v
          WHERE ((v.profile_id = l.owner_id) AND (v.kind = ANY (ARRAY['identity'::"VerificationKind", 'business_license'::"VerificationKind"])) AND (v.status = 'approved'::"VerificationStatus") AND ((v.expires_on IS NULL) OR (v.expires_on >= CURRENT_DATE)))
          ORDER BY
                CASE v.kind
                    WHEN 'identity'::"VerificationKind" THEN 'verified_owner'::text
                    ELSE 'verified_agency'::text
                END) AS trust_badges,
    ARRAY( SELECT b.badge
           FROM ( SELECT 'under_offer'::text AS badge,
                    1 AS ord
                  WHERE (l.status = 'under_offer'::"ListingStatus")
                UNION ALL
                 SELECT 'price_reduced'::text,
                    2
                  WHERE (EXISTS ( SELECT 1
                           FROM listing_price_history h
                          WHERE ((h.listing_id = l.id) AND (h.changed_at > (now() - '14 days'::interval)) AND (h.new_price <= (h.old_price * 0.95)) AND (l.price < h.old_price))))) b
          ORDER BY b.ord) AS listing_badges,
    ap.slug AS agency_slug,
    ap.business_name AS agency_name
   FROM ((((((listings l
     JOIN sub_cities sc ON ((sc.id = l.sub_city_id)))
     JOIN cities c ON ((c.id = sc.city_id)))
     LEFT JOIN property_metadata pm ON ((pm.id = l.id)))
     LEFT JOIN profiles o ON ((o.id = l.owner_id)))
     LEFT JOIN agency_profiles ap ON ((ap.profile_id = l.owner_id)))
     CROSS JOIN LATERAL ( SELECT (((((abs((((('x'::text || substr(md5(((l.id)::text || 'bearing'::text)), 1, 8)))::bit(32))::integer)::bigint) % (100000)::bigint))::double precision / (100000.0)::double precision) * (2)::double precision) * pi()) AS angle,
            ((120.0)::double precision + ((((abs((((('x'::text || substr(md5(((l.id)::text || 'dist'::text)), 1, 8)))::bit(32))::integer)::bigint) % (100000)::bigint))::double precision / (100000.0)::double precision) * (130.0)::double precision)) AS dist_m) j)
  WHERE listing_is_discoverable(l.status, l.deleted_at);
CREATE OR REPLACE VIEW public.mobile_sub_cities AS
 SELECT sc.id,
    sc.name AS subcity_name,
    c.name AS city_name,
    sc.city_id
   FROM (sub_cities sc
     JOIN cities c ON ((c.id = sc.city_id)));
