CREATE OR REPLACE VIEW public.listing_current_deals AS
 SELECT listing_id,
    price AS deal_price,
    ends_at AS deal_expires_at,
    starts_at AS deal_started_at
   FROM listing_promotions p
  WHERE ((kind = 'deal'::text) AND (cleared_at IS NULL));
CREATE OR REPLACE VIEW public.listing_current_reservations AS
 SELECT listing_id,
    agreement_id,
    reserved_at,
    deadline_at AS reserved_deadline_at,
    (extended_at IS NOT NULL) AS extension_used
   FROM listing_reservations r
  WHERE (released_at IS NULL);
CREATE OR REPLACE VIEW public.mobile_listing_media AS
 SELECT lm.listing_id,
    lm.storage_url,
    lm.is_primary,
    lm.sort_order,
    lm.media_type
   FROM (listing_media lm
     JOIN listings l ON ((l.id = lm.listing_id)))
  WHERE ((l.is_public = true) AND (l.status = 'active'::"ListingStatus") AND (l.deleted_at IS NULL) AND (lm.status = 'ready'::"MediaAssetStatus"));
CREATE OR REPLACE VIEW public.mobile_listings AS
 SELECT l.id,
    l.title,
    l.description,
    l.price,
    l.property_type,
    l.purpose,
    l.is_boosted,
    l.is_demoted,
    l.listing_tier,
    l.ownership_verification_status,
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
    ( SELECT d.deal_price
           FROM listing_current_deals d
          WHERE (d.listing_id = l.id)) AS deal_price,
    (( SELECT d.deal_expires_at
           FROM listing_current_deals d
          WHERE (d.listing_id = l.id)))::timestamp with time zone AS deal_expires_at
   FROM (((((listings l
     JOIN sub_cities sc ON ((sc.id = l.sub_city_id)))
     JOIN cities c ON ((c.id = sc.city_id)))
     LEFT JOIN property_metadata pm ON ((pm.id = l.id)))
     LEFT JOIN profiles o ON ((o.id = l.owner_id)))
     CROSS JOIN LATERAL ( SELECT (((((abs((((('x'::text || substr(md5(((l.id)::text || 'bearing'::text)), 1, 8)))::bit(32))::integer)::bigint) % (100000)::bigint))::double precision / (100000.0)::double precision) * (2)::double precision) * pi()) AS angle,
            ((120.0)::double precision + ((((abs((((('x'::text || substr(md5(((l.id)::text || 'dist'::text)), 1, 8)))::bit(32))::integer)::bigint) % (100000)::bigint))::double precision / (100000.0)::double precision) * (130.0)::double precision)) AS dist_m) j)
  WHERE ((l.is_public = true) AND (l.status = 'active'::"ListingStatus") AND (l.deleted_at IS NULL));
CREATE OR REPLACE VIEW public.mobile_sub_cities AS
 SELECT sc.id,
    sc.name AS subcity_name,
    c.name AS city_name,
    sc.city_id
   FROM (sub_cities sc
     JOIN cities c ON ((c.id = sc.city_id)));
