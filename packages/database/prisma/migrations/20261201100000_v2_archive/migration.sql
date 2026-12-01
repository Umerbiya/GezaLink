-- v2 S2.2: archive v1, then drop it from public.
--
-- docs/nov_30/implementation_plan/stage-2-data-model.md S2.2, docs/nov_30/spec/data-model.md section 1,
-- docs/nov_30/sql_drop_list.md (decisions A.1 to A.12 and the ordered DROP plan in section 11).
--
-- DO NOT apply this to production on its own. S2.2 and S2.3 ship in ONE production deploy (drop list A.4),
-- and S2.6 is gated on MOBILE_MIN_VERSION_MARKETPLACE and v1-endpoint-usage.sh (A.3). Between this
-- migration and the S2.3 one the objects in the drop list's section 10 are broken on purpose.
--
-- What it does, in order (everything is one transaction, so a failure leaves the database untouched):
--   1. the archive_reader role and the archive_v1 schema, closed to anon and authenticated;
--   2. every archived table is copied into archive_v1 (name clashes become *_v1), and so are the five
--      KEPT tables whose columns S2.3 drops (A.12); enum columns become text, so the archive does not
--      depend on a type this migration drops; the copied row count is checked against the source count
--      under a lock, and recorded in archive_v1._manifest;
--   3. the compatibility-window RPCs become 'gone_upgrade_required' stubs, and the kept functions and the
--      view that read what is about to go are rewritten (the DROP plan's step 1);
--   4. the DROP plan (steps 2 to 8). No CASCADE: a missed dependency fails the statement and rolls back.
--
-- Rollback is a restore of the pre-migration pg_dump; there is no down migration.

-- 0. refuse to run twice, or on something that is not the v1 schema --------------------------------
DO $guard$
BEGIN
  IF to_regnamespace('archive_v1') IS NOT NULL THEN
    RAISE EXCEPTION 'v2_archive: schema archive_v1 already exists; this migration has already run';
  END IF;
  IF to_regclass('public.customers') IS NULL OR to_regclass('public.listing_transactions') IS NULL THEN
    RAISE EXCEPTION 'v2_archive: public.customers / public.listing_transactions are missing; this is not the v1 schema';
  END IF;
END
$guard$;

-- 1. the archive schema ---------------------------------------------------------------------------
DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'archive_reader') THEN
    CREATE ROLE archive_reader NOLOGIN NOINHERIT;
  END IF;
END
$role$;

CREATE SCHEMA archive_v1;
COMMENT ON SCHEMA archive_v1 IS
  'Read-only copy of the v1 brokerage data, taken by the v2_archive migration. No access for anon or authenticated; SELECT for archive_reader (admin tooling only). Enum columns are text.';

REVOKE ALL ON SCHEMA archive_v1 FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA archive_v1 TO archive_reader;

CREATE TABLE archive_v1._manifest (
  table_name   text        PRIMARY KEY,
  source_table text        NOT NULL,
  kind         text        NOT NULL CHECK (kind IN ('archived', 'snapshot')),
  "rows"       bigint      NOT NULL CHECK ("rows" >= 0),
  archived_at  timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE archive_v1._manifest IS
  'One row per archived table: the row count of the source at the moment of the copy (kind = archived: dropped from public in the same migration; snapshot: a kept table copied before S2.3 drops columns from it).';
ALTER TABLE archive_v1._manifest ENABLE ROW LEVEL SECURITY;
CREATE POLICY archive_reader_select ON archive_v1._manifest FOR SELECT TO archive_reader USING (true);

-- 2. copy ------------------------------------------------------------------------------------------
DO $copy$
DECLARE
  r        record;
  c        record;
  v_src    bigint;
  v_dst    bigint;
  v_pk     text;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
    ('activities', 'activities', 'archived'),
    ('advisor_profiles', 'advisor_profiles', 'archived'),
    ('agreement_code_batches', 'agreement_code_batches', 'archived'),
    ('agreement_codes', 'agreement_codes', 'archived'),
    ('agreement_events', 'agreement_events', 'archived'),
    ('agreements', 'agreements', 'archived'),
    ('boost_bank_accounts', 'boost_bank_accounts', 'archived'),
    ('boost_packages', 'boost_packages', 'archived'),
    ('broker_applications', 'broker_applications', 'archived'),
    ('calendar_slots', 'calendar_slots', 'archived'),
    ('cities', 'cities_v1', 'snapshot'),
    ('city_admin_profiles', 'city_admin_profiles', 'archived'),
    ('city_finance_profiles', 'city_finance_profiles', 'archived'),
    ('commission_rule_proposals', 'commission_rule_proposals', 'archived'),
    ('commission_rules', 'commission_rules', 'archived'),
    ('company_payment_accounts', 'company_payment_accounts', 'archived'),
    ('customer_contacts', 'customer_contacts', 'archived'),
    ('customer_phone_otps', 'customer_phone_otps', 'archived'),
    ('customers', 'customers', 'archived'),
    ('disputes', 'disputes', 'archived'),
    ('follow_ups', 'follow_ups', 'archived'),
    ('identity_verifications', 'identity_verifications_v1', 'snapshot'),
    ('inquiries', 'inquiries', 'archived'),
    ('intake_city_assignments', 'intake_city_assignments', 'archived'),
    ('invoices', 'invoices_v1', 'archived'),
    ('lease_contracts', 'lease_contracts', 'archived'),
    ('ledger_adjustments', 'ledger_adjustments', 'archived'),
    ('legacy_crm_archive', 'legacy_crm_archive', 'archived'),
    ('legacy_record_map', 'legacy_record_map', 'archived'),
    ('legal_documents', 'legal_documents', 'archived'),
    ('lister_verification_tasks', 'lister_verification_tasks', 'archived'),
    ('listing_boost_records', 'listing_boost_records', 'archived'),
    ('listing_promotions', 'listing_promotions', 'archived'),
    ('listing_reservations', 'listing_reservations', 'archived'),
    ('listing_transactions', 'listing_transactions', 'archived'),
    ('listings', 'listings_v1', 'snapshot'),
    ('local_broker_profiles', 'local_broker_profiles', 'archived'),
    ('offer_events', 'offer_events_v1', 'archived'),
    ('offer_guest_tokens', 'offer_guest_tokens', 'archived'),
    ('offers', 'offers_v1', 'archived'),
    ('on_behalf_actions', 'on_behalf_actions', 'archived'),
    ('ownership_verifications', 'ownership_verifications', 'archived'),
    ('payments', 'payments_v1', 'archived'),
    ('payout_requests', 'payout_requests', 'archived'),
    ('profiles', 'profiles_v1', 'snapshot'),
    ('property_requirements', 'property_requirements', 'archived'),
    ('requirement_advisor_events', 'requirement_advisor_events', 'archived'),
    ('requirement_areas', 'requirement_areas', 'archived'),
    ('requirement_listings', 'requirement_listings', 'archived'),
    ('reservation_conflicts', 'reservation_conflicts', 'archived'),
    ('showing_requests', 'showing_requests', 'archived'),
    ('staff_assignments', 'staff_assignments', 'archived'),
    ('subcity_admin_profiles', 'subcity_admin_profiles', 'archived'),
    ('system_configuration', 'system_configuration_v1', 'snapshot'),
    ('transaction_ledger_entries', 'transaction_ledger_entries', 'archived')
    ) AS t(source_table, target_table, kind)
    ORDER BY source_table
  LOOP
    -- Writers are blocked until the migration ends, so the count below is the count that is copied.
    EXECUTE format('LOCK TABLE public.%I IN ACCESS EXCLUSIVE MODE', r.source_table);
    EXECUTE format('SELECT count(*) FROM public.%I', r.source_table) INTO v_src;
    EXECUTE format('CREATE TABLE archive_v1.%I AS TABLE public.%I', r.target_table, r.source_table);

    -- The archive must not depend on public types (this migration drops most of them, S2.3 swaps the
    -- rest), so every enum column, and every enum array column, becomes text.
    FOR c IN
      SELECT a.attname, (t.typcategory = 'A') AS is_array
      FROM pg_attribute a
      JOIN pg_type t ON t.oid = a.atttypid
      LEFT JOIN pg_type e ON e.oid = t.typelem AND t.typcategory = 'A'
      WHERE a.attrelid = format('archive_v1.%I', r.target_table)::regclass
        AND a.attnum > 0 AND NOT a.attisdropped
        AND (t.typtype = 'e' OR e.typtype = 'e')
    LOOP
      EXECUTE format('ALTER TABLE archive_v1.%I ALTER COLUMN %I TYPE %s USING %I::%s',
        r.target_table, c.attname,
        CASE WHEN c.is_array THEN 'text[]' ELSE 'text' END,
        c.attname,
        CASE WHEN c.is_array THEN 'text[]' ELSE 'text' END);
    END LOOP;

    -- Keep the primary key where the source has one: the S2.3 data move joins on it.
    SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY k.ord) INTO v_pk
    FROM pg_index i
    CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
    WHERE i.indrelid = format('public.%I', r.source_table)::regclass AND i.indisprimary;
    IF v_pk IS NOT NULL THEN
      EXECUTE format('ALTER TABLE archive_v1.%I ADD PRIMARY KEY (%s)', r.target_table, v_pk);
    END IF;

    EXECUTE format('SELECT count(*) FROM archive_v1.%I', r.target_table) INTO v_dst;
    IF v_dst <> v_src THEN
      RAISE EXCEPTION 'v2_archive: % copied % rows of %', r.source_table, v_dst, v_src;
    END IF;

    -- Defence in depth: RLS on, and one policy for the reader, so a stray grant still shows nothing.
    EXECUTE format('ALTER TABLE archive_v1.%I ENABLE ROW LEVEL SECURITY', r.target_table);
    EXECUTE format('CREATE POLICY archive_reader_select ON archive_v1.%I FOR SELECT TO archive_reader USING (true)', r.target_table);

    INSERT INTO archive_v1._manifest (table_name, source_table, kind, "rows")
    VALUES (r.target_table, r.source_table, r.kind, v_src);
  END LOOP;
END
$copy$;

REVOKE ALL ON ALL TABLES IN SCHEMA archive_v1 FROM PUBLIC, anon, authenticated;
GRANT SELECT ON ALL TABLES IN SCHEMA archive_v1 TO archive_reader;

-- 3. rewrites that must land before any drop (the DROP plan's step 1) ------------------------------
-- 3a. mobile_listings: deal_price and deal_expires_at become typed NULLs (the view read listing_current_deals,
--     which reads listing_promotions). Installed marketplace-app builds still select both columns.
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
            WHEN l.show_map OR l.lat IS NULL THEN l.lat::double precision
            ELSE l.lat::double precision + j.dist_m * cos(j.angle) / 111320.0::double precision
        END AS lat,
        CASE
            WHEN l.show_map OR l.lng IS NULL OR l.lat IS NULL THEN l.lng::double precision
            ELSE l.lng::double precision + j.dist_m * sin(j.angle) / (111320.0::double precision * cos(radians(l.lat::double precision)))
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
            WHEN l.price < 40000::numeric THEN o.phone_number
            ELSE NULL::text
        END AS owner_phone,
    NULL::numeric AS deal_price,
    NULL::timestamp with time zone AS deal_expires_at
   FROM listings l
     JOIN sub_cities sc ON sc.id = l.sub_city_id
     JOIN cities c ON c.id = sc.city_id
     LEFT JOIN property_metadata pm ON pm.id = l.id
     LEFT JOIN profiles o ON o.id = l.owner_id
     CROSS JOIN LATERAL ( SELECT (abs((('x'::text || substr(md5(l.id::text || 'bearing'::text), 1, 8)))::bit(32)::integer::bigint) % 100000::bigint)::double precision / 100000.0::double precision * 2::double precision * pi() AS angle,
            120.0::double precision + (abs((('x'::text || substr(md5(l.id::text || 'dist'::text), 1, 8)))::bit(32)::integer::bigint) % 100000::bigint)::double precision / 100000.0::double precision * 130.0::double precision AS dist_m) j
  WHERE listing_is_discoverable(l.is_public, l.status, l.deleted_at);

-- 3b. the owner listing RPCs stop calling _set_listing_deal and ignore p_deal_price / p_deal_expires_at
--     (kept in the signature for installed builds). Owner price drops become listing_price_history in S2.3.
CREATE OR REPLACE FUNCTION public.owner_create_listing(p_title text, p_description text, p_price numeric, p_property_type text, p_purpose text, p_sub_city_id uuid, p_bedrooms integer DEFAULT 0, p_bathrooms integer DEFAULT 0, p_area_sqm numeric DEFAULT NULL::numeric, p_is_furnished boolean DEFAULT false, p_has_parking boolean DEFAULT false, p_has_generator boolean DEFAULT false, p_has_water_tank boolean DEFAULT false, p_has_elevator boolean DEFAULT false, p_has_security_guard boolean DEFAULT false, p_has_balcony_terrace boolean DEFAULT false, p_lat numeric DEFAULT NULL::numeric, p_lng numeric DEFAULT NULL::numeric, p_floor_count integer DEFAULT 0, p_woreda text DEFAULT NULL::text, p_is_negotiable boolean DEFAULT false, p_construction_status text DEFAULT 'ready_to_move'::text, p_kitchens integer DEFAULT NULL::integer, p_nearby_schools text[] DEFAULT NULL::text[], p_nearby_hospitals text[] DEFAULT NULL::text[], p_nearby_markets text[] DEFAULT NULL::text[], p_deal_price numeric DEFAULT NULL::numeric, p_deal_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_role     public."UserRole";
  v_is_owner boolean;
  v_id       uuid;
begin
  if auth.uid() is null then
    raise exception 'unauthenticated';
  end if;

  select role, is_owner into v_role, v_is_owner from public.profiles where id = auth.uid();
  if v_role is null then
    raise exception 'not_an_owner';
  end if;
  -- Brokers list exclusively via partner-app; never through the marketplace flow.
  if v_role = 'local_broker' then
    raise exception 'broker_not_allowed';
  end if;
  if coalesce(v_is_owner, false) = false then
    raise exception 'not_an_owner';
  end if;

  if p_title is null or length(trim(p_title)) < 10 then
    raise exception 'invalid_title';
  end if;
  if p_price is null or p_price <= 0 then
    raise exception 'invalid_price';
  end if;
  if not exists (select 1 from public.sub_cities where id = p_sub_city_id) then
    raise exception 'invalid_sub_city';
  end if;
  if p_lat is not null and (p_lat < -90 or p_lat > 90) then
    raise exception 'invalid_coordinates';
  end if;
  if p_lng is not null and (p_lng < -180 or p_lng > 180) then
    raise exception 'invalid_coordinates';
  end if;

  insert into public.listings (
    title, description, price, property_type, purpose, sub_city_id,
    is_negotiable, construction_status,
    lat, lng,
    status, listing_tier, is_public, listing_source, owner_id,
    last_renewed_at, created_at, updated_at
  ) values (
    trim(p_title),
    nullif(trim(coalesce(p_description, '')), ''),
    p_price,
    p_property_type::public."PropertyType",
    p_purpose::public."ListingPurpose",
    p_sub_city_id,
    coalesce(p_is_negotiable, false),
    coalesce(p_construction_status, 'ready_to_move')::public."ConstructionStatus",
    p_lat, p_lng,
    'draft', 'tier_1_free', false, 'owner_self_listed', auth.uid(),
    now(), now(), now()
  )
  returning id into v_id;


  insert into public.property_metadata (
    id, bedrooms, bathrooms, kitchens, area_sqm, floor_count, is_furnished, woreda,
    nearby_schools, nearby_hospitals, nearby_markets,
    has_parking, has_generator, has_water_tank, has_elevator,
    has_security_guard, has_balcony_terrace, created_at, updated_at
  ) values (
    v_id,
    coalesce(p_bedrooms, 0), coalesce(p_bathrooms, 0), p_kitchens, p_area_sqm,
    coalesce(p_floor_count, 0), coalesce(p_is_furnished, false),
    nullif(trim(coalesce(p_woreda, '')), ''),
    p_nearby_schools, p_nearby_hospitals, p_nearby_markets,
    coalesce(p_has_parking, false), coalesce(p_has_generator, false),
    coalesce(p_has_water_tank, false), coalesce(p_has_elevator, false),
    coalesce(p_has_security_guard, false), coalesce(p_has_balcony_terrace, false),
    now(), now()
  );

  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.owner_update_listing(p_id uuid, p_title text, p_description text, p_price numeric, p_property_type text, p_purpose text, p_sub_city_id uuid, p_bedrooms integer DEFAULT 0, p_bathrooms integer DEFAULT 0, p_area_sqm numeric DEFAULT NULL::numeric, p_is_furnished boolean DEFAULT false, p_has_parking boolean DEFAULT false, p_has_generator boolean DEFAULT false, p_has_water_tank boolean DEFAULT false, p_has_elevator boolean DEFAULT false, p_has_security_guard boolean DEFAULT false, p_has_balcony_terrace boolean DEFAULT false, p_lat numeric DEFAULT NULL::numeric, p_lng numeric DEFAULT NULL::numeric, p_floor_count integer DEFAULT 0, p_woreda text DEFAULT NULL::text, p_is_negotiable boolean DEFAULT false, p_construction_status text DEFAULT 'ready_to_move'::text, p_kitchens integer DEFAULT NULL::integer, p_nearby_schools text[] DEFAULT NULL::text[], p_nearby_hospitals text[] DEFAULT NULL::text[], p_nearby_markets text[] DEFAULT NULL::text[], p_deal_price numeric DEFAULT NULL::numeric, p_deal_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner            uuid;
  v_status           public."ListingStatus";
  v_new              public."ListingStatus";
  begin
  select owner_id, status
    into v_owner, v_status
  from public.listings where id = p_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if v_status not in ('draft', 'pending_verification', 'active') then
    raise exception 'invalid_status';
  end if;

  if p_title is null or length(trim(p_title)) < 10 then
    raise exception 'invalid_title';
  end if;
  if p_price is null or p_price <= 0 then
    raise exception 'invalid_price';
  end if;
  if not exists (select 1 from public.sub_cities where id = p_sub_city_id) then
    raise exception 'invalid_sub_city';
  end if;
  if p_lat is not null and (p_lat < -90 or p_lat > 90) then
    raise exception 'invalid_coordinates';
  end if;
  if p_lng is not null and (p_lng < -180 or p_lng > 180) then
    raise exception 'invalid_coordinates';
  end if;

  v_new := case when v_status = 'active'
                then 'pending_verification'::public."ListingStatus"
                else v_status end;


  -- v_new equals v_status unless an active listing is edited (then it goes back to
  -- review); an unchanged status is a no-op inside _transition_listing.
  perform public._transition_listing(p_id, v_new);

  update public.listings set
    title                = trim(p_title),
    description          = nullif(trim(coalesce(p_description, '')), ''),
    price                = p_price,
    property_type        = p_property_type::public."PropertyType",
    purpose              = p_purpose::public."ListingPurpose",
    sub_city_id          = p_sub_city_id,
    is_negotiable        = coalesce(p_is_negotiable, false),
    construction_status  = coalesce(p_construction_status, 'ready_to_move')::public."ConstructionStatus",
    lat                  = p_lat,
    lng                  = p_lng,
    
    updated_at           = now()
  where id = p_id;

  insert into public.property_metadata (
    id, bedrooms, bathrooms, kitchens, area_sqm, floor_count, is_furnished, woreda,
    nearby_schools, nearby_hospitals, nearby_markets,
    has_parking, has_generator, has_water_tank, has_elevator,
    has_security_guard, has_balcony_terrace, created_at, updated_at
  ) values (
    p_id,
    coalesce(p_bedrooms, 0), coalesce(p_bathrooms, 0), p_kitchens, p_area_sqm,
    coalesce(p_floor_count, 0), coalesce(p_is_furnished, false),
    nullif(trim(coalesce(p_woreda, '')), ''),
    p_nearby_schools, p_nearby_hospitals, p_nearby_markets,
    coalesce(p_has_parking, false), coalesce(p_has_generator, false),
    coalesce(p_has_water_tank, false), coalesce(p_has_elevator, false),
    coalesce(p_has_security_guard, false), coalesce(p_has_balcony_terrace, false),
    now(), now()
  )
  on conflict (id) do update set
    bedrooms              = excluded.bedrooms,
    bathrooms             = excluded.bathrooms,
    kitchens              = excluded.kitchens,
    area_sqm              = excluded.area_sqm,
    floor_count           = excluded.floor_count,
    is_furnished          = excluded.is_furnished,
    woreda                = excluded.woreda,
    nearby_schools        = excluded.nearby_schools,
    nearby_hospitals      = excluded.nearby_hospitals,
    nearby_markets        = excluded.nearby_markets,
    has_parking           = excluded.has_parking,
    has_generator         = excluded.has_generator,
    has_water_tank        = excluded.has_water_tank,
    has_elevator          = excluded.has_elevator,
    has_security_guard    = excluded.has_security_guard,
    has_balcony_terrace   = excluded.has_balcony_terrace,
    updated_at            = now();

  return v_new::text;
end;
$function$;

-- 3c. a listing can be withdrawn without consulting the archived deal tables; v2 has no offers until S5.2.
CREATE OR REPLACE FUNCTION public.owner_delete_listing(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner uuid;
begin
  select owner_id into v_owner from public.listings where id = p_id;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  perform public._transition_listing(p_id, 'closed');

  update public.listings
    set deleted_at = now(), is_public = false, updated_at = now()
    where id = p_id;
end;
$function$;

-- 3d. get_broker_status still answers the auth bootstrap; broker_applications is archived, so there is no
--     application any more.
CREATE OR REPLACE FUNCTION public.get_broker_status()
 RETURNS json
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select json_build_object(
    'role', (select role::text from public.profiles where id = auth.uid()),
    'application_status', NULL::text
  );
$function$;

-- 3e. the compatibility-window RPCs: same signature, the body raises 'gone_upgrade_required' (apps/api maps it
--     to 410). get_public_offer_counts is the one exception: it is a public read the v1 listing screen calls
--     for every card, so it returns no rows (there are no open v1 negotiations) instead of failing the screen.
CREATE OR REPLACE FUNCTION public.become_owner()
 RETURNS text
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.cancel_my_requirement(p_requirement_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.cancel_showing(p_showing_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.confirm_offer_draft(p_offer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.confirm_showing(p_showing_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.create_find_me_request(p_contact text, p_name text DEFAULT NULL::text, p_purpose text DEFAULT NULL::text, p_property_types text[] DEFAULT NULL::text[], p_sub_city_id uuid DEFAULT NULL::uuid, p_budget_min numeric DEFAULT NULL::numeric, p_budget_max numeric DEFAULT NULL::numeric, p_bedrooms_min integer DEFAULT NULL::integer, p_bathrooms_min integer DEFAULT NULL::integer, p_area_min integer DEFAULT NULL::integer, p_area_max integer DEFAULT NULL::integer, p_move_in_from date DEFAULT NULL::date, p_move_in_to date DEFAULT NULL::date, p_occupant_count integer DEFAULT NULL::integer, p_notes text DEFAULT NULL::text, p_saved_search_id uuid DEFAULT NULL::uuid, p_device_id text DEFAULT NULL::text, p_sub_city_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.create_inquiry(p_listing_id uuid, p_device_id text DEFAULT NULL::text, p_ip text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.get_boost_options()
 RETURNS json
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.get_my_appointments()
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.get_my_boost_requests()
 RETURNS json
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.get_my_offers(p_limit integer DEFAULT 20, p_cursor_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_id uuid DEFAULT NULL::uuid)
 RETURNS json
 LANGUAGE plpgsql
 STABLE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.get_my_requirements()
 RETURNS json
 LANGUAGE plpgsql
 STABLE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.get_offer_contact(p_offer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.get_offer_thread(p_offer_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 STABLE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.get_public_offer_counts(p_listing_ids uuid[])
 RETURNS TABLE(listing_id uuid, offer_count integer)
 LANGUAGE sql
 STABLE
AS $fn$
  SELECT NULL::uuid, NULL::integer WHERE false;
$fn$;

CREATE OR REPLACE FUNCTION public.owner_clear_deal(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.owner_list_offers(p_limit integer DEFAULT 20, p_cursor_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_id uuid DEFAULT NULL::uuid, p_bucket text DEFAULT 'all'::text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.report_fall_through(p_offer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.request_boost(p_listing_id uuid, p_package_id uuid, p_bank_account_id uuid, p_bank_reference text)
 RETURNS uuid
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.respond_offer(p_offer_id uuid, p_action text, p_counter_amount numeric DEFAULT NULL::numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.submit_offer(p_listing_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_lease_duration_months integer DEFAULT NULL::integer, p_occupant_type text DEFAULT NULL::text, p_has_pets boolean DEFAULT false, p_move_in_end date DEFAULT NULL::date)
 RETURNS uuid
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.withdraw_offer(p_offer_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

-- 4. the DROP plan, from docs/nov_30/sql_drop_list.md section 11 (a test compares this block with it) ----
-- BEGIN DROP PLAN

-- step 2: foreign key listings.fk_listings_local_broker
ALTER TABLE public.listings DROP CONSTRAINT fk_listings_local_broker;

-- step 2: foreign key listings.fk_listings_sourcing_admin
ALTER TABLE public.listings DROP CONSTRAINT fk_listings_sourcing_admin;

-- step 3: views
DROP VIEW public.listing_current_deals, public.listing_current_reservations;

-- step 4: policy offer_events.offer_events_participant_select
DROP POLICY offer_events_participant_select ON public.offer_events;

-- step 4: policy offers.offers_participant_select
DROP POLICY offers_participant_select ON public.offers;

-- step 5: trigger listings.trg_listing_deal_below_price
DROP TRIGGER trg_listing_deal_below_price ON public.listings;

-- step 5: trigger listings.trg_listing_unavailable_cascade
DROP TRIGGER trg_listing_unavailable_cascade ON public.listings;

-- step 5: trigger profiles.trg_profile_staff_assignment
DROP TRIGGER trg_profile_staff_assignment ON public.profiles;

-- step 5: trigger activities.trg_backfill_only_activities
DROP TRIGGER trg_backfill_only_activities ON public.activities;

-- step 5: trigger activities.trg_requirement_touch_activity
DROP TRIGGER trg_requirement_touch_activity ON public.activities;

-- step 5: trigger advisor_profiles.trg_advisor_staff_assignment
DROP TRIGGER trg_advisor_staff_assignment ON public.advisor_profiles;

-- step 5: trigger agreement_codes.trg_agreement_code_transition_guard
DROP TRIGGER trg_agreement_code_transition_guard ON public.agreement_codes;

-- step 5: trigger agreements.trg_agreement_rules
DROP TRIGGER trg_agreement_rules ON public.agreements;

-- step 5: trigger agreements.trg_agreement_transition_guard
DROP TRIGGER trg_agreement_transition_guard ON public.agreements;

-- step 5: trigger city_admin_profiles.trg_city_admin_staff_assignment
DROP TRIGGER trg_city_admin_staff_assignment ON public.city_admin_profiles;

-- step 5: trigger city_finance_profiles.trg_city_finance_staff_assignment
DROP TRIGGER trg_city_finance_staff_assignment ON public.city_finance_profiles;

-- step 5: trigger customers.trg_customer_transition_guard
DROP TRIGGER trg_customer_transition_guard ON public.customers;

-- step 5: trigger inquiries.trg_backfill_only_inquiries
DROP TRIGGER trg_backfill_only_inquiries ON public.inquiries;

-- step 5: trigger inquiries.trg_customer_merged_readonly_inquiry
DROP TRIGGER trg_customer_merged_readonly_inquiry ON public.inquiries;

-- step 5: trigger inquiries.trg_requirement_touch_inquiry
DROP TRIGGER trg_requirement_touch_inquiry ON public.inquiries;

-- step 5: trigger invoices.trg_lock_invoice_identity
DROP TRIGGER trg_lock_invoice_identity ON public.invoices;

-- step 5: trigger listing_transactions.trg_deal_agreed_variance
DROP TRIGGER trg_deal_agreed_variance ON public.listing_transactions;

-- step 5: trigger listing_transactions.trg_deal_transition_guard
DROP TRIGGER trg_deal_transition_guard ON public.listing_transactions;

-- step 5: trigger listing_transactions.trg_lock_txn_financials
DROP TRIGGER trg_lock_txn_financials ON public.listing_transactions;

-- step 5: trigger listing_transactions.trg_notify_listing_transaction_change
DROP TRIGGER trg_notify_listing_transaction_change ON public.listing_transactions;

-- step 5: trigger listing_transactions.trg_txn_geo
DROP TRIGGER trg_txn_geo ON public.listing_transactions;

-- step 5: trigger local_broker_profiles.trg_local_broker_staff_assignment
DROP TRIGGER trg_local_broker_staff_assignment ON public.local_broker_profiles;

-- step 5: trigger offer_events.trg_requirement_touch_offer_event
DROP TRIGGER trg_requirement_touch_offer_event ON public.offer_events;

-- step 5: trigger offers.trg_customer_blocked_offer
DROP TRIGGER trg_customer_blocked_offer ON public.offers;

-- step 5: trigger offers.trg_customer_merged_readonly_offer
DROP TRIGGER trg_customer_merged_readonly_offer ON public.offers;

-- step 5: trigger offers.trg_offer_transition_guard
DROP TRIGGER trg_offer_transition_guard ON public.offers;

-- step 5: trigger payout_requests.trg_payout_dispute_hold
DROP TRIGGER trg_payout_dispute_hold ON public.payout_requests;

-- step 5: trigger payout_requests.trg_payout_geo
DROP TRIGGER trg_payout_geo ON public.payout_requests;

-- step 5: trigger payout_requests.trg_payout_transition_guard
DROP TRIGGER trg_payout_transition_guard ON public.payout_requests;

-- step 5: trigger property_requirements.trg_customer_blocked_requirement
DROP TRIGGER trg_customer_blocked_requirement ON public.property_requirements;

-- step 5: trigger property_requirements.trg_customer_merged_readonly_requirement
DROP TRIGGER trg_customer_merged_readonly_requirement ON public.property_requirements;

-- step 5: trigger property_requirements.trg_notify_requirement_change
DROP TRIGGER trg_notify_requirement_change ON public.property_requirements;

-- step 5: trigger property_requirements.trg_requirement_transition_guard
DROP TRIGGER trg_requirement_transition_guard ON public.property_requirements;

-- step 5: trigger requirement_advisor_events.trg_backfill_only_requirement_advisor_events
DROP TRIGGER trg_backfill_only_requirement_advisor_events ON public.requirement_advisor_events;

-- step 5: trigger showing_requests.trg_requirement_touch_showing
DROP TRIGGER trg_requirement_touch_showing ON public.showing_requests;

-- step 5: trigger showing_requests.trg_showing_executor_audit
DROP TRIGGER trg_showing_executor_audit ON public.showing_requests;

-- step 5: trigger showing_requests.trg_showing_executor_rules
DROP TRIGGER trg_showing_executor_rules ON public.showing_requests;

-- step 5: trigger showing_requests.trg_showing_transition_guard
DROP TRIGGER trg_showing_transition_guard ON public.showing_requests;

-- step 5: trigger showing_requests.trg_showings_geo
DROP TRIGGER trg_showings_geo ON public.showing_requests;

-- step 5: trigger staff_assignments.trg_staff_assignment_to_profile
DROP TRIGGER trg_staff_assignment_to_profile ON public.staff_assignments;

-- step 5: trigger subcity_admin_profiles.trg_subcity_admin_staff_assignment
DROP TRIGGER trg_subcity_admin_staff_assignment ON public.subcity_admin_profiles;

-- step 6: functions
DROP FUNCTION public._active_advisor(p_profile uuid),
    public._actor_customer(),
    public._agreement_capturers(p_offer uuid),
    public._apply_offer_response(p_offer uuid, p_role "OfferActorRole", p_action text, p_amount numeric, p_actor uuid, p_agent uuid, p_call_record uuid),
    public._assert_listing_withdrawable(p_listing uuid),
    public._assign_requirement_advisor(p_requirement uuid, p_advisor uuid, p_reason "AdvisorChangeReason", p_actor uuid, p_note text, p_expected_current uuid),
    public._assign_showing_executor(p_showing uuid, p_executor uuid, p_actor uuid, p_slot_start timestamp with time zone),
    public._assign_waiting_requirements(p_sub_city uuid),
    public._assignment_chain(p_listing uuid),
    public._bind_agreement_code(p_agreement uuid, p_serial text, p_actor uuid),
    public._broker_tier(p_broker uuid),
    public._cancel_showing(p_showing uuid, p_reason "ShowingCancelReason", p_actor uuid, p_note text),
    public._check_offer_terms(p_price numeric, p_amount numeric, p_occupants integer, p_move_in date, p_move_in_end date),
    public._create_requirement(p_customer uuid, p_criteria jsonb, p_actor uuid),
    public._customer_survivor(p_customer uuid),
    public._deal_agreed_variance(p_offer uuid, p_closing numeric),
    public._designated_closer(p_listing uuid),
    public._executor_candidates(p_requirement uuid, p_listing uuid),
    public._expire_stale_requirements(p_active_days integer, p_abandon_days integer),
    public._extend_reservation(p_listing uuid, p_by uuid, p_extension interval),
    public._find_or_create_customer(p_profile_id uuid, p_phone text, p_whatsapp text, p_telegram text, p_email text, p_name text, p_actor uuid),
    public._find_or_create_requirement(p_customer uuid, p_listing uuid, p_channel "InquiryChannel", p_actor uuid),
    public._guest_hash(p_value text, p_salt text),
    public._guest_offer_authority(p_uid uuid, p_requirement uuid),
    public._is_my_customer(p_customer uuid),
    public._issue_offer_guest_token(p_offer uuid, p_actor uuid, p_token text),
    public._link_customer_profile(p_profile_id uuid),
    public._listing_unavailable_cascade(p_listing uuid, p_actor uuid),
    public._mark_agreement_signed(p_agreement_id uuid, p_which text, p_occurred_at timestamp with time zone),
    public._normalize_requirement_criteria(p_criteria jsonb, p_fallback_city uuid),
    public._notify_offer_advisor(p_offer uuid, p_template text, p_title text, p_body text, p_skip uuid[]),
    public._offer_actor_role(p_side text),
    public._offer_party(p_offer uuid, p_uid uuid),
    public._offer_requirement_ready(p_requirement uuid, p_actor uuid),
    public._open_reservation(p_listing uuid, p_agreement uuid, p_reserved_at timestamp with time zone),
    public._register_agreement_photo(p_agreement_id uuid, p_storage_path text, p_file_hash text, p_serial text),
    public._reject_open_payouts(p_transaction_id uuid),
    public._release_reservation(p_listing uuid, p_reason text),
    public._require_agreement_capturer(p_agreement uuid, p_step text),
    public._require_broker(),
    public._require_showing_executor(p_showing uuid),
    public._requirement_advisor_candidates(p_requirement uuid),
    public._requirement_terminal_cascade(p_requirement uuid, p_to "RequirementStatus", p_deal uuid, p_actor uuid),
    public._reschedule_showing(p_showing uuid, p_start timestamp with time zone, p_actor uuid),
    public._set_listing_deal(p_listing uuid, p_price numeric, p_expires_at timestamp with time zone),
    public._slot_bounds(p_date date, p_idx integer, OUT start_at timestamp with time zone, OUT end_at timestamp with time zone),
    public._slot_index(p_ts timestamp with time zone),
    public._staff_active(p_profile uuid, p_role "UserRole"),
    public._store_customer_phone_otp(p_requirement uuid, p_actor uuid, p_code text),
    public._transition_agreement(p_id uuid, p_to "AgreementStatus", p_from "AgreementStatus"),
    public._transition_agreement_code(p_id uuid, p_to "AgreementCodeStatus", p_from "AgreementCodeStatus"),
    public._transition_customer(p_id uuid, p_to "CustomerStatus", p_actor uuid, p_reason text),
    public._transition_deal(p_id uuid, p_to "DealVerificationStatus", p_from "DealVerificationStatus"),
    public._transition_offer(p_id uuid, p_to "OfferStatus", p_actor uuid, p_close_reason "OfferCloseReason"),
    public._transition_payout(p_id uuid, p_to "PayoutStatus", p_from "PayoutStatus"),
    public._transition_requirement(p_id uuid, p_to "RequirementStatus", p_actor uuid, p_reason "RequirementCloseReason", p_note text, p_deal uuid),
    public._transition_showing(p_id uuid, p_to "ShowingStatus", p_actor uuid, p_cancel_reason "ShowingCancelReason"),
    public._trg_deal_agreed_variance(),
    public._trg_payout_dispute_hold(),
    public._update_requirement_criteria(p_requirement uuid, p_patch jsonb, p_actor uuid),
    public._warn_expiring_requirements(p_active_days integer, p_warn_days integer),
    public.abandon_deal(p_deal_id uuid, p_reason text),
    public.apply_for_broker(p_phone text, p_sub_city_id uuid, p_note text),
    public.approve_boost(p_id uuid),
    public.block_broker_slot(p_date date, p_slot_index integer, p_type text),
    public.broker_delete_listing_video(p_media_id uuid),
    public.broker_request_video_upload(p_listing_id uuid, p_content_type text, p_size_bytes integer),
    public.cancel_guest_offer_draft(p_offer_id uuid),
    public.capture_signed_agreement(p_offer_id uuid, p_client_draft_id text, p_payload jsonb, p_photo_key text, p_file_hash text, p_code_serial text),
    public.clear_broker_deal(p_id uuid),
    public.close_broker_deal_v2(p_offer_id uuid, p_payload jsonb),
    public.complete_broker_showing(p_showing_id uuid, p_outcome text, p_note text),
    public.confirm_closing_amount(p_transaction_id uuid, p_agrees boolean),
    public.confirm_guest_offer(p_token text),
    public.delete_broker_listing(p_id uuid),
    public.draft_offer(p_requirement_id uuid, p_listing_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_lease_duration_months integer, p_occupant_type text, p_has_pets boolean, p_move_in_end date),
    public.draft_offer_for_guest(p_requirement_id uuid, p_listing_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_verbal_consent text, p_lease_duration_months integer, p_occupant_type text, p_has_pets boolean, p_move_in_end date, p_call_reference text),
    public.fn_agreement_rules(),
    public.fn_customer_blocked(),
    public.fn_customer_merged_readonly(),
    public.fn_guard_backfill_only(),
    public.fn_listing_deal_below_price(),
    public.fn_listing_unavailable_cascade(),
    public.fn_lock_invoice_identity(),
    public.fn_lock_transaction_financials(),
    public.fn_notify_listing_transaction_change(),
    public.fn_notify_requirement_change(),
    public.fn_per_role_to_staff_assignment(),
    public.fn_profile_to_staff_assignment(),
    public.fn_requirement_touch(),
    public.fn_set_geo_from_listing(),
    public.fn_set_geo_from_transaction(),
    public.fn_showing_executor_audit(),
    public.fn_showing_executor_rules(),
    public.fn_staff_assignment_to_profile(),
    public.get_broker_context(),
    public.get_broker_dashboard(),
    public.get_broker_deal(p_payout_id uuid),
    public.get_broker_listing(p_id uuid),
    public.get_broker_notifications(),
    public.get_broker_showing(p_showing_id uuid),
    public.get_deal_commission_preview_v2(p_offer_id uuid, p_closing_price numeric, p_contract_type text),
    public.get_guest_offer_for_token(p_token text),
    public.get_legacy_record(p_source_table text, p_source_id uuid),
    public.get_my_last_broker_application(),
    public.get_offer_agreement(p_offer_id uuid),
    public.list_broker_deals(p_bucket text),
    public.list_broker_listings(p_status text),
    public.list_broker_slots(p_from date, p_to date),
    public.list_deal_payment_accounts_v2(p_offer_id uuid),
    public.mark_agreement_owner_signed(p_agreement_id uuid, p_occurred_at timestamp with time zone),
    public.mark_agreement_tenant_signed(p_agreement_id uuid, p_occurred_at timestamp with time zone),
    public.mark_all_broker_notifications_read(),
    public.mark_broker_notification_read(p_id uuid),
    public.notify_overdue_showings(),
    public.raise_dispute(p_subject_type text, p_subject_id uuid, p_reason text),
    public.register_agreement_photo(p_agreement_id uuid, p_storage_path text, p_file_hash text, p_code_serial text),
    public.reject_boost(p_id uuid),
    public.renew_broker_listing(p_id uuid),
    public.request_broker_boost(p_listing_id uuid, p_package_id uuid, p_bank_account_id uuid, p_bank_reference text),
    public.reschedule_broker_showing(p_showing_id uuid, p_date date, p_slot_index integer),
    public.resolve_requirement_advisor(p_requirement uuid),
    public.respond_offer_on_behalf(p_offer_id uuid, p_on_behalf_of text, p_action text, p_counter_amount numeric, p_call_outcome text, p_verbal_consent text, p_call_reference text),
    public.resubmit_broker_deal(p_deal_id uuid, p_payload jsonb),
    public.save_agreement_draft(p_client_draft_id text, p_payload jsonb),
    public.set_broker_listing_status(p_id uuid, p_status text),
    public.start_broker_showing(p_showing_id uuid, p_lat numeric, p_lng numeric),
    public.submit_broker_application(p_payload jsonb),
    public.submit_offer_on_behalf(p_requirement_id uuid, p_listing_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_verbal_consent text, p_lease_duration_months integer, p_occupant_type text, p_has_pets boolean, p_move_in_end date, p_call_reference text),
    public.unblock_broker_slot(p_slot_id uuid),
    public.update_partner_profile(p_full_name text, p_avatar_url text),
    public.upsert_broker_listing(p_id uuid, p_payload jsonb),
    public.verify_broker_showing_code(p_showing_id uuid, p_code text),
    public.verify_customer_phone_otp(p_requirement_id uuid, p_code text);

-- step 7: tables
DROP TABLE public.activities,
    public.advisor_profiles,
    public.agreement_code_batches,
    public.agreement_codes,
    public.agreement_events,
    public.agreements,
    public.boost_bank_accounts,
    public.boost_packages,
    public.broker_applications,
    public.calendar_slots,
    public.city_admin_profiles,
    public.city_finance_profiles,
    public.commission_rule_proposals,
    public.commission_rules,
    public.company_payment_accounts,
    public.customer_contacts,
    public.customer_phone_otps,
    public.customers,
    public.disputes,
    public.follow_ups,
    public.inquiries,
    public.intake_city_assignments,
    public.invoices,
    public.lease_contracts,
    public.ledger_adjustments,
    public.legacy_crm_archive,
    public.legacy_record_map,
    public.legal_documents,
    public.lister_verification_tasks,
    public.listing_boost_records,
    public.listing_promotions,
    public.listing_reservations,
    public.listing_transactions,
    public.local_broker_profiles,
    public.offer_events,
    public.offer_guest_tokens,
    public.offers,
    public.on_behalf_actions,
    public.ownership_verifications,
    public.payments,
    public.payout_requests,
    public.property_requirements,
    public.requirement_advisor_events,
    public.requirement_areas,
    public.requirement_listings,
    public.reservation_conflicts,
    public.showing_requests,
    public.staff_assignments,
    public.subcity_admin_profiles,
    public.transaction_ledger_entries;

-- step 8: types
DROP TYPE public."ActivityDirection",
    public."ActivityType",
    public."AdjustmentKind",
    public."AdjustmentStatus",
    public."AdvisorChangeReason",
    public."AgreementCodeStatus",
    public."AgreementEventType",
    public."AgreementStatus",
    public."BrokerTier",
    public."CalendarSlotType",
    public."CallDisposition",
    public."CompanyPaymentAccountKind",
    public."ContactKind",
    public."ContractType",
    public."CustomerContactChannel",
    public."CustomerStatus",
    public."DealVerificationStatus",
    public."DisputeResolution",
    public."DisputeSubjectType",
    public."FollowUpReason",
    public."FollowUpStatus",
    public."InquiryChannel",
    public."InquiryOutcome",
    public."InvoiceStatus",
    public."LedgerEntryType",
    public."LegalDocumentType",
    public."ListerVerificationOutcome",
    public."ListerVerificationTaskStatus",
    public."ListerVerificationTrigger",
    public."OccupantType",
    public."OfferActorRole",
    public."OfferActorType",
    public."OfferCloseReason",
    public."OfferEventType",
    public."OfferStatus",
    public."OnBehalfActionOutcome",
    public."OnBehalfActionType",
    public."OnBehalfParty",
    public."PaymentChannel",
    public."PaymentStatus",
    public."PayoutStatus",
    public."PayoutType",
    public."PreferredLanguage",
    public."RenewalStatus",
    public."RequirementCloseReason",
    public."RequirementListingSource",
    public."RequirementListingStatus",
    public."RequirementStatus",
    public."ReservationConflictStatus",
    public."ShowingCancelReason",
    public."ShowingOutcome",
    public."ShowingStatus",
    public."TenantConfirmationStatus",
    public."VerifiedVia";

-- END DROP PLAN

-- 5. post-conditions --------------------------------------------------------------------------------
DO $post$
DECLARE
  v_left   text;
  v_n      int;
  v_open   text;
BEGIN
  SELECT string_agg(m.source_table, ', ') INTO v_left
  FROM archive_v1._manifest m
  WHERE m.kind = 'archived' AND to_regclass(format('public.%I', m.source_table)) IS NOT NULL;
  IF v_left IS NOT NULL THEN
    RAISE EXCEPTION 'v2_archive: archived tables still in public: %', v_left;
  END IF;

  SELECT count(*) INTO v_n FROM archive_v1._manifest;
  IF v_n <> 55 THEN
    RAISE EXCEPTION 'v2_archive: manifest has % rows, expected 55', v_n;
  END IF;

  SELECT string_agg(DISTINCT grantee || ':' || table_name, ', ') INTO v_open
  FROM information_schema.table_privileges
  WHERE table_schema = 'archive_v1' AND grantee IN ('anon', 'authenticated', 'PUBLIC');
  IF v_open IS NOT NULL THEN
    RAISE EXCEPTION 'v2_archive: archive_v1 is readable by %', v_open;
  END IF;
END
$post$;
