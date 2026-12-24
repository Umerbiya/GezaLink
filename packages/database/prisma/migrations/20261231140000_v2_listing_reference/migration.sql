-- Property reference numbers: GZ-YYYY-NNNNNN (docs/architecture/listing-reference.md).
--
-- One permanent, human-readable reference per listing, given by the database so that every way of inserting a listing gets one.
-- The year is the year the listing was created (Addis Ababa); the number comes from ONE sequence that never restarts, so it is
-- never reused (a sequence does not roll back and two inserts never wait for each other). Gaps are normal.
--
-- Existing listings are filled here, in creation order, whatever their status (soft-deleted ones included).

BEGIN;

LOCK TABLE public.listings IN SHARE ROW EXCLUSIVE MODE;

ALTER TABLE public.listings ADD COLUMN reference_number text;

CREATE SEQUENCE public.listing_reference_seq;
REVOKE ALL ON SEQUENCE public.listing_reference_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.listing_reference_seq TO service_role;

-- `lpad` cuts a longer string short, so the width grows with the number: past 999999 the reference gets a seventh digit.
CREATE FUNCTION public._format_listing_reference(p_at timestamptz, p_seq bigint)
RETURNS text LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT 'GZ-' || to_char(p_at AT TIME ZONE 'Africa/Addis_Ababa', 'YYYY') || '-' || lpad(p_seq::text, greatest(6, length(p_seq::text)), '0')
$$;

-- 1. backfill ----------------------------------------------------------------------------------------------------------------------
-- No listing trigger watches this column, so status, updated_at and every derived row stay as they are.
WITH numbered AS (
  SELECT id, row_number() OVER (ORDER BY created_at, id) AS n FROM public.listings
)
UPDATE public.listings l
   SET reference_number = public._format_listing_reference(l.created_at, numbered.n)
  FROM numbered
 WHERE numbered.id = l.id;

SELECT setval('public.listing_reference_seq', greatest(count(*), 1), count(*) > 0) FROM public.listings;

-- 2. generation and immutability -------------------------------------------------------------------------------------------------
-- SECURITY DEFINER: `authenticated` inserts listings and has no right on the sequence. A value the writer sends is ignored, except in
-- replica mode (superuser only: a data copy or restore), where the reference a row already has is kept.
CREATE FUNCTION public.fn_listings_assign_reference()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.reference_number IS NOT NULL AND current_setting('session_replication_role') = 'replica' THEN
    RETURN NEW;
  END IF;
  NEW.reference_number := public._format_listing_reference(coalesce(NEW.created_at, now()), nextval('public.listing_reference_seq'));
  RETURN NEW;
END $$;

CREATE FUNCTION public.fn_listings_reference_immutable()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'reference_immutable';
END $$;

CREATE TRIGGER trg_listings_assign_reference BEFORE INSERT ON public.listings
  FOR EACH ROW EXECUTE FUNCTION public.fn_listings_assign_reference();
CREATE TRIGGER trg_listings_reference_immutable BEFORE UPDATE OF reference_number ON public.listings
  FOR EACH ROW WHEN (OLD.reference_number IS DISTINCT FROM NEW.reference_number)
  EXECUTE FUNCTION public.fn_listings_reference_immutable();
-- ALWAYS: they also run in replica mode, where ordinary triggers are off and a new row would otherwise have no reference.
ALTER TABLE public.listings ENABLE ALWAYS TRIGGER trg_listings_assign_reference;
ALTER TABLE public.listings ENABLE ALWAYS TRIGGER trg_listings_reference_immutable;

ALTER TABLE public.listings
  ALTER COLUMN reference_number SET NOT NULL,
  ADD CONSTRAINT listings_reference_number_key UNIQUE (reference_number),
  ADD CONSTRAINT listings_reference_number_format CHECK (reference_number ~ '^GZ-[0-9]{4}-[0-9]{6,}$');

COMMENT ON COLUMN public.listings.reference_number IS 'The reference customers quote (GZ-YYYY-NNNNNN). Given by trg_listings_assign_reference, never changed, never reused.';

-- 3. lookup for reads that join listings by id ------------------------------------------------------------------------------------
-- A reference is not a secret (it is printed on the public page), and a caller must already hold the listing's id. It lets the
-- chat, offer, viewing and staff reads show it without `authenticated` reading another person's listing row.
CREATE FUNCTION public._listing_references(p_ids uuid[])
RETURNS TABLE (id uuid, reference_number text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.id, l.reference_number FROM public.listings l WHERE l.id = ANY (p_ids)
$$;

REVOKE ALL ON FUNCTION public._format_listing_reference(timestamptz, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_listings_assign_reference() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_listings_reference_immutable() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._listing_references(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._format_listing_reference(timestamptz, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public._listing_references(uuid[]) TO authenticated, service_role;

-- 4. the app's view, with the reference appended (CREATE OR REPLACE keeps the grants) ----------------------------------------------
CREATE OR REPLACE VIEW public.mobile_listings AS
 SELECT l.id,
    l.title,
    l.description,
    l.price,
    l.property_type,
    l.purpose,
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM public.verifications v
              WHERE ((v.profile_id = l.owner_id) AND (v.kind = 'identity'::public."VerificationKind") AND (v.status = 'approved'::public."VerificationStatus")))) THEN 'verified'::text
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
    NULL::text AS owner_phone,
    NULL::numeric AS deal_price,
    NULL::timestamp with time zone AS deal_expires_at,
    l.ranked_at,
    array_remove(public._profile_trust_badges(l.owner_id), 'phone_verified') AS trust_badges,
    ARRAY( SELECT b.badge
           FROM ( SELECT 'featured'::text AS badge,
                    1 AS ord
                  WHERE (EXISTS ( SELECT 1
                           FROM public.active_listing_boosts ab
                          WHERE ((ab.listing_id = l.id) AND (ab.kind = 'featured'::text))))
                UNION ALL
                 SELECT 'premium'::text AS text,
                    2
                  WHERE (EXISTS ( SELECT 1
                           FROM public.active_listing_boosts ab
                          WHERE ((ab.listing_id = l.id) AND (ab.kind = 'premium'::text))))
                UNION ALL
                 SELECT 'under_offer'::text AS text,
                    3
                  WHERE (l.status = 'under_offer'::public."ListingStatus")
                UNION ALL
                 SELECT 'price_reduced'::text AS text,
                    4
                  WHERE (EXISTS ( SELECT 1
                           FROM public.listing_price_history h
                          WHERE ((h.listing_id = l.id) AND (h.changed_at > (now() - '14 days'::interval)) AND (h.new_price <= (h.old_price * 0.95)) AND (l.price < h.old_price))))) b
          ORDER BY b.ord) AS listing_badges,
    ap.slug AS agency_slug,
    ap.business_name AS agency_name,
    l.published_at,
    l.quality_score,
    c.id AS city_id,
    l.reference_number
   FROM ((((((public.listings l
     JOIN public.sub_cities sc ON ((sc.id = l.sub_city_id)))
     JOIN public.cities c ON ((c.id = sc.city_id)))
     LEFT JOIN public.property_metadata pm ON ((pm.id = l.id)))
     LEFT JOIN public.profiles o ON ((o.id = l.owner_id)))
     LEFT JOIN public.agency_profiles ap ON ((ap.profile_id = l.owner_id)))
     CROSS JOIN LATERAL ( SELECT (((((abs((((('x'::text || substr(md5(((l.id)::text || 'bearing'::text)), 1, 8)))::bit(32))::integer)::bigint) % (100000)::bigint))::double precision / (100000.0)::double precision) * (2)::double precision) * pi()) AS angle,
            ((120.0)::double precision + ((((abs((((('x'::text || substr(md5(((l.id)::text || 'dist'::text)), 1, 8)))::bit(32))::integer)::bigint) % (100000)::bigint))::double precision / (100000.0)::double precision) * (130.0)::double precision)) AS dist_m) j)
  WHERE public.listing_is_discoverable(l.status, l.deleted_at);

COMMIT;
