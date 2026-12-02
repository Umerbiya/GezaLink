-- S3.5 Lister experience: web. The agency account and the public pages of a lister.
--
-- `agency_profiles` stays closed to `authenticated` and `anon` (row security, no policy). What the web needs goes through
-- functions, the same way S3.4 does it:
--
--   become_agency / update_agency_profile   the caller's own agency page; `become_agency` also moves `profiles.account_type`
--                                           (not writable by `authenticated`) to 'agency' in the same transaction.
--   my_agency / agency_slug_available       the caller reads their own page; the form asks whether a slug is free.
--   public_agency_page / public_lister_page what /agencies/<slug> and /users/<id> show. Badges come from `profile_badges`
--                                           (so from `_profile_trust_badges`). `license_number` is shown only while the
--                                           agency holds Verified Agency (spec §4); a phone number of a person is never here.
--
-- Authorization stays in TypeScript (`assertCan(actor, 'agency.manage')`); the SQL repeats only that the caller is an active
-- `user`, and owns the row it changes.

-- 0. Available from (wizard step 6) -------------------------------------------------------------------------------------------
-- A minor field: it applies at once on a live listing, like the wording of the description.
ALTER TABLE public.listings ADD COLUMN available_from date;
GRANT INSERT (available_from), UPDATE (available_from) ON public.listings TO authenticated;

-- 1. Validation shared by create and update ---------------------------------------------------------------------------------------
-- Raises the stable codes; returns the normalised office phone (NULL when none was given).
CREATE OR REPLACE FUNCTION public._agency_fields_ok(
  p_uid uuid, p_business_name text, p_about_en text, p_about_am text, p_sub_city_id uuid, p_office_phone text,
  p_website text, p_languages text[], p_logo_key text, p_cover_key text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_phone text := NULL;
BEGIN
  IF p_business_name IS NULL OR btrim(p_business_name) = '' OR char_length(btrim(p_business_name)) > 120 THEN
    RAISE EXCEPTION 'invalid_business_name';
  END IF;
  IF char_length(coalesce(p_about_en, '')) > 2000 OR char_length(coalesce(p_about_am, '')) > 2000 THEN
    RAISE EXCEPTION 'invalid_about';
  END IF;
  IF p_sub_city_id IS NOT NULL AND NOT public.sub_city_exists(p_sub_city_id) THEN
    RAISE EXCEPTION 'invalid_sub_city';
  END IF;
  IF nullif(btrim(coalesce(p_office_phone, '')), '') IS NOT NULL THEN
    v_phone := public._normalize_phone(p_office_phone);
    IF v_phone IS NULL THEN RAISE EXCEPTION 'invalid_phone'; END IF;
  END IF;
  IF nullif(btrim(coalesce(p_website, '')), '') IS NOT NULL
     AND (btrim(p_website) !~* '^https?://[^\s/$.?#][^\s]*$' OR char_length(btrim(p_website)) > 200) THEN
    RAISE EXCEPTION 'invalid_website';
  END IF;
  IF p_languages IS NOT NULL AND (cardinality(p_languages) > 6
     OR EXISTS (SELECT 1 FROM unnest(p_languages) l WHERE l NOT IN ('en', 'am', 'om', 'ti', 'so', 'aa'))) THEN
    RAISE EXCEPTION 'invalid_languages';
  END IF;
  -- an image key must sit under the caller's own prefix (the key is minted server-side; this is the second wall)
  IF (p_logo_key IS NOT NULL AND (p_logo_key NOT LIKE 'agencies/' || p_uid::text || '/%' OR p_logo_key LIKE '%..%'))
     OR (p_cover_key IS NOT NULL AND (p_cover_key NOT LIKE 'agencies/' || p_uid::text || '/%' OR p_cover_key LIKE '%..%')) THEN
    RAISE EXCEPTION 'invalid_media_key';
  END IF;
  RETURN v_phone;
END
$function$;

-- 2. Become an agency -----------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.become_agency(
  p_business_name text, p_slug text, p_about_en text DEFAULT NULL, p_about_am text DEFAULT NULL,
  p_office_address text DEFAULT NULL, p_sub_city_id uuid DEFAULT NULL, p_office_phone text DEFAULT NULL,
  p_website text DEFAULT NULL, p_languages text[] DEFAULT '{}', p_logo_key text DEFAULT NULL, p_cover_key text DEFAULT NULL)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_p     public.profiles%ROWTYPE;
  v_phone text;
  v_slug  text := lower(btrim(coalesce(p_slug, '')));
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;
  SELECT * INTO v_p FROM public.profiles WHERE id = v_uid AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR v_p.role <> 'user' THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF v_p.status <> 'active' THEN RAISE EXCEPTION 'account_suspended'; END IF;
  IF v_p.account_type = 'agency' OR EXISTS (SELECT 1 FROM public.agency_profiles WHERE profile_id = v_uid) THEN
    RAISE EXCEPTION 'already_agency';
  END IF;
  IF v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR char_length(v_slug) < 3 OR char_length(v_slug) > 60 THEN
    RAISE EXCEPTION 'invalid_slug';
  END IF;
  v_phone := public._agency_fields_ok(v_uid, p_business_name, p_about_en, p_about_am, p_sub_city_id, p_office_phone,
                                      p_website, p_languages, p_logo_key, p_cover_key);
  IF EXISTS (SELECT 1 FROM public.agency_profiles WHERE slug = v_slug) THEN RAISE EXCEPTION 'slug_taken'; END IF;

  BEGIN
    INSERT INTO public.agency_profiles (profile_id, business_name, slug, logo_key, cover_key, about_en, about_am, office_address,
                                        sub_city_id, office_phone, website, languages)
    VALUES (v_uid, btrim(p_business_name), v_slug, p_logo_key, p_cover_key, nullif(btrim(coalesce(p_about_en, '')), ''),
            nullif(btrim(coalesce(p_about_am, '')), ''), nullif(btrim(coalesce(p_office_address, '')), ''), p_sub_city_id,
            v_phone, nullif(btrim(coalesce(p_website, '')), ''), coalesce(p_languages, '{}'));
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'slug_taken';
  END;
  UPDATE public.profiles SET account_type = 'agency' WHERE id = v_uid;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
  VALUES ('agency_created', 'profile', v_uid, v_uid, jsonb_build_object('slug', v_slug, 'previous_account_type', v_p.account_type));
  RETURN v_uid;
END
$function$;

-- 3. Edit the agency page (the slug is permanent: it is in links and search results) -------------------------------------------
CREATE OR REPLACE FUNCTION public.update_agency_profile(
  p_business_name text, p_about_en text, p_about_am text, p_office_address text, p_sub_city_id uuid, p_office_phone text,
  p_website text, p_languages text[], p_logo_key text, p_cover_key text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_p     public.profiles%ROWTYPE;
  v_phone text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;
  SELECT * INTO v_p FROM public.profiles WHERE id = v_uid AND deleted_at IS NULL;
  IF NOT FOUND OR v_p.role <> 'user' THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF v_p.status <> 'active' THEN RAISE EXCEPTION 'account_suspended'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.agency_profiles WHERE profile_id = v_uid) THEN RAISE EXCEPTION 'not_agency'; END IF;
  v_phone := public._agency_fields_ok(v_uid, p_business_name, p_about_en, p_about_am, p_sub_city_id, p_office_phone,
                                      p_website, p_languages, p_logo_key, p_cover_key);
  UPDATE public.agency_profiles SET
      business_name = btrim(p_business_name), logo_key = p_logo_key, cover_key = p_cover_key,
      about_en = nullif(btrim(coalesce(p_about_en, '')), ''), about_am = nullif(btrim(coalesce(p_about_am, '')), ''),
      office_address = nullif(btrim(coalesce(p_office_address, '')), ''), sub_city_id = p_sub_city_id, office_phone = v_phone,
      website = nullif(btrim(coalesce(p_website, '')), ''), languages = coalesce(p_languages, '{}'), updated_at = now()
    WHERE profile_id = v_uid;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
  VALUES ('agency_updated', 'profile', v_uid, v_uid, '{}'::jsonb);
  RETURN v_uid;
END
$function$;

-- 4. Reads for the owner --------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_agency()
 RETURNS TABLE(business_name text, slug text, logo_key text, cover_key text, about_en text, about_am text, office_address text,
               sub_city_id uuid, office_phone text, website text, languages text[], license_number text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT a.business_name, a.slug, a.logo_key, a.cover_key, a.about_en, a.about_am, a.office_address, a.sub_city_id,
         a.office_phone, a.website, a.languages, a.license_number
    FROM public.agency_profiles a WHERE a.profile_id = auth.uid()
$function$;

CREATE OR REPLACE FUNCTION public.agency_slug_available(p_slug text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT auth.uid() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.agency_profiles a WHERE a.slug = lower(btrim(p_slug)))
$function$;

-- 5. The public pages -----------------------------------------------------------------------------------------------------------
-- An agency page is public once it exists and its owner is an active account.
CREATE OR REPLACE FUNCTION public.public_agency_page(p_slug text)
 RETURNS TABLE(profile_id uuid, business_name text, slug text, logo_key text, cover_key text, about_en text, about_am text,
               office_address text, sub_city_name text, city_name text, office_phone text, website text, languages text[],
               license_number text, member_since integer, trust_badges text[], status_badges text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT a.profile_id, a.business_name, a.slug, a.logo_key, a.cover_key, a.about_en, a.about_am, a.office_address,
         sc.name, c.name, a.office_phone, a.website, a.languages,
         CASE WHEN 'verified_agency' = ANY (public._profile_trust_badges(a.profile_id)) THEN a.license_number END,
         (EXTRACT(year FROM p.created_at))::integer,
         public._profile_trust_badges(a.profile_id),
         coalesce((SELECT b.status_badges FROM public.profile_badges b WHERE b.profile_id = a.profile_id), ARRAY['member_since']::text[])
    FROM public.agency_profiles a
    JOIN public.profiles p ON p.id = a.profile_id AND p.status = 'active' AND p.deleted_at IS NULL
    LEFT JOIN public.sub_cities sc ON sc.id = a.sub_city_id
    LEFT JOIN public.cities c ON c.id = sc.city_id
   WHERE a.slug = lower(btrim(p_slug))
$function$;

-- An individual's page exists while they have a live listing. No phone number, no email; the name is a first name and an initial.
CREATE OR REPLACE FUNCTION public.public_lister_page(p_id uuid)
 RETURNS TABLE(profile_id uuid, display_name text, avatar_key text, member_since integer, trust_badges text[], status_badges text[],
               agency_slug text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT p.id,
         CASE WHEN position(' ' IN btrim(p.full_name)) > 0
              THEN split_part(btrim(p.full_name), ' ', 1) || ' ' || left(split_part(btrim(p.full_name), ' ', 2), 1) || '.'
              ELSE btrim(p.full_name) END,
         p.avatar_url,
         (EXTRACT(year FROM p.created_at))::integer,
         public._profile_trust_badges(p.id),
         ARRAY(SELECT s.badge FROM (SELECT 'responds_quickly'::text AS badge, 1 AS ord WHERE coalesce(st.responds_quickly, false)
                                    UNION ALL SELECT 'member_since'::text, 2) s ORDER BY s.ord),
         (SELECT a.slug FROM public.agency_profiles a WHERE a.profile_id = p.id)
    FROM public.profiles p
    LEFT JOIN public.profile_activity_stats st ON st.profile_id = p.id
   WHERE p.id = p_id AND p.role = 'user' AND p.status = 'active' AND p.deleted_at IS NULL
     AND (EXISTS (SELECT 1 FROM public.agency_profiles a WHERE a.profile_id = p.id)
          OR EXISTS (SELECT 1 FROM public.listings l WHERE l.owner_id = p.id AND public.listing_is_discoverable(l.status, l.deleted_at)))
$function$;

-- 6. Privileges -----------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.become_agency(text, text, text, text, text, uuid, text, text, text[], text, text)',
    'public.update_agency_profile(text, text, text, text, uuid, text, text, text[], text, text)',
    'public.my_agency()',
    'public.agency_slug_available(text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.public_agency_page(text)', 'public.public_lister_page(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', f);
  END LOOP;
  REVOKE ALL ON FUNCTION public._agency_fields_ok(uuid, text, text, text, uuid, text, text, text[], text, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public._agency_fields_ok(uuid, text, text, text, uuid, text, text, text[], text, text) TO service_role;
END
$$;
