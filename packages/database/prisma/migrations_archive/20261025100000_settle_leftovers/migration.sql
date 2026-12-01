-- Oct-19 plan P5.6: the leftovers that were noted but never scheduled.
--
-- B2 (audit): a guest's dial-tap inquiry expired after 2 h while the intake SLA is 24 h, so a tap made
-- after working hours was closed before intake could see it. The default is now 24 h. Settings are
-- append-only, so the live value is moved by appending a new version, and only when the newest row is
-- still at the old default (an operator's deliberate value is never overwritten).
--
-- A3 (audit): "can a customer see and act on this listing" was answered by four copies of one
-- predicate in SQL (and more in TypeScript). It now has one definition each:
--   listing_is_discoverable(is_public, status, deleted_at)   browse, search, create_inquiry, saved searches
--   listing_accepts_offers(is_public, status, deleted_at)    adds under_offer (tier-1 reserve keeps taking offers)
-- TypeScript mirrors them in packages/api/src/listing-visibility.ts; a database test pins the two together
-- for every ListingStatus value, so a new status cannot be forgotten in one place.
--
-- The function bodies below are the live definitions with only the listing predicate replaced.

ALTER TABLE public.system_configuration ALTER COLUMN contact_attempt_ttl_hours SET DEFAULT 24;

DO $$
DECLARE r public.system_configuration;
BEGIN
  SELECT * INTO r FROM public.system_configuration ORDER BY created_at DESC LIMIT 1;
  IF FOUND AND r.contact_attempt_ttl_hours = 2 THEN
    r.id := gen_random_uuid()::text;
    r.created_at := now();
    r.updated_at := now();
    r.created_by_id := NULL;
    r.contact_attempt_ttl_hours := 24;
    INSERT INTO public.system_configuration VALUES (r.*);
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.listing_is_discoverable(p_is_public boolean, p_status public."ListingStatus", p_deleted_at timestamptz)
RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT p_is_public IS TRUE AND p_status = 'active' AND p_deleted_at IS NULL $$;

CREATE OR REPLACE FUNCTION public.listing_accepts_offers(p_is_public boolean, p_status public."ListingStatus", p_deleted_at timestamptz)
RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT p_is_public IS TRUE AND p_status IN ('active', 'under_offer') AND p_deleted_at IS NULL $$;

GRANT EXECUTE ON FUNCTION public.listing_is_discoverable(boolean, public."ListingStatus", timestamptz) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.listing_accepts_offers(boolean, public."ListingStatus", timestamptz) TO anon, authenticated, service_role;


CREATE OR REPLACE FUNCTION public.create_inquiry(p_listing_id uuid, p_device_id text DEFAULT NULL::text, p_ip text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid         uuid := auth.uid();
  v_ttl         integer;
  v_phone       text;
  v_whatsapp    text;
  v_telegram    text;
  v_listing     record;
  v_device      text := nullif(btrim(coalesce(p_device_id, '')), '');
  v_ip          text := nullif(btrim(coalesce(p_ip, '')), '');
  v_contact     text;
  v_name        text;
  v_recent      integer;
  v_customer    uuid;
  v_requirement uuid;
  v_id          uuid;
BEGIN
  -- Runtime config. ORDER BY created_at DESC, not `id = 'GLOBAL_SETTINGS'`:
  -- system_configuration is append-only-versioned and the current config is the
  -- NEWEST row (deviation 9). Same coalesce defaults as the function this replaces.
  SELECT coalesce(sc.contact_attempt_ttl_hours, 24),
         sc.call_center_phone, sc.company_whatsapp, sc.company_telegram
    INTO v_ttl, v_phone, v_whatsapp, v_telegram
    FROM public.system_configuration sc
   ORDER BY sc.created_at DESC
   LIMIT 1;
  v_ttl := coalesce(v_ttl, 24);

  -- Listing must be publicly visible.
  SELECT l.id, l.is_high_value INTO v_listing
    FROM public.listings l
   WHERE l.id = p_listing_id
     AND public.listing_is_discoverable(l.is_public, l.status, l.deleted_at);
  IF v_listing.id IS NULL THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- Only managed-tier listings route through GezaLink (D1). Deviation 6: the
  -- FROZEN column, never a live threshold comparison.
  IF NOT v_listing.is_high_value THEN
    RAISE EXCEPTION 'not_high_value' USING ERRCODE = 'P0001';
  END IF;

  -- The signed-in caller's own contact, for the per-contact velocity cap and for
  -- the inquiry's contact_value. Verified only: an unverified profile phone is not
  -- an identity (D7).
  IF v_uid IS NOT NULL THEN
    SELECT c.phone INTO v_contact FROM public._profile_verified_contacts(v_uid) c;
    SELECT p.full_name INTO v_name FROM public.profiles p WHERE p.id = v_uid;
  END IF;

  -- Velocity guards, all three over `inquiries` (Phase 1.4's ix_inquiries_device /
  -- _contact / _ip): per device 10/h, per contact 5/h, per IP 30/h. A guard whose key is
  -- NULL is skipped, not failed.
  IF v_device IS NOT NULL THEN
    SELECT count(*) INTO v_recent FROM public.inquiries i
     WHERE i.device_id = v_device AND i.created_at > now() - interval '1 hour';
    IF v_recent >= 10 THEN RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'P0003'; END IF;
  END IF;
  IF v_contact IS NOT NULL THEN
    SELECT count(*) INTO v_recent FROM public.inquiries i
     WHERE i.contact_value = v_contact AND i.created_at > now() - interval '1 hour';
    IF v_recent >= 5 THEN RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'P0003'; END IF;
  END IF;
  IF v_ip IS NOT NULL THEN
    SELECT count(*) INTO v_recent FROM public.inquiries i
     WHERE i.ip = v_ip AND i.created_at > now() - interval '1 hour';
    IF v_recent >= 30 THEN RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'P0003'; END IF;
  END IF;

  IF v_uid IS NOT NULL THEN
    -- _actor_customer() is strict and would raise not_a_customer for a first-time
    -- caller; a path that CREATES work uses _find_or_create_customer instead
    -- (Phase 1.7 deviation 4). Contact keys are left NULL on purpose: the function
    -- derives the profile's VERIFIED phone and email itself.
    v_customer := public._find_or_create_customer(v_uid, NULL, NULL, NULL, NULL, v_name, v_uid);
    -- D5's attach-or-create rule, plus the requirement_listings upsert.
    v_requirement := public._find_or_create_requirement(v_customer, v_listing.id, 'contact_property', v_uid);
  END IF;

  -- ck_inquiry_handled is biconditional, so handled_at and outcome are written
  -- together or not at all. handled_by_id NULL means "the system auto-linked it",
  -- which is what distinguishes this from intake's linkInquiry.
  INSERT INTO public.inquiries (
    channel, listing_id, customer_id, requirement_id, profile_id,
    device_id, contact_value, contact_name, ip,
    expires_at, handled_at, handled_by_id, outcome
  ) VALUES (
    'contact_property', v_listing.id, v_customer, v_requirement, v_uid,
    v_device, v_contact, nullif(btrim(coalesce(v_name, '')), ''), v_ip,
    CASE WHEN v_uid IS NULL THEN now() + make_interval(hours => v_ttl) END,
    CASE WHEN v_uid IS NULL THEN NULL ELSE now() END,
    NULL,
    CASE WHEN v_uid IS NULL THEN NULL ELSE 'linked'::public."InquiryOutcome" END
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'inquiry_id', v_id,
    -- Deviation 2: the key installed marketplace builds read. Dropped in 5.3.
    'contact_attempt_id', v_id,
    'requirement_id', v_requirement,
    'call_center_phone', nullif(v_phone, ''),
    'company_whatsapp', nullif(v_whatsapp, ''),
    'company_telegram', nullif(v_telegram, '')
  );
END
$function$
;

CREATE OR REPLACE FUNCTION public.draft_offer(p_requirement_id uuid, p_listing_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_lease_duration_months integer DEFAULT NULL::integer, p_occupant_type text DEFAULT NULL::text, p_has_pets boolean DEFAULT false, p_move_in_end date DEFAULT NULL::date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid  uuid := public._require_staff(ARRAY['advisor', 'super_admin']);
  v_req  record;
  v_l    record;
  v_offer uuid;
BEGIN
  SELECT r.id, r.status, r.customer_id, r.current_advisor_id, c.profile_id AS customer_profile
    INTO v_req
    FROM public.property_requirements r
    JOIN public.customers c ON c.id = r.customer_id
   WHERE r.id = p_requirement_id;
  IF v_req.id IS NULL THEN RAISE EXCEPTION 'requirement_not_found' USING ERRCODE = 'P0002'; END IF;

  -- The current advisor drafts; super_admin may too (recorded as themselves).
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_uid AND p.role = 'super_admin')
     AND v_req.current_advisor_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
  END IF;
  IF v_req.status NOT IN ('active', 'paused') THEN
    RAISE EXCEPTION 'requirement_not_active' USING ERRCODE = 'P0001';
  END IF;
  -- A customer with no account cannot confirm a draft (and has no one to be told), so a
  -- draft needs a registered profile. This is a rule now, no longer a column constraint.
  IF v_req.customer_profile IS NULL THEN
    RAISE EXCEPTION 'customer_not_registered' USING ERRCODE = 'P0001';
  END IF;

  SELECT l.id, l.price, l.is_single_unit INTO v_l
    FROM public.listings l
   WHERE l.id = p_listing_id
     AND public.listing_accepts_offers(l.is_public, l.status, l.deleted_at);
  IF v_l.id IS NULL THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM public._check_offer_terms(v_l.price, p_amount, p_occupant_count, p_move_in_date, p_move_in_end);

  IF EXISTS (SELECT 1 FROM public.offers o
              WHERE o.listing_id = p_listing_id AND o.customer_id = v_req.customer_id
                AND o.status IN ('draft', 'submitted', 'countered')) THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END IF;

  BEGIN
    INSERT INTO public.offers (
      listing_id, customer_id, requirement_id, occupant_count, move_in_date, move_in_end_date,
      lease_duration_months, occupant_type, has_pets, initial_amount, current_amount,
      status, last_actor_role, is_single_unit, updated_at
    ) VALUES (
      p_listing_id, v_req.customer_id, p_requirement_id, p_occupant_count,
      p_move_in_date, p_move_in_end, p_lease_duration_months,
      nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false), p_amount, p_amount,
      'draft', 'customer', coalesce(v_l.is_single_unit, true), now()
    ) RETURNING id INTO v_offer;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END;

  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  VALUES (v_req.customer_profile, 'offer_draft_ready',
          jsonb_build_object('offer_id', v_offer, 'listing_id', p_listing_id, 'amount', p_amount),
          'Your advisor prepared an offer',
          'Your advisor prepared an offer of ' || to_char(p_amount, 'FM999,999,999') || ' ETB. Review it and confirm to send it.',
          '/offers/' || v_offer);

  RETURN v_offer;
END
$function$
;

CREATE OR REPLACE FUNCTION public.draft_offer_for_guest(p_requirement_id uuid, p_listing_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_verbal_consent text, p_lease_duration_months integer DEFAULT NULL::integer, p_occupant_type text DEFAULT NULL::text, p_has_pets boolean DEFAULT false, p_move_in_end date DEFAULT NULL::date, p_call_reference text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_req   record;
  v_l     record;
  v_offer uuid;
  v_call  uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;
  IF NOT public._guest_offer_authority(v_uid, p_requirement_id) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0003';
  END IF;
  IF p_verbal_consent IS NULL OR btrim(p_verbal_consent) = '' THEN
    RAISE EXCEPTION 'consent_required' USING ERRCODE = 'P0001';
  END IF;

  SELECT r.id, r.status, r.customer_id, c.profile_id AS customer_profile INTO v_req
    FROM public.property_requirements r JOIN public.customers c ON c.id = r.customer_id
   WHERE r.id = p_requirement_id;
  IF v_req.customer_profile IS NOT NULL THEN RAISE EXCEPTION 'customer_registered' USING ERRCODE = 'P0001'; END IF;
  IF v_req.status NOT IN ('active', 'paused') THEN RAISE EXCEPTION 'requirement_not_active' USING ERRCODE = 'P0001'; END IF;

  -- The proof of consent: a code read back within the last 30 minutes, on a phone that is now verified.
  IF NOT EXISTS (
       SELECT 1 FROM public.customer_phone_otps o
         JOIN public.customer_contacts cc ON cc.id = o.contact_id
        WHERE o.customer_id = v_req.customer_id AND o.requirement_id = p_requirement_id
          AND o.consumed_at > now() - interval '30 minutes' AND cc.verified_at IS NOT NULL) THEN
    RAISE EXCEPTION 'customer_phone_unverified' USING ERRCODE = 'P0001';
  END IF;

  SELECT l.id, l.price, l.is_single_unit INTO v_l
    FROM public.listings l
   WHERE l.id = p_listing_id
     AND public.listing_accepts_offers(l.is_public, l.status, l.deleted_at);
  IF v_l.id IS NULL THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM public._check_offer_terms(v_l.price, p_amount, p_occupant_count, p_move_in_date, p_move_in_end);

  IF EXISTS (SELECT 1 FROM public.offers o
              WHERE o.listing_id = p_listing_id AND o.customer_id = v_req.customer_id
                AND o.status IN ('draft', 'submitted', 'countered', 'accepted')) THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END IF;

  BEGIN
    INSERT INTO public.offers (
      listing_id, customer_id, requirement_id, occupant_count, move_in_date, move_in_end_date,
      lease_duration_months, occupant_type, has_pets, initial_amount, current_amount,
      status, last_actor_role, is_single_unit, updated_at
    ) VALUES (
      p_listing_id, v_req.customer_id, p_requirement_id, p_occupant_count,
      p_move_in_date, p_move_in_end, p_lease_duration_months,
      nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false), p_amount, p_amount,
      'draft', 'customer', coalesce(v_l.is_single_unit, true), now()
    ) RETURNING id INTO v_offer;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END;

  INSERT INTO public.on_behalf_actions (agent_id, offer_id, listing_id, action_type, on_behalf_of, counter_amount,
                                        call_outcome, verbal_consent_note, call_reference)
  VALUES (v_uid, v_offer, p_listing_id, 'guest_offer_draft', 'tenant', p_amount, 'reached_continuing',
          btrim(p_verbal_consent), nullif(btrim(coalesce(p_call_reference, '')), ''))
  RETURNING id INTO v_call;

  RETURN jsonb_build_object('offer_id', v_offer, 'call_record_id', v_call);
END
$function$
;

CREATE OR REPLACE FUNCTION public.submit_offer(p_listing_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_lease_duration_months integer DEFAULT NULL::integer, p_occupant_type text DEFAULT NULL::text, p_has_pets boolean DEFAULT false, p_move_in_end date DEFAULT NULL::date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid       uuid := auth.uid();
  v_l         record;
  v_recipient uuid;
  v_name      text;
  v_customer  uuid;
  v_req       uuid;
  v_advisor   uuid;
  v_offer     uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;

  -- Tier 1: a listing under offer still takes new offers; only `reserved` blocks them.
  SELECT l.id, l.price, l.owner_id, l.local_broker_id, l.is_single_unit, l.purpose INTO v_l
    FROM public.listings l
   WHERE l.id = p_listing_id
     AND public.listing_accepts_offers(l.is_public, l.status, l.deleted_at);
  IF v_l.id IS NULL THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;

  v_recipient := coalesce(v_l.local_broker_id, v_l.owner_id);
  IF v_recipient = v_uid THEN RAISE EXCEPTION 'own_listing' USING ERRCODE = 'P0001'; END IF;
  PERFORM public._check_offer_terms(v_l.price, p_amount, p_occupant_count, p_move_in_date, p_move_in_end);

  PERFORM set_config('gezalink.actor_kind', 'customer', true);
  SELECT p.full_name INTO v_name FROM public.profiles p WHERE p.id = v_uid;
  v_customer := public._find_or_create_customer(v_uid, NULL, NULL, NULL, NULL, v_name, v_uid);

  IF EXISTS (SELECT 1 FROM public.offers o
              WHERE o.listing_id = p_listing_id
                AND o.customer_id = v_customer
                AND o.status IN ('draft', 'submitted', 'countered')) THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END IF;

  v_req := public._find_or_create_requirement(v_customer, p_listing_id, 'send_offer', v_uid);
  -- `active` needs a purpose, and a requirement attached under D5 can predate it
  -- (NULL until qualified): the offer's own listing supplies it.
  UPDATE public.property_requirements SET purpose = v_l.purpose WHERE id = v_req AND purpose IS NULL;
  v_advisor := public._offer_requirement_ready(v_req, v_uid);

  BEGIN
    INSERT INTO public.offers (
      listing_id, customer_id, requirement_id, occupant_count, move_in_date, move_in_end_date,
      lease_duration_months, occupant_type, has_pets, initial_amount, current_amount,
      status, last_actor_role, is_single_unit, updated_at
    ) VALUES (
      p_listing_id, v_customer, v_req, p_occupant_count, p_move_in_date, p_move_in_end,
      p_lease_duration_months, nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false),
      p_amount, p_amount,
      'submitted', 'customer', coalesce(v_l.is_single_unit, true), now()
    ) RETURNING id INTO v_offer;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END;

  INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type, amount)
  VALUES (v_offer, v_uid, 'customer', 'offer', p_amount);

  INSERT INTO public.inquiries (channel, listing_id, customer_id, requirement_id, profile_id, contact_name,
                                handled_at, handled_by_id, outcome)
  VALUES ('send_offer', p_listing_id, v_customer, v_req, v_uid, nullif(btrim(coalesce(v_name, '')), ''),
          now(), NULL, 'linked');

  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  VALUES (v_recipient, 'offer_received',
          jsonb_build_object('offer_id', v_offer, 'listing_id', p_listing_id, 'amount', p_amount),
          'New offer received',
          coalesce(v_name, 'A tenant') || ' offered ' || to_char(p_amount, 'FM999,999,999') || ' ETB',
          '/offers/' || v_offer);
  PERFORM public._notify_offer_advisor(
    v_offer, 'offer_assigned', 'New offer to advise',
    coalesce(v_name, 'A buyer') || ' submitted an offer — follow up with the owner.',
    ARRAY[v_uid, v_recipient]);

  RETURN v_offer;
END
$function$
;

CREATE OR REPLACE FUNCTION public.notify_saved_search_matches()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record;
  v_count integer;
  v_notified integer := 0;
  v_types text[];
begin
  for r in select * from public.saved_searches loop
    v_types := case when jsonb_typeof(r.filters -> 'types') = 'array'
                    then array(select lower(jsonb_array_elements_text(r.filters -> 'types'))) end;

    select count(*) into v_count
    from public.listings l
    join public.sub_cities sc on sc.id = l.sub_city_id
    left join public.property_metadata pm on pm.id = l.id
    where public.listing_is_discoverable(l.is_public, l.status, l.deleted_at)
      and (r.last_notified_at is null or l.created_at > r.last_notified_at)
      and (v_types is null or array_length(v_types, 1) is null or l.property_type::text = any (v_types))
      and (r.filters ->> 'purpose' is null or l.purpose::text = (r.filters ->> 'purpose'))
      and ((r.filters ->> 'priceMin') is null or l.price >= (r.filters ->> 'priceMin')::numeric)
      and ((r.filters ->> 'priceMax') is null or l.price <= (r.filters ->> 'priceMax')::numeric)
      and ((r.filters ->> 'minBeds') is null or coalesce(pm.bedrooms, 0) >= (r.filters ->> 'minBeds')::int)
      and ((r.filters ->> 'subcity') is null or sc.name ilike '%' || (r.filters ->> 'subcity') || '%');

    if v_count > 0 then
      insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      values (
        r.profile_id, 'saved_search_match',
        jsonb_build_object('saved_search_id', r.id, 'match_count', v_count),
        'New matches for “' || r.name || '”',
        v_count || ' new ' || case when v_count = 1 then 'listing matches' else 'listings match' end || ' your saved search.',
        '/saved-searches'
      );
      update public.saved_searches set last_notified_at = now() where id = r.id;
      v_notified := v_notified + 1;
    end if;
  end loop;
  return jsonb_build_object('notified', v_notified);
end; $function$
;

CREATE OR REPLACE FUNCTION public.owner_add_listing_media(p_listing_id uuid, p_storage_url text, p_is_primary boolean DEFAULT false, p_sort_order integer DEFAULT 0)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner uuid;
  v_id    uuid;
begin
  if auth.uid() is null then
    raise exception 'unauthenticated';
  end if;
  if exists (select 1 from public.profiles where id = auth.uid() and role = 'local_broker') then
    raise exception 'broker_not_allowed';
  end if;

  select owner_id into v_owner from public.listings where id = p_listing_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  if p_is_primary then
    update public.listing_media set is_primary = false where listing_id = p_listing_id;
  end if;

  insert into public.listing_media (
    listing_id, storage_url, watermark_status, watermarked_url,
    upload_source, is_primary, sort_order, uploaded_by_id, created_at
  ) values (
    p_listing_id, p_storage_url, 'applied', p_storage_url,
    'owner_upload', p_is_primary, coalesce(p_sort_order, 0), auth.uid(), now()
  )
  returning id into v_id;

  return v_id;
end;
$function$
;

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
           FROM public.listing_current_deals d
          WHERE (d.listing_id = l.id)) AS deal_price,
    (( SELECT d.deal_expires_at
           FROM public.listing_current_deals d
          WHERE (d.listing_id = l.id)))::timestamp with time zone AS deal_expires_at
   FROM (((((public.listings l
     JOIN public.sub_cities sc ON ((sc.id = l.sub_city_id)))
     JOIN public.cities c ON ((c.id = sc.city_id)))
     LEFT JOIN public.property_metadata pm ON ((pm.id = l.id)))
     LEFT JOIN public.profiles o ON ((o.id = l.owner_id)))
     CROSS JOIN LATERAL ( SELECT (((((abs((((('x'::text || substr(md5(((l.id)::text || 'bearing'::text)), 1, 8)))::bit(32))::integer)::bigint) % (100000)::bigint))::double precision / (100000.0)::double precision) * (2)::double precision) * pi()) AS angle,
            ((120.0)::double precision + ((((abs((((('x'::text || substr(md5(((l.id)::text || 'dist'::text)), 1, 8)))::bit(32))::integer)::bigint) % (100000)::bigint))::double precision / (100000.0)::double precision) * (130.0)::double precision)) AS dist_m) j)
  WHERE public.listing_is_discoverable(l.is_public, l.status, l.deleted_at);

CREATE OR REPLACE VIEW public.mobile_listing_media AS
 SELECT lm.listing_id,
    lm.storage_url,
    lm.is_primary,
    lm.sort_order,
    lm.media_type
   FROM (public.listing_media lm
     JOIN public.listings l ON ((l.id = lm.listing_id)))
  WHERE public.listing_is_discoverable(l.is_public, l.status, l.deleted_at) AND (lm.status = 'ready'::public."MediaAssetStatus");
