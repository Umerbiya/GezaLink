--
-- PostgreSQL database dump
--


-- Dumped from database version 17.11 (Debian 17.11-1.pgdg13+2)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: auth; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA auth;


--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA public;


--
-- Name: AccountType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AccountType" AS ENUM (
    'individual',
    'agency'
);


--
-- Name: BankAccountKind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."BankAccountKind" AS ENUM (
    'bank',
    'wallet'
);


--
-- Name: BillingPeriod; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."BillingPeriod" AS ENUM (
    'monthly',
    'yearly'
);


--
-- Name: BoostKind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."BoostKind" AS ENUM (
    'premium',
    'featured',
    'refresh'
);


--
-- Name: BoostStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."BoostStatus" AS ENUM (
    'scheduled',
    'active',
    'ended',
    'cancelled'
);


--
-- Name: CatalogProductKind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."CatalogProductKind" AS ENUM (
    'posting_fee',
    'boost_premium',
    'boost_featured',
    'boost_refresh',
    'subscription'
);


--
-- Name: ConstructionStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ConstructionStatus" AS ENUM (
    'off_plan',
    'under_construction',
    'ready_to_move'
);


--
-- Name: ContactChannel; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ContactChannel" AS ENUM (
    'phone',
    'whatsapp',
    'telegram'
);


--
-- Name: ConversationStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ConversationStatus" AS ENUM (
    'open',
    'closed',
    'blocked'
);


--
-- Name: EntitlementKind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."EntitlementKind" AS ENUM (
    'listing_slot',
    'boost_premium',
    'boost_featured',
    'refresh'
);


--
-- Name: EntitlementSource; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."EntitlementSource" AS ENUM (
    'order',
    'subscription',
    'grant',
    'migration',
    'credit'
);


--
-- Name: EntitlementStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."EntitlementStatus" AS ENUM (
    'available',
    'consumed',
    'expired',
    'revoked'
);


--
-- Name: ListingCategory; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ListingCategory" AS ENUM (
    'residential',
    'commercial',
    'land'
);


--
-- Name: ListingCheckName; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ListingCheckName" AS ENUM (
    'required_fields',
    'text_policy',
    'duplicate_photos',
    'duplicate_listing',
    'price_sanity',
    'image_quality'
);


--
-- Name: ListingCheckStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ListingCheckStatus" AS ENUM (
    'pass',
    'warn',
    'fail'
);


--
-- Name: ListingEventKind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ListingEventKind" AS ENUM (
    'impression',
    'view',
    'favorite',
    'reveal',
    'conversation',
    'offer',
    'viewing'
);


--
-- Name: ListingEventSource; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ListingEventSource" AS ENUM (
    'organic',
    'premium',
    'featured'
);


--
-- Name: ListingPurpose; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ListingPurpose" AS ENUM (
    'sale',
    'rent'
);


--
-- Name: ListingReportStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ListingReportStatus" AS ENUM (
    'pending',
    'reviewed',
    'action_taken',
    'dismissed'
);


--
-- Name: ListingRevisionStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ListingRevisionStatus" AS ENUM (
    'pending',
    'applied',
    'rejected',
    'withdrawn'
);


--
-- Name: ListingStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ListingStatus" AS ENUM (
    'draft',
    'pending_payment',
    'pending_review',
    'active',
    'paused',
    'under_offer',
    'rented',
    'sold',
    'expired',
    'rejected',
    'removed',
    'archived'
);


--
-- Name: MediaAssetStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."MediaAssetStatus" AS ENUM (
    'pending',
    'ready',
    'failed'
);


--
-- Name: MediaProvider; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."MediaProvider" AS ENUM (
    'supabase',
    'r2',
    'stream'
);


--
-- Name: MediaType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."MediaType" AS ENUM (
    'image',
    'video'
);


--
-- Name: MediaUploadSource; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."MediaUploadSource" AS ENUM (
    'company_photographer',
    'owner_upload'
);


--
-- Name: MessageKind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."MessageKind" AS ENUM (
    'text',
    'image',
    'offer',
    'viewing',
    'system'
);


--
-- Name: MessageReportStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."MessageReportStatus" AS ENUM (
    'open',
    'resolved',
    'dismissed'
);


--
-- Name: NotificationChannel; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."NotificationChannel" AS ENUM (
    'sms',
    'telegram',
    'whatsapp',
    'in_app',
    'push',
    'email'
);


--
-- Name: NotificationStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."NotificationStatus" AS ENUM (
    'queued',
    'sent',
    'delivered',
    'failed'
);


--
-- Name: OfferEventKind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."OfferEventKind" AS ENUM (
    'submitted',
    'countered',
    'accepted',
    'declined',
    'withdrawn',
    'expired',
    'rescinded'
);


--
-- Name: OfferStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."OfferStatus" AS ENUM (
    'pending',
    'countered',
    'accepted',
    'declined',
    'withdrawn',
    'expired',
    'rescinded'
);


--
-- Name: OrderStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."OrderStatus" AS ENUM (
    'awaiting_payment',
    'payment_submitted',
    'confirmed',
    'rejected',
    'expired',
    'cancelled',
    'refunded'
);


--
-- Name: PaymentStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PaymentStatus" AS ENUM (
    'pending',
    'succeeded',
    'failed',
    'refunded'
);


--
-- Name: ProfileStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ProfileStatus" AS ENUM (
    'active',
    'suspended',
    'deleted'
);


--
-- Name: PropertyType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PropertyType" AS ENUM (
    'house',
    'apartment',
    'condo',
    'commercial',
    'land'
);


--
-- Name: SubscriptionStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."SubscriptionStatus" AS ENUM (
    'active',
    'past_due',
    'lapsed',
    'cancelled'
);


--
-- Name: UserRole; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."UserRole" AS ENUM (
    'admin',
    'moderator',
    'finance',
    'user'
);


--
-- Name: VerificationKind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."VerificationKind" AS ENUM (
    'phone',
    'identity',
    'business_license'
);


--
-- Name: VerificationStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."VerificationStatus" AS ENUM (
    'submitted',
    'approved',
    'rejected',
    'revoked'
);


--
-- Name: ViewingEventKind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ViewingEventKind" AS ENUM (
    'requested',
    'rescheduled',
    'confirmed',
    'declined',
    'cancelled',
    'completed',
    'no_show',
    'expired'
);


--
-- Name: ViewingStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ViewingStatus" AS ENUM (
    'requested',
    'rescheduled',
    'confirmed',
    'declined',
    'cancelled',
    'completed',
    'no_show',
    'expired'
);


--
-- Name: WatermarkStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."WatermarkStatus" AS ENUM (
    'pending',
    'applied',
    'failed'
);


--
-- Name: email(); Type: FUNCTION; Schema: auth; Owner: -
--

CREATE FUNCTION auth.email() RETURNS text
    LANGUAGE sql STABLE
    AS $$
  select 
  coalesce(
    nullif(current_setting('request.jwt.claim.email', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'email')
  )::text
$$;


--
-- Name: jwt(); Type: FUNCTION; Schema: auth; Owner: -
--

CREATE FUNCTION auth.jwt() RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
  select 
    coalesce(
        nullif(current_setting('request.jwt.claim', true), ''),
        nullif(current_setting('request.jwt.claims', true), '')
    )::jsonb
$$;


--
-- Name: role(); Type: FUNCTION; Schema: auth; Owner: -
--

CREATE FUNCTION auth.role() RETURNS text
    LANGUAGE sql STABLE
    AS $$
  select 
  coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
  )::text
$$;


--
-- Name: uid(); Type: FUNCTION; Schema: auth; Owner: -
--

CREATE FUNCTION auth.uid() RETURNS uuid
    LANGUAGE sql STABLE
    AS $$
  select 
  coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;


--
-- Name: _accept_offer(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._accept_offer(p_offer uuid) RETURNS TABLE(declined_rivals integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid     uuid := public._chat_uid();
  v_listing uuid;
  v_status  text;
  v_deleted timestamptz;
  v_o       public.offers;
  v_rival   record;
  v_n       integer := 0;
BEGIN
  SELECT o.listing_id INTO v_listing FROM public.offers o WHERE o.id = p_offer AND v_uid IN (o.seeker_id, o.lister_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;
  SELECT l.status::text, l.deleted_at INTO v_status, v_deleted FROM public.listings l WHERE l.id = v_listing FOR UPDATE;

  v_o := public._offer_for_update(p_offer, v_uid);
  IF v_o.status NOT IN ('pending', 'countered') THEN
    RAISE EXCEPTION 'offer_not_open';
  END IF;
  IF v_o.last_actor_id = v_uid THEN
    RAISE EXCEPTION 'offer_not_your_turn';
  END IF;
  IF NOT public._has_verified_phone(v_uid) THEN
    RAISE EXCEPTION 'phone_not_verified';
  END IF;
  IF public._pair_blocked(v_o.seeker_id, v_o.lister_id) THEN
    RAISE EXCEPTION 'conversation_blocked';
  END IF;
  IF v_deleted IS NULL AND v_status = 'under_offer' THEN
    RAISE EXCEPTION 'listing_under_offer';
  END IF;
  IF v_deleted IS NOT NULL OR v_status <> 'active' THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;

  PERFORM public._offer_set_status(p_offer, 'accepted');
  UPDATE public.offers SET last_actor_id = v_uid, updated_at = clock_timestamp() WHERE id = p_offer;
  IF NOT public._transition_listing(v_listing, 'under_offer', 'active') THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;
  PERFORM public._offer_log(p_offer, v_uid, 'accepted', v_o.amount, NULL);

  FOR v_rival IN
    SELECT r.id FROM public.offers r
     WHERE r.listing_id = v_listing AND r.id <> p_offer AND r.status IN ('pending', 'countered') ORDER BY r.id FOR UPDATE
  LOOP
    PERFORM public._offer_set_status(v_rival.id, 'declined', 'another_offer_accepted');
    PERFORM public._offer_log(v_rival.id, NULL, 'declined', NULL, 'another_offer_accepted');
    v_n := v_n + 1;
  END LOOP;
  RETURN QUERY SELECT v_n;
END
$$;


--
-- Name: _actor_role_in(text[], boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._actor_role_in(p_roles text[], p_write boolean DEFAULT false) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = auth.uid() AND p.deleted_at IS NULL
       AND p.role::text = ANY (p_roles)
       AND (p.status::text = 'active' OR (NOT p_write AND p.status::text = 'suspended'))
  )
$$;


--
-- Name: _agency_fields_ok(uuid, text, text, text, uuid, text, text, text[], text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._agency_fields_ok(p_uid uuid, p_business_name text, p_about_en text, p_about_am text, p_sub_city_id uuid, p_office_phone text, p_website text, p_languages text[], p_logo_key text, p_cover_key text) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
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
$_$;


--
-- Name: _apply_boost(uuid, public."BoostKind", integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._apply_boost(p_listing uuid, p_kind public."BoostKind", p_duration_days integer DEFAULT NULL::integer) RETURNS TABLE(boost_id uuid, status text, starts_at timestamp with time zone, ends_at timestamp with time zone, source text, duration_days integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_owner   uuid;
  v_del     timestamptz;
  v_block   text;
  v_ekind   public."EntitlementKind";
  v_ent     uuid;
  v_src     public."EntitlementSource";
  v_days    integer;
  v_round   integer := 0;
  v_claimed integer;
  v_b       record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT l.owner_id, l.deleted_at INTO v_owner, v_del FROM public.listings l WHERE l.id = p_listing FOR UPDATE;
  IF NOT FOUND OR v_del IS NOT NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_owner <> v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  v_block := public._boost_blocker(p_listing, p_kind);
  IF v_block = 'listing_not_boostable' THEN
    RAISE EXCEPTION 'listing_not_boostable';
  ELSIF v_block = 'boost_already_applied' THEN
    RAISE EXCEPTION 'boost_already_applied';
  ELSIF v_block = 'refresh_too_soon' THEN
    RAISE EXCEPTION 'refresh_too_soon';
  ELSIF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  v_ekind := CASE p_kind WHEN 'premium' THEN 'boost_premium' WHEN 'featured' THEN 'boost_featured' ELSE 'refresh' END;
  IF p_kind = 'refresh' AND p_duration_days IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_duration';
  END IF;

  LOOP
    v_round := v_round + 1;
    IF v_round > 25 THEN
      RAISE EXCEPTION 'entitlement_busy' USING ERRCODE = 'P0001';
    END IF;
    SELECT e.id INTO v_ent FROM public.entitlements e
     WHERE e.user_id = v_uid AND e.kind = v_ekind AND e.status = 'available'
       AND (e.valid_until IS NULL OR e.valid_until > now())
       AND (p_duration_days IS NULL OR e.duration_days = p_duration_days)
     ORDER BY e.valid_until NULLS LAST,
              CASE e.source WHEN 'credit' THEN 1 WHEN 'migration' THEN 2 WHEN 'grant' THEN 3 WHEN 'subscription' THEN 4 ELSE 5 END,
              e.created_at, e.id
     LIMIT 1;
    IF v_ent IS NULL THEN
      RAISE EXCEPTION 'boost_unavailable';
    END IF;
    PERFORM set_config('gezalink.transition', 'entitlement', true);
    UPDATE public.entitlements e SET status = 'consumed', consumed_by_listing_id = p_listing, consumed_at = now()
     WHERE e.id = v_ent AND e.status = 'available' AND (e.valid_until IS NULL OR e.valid_until > now())
    RETURNING e.source, e.duration_days INTO v_src, v_days;
    GET DIAGNOSTICS v_claimed = ROW_COUNT;
    PERFORM set_config('gezalink.transition', '', true);
    EXIT WHEN v_claimed = 1;
  END LOOP;
  PERFORM public._ent_log(v_ent, 'consumed', v_uid, p_listing, p_kind::text);

  IF p_kind = 'refresh' THEN
    SELECT * INTO v_b FROM public._do_refresh(p_listing, v_ent);
  ELSE
    SELECT * INTO v_b FROM public._start_boost(p_listing, p_kind, v_ent, v_days);
  END IF;
  RETURN QUERY SELECT v_b.boost_id, v_b.status, v_b.starts_at, v_b.ends_at, v_src::text, v_days;
END
$$;


--
-- Name: _apply_order_boosts(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._apply_order_boosts(p_order uuid, p_actor uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_item  record;
  v_ent   record;
  v_kind  public."BoostKind";
  v_ref   text;
  n       integer := 0;
BEGIN
  SELECT o.reference INTO v_ref FROM public.orders o WHERE o.id = p_order;
  FOR v_item IN
    SELECT oi.id AS item_id, oi.product_kind::text AS product_kind, oi.target_listing_id
      FROM public.order_items oi
     WHERE oi.order_id = p_order AND oi.product_kind IN ('boost_premium', 'boost_featured', 'boost_refresh')
       AND oi.target_listing_id IS NOT NULL
     ORDER BY oi.id
  LOOP
    v_kind := CASE v_item.product_kind WHEN 'boost_premium' THEN 'premium' WHEN 'boost_featured' THEN 'featured' ELSE 'refresh' END;
    SELECT e.id, e.user_id, e.duration_days INTO v_ent FROM public.entitlements e
     WHERE e.source_order_item_id = v_item.item_id AND e.source_ordinal = 1 AND e.status = 'available' FOR UPDATE;
    CONTINUE WHEN NOT FOUND;
    -- only the buyer's own live listing, and only when the blocker rules are clear
    PERFORM 1 FROM public.listings l WHERE l.id = v_item.target_listing_id AND l.owner_id = v_ent.user_id FOR UPDATE;
    CONTINUE WHEN NOT FOUND;
    CONTINUE WHEN public._boost_blocker(v_item.target_listing_id, v_kind) IS NOT NULL;

    PERFORM set_config('gezalink.transition', 'entitlement', true);
    UPDATE public.entitlements SET status = 'consumed', consumed_by_listing_id = v_item.target_listing_id, consumed_at = now() WHERE id = v_ent.id;
    PERFORM set_config('gezalink.transition', '', true);
    PERFORM public._ent_log(v_ent.id, 'consumed', p_actor, v_item.target_listing_id, 'order ' || v_ref);

    IF v_kind = 'refresh' THEN
      PERFORM public._do_refresh(v_item.target_listing_id, v_ent.id);
    ELSE
      PERFORM public._start_boost(v_item.target_listing_id, v_kind, v_ent.id, v_ent.duration_days);
    END IF;
    n := n + 1;
  END LOOP;
  RETURN n;
END
$$;


--
-- Name: _apply_order_subscriptions(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._apply_order_subscriptions(p_order uuid, p_actor uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_item   record;
  v_action text;
  s        public.subscriptions%ROWTYPE;
  v_old    public.subscriptions%ROWTYPE;
  v_new    uuid;
  v_end    timestamptz;
  v_from   timestamptz;
  v_frac   numeric;
  v_len    interval;
  v_acct   text;
  v_allowed boolean;
  v_quota_old integer;
  v_quota_new integer;
  n        integer := 0;
BEGIN
  FOR v_item IN
    SELECT oi.id, oi.meta, cp.plan_id, cp.billing_period, o.user_id
      FROM public.order_items oi
      JOIN public.orders o ON o.id = oi.order_id
      JOIN public.catalog_prices pr ON pr.id = oi.price_id
      JOIN public.catalog_products cp ON cp.id = pr.product_id
     WHERE oi.order_id = p_order AND cp.kind = 'subscription'
     ORDER BY oi.created_at, oi.id
  LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.subscription_payments sp WHERE sp.order_item_id = v_item.id);
    v_action := coalesce(v_item.meta ->> 'action', 'start');

    IF v_action IN ('renew', 'upgrade') THEN
      SELECT * INTO s FROM public.subscriptions x
       WHERE x.id = nullif(v_item.meta ->> 'subscription_id', '')::uuid AND x.user_id = v_item.user_id FOR UPDATE;
      IF NOT FOUND OR s.status NOT IN ('active', 'past_due') THEN
        v_action := 'start';
      ELSIF v_action = 'renew' THEN
        IF s.plan_id <> v_item.plan_id AND s.pending_plan_id IS DISTINCT FROM v_item.plan_id THEN
          RAISE EXCEPTION 'subscription_plan_mismatch';
        END IF;
        v_from := s.current_period_end;
        v_end := public._sub_add_period(v_from, s.billing_period);
        IF v_end <= now() THEN
          v_from := now();
          v_end := public._sub_add_period(v_from, s.billing_period);
        END IF;
        IF s.status = 'past_due' THEN
          PERFORM set_config('gezalink.transition', 'subscription', true);
          UPDATE public.subscriptions SET status = 'active', grace_until = NULL WHERE id = s.id;
          PERFORM set_config('gezalink.transition', '', true);
        END IF;
        UPDATE public.subscriptions SET current_period_start = v_from, current_period_end = v_end, cancel_at_period_end = false,
               updated_at = clock_timestamp()
         WHERE id = s.id;
        PERFORM public._sub_set_expiry(s.id, v_end);
        PERFORM public._sub_sync_slots(s.id);
        PERFORM public._sub_mint_credits(s.id);
        INSERT INTO public.subscription_payments (subscription_id, order_item_id, action, period_from, period_to)
        VALUES (s.id, v_item.id, 'renew', v_from, v_end);
        INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
        VALUES ('subscription_renewed', 'subscription', s.id, p_actor, jsonb_build_object('period_end', v_end, 'was_past_due', s.status = 'past_due'));
        n := n + 1;
        CONTINUE;
      ELSE
        -- upgrade: the plan must be a bigger one, and only an active subscription can move
        SELECT coalesce(pl.listing_quota, 0) INTO v_quota_old FROM public.plans pl WHERE pl.id = s.plan_id;
        SELECT coalesce(pl.listing_quota, 0) INTO v_quota_new FROM public.plans pl WHERE pl.id = v_item.plan_id;
        IF s.status <> 'active' OR v_quota_new <= v_quota_old THEN
          RAISE EXCEPTION 'subscription_not_upgradable';
        END IF;
        v_old := s;
        v_len := public._sub_add_period(v_old.current_period_end, v_old.billing_period) - v_old.current_period_end;
        v_frac := greatest(0, least(1, extract(epoch FROM (v_old.current_period_end - now())) / nullif(extract(epoch FROM v_len), 0)));
        v_end := public._sub_add_period(now(), v_item.billing_period);

        PERFORM set_config('gezalink.transition', 'subscription', true);
        UPDATE public.subscriptions SET status = 'cancelled', ended_at = now(), end_reason = 'upgraded', pending_plan_id = NULL,
               pending_plan_at = NULL, updated_at = clock_timestamp()
         WHERE id = v_old.id;
        PERFORM set_config('gezalink.transition', '', true);
        PERFORM public._sub_expire_available(v_old.id, true, 'subscription upgraded');
        PERFORM public._sub_cancel_open_orders(v_old.id, 'renew', 'subscription upgraded');

        INSERT INTO public.subscriptions (user_id, plan_id, billing_period, current_period_start, current_period_end, credits_window_end, order_item_id)
        VALUES (v_old.user_id, v_item.plan_id, v_item.billing_period, now(), v_end, now(), v_item.id)
        RETURNING id INTO v_new;
        -- the listings the old plan backed stay live on the new one, to the new end
        UPDATE public.entitlements SET subscription_id = v_new WHERE subscription_id = v_old.id AND kind = 'listing_slot' AND status = 'consumed';
        PERFORM public._sub_set_expiry(v_new, v_end);
        PERFORM public._sub_sync_slots(v_new);
        PERFORM public._sub_mint_credits(v_new);
        PERFORM public._sub_prorata_credits(v_old.id, v_old.user_id, v_frac, v_end);
        INSERT INTO public.subscription_payments (subscription_id, order_item_id, action, period_from, period_to)
        VALUES (v_new, v_item.id, 'upgrade', now(), v_end);
        INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
        VALUES ('subscription_upgraded', 'subscription', v_new, p_actor,
                jsonb_build_object('from_plan', v_old.plan_id, 'to_plan', v_item.plan_id, 'old_subscription', v_old.id, 'credited_fraction', round(v_frac, 4)));
        n := n + 1;
        CONTINUE;
      END IF;
    END IF;

    -- a start
    IF EXISTS (SELECT 1 FROM public.subscriptions x WHERE x.user_id = v_item.user_id AND x.status IN ('active', 'past_due')) THEN
      RAISE EXCEPTION 'subscription_already_active';
    END IF;
    SELECT p.account_type::text INTO v_acct FROM public.profiles p WHERE p.id = v_item.user_id;
    SELECT (v_acct IS NOT NULL AND v_acct = ANY (pl.allowed_account_types::text[])) INTO v_allowed FROM public.plans pl WHERE pl.id = v_item.plan_id;
    IF NOT coalesce(v_allowed, false) THEN
      RAISE EXCEPTION 'plan_not_allowed_for_account';
    END IF;
    v_end := public._sub_add_period(now(), v_item.billing_period);
    INSERT INTO public.subscriptions (user_id, plan_id, billing_period, current_period_start, current_period_end, credits_window_end, order_item_id)
    VALUES (v_item.user_id, v_item.plan_id, v_item.billing_period, now(), v_end, now(), v_item.id)
    RETURNING id INTO v_new;
    PERFORM public._sub_sync_slots(v_new);
    PERFORM public._sub_mint_credits(v_new);
    INSERT INTO public.subscription_payments (subscription_id, order_item_id, action, period_from, period_to)
    VALUES (v_new, v_item.id, 'start', now(), v_end);
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
    VALUES ('subscription_started', 'subscription', v_new, p_actor, jsonb_build_object('plan', v_item.plan_id, 'period_end', v_end));
    n := n + 1;
  END LOOP;
  RETURN n;
END
$$;


--
-- Name: _attach_order_listings(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._attach_order_listings(p_order uuid, p_actor uuid) RETURNS integer
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT public._attach_order_stock_lines(p_order, p_actor) + public._apply_order_subscriptions(p_order, p_actor)
$$;


--
-- Name: _attach_order_posting_fees(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._attach_order_posting_fees(p_order uuid, p_actor uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_item  record;
  v_l     record;
  v_ent   uuid;
  v_old   uuid;
  v_ref   text;
  n       integer := 0;
BEGIN
  SELECT o.reference INTO v_ref FROM public.orders o WHERE o.id = p_order;
  FOR v_item IN
    SELECT oi.id AS item_id, oi.target_listing_id, coalesce(oi.meta ->> 'trigger', 'submit') AS trigger
      FROM public.order_items oi
     WHERE oi.order_id = p_order AND oi.product_kind = 'posting_fee' AND oi.target_listing_id IS NOT NULL
     ORDER BY oi.id
  LOOP
    SELECT l.id, l.owner_id, l.status::text AS status INTO v_l
      FROM public.listings l WHERE l.id = v_item.target_listing_id AND l.deleted_at IS NULL FOR UPDATE;
    CONTINUE WHEN NOT FOUND OR v_l.status <> 'pending_payment';

    SELECT e.id INTO v_ent FROM public.entitlements e
     WHERE e.source_order_item_id = v_item.item_id AND e.source_ordinal = 1 AND e.kind = 'listing_slot' AND e.status = 'available'
       AND e.user_id = v_l.owner_id
     FOR UPDATE;
    CONTINUE WHEN v_ent IS NULL;

    -- the slot of an earlier run of this listing has done its work (the same close-out `_consume_listing_slot` does)
    FOR v_old IN
      SELECT e.id FROM public.entitlements e
       WHERE e.consumed_by_listing_id = v_l.id AND e.kind = 'listing_slot' AND e.status = 'consumed' FOR UPDATE
    LOOP
      PERFORM set_config('gezalink.transition', 'entitlement', true);
      UPDATE public.entitlements SET status = 'expired' WHERE id = v_old;
      PERFORM set_config('gezalink.transition', '', true);
      PERFORM public._ent_log(v_old, 'expired', p_actor, v_l.id, 'replaced by a new slot');
    END LOOP;

    PERFORM set_config('gezalink.transition', 'entitlement', true);
    UPDATE public.entitlements SET status = 'consumed', consumed_by_listing_id = v_l.id, consumed_at = now() WHERE id = v_ent;
    PERFORM set_config('gezalink.transition', '', true);
    PERFORM public._ent_log(v_ent, 'consumed', p_actor, v_l.id, 'order ' || v_ref);

    PERFORM set_config('gezalink.transition', 'listing', true);
    UPDATE public.listings SET status = 'pending_review', updated_at = now() WHERE id = v_l.id;
    PERFORM set_config('gezalink.transition', '', true);

    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
    VALUES ('listing_payment_confirmed', 'listing', v_l.id, p_actor, jsonb_build_object('status', 'pending_payment'),
            jsonb_build_object('status', 'pending_review', 'order_id', p_order, 'entitlement_id', v_ent), v_ref);

    INSERT INTO public.job_outbox (kind, payload)
    VALUES ('listing.review', jsonb_build_object('listing_id', v_l.id, 'owner_id', v_l.owner_id, 'order_id', p_order,
                                                 'trigger', CASE WHEN v_item.trigger IN ('submit', 'resubmit', 'renew') THEN v_item.trigger ELSE 'submit' END));
    n := n + 1;
  END LOOP;
  RETURN n;
END
$$;


--
-- Name: _attach_order_stock_lines(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._attach_order_stock_lines(p_order uuid, p_actor uuid) RETURNS integer
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT public._attach_order_posting_fees(p_order, p_actor) + public._apply_order_boosts(p_order, p_actor)
$$;


--
-- Name: _attached_listing_slot(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._attached_listing_slot(p_listing uuid) RETURNS TABLE(entitlement_id uuid, source text, duration_days integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_owner uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT l.owner_id INTO v_owner FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_owner <> v_uid AND coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator', 'finance') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  RETURN QUERY
  SELECT e.id, e.source::text, e.duration_days
    FROM public.entitlements e
   WHERE e.consumed_by_listing_id = p_listing AND e.kind = 'listing_slot' AND e.status = 'consumed'
   ORDER BY e.consumed_at DESC NULLS LAST LIMIT 1;
END
$$;


--
-- Name: _auto_publish_listing(uuid, uuid, timestamp with time zone, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._auto_publish_listing(p_id uuid, p_run uuid, p_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_spot_check boolean DEFAULT false) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_status public."ListingStatus";
  v_owner  uuid;
  v_latest uuid;
  v_total  integer;
  v_fail   integer;
  v_warn   integer;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;
  SELECT l.status, l.owner_id INTO v_status, v_owner FROM public.listings l WHERE l.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_owner <> v_uid AND coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_status <> 'pending_review' THEN RETURN false; END IF;

  SELECT c.run_id INTO v_latest FROM public.listing_moderation_checks c
   WHERE c.listing_id = p_id ORDER BY c.created_at DESC, c.id LIMIT 1;
  IF v_latest IS DISTINCT FROM p_run THEN RAISE EXCEPTION 'checks_stale'; END IF;
  SELECT count(*), count(*) FILTER (WHERE c.status = 'fail'), count(*) FILTER (WHERE c.status = 'warn')
    INTO v_total, v_fail, v_warn
    FROM public.listing_moderation_checks c WHERE c.listing_id = p_id AND c.run_id = p_run;
  IF v_total <> 6 OR v_fail > 0 OR v_warn > 1 THEN RAISE EXCEPTION 'not_eligible'; END IF;
  IF EXISTS (SELECT 1 FROM public.listings r
              WHERE r.owner_id = v_owner AND r.status = 'removed' AND r.updated_at > now() - interval '90 days') THEN
    RAISE EXCEPTION 'not_eligible';
  END IF;

  PERFORM set_config('gezalink.transition', 'listing', true);
  UPDATE public.listings SET
    status       = 'active',
    published_at = coalesce(published_at, now()),
    ranked_at    = now(),
    activated_at = now(),
    expires_at   = coalesce(p_expires_at, expires_at),
    updated_at   = now()
  WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);
  UPDATE public.listings l SET reviewed_hash = public._listing_content_hash(l) WHERE l.id = p_id;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('listing_auto_published', 'listing', p_id, v_uid,
          jsonb_build_object('status', 'pending_review'),
          jsonb_build_object('status', 'active', 'run_id', p_run, 'spot_check', p_spot_check), 'auto_publish');
  IF p_spot_check THEN
    INSERT INTO public.listing_spot_checks (listing_id, run_id) VALUES (p_id, p_run);
  END IF;
  RETURN true;
END
$$;


--
-- Name: _billing_row_audit(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._billing_row_audit() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_action text := TG_ARGV[0];
  v_entity text := TG_ARGV[1];
BEGIN
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - 'updated_at') = (to_jsonb(OLD) - 'updated_at') THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES (v_action, v_entity, NEW.id, auth.uid(),
          CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END, to_jsonb(NEW),
          to_jsonb(NEW) ->> CASE v_entity WHEN 'company_bank_account' THEN 'bank_name' ELSE 'code' END);
  RETURN NULL;
END
$$;


--
-- Name: _billing_stamp(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._billing_stamp() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;


--
-- Name: _block_user(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._block_user(p_blocked uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := public._chat_uid();
  v_id  uuid;
BEGIN
  IF p_blocked = v_uid THEN
    RAISE EXCEPTION 'cannot_block_self';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_blocked AND p.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'profile_not_found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.user_blocks (blocker_id, blocked_id) VALUES (v_uid, p_blocked) ON CONFLICT DO NOTHING;
  FOR v_id IN SELECT c.id FROM public.conversations c
               WHERE (c.seeker_id = v_uid AND c.lister_id = p_blocked) OR (c.seeker_id = p_blocked AND c.lister_id = v_uid) ORDER BY c.id LOOP
    PERFORM public._conversation_sync(v_id);
  END LOOP;
END
$$;


--
-- Name: _boost_blocker(uuid, public."BoostKind"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._boost_blocker(p_listing uuid, p_kind public."BoostKind") RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_status "ListingStatus";
  v_del    timestamptz;
BEGIN
  SELECT l.status, l.deleted_at INTO v_status, v_del FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND OR v_del IS NOT NULL THEN
    RETURN 'not_found';
  END IF;
  IF v_status NOT IN ('active', 'under_offer') THEN
    RETURN 'listing_not_boostable';
  END IF;
  IF p_kind = 'refresh' THEN
    IF EXISTS (SELECT 1 FROM public.listing_boosts b
                WHERE b.listing_id = p_listing AND b.kind = 'refresh' AND b.starts_at > now() - interval '24 hours') THEN
      RETURN 'refresh_too_soon';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.listing_boosts b
                 WHERE b.listing_id = p_listing AND b.kind = p_kind AND b.status IN ('scheduled', 'active')) THEN
    RETURN 'boost_already_applied';
  END IF;
  RETURN NULL;
END
$$;


--
-- Name: _boost_blockers(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._boost_blockers(p_listing uuid) RETURNS TABLE(kind public."BoostKind", blocker text, next_at timestamp with time zone)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_own uuid;
  v_k   public."BoostKind";
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT l.owner_id INTO v_own FROM public.listings l WHERE l.id = p_listing AND l.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_own <> v_uid AND coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator', 'finance') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  FOREACH v_k IN ARRAY ARRAY['premium', 'featured', 'refresh']::public."BoostKind"[] LOOP
    kind := v_k;
    blocker := public._boost_blocker(p_listing, v_k);
    next_at := CASE WHEN v_k = 'refresh' THEN
                 (SELECT max(b.starts_at) + interval '24 hours' FROM public.listing_boosts b
                   WHERE b.listing_id = p_listing AND b.kind = 'refresh' AND b.starts_at > now() - interval '24 hours')
               END;
    RETURN NEXT;
  END LOOP;
END
$$;


--
-- Name: _boost_tick(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._boost_tick() RETURNS TABLE(ended integer, started integer, rescheduled integer, ending_notices integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_city uuid;
  v_end  integer;
  v_sta  integer := 0;
  v_res  integer := 0;
  v_not  integer;
BEGIN
  FOR v_city IN
    SELECT DISTINCT b.city_id FROM public.listing_boosts b
     WHERE b.kind = 'featured' AND b.status IN ('scheduled', 'active') ORDER BY b.city_id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('boost_featured_city:' || v_city::text, 0));
  END LOOP;

  PERFORM set_config('gezalink.transition', 'boost', true);
  WITH e AS (
    UPDATE public.listing_boosts SET status = 'ended', updated_at = clock_timestamp()
     WHERE status = 'active' AND ends_at <= now() RETURNING 1
  )
  SELECT count(*)::integer INTO v_end FROM e;
  PERFORM set_config('gezalink.transition', '', true);

  FOR v_city IN SELECT DISTINCT b.city_id FROM public.listing_boosts b WHERE b.kind = 'featured' AND b.status = 'scheduled' ORDER BY b.city_id
  LOOP
    v_res := v_res + public._reschedule_featured(v_city);
  END LOOP;

  PERFORM set_config('gezalink.transition', 'boost', true);
  WITH s AS (
    UPDATE public.listing_boosts SET status = 'active', updated_at = clock_timestamp()
     WHERE status = 'scheduled' AND starts_at <= now() AND ends_at > now() RETURNING id, listing_id, kind
  ), told AS (
    INSERT INTO public.job_outbox (kind, payload)
    SELECT 'notification.send', jsonb_build_object('key', 'boost.started', 'recipient_id', l.owner_id, 'entity_id', l.id,
             'vars', jsonb_build_object('listing_title', l.title, 'kind', s.kind::text))
      FROM s JOIN public.listings l ON l.id = s.listing_id
    RETURNING 1
  )
  SELECT count(*)::integer INTO v_sta FROM s;
  -- a queued boost whose whole window passed while the cron was down never ran: it is cancelled, not started
  UPDATE public.listing_boosts SET status = 'cancelled', cancelled_at = now(), cancel_reason = 'window_passed', updated_at = clock_timestamp()
   WHERE status = 'scheduled' AND ends_at <= now();
  PERFORM set_config('gezalink.transition', '', true);

  WITH due AS (
    UPDATE public.listing_boosts SET ending_notified_at = now()
     WHERE kind <> 'refresh' AND status = 'active' AND ending_notified_at IS NULL
       AND ends_at > now() AND ends_at <= now() + interval '1 day' RETURNING listing_id, kind
  ), told AS (
    INSERT INTO public.job_outbox (kind, payload)
    SELECT 'notification.send', jsonb_build_object('key', 'boost.ending', 'recipient_id', l.owner_id, 'entity_id', l.id,
             'vars', jsonb_build_object('listing_title', l.title, 'kind', due.kind::text))
      FROM due JOIN public.listings l ON l.id = due.listing_id
    RETURNING 1
  )
  SELECT count(*)::integer INTO v_not FROM due;

  RETURN QUERY SELECT v_end, v_sta, v_res, v_not;
END
$$;


--
-- Name: _cancel_boost_row(uuid, text, uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._cancel_boost_row(p_boost uuid, p_reason text, p_actor uuid, p_notify boolean) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_b      public.listing_boosts%ROWTYPE;
  v_user   uuid;
  v_title  text;
  v_left   integer;
  v_credit uuid;
  v_prev   text := coalesce(current_setting('gezalink.transition', true), '');
BEGIN
  SELECT * INTO v_b FROM public.listing_boosts b WHERE b.id = p_boost FOR UPDATE;
  IF NOT FOUND OR v_b.status NOT IN ('scheduled', 'active') THEN
    RETURN NULL;
  END IF;
  SELECT e.user_id INTO v_user FROM public.entitlements e WHERE e.id = v_b.entitlement_id;
  SELECT l.title INTO v_title FROM public.listings l WHERE l.id = v_b.listing_id;

  v_left := floor(extract(epoch FROM (v_b.ends_at - greatest(now(), v_b.starts_at))) / 86400)::integer;
  IF v_left >= 3 THEN
    INSERT INTO public.entitlements (user_id, kind, duration_days, source)
    VALUES (v_user, CASE v_b.kind WHEN 'premium' THEN 'boost_premium' ELSE 'boost_featured' END::"EntitlementKind", v_left, 'credit')
    RETURNING id INTO v_credit;
    PERFORM public._ent_log(v_credit, 'granted', p_actor, v_b.listing_id, 'boost cancelled: ' || p_reason);
  END IF;

  PERFORM set_config('gezalink.transition', 'boost', true);
  UPDATE public.listing_boosts
     SET status = 'cancelled', cancelled_at = now(), cancel_reason = p_reason, credit_entitlement_id = v_credit, updated_at = clock_timestamp()
   WHERE id = p_boost;
  PERFORM set_config('gezalink.transition', v_prev, true);

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('boost_cancelled', 'listing', v_b.listing_id, p_actor, jsonb_build_object('boost_id', p_boost, 'status', v_b.status),
          jsonb_build_object('status', 'cancelled', 'kind', v_b.kind, 'credit_entitlement_id', v_credit, 'days_credited', CASE WHEN v_credit IS NULL THEN 0 ELSE v_left END),
          p_reason);

  IF p_notify THEN
    INSERT INTO public.job_outbox (kind, payload)
    VALUES ('notification.send', jsonb_build_object('key', 'boost.cancelled', 'recipient_id', v_user, 'entity_id', v_b.listing_id,
             'vars', jsonb_build_object('listing_title', v_title, 'kind', v_b.kind::text,
                                        'days', CASE WHEN v_credit IS NULL THEN 0 ELSE v_left END)));
  END IF;
  RETURN v_credit;
END
$$;


--
-- Name: _cancel_listing_boosts(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._cancel_listing_boosts(p_listing uuid, p_reason text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_id uuid;
  n    integer := 0;
BEGIN
  FOR v_id IN
    SELECT b.id FROM public.listing_boosts b
     WHERE b.listing_id = p_listing AND b.kind <> 'refresh' AND b.status IN ('scheduled', 'active') ORDER BY b.id
  LOOP
    PERFORM public._cancel_boost_row(v_id, p_reason, auth.uid(), true);
    n := n + 1;
  END LOOP;
  RETURN n;
END
$$;


--
-- Name: _cancel_my_boost(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._cancel_my_boost(p_boost uuid) RETURNS TABLE(credit_id uuid, days_credited integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_b     record;
  v_credit uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT b.id, b.kind, b.status, l.owner_id INTO v_b
    FROM public.listing_boosts b JOIN public.listings l ON l.id = b.listing_id WHERE b.id = p_boost;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_b.owner_id <> v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_b.kind = 'refresh' OR v_b.status NOT IN ('scheduled', 'active') THEN
    RAISE EXCEPTION 'invalid_status';
  END IF;
  v_credit := public._cancel_boost_row(p_boost, 'cancelled_by_lister', v_uid, false);
  RETURN QUERY SELECT v_credit, coalesce((SELECT e.duration_days FROM public.entitlements e WHERE e.id = v_credit), 0);
END
$$;


--
-- Name: _cancel_my_subscription(uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._cancel_my_subscription(p_sub uuid, p_cancel boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
  s     public.subscriptions%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;
  SELECT * INTO s FROM public.subscriptions WHERE id = p_sub FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'subscription_not_found' USING ERRCODE = 'P0002'; END IF;
  IF s.user_id <> v_uid THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF s.status NOT IN ('active', 'past_due') THEN RAISE EXCEPTION 'subscription_not_active'; END IF;
  IF s.cancel_at_period_end = p_cancel THEN RETURN false; END IF;

  UPDATE public.subscriptions SET cancel_at_period_end = p_cancel, updated_at = clock_timestamp() WHERE id = p_sub;
  IF p_cancel THEN
    PERFORM public._sub_cancel_open_orders(p_sub, 'renew', 'subscription set to cancel');
  ELSE
    -- the renewal reminders start again for this end
    UPDATE public.subscriptions SET renewal_notified_7d_for = NULL, renewal_notified_1d_for = NULL WHERE id = p_sub;
  END IF;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
  VALUES (CASE WHEN p_cancel THEN 'subscription_cancel_scheduled' ELSE 'subscription_cancel_withdrawn' END, 'subscription', p_sub, v_uid,
          jsonb_build_object('period_end', s.current_period_end));
  RETURN true;
END
$$;


--
-- Name: _cancel_viewing(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._cancel_viewing(p_viewing uuid, p_reason text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid    uuid := public._chat_uid();
  v        public.viewings;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  v := public._viewing_for_update(p_viewing, v_uid);
  IF v.status NOT IN ('requested', 'rescheduled', 'confirmed') THEN
    RAISE EXCEPTION 'viewing_not_open';
  END IF;
  IF v_reason IS NOT NULL AND char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'invalid_viewing';
  END IF;
  PERFORM public._viewing_set_status(p_viewing, 'cancelled');
  UPDATE public.viewings SET cancel_reason = v_reason, cancelled_by = v_uid WHERE id = p_viewing;
  PERFORM public._viewing_log(p_viewing, v_uid, 'cancelled', v_reason);
END
$$;


--
-- Name: _catalog_price_audit(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._catalog_price_audit() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_code text;
  v_prev record;
BEGIN
  SELECT code INTO v_code FROM public.catalog_products WHERE id = NEW.product_id;
  SELECT amount, effective_from INTO v_prev FROM public.catalog_prices
   WHERE product_id = NEW.product_id AND id <> NEW.id ORDER BY effective_from DESC LIMIT 1;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('catalog_price_set', 'catalog_product', NEW.product_id, NEW.created_by,
          CASE WHEN v_prev.amount IS NULL THEN NULL ELSE jsonb_build_object('amount', v_prev.amount::text, 'effective_from', v_prev.effective_from) END,
          jsonb_build_object('amount', NEW.amount::text, 'effective_from', NEW.effective_from, 'price_id', NEW.id), v_code);
  RETURN NULL;
END
$$;


--
-- Name: _catalog_price_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._catalog_price_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'price_immutable' USING ERRCODE = 'P0001',
    HINT = 'A price is never changed: insert a new version with a later effective_from.';
END
$$;


--
-- Name: _catalog_price_insert(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._catalog_price_insert() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  -- two admins saving the same product at the same time: the second waits, then sees the first
  PERFORM pg_advisory_xact_lock(hashtextextended('catalog_price:' || NEW.product_id::text, 0));
  IF EXISTS (SELECT 1 FROM public.catalog_prices p WHERE p.product_id = NEW.product_id AND p.effective_from >= NEW.effective_from) THEN
    RAISE EXCEPTION 'price_version_out_of_order' USING ERRCODE = 'P0001';
  END IF;
  NEW.created_by := coalesce(auth.uid(), NEW.created_by);
  RETURN NEW;
END
$$;


--
-- Name: _catalog_product_activate_guard(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._catalog_product_activate_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NEW.is_active AND NOT OLD.is_active
     AND NOT EXISTS (SELECT 1 FROM public.catalog_prices p WHERE p.product_id = NEW.id AND p.effective_from <= now()) THEN
    RAISE EXCEPTION 'price_not_set' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;


--
-- Name: _cfg(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._cfg(p_key text) RETURNS numeric
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v numeric;
BEGIN
  -- the whitelist is the point: a typo must be an error, not a silent default. Later stages add their keys here.
  IF p_key NOT IN ('offer_counter_cap', 'offer_response_hours', 'spot_check_rate', 'badge_fast_reply_hours', 'badge_fast_reply_min_threads', 'vat_rate',
                   'billing_enforce', 'free_window_duration_days', 'premium_slots_per_page', 'featured_slots_per_city', 'reveal_daily_limit') THEN
    RAISE EXCEPTION 'unknown_setting' USING ERRCODE = 'P0001';
  END IF;
  SELECT CASE p_key WHEN 'offer_counter_cap' THEN s.offer_counter_cap::numeric
                    WHEN 'offer_response_hours' THEN s.offer_response_hours::numeric
                    WHEN 'spot_check_rate' THEN s.spot_check_rate
                    WHEN 'badge_fast_reply_hours' THEN s.badge_fast_reply_hours
                    WHEN 'badge_fast_reply_min_threads' THEN s.badge_fast_reply_min_threads::numeric
                    WHEN 'vat_rate' THEN s.vat_rate
                    WHEN 'billing_enforce' THEN (CASE WHEN s.billing_enforce THEN 1 ELSE 0 END)::numeric
                    WHEN 'free_window_duration_days' THEN s.free_window_duration_days::numeric
                    WHEN 'premium_slots_per_page' THEN s.premium_slots_per_page::numeric
                    WHEN 'featured_slots_per_city' THEN s.featured_slots_per_city::numeric
                    WHEN 'reveal_daily_limit' THEN s.reveal_daily_limit::numeric END
    INTO v FROM public.system_configuration s ORDER BY s.created_at DESC LIMIT 1;
  RETURN coalesce(v, CASE p_key WHEN 'offer_counter_cap' THEN 3 WHEN 'offer_response_hours' THEN 72 WHEN 'spot_check_rate' THEN 0.2
                               WHEN 'badge_fast_reply_hours' THEN 4 WHEN 'badge_fast_reply_min_threads' THEN 5
                               WHEN 'vat_rate' THEN 0.15 WHEN 'billing_enforce' THEN 0
                               WHEN 'free_window_duration_days' THEN 30
                               WHEN 'premium_slots_per_page' THEN 3 WHEN 'featured_slots_per_city' THEN 4
                               WHEN 'reveal_daily_limit' THEN 20 END);
END
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: conversations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.conversations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    seeker_id uuid NOT NULL,
    lister_id uuid NOT NULL,
    status public."ConversationStatus" DEFAULT 'open'::public."ConversationStatus" NOT NULL,
    closed_reason text,
    last_message_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT conversations_closed_reason_format CHECK (((closed_reason IS NULL) OR (closed_reason ~ '^[a-z][a-z0-9_]*$'::text))),
    CONSTRAINT conversations_two_people CHECK ((seeker_id <> lister_id))
);


--
-- Name: _chat_conversation(uuid, uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._chat_conversation(p_conv uuid, p_uid uuid, p_lock boolean DEFAULT false) RETURNS public.conversations
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v public.conversations;
BEGIN
  IF p_lock THEN
    SELECT c.* INTO v FROM public.conversations c WHERE c.id = p_conv AND p_uid IN (c.seeker_id, c.lister_id) FOR UPDATE;
  ELSE
    SELECT c.* INTO v FROM public.conversations c WHERE c.id = p_conv AND p_uid IN (c.seeker_id, c.lister_id);
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'conversation_not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v;
END
$$;


--
-- Name: _chat_counterpart(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._chat_counterpart(p_profile uuid) RETURNS TABLE(name text, avatar text, trust_badges text[], status_badges text[])
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT coalesce(ag.business_name, p.full_name) AS name,
         coalesce(ag.logo_key, p.avatar_url) AS avatar,
         public._profile_trust_badges(p.id) AS trust_badges,
         ARRAY(SELECT s.badge
                 FROM (SELECT public._profile_member_badge(p.id) AS badge, 0 AS ord
                        WHERE public._profile_member_badge(p.id) IS NOT NULL
                       UNION ALL SELECT 'responds_quickly'::text, 1 WHERE coalesce(a.responds_quickly, false)
                       UNION ALL SELECT 'member_since'::text, 2) s
                ORDER BY s.ord) AS status_badges
    FROM public.profiles p
    LEFT JOIN public.agency_profiles ag ON ag.profile_id = p.id
    LEFT JOIN public.profile_activity_stats a ON a.profile_id = p.id
   WHERE p.id = p_profile
$$;


--
-- Name: _chat_rows(uuid, uuid, text, text, timestamp with time zone, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._chat_rows(p_uid uuid, p_conv uuid, p_box text, p_q text, p_before timestamp with time zone, p_limit integer) RETURNS TABLE(conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text, listing_photo text, my_role text, status text, closed_reason text, counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[], last_message_at timestamp with time zone, last_message_kind text, last_message_body text, last_message_sender_id uuid, last_message_deleted boolean, unread_count integer, muted boolean, archived boolean, last_read_message_id uuid, counterpart_last_read_message_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT c.id, l.id, l.title, l.price, l.purpose::text, l.status::text,
         (SELECT lm.storage_url FROM public.listing_media lm WHERE lm.listing_id = l.id AND lm.media_type = 'image' AND lm.status = 'ready' AND lm.pending_revision_id IS NULL
           ORDER BY lm.is_primary DESC, lm.sort_order, lm.id LIMIT 1),
         CASE WHEN c.seeker_id = p_uid THEN 'seeker' ELSE 'lister' END,
         c.status::text, c.closed_reason,
         cp.id, cpi.name, cpi.avatar, cpi.trust_badges, cpi.status_badges,
         c.last_message_at,
         lmsg.kind::text, CASE WHEN lmsg.deleted_at IS NULL THEN lmsg.body END, lmsg.sender_id, lmsg.deleted_at IS NOT NULL,
         (SELECT count(*)::integer FROM public.messages m
           WHERE m.conversation_id = c.id AND m.kind <> 'system' AND m.sender_id IS NOT NULL AND m.sender_id <> p_uid AND m.deleted_at IS NULL
             AND m.seq > coalesce((SELECT rm.seq FROM public.messages rm WHERE rm.id = me.last_read_message_id), 0)
             AND NOT EXISTS (SELECT 1 FROM public.message_hides h WHERE h.message_id = m.id AND h.profile_id = p_uid)),
         me.muted, me.archived, me.last_read_message_id, them.last_read_message_id
    FROM public.conversations c
    JOIN public.listings l ON l.id = c.listing_id
    JOIN public.conversation_participants me ON me.conversation_id = c.id AND me.profile_id = p_uid
    JOIN public.conversation_participants them ON them.conversation_id = c.id AND them.profile_id <> p_uid
    CROSS JOIN LATERAL (SELECT CASE WHEN c.seeker_id = p_uid THEN c.lister_id ELSE c.seeker_id END AS id) cp
    CROSS JOIN LATERAL public._chat_counterpart(cp.id) cpi
    LEFT JOIN LATERAL (
      SELECT m.kind, m.body, m.sender_id, m.deleted_at FROM public.messages m
       WHERE m.conversation_id = c.id AND NOT EXISTS (SELECT 1 FROM public.message_hides h WHERE h.message_id = m.id AND h.profile_id = p_uid)
       ORDER BY m.seq DESC LIMIT 1) lmsg ON true
   WHERE p_uid IN (c.seeker_id, c.lister_id)
     AND (p_conv IS NULL OR c.id = p_conv)
     AND (p_conv IS NOT NULL OR c.last_message_at IS NOT NULL)
     AND (p_conv IS NOT NULL OR NOT EXISTS (SELECT 1 FROM public.user_blocks b WHERE b.blocker_id = p_uid AND b.blocked_id = cp.id))
     AND (p_conv IS NOT NULL OR CASE coalesce(p_box, 'all')
            WHEN 'archived' THEN me.archived
            WHEN 'buying'   THEN NOT me.archived AND c.seeker_id = p_uid
            WHEN 'listings' THEN NOT me.archived AND c.lister_id = p_uid
            ELSE NOT me.archived END)
     AND (p_q IS NULL OR l.title ILIKE '%' || replace(replace(replace(p_q, '\', '\\'), '%', '\%'), '_', '\_') || '%'
                      OR cpi.name ILIKE '%' || replace(replace(replace(p_q, '\', '\\'), '%', '\%'), '_', '\_') || '%')
     AND (p_before IS NULL OR c.last_message_at < p_before)
   ORDER BY c.last_message_at DESC NULLS LAST, c.id
   LIMIT least(greatest(coalesce(p_limit, 30), 1), 100)
$$;


--
-- Name: _chat_uid(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._chat_uid() RETURNS uuid
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
  v     record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT p.role::text AS role, p.status::text AS status, p.deleted_at INTO v FROM public.profiles p WHERE p.id = v_uid;
  IF NOT FOUND OR v.deleted_at IS NOT NULL OR v.status = 'deleted' OR v.role <> 'user' THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v.status <> 'active' THEN
    RAISE EXCEPTION 'account_suspended';
  END IF;
  RETURN v_uid;
END
$$;


--
-- Name: _confirm_viewing(uuid, timestamp with time zone, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._confirm_viewing(p_viewing uuid, p_starts_at timestamp with time zone, p_meeting_note text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid  uuid := public._chat_uid();
  v      public.viewings;
  v_l    record;
  v_slot tstzrange;
  v_note text := nullif(btrim(coalesce(p_meeting_note, '')), '');
BEGIN
  v := public._viewing_for_update(p_viewing, v_uid);
  IF v.status NOT IN ('requested', 'rescheduled') THEN
    RAISE EXCEPTION 'viewing_not_open';
  END IF;
  IF v.proposed_by = v_uid THEN
    RAISE EXCEPTION 'viewing_not_your_turn';
  END IF;
  IF NOT public._has_verified_phone(v_uid) THEN
    RAISE EXCEPTION 'phone_not_verified';
  END IF;
  IF public._pair_blocked(v.seeker_id, v.lister_id) THEN
    RAISE EXCEPTION 'conversation_blocked';
  END IF;
  SELECT l.status, l.deleted_at INTO v_l FROM public.listings l WHERE l.id = v.listing_id;
  IF NOT public.listing_is_discoverable(v_l.status, v_l.deleted_at) THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;
  IF p_starts_at IS NULL THEN
    RAISE EXCEPTION 'viewing_slot_not_offered';
  END IF;
  SELECT s INTO v_slot FROM unnest(v.proposed_slots) s WHERE lower(s) = p_starts_at;
  IF v_slot IS NULL THEN
    RAISE EXCEPTION 'viewing_slot_not_offered';
  END IF;
  IF lower(v_slot) <= clock_timestamp() THEN
    RAISE EXCEPTION 'viewing_slot_passed';
  END IF;
  IF v_note IS NOT NULL AND (v_uid <> v.lister_id OR char_length(v_note) > 300) THEN
    RAISE EXCEPTION 'invalid_viewing';
  END IF;

  -- the time first, the status after: the table refuses a confirmed status with no time
  UPDATE public.viewings
     SET confirmed_slot = v_slot, confirmed_at = clock_timestamp(), meeting_note = coalesce(v_note, meeting_note),
         reminded_24h_at = NULL, reminded_1h_at = NULL, outcome_prompted_at = NULL
   WHERE id = p_viewing;
  PERFORM public._viewing_set_status(p_viewing, 'confirmed');
  PERFORM public._viewing_log(p_viewing, v_uid, 'confirmed', NULL);
END
$$;


--
-- Name: _consume_boost(public."EntitlementKind", uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._consume_boost(p_kind public."EntitlementKind", p_listing uuid) RETURNS TABLE(entitlement_id uuid, source text, duration_days integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_owner uuid;
  v_del   timestamptz;
  v_taken record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  IF p_kind NOT IN ('boost_premium', 'boost_featured', 'refresh') THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  SELECT l.owner_id, l.deleted_at INTO v_owner, v_del FROM public.listings l WHERE l.id = p_listing FOR SHARE;
  IF NOT FOUND OR v_del IS NOT NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_owner <> v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  SELECT t.* INTO v_taken FROM public._take_entitlement(v_uid, p_kind, NULL, NULL, p_listing, v_uid) t;
  IF v_taken.entitlement_id IS NULL THEN
    RAISE EXCEPTION 'boost_unavailable';
  END IF;
  RETURN QUERY SELECT v_taken.entitlement_id, v_taken.source, v_taken.duration_days;
END
$$;


--
-- Name: _consume_listing_slot(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._consume_listing_slot(p_listing uuid) RETURNS TABLE(entitlement_id uuid, source text, duration_days integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_l     record;
  v_old   uuid;
  v_taken record;
  v_new   uuid;
  v_days  integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT l.id, l.owner_id, l.status::text AS status, l.category, l.purpose, l.deleted_at INTO v_l
    FROM public.listings l WHERE l.id = p_listing FOR UPDATE;
  IF NOT FOUND OR v_l.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_l.owner_id <> v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_l.status NOT IN ('draft', 'rejected', 'expired', 'pending_payment') THEN
    RAISE EXCEPTION 'invalid_status';
  END IF;

  -- the slot of an earlier run of this listing (an expired listing being renewed) has done its work
  FOR v_old IN
    SELECT e.id FROM public.entitlements e
     WHERE e.consumed_by_listing_id = p_listing AND e.kind = 'listing_slot' AND e.status = 'consumed' FOR UPDATE
  LOOP
    PERFORM set_config('gezalink.transition', 'entitlement', true);
    UPDATE public.entitlements SET status = 'expired' WHERE id = v_old;
    PERFORM set_config('gezalink.transition', '', true);
    PERFORM public._ent_log(v_old, 'expired', v_uid, p_listing, 'replaced by a new slot');
  END LOOP;

  SELECT t.* INTO v_taken FROM public._take_entitlement(v_uid, 'listing_slot', v_l.category, v_l.purpose, p_listing, v_uid) t;
  IF v_taken.entitlement_id IS NOT NULL THEN
    RETURN QUERY SELECT v_taken.entitlement_id, v_taken.source, v_taken.duration_days;
    RETURN;
  END IF;

  IF public._cfg('billing_enforce') <> 0 THEN
    RAISE EXCEPTION 'listing_slot_unavailable';
  END IF;

  v_days := public._cfg('free_window_duration_days')::integer;
  INSERT INTO public.entitlements (user_id, kind, category, purpose, duration_days, source, status, consumed_by_listing_id, consumed_at)
  VALUES (v_uid, 'listing_slot', v_l.category, v_l.purpose, v_days, 'grant', 'consumed', p_listing, now())
  RETURNING id INTO v_new;
  PERFORM public._ent_log(v_new, 'granted', NULL, p_listing, 'free launch window');
  PERFORM public._ent_log(v_new, 'consumed', v_uid, p_listing, NULL);
  RETURN QUERY SELECT v_new, 'grant'::text, v_days;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'slot_already_consumed' USING ERRCODE = 'P0001';
END
$$;


--
-- Name: _conversation_has_open_report(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._conversation_has_open_report(p_conv uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['moderator', 'admin']);
  RETURN EXISTS (SELECT 1 FROM public.message_reports r WHERE r.conversation_id = p_conv AND r.status = 'open');
END
$$;


--
-- Name: _conversation_sync(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._conversation_sync(p_conv uuid) RETURNS public."ConversationStatus"
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v        record;
  v_target "ConversationStatus";
  v_reason text;
  v_prev   text := coalesce(current_setting('gezalink.transition', true), '');
BEGIN
  SELECT c.id, c.status, c.closed_reason, c.seeker_id, c.lister_id, l.status AS listing_status, l.deleted_at AS listing_deleted_at
    INTO v
    FROM public.conversations c JOIN public.listings l ON l.id = c.listing_id
   WHERE c.id = p_conv FOR UPDATE OF c;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF public._pair_blocked(v.seeker_id, v.lister_id) THEN
    v_target := 'blocked';
    v_reason := 'blocked';
  ELSIF NOT public.listing_is_discoverable(v.listing_status, v.listing_deleted_at) THEN
    v_target := 'closed';
    v_reason := CASE WHEN v.listing_deleted_at IS NOT NULL THEN 'removed' ELSE v.listing_status::text END;
  ELSE
    v_target := 'open';
    v_reason := NULL;
  END IF;

  IF v_target = v.status AND v_reason IS NOT DISTINCT FROM v.closed_reason THEN
    RETURN v.status;
  END IF;

  PERFORM set_config('gezalink.transition', 'conversation', true);
  UPDATE public.conversations SET status = v_target, closed_reason = v_reason, updated_at = clock_timestamp() WHERE id = p_conv;
  PERFORM set_config('gezalink.transition', v_prev, true);

  -- the thread says so when its listing leaves, changes how it left, or returns (a block says nothing: the other side must not learn of it)
  IF v_target = 'closed' THEN
    PERFORM public._conversation_system_message(p_conv, 'listing_unavailable', jsonb_build_object('reason', v_reason));
  ELSIF v_target = 'open' AND v.status = 'closed' THEN
    PERFORM public._conversation_system_message(p_conv, 'listing_available');
  END IF;
  RETURN v_target;
END
$$;


--
-- Name: _conversation_system_message(uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._conversation_system_message(p_conv uuid, p_code text, p_vars jsonb DEFAULT '{}'::jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.messages (conversation_id, sender_id, kind, system_code, system_vars)
  VALUES (p_conv, NULL, 'system', p_code, coalesce(p_vars, '{}')) RETURNING id INTO v_id;
  UPDATE public.conversations SET last_message_at = clock_timestamp(), updated_at = clock_timestamp() WHERE id = p_conv;
  RETURN v_id;
END
$$;


--
-- Name: _counter_offer(uuid, numeric, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._counter_offer(p_offer uuid, p_amount numeric, p_note text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid  uuid := public._chat_uid();
  v_o    public.offers;
  v_l    record;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  v_o := public._offer_for_update(p_offer, v_uid);
  IF v_o.status NOT IN ('pending', 'countered') THEN
    RAISE EXCEPTION 'offer_not_open';
  END IF;
  IF v_o.last_actor_id = v_uid THEN
    RAISE EXCEPTION 'offer_not_your_turn';
  END IF;
  IF public._pair_blocked(v_o.seeker_id, v_o.lister_id) THEN
    RAISE EXCEPTION 'conversation_blocked';
  END IF;
  SELECT l.status, l.deleted_at, l.price INTO v_l FROM public.listings l WHERE l.id = v_o.listing_id;
  IF v_l.deleted_at IS NOT NULL OR v_l.status <> 'active' THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount = v_o.amount OR (v_note IS NOT NULL AND char_length(v_note) > 500) THEN
    RAISE EXCEPTION 'invalid_offer';
  END IF;
  IF NOT public._offer_amount_ok(v_l.price, p_amount) THEN
    RAISE EXCEPTION 'offer_amount_out_of_range';
  END IF;
  IF (SELECT count(*) FROM public.offer_events e WHERE e.offer_id = p_offer AND e.actor_id = v_uid AND e.event = 'countered')
       >= public._cfg('offer_counter_cap')::integer THEN
    RAISE EXCEPTION 'offer_counter_cap_reached';
  END IF;

  IF v_o.status = 'pending' THEN
    PERFORM public._offer_set_status(p_offer, 'countered');
  END IF;
  UPDATE public.offers SET amount = p_amount, counter_count = counter_count + 1, last_actor_id = v_uid,
                           expires_at = clock_timestamp() + public._offer_response_interval(), updated_at = clock_timestamp()
   WHERE id = p_offer;
  PERFORM public._offer_log(p_offer, v_uid, 'countered', p_amount, v_note);
END
$$;


--
-- Name: _dash_moderation(integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._dash_moderation(p_listing_sla_hours integer, p_verification_sla_hours integer) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_listing_cut timestamptz := now() - make_interval(hours => greatest(p_listing_sla_hours, 1));
  v_ver_cut timestamptz := now() - make_interval(hours => greatest(p_verification_sla_hours, 1));
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  RETURN jsonb_build_object(
    'listings_pending', (SELECT count(*) FROM public.listings l WHERE l.deleted_at IS NULL AND l.status = 'pending_review'),
    'listings_breached', (SELECT count(*) FROM public.listings l
                           WHERE l.deleted_at IS NULL AND l.status = 'pending_review' AND coalesce(l.review_queued_at, l.updated_at) < v_listing_cut),
    'listings_oldest_minutes', (SELECT (EXTRACT(epoch FROM (now() - min(coalesce(l.review_queued_at, l.updated_at)))) / 60)::integer
                                  FROM public.listings l WHERE l.deleted_at IS NULL AND l.status = 'pending_review'),
    'spot_checks_open', (SELECT count(DISTINCT s.listing_id) FROM public.listing_spot_checks s
                           JOIN public.listings l ON l.id = s.listing_id AND l.deleted_at IS NULL WHERE s.reviewed_at IS NULL),
    'reports_open', (SELECT count(*) FROM public.listing_reports r WHERE r.status = 'pending'),
    'verifications_pending', (SELECT count(*) FROM public.verifications v WHERE v.status = 'submitted' AND v.kind <> 'phone'),
    'verifications_breached', (SELECT count(*) FROM public.verifications v
                                WHERE v.status = 'submitted' AND v.kind <> 'phone' AND v.created_at < v_ver_cut),
    'verifications_oldest_minutes', (SELECT (EXTRACT(epoch FROM (now() - min(v.created_at))) / 60)::integer
                                       FROM public.verifications v WHERE v.status = 'submitted' AND v.kind <> 'phone'));
END
$$;


--
-- Name: _dash_monetization(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._dash_monetization(p_days integer DEFAULT 30) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_days integer := greatest(least(coalesce(p_days, 30), 365), 1);
  v_from timestamptz := now() - make_interval(days => v_days);
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN jsonb_build_object(
    'boosts_live', jsonb_build_object(
      'premium', (SELECT count(*) FROM public.active_listing_boosts b WHERE b.kind = 'premium'),
      'featured', (SELECT count(*) FROM public.active_listing_boosts b WHERE b.kind = 'featured')),
    'boosts_scheduled', (SELECT count(*) FROM public.listing_boosts b WHERE b.status = 'scheduled'),
    'subscriptions', jsonb_build_object(
      'active', (SELECT count(*) FROM public.subscriptions s WHERE s.status = 'active'),
      'past_due', (SELECT count(*) FROM public.subscriptions s WHERE s.status = 'past_due'),
      'by_plan', coalesce((
        SELECT jsonb_agg(jsonb_build_object('code', x.code, 'name', x.name_en, 'active', x.active, 'past_due', x.past_due) ORDER BY x.code)
          FROM (SELECT p.code, p.name_en,
                       count(*) FILTER (WHERE s.status = 'active') AS active, count(*) FILTER (WHERE s.status = 'past_due') AS past_due
                  FROM public.plans p
                  LEFT JOIN public.subscriptions s ON s.plan_id = p.id AND s.status IN ('active', 'past_due')
                 GROUP BY p.code, p.name_en) x), '[]'::jsonb)),
    'funnel', (
      SELECT jsonb_build_object(
        'days', v_days,
        'drafts', count(*),
        'slot', count(*) FILTER (WHERE has_slot),
        'paid_slot', count(*) FILTER (WHERE has_paid_slot),
        'live', count(*) FILTER (WHERE l.published_at IS NOT NULL))
        FROM (
          SELECT l2.published_at,
                 EXISTS (SELECT 1 FROM public.entitlements e WHERE e.kind = 'listing_slot' AND e.consumed_by_listing_id = l2.id) AS has_slot,
                 EXISTS (SELECT 1 FROM public.entitlements e WHERE e.kind = 'listing_slot' AND e.consumed_by_listing_id = l2.id
                            AND e.source IN ('order', 'subscription', 'credit')) AS has_paid_slot
            FROM public.listings l2 WHERE l2.created_at >= v_from
        ) l));
END
$$;


--
-- Name: _dash_payments(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._dash_payments(p_sla_hours integer) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_cut timestamptz := now() - make_interval(hours => greatest(p_sla_hours, 1));
  v_today timestamptz := date_trunc('day', now() AT TIME ZONE 'Africa/Addis_Ababa') AT TIME ZONE 'Africa/Addis_Ababa';
  v_month timestamptz := date_trunc('month', now() AT TIME ZONE 'Africa/Addis_Ababa') AT TIME ZONE 'Africa/Addis_Ababa';
  v_waiting integer;
  v_breached integer;
  v_oldest integer;
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  SELECT count(*)::integer, count(*) FILTER (WHERE w.since < v_cut)::integer,
         (EXTRACT(epoch FROM (now() - min(w.since))) / 60)::integer
    INTO v_waiting, v_breached, v_oldest
    FROM (
      SELECT coalesce(r.uploaded_at, o.created_at) AS since
        FROM public.orders o
        LEFT JOIN LATERAL (
          SELECT pay.id AS pay_id FROM public.payments pay WHERE pay.order_id = o.id ORDER BY pay.created_at DESC LIMIT 1
        ) latest_pay ON true
        LEFT JOIN LATERAL (
          SELECT rec.uploaded_at FROM public.payment_receipts rec WHERE rec.payment_id = latest_pay.pay_id ORDER BY rec.uploaded_at DESC LIMIT 1
        ) r ON true
       WHERE o.status = 'payment_submitted'
    ) w;
  RETURN jsonb_build_object(
    'receipts_waiting', v_waiting,
    'receipts_breached', v_breached,
    'receipts_oldest_minutes', v_oldest,
    'awaiting_payment_orders', (SELECT count(*) FROM public.orders o WHERE o.status = 'awaiting_payment'),
    'revenue_today', jsonb_build_object(
      'orders', (SELECT count(*) FROM public.orders o WHERE o.status = 'confirmed' AND o.confirmed_at >= v_today),
      'total', (SELECT coalesce(sum(o.total), 0)::text FROM public.orders o WHERE o.status = 'confirmed' AND o.confirmed_at >= v_today)),
    'revenue_month', jsonb_build_object(
      'orders', (SELECT count(*) FROM public.orders o WHERE o.status = 'confirmed' AND o.confirmed_at >= v_month),
      'total', (SELECT coalesce(sum(o.total), 0)::text FROM public.orders o WHERE o.status = 'confirmed' AND o.confirmed_at >= v_month)));
END
$$;


--
-- Name: _dash_platform(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._dash_platform() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_today timestamptz := date_trunc('day', now() AT TIME ZONE 'Africa/Addis_Ababa') AT TIME ZONE 'Africa/Addis_Ababa';
  v_week timestamptz := v_today - interval '6 days';
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator', 'finance']);
  RETURN jsonb_build_object(
    'listings_active', (SELECT count(*) FROM public.listings l WHERE l.deleted_at IS NULL AND l.status = 'active'),
    'listings_new_today', (SELECT count(*) FROM public.listings l WHERE l.deleted_at IS NULL AND l.created_at >= v_today),
    'listings_new_7d', (SELECT count(*) FROM public.listings l WHERE l.deleted_at IS NULL AND l.created_at >= v_week),
    'users_new_today', (SELECT count(*) FROM public.profiles p WHERE p.role = 'user' AND p.deleted_at IS NULL AND p.created_at >= v_today),
    'users_new_7d', (SELECT count(*) FROM public.profiles p WHERE p.role = 'user' AND p.deleted_at IS NULL AND p.created_at >= v_week));
END
$$;


--
-- Name: _decline_offer(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._decline_offer(p_offer uuid, p_reason text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid    uuid := public._chat_uid();
  v_o      public.offers;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  v_o := public._offer_for_update(p_offer, v_uid);
  IF v_o.status NOT IN ('pending', 'countered') THEN
    RAISE EXCEPTION 'offer_not_open';
  END IF;
  IF v_o.last_actor_id = v_uid THEN
    RAISE EXCEPTION 'offer_not_your_turn';
  END IF;
  IF v_reason IS NOT NULL AND char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'invalid_offer';
  END IF;
  PERFORM public._offer_set_status(p_offer, 'declined', v_reason);
  UPDATE public.offers SET last_actor_id = v_uid WHERE id = p_offer;
  PERFORM public._offer_log(p_offer, v_uid, 'declined', NULL, v_reason);
END
$$;


--
-- Name: _decline_viewing(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._decline_viewing(p_viewing uuid, p_reason text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid    uuid := public._chat_uid();
  v        public.viewings;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  v := public._viewing_for_update(p_viewing, v_uid);
  IF v.lister_id <> v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v.status <> 'requested' THEN
    RAISE EXCEPTION 'viewing_not_open';
  END IF;
  IF v_reason IS NOT NULL AND char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'invalid_viewing';
  END IF;
  PERFORM public._viewing_set_status(p_viewing, 'declined');
  UPDATE public.viewings SET decline_reason = v_reason WHERE id = p_viewing;
  PERFORM public._viewing_log(p_viewing, v_uid, 'declined', v_reason);
END
$$;


--
-- Name: _delete_message(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._delete_message(p_message uuid) RETURNS text[]
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid  uuid := public._chat_uid();
  v_m    record;
  v_keys text[];
BEGIN
  SELECT m.id, m.conversation_id, m.sender_id, m.kind, m.deleted_at, m.created_at, m.attachment_keys INTO v_m
    FROM public.messages m WHERE m.id = p_message;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'message_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public._chat_conversation(v_m.conversation_id, v_uid, true);
  IF v_m.sender_id IS DISTINCT FROM v_uid OR v_m.kind NOT IN ('text', 'image') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_m.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'message_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF clock_timestamp() - v_m.created_at > public._message_edit_window() THEN
    RAISE EXCEPTION 'delete_window_closed';
  END IF;
  v_keys := CASE WHEN EXISTS (SELECT 1 FROM public.message_reports r WHERE r.message_id = p_message AND r.status = 'open')
                 THEN '{}' ELSE v_m.attachment_keys END;
  UPDATE public.messages SET body = NULL, attachment_keys = '{}', deleted_at = clock_timestamp() WHERE id = p_message;
  RETURN v_keys;
END
$$;


--
-- Name: _delete_my_account(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._delete_my_account(p_reason text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid       uuid := auth.uid();
  v_p         public.profiles%ROWTYPE;
  v_reason    text := nullif(btrim(coalesce(p_reason, '')), '');
  v_email     text;
  v_locale    text;
  v_agency    public.agency_profiles%ROWTYPE;
  r           record;
  n_listings  integer := 0;
  n_revisions integer := 0;
  n_orders    integer := 0;
  n_subs      integer := 0;
  n_offers    integer := 0;
  n_viewings  integer := 0;
  n_verifs    integer := 0;
  v_for_finance jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT * INTO v_p FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_p.deleted_at IS NOT NULL OR v_p.status = 'deleted' THEN
    RAISE EXCEPTION 'account_deleted';
  END IF;
  -- staff are removed by an Admin (`_set_profile_status`), never by themselves; a suspended member MAY delete their own account
  IF v_p.role <> 'user' THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_reason IS NOT NULL AND char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'invalid_input' USING DETAIL = 'reason';
  END IF;

  -- the address and the language the notice goes to: read now, the scrub below removes the first
  v_email := coalesce(v_p.email, (SELECT b.email FROM public.ba_user b WHERE b.id = v_uid));
  IF v_email IS NOT NULL AND (btrim(v_email) = '' OR v_email LIKE '%@phone.gezalink.invalid') THEN
    v_email := NULL;
  END IF;
  v_locale := CASE WHEN v_p.notification_prefs ->> 'locale' = 'am' THEN 'am' ELSE 'en' END;

  -- 1. money that is waiting on the person: their own cancel edge (the posting-fee listing goes back to a draft in the same door)
  FOR r IN SELECT o.id FROM public.orders o WHERE o.user_id = v_uid AND o.status = 'awaiting_payment' ORDER BY o.created_at, o.id LOOP
    PERFORM public._move_order(r.id, 'cancelled', 'account_deleted', 'account deleted by its owner');
    n_orders := n_orders + 1;
  END LOOP;
  -- a receipt Finance has not decided on: left alone, and named so Finance can see why the buyer is gone
  SELECT coalesce(jsonb_agg(o.reference ORDER BY o.created_at), '[]'::jsonb) INTO v_for_finance
    FROM public.orders o WHERE o.user_id = v_uid AND o.status = 'payment_submitted';

  -- 2. the person's listings. A pending revision is withdrawn like the lister's own archive does; an accepted offer is rescinded first
  FOR r IN SELECT rv.id FROM public.listing_revisions rv JOIN public.listings l ON l.id = rv.listing_id
            WHERE l.owner_id = v_uid AND rv.status = 'pending' ORDER BY rv.id LOOP
    PERFORM public._move_revision(r.id, 'withdrawn', 'pending', 'account_deleted', NULL);
    n_revisions := n_revisions + 1;
  END LOOP;
  FOR r IN SELECT l.id, l.status FROM public.listings l
            WHERE l.owner_id = v_uid AND l.deleted_at IS NULL AND l.status NOT IN ('rented', 'sold', 'removed', 'archived')
            ORDER BY l.id LOOP
    IF r.status = 'under_offer' THEN
      PERFORM set_config('gezalink.offer_note', 'account_deleted', true);
      PERFORM public._transition_listing(r.id, 'active', 'under_offer');
      PERFORM set_config('gezalink.offer_note', '', true);
    END IF;
    IF public._move_listing(r.id, 'archived') THEN
      n_listings := n_listings + 1;
    END IF;
  END LOOP;

  -- 3. the plan ends now (after the listings: archiving one frees its slot, and the end expires every slot that is left)
  FOR r IN SELECT s.id FROM public.subscriptions s WHERE s.user_id = v_uid AND s.status IN ('active', 'past_due') ORDER BY s.id LOOP
    PERFORM public._sub_end(r.id, 'cancelled', 'account_deleted', false);
    n_subs := n_subs + 1;
  END LOOP;

  -- 4. what the person was waiting on from other people: their open offers withdrawn, an accepted one rescinded, their viewings cancelled
  FOR r IN SELECT o.id FROM public.offers o WHERE o.seeker_id = v_uid AND o.status IN ('pending', 'countered') ORDER BY o.id FOR UPDATE LOOP
    PERFORM public._offer_set_status(r.id, 'withdrawn');
    PERFORM public._offer_log(r.id, v_uid, 'withdrawn', NULL, 'account_deleted');
    n_offers := n_offers + 1;
  END LOOP;
  FOR r IN SELECT DISTINCT o.listing_id FROM public.offers o JOIN public.listings l ON l.id = o.listing_id
            WHERE o.seeker_id = v_uid AND o.status = 'accepted' AND l.status = 'under_offer' ORDER BY o.listing_id LOOP
    PERFORM set_config('gezalink.offer_note', 'account_deleted', true);
    IF public._transition_listing(r.listing_id, 'active', 'under_offer') THEN
      n_offers := n_offers + 1;
    END IF;
    PERFORM set_config('gezalink.offer_note', '', true);
  END LOOP;
  FOR r IN SELECT w.id FROM public.viewings w WHERE w.seeker_id = v_uid AND w.status IN ('requested', 'rescheduled', 'confirmed') ORDER BY w.id FOR UPDATE LOOP
    PERFORM public._viewing_set_status(r.id, 'cancelled');
    UPDATE public.viewings SET cancel_reason = 'account_deleted', cancelled_by = v_uid WHERE id = r.id;
    PERFORM public._viewing_log(r.id, v_uid, 'cancelled', 'account_deleted');
    n_viewings := n_viewings + 1;
  END LOOP;

  -- 5. the person's claims: an approved one is revoked, a pending one rejected (the badge goes with them), and the numbers on them are cleared
  FOR r IN SELECT v.id, v.status FROM public.verifications v WHERE v.profile_id = v_uid AND v.status IN ('approved', 'submitted') ORDER BY v.id LOOP
    IF r.status = 'approved' THEN
      PERFORM public._transition_verification(r.id, 'revoked', 'approved');
      UPDATE public.verifications SET revoked_at = now(), reason_code = 'account_deleted' WHERE id = r.id;
    ELSE
      PERFORM public._transition_verification(r.id, 'rejected', 'submitted');
      UPDATE public.verifications SET reviewed_at = now(), reason_code = 'account_deleted' WHERE id = r.id;
    END IF;
    n_verifs := n_verifs + 1;
  END LOOP;
  UPDATE public.verifications SET document_no = NULL, name_on_document = NULL, tin = NULL
   WHERE profile_id = v_uid AND (document_no IS NOT NULL OR name_on_document IS NOT NULL OR tin IS NOT NULL);

  -- 6. the agency page (the keys are returned so the service can delete the images), then the profile itself
  SELECT * INTO v_agency FROM public.agency_profiles WHERE profile_id = v_uid FOR UPDATE;
  IF FOUND THEN
    UPDATE public.agency_profiles SET
      business_name = 'Deleted agency', slug = 'deleted-' || substr(replace(v_uid::text, '-', ''), 1, 12),
      logo_key = NULL, cover_key = NULL, about_en = NULL, about_am = NULL, office_address = NULL, office_phone = NULL,
      website = NULL, languages = '{}', license_number = NULL, updated_at = now()
     WHERE profile_id = v_uid;
  END IF;

  UPDATE public.profiles SET
    status = 'deleted', deleted_at = now(), full_name = 'Deleted user', email = NULL, phone_number = NULL, avatar_url = NULL,
    telegram_username = NULL, contact_channels = '{}', updated_at = now()
   WHERE id = v_uid;

  -- what only the person used: nothing here is a record anyone else owns (an invoice keeps its own snapshot of the buyer)
  DELETE FROM public.billing_details WHERE profile_id = v_uid;
  DELETE FROM public.user_favorites WHERE profile_id = v_uid;
  DELETE FROM public.saved_searches WHERE profile_id = v_uid;
  DELETE FROM public.recently_viewed WHERE profile_id = v_uid;
  DELETE FROM public.device_push_tokens WHERE profile_id = v_uid;
  DELETE FROM public.in_app_notifications WHERE recipient_id = v_uid;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('account_deleted_by_owner', 'profile', v_uid, v_uid,
          jsonb_build_object('status', v_p.status, 'role', v_p.role),
          jsonb_build_object('status', 'deleted', 'listings_archived', n_listings, 'revisions_withdrawn', n_revisions,
                             'orders_cancelled', n_orders, 'orders_left_for_finance', v_for_finance, 'subscriptions_ended', n_subs,
                             'offers_closed', n_offers, 'viewings_cancelled', n_viewings, 'verifications_closed', n_verifs),
          coalesce('Account deleted by its owner: ' || v_reason, 'Account deleted by its owner'));

  IF v_email IS NOT NULL THEN
    INSERT INTO public.job_outbox (kind, payload)
    VALUES ('notification.send', jsonb_build_object('key', 'account.deleted', 'recipient_id', v_uid, 'entity_id', v_uid,
                                                    'email_to', v_email, 'locale', v_locale, 'vars', '{}'::jsonb));
  END IF;

  -- The login (Better Auth user, accounts, sessions) and the bucket images are removed AFTER this commits, by the service. The job is queued
  -- here, in the same transaction, so a crash between the commit and that step cannot leave a deleted profile with a working login; it is
  -- idempotent, so it is a no-op when the service already did the work.
  INSERT INTO public.job_outbox (kind, payload)
  VALUES ('account.purge_auth', jsonb_build_object('profile_id', v_uid,
          'keys', to_jsonb(ARRAY(SELECT k FROM unnest(ARRAY[v_p.avatar_url, v_agency.logo_key, v_agency.cover_key]) AS k WHERE k IS NOT NULL))));

  RETURN jsonb_build_object(
    'id', v_uid, 'status', 'deleted', 'previous', v_p.status,
    'listings_archived', n_listings, 'orders_cancelled', n_orders, 'orders_left_for_finance', v_for_finance,
    'subscriptions_ended', n_subs, 'offers_closed', n_offers, 'viewings_cancelled', n_viewings,
    'avatar_key', v_p.avatar_url, 'agency_logo_key', v_agency.logo_key, 'agency_cover_key', v_agency.cover_key,
    'notified', v_email IS NOT NULL);
END
$$;


--
-- Name: _digest_candidates(interval, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._digest_candidates(p_after interval DEFAULT '12:00:00'::interval, p_limit integer DEFAULT 500) RETURNS TABLE(recipient_id uuid, email text, locale text, prefs jsonb, conversation_id uuid, listing_title text, counterpart_name text, unread_count integer, newest_seq bigint)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT me.profile_id, pr.email, pr.notification_prefs ->> 'locale', pr.notification_prefs, c.id, l.title,
         coalesce(ag.business_name, cpp.full_name), u.n, u.newest
    FROM public.conversation_participants me
    JOIN public.conversations c ON c.id = me.conversation_id
    JOIN public.listings l ON l.id = c.listing_id
    JOIN public.profiles pr ON pr.id = me.profile_id
    JOIN public.profiles cpp ON cpp.id = CASE WHEN c.seeker_id = me.profile_id THEN c.lister_id ELSE c.seeker_id END
    LEFT JOIN public.agency_profiles ag ON ag.profile_id = cpp.id
    CROSS JOIN LATERAL (
      SELECT count(*)::integer AS n, max(m.seq) AS newest, min(m.created_at) AS oldest
        FROM public.messages m
       WHERE m.conversation_id = c.id AND m.kind <> 'system' AND m.sender_id IS NOT NULL AND m.sender_id <> me.profile_id AND m.deleted_at IS NULL
         AND m.seq > greatest(coalesce((SELECT rm.seq FROM public.messages rm WHERE rm.id = me.last_read_message_id), 0), me.digest_through_seq)
         AND NOT EXISTS (SELECT 1 FROM public.message_hides h WHERE h.message_id = m.id AND h.profile_id = me.profile_id)) u
   WHERE u.n > 0 AND u.oldest < clock_timestamp() - p_after
     AND NOT me.muted AND c.status <> 'blocked'
     AND pr.status = 'active' AND pr.deleted_at IS NULL AND pr.email IS NOT NULL AND pr.email NOT LIKE '%@phone.gezalink.invalid'
   ORDER BY me.profile_id, u.newest
   LIMIT least(greatest(coalesce(p_limit, 500), 1), 2000)
$$;


--
-- Name: _do_refresh(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._do_refresh(p_listing uuid, p_entitlement uuid) RETURNS TABLE(boost_id uuid, status text, starts_at timestamp with time zone, ends_at timestamp with time zone)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_id uuid;
BEGIN
  UPDATE public.listings SET ranked_at = now() WHERE id = p_listing;
  INSERT INTO public.listing_boosts (listing_id, kind, entitlement_id, starts_at, status)
  VALUES (p_listing, 'refresh', p_entitlement, now(), 'ended')
  RETURNING id INTO v_id;
  RETURN QUERY SELECT v_id, 'ended'::text, now(), NULL::timestamptz;
END
$$;


--
-- Name: _downgrade_my_subscription(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._downgrade_my_subscription(p_sub uuid, p_plan uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid   uuid := auth.uid();
  s       public.subscriptions%ROWTYPE;
  v_plan  public.plans%ROWTYPE;
  v_acct  text;
  v_quota integer;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;
  SELECT * INTO s FROM public.subscriptions WHERE id = p_sub FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'subscription_not_found' USING ERRCODE = 'P0002'; END IF;
  IF s.user_id <> v_uid THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF s.status <> 'active' THEN RAISE EXCEPTION 'subscription_not_active'; END IF;

  IF p_plan IS NOT NULL THEN
    SELECT * INTO v_plan FROM public.plans WHERE id = p_plan;
    IF NOT FOUND THEN RAISE EXCEPTION 'plan_not_found' USING ERRCODE = 'P0002'; END IF;
    IF NOT v_plan.is_active THEN RAISE EXCEPTION 'plan_not_available'; END IF;
    SELECT p.account_type::text INTO v_acct FROM public.profiles p WHERE p.id = v_uid;
    IF v_acct IS NULL OR NOT (v_acct = ANY (v_plan.allowed_account_types::text[])) THEN RAISE EXCEPTION 'plan_not_allowed_for_account'; END IF;
    SELECT coalesce(pl.listing_quota, 0) INTO v_quota FROM public.plans pl WHERE pl.id = s.plan_id;
    IF coalesce(v_plan.listing_quota, 0) >= v_quota THEN RAISE EXCEPTION 'subscription_not_downgradable'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.catalog_products cp WHERE cp.kind = 'subscription' AND cp.plan_id = p_plan
                      AND cp.billing_period = s.billing_period AND cp.is_active) THEN
      RAISE EXCEPTION 'product_not_available';
    END IF;
  END IF;

  UPDATE public.subscriptions SET pending_plan_id = p_plan, pending_plan_at = CASE WHEN p_plan IS NULL THEN NULL ELSE s.current_period_end END,
         renewal_notified_7d_for = NULL, renewal_notified_1d_for = NULL, updated_at = clock_timestamp()
   WHERE id = p_sub;
  -- the renewal order that waits was priced for the old plan: it is cancelled and the next pass opens one at the right price
  PERFORM public._sub_cancel_open_orders(p_sub, 'renew', 'subscription plan change');
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
  VALUES (CASE WHEN p_plan IS NULL THEN 'subscription_downgrade_withdrawn' ELSE 'subscription_downgrade_scheduled' END, 'subscription', p_sub, v_uid,
          jsonb_build_object('plan', p_plan, 'at', s.current_period_end));
  RETURN true;
END
$$;


--
-- Name: _drop_listing_event_partitions(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._drop_listing_event_partitions(p_keep_months integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
DECLARE
  v_cut     timestamptz;
  v_dropped integer := 0;
  r         record;
BEGIN
  IF p_keep_months IS NULL OR p_keep_months < 3 THEN
    RAISE EXCEPTION 'invalid_retention';
  END IF;
  v_cut := (date_trunc('month', now() AT TIME ZONE 'UTC') - make_interval(months => p_keep_months)) AT TIME ZONE 'UTC';
  FOR r IN
    SELECT c.relname
      FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
     WHERE i.inhparent = 'public.listing_events'::regclass
       AND c.relname ~ '^listing_events_y[0-9]{4}m[0-9]{2}$'
       AND (to_date(substr(c.relname, 17, 4) || substr(c.relname, 22, 2), 'YYYYMM') + interval '1 month')::timestamp AT TIME ZONE 'UTC' <= v_cut
     ORDER BY c.relname
  LOOP
    EXECUTE format('ALTER TABLE public.listing_events DETACH PARTITION public.%I', r.relname);
    EXECUTE format('DROP TABLE public.%I', r.relname);
    v_dropped := v_dropped + 1;
  END LOOP;
  RETURN v_dropped;
END
$_$;


--
-- Name: _edit_message(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._edit_message(p_message uuid, p_body text) RETURNS timestamp with time zone
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid  uuid := public._chat_uid();
  v_m    record;
  v_c    public.conversations;
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
  v_at   timestamptz := clock_timestamp();
BEGIN
  SELECT m.id, m.conversation_id, m.sender_id, m.kind, m.deleted_at, m.created_at, m.attachment_keys INTO v_m
    FROM public.messages m WHERE m.id = p_message;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'message_not_found' USING ERRCODE = 'P0002';
  END IF;
  v_c := public._chat_conversation(v_m.conversation_id, v_uid, true);
  IF v_m.sender_id IS DISTINCT FROM v_uid OR v_m.kind NOT IN ('text', 'image') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_m.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'message_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_at - v_m.created_at > public._message_edit_window() THEN
    RAISE EXCEPTION 'edit_window_closed';
  END IF;
  IF v_c.status = 'blocked' THEN
    RAISE EXCEPTION 'conversation_blocked';
  ELSIF v_c.status = 'closed' THEN
    RAISE EXCEPTION 'conversation_closed';
  END IF;
  IF v_body IS NULL AND v_m.kind = 'text' THEN
    RAISE EXCEPTION 'invalid_message';
  END IF;
  IF v_body IS NOT NULL AND char_length(v_body) > 2000 THEN
    RAISE EXCEPTION 'message_too_long';
  END IF;
  UPDATE public.messages SET body = v_body, edited_at = v_at WHERE id = p_message;
  RETURN v_at;
END
$$;


--
-- Name: _effective_contact_channels(text[], text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._effective_contact_channels(p_channels text[], p_phone text, p_telegram text) RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  SELECT coalesce(array_agg(c ORDER BY o), ARRAY[]::text[])
    FROM (VALUES ('phone', 1), ('whatsapp', 2), ('telegram', 3)) AS k(c, o)
   WHERE c = ANY (coalesce(p_channels, ARRAY[]::text[]))
     AND (CASE WHEN c = 'telegram' THEN p_telegram IS NOT NULL AND btrim(p_telegram) <> ''
               ELSE p_phone IS NOT NULL AND btrim(p_phone) <> '' END)
$$;


--
-- Name: _enqueue_listing_notification(uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._enqueue_listing_notification(p_listing uuid, p_key text, p_vars jsonb DEFAULT '{}'::jsonb) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid    uuid;
  v_owner  uuid;
  v_title  text;
  v_status public."ListingStatus";
BEGIN
  v_uid := public._require_staff(ARRAY['admin', 'moderator']);
  IF p_key NOT IN ('listing.approved', 'listing.rejected', 'listing.removed') THEN
    RAISE EXCEPTION 'invalid_input' USING DETAIL = 'key';
  END IF;
  SELECT l.owner_id, l.title, l.status INTO v_owner, v_title, v_status FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_status IS DISTINCT FROM (CASE p_key WHEN 'listing.approved' THEN 'active' WHEN 'listing.rejected' THEN 'rejected'
                                           ELSE 'removed' END)::public."ListingStatus" THEN
    RAISE EXCEPTION 'invalid_status';
  END IF;
  IF v_owner = v_uid THEN RETURN false; END IF; -- never a notice to oneself (staff cannot own listings; belt and braces)
  INSERT INTO public.job_outbox (kind, payload)
  VALUES ('notification.send', jsonb_build_object(
    'key', p_key, 'recipient_id', v_owner, 'listing_id', p_listing,
    'vars', coalesce(p_vars, '{}'::jsonb) || jsonb_build_object('listing_title', v_title)));
  RETURN true;
END
$$;


--
-- Name: _ensure_listing_event_partitions(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._ensure_listing_event_partitions(p_ahead integer DEFAULT 2) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_first date := (date_trunc('month', now() AT TIME ZONE 'UTC') - interval '1 month')::date;
  v_made  integer := 0;
  v_m     date;
BEGIN
  FOR v_m IN
    SELECT (v_first + make_interval(months => i))::date FROM generate_series(0, greatest(p_ahead, 0) + 1) i
    UNION
    SELECT DISTINCT date_trunc('month', d.at AT TIME ZONE 'UTC')::date FROM public.listing_events_default d
    ORDER BY 1
  LOOP
    v_made := v_made + public._make_listing_event_partition(v_m);
  END LOOP;
  RETURN v_made;
END
$$;


--
-- Name: _ent_log(uuid, text, uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._ent_log(p_entitlement uuid, p_event text, p_actor uuid, p_listing uuid, p_note text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  INSERT INTO public.entitlement_ledger (entitlement_id, event, actor_id, listing_id, note)
  VALUES (p_entitlement, p_event, p_actor, p_listing, p_note)
$$;


--
-- Name: _entitlement_ledger_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._entitlement_ledger_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'ledger_immutable' USING ERRCODE = 'P0001',
    HINT = 'The entitlement ledger is append only.';
END
$$;


--
-- Name: _entitlement_valid_until(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._entitlement_valid_until(p_entitlement uuid) RETURNS timestamp with time zone
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT e.valid_until FROM public.entitlements e
   WHERE e.id = p_entitlement
     AND (e.user_id = auth.uid() OR coalesce(public.current_profile_role(), '') IN ('admin', 'moderator', 'finance'))
$$;


--
-- Name: _expire_entitlements(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._expire_entitlements() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  n integer;
BEGIN
  PERFORM set_config('gezalink.transition', 'entitlement', true);
  WITH moved AS (
    UPDATE public.entitlements e SET status = 'expired'
     WHERE e.status = 'available' AND e.valid_until IS NOT NULL AND e.valid_until <= now()
    RETURNING e.id
  ), logged AS (
    INSERT INTO public.entitlement_ledger (entitlement_id, event, note)
    SELECT m.id, 'expired', 'valid_until passed' FROM moved m
    RETURNING 1
  )
  SELECT count(*)::integer INTO n FROM moved;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN n;
END
$$;


--
-- Name: _expire_offers(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._expire_offers(p_limit integer DEFAULT 500) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_o record;
  v_n integer := 0;
BEGIN
  FOR v_o IN
    SELECT o.id FROM public.offers o
     WHERE o.status IN ('pending', 'countered') AND o.expires_at <= clock_timestamp()
     ORDER BY o.expires_at LIMIT least(greatest(coalesce(p_limit, 500), 1), 2000) FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM public._offer_set_status(v_o.id, 'expired');
    PERFORM public._offer_log(v_o.id, NULL, 'expired', NULL, NULL);
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$$;


--
-- Name: _expire_orders(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._expire_orders() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_ids uuid[];
BEGIN
  PERFORM set_config('gezalink.transition', 'order', true);
  WITH moved AS (
    UPDATE public.orders o SET status = 'expired'
     WHERE o.status = 'awaiting_payment' AND o.expires_at < now()
    RETURNING o.id, o.user_id, o.reference
  ), audited AS (
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value)
    SELECT 'order_expired', 'order', m.id, NULL, jsonb_build_object('status', 'awaiting_payment'),
           jsonb_build_object('status', 'expired', 'reference', m.reference)
      FROM moved m
    RETURNING 1
  ), told AS (
    INSERT INTO public.job_outbox (kind, payload)
    SELECT 'notification.send', jsonb_build_object('key', 'order.expired', 'recipient_id', m.user_id, 'entity_id', m.id,
             'vars', jsonb_build_object('reference', m.reference))
      FROM moved m
    RETURNING 1
  )
  SELECT coalesce(array_agg(m.id), '{}') INTO v_ids FROM moved m;
  PERFORM set_config('gezalink.transition', '', true);

  IF cardinality(v_ids) > 0 THEN
    PERFORM set_config('gezalink.transition', 'listing', true);
    UPDATE public.listings l SET status = 'draft', updated_at = now()
     WHERE l.status = 'pending_payment' AND l.deleted_at IS NULL
       AND l.id IN (SELECT oi.target_listing_id FROM public.order_items oi
                     WHERE oi.order_id = ANY (v_ids) AND oi.product_kind = 'posting_fee' AND oi.target_listing_id IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM public.order_items o2 JOIN public.orders od ON od.id = o2.order_id
                        WHERE o2.target_listing_id = l.id AND o2.product_kind = 'posting_fee'
                          AND od.status IN ('awaiting_payment', 'payment_submitted'));
    PERFORM set_config('gezalink.transition', '', true);
  END IF;
  RETURN cardinality(v_ids);
END
$$;


--
-- Name: _expire_verifications(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._expire_verifications() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  n integer;
BEGIN
  PERFORM set_config('gezalink.transition', 'verification', true);
  WITH moved AS (
    UPDATE public.verifications v
       SET status = 'revoked', revoked_at = now(), reason_code = 'expired', updated_at = now()
     WHERE v.status = 'approved' AND v.kind IN ('identity', 'business_license')
       AND v.expires_on IS NOT NULL AND v.expires_on < current_date
    RETURNING v.id, v.profile_id, v.kind
  ), audited AS (
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value)
    SELECT 'verification_expired', 'verification', m.id, NULL, jsonb_build_object('status', 'approved'),
           jsonb_build_object('status', 'revoked', 'kind', m.kind, 'profile_id', m.profile_id, 'reason_code', 'expired')
      FROM moved m
    RETURNING 1
  ), told AS (
    INSERT INTO public.job_outbox (kind, payload)
    SELECT 'notification.send', jsonb_build_object(
             'key', 'verification.expired', 'recipient_id', m.profile_id, 'entity_id', m.id,
             'vars', jsonb_build_object('kind', m.kind))
      FROM moved m
    RETURNING 1
  )
  SELECT count(*)::integer INTO n FROM moved;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN n;
END
$$;


--
-- Name: _feature_flags_audit(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._feature_flags_audit() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_key text := COALESCE(NEW.key, OLD.key);
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.enabled = OLD.enabled
     AND NEW.audience = OLD.audience
     AND NEW.description = OLD.description THEN
    RETURN NULL;  -- a no-op write is not a change
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES (
    'feature_flag_changed',
    'feature_flag',
    md5('feature_flag:' || v_key)::uuid,
    COALESCE(auth.uid(), NEW.updated_by),
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END,
    CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END,
    v_key
  );
  RETURN NULL;
END
$$;


--
-- Name: _feature_flags_stamp(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._feature_flags_stamp() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at := now();
  IF TG_OP = 'INSERT' THEN
    NEW.updated_by := COALESCE(auth.uid(), NEW.updated_by);
  ELSE
    NEW.updated_by := COALESCE(
      auth.uid(),
      CASE WHEN NEW.updated_by IS DISTINCT FROM OLD.updated_by THEN NEW.updated_by END
    );
  END IF;
  RETURN NEW;
END
$$;


--
-- Name: _featured_next_start(uuid, integer, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._featured_next_start(p_city uuid, p_days integer, p_ignore uuid DEFAULT NULL::uuid) RETURNS timestamp with time zone
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_cap  integer := public._cfg('featured_slots_per_city')::integer * 3;
  v_t    timestamptz;
  v_end  timestamptz;
  v_peak integer;
BEGIN
  FOR v_t IN
    SELECT c.t FROM (
      SELECT now() AS t
      UNION
      SELECT b.ends_at FROM public.listing_boosts b
       WHERE b.kind = 'featured' AND b.city_id = p_city AND b.status IN ('scheduled', 'active')
         AND b.ends_at > now() AND b.id IS DISTINCT FROM p_ignore
    ) c ORDER BY c.t
  LOOP
    v_end := v_t + make_interval(days => p_days);
    SELECT coalesce(max(x.n), 0) INTO v_peak FROM (
      SELECT (SELECT count(*) FROM public.listing_boosts b
               WHERE b.kind = 'featured' AND b.city_id = p_city AND b.status IN ('scheduled', 'active')
                 AND b.id IS DISTINCT FROM p_ignore AND b.starts_at <= s.t AND b.ends_at > s.t) AS n
        FROM (SELECT v_t AS t
              UNION
              SELECT b.starts_at FROM public.listing_boosts b
               WHERE b.kind = 'featured' AND b.city_id = p_city AND b.status IN ('scheduled', 'active')
                 AND b.id IS DISTINCT FROM p_ignore AND b.starts_at > v_t AND b.starts_at < v_end) s
    ) x;
    IF v_peak < v_cap THEN
      RETURN v_t;
    END IF;
  END LOOP;
  -- unreachable while the cap is at least 1: after the last end nothing overlaps
  RAISE EXCEPTION 'featured_inventory_unavailable';
END
$$;


--
-- Name: _finance_invoice(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._finance_invoice(p_invoice uuid) RETURNS TABLE(invoice_id uuid, number text, order_id uuid, reference text, user_id uuid, issued_at timestamp with time zone, buyer_name text, buyer_tin text, buyer_address text, seller jsonb, lines jsonb, vat_rate numeric, subtotal text, vat_amount text, total text, currency text, pdf_key_en text, pdf_key_am text, pdf_rendered_at timestamp with time zone, refunded_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT i.id, i.number, i.order_id, o.reference, i.user_id, i.issued_at, i.buyer_name, i.buyer_tin, i.buyer_address, i.seller, i.lines,
         i.vat_rate, i.subtotal::text, i.vat_amount::text, i.total::text, i.currency, i.pdf_key_en, i.pdf_key_am, i.pdf_rendered_at, i.refunded_at
    FROM public.invoices i JOIN public.orders o ON o.id = i.order_id
   WHERE i.id = p_invoice;
END
$$;


--
-- Name: _finance_invoices_search(text, timestamp with time zone, timestamp with time zone, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._finance_invoices_search(p_q text DEFAULT NULL::text, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0) RETURNS TABLE(invoice_id uuid, number text, order_id uuid, reference text, user_id uuid, buyer_name text, buyer_tin text, subtotal text, vat_amount text, total text, issued_at timestamp with time zone, refunded_at timestamp with time zone, has_pdf boolean, total_count bigint)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_q text := nullif(btrim(coalesce(p_q, '')), '');
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT i.id, i.number, i.order_id, o.reference, i.user_id, i.buyer_name, i.buyer_tin, i.subtotal::text, i.vat_amount::text, i.total::text,
         i.issued_at, i.refunded_at, (i.pdf_key_en IS NOT NULL AND i.pdf_key_am IS NOT NULL), count(*) OVER ()
    FROM public.invoices i JOIN public.orders o ON o.id = i.order_id
   WHERE (v_q IS NULL OR i.number ILIKE '%' || replace(replace(v_q, '%', ''), '_', '') || '%'
          OR o.reference ILIKE '%' || replace(replace(v_q, '%', ''), '_', '') || '%'
          OR i.buyer_name ILIKE '%' || replace(replace(v_q, '%', ''), '_', '') || '%'
          OR coalesce(i.buyer_tin, '') ILIKE '%' || replace(replace(v_q, '%', ''), '_', '') || '%')
     AND (p_from IS NULL OR i.issued_at >= p_from) AND (p_to IS NULL OR i.issued_at < p_to)
   ORDER BY i.issued_at DESC, i.seq DESC
   LIMIT greatest(least(p_limit, 100), 1) OFFSET greatest(p_offset, 0);
END
$$;


--
-- Name: _finance_order_detail(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._finance_order_detail(p_order uuid) RETURNS TABLE(order_id uuid, reference text, status text, user_id uuid, user_name text, subtotal text, vat_amount text, total text, currency text, provider text, expires_at timestamp with time zone, confirmed_at timestamp with time zone, rejected_at timestamp with time zone, rejection_reason text, cancelled_at timestamp with time zone, refunded_at timestamp with time zone, created_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT o.id, o.reference, o.status::text, o.user_id, pr.full_name, o.subtotal::text, o.vat_amount::text, o.total::text,
         o.currency, o.provider, o.expires_at, o.confirmed_at, o.rejected_at, o.rejection_reason, o.cancelled_at,
         o.refunded_at, o.created_at
    FROM public.orders o JOIN public.profiles pr ON pr.id = o.user_id
   WHERE o.id = p_order;
END
$$;


--
-- Name: _finance_order_items(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._finance_order_items(p_order uuid) RETURNS TABLE(item_id uuid, price_id uuid, product_kind text, quantity integer, unit_amount text, target_listing_id uuid, target_plan_id uuid, meta jsonb)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT oi.id, oi.price_id, oi.product_kind::text, oi.quantity, oi.unit_amount::text, oi.target_listing_id,
         oi.target_plan_id, oi.meta
    FROM public.order_items oi WHERE oi.order_id = p_order ORDER BY oi.id;
END
$$;


--
-- Name: _finance_order_lines(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._finance_order_lines(p_order uuid) RETURNS TABLE(item_id uuid, product_code text, product_name text, quantity integer, unit_amount text, listing_id uuid, listing_title text, plan_name text, action text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT oi.id, cp.code, cp.name_en, oi.quantity, oi.unit_amount::text, l.id, l.title, pl.name_en, oi.meta ->> 'action'
    FROM public.order_items oi
    JOIN public.catalog_prices cpr ON cpr.id = oi.price_id
    JOIN public.catalog_products cp ON cp.id = cpr.product_id
    LEFT JOIN public.listings l ON l.id = oi.target_listing_id
    LEFT JOIN public.plans pl ON pl.id = oi.target_plan_id
   WHERE oi.order_id = p_order
   ORDER BY oi.created_at, cp.sort_order, cp.code, oi.id;
END
$$;


--
-- Name: _finance_order_receipts(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._finance_order_receipts(p_order uuid) RETURNS TABLE(payment_id uuid, payment_status text, amount text, payment_created_at timestamp with time zone, receipt_id uuid, storage_key text, sha256 text, payer_name text, payer_bank text, paid_at timestamp with time zone, bank_reference text, flagged_duplicate boolean, uploaded_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT pay.id, pay.status::text, pay.amount::text, pay.created_at, rec.id, rec.storage_key, rec.sha256, rec.payer_name, rec.payer_bank,
         rec.paid_at, rec.bank_reference, rec.flagged_duplicate, rec.uploaded_at
    FROM public.payments pay
    LEFT JOIN public.payment_receipts rec ON rec.payment_id = pay.id
   WHERE pay.order_id = p_order
   ORDER BY pay.created_at DESC, rec.uploaded_at DESC NULLS LAST;
END
$$;


--
-- Name: _finance_orders_queue(text, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._finance_orders_queue(p_status text DEFAULT 'payment_submitted'::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0) RETURNS TABLE(order_id uuid, reference text, status text, user_id uuid, user_name text, total text, currency text, created_at timestamp with time zone, latest_receipt_id uuid, latest_receipt_flagged boolean, waiting_minutes integer, total_count bigint, submitted_at timestamp with time zone, items_summary text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  IF p_status NOT IN ('awaiting_payment', 'payment_submitted', 'confirmed', 'rejected', 'expired', 'cancelled', 'refunded') THEN
    RAISE EXCEPTION 'invalid_input' USING DETAIL = 'status';
  END IF;
  RETURN QUERY
  WITH rows AS (
    SELECT o.id AS oid, o.reference AS oref, o.status::text AS ostatus, o.user_id AS ouser, pr.full_name AS oname,
           o.total::text AS ototal, o.currency AS ocur, o.created_at AS ocreated,
           r.id AS rid, r.flagged_duplicate AS rflag, r.uploaded_at AS rat,
           (SELECT string_agg(cp.name_en || CASE WHEN oi.quantity > 1 THEN ' x' || oi.quantity ELSE '' END, ', ' ORDER BY oi.created_at, cp.sort_order, cp.code, oi.id)
              FROM public.order_items oi
              JOIN public.catalog_prices cpr ON cpr.id = oi.price_id
              JOIN public.catalog_products cp ON cp.id = cpr.product_id
             WHERE oi.order_id = o.id) AS osummary
      FROM public.orders o
      JOIN public.profiles pr ON pr.id = o.user_id
      LEFT JOIN LATERAL (
        SELECT pay.id AS pay_id FROM public.payments pay WHERE pay.order_id = o.id ORDER BY pay.created_at DESC LIMIT 1
      ) latest_pay ON true
      LEFT JOIN LATERAL (
        SELECT rec.id, rec.flagged_duplicate, rec.uploaded_at FROM public.payment_receipts rec
         WHERE rec.payment_id = latest_pay.pay_id ORDER BY rec.uploaded_at DESC LIMIT 1
      ) r ON true
     WHERE o.status::text = p_status
  )
  SELECT r.oid, r.oref, r.ostatus, r.ouser, r.oname, r.ototal, r.ocur, r.ocreated, r.rid, r.rflag,
         (EXTRACT(epoch FROM (now() - coalesce(r.rat, r.ocreated)))::integer / 60), count(*) OVER (),
         coalesce(r.rat, r.ocreated), r.osummary
    FROM rows r
   ORDER BY coalesce(r.rat, r.ocreated) ASC, r.ocreated ASC
   LIMIT greatest(least(p_limit, 100), 1) OFFSET greatest(p_offset, 0);
END
$$;


--
-- Name: _finance_orders_search(text, text, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._finance_orders_search(p_status text DEFAULT NULL::text, p_q text DEFAULT NULL::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0) RETURNS TABLE(order_id uuid, reference text, status text, user_id uuid, user_name text, total text, currency text, created_at timestamp with time zone, confirmed_at timestamp with time zone, invoice_number text, items_summary text, total_count bigint)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_q text := nullif(btrim(coalesce(p_q, '')), '');
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  IF p_status IS NOT NULL AND p_status NOT IN ('awaiting_payment', 'payment_submitted', 'confirmed', 'rejected', 'expired', 'cancelled', 'refunded') THEN
    RAISE EXCEPTION 'invalid_input' USING DETAIL = 'status';
  END IF;
  RETURN QUERY
  SELECT o.id, o.reference, o.status::text, o.user_id, pr.full_name, o.total::text, o.currency, o.created_at, o.confirmed_at, i.number,
         (SELECT string_agg(cp.name_en || CASE WHEN oi.quantity > 1 THEN ' x' || oi.quantity ELSE '' END, ', ' ORDER BY oi.created_at, cp.sort_order, cp.code, oi.id)
            FROM public.order_items oi
            JOIN public.catalog_prices cpr ON cpr.id = oi.price_id
            JOIN public.catalog_products cp ON cp.id = cpr.product_id
           WHERE oi.order_id = o.id),
         count(*) OVER ()
    FROM public.orders o
    JOIN public.profiles pr ON pr.id = o.user_id
    LEFT JOIN public.invoices i ON i.order_id = o.id
   WHERE (p_status IS NULL OR o.status::text = p_status)
     AND (v_q IS NULL OR o.reference ILIKE '%' || replace(replace(v_q, '%', ''), '_', '') || '%'
          OR pr.full_name ILIKE '%' || replace(replace(v_q, '%', ''), '_', '') || '%')
   ORDER BY o.created_at DESC
   LIMIT greatest(least(p_limit, 100), 1) OFFSET greatest(p_offset, 0);
END
$$;


--
-- Name: _finance_receipt_duplicates(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._finance_receipt_duplicates(p_order uuid) RETURNS TABLE(order_id uuid, reference text, status text, user_name text, total text, uploaded_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT DISTINCT ON (o.id) o.id, o.reference, o.status::text, pr.full_name, o.total::text, rec.uploaded_at
    FROM public.payment_receipts mine
    JOIN public.payments mp ON mp.id = mine.payment_id AND mp.order_id = p_order
    JOIN public.payment_receipts rec ON rec.sha256 = mine.sha256
    JOIN public.payments pay ON pay.id = rec.payment_id AND pay.order_id <> p_order
    JOIN public.orders o ON o.id = pay.order_id
    JOIN public.profiles pr ON pr.id = o.user_id
   ORDER BY o.id, rec.uploaded_at DESC;
END
$$;


--
-- Name: _finance_user_orders(uuid, uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._finance_user_orders(p_user uuid, p_exclude uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 10) RETURNS TABLE(order_id uuid, reference text, status text, total text, created_at timestamp with time zone, invoice_number text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT o.id, o.reference, o.status::text, o.total::text, o.created_at, i.number
    FROM public.orders o LEFT JOIN public.invoices i ON i.order_id = o.id
   WHERE o.user_id = p_user AND (p_exclude IS NULL OR o.id <> p_exclude)
   ORDER BY o.created_at DESC
   LIMIT greatest(least(p_limit, 50), 1);
END
$$;


--
-- Name: _finish_viewing(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._finish_viewing(p_viewing uuid, p_outcome text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := public._chat_uid();
  v     public.viewings;
BEGIN
  IF p_outcome NOT IN ('completed', 'no_show') THEN
    RAISE EXCEPTION 'invalid_viewing';
  END IF;
  v := public._viewing_for_update(p_viewing, v_uid);
  IF v.lister_id <> v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v.status <> 'confirmed' THEN
    RAISE EXCEPTION 'viewing_not_open';
  END IF;
  IF upper(v.confirmed_slot) > clock_timestamp() THEN
    RAISE EXCEPTION 'viewing_not_over';
  END IF;
  PERFORM public._viewing_set_status(p_viewing, p_outcome::"ViewingStatus");
  UPDATE public.viewings SET completed_at = clock_timestamp() WHERE id = p_viewing;
  PERFORM public._viewing_log(p_viewing, v_uid, p_outcome::"ViewingEventKind", NULL);
END
$$;


--
-- Name: _flag_audience_ok(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._flag_audience_ok(p_audience jsonb) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'public'
    AS $_$
DECLARE
  k text;
  e jsonb;
BEGIN
  IF p_audience IS NULL OR jsonb_typeof(p_audience) <> 'object' THEN RETURN false; END IF;
  FOR k IN SELECT jsonb_object_keys(p_audience) LOOP
    IF k NOT IN ('roles', 'profile_ids', 'percent') THEN RETURN false; END IF;
  END LOOP;
  IF p_audience ? 'roles' THEN
    IF jsonb_typeof(p_audience -> 'roles') <> 'array' OR jsonb_array_length(p_audience -> 'roles') = 0 THEN RETURN false; END IF;
    FOR e IN SELECT jsonb_array_elements(p_audience -> 'roles') LOOP
      IF jsonb_typeof(e) <> 'string' OR (e #>> '{}') NOT IN ('admin', 'moderator', 'finance', 'user') THEN RETURN false; END IF;
    END LOOP;
  END IF;
  IF p_audience ? 'profile_ids' THEN
    IF jsonb_typeof(p_audience -> 'profile_ids') <> 'array' OR jsonb_array_length(p_audience -> 'profile_ids') = 0 THEN RETURN false; END IF;
    FOR e IN SELECT jsonb_array_elements(p_audience -> 'profile_ids') LOOP
      IF jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN false; END IF;
    END LOOP;
  END IF;
  IF p_audience ? 'percent' THEN
    IF jsonb_typeof(p_audience -> 'percent') <> 'number'
       OR (p_audience ->> 'percent')::numeric <> trunc((p_audience ->> 'percent')::numeric)
       OR (p_audience ->> 'percent')::numeric NOT BETWEEN 0 AND 100 THEN RETURN false; END IF;
  END IF;
  RETURN true;
END
$_$;


--
-- Name: _flag_history(text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._flag_history(p_key text, p_limit integer DEFAULT 20) RETURNS TABLE(at timestamp with time zone, actor_id uuid, actor_name text, old_enabled boolean, new_enabled boolean, old_audience jsonb, new_audience jsonb)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  RETURN QUERY
  SELECT a.created_at, a.actor_id, p.full_name,
         (a.old_value ->> 'enabled')::boolean, (a.new_value ->> 'enabled')::boolean,
         a.old_value -> 'audience', a.new_value -> 'audience'
    FROM public.audit_logs a
    LEFT JOIN public.profiles p ON p.id = a.actor_id
   WHERE a.entity_type = 'feature_flag' AND a.note = p_key
   ORDER BY a.created_at DESC, a.id DESC
   LIMIT greatest(least(p_limit, 100), 1);
END
$$;


--
-- Name: _flags_admin_list(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._flags_admin_list() RETURNS TABLE(key text, enabled boolean, audience jsonb, description text, updated_at timestamp with time zone, updated_by uuid, updated_by_name text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  RETURN QUERY
  SELECT f.key, f.enabled, f.audience, f.description, f.updated_at, f.updated_by, p.full_name
    FROM public.feature_flags f
    LEFT JOIN public.profiles p ON p.id = f.updated_by
   ORDER BY f.key;
END
$$;


--
-- Name: _grant_entitlement(uuid, public."EntitlementKind", public."ListingCategory", public."ListingPurpose", integer, integer, timestamp with time zone, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._grant_entitlement(p_user uuid, p_kind public."EntitlementKind", p_category public."ListingCategory", p_purpose public."ListingPurpose", p_duration_days integer, p_quantity integer, p_valid_until timestamp with time zone, p_note text) RETURNS SETOF uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_staff  boolean;
  v_status text;
  v_role   text;
  v_note   text := btrim(coalesce(p_note, ''));
  v_ids    uuid[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT (p.role::text = ANY (ARRAY['admin', 'finance'])), p.status::text INTO v_staff, v_status
    FROM public.profiles p WHERE p.id = v_uid AND p.deleted_at IS NULL;
  IF NOT coalesce(v_staff, false) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_status <> 'active' THEN
    RAISE EXCEPTION 'account_suspended';
  END IF;
  IF p_user = v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT p.role::text INTO v_role FROM public.profiles p
   WHERE p.id = p_user AND p.deleted_at IS NULL AND p.status::text <> 'deleted';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile_not_found' USING ERRCODE = 'P0002';
  END IF;
  -- staff cannot list or buy, so stock for one could never be spent
  IF v_role <> 'user' THEN
    RAISE EXCEPTION 'invalid_target';
  END IF;

  IF v_note = '' OR char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'reason_required';
  END IF;
  IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 50 THEN
    RAISE EXCEPTION 'invalid_quantity';
  END IF;
  IF p_kind = 'refresh' THEN
    IF p_duration_days IS NOT NULL THEN RAISE EXCEPTION 'invalid_duration'; END IF;
  ELSIF p_duration_days IS NULL OR p_duration_days < 1 OR p_duration_days > 365 THEN
    RAISE EXCEPTION 'invalid_duration';
  END IF;
  IF p_kind <> 'listing_slot' AND (p_category IS NOT NULL OR p_purpose IS NOT NULL) THEN
    RAISE EXCEPTION 'invalid_category';
  END IF;
  IF p_valid_until IS NOT NULL AND p_valid_until <= now() THEN
    RAISE EXCEPTION 'invalid_valid_until';
  END IF;

  WITH ins AS (
    INSERT INTO public.entitlements (user_id, kind, category, purpose, duration_days, source, valid_until)
    SELECT p_user, p_kind, p_category, p_purpose, p_duration_days, 'grant', p_valid_until
      FROM generate_series(1, p_quantity)
    RETURNING id
  )
  SELECT array_agg(id) INTO v_ids FROM ins;

  PERFORM public._ent_log(i, 'granted', v_uid, NULL, v_note) FROM unnest(v_ids) AS i;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value, note)
  VALUES ('entitlement_granted', 'entitlement', v_ids[1], v_uid,
          jsonb_build_object('user_id', p_user, 'kind', p_kind, 'category', p_category, 'purpose', p_purpose,
                             'duration_days', p_duration_days, 'quantity', p_quantity, 'valid_until', p_valid_until),
          v_note);
  RETURN QUERY SELECT unnest(v_ids);
END
$$;


--
-- Name: _has_active_subscription(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._has_active_subscription(p_profile uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.user_id = p_profile AND s.status = 'active')
$$;


--
-- Name: _has_analytics_plan(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._has_analytics_plan(p_profile uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (SELECT 1 FROM public.subscriptions s JOIN public.plans p ON p.id = s.plan_id
                  WHERE s.user_id = p_profile AND s.status IN ('active', 'past_due') AND p.analytics)
$$;


--
-- Name: _has_verified_phone(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._has_verified_phone(p_profile uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (SELECT 1 FROM public.verifications v WHERE v.profile_id = p_profile AND v.kind = 'phone' AND v.status = 'approved')
$$;


--
-- Name: _hide_message(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._hide_message(p_message uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := public._chat_uid();
  v_conv uuid;
BEGIN
  SELECT m.conversation_id INTO v_conv FROM public.messages m WHERE m.id = p_message;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'message_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public._chat_conversation(v_conv, v_uid);
  INSERT INTO public.message_hides (message_id, profile_id) VALUES (p_message, v_uid) ON CONFLICT DO NOTHING;
END
$$;


--
-- Name: _import_v1_featured_boosts(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._import_v1_featured_boosts() RETURNS TABLE(source_rows integer, imported integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
DECLARE
  v_src integer;
  v_in  integer;
BEGIN
  IF to_regclass('archive_v1.v2_handoff_featured_boosts') IS NULL THEN
    RETURN QUERY SELECT 0, 0;
    RETURN;
  END IF;
  EXECUTE 'SELECT count(*)::integer FROM archive_v1.v2_handoff_featured_boosts' INTO v_src;

  EXECUTE $q$
    WITH pick AS (
      SELECT DISTINCT ON (h.listing_id)
             h.listing_id, l.owner_id, sc.city_id, h.valid_until,
             least(coalesce(h.starts_at, now()), now()) AS began
        FROM archive_v1.v2_handoff_featured_boosts h
        JOIN public.listings l ON l.id = h.listing_id AND l.deleted_at IS NULL
                              AND l.status NOT IN ('rented', 'sold', 'removed', 'archived')
        JOIN public.sub_cities sc ON sc.id = l.sub_city_id
        JOIN public.profiles p ON p.id = l.owner_id
       WHERE h.valid_until > now()
         AND NOT EXISTS (SELECT 1 FROM public.listing_boosts b
                          WHERE b.listing_id = h.listing_id AND b.kind = 'featured' AND b.status IN ('scheduled', 'active'))
       ORDER BY h.listing_id, h.valid_until DESC
    ), ent AS (
      INSERT INTO public.entitlements (user_id, kind, duration_days, source, status, consumed_by_listing_id, consumed_at, valid_until)
      SELECT pick.owner_id, 'boost_featured',
             greatest(1, ceil(extract(epoch FROM (pick.valid_until - pick.began)) / 86400))::integer,
             'migration', 'consumed', pick.listing_id, pick.began, pick.valid_until
        FROM pick
      RETURNING id, consumed_by_listing_id, duration_days
    ), logged AS (
      INSERT INTO public.entitlement_ledger (entitlement_id, event, listing_id, note)
      SELECT e.id, ev.event, e.consumed_by_listing_id, 'v2 migration B1'
        FROM ent e CROSS JOIN (VALUES ('granted'), ('consumed')) AS ev(event)
      RETURNING 1
    )
    INSERT INTO public.listing_boosts (listing_id, kind, entitlement_id, city_id, duration_days, starts_at, ends_at, status)
    SELECT e.consumed_by_listing_id, 'featured', e.id, pick.city_id, e.duration_days, pick.began, pick.valid_until, 'active'
      FROM ent e JOIN pick ON pick.listing_id = e.consumed_by_listing_id
  $q$;
  GET DIAGNOSTICS v_in = ROW_COUNT;
  RETURN QUERY SELECT v_src, v_in;
END
$_$;


--
-- Name: _invoice_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._invoice_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - 'pdf_key_en' - 'pdf_key_am' - 'pdf_rendered_at' - 'refunded_at')
       = (to_jsonb(OLD) - 'pdf_key_en' - 'pdf_key_am' - 'pdf_rendered_at' - 'refunded_at')
       AND (OLD.refunded_at IS NULL OR NEW.refunded_at IS NOT DISTINCT FROM OLD.refunded_at) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'invoice_immutable' USING ERRCODE = 'P0001';
END
$$;


--
-- Name: _issue_invoice(uuid, uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._issue_invoice(p_order uuid, p_actor uuid, p_issued_at timestamp with time zone DEFAULT now()) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_o      public.orders%ROWTYPE;
  v_id     uuid;
  v_year   integer;
  v_seq    integer;
  v_rate   numeric;
  v_buyer  record;
  v_seller jsonb;
  v_lines  jsonb;
BEGIN
  SELECT i.id INTO v_id FROM public.invoices i WHERE i.order_id = p_order;
  IF FOUND THEN
    RETURN v_id;
  END IF;
  SELECT * INTO v_o FROM public.orders o WHERE o.id = p_order;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002';
  END IF;

  v_rate := public._cfg('vat_rate');
  IF abs(round(v_o.total - v_o.total / (1 + v_rate), 2) - v_o.vat_amount) > 0.01 AND v_o.subtotal > 0 THEN
    v_rate := least(round(v_o.vat_amount / v_o.subtotal, 4), 1);
  END IF;

  SELECT coalesce(nullif(btrim(bd.legal_name), ''),
                  CASE WHEN pr.account_type::text = 'agency' THEN nullif(btrim(ap.business_name), '') END,
                  nullif(btrim(pr.full_name), ''), 'Customer') AS name,
         bd.tin, bd.address
    INTO v_buyer
    FROM public.profiles pr
    LEFT JOIN public.billing_details bd ON bd.profile_id = pr.id
    LEFT JOIN public.agency_profiles ap ON ap.profile_id = pr.id
   WHERE pr.id = v_o.user_id;

  SELECT jsonb_build_object('legal_name', c.legal_name, 'tin', c.tin, 'address', c.address, 'email', c.email, 'phone', c.phone)
    INTO v_seller FROM public.company_profile c LIMIT 1;
  v_seller := coalesce(v_seller, jsonb_build_object('legal_name', 'Gezalink'));

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'kind', oi.product_kind::text, 'code', cp.code, 'name_en', cp.name_en, 'name_am', cp.name_am,
           'quantity', oi.quantity, 'unit_amount', oi.unit_amount::text, 'line_total', (oi.unit_amount * oi.quantity)::text,
           'listing_title', l.title, 'plan_en', pl.name_en, 'plan_am', pl.name_am, 'action', oi.meta ->> 'action')
         ORDER BY oi.created_at, cp.sort_order, cp.code, oi.id), '[]'::jsonb)
    INTO v_lines
    FROM public.order_items oi
    JOIN public.catalog_prices cpr ON cpr.id = oi.price_id
    JOIN public.catalog_products cp ON cp.id = cpr.product_id
    LEFT JOIN public.listings l ON l.id = oi.target_listing_id
    LEFT JOIN public.plans pl ON pl.id = oi.target_plan_id
   WHERE oi.order_id = p_order;

  v_year := extract(year FROM p_issued_at AT TIME ZONE 'Africa/Addis_Ababa')::integer;
  INSERT INTO public.invoice_counters AS c (year, last_seq) VALUES (v_year, 1)
  ON CONFLICT (year) DO UPDATE SET last_seq = c.last_seq + 1
  RETURNING c.last_seq INTO v_seq;

  INSERT INTO public.invoices (order_id, user_id, year, seq, number, issued_at, buyer_name, buyer_tin, buyer_address, seller, lines,
                               vat_rate, subtotal, vat_amount, total, currency)
  VALUES (p_order, v_o.user_id, v_year, v_seq, 'GZ-INV-' || v_year::text || '-' || lpad(v_seq::text, 6, '0'), p_issued_at,
          v_buyer.name, v_buyer.tin, v_buyer.address, v_seller, v_lines, v_rate, v_o.subtotal, v_o.vat_amount, v_o.total, v_o.currency)
  RETURNING id INTO v_id;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('invoice_issued', 'invoice', v_id, p_actor, NULL,
          jsonb_build_object('order_id', p_order, 'number', 'GZ-INV-' || v_year::text || '-' || lpad(v_seq::text, 6, '0'), 'total', v_o.total::text),
          v_o.reference);

  INSERT INTO public.job_outbox (kind, payload)
  VALUES ('invoice.render', jsonb_build_object('invoice_id', v_id, 'order_id', p_order));
  RETURN v_id;
END
$$;


--
-- Name: _legacy_listing_status(public."ListingStatus"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._legacy_listing_status(p_status public."ListingStatus") RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  SELECT CASE p_status
    WHEN 'pending_review'  THEN 'pending_verification'
    WHEN 'pending_payment' THEN 'pending_verification'
    WHEN 'paused'          THEN 'closed'
    WHEN 'archived'        THEN 'closed'
    WHEN 'removed'         THEN 'closed'
    WHEN 'rejected'        THEN 'draft'
    ELSE p_status::text END
$$;


--
-- Name: _listing_analytics(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._listing_analytics(p_listing uuid, p_days integer DEFAULT 30) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_l      record;
  v_days   integer := CASE WHEN p_days IN (30, 90) THEN p_days ELSE NULL END;
  v_today  date := (now() AT TIME ZONE 'Africa/Addis_Ababa')::date;
  v_series jsonb;
  v_src    jsonb;
  v_bench  jsonb;
  v_mine   record;
  v_peers  record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  IF v_days IS NULL THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  SELECT l.id, l.owner_id, l.property_type, l.purpose, sc.city_id INTO v_l
    FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id
   WHERE l.id = p_listing AND l.deleted_at IS NULL;
  IF NOT FOUND OR v_l.owner_id <> v_uid THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public._has_analytics_plan(v_uid) THEN
    RAISE EXCEPTION 'analytics_not_in_plan';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'impressions', coalesce(t.impressions, 0), 'views', coalesce(t.views, 0),
                                               'favorites', coalesce(t.favorites, 0), 'reveals', coalesce(t.reveals, 0),
                                               'conversations', coalesce(t.conversations, 0), 'offers', coalesce(t.offers, 0),
                                               'viewings', coalesce(t.viewings, 0)) ORDER BY d.day), '[]'::jsonb)
    INTO v_series
    FROM generate_series((v_today - (v_days - 1))::timestamp, v_today::timestamp, interval '1 day') AS g(ts)
    CROSS JOIN LATERAL (SELECT g.ts::date AS day) d
    LEFT JOIN (SELECT s.day, sum(s.impressions) AS impressions, sum(s.views) AS views, sum(s.favorites) AS favorites, sum(s.reveals) AS reveals,
                      sum(s.conversations) AS conversations, sum(s.offers) AS offers, sum(s.viewings) AS viewings
                 FROM public.listing_daily_stats s WHERE s.listing_id = p_listing AND s.day > v_today - v_days GROUP BY s.day) t ON t.day = d.day;

  SELECT coalesce(jsonb_agg(jsonb_build_object('source', x.source, 'impressions', x.impressions, 'views', x.views) ORDER BY x.ord), '[]'::jsonb)
    INTO v_src
    FROM (SELECT o.source, o.ord, coalesce(sum(s.impressions), 0) AS impressions, coalesce(sum(s.views), 0) AS views
            FROM (VALUES ('organic', 1), ('premium', 2), ('featured', 3)) AS o(source, ord)
            LEFT JOIN public.listing_daily_stats s ON s.listing_id = p_listing AND s.source = o.source::"ListingEventSource" AND s.day > v_today - v_days
           GROUP BY o.source, o.ord) x;

  SELECT coalesce(sum(s.impressions), 0) AS impressions, coalesce(sum(s.views), 0) AS views, coalesce(sum(s.favorites), 0) AS favorites,
         coalesce(sum(s.reveals + s.conversations), 0) AS contacts
    INTO v_mine FROM public.listing_daily_stats s WHERE s.listing_id = p_listing AND s.day > v_today - v_days;

  SELECT count(*) AS sample,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY q.impressions) AS impressions,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY q.views) AS views,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY q.favorites) AS favorites,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY q.contacts) AS contacts
    INTO v_peers
    FROM (SELECT l2.id, coalesce(sum(s.impressions), 0) AS impressions, coalesce(sum(s.views), 0) AS views, coalesce(sum(s.favorites), 0) AS favorites,
                 coalesce(sum(s.reveals + s.conversations), 0) AS contacts
            FROM public.listings l2 JOIN public.sub_cities sc2 ON sc2.id = l2.sub_city_id
            LEFT JOIN public.listing_daily_stats s ON s.listing_id = l2.id AND s.day > v_today - v_days
           WHERE l2.id <> p_listing AND l2.property_type = v_l.property_type AND l2.purpose = v_l.purpose AND sc2.city_id = v_l.city_id
             AND public.listing_is_discoverable(l2.status, l2.deleted_at)
           GROUP BY l2.id) q;
  IF v_peers.sample >= 5 THEN
    v_bench := jsonb_build_object('sample', v_peers.sample,
      'median', jsonb_build_object('impressions', round(v_peers.impressions::numeric, 1), 'views', round(v_peers.views::numeric, 1),
                                   'favorites', round(v_peers.favorites::numeric, 1), 'contacts', round(v_peers.contacts::numeric, 1)),
      'mine', jsonb_build_object('impressions', v_mine.impressions, 'views', v_mine.views, 'favorites', v_mine.favorites, 'contacts', v_mine.contacts));
  END IF;

  RETURN jsonb_build_object('listing_id', p_listing, 'days', v_days, 'series', v_series, 'sources', v_src, 'benchmark', v_bench);
END
$$;


--
-- Name: _listing_contact_channels(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._listing_contact_channels(p_listing uuid) RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT coalesce((
    SELECT public._effective_contact_channels(p.contact_channels, p.phone_number, p.telegram_username)
      FROM public.listings l
      JOIN public.profiles p ON p.id = l.owner_id
     WHERE l.id = p_listing
       AND public.listing_is_discoverable(l.status, l.deleted_at)
       AND p.role = 'user' AND p.status = 'active' AND p.deleted_at IS NULL), ARRAY[]::text[])
$$;


--
-- Name: listings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    title text NOT NULL,
    description text,
    price numeric(15,2) NOT NULL,
    property_type public."PropertyType" NOT NULL,
    purpose public."ListingPurpose" NOT NULL,
    sub_city_id uuid NOT NULL,
    activated_at timestamp(6) with time zone,
    expires_at timestamp(6) with time zone,
    last_renewed_at timestamp(6) with time zone,
    lat numeric(10,7),
    lng numeric(10,7),
    deleted_at timestamp(6) with time zone,
    archived_at timestamp(6) with time zone,
    owner_id uuid NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL,
    is_negotiable boolean DEFAULT false NOT NULL,
    show_map boolean DEFAULT false NOT NULL,
    rejection_reason text,
    construction_status public."ConstructionStatus" DEFAULT 'ready_to_move'::public."ConstructionStatus" NOT NULL,
    status public."ListingStatus" DEFAULT 'draft'::public."ListingStatus" NOT NULL,
    published_at timestamp with time zone,
    ranked_at timestamp with time zone,
    neighborhood text,
    agent_display_name text,
    category public."ListingCategory" GENERATED ALWAYS AS (
CASE
    WHEN (property_type = ANY (ARRAY['house'::public."PropertyType", 'apartment'::public."PropertyType", 'condo'::public."PropertyType"])) THEN 'residential'::public."ListingCategory"
    WHEN (property_type = 'commercial'::public."PropertyType") THEN 'commercial'::public."ListingCategory"
    ELSE 'land'::public."ListingCategory"
END) STORED,
    reviewed_hash text,
    review_queued_at timestamp with time zone,
    available_from date,
    expiry_reminded_7d_for timestamp with time zone,
    expiry_reminded_1d_for timestamp with time zone,
    quality_score smallint DEFAULT 0 NOT NULL,
    closed_at timestamp with time zone,
    approved_media_ids uuid[] DEFAULT ARRAY[]::uuid[] NOT NULL,
    CONSTRAINT ck_listings_quality_score CHECK (((quality_score >= 0) AND (quality_score <= 100))),
    CONSTRAINT listings_price_nonnegative CHECK ((price >= (0)::numeric))
);


--
-- Name: _listing_content_hash(public.listings); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._listing_content_hash(l public.listings) RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  SELECT md5(concat_ws('|', l.title, coalesce(l.description, ''), l.property_type::text, l.purpose::text, l.sub_city_id::text,
                       coalesce(l.neighborhood, ''), coalesce(l.lat::text, ''), coalesce(l.lng::text, '')))
$$;


--
-- Name: _listing_events_default_rows(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._listing_events_default_rows() RETURNS bigint
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT count(*) FROM public.listing_events_default
$$;


--
-- Name: _listing_lister(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._listing_lister(p_listing uuid) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT l.owner_id FROM public.listings l
   WHERE l.id = p_listing AND (public.listing_is_discoverable(l.status, l.deleted_at) OR l.owner_id = auth.uid())
$$;


--
-- Name: _listing_quality_score(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._listing_quality_score(p_listing uuid) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT least((SELECT count(*) FROM public.listing_media m WHERE m.listing_id = l.id AND m.media_type::text = 'image'), 10)::integer * 4
         + least(char_length(coalesce(l.description, '')) / 50, 20)
         + CASE WHEN cardinality(array_remove(public._profile_trust_badges(l.owner_id), 'phone_verified')) > 0 THEN 40 ELSE 0 END
    FROM public.listings l WHERE l.id = p_listing
$$;


--
-- Name: _log_listing_event(uuid, public."ListingEventKind", uuid, public."ListingEventSource", uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._log_listing_event(p_listing uuid, p_kind public."ListingEventKind", p_actor uuid DEFAULT NULL::uuid, p_source public."ListingEventSource" DEFAULT 'organic'::public."ListingEventSource", p_session uuid DEFAULT NULL::uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  INSERT INTO public.listing_events (listing_id, kind, source, actor_id, session_id) VALUES (p_listing, p_kind, p_source, p_actor, p_session);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'listing_events: %', SQLERRM;
END
$$;


--
-- Name: _make_listing_event_partition(date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._make_listing_event_partition(p_month date) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
DECLARE
  v_m     date := date_trunc('month', p_month)::date;
  v_name  text := format('listing_events_y%sm%s', to_char(v_m, 'YYYY'), to_char(v_m, 'MM'));
  v_lo    timestamptz := v_m::timestamp AT TIME ZONE 'UTC';
  v_hi    timestamptz := (v_m + interval '1 month')::timestamp AT TIME ZONE 'UTC';
  v_moved bigint;
BEGIN
  IF to_regclass('public.' || v_name) IS NOT NULL THEN
    RETURN 0;
  END IF;
  IF EXISTS (SELECT 1 FROM public.listing_events_default WHERE at >= v_lo AND at < v_hi) THEN
    EXECUTE format('CREATE TABLE public.%I (LIKE public.listing_events INCLUDING DEFAULTS INCLUDING CONSTRAINTS)', v_name);
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (at >= %L AND at < %L)', v_name, v_name || '_bounds', v_lo, v_hi);
    EXECUTE format('INSERT INTO public.%I SELECT * FROM public.listing_events_default WHERE at >= $1 AND at < $2', v_name) USING v_lo, v_hi;
    GET DIAGNOSTICS v_moved = ROW_COUNT;
    PERFORM set_config('gezalink.partition_maintenance', 'on', true);
    DELETE FROM public.listing_events_default WHERE at >= v_lo AND at < v_hi;
    PERFORM set_config('gezalink.partition_maintenance', 'off', true);
    -- the CHECK lets ATTACH skip its scan of the new table; the indexes and the row triggers are added to it by ATTACH
    EXECUTE format('ALTER TABLE public.listing_events ATTACH PARTITION public.%I FOR VALUES FROM (%L) TO (%L)', v_name, v_lo, v_hi);
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', v_name, v_name || '_bounds');
    RAISE WARNING 'listing_events: moved % rows of % out of the default partition', v_moved, v_name;
  ELSE
    EXECUTE format('CREATE TABLE public.%I PARTITION OF public.listing_events FOR VALUES FROM (%L) TO (%L)', v_name, v_lo, v_hi);
  END IF;
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_name);
  EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_name);
  EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', v_name);
  RETURN 1;
END
$_$;


--
-- Name: _mark_conversation_read(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._mark_conversation_read(p_conv uuid, p_upto uuid DEFAULT NULL::uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid     uuid := public._chat_uid();
  v_target  record;
  v_current bigint;
  v_last    uuid;
BEGIN
  PERFORM public._chat_conversation(p_conv, v_uid);
  IF p_upto IS NULL THEN
    SELECT m.id, m.seq INTO v_target FROM public.messages m WHERE m.conversation_id = p_conv ORDER BY m.seq DESC LIMIT 1;
  ELSE
    SELECT m.id, m.seq INTO v_target FROM public.messages m WHERE m.conversation_id = p_conv AND m.id = p_upto;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'message_not_found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  SELECT p.last_read_message_id INTO v_last FROM public.conversation_participants p WHERE p.conversation_id = p_conv AND p.profile_id = v_uid;
  IF v_target.id IS NULL THEN
    RETURN v_last;
  END IF;
  SELECT m.seq INTO v_current FROM public.messages m WHERE m.id = v_last;
  IF v_current IS NULL OR v_target.seq > v_current THEN
    UPDATE public.conversation_participants SET last_read_message_id = v_target.id WHERE conversation_id = p_conv AND profile_id = v_uid;
    RETURN v_target.id;
  END IF;
  RETURN v_last;
END
$$;


--
-- Name: _mark_digest_sent(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._mark_digest_sent(p_items jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_n integer;
BEGIN
  UPDATE public.conversation_participants p
     SET digest_through_seq = greatest(p.digest_through_seq, i.through_seq)
    FROM jsonb_to_recordset(p_items) AS i(conversation_id uuid, profile_id uuid, through_seq bigint)
   WHERE p.conversation_id = i.conversation_id AND p.profile_id = i.profile_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;


--
-- Name: _mark_subscription_renewal(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._mark_subscription_renewal(p_sub uuid, p_window text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  s public.subscriptions%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.subscriptions WHERE id = p_sub FOR UPDATE;
  IF NOT FOUND OR p_window NOT IN ('7d', '1d') THEN RETURN false; END IF;
  IF p_window = '7d' THEN
    UPDATE public.subscriptions SET renewal_notified_7d_for = s.current_period_end WHERE id = p_sub;
  ELSE
    UPDATE public.subscriptions SET renewal_notified_7d_for = s.current_period_end, renewal_notified_1d_for = s.current_period_end WHERE id = p_sub;
  END IF;
  PERFORM public._sub_notice(s.user_id, 'subscription.renewal_due', p_sub,
                             jsonb_build_object('days', CASE p_window WHEN '7d' THEN 7 ELSE 1 END));
  RETURN true;
END
$$;


--
-- Name: _message_edit_window(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._message_edit_window() RETURNS interval
    LANGUAGE sql IMMUTABLE
    AS $$ SELECT interval '5 minutes' $$;


--
-- Name: _message_keys_ok(uuid, text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._message_keys_ok(p_conversation uuid, p_keys text[]) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM unnest(p_keys) AS k
     WHERE k NOT LIKE 'messages/' || p_conversation::text || '/%' OR k LIKE '%..%' OR char_length(k) > 200)
$$;


--
-- Name: _message_push_claim(uuid, uuid, interval); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._message_push_claim(p_conv uuid, p_recipient uuid, p_window interval DEFAULT '00:02:00'::interval) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_n integer;
BEGIN
  UPDATE public.conversation_participants p SET last_push_at = clock_timestamp()
   WHERE p.conversation_id = p_conv AND p.profile_id = p_recipient AND NOT p.muted
     AND (p.last_push_at IS NULL OR p.last_push_at < clock_timestamp() - p_window);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n > 0;
END
$$;


--
-- Name: _messages_due_for_purge(interval, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._messages_due_for_purge(p_after interval DEFAULT '90 days'::interval, p_limit integer DEFAULT 200) RETURNS TABLE(message_id uuid, attachment_keys text[])
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT m.id, m.attachment_keys
    FROM public.messages m JOIN public.profiles p ON p.id = m.sender_id
   WHERE m.deleted_at < clock_timestamp() - p_after AND (p.status = 'deleted' OR p.deleted_at IS NOT NULL)
   ORDER BY m.deleted_at
   LIMIT least(greatest(coalesce(p_limit, 200), 1), 1000)
$$;


--
-- Name: _mint_order_entitlements(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._mint_order_entitlements(p_order uuid, p_actor uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  n integer;
BEGIN
  WITH lines AS (
    SELECT oi.id AS item_id, o.user_id, oi.quantity, cp.kind AS product_kind, cp.category, cp.purpose, cp.duration_days, cp.pack_size,
           CASE cp.kind WHEN 'posting_fee' THEN 'listing_slot' WHEN 'boost_premium' THEN 'boost_premium'
                        WHEN 'boost_featured' THEN 'boost_featured' WHEN 'boost_refresh' THEN 'refresh' END AS ent_kind,
           CASE cp.kind WHEN 'boost_refresh' THEN oi.quantity * coalesce(cp.pack_size, 1) ELSE oi.quantity END AS units
      FROM public.order_items oi
      JOIN public.orders o ON o.id = oi.order_id
      JOIN public.catalog_prices pr ON pr.id = oi.price_id
      JOIN public.catalog_products cp ON cp.id = pr.product_id
     WHERE oi.order_id = p_order AND cp.kind IN ('posting_fee', 'boost_premium', 'boost_featured', 'boost_refresh')
  ), ins AS (
    INSERT INTO public.entitlements (user_id, kind, category, purpose, duration_days, source, source_order_item_id, source_ordinal)
    SELECT l.user_id, l.ent_kind::"EntitlementKind",
           CASE WHEN l.ent_kind = 'listing_slot' THEN l.category END,
           CASE WHEN l.ent_kind = 'listing_slot' THEN l.purpose END,
           CASE WHEN l.ent_kind = 'refresh' THEN NULL ELSE l.duration_days END,
           'order', l.item_id, g
      FROM lines l CROSS JOIN LATERAL generate_series(1, l.units) AS g
    ON CONFLICT (source_order_item_id, source_ordinal) DO NOTHING
    RETURNING id
  ), logged AS (
    INSERT INTO public.entitlement_ledger (entitlement_id, event, actor_id, note)
    SELECT i.id, 'granted', p_actor, 'order ' || (SELECT o.reference FROM public.orders o WHERE o.id = p_order) FROM ins i
    RETURNING 1
  )
  SELECT count(*)::integer INTO n FROM ins;
  RETURN n;
END
$$;


--
-- Name: _moderation_read_conversation(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._moderation_read_conversation(p_conv uuid, p_limit integer DEFAULT 200) RETURNS TABLE(message_id uuid, seq bigint, sender_id uuid, kind text, body text, attachment_keys text[], system_code text, created_at timestamp with time zone, deleted boolean, reported boolean)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_staff uuid := public._require_staff(ARRAY['moderator', 'admin']);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.message_reports r WHERE r.conversation_id = p_conv AND r.status = 'open') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, note)
  VALUES ('conversation_read_by_staff', 'conversation', p_conv, v_staff, 'open report');
  RETURN QUERY
    SELECT m.id, m.seq, m.sender_id, m.kind::text,
           coalesce(m.body, rep.body_snapshot),
           CASE WHEN cardinality(m.attachment_keys) > 0 THEN m.attachment_keys ELSE coalesce(rep.attachment_keys_snapshot, '{}') END,
           m.system_code, m.created_at, m.deleted_at IS NOT NULL, rep.message_id IS NOT NULL
      FROM public.messages m
      LEFT JOIN LATERAL (SELECT r.message_id, r.body_snapshot, r.attachment_keys_snapshot FROM public.message_reports r
                          WHERE r.message_id = m.id AND r.status = 'open' ORDER BY r.created_at LIMIT 1) rep ON true
     WHERE m.conversation_id = p_conv
     ORDER BY m.seq DESC
     LIMIT least(greatest(coalesce(p_limit, 200), 1), 500);
END
$$;


--
-- Name: _moderation_reported_conversations(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._moderation_reported_conversations(p_limit integer DEFAULT 50) RETURNS TABLE(conversation_id uuid, listing_id uuid, listing_title text, open_reports integer, first_reported_at timestamp with time zone, last_reported_at timestamp with time zone, reasons text[])
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['moderator', 'admin']);
  RETURN QUERY
    SELECT r.conversation_id, l.id, l.title, count(*)::integer, min(r.created_at), max(r.created_at),
           ARRAY(SELECT DISTINCT r2.reason FROM public.message_reports r2 WHERE r2.conversation_id = r.conversation_id AND r2.status = 'open' ORDER BY 1)
      FROM public.message_reports r
      JOIN public.conversations c ON c.id = r.conversation_id
      JOIN public.listings l ON l.id = c.listing_id
     WHERE r.status = 'open'
     GROUP BY r.conversation_id, l.id, l.title
     ORDER BY min(r.created_at)
     LIMIT least(greatest(coalesce(p_limit, 50), 1), 200);
END
$$;


--
-- Name: _move_listing(uuid, public."ListingStatus", public."ListingStatus", timestamp with time zone, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._move_listing(p_id uuid, p_to public."ListingStatus", p_from public."ListingStatus" DEFAULT NULL::public."ListingStatus", p_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_reason text DEFAULT NULL::text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_cur   public."ListingStatus";
  v_owner uuid;
  v_live  boolean;
  v_role  text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT l.status, l.owner_id INTO v_cur, v_owner FROM public.listings l WHERE l.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;
  -- Who may take which edge (spec §1, "Actor"). The matrix in TypeScript is the authority; this is the second wall, so that a
  -- lister cannot approve, reject or remove their own listing even with a SQL foothold. Admin and moderator take every edge;
  -- the lister takes their own listing's edges except those three; finance takes only the one a payment confirmation drives.
  v_role := coalesce(public.current_profile_role(), '');
  IF v_role NOT IN ('admin', 'moderator') THEN
    IF v_role = 'finance' THEN
      IF NOT (v_cur = 'pending_payment' AND p_to = 'pending_review') THEN RAISE EXCEPTION 'forbidden'; END IF;
    ELSIF v_owner <> v_uid
          OR p_to IN ('removed', 'rejected')
          OR (p_to = 'active' AND v_cur = 'pending_review') THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
  END IF;
  IF v_cur IS NOT DISTINCT FROM p_to OR (p_from IS NOT NULL AND v_cur IS DISTINCT FROM p_from) THEN
    RETURN false;
  END IF;

  v_live := p_to = 'active' AND v_cur IN ('pending_review', 'expired');

  PERFORM set_config('gezalink.transition', 'listing', true);
  UPDATE public.listings SET
    status           = p_to,
    published_at     = CASE WHEN v_live THEN coalesce(published_at, now()) ELSE published_at END,
    ranked_at        = CASE WHEN v_live THEN now() ELSE ranked_at END,
    activated_at     = CASE WHEN v_live THEN now() ELSE activated_at END,
    expires_at       = CASE WHEN v_live THEN coalesce(p_expires_at, expires_at) ELSE expires_at END,
    last_renewed_at  = CASE WHEN v_live AND v_cur = 'expired' THEN now() ELSE last_renewed_at END,
    rejection_reason = CASE WHEN p_to IN ('rejected', 'removed') THEN p_reason
                            WHEN v_cur = 'rejected' THEN NULL
                            ELSE rejection_reason END,
    archived_at      = CASE WHEN p_to = 'archived' THEN now() ELSE archived_at END,
    deleted_at       = CASE WHEN p_to = 'archived' THEN coalesce(deleted_at, now()) ELSE deleted_at END,
    updated_at       = now()
  WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);

  -- approval is the moment the content became the reviewed content
  IF v_live AND v_cur = 'pending_review' THEN
    UPDATE public.listings l SET reviewed_hash = public._listing_content_hash(l) WHERE l.id = p_id;
  END IF;

  IF p_to IN ('rejected', 'removed') OR (p_to = 'active' AND v_cur = 'pending_review') THEN
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
    VALUES (
      CASE p_to WHEN 'active' THEN 'listing_approved' WHEN 'rejected' THEN 'listing_rejected' ELSE 'listing_removed' END,
      'listing', p_id, v_uid,
      jsonb_build_object('status', v_cur), jsonb_build_object('status', p_to), p_reason);
  END IF;
  RETURN true;
END
$$;


--
-- Name: _move_order(uuid, public."OrderStatus", text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._move_order(p_id uuid, p_to public."OrderStatus", p_reason_code text DEFAULT NULL::text, p_note text DEFAULT NULL::text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_row    public.orders%ROWTYPE;
  v_from   public."OrderStatus";
  v_staff  boolean;
  v_status text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT * INTO v_row FROM public.orders o WHERE o.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_to IN ('confirmed', 'rejected', 'refunded') THEN
    -- the staff edges: not the buyer, and never the buyer's own order (separation of duties, spec §2, both walls)
    SELECT (p.role::text = ANY (ARRAY['admin', 'finance'])), p.status::text INTO v_staff, v_status
      FROM public.profiles p WHERE p.id = v_uid AND p.deleted_at IS NULL;
    IF NOT coalesce(v_staff, false) THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
    IF v_status <> 'active' THEN
      RAISE EXCEPTION 'account_suspended';
    END IF;
    IF v_row.user_id = v_uid THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
    v_from := CASE p_to WHEN 'confirmed' THEN 'payment_submitted' WHEN 'rejected' THEN 'payment_submitted' WHEN 'refunded' THEN 'confirmed' END;
    IF p_to = 'rejected' AND (p_reason_code IS NULL OR btrim(p_reason_code) = '') THEN
      RAISE EXCEPTION 'reason_required';
    END IF;
  ELSIF p_to IN ('payment_submitted', 'cancelled') THEN
    -- the buyer's own edges
    IF v_row.user_id <> v_uid THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
    v_from := CASE WHEN p_to = 'cancelled' THEN 'awaiting_payment'
                   WHEN v_row.status = 'rejected' THEN 'rejected' ELSE 'awaiting_payment' END;
  ELSE
    RAISE EXCEPTION 'invalid_status';
  END IF;

  IF v_row.status IS DISTINCT FROM v_from THEN
    RAISE EXCEPTION 'illegal_transition' USING ERRCODE = 'P0001',
      DETAIL = format('order %s: %s -> %s', p_id, v_row.status, p_to);
  END IF;

  PERFORM set_config('gezalink.transition', 'order', true);
  UPDATE public.orders SET
    status           = p_to,
    confirmed_at     = CASE WHEN p_to = 'confirmed' THEN now() ELSE confirmed_at END,
    confirmed_by     = CASE WHEN p_to = 'confirmed' THEN v_uid ELSE confirmed_by END,
    rejected_at      = CASE WHEN p_to = 'rejected' THEN now() ELSE rejected_at END,
    rejection_reason = CASE WHEN p_to = 'rejected' THEN p_reason_code ELSE rejection_reason END,
    cancelled_at     = CASE WHEN p_to = 'cancelled' THEN now() ELSE cancelled_at END,
    refunded_at      = CASE WHEN p_to = 'refunded' THEN now() ELSE refunded_at END
  WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);

  IF p_to IN ('confirmed', 'rejected') THEN
    UPDATE public.payments SET status = CASE p_to WHEN 'confirmed' THEN 'succeeded'::"PaymentStatus" ELSE 'failed'::"PaymentStatus" END
     WHERE id = (SELECT pay.id FROM public.payments pay WHERE pay.order_id = p_id AND pay.status = 'pending'
                  ORDER BY pay.created_at DESC LIMIT 1);
  ELSIF p_to = 'refunded' THEN
    INSERT INTO public.payments (order_id, provider, amount, status, provider_ref)
    VALUES (p_id, v_row.provider, -v_row.total, 'refunded', p_note);
    -- S4.3: unspent stock goes back; what a listing already used stays used
    PERFORM public._revoke_order_entitlements(p_id, v_uid);
    -- S4.7: the invoice stays (its number is spent); it is marked so nobody reads it as money still held
    UPDATE public.invoices SET refunded_at = now() WHERE order_id = p_id AND refunded_at IS NULL;
  END IF;

  -- S4.3: the order's stock is minted here, in the transaction of the status move. A second confirm never gets this far
  -- (illegal_transition above), and UNIQUE (source_order_item_id, source_ordinal) makes a repeat a no-op row by row.
  IF p_to = 'confirmed' THEN
    PERFORM public._mint_order_entitlements(p_id, v_uid);
    -- S4.4: and the listing that was waiting for it gets its slot and goes to review
    PERFORM public._attach_order_listings(p_id, v_uid);
    -- S4.7: and the invoice, numbered in this same transaction, so a rolled-back confirmation leaves no gap in the sequence
    PERFORM public._issue_invoice(p_id, v_uid);
  END IF;

  -- S4.4: the buyer withdrew the order, so the listing that was waiting on it is a draft again
  IF p_to = 'cancelled' THEN
    PERFORM set_config('gezalink.transition', 'listing', true);
    UPDATE public.listings l SET status = 'draft', updated_at = now()
     WHERE l.status = 'pending_payment' AND l.deleted_at IS NULL
       AND l.id IN (SELECT oi.target_listing_id FROM public.order_items oi
                     WHERE oi.order_id = p_id AND oi.product_kind = 'posting_fee' AND oi.target_listing_id IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM public.order_items o2 JOIN public.orders od ON od.id = o2.order_id
                        WHERE o2.target_listing_id = l.id AND o2.product_kind = 'posting_fee' AND od.id <> p_id
                          AND od.status IN ('awaiting_payment', 'payment_submitted'));
    PERFORM set_config('gezalink.transition', '', true);
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('order_' || p_to::text, 'order', p_id, v_uid, jsonb_build_object('status', v_from),
          jsonb_build_object('status', p_to, 'reference', v_row.reference, 'user_id', v_row.user_id, 'reason_code', p_reason_code),
          p_note);

  IF p_to IN ('confirmed', 'rejected', 'refunded') THEN
    INSERT INTO public.job_outbox (kind, payload)
    VALUES ('notification.send', jsonb_build_object(
      'key', 'order.' || p_to::text, 'recipient_id', v_row.user_id, 'entity_id', p_id,
      'vars', jsonb_build_object('reference', v_row.reference, 'reason_code', p_reason_code)));
  END IF;
  RETURN true;
END
$$;


--
-- Name: _move_revision(uuid, public."ListingRevisionStatus", public."ListingRevisionStatus", text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._move_revision(p_id uuid, p_to public."ListingRevisionStatus", p_from public."ListingRevisionStatus" DEFAULT NULL::public."ListingRevisionStatus", p_reason_code text DEFAULT NULL::text, p_note text DEFAULT NULL::text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_cur   public."ListingRevisionStatus";
  v_owner uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT r.status, l.owner_id INTO v_cur, v_owner
    FROM public.listing_revisions r JOIN public.listings l ON l.id = r.listing_id
   WHERE r.id = p_id FOR UPDATE OF r;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'revision_not_found' USING ERRCODE = 'P0002';
  END IF;
  -- the lister may take their own edit back; applying or rejecting it is the moderator's (spec §1)
  IF coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator')
     AND (v_owner <> v_uid OR p_to <> 'withdrawn') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_cur IS NOT DISTINCT FROM p_to OR (p_from IS NOT NULL AND v_cur IS DISTINCT FROM p_from) THEN
    RETURN false;
  END IF;
  PERFORM set_config('gezalink.transition', 'listing_revision', true);
  UPDATE public.listing_revisions
     SET status = p_to,
         reviewed_by = CASE WHEN p_to IN ('applied', 'rejected') THEN v_uid ELSE reviewed_by END,
         reviewed_at = CASE WHEN p_to IN ('applied', 'rejected') THEN now() ELSE reviewed_at END,
         reason_code = p_reason_code,
         note = p_note,
         updated_at = now()
   WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN true;
END
$$;


--
-- Name: _move_verification(uuid, public."VerificationStatus", text, text, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._move_verification(p_id uuid, p_to public."VerificationStatus", p_reason_code text DEFAULT NULL::text, p_note text DEFAULT NULL::text, p_expires_on date DEFAULT NULL::date) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid     uuid;
  v_row     public.verifications%ROWTYPE;
  v_from    public."VerificationStatus";
  v_note    text := nullif(btrim(coalesce(p_note, '')), '');
  v_expires date;
BEGIN
  v_uid := public._require_staff(ARRAY['admin', 'moderator']);
  SELECT * INTO v_row FROM public.verifications v WHERE v.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'verification_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_row.profile_id = v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  v_from := CASE p_to WHEN 'approved' THEN 'submitted' WHEN 'rejected' THEN 'submitted' WHEN 'revoked' THEN 'approved' END;
  -- phone rows move only through `_record_phone_verification`; a moderator reviews documents.
  IF v_from IS NULL OR v_row.status IS DISTINCT FROM v_from OR v_row.kind = 'phone' THEN
    RAISE EXCEPTION 'invalid_status';
  END IF;
  IF p_to IN ('rejected', 'revoked') THEN
    IF p_reason_code IS NULL OR btrim(p_reason_code) = '' THEN
      RAISE EXCEPTION 'reason_required';
    END IF;
    IF p_reason_code = 'other' AND v_note IS NULL THEN
      RAISE EXCEPTION 'note_required';
    END IF;
  END IF;
  IF p_to = 'approved' THEN
    v_expires := coalesce(p_expires_on, v_row.expires_on);
    IF v_row.kind = 'business_license' AND v_expires IS NULL THEN
      RAISE EXCEPTION 'expiry_required';
    END IF;
    IF v_expires IS NOT NULL AND v_expires < current_date THEN
      RAISE EXCEPTION 'invalid_expiry';
    END IF;
  END IF;

  PERFORM set_config('gezalink.transition', 'verification', true);
  UPDATE public.verifications SET
    status      = p_to,
    reviewed_by = CASE WHEN p_to IN ('approved', 'rejected') THEN v_uid ELSE reviewed_by END,
    reviewed_at = CASE WHEN p_to IN ('approved', 'rejected') THEN now() ELSE reviewed_at END,
    revoked_by  = CASE WHEN p_to = 'revoked' THEN v_uid ELSE revoked_by END,
    revoked_at  = CASE WHEN p_to = 'revoked' THEN now() ELSE revoked_at END,
    reason_code = CASE WHEN p_to = 'approved' THEN NULL ELSE p_reason_code END,
    note        = v_note,
    expires_on  = CASE WHEN p_to = 'approved' THEN v_expires ELSE expires_on END,
    updated_at  = now()
  WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('verification_' || p_to::text, 'verification', p_id, v_uid,
          jsonb_build_object('status', v_from),
          jsonb_build_object('status', p_to, 'kind', v_row.kind, 'profile_id', v_row.profile_id, 'reason_code', p_reason_code),
          v_note);

  INSERT INTO public.job_outbox (kind, payload)
  VALUES ('notification.send', jsonb_build_object(
    'key', 'verification.' || p_to::text, 'recipient_id', v_row.profile_id, 'entity_id', p_id,
    'vars', jsonb_build_object('kind', v_row.kind, 'reason_code', p_reason_code, 'note', v_note)));
  RETURN true;
END
$$;


--
-- Name: _my_blocked_users(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._my_blocked_users() RETURNS TABLE(profile_id uuid, name text, avatar text, blocked_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  RETURN QUERY
    SELECT b.blocked_id, coalesce(ag.business_name, p.full_name), coalesce(ag.logo_key, p.avatar_url), b.created_at
      FROM public.user_blocks b
      JOIN public.profiles p ON p.id = b.blocked_id
      LEFT JOIN public.agency_profiles ag ON ag.profile_id = p.id
     WHERE b.blocker_id = v_uid
     ORDER BY b.created_at DESC;
END
$$;


--
-- Name: _my_contact_preferences(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._my_contact_preferences() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := public._chat_uid();
  v     record;
BEGIN
  SELECT p.contact_channels, p.telegram_username INTO v FROM public.profiles p WHERE p.id = v_uid;
  RETURN jsonb_build_object(
    'channels', to_jsonb(v.contact_channels),
    'telegram_username', v.telegram_username,
    'phone_verified', public._has_verified_phone(v_uid));
END
$$;


--
-- Name: _my_conversation(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._my_conversation(p_conv uuid) RETURNS TABLE(conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text, listing_photo text, my_role text, status text, closed_reason text, counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[], last_message_at timestamp with time zone, last_message_kind text, last_message_body text, last_message_sender_id uuid, last_message_deleted boolean, unread_count integer, muted boolean, archived boolean, last_read_message_id uuid, counterpart_last_read_message_id uuid)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  RETURN QUERY SELECT * FROM public._chat_rows(v_uid, p_conv, NULL, NULL, NULL, 1);
END
$$;


--
-- Name: _my_inbox(text, text, integer, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._my_inbox(p_box text DEFAULT 'all'::text, p_q text DEFAULT NULL::text, p_limit integer DEFAULT 30, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS TABLE(conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text, listing_photo text, my_role text, status text, closed_reason text, counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[], last_message_at timestamp with time zone, last_message_kind text, last_message_body text, last_message_sender_id uuid, last_message_deleted boolean, unread_count integer, muted boolean, archived boolean, last_read_message_id uuid, counterpart_last_read_message_id uuid)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  IF p_box IS NOT NULL AND p_box NOT IN ('all', 'buying', 'listings', 'archived') THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  RETURN QUERY SELECT * FROM public._chat_rows(v_uid, NULL, p_box, nullif(btrim(coalesce(p_q, '')), ''), p_before, p_limit);
END
$$;


--
-- Name: _my_listing_stats(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._my_listing_stats(p_listing uuid DEFAULT NULL::uuid) RETURNS TABLE(listing_id uuid, title text, status text, lifetime jsonb, d7 jsonb, d30 jsonb, plan_analytics boolean)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_today date := (now() AT TIME ZONE 'Africa/Addis_Ababa')::date;
  v_plan  boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  v_plan := public._has_analytics_plan(v_uid);
  RETURN QUERY
  SELECT l.id, l.title, l.status::text,
         jsonb_build_object('impressions', coalesce(sum(s.impressions), 0), 'views', coalesce(sum(s.views), 0), 'favorites', coalesce(sum(s.favorites), 0),
                            'reveals', coalesce(sum(s.reveals), 0), 'conversations', coalesce(sum(s.conversations), 0),
                            'offers', coalesce(sum(s.offers), 0), 'viewings', coalesce(sum(s.viewings), 0)),
         jsonb_build_object('impressions', coalesce(sum(s.impressions) FILTER (WHERE s.day > v_today - 7), 0), 'views', coalesce(sum(s.views) FILTER (WHERE s.day > v_today - 7), 0),
                            'favorites', coalesce(sum(s.favorites) FILTER (WHERE s.day > v_today - 7), 0), 'reveals', coalesce(sum(s.reveals) FILTER (WHERE s.day > v_today - 7), 0),
                            'conversations', coalesce(sum(s.conversations) FILTER (WHERE s.day > v_today - 7), 0), 'offers', coalesce(sum(s.offers) FILTER (WHERE s.day > v_today - 7), 0),
                            'viewings', coalesce(sum(s.viewings) FILTER (WHERE s.day > v_today - 7), 0)),
         jsonb_build_object('impressions', coalesce(sum(s.impressions) FILTER (WHERE s.day > v_today - 30), 0), 'views', coalesce(sum(s.views) FILTER (WHERE s.day > v_today - 30), 0),
                            'favorites', coalesce(sum(s.favorites) FILTER (WHERE s.day > v_today - 30), 0), 'reveals', coalesce(sum(s.reveals) FILTER (WHERE s.day > v_today - 30), 0),
                            'conversations', coalesce(sum(s.conversations) FILTER (WHERE s.day > v_today - 30), 0), 'offers', coalesce(sum(s.offers) FILTER (WHERE s.day > v_today - 30), 0),
                            'viewings', coalesce(sum(s.viewings) FILTER (WHERE s.day > v_today - 30), 0)),
         v_plan
    FROM public.listings l
    LEFT JOIN public.listing_daily_stats s ON s.listing_id = l.id
   WHERE l.owner_id = v_uid AND l.deleted_at IS NULL AND (p_listing IS NULL OR l.id = p_listing)
   GROUP BY l.id, l.title, l.status, l.created_at
   ORDER BY l.created_at DESC, l.id;
END
$$;


--
-- Name: _my_notification_preferences(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._my_notification_preferences() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid    uuid := public._notification_caller(false);
  v_locale text;
BEGIN
  SELECT CASE WHEN p.notification_prefs ->> 'locale' = 'am' THEN 'am' ELSE 'en' END INTO v_locale FROM public.profiles p WHERE p.id = v_uid;
  RETURN jsonb_build_object(
    'locale', v_locale,
    'cells', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
               'category', c.category, 'channel', c.channel,
               'enabled', public._notification_allowed(v_uid, c.category, c.channel),
               'locked', c.category IN ('billing', 'security')) ORDER BY c.ord), '[]'::jsonb)
        FROM (VALUES
          (1, 'messages', 'push'), (2, 'messages', 'email'),
          (3, 'offers', 'push'),
          (4, 'viewings', 'in_app'), (5, 'viewings', 'push'),
          (6, 'listing_status', 'in_app'), (7, 'listing_status', 'push'), (8, 'listing_status', 'email'),
          (9, 'billing', 'in_app'), (10, 'billing', 'push'), (11, 'billing', 'email'),
          (12, 'security', 'in_app'), (13, 'security', 'push'), (14, 'security', 'email'),
          (15, 'saved_search_alerts', 'in_app'), (16, 'saved_search_alerts', 'push'),
          (17, 'marketing', 'email')) AS c(ord, category, channel)));
END
$$;


--
-- Name: _my_offer(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._my_offer(p_offer uuid) RETURNS TABLE(offer_id uuid, conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text, listing_photo text, my_role text, status text, amount numeric, asking_price numeric, purpose text, move_in_date date, lease_term_months integer, financing_note text, message text, counter_count integer, last_actor_id uuid, decline_reason text, expires_at timestamp with time zone, created_at timestamp with time zone, updated_at timestamp with time zone, counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[], my_counters integer, counter_cap integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  RETURN QUERY SELECT * FROM public._offer_rows(v_uid, ARRAY[p_offer], NULL, NULL, NULL, 1);
END
$$;


--
-- Name: _my_offers(text, text, integer, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._my_offers(p_box text DEFAULT 'made'::text, p_status text DEFAULT NULL::text, p_limit integer DEFAULT 30, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS TABLE(offer_id uuid, conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text, listing_photo text, my_role text, status text, amount numeric, asking_price numeric, purpose text, move_in_date date, lease_term_months integer, financing_note text, message text, counter_count integer, last_actor_id uuid, decline_reason text, expires_at timestamp with time zone, created_at timestamp with time zone, updated_at timestamp with time zone, counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[], my_counters integer, counter_cap integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  IF p_box NOT IN ('made', 'received') OR (p_status IS NOT NULL AND p_status NOT IN ('open', 'accepted', 'closed')) THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  RETURN QUERY SELECT * FROM public._offer_rows(v_uid, NULL, p_box, p_status, p_before, p_limit);
END
$$;


--
-- Name: _my_offers_by_ids(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._my_offers_by_ids(p_ids uuid[]) RETURNS TABLE(offer_id uuid, conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text, listing_photo text, my_role text, status text, amount numeric, asking_price numeric, purpose text, move_in_date date, lease_term_months integer, financing_note text, message text, counter_count integer, last_actor_id uuid, decline_reason text, expires_at timestamp with time zone, created_at timestamp with time zone, updated_at timestamp with time zone, counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[], my_counters integer, counter_cap integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  RETURN QUERY SELECT * FROM public._offer_rows(v_uid, coalesce(p_ids, '{}'), NULL, NULL, NULL, 100);
END
$$;


--
-- Name: _my_unread_count(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._my_unread_count() RETURNS integer
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_n   integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT coalesce(sum(r.unread_count), 0)::integer INTO v_n
    FROM public._chat_rows(v_uid, NULL, 'all', NULL, NULL, 100) r WHERE NOT r.muted;
  RETURN v_n;
END
$$;


--
-- Name: _my_viewing(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._my_viewing(p_viewing uuid) RETURNS TABLE(viewing_id uuid, conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text, listing_photo text, listing_area text, my_role text, status text, slots jsonb, proposed_by uuid, confirmed_start timestamp with time zone, confirmed_end timestamp with time zone, seeker_note text, meeting_note text, decline_reason text, cancel_reason text, cancelled_by uuid, confirmed_at timestamp with time zone, completed_at timestamp with time zone, created_at timestamp with time zone, updated_at timestamp with time zone, next_start timestamp with time zone, location_revealed boolean, pin_lat numeric, pin_lng numeric, counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[])
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  RETURN QUERY SELECT * FROM public._viewing_rows(v_uid, ARRAY[p_viewing], NULL, NULL, NULL, 1);
END
$$;


--
-- Name: _my_viewings(text, text, integer, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._my_viewings(p_box text DEFAULT 'made'::text, p_status text DEFAULT NULL::text, p_limit integer DEFAULT 30, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS TABLE(viewing_id uuid, conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text, listing_photo text, listing_area text, my_role text, status text, slots jsonb, proposed_by uuid, confirmed_start timestamp with time zone, confirmed_end timestamp with time zone, seeker_note text, meeting_note text, decline_reason text, cancel_reason text, cancelled_by uuid, confirmed_at timestamp with time zone, completed_at timestamp with time zone, created_at timestamp with time zone, updated_at timestamp with time zone, next_start timestamp with time zone, location_revealed boolean, pin_lat numeric, pin_lng numeric, counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[])
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  IF p_box NOT IN ('made', 'received') OR (p_status IS NOT NULL AND p_status NOT IN ('open', 'done', 'closed')) THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  RETURN QUERY SELECT * FROM public._viewing_rows(v_uid, NULL, p_box, p_status, p_before, p_limit);
END
$$;


--
-- Name: _my_viewings_by_ids(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._my_viewings_by_ids(p_ids uuid[]) RETURNS TABLE(viewing_id uuid, conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text, listing_photo text, listing_area text, my_role text, status text, slots jsonb, proposed_by uuid, confirmed_start timestamp with time zone, confirmed_end timestamp with time zone, seeker_note text, meeting_note text, decline_reason text, cancel_reason text, cancelled_by uuid, confirmed_at timestamp with time zone, completed_at timestamp with time zone, created_at timestamp with time zone, updated_at timestamp with time zone, next_start timestamp with time zone, location_revealed boolean, pin_lat numeric, pin_lng numeric, counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[])
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  RETURN QUERY SELECT * FROM public._viewing_rows(v_uid, coalesce(p_ids, '{}'), NULL, NULL, NULL, 100);
END
$$;


--
-- Name: _next_entitlement(uuid, public."EntitlementKind", public."ListingCategory", public."ListingPurpose"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._next_entitlement(p_user uuid, p_kind public."EntitlementKind", p_category public."ListingCategory", p_purpose public."ListingPurpose") RETURNS TABLE(entitlement_id uuid, source text, duration_days integer)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT e.id, e.source::text, e.duration_days
    FROM public.entitlements e
   WHERE e.user_id = p_user AND e.kind = p_kind AND e.status = 'available'
     AND (e.valid_until IS NULL OR e.valid_until > now())
     AND (p_kind <> 'listing_slot'
          OR ((e.category IS NULL OR e.category = p_category) AND (e.purpose IS NULL OR e.purpose = p_purpose)))
   ORDER BY e.valid_until NULLS LAST,
            CASE e.source WHEN 'credit' THEN 1 WHEN 'migration' THEN 2 WHEN 'grant' THEN 3 WHEN 'subscription' THEN 4 ELSE 5 END,
            e.created_at, e.id
   LIMIT 1
$$;


--
-- Name: _normalize_phone(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._normalize_phone(p_raw text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
DECLARE
  v     text;
  v_out text;
BEGIN
  IF p_raw IS NULL THEN
    RETURN NULL;
  END IF;
  v := regexp_replace(p_raw, '[ \t\n\r\f\v().-]', '', 'g');
  IF v = '' THEN
    RETURN NULL;
  END IF;

  IF left(v, 1) = '+' THEN
    v_out := v;
  ELSE
    IF left(v, 2) = '00' THEN
      v := substr(v, 3);
    END IF;
    IF left(v, 3) = '251' THEN
      v_out := '+' || v;
    ELSIF left(v, 1) = '0' THEN
      v_out := '+251' || substr(v, 2);
    ELSIF v ~ '^[79][0-9]{8}$' THEN
      v_out := '+251' || v;
    ELSE
      RETURN NULL;
    END IF;
  END IF;

  IF v_out ~ '^\+251[0-9]{9}$' THEN
    RETURN v_out;
  END IF;
  RETURN NULL;
END
$_$;


--
-- Name: _notification_allowed(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._notification_allowed(p_profile uuid, p_category text, p_channel text) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_enabled boolean;
BEGIN
  IF NOT public._notification_pair_ok(p_category, p_channel) THEN
    RETURN false;
  END IF;
  IF p_category IN ('billing', 'security') THEN
    RETURN true;
  END IF;
  SELECT np.enabled INTO v_enabled FROM public.notification_preferences np
   WHERE np.profile_id = p_profile AND np.category = p_category AND np.channel = p_channel;
  IF FOUND THEN
    RETURN v_enabled;
  END IF;
  RETURN p_category <> 'marketing';
END
$$;


--
-- Name: _notification_caller(boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._notification_caller(p_write boolean) RETURNS uuid
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
  v     record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT p.status::text AS status, p.deleted_at INTO v FROM public.profiles p WHERE p.id = v_uid;
  IF NOT FOUND OR v.deleted_at IS NOT NULL OR v.status = 'deleted' THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF p_write AND v.status <> 'active' THEN
    RAISE EXCEPTION 'account_suspended';
  END IF;
  RETURN v_uid;
END
$$;


--
-- Name: _notification_pair_ok(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._notification_pair_ok(p_category text, p_channel text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT (p_category, p_channel) IN (
    ('messages', 'push'), ('messages', 'email'),
    ('offers', 'push'),
    ('viewings', 'in_app'), ('viewings', 'push'),
    ('listing_status', 'in_app'), ('listing_status', 'push'), ('listing_status', 'email'),
    ('billing', 'in_app'), ('billing', 'push'), ('billing', 'email'),
    ('security', 'in_app'), ('security', 'push'), ('security', 'email'),
    ('saved_search_alerts', 'in_app'), ('saved_search_alerts', 'push'),
    ('marketing', 'email'))
$$;


--
-- Name: _offer_amount_ok(numeric, numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._offer_amount_ok(p_price numeric, p_amount numeric) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT p_amount IS NOT NULL AND p_price IS NOT NULL AND p_amount >= round(p_price * 0.5, 2) AND p_amount <= round(p_price * 1.2, 2)
$$;


--
-- Name: offers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.offers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    seeker_id uuid NOT NULL,
    lister_id uuid NOT NULL,
    status public."OfferStatus" DEFAULT 'pending'::public."OfferStatus" NOT NULL,
    amount numeric(15,2) NOT NULL,
    currency text DEFAULT 'ETB'::text NOT NULL,
    purpose public."ListingPurpose" NOT NULL,
    asking_price numeric(15,2) NOT NULL,
    move_in_date date,
    lease_term_months integer,
    financing_note text,
    message text,
    counter_count integer DEFAULT 0 NOT NULL,
    last_actor_id uuid NOT NULL,
    decline_reason text,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT offers_amount_positive CHECK (((amount > (0)::numeric) AND (asking_price > (0)::numeric))),
    CONSTRAINT offers_counter_count CHECK ((counter_count >= 0)),
    CONSTRAINT offers_currency CHECK ((currency = 'ETB'::text)),
    CONSTRAINT offers_decline_reason_length CHECK (((decline_reason IS NULL) OR (char_length(decline_reason) <= 300))),
    CONSTRAINT offers_financing_note_length CHECK (((financing_note IS NULL) OR (char_length(financing_note) <= 300))),
    CONSTRAINT offers_last_actor CHECK (((last_actor_id = seeker_id) OR (last_actor_id = lister_id))),
    CONSTRAINT offers_message_length CHECK (((message IS NULL) OR (char_length(message) <= 500))),
    CONSTRAINT offers_purpose_fields CHECK (
CASE purpose
    WHEN 'rent'::public."ListingPurpose" THEN ((move_in_date IS NOT NULL) AND ((lease_term_months >= 1) AND (lease_term_months <= 120)) AND (financing_note IS NULL))
    ELSE ((move_in_date IS NULL) AND (lease_term_months IS NULL))
END),
    CONSTRAINT offers_two_people CHECK ((seeker_id <> lister_id))
);


--
-- Name: _offer_for_update(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._offer_for_update(p_offer uuid, p_uid uuid) RETURNS public.offers
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v public.offers;
BEGIN
  SELECT o.* INTO v FROM public.offers o WHERE o.id = p_offer AND p_uid IN (o.seeker_id, o.lister_id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v;
END
$$;


--
-- Name: _offer_log(uuid, uuid, public."OfferEventKind", numeric, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._offer_log(p_offer uuid, p_actor uuid, p_event public."OfferEventKind", p_amount numeric DEFAULT NULL::numeric, p_note text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_o   public.offers;
  v_msg uuid;
  v_at  timestamptz := clock_timestamp();
BEGIN
  SELECT o.* INTO v_o FROM public.offers o WHERE o.id = p_offer;
  INSERT INTO public.offer_events (offer_id, actor_id, event, amount, note, at) VALUES (p_offer, p_actor, p_event, p_amount, p_note, v_at);
  INSERT INTO public.messages (conversation_id, sender_id, kind, ref_offer_id, system_vars, created_at)
  VALUES (v_o.conversation_id, p_actor, 'offer', p_offer,
          jsonb_strip_nulls(jsonb_build_object('event', p_event::text, 'amount', p_amount, 'note', p_note)), v_at)
  RETURNING id INTO v_msg;
  UPDATE public.conversations SET last_message_at = v_at, updated_at = v_at WHERE id = v_o.conversation_id;
  IF p_actor IS NOT NULL THEN
    UPDATE public.conversation_participants SET last_read_message_id = v_msg WHERE conversation_id = v_o.conversation_id AND profile_id = p_actor;
  END IF;
  UPDATE public.conversation_participants SET archived = false
   WHERE conversation_id = v_o.conversation_id AND profile_id IS DISTINCT FROM p_actor AND archived;
  INSERT INTO public.job_outbox (kind, payload)
  SELECT 'message.push', jsonb_build_object('conversation_id', v_o.conversation_id, 'message_id', v_msg, 'recipient_id', cp.profile_id, 'sender_id', p_actor)
    FROM public.conversation_participants cp
   WHERE cp.conversation_id = v_o.conversation_id AND cp.profile_id IS DISTINCT FROM p_actor;
  RETURN v_msg;
END
$$;


--
-- Name: _offer_response_interval(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._offer_response_interval() RETURNS interval
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$ SELECT make_interval(hours => public._cfg('offer_response_hours')::integer) $$;


--
-- Name: _offer_rows(uuid, uuid[], text, text, timestamp with time zone, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._offer_rows(p_uid uuid, p_offers uuid[], p_box text, p_status text, p_before timestamp with time zone, p_limit integer) RETURNS TABLE(offer_id uuid, conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text, listing_photo text, my_role text, status text, amount numeric, asking_price numeric, purpose text, move_in_date date, lease_term_months integer, financing_note text, message text, counter_count integer, last_actor_id uuid, decline_reason text, expires_at timestamp with time zone, created_at timestamp with time zone, updated_at timestamp with time zone, counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[], my_counters integer, counter_cap integer)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT o.id, o.conversation_id, l.id, l.title, l.price, l.purpose::text, l.status::text,
         (SELECT lm.storage_url FROM public.listing_media lm WHERE lm.listing_id = l.id AND lm.media_type = 'image' AND lm.status = 'ready' AND lm.pending_revision_id IS NULL
           ORDER BY lm.is_primary DESC, lm.sort_order, lm.id LIMIT 1),
         CASE WHEN o.seeker_id = p_uid THEN 'seeker' ELSE 'lister' END,
         o.status::text, o.amount, o.asking_price, o.purpose::text, o.move_in_date, o.lease_term_months, o.financing_note, o.message,
         o.counter_count, o.last_actor_id, o.decline_reason, o.expires_at, o.created_at, o.updated_at,
         cp.id, cpi.name, cpi.avatar, cpi.trust_badges, cpi.status_badges,
         (SELECT count(*)::integer FROM public.offer_events e WHERE e.offer_id = o.id AND e.actor_id = p_uid AND e.event = 'countered'),
         public._cfg('offer_counter_cap')::integer
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    CROSS JOIN LATERAL (SELECT CASE WHEN o.seeker_id = p_uid THEN o.lister_id ELSE o.seeker_id END AS id) cp
    CROSS JOIN LATERAL public._chat_counterpart(cp.id) cpi
   WHERE p_uid IN (o.seeker_id, o.lister_id)
     AND (p_offers IS NULL OR o.id = ANY (p_offers))
     AND (p_offers IS NOT NULL OR CASE p_box WHEN 'made' THEN o.seeker_id = p_uid WHEN 'received' THEN o.lister_id = p_uid ELSE true END)
     AND (p_offers IS NOT NULL OR CASE p_status
            WHEN 'open'     THEN o.status IN ('pending', 'countered')
            WHEN 'accepted' THEN o.status = 'accepted'
            WHEN 'closed'   THEN o.status IN ('declined', 'withdrawn', 'expired', 'rescinded')
            ELSE true END)
     AND (p_before IS NULL OR o.updated_at < p_before)
   ORDER BY o.updated_at DESC, o.id
   LIMIT least(greatest(coalesce(p_limit, 30), 1), 100)
$$;


--
-- Name: _offer_set_status(uuid, public."OfferStatus", text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._offer_set_status(p_id uuid, p_to public."OfferStatus", p_reason text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_prev text := coalesce(current_setting('gezalink.transition', true), '');
BEGIN
  PERFORM set_config('gezalink.transition', 'offer', true);
  UPDATE public.offers SET status = p_to, decline_reason = coalesce(p_reason, decline_reason), updated_at = clock_timestamp() WHERE id = p_id;
  PERFORM set_config('gezalink.transition', v_prev, true);
END
$$;


--
-- Name: _open_conversation(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._open_conversation(p_listing uuid) RETURNS TABLE(conversation_id uuid, created boolean)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid   uuid := public._chat_uid();
  v_l     record;
  v_id    uuid;
BEGIN
  SELECT l.id, l.owner_id, l.status, l.deleted_at INTO v_l FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_l.owner_id = v_uid THEN
    RAISE EXCEPTION 'cannot_message_own_listing';
  END IF;
  IF NOT public._has_verified_phone(v_uid) THEN
    RAISE EXCEPTION 'phone_not_verified';
  END IF;

  SELECT c.id INTO v_id FROM public.conversations c WHERE c.listing_id = p_listing AND c.seeker_id = v_uid;
  IF FOUND THEN
    RETURN QUERY SELECT v_id, false;
    RETURN;
  END IF;

  IF NOT public.listing_is_discoverable(v_l.status, v_l.deleted_at) THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;
  IF public._pair_blocked(v_uid, v_l.owner_id) THEN
    RAISE EXCEPTION 'conversation_blocked';
  END IF;
  -- the lister must be someone who can receive: not staff, not deleted
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_l.owner_id AND p.role = 'user' AND p.status <> 'deleted' AND p.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;

  INSERT INTO public.conversations (listing_id, seeker_id, lister_id) VALUES (p_listing, v_uid, v_l.owner_id)
  ON CONFLICT (listing_id, seeker_id) DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    -- a concurrent open of the same pair won the insert
    SELECT c.id INTO v_id FROM public.conversations c WHERE c.listing_id = p_listing AND c.seeker_id = v_uid;
    RETURN QUERY SELECT v_id, false;
    RETURN;
  END IF;
  INSERT INTO public.conversation_participants (conversation_id, profile_id) VALUES (v_id, v_uid), (v_id, v_l.owner_id);
  RETURN QUERY SELECT v_id, true;
END
$$;


--
-- Name: _orders_stamp(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._orders_stamp() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;


--
-- Name: _outbox_deferred_summary(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._outbox_deferred_summary(p_limit integer DEFAULT 200) RETURNS TABLE(id bigint, kind text, attempts integer, created_at timestamp with time zone, deferred_at timestamp with time zone, last_error text, total bigint)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  RETURN QUERY
  SELECT o.id, o.kind, o.attempts, o.created_at, o.deferred_at,
         left(regexp_replace(coalesce(o.last_error, ''), '\s+', ' ', 'g'), 300),
         count(*) OVER ()
    FROM public.job_outbox o
   WHERE o.deferred_at IS NOT NULL AND o.done_at IS NULL
   ORDER BY o.deferred_at, o.id
   LIMIT greatest(least(coalesce(p_limit, 200), 500), 1);
END
$$;


--
-- Name: _outbox_replay(bigint[], text, text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._outbox_replay(p_ids bigint[], p_action text, p_replayable_kinds text[] DEFAULT NULL::text[]) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := public._require_staff(ARRAY['admin']);
  r record;
  n integer := 0;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('replay', 'discard') THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001', DETAIL = 'action';
  END IF;
  IF p_ids IS NULL OR cardinality(p_ids) = 0 OR cardinality(p_ids) > 100 THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001', DETAIL = 'ids';
  END IF;

  FOR r IN
    SELECT o.id, o.kind, o.attempts, left(regexp_replace(coalesce(o.last_error, ''), '\s+', ' ', 'g'), 300) AS last_error
      FROM public.job_outbox o
     WHERE o.id = ANY (p_ids) AND o.deferred_at IS NOT NULL AND o.done_at IS NULL
     ORDER BY o.id
       FOR UPDATE
  LOOP
    IF p_action = 'replay' THEN
      IF p_replayable_kinds IS NOT NULL AND r.kind <> ALL (p_replayable_kinds) THEN
        RAISE EXCEPTION 'outbox_kind_unhandled' USING ERRCODE = 'P0001', DETAIL = r.kind;
      END IF;
      UPDATE public.job_outbox SET deferred_at = NULL, attempts = 0, claimed_at = NULL WHERE id = r.id;
    ELSE
      UPDATE public.job_outbox SET done_at = now(), last_error = 'discarded by ' || v_uid::text WHERE id = r.id;
    END IF;

    -- `audit_logs.entity_id` is a uuid and an outbox id is a bigint: the id rides in the low digits of a fixed-prefix uuid, and is also
    -- written in full in the values. The payload is never copied.
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
    VALUES (CASE p_action WHEN 'replay' THEN 'outbox_job_replayed' ELSE 'outbox_job_discarded' END,
            'job_outbox',
            ('00000000-0000-4000-8000-' || lpad(right(to_hex(r.id), 12), 12, '0'))::uuid,
            v_uid,
            jsonb_build_object('job_id', r.id, 'kind', r.kind, 'attempts', r.attempts, 'last_error', r.last_error),
            jsonb_build_object('job_id', r.id, 'kind', r.kind, 'action', p_action),
            r.kind);
    n := n + 1;
  END LOOP;
  RETURN n;
END
$$;


--
-- Name: _pair_blocked(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._pair_blocked(p_a uuid, p_b uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_blocks b
                  WHERE (b.blocker_id = p_a AND b.blocked_id = p_b) OR (b.blocker_id = p_b AND b.blocked_id = p_a))
$$;


--
-- Name: _peek_boost_start(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._peek_boost_start(p_listing uuid, p_days integer) RETURNS timestamp with time zone
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_city uuid;
  v_own  uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  IF p_days IS NULL OR p_days < 1 OR p_days > 365 THEN
    RAISE EXCEPTION 'invalid_duration';
  END IF;
  SELECT l.owner_id, sc.city_id INTO v_own, v_city
    FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id
   WHERE l.id = p_listing AND l.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_own <> v_uid AND coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator', 'finance') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  RETURN public._featured_next_start(v_city, p_days);
END
$$;


--
-- Name: _peek_listing_slot(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._peek_listing_slot(p_listing uuid) RETURNS TABLE(entitlement_id uuid, source text, duration_days integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_l   record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT l.owner_id, l.category, l.purpose INTO v_l FROM public.listings l WHERE l.id = p_listing AND l.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_l.owner_id <> v_uid AND coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  RETURN QUERY SELECT n.entitlement_id, n.source, n.duration_days
    FROM public._next_entitlement(v_l.owner_id, 'listing_slot', v_l.category, v_l.purpose) n;
END
$$;


--
-- Name: _peek_subscription_product(uuid, public."BillingPeriod", text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._peek_subscription_product(p_plan uuid, p_period public."BillingPeriod", p_action text) RETURNS uuid
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_plan  public.plans%ROWTYPE;
  v_acct  text;
  s       public.subscriptions%ROWTYPE;
  v_quota integer;
  v_prod  uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;
  IF p_action NOT IN ('start', 'upgrade') THEN RAISE EXCEPTION 'invalid_input'; END IF;
  SELECT * INTO v_plan FROM public.plans WHERE id = p_plan;
  IF NOT FOUND THEN RAISE EXCEPTION 'plan_not_found' USING ERRCODE = 'P0002'; END IF;
  IF NOT v_plan.is_active THEN RAISE EXCEPTION 'plan_not_available'; END IF;
  SELECT p.account_type::text INTO v_acct FROM public.profiles p WHERE p.id = v_uid;
  IF v_acct IS NULL OR NOT (v_acct = ANY (v_plan.allowed_account_types::text[])) THEN RAISE EXCEPTION 'plan_not_allowed_for_account'; END IF;

  SELECT * INTO s FROM public.subscriptions x WHERE x.user_id = v_uid AND x.status IN ('active', 'past_due');
  IF p_action = 'start' THEN
    IF FOUND THEN RAISE EXCEPTION 'subscription_already_active'; END IF;
  ELSE
    SELECT coalesce(pl.listing_quota, 0) INTO v_quota FROM public.plans pl WHERE pl.id = s.plan_id;
    IF NOT FOUND OR s.status <> 'active' OR coalesce(v_plan.listing_quota, 0) <= v_quota OR p_period IS DISTINCT FROM s.billing_period THEN
      RAISE EXCEPTION 'subscription_not_upgradable';
    END IF;
  END IF;

  SELECT cp.id INTO v_prod FROM public.catalog_products cp
   WHERE cp.kind = 'subscription' AND cp.plan_id = p_plan AND cp.billing_period = p_period AND cp.is_active;
  IF v_prod IS NULL THEN RAISE EXCEPTION 'product_not_available'; END IF;
  RETURN v_prod;
END
$$;


--
-- Name: _photo_duplicate_counts(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._photo_duplicate_counts(p_listing uuid, p_max_distance integer DEFAULT 6) RETURNS TABLE(media_id uuid, matches integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_owner uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;
  SELECT l.owner_id INTO v_owner FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_owner <> v_uid AND coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  RETURN QUERY
    SELECT m.id, count(DISTINCT o.id)::integer
      FROM public.listing_media m
      JOIN public.listing_media o
        ON o.phash IS NOT NULL AND o.media_type = 'image' AND o.listing_id <> m.listing_id
       AND bit_count(('x' || m.phash)::bit(64) # ('x' || o.phash)::bit(64)) <= p_max_distance
      JOIN public.listings ol
        ON ol.id = o.listing_id AND ol.owner_id <> v_owner AND ol.deleted_at IS NULL
       AND ol.status NOT IN ('rented', 'sold', 'removed', 'archived')
     WHERE m.listing_id = p_listing AND m.media_type = 'image' AND m.phash IS NOT NULL
     GROUP BY m.id;
END
$$;


--
-- Name: _price_band(uuid, public."ListingPurpose", public."PropertyType", uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._price_band(p_sub_city uuid, p_purpose public."ListingPurpose", p_type public."PropertyType", p_exclude uuid DEFAULT NULL::uuid) RETURNS TABLE(n integer, p5 numeric, p95 numeric)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT count(*)::integer,
         percentile_cont(0.05) WITHIN GROUP (ORDER BY l.price)::numeric,
         percentile_cont(0.95) WITHIN GROUP (ORDER BY l.price)::numeric
    FROM public.listings l
    JOIN public.sub_cities sc ON sc.id = l.sub_city_id
   WHERE auth.uid() IS NOT NULL
     AND sc.city_id = (SELECT s.city_id FROM public.sub_cities s WHERE s.id = p_sub_city)
     AND l.purpose = p_purpose AND l.property_type = p_type
     AND l.status IN ('active', 'under_offer') AND l.deleted_at IS NULL
     AND (p_exclude IS NULL OR l.id <> p_exclude)
$$;


--
-- Name: _profile_active(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._profile_active(p_profile uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_profile AND p.status = 'active' AND p.deleted_at IS NULL);
$$;


--
-- Name: _profile_member_badge(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._profile_member_badge(p_profile uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT pl.badge FROM public.subscriptions s JOIN public.plans pl ON pl.id = s.plan_id
   WHERE s.user_id = p_profile AND s.status = 'active' AND pl.badge IS NOT NULL
   LIMIT 1
$$;


--
-- Name: _profile_trust_badges(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._profile_trust_badges(p_profile uuid) RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT coalesce(array_agg(b.badge ORDER BY b.ord), ARRAY[]::text[])
    FROM (
      SELECT DISTINCT
             CASE v.kind WHEN 'business_license' THEN 'verified_agency' WHEN 'identity' THEN 'verified_owner' ELSE 'phone_verified' END AS badge,
             CASE v.kind WHEN 'business_license' THEN 1 WHEN 'identity' THEN 2 ELSE 3 END AS ord
        FROM public.verifications v
       WHERE v.profile_id = p_profile AND v.status = 'approved'
         AND (v.expires_on IS NULL OR v.expires_on >= current_date)
    ) b
$$;


--
-- Name: _profile_verified_contacts(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._profile_verified_contacts(p_profile uuid, OUT phone text, OUT email text) RETURNS record
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  SELECT CASE WHEN u."phoneNumberVerified" THEN public._normalize_phone(u."phoneNumber") END,
         CASE WHEN u."emailVerified" AND lower(btrim(u.email)) NOT LIKE '%@phone.gezalink.invalid'
              THEN nullif(lower(btrim(u.email)), '') END
    INTO phone, email
    FROM public.ba_user u
   WHERE u.id = p_profile;
END
$$;


--
-- Name: _publish_renewed_listing(uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._publish_renewed_listing(p_id uuid, p_expires_at timestamp with time zone) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_l    record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;
  SELECT l.id, l.owner_id, l.status, l.published_at, l.reviewed_hash, public._listing_content_hash(l) AS hash_now
    INTO v_l FROM public.listings l WHERE l.id = p_id AND l.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_l.owner_id <> v_uid AND coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_l.status <> 'pending_review' THEN RETURN false; END IF;
  -- not a renewal of approved content (or a lister with a recent take-down): false, and the caller sends it to the normal review
  IF v_l.published_at IS NULL OR v_l.reviewed_hash IS NULL OR v_l.reviewed_hash IS DISTINCT FROM v_l.hash_now THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM public.listings r WHERE r.owner_id = v_l.owner_id AND r.status = 'removed'
                AND r.updated_at > now() - interval '90 days') THEN
    RETURN false;
  END IF;

  PERFORM set_config('gezalink.transition', 'listing', true);
  UPDATE public.listings SET status = 'active', ranked_at = now(), activated_at = now(), last_renewed_at = now(),
         expires_at = coalesce(p_expires_at, expires_at), updated_at = now()
   WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('listing_renewed', 'listing', p_id, v_uid, jsonb_build_object('status', 'pending_review'),
          jsonb_build_object('status', 'active'), 'paid renewal, content unchanged');
  RETURN true;
END
$$;


--
-- Name: _purge_messages(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._purge_messages(p_ids uuid[]) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_n integer;
BEGIN
  DELETE FROM public.messages m USING public.profiles p
   WHERE m.id = ANY (p_ids) AND p.id = m.sender_id AND (p.status = 'deleted' OR p.deleted_at IS NOT NULL)
     AND m.deleted_at < clock_timestamp() - interval '90 days';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;


--
-- Name: _record_listing_check_run(uuid, uuid, text, uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._record_listing_check_run(p_listing uuid, p_run uuid, p_trigger text, p_revision uuid, p_results jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_owner uuid;
  v_n     integer;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;
  SELECT l.owner_id INTO v_owner FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_owner <> v_uid AND coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  INSERT INTO public.listing_moderation_checks (listing_id, revision_id, run_id, trigger, check_name, status, details)
  SELECT p_listing, p_revision, p_run, p_trigger,
         (e ->> 'check')::"ListingCheckName", (e ->> 'status')::"ListingCheckStatus", coalesce(e -> 'details', '{}'::jsonb)
    FROM jsonb_array_elements(p_results) e;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;


--
-- Name: _record_listing_events(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._record_listing_events(p_events jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
DECLARE
  v_uid uuid := auth.uid();
  n     integer;
BEGIN
  IF p_events IS NULL OR jsonb_typeof(p_events) <> 'array' THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  IF jsonb_array_length(p_events) > 50 THEN
    RAISE EXCEPTION 'too_many_events';
  END IF;
  WITH raw AS (
    SELECT CASE WHEN e->>'listing_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (e->>'listing_id')::uuid END AS lid,
           e->>'kind' AS kind,
           coalesce(nullif(e->>'source', ''), 'organic') AS source,
           CASE WHEN e->>'session_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (e->>'session_id')::uuid END AS sid
      FROM jsonb_array_elements(p_events) e
     WHERE jsonb_typeof(e) = 'object'
  )
  INSERT INTO public.listing_events (listing_id, kind, source, actor_id, session_id)
  SELECT l.id, r.kind::"ListingEventKind",
         CASE WHEN r.source IN ('premium', 'featured')
                   AND EXISTS (SELECT 1 FROM public.active_listing_boosts ab WHERE ab.listing_id = l.id AND ab.kind = r.source)
              THEN r.source ELSE 'organic' END::"ListingEventSource",
         v_uid, r.sid
    FROM raw r JOIN public.listings l ON l.id = r.lid
   WHERE r.kind IN ('impression', 'view')
     AND public.listing_is_discoverable(l.status, l.deleted_at)
     AND l.owner_id IS DISTINCT FROM v_uid;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$_$;


--
-- Name: _record_phone_verification(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._record_phone_verification(p_profile uuid, p_phone text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_old public.verifications%ROWTYPE;
  v_phone text := btrim(coalesce(p_phone, ''));
  v_replaced boolean := false;
BEGIN
  IF v_phone = '' THEN
    RAISE EXCEPTION 'invalid_phone';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_profile) THEN
    RETURN false;
  END IF;
  SELECT * INTO v_old FROM public.verifications v
   WHERE v.profile_id = p_profile AND v.kind = 'phone' AND v.status = 'approved' FOR UPDATE;
  IF FOUND THEN
    IF v_old.document_no IS NOT DISTINCT FROM v_phone THEN
      RETURN false;
    END IF;
    PERFORM set_config('gezalink.transition', 'verification', true);
    UPDATE public.verifications SET status = 'revoked', revoked_at = now(), reason_code = 'number_changed', updated_at = now()
     WHERE id = v_old.id;
    PERFORM set_config('gezalink.transition', '', true);
    v_replaced := true;
  END IF;
  INSERT INTO public.verifications (profile_id, kind, status, document_type, document_no, reviewed_at, note)
  VALUES (p_profile, 'phone', 'approved', 'otp', v_phone, now(), 'phone OTP');
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
  VALUES ('phone_verified', 'profile', p_profile, p_profile, jsonb_build_object('replaced_previous', v_replaced));
  RETURN true;
END
$$;


--
-- Name: _refresh_listing_quality(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._refresh_listing_quality() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  n integer;
BEGIN
  WITH s AS (
    SELECT l.id, public._listing_quality_score(l.id) AS score
      FROM public.listings l
     WHERE public.listing_is_discoverable(l.status, l.deleted_at)
  )
  UPDATE public.listings l SET quality_score = s.score
    FROM s WHERE l.id = s.id AND l.quality_score IS DISTINCT FROM s.score;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$;


--
-- Name: _refresh_profile_activity_stats(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._refresh_profile_activity_stats() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_hours numeric := public._cfg('badge_fast_reply_hours');
  v_min   integer := public._cfg('badge_fast_reply_min_threads')::integer;
  n       integer;
BEGIN
  INSERT INTO public.profile_activity_stats (profile_id)
  SELECT DISTINCT l.owner_id
    FROM public.listings l JOIN public.profiles p ON p.id = l.owner_id
   WHERE l.deleted_at IS NULL AND p.deleted_at IS NULL
  ON CONFLICT (profile_id) DO NOTHING;

  WITH first_seeker AS (
    SELECT c.id AS conversation_id, c.lister_id,
           (SELECT min(m.created_at) FROM public.messages m WHERE m.conversation_id = c.id AND m.sender_id = c.seeker_id) AS at
      FROM public.conversations c
     WHERE c.created_at > now() - interval '30 days'
  ), samples AS (
    SELECT f.lister_id, f.at AS asked_at,
           (SELECT min(m.created_at) FROM public.messages m
             WHERE m.conversation_id = f.conversation_id AND m.sender_id = f.lister_id AND m.created_at > f.at) AS answered_at
      FROM first_seeker f
     WHERE f.at IS NOT NULL AND f.at > now() - interval '30 days'
  ), measured AS (
    SELECT s.lister_id, extract(epoch FROM (coalesce(s.answered_at, now()) - s.asked_at)) / 60.0 AS minutes
      FROM samples s
     WHERE s.answered_at IS NOT NULL OR s.asked_at <= now() - make_interval(secs => v_hours * 3600)
  ), agg AS (
    SELECT m.lister_id, count(*)::integer AS threads, percentile_cont(0.5) WITHIN GROUP (ORDER BY m.minutes) AS median_minutes
      FROM measured m GROUP BY m.lister_id
  )
  UPDATE public.profile_activity_stats a SET
    threads_30d = coalesce(g.threads, 0),
    median_first_reply_minutes = round(g.median_minutes)::integer
  FROM (SELECT st.profile_id, ag.threads, ag.median_minutes FROM public.profile_activity_stats st LEFT JOIN agg ag ON ag.lister_id = st.profile_id) g
  WHERE g.profile_id = a.profile_id;

  UPDATE public.profile_activity_stats a SET
    responds_quickly = a.threads_30d >= v_min
                       AND a.median_first_reply_minutes IS NOT NULL
                       AND a.median_first_reply_minutes <= v_hours * 60,
    computed_at = now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$;


--
-- Name: _release_listing_slot(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._release_listing_slot(p_listing uuid, p_reason text DEFAULT 'listing_rejected'::text) RETURNS TABLE(credit_id uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_owner uuid;
  v_old   public.entitlements%ROWTYPE;
  v_new   uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT l.owner_id INTO v_owner FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_owner <> v_uid AND coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT e.* INTO v_old FROM public.entitlements e
   WHERE e.consumed_by_listing_id = p_listing AND e.kind = 'listing_slot' AND e.status = 'consumed'
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_old.source <> 'subscription' THEN
    INSERT INTO public.entitlements (user_id, kind, category, purpose, duration_days, source)
    VALUES (v_old.user_id, 'listing_slot', v_old.category, v_old.purpose, v_old.duration_days, 'credit')
    RETURNING id INTO v_new;
  END IF;

  PERFORM set_config('gezalink.transition', 'entitlement', true);
  UPDATE public.entitlements SET status = 'revoked' WHERE id = v_old.id;
  PERFORM set_config('gezalink.transition', '', true);

  IF v_new IS NULL THEN
    PERFORM public._ent_log(v_old.id, 'released', v_uid, p_listing, p_reason || ': subscription slot returned to the quota');
    PERFORM public._sub_sync_slots(v_old.subscription_id);
    RETURN;
  END IF;
  PERFORM public._ent_log(v_old.id, 'released', v_uid, p_listing, p_reason || ': credited as ' || v_new::text);
  PERFORM public._ent_log(v_new, 'granted', v_uid, p_listing, 'credit for ' || p_reason);
  RETURN QUERY SELECT v_new;
END
$$;


--
-- Name: _remind_listing_expiry(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._remind_listing_expiry(p_days integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  n integer;
BEGIN
  IF p_days NOT IN (1, 7) THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  IF p_days = 7 THEN
    WITH due AS (
      UPDATE public.listings l SET expiry_reminded_7d_for = l.expires_at
       WHERE l.status IN ('active', 'paused', 'under_offer') AND l.deleted_at IS NULL
         AND l.expires_at >= now() + interval '6 days' AND l.expires_at < now() + interval '7 days'
         AND l.expiry_reminded_7d_for IS DISTINCT FROM l.expires_at
      RETURNING l.id, l.owner_id, l.title
    ), told AS (
      INSERT INTO public.job_outbox (kind, payload)
      SELECT 'notification.send', jsonb_build_object('key', 'listing.slot_expiring', 'recipient_id', d.owner_id, 'entity_id', d.id,
               'vars', jsonb_build_object('listing_title', d.title, 'days', 7))
        FROM due d
      RETURNING 1
    )
    SELECT count(*)::integer INTO n FROM due;
  ELSE
    WITH due AS (
      UPDATE public.listings l SET expiry_reminded_1d_for = l.expires_at
       WHERE l.status IN ('active', 'paused', 'under_offer') AND l.deleted_at IS NULL
         AND l.expires_at >= now() AND l.expires_at < now() + interval '1 day'
         AND l.expiry_reminded_1d_for IS DISTINCT FROM l.expires_at
      RETURNING l.id, l.owner_id, l.title
    ), told AS (
      INSERT INTO public.job_outbox (kind, payload)
      SELECT 'notification.send', jsonb_build_object('key', 'listing.slot_expiring', 'recipient_id', d.owner_id, 'entity_id', d.id,
               'vars', jsonb_build_object('listing_title', d.title, 'days', 1))
        FROM due d
      RETURNING 1
    )
    SELECT count(*)::integer INTO n FROM due;
  END IF;
  RETURN n;
END
$$;


--
-- Name: _remind_order_expiry(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._remind_order_expiry() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  n integer;
BEGIN
  WITH due AS (
    UPDATE public.orders o SET reminded_at = now()
     WHERE o.status = 'awaiting_payment' AND o.reminded_at IS NULL
       AND o.expires_at <= now() + interval '24 hours' AND o.expires_at > now()
    RETURNING o.id, o.user_id, o.reference, o.expires_at
  ), told AS (
    INSERT INTO public.job_outbox (kind, payload)
    SELECT 'notification.send', jsonb_build_object('key', 'order.reminder', 'recipient_id', d.user_id, 'entity_id', d.id,
             'vars', jsonb_build_object('reference', d.reference, 'expires_at', d.expires_at))
      FROM due d
    RETURNING 1
  )
  SELECT count(*)::integer INTO n FROM due;
  RETURN n;
END
$$;


--
-- Name: _remind_verification_expiry(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._remind_verification_expiry() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  n7  integer;
  n30 integer;
BEGIN
  WITH due AS (
    UPDATE public.verifications v SET reminded_7d_at = now(), reminded_30d_at = coalesce(reminded_30d_at, now())
     WHERE v.status = 'approved' AND v.kind IN ('identity', 'business_license')
       AND v.expires_on IS NOT NULL AND v.expires_on >= current_date AND v.expires_on <= current_date + 7
       AND v.reminded_7d_at IS NULL
    RETURNING v.id, v.profile_id, v.kind, (v.expires_on - current_date) AS days
  ), told AS (
    INSERT INTO public.job_outbox (kind, payload)
    SELECT 'notification.send', jsonb_build_object(
             'key', 'verification.expiring', 'recipient_id', d.profile_id, 'entity_id', d.id,
             'vars', jsonb_build_object('kind', d.kind, 'days', d.days))
      FROM due d
    RETURNING 1
  )
  SELECT count(*)::integer INTO n7 FROM due;

  WITH due AS (
    UPDATE public.verifications v SET reminded_30d_at = now()
     WHERE v.status = 'approved' AND v.kind IN ('identity', 'business_license')
       AND v.expires_on IS NOT NULL AND v.expires_on > current_date + 7 AND v.expires_on <= current_date + 30
       AND v.reminded_30d_at IS NULL
    RETURNING v.id, v.profile_id, v.kind, (v.expires_on - current_date) AS days
  ), told AS (
    INSERT INTO public.job_outbox (kind, payload)
    SELECT 'notification.send', jsonb_build_object(
             'key', 'verification.expiring', 'recipient_id', d.profile_id, 'entity_id', d.id,
             'vars', jsonb_build_object('kind', d.kind, 'days', d.days))
      FROM due d
    RETURNING 1
  )
  SELECT count(*)::integer INTO n30 FROM due;
  RETURN jsonb_build_object('t30', n30, 't7', n7);
END
$$;


--
-- Name: _report_message(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._report_message(p_message uuid, p_reason text, p_note text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid  uuid := public._chat_uid();
  v_m    record;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_id   uuid;
BEGIN
  SELECT m.id, m.conversation_id, m.sender_id, m.kind, m.body, m.attachment_keys INTO v_m FROM public.messages m WHERE m.id = p_message;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'message_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public._chat_conversation(v_m.conversation_id, v_uid);
  IF v_m.sender_id IS NULL OR v_m.kind = 'system' THEN
    RAISE EXCEPTION 'invalid_message';
  END IF;
  IF v_m.sender_id = v_uid THEN
    RAISE EXCEPTION 'cannot_report_own_message';
  END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('spam', 'harassment', 'scam', 'inappropriate', 'other') THEN
    RAISE EXCEPTION 'invalid_reason';
  END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_note';
  END IF;

  SELECT r.id INTO v_id FROM public.message_reports r WHERE r.message_id = p_message AND r.reporter_id = v_uid;
  IF FOUND THEN
    RETURN v_id;
  END IF;
  INSERT INTO public.message_reports (conversation_id, message_id, reporter_id, reason, note, body_snapshot, attachment_keys_snapshot)
  VALUES (v_m.conversation_id, p_message, v_uid, p_reason, v_note, v_m.body, v_m.attachment_keys) RETURNING id INTO v_id;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
  VALUES ('message_reported', 'conversation', v_m.conversation_id, v_uid,
          jsonb_build_object('report_id', v_id, 'message_id', p_message, 'reason', p_reason));
  RETURN v_id;
END
$$;


--
-- Name: _request_live_edit_spot_check(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._request_live_edit_spot_check(p_listing uuid, p_run uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_status public."ListingStatus";
  v_owner  uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;
  -- the listing row lock serialises two edits of one listing, so they cannot both see "no open spot check"
  SELECT l.status, l.owner_id INTO v_status, v_owner FROM public.listings l WHERE l.id = p_listing AND l.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_owner <> v_uid THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF v_status NOT IN ('active', 'under_offer') THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.listing_moderation_checks c
                  WHERE c.listing_id = p_listing AND c.run_id = p_run AND c.trigger = 'live_edit') THEN
    RAISE EXCEPTION 'checks_stale';
  END IF;
  IF EXISTS (SELECT 1 FROM public.listing_spot_checks s WHERE s.listing_id = p_listing AND s.reviewed_at IS NULL) THEN
    RETURN false;
  END IF;
  INSERT INTO public.listing_spot_checks (listing_id, run_id) VALUES (p_listing, p_run);
  RETURN true;
END
$$;


--
-- Name: _request_viewing(uuid, timestamp with time zone[], timestamp with time zone[], text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._request_viewing(p_listing uuid, p_starts timestamp with time zone[], p_ends timestamp with time zone[], p_note text DEFAULT NULL::text) RETURNS TABLE(viewing_id uuid, conversation_id uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid   uuid := public._chat_uid();
  v_l     record;
  v_conv  uuid;
  v_id    uuid;
  v_slots tstzrange[];
  v_note  text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  -- a share lock: a listing that closes holds the row for update, so a request cannot slip in beside the closing and miss being cancelled
  SELECT l.id, l.owner_id, l.status, l.deleted_at INTO v_l FROM public.listings l WHERE l.id = p_listing FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_l.owner_id = v_uid THEN
    RAISE EXCEPTION 'cannot_view_own_listing';
  END IF;
  IF NOT public.listing_is_discoverable(v_l.status, v_l.deleted_at) THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;
  IF NOT public._has_verified_phone(v_uid) THEN
    RAISE EXCEPTION 'phone_not_verified';
  END IF;
  IF public._pair_blocked(v_uid, v_l.owner_id) THEN
    RAISE EXCEPTION 'conversation_blocked';
  END IF;
  v_slots := public._viewing_build_slots(p_starts, p_ends);
  IF v_note IS NOT NULL AND char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_viewing';
  END IF;
  IF EXISTS (SELECT 1 FROM public.viewings w WHERE w.listing_id = p_listing AND w.seeker_id = v_uid AND w.status IN ('requested', 'rescheduled', 'confirmed')) THEN
    RAISE EXCEPTION 'viewing_already_open';
  END IF;

  SELECT oc.conversation_id INTO v_conv FROM public._open_conversation(p_listing) oc;

  INSERT INTO public.viewings (listing_id, conversation_id, seeker_id, lister_id, proposed_slots, proposed_by, seeker_note)
  VALUES (p_listing, v_conv, v_uid, v_l.owner_id, v_slots, v_uid, v_note)
  ON CONFLICT (listing_id, seeker_id) WHERE status IN ('requested', 'rescheduled', 'confirmed') DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'viewing_already_open';
  END IF;
  PERFORM public._viewing_log(v_id, v_uid, 'requested', v_note);
  RETURN QUERY SELECT v_id, v_conv;
END
$$;


--
-- Name: _require_staff(text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._require_staff(p_roles text[]) RETURNS uuid
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
  v     uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001';
  END IF;
  SELECT p.id INTO v FROM public.profiles p
   WHERE p.id = v_uid AND p.role::text = ANY (p_roles) AND p.status <> 'deleted' AND p.deleted_at IS NULL;
  IF v IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
  END IF;
  RETURN v;
END
$$;


--
-- Name: _reschedule_featured(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._reschedule_featured(p_city uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  b   record;
  v_s timestamptz;
  n   integer := 0;
BEGIN
  FOR b IN
    SELECT x.id, x.duration_days, x.starts_at FROM public.listing_boosts x
     WHERE x.kind = 'featured' AND x.city_id = p_city AND x.status = 'scheduled'
     ORDER BY x.created_at, x.id
  LOOP
    v_s := public._featured_next_start(p_city, b.duration_days, b.id);
    IF v_s < b.starts_at THEN
      UPDATE public.listing_boosts SET starts_at = v_s, ends_at = v_s + make_interval(days => b.duration_days), updated_at = clock_timestamp()
       WHERE id = b.id;
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END
$$;


--
-- Name: _reschedule_viewing(uuid, timestamp with time zone[], timestamp with time zone[], text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._reschedule_viewing(p_viewing uuid, p_starts timestamp with time zone[], p_ends timestamp with time zone[], p_meeting_note text DEFAULT NULL::text, p_note text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid   uuid := public._chat_uid();
  v       public.viewings;
  v_l     record;
  v_slots tstzrange[];
  v_meet  text := nullif(btrim(coalesce(p_meeting_note, '')), '');
  v_note  text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  v := public._viewing_for_update(p_viewing, v_uid);
  IF v.lister_id <> v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v.status NOT IN ('requested', 'rescheduled', 'confirmed') THEN
    RAISE EXCEPTION 'viewing_not_open';
  END IF;
  IF public._pair_blocked(v.seeker_id, v.lister_id) THEN
    RAISE EXCEPTION 'conversation_blocked';
  END IF;
  SELECT l.status, l.deleted_at INTO v_l FROM public.listings l WHERE l.id = v.listing_id;
  IF NOT public.listing_is_discoverable(v_l.status, v_l.deleted_at) THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;
  v_slots := public._viewing_build_slots(p_starts, p_ends);
  IF (v_meet IS NOT NULL AND char_length(v_meet) > 300) OR (v_note IS NOT NULL AND char_length(v_note) > 500) THEN
    RAISE EXCEPTION 'invalid_viewing';
  END IF;

  IF v.status <> 'rescheduled' THEN
    PERFORM public._viewing_set_status(p_viewing, 'rescheduled');
  END IF;
  UPDATE public.viewings
     SET proposed_slots = v_slots, proposed_by = v_uid, confirmed_slot = NULL, confirmed_at = NULL,
         meeting_note = coalesce(v_meet, meeting_note),
         reminded_24h_at = NULL, reminded_1h_at = NULL, outcome_prompted_at = NULL, updated_at = clock_timestamp()
   WHERE id = p_viewing;
  PERFORM public._viewing_log(p_viewing, v_uid, 'rescheduled', v_note);
END
$$;


--
-- Name: _rescind_offer(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._rescind_offer(p_offer uuid, p_note text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid     uuid := public._chat_uid();
  v_listing uuid;
  v_status  text;
  v_o       public.offers;
  v_note    text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  SELECT o.listing_id INTO v_listing FROM public.offers o WHERE o.id = p_offer AND v_uid IN (o.seeker_id, o.lister_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;
  SELECT l.status::text INTO v_status FROM public.listings l WHERE l.id = v_listing FOR UPDATE;
  v_o := public._offer_for_update(p_offer, v_uid);
  IF v_o.seeker_id <> v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_o.status <> 'accepted' OR v_status <> 'under_offer' THEN
    RAISE EXCEPTION 'offer_not_open';
  END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_offer';
  END IF;
  PERFORM set_config('gezalink.offer_note', coalesce(v_note, ''), true);
  IF NOT public._transition_listing(v_listing, 'active', 'under_offer') THEN
    RAISE EXCEPTION 'offer_not_open';
  END IF;
  PERFORM set_config('gezalink.offer_note', '', true);
END
$$;


--
-- Name: _resolve_conversation_reports(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._resolve_conversation_reports(p_conv uuid, p_outcome text, p_note text DEFAULT NULL::text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_staff uuid := public._require_staff(ARRAY['moderator', 'admin']);
  v_note  text := nullif(btrim(coalesce(p_note, '')), '');
  v_n     integer;
BEGIN
  IF p_outcome NOT IN ('resolved', 'dismissed') THEN
    RAISE EXCEPTION 'invalid_outcome';
  END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 1000 THEN
    RAISE EXCEPTION 'invalid_note';
  END IF;
  UPDATE public.message_reports SET status = p_outcome::"MessageReportStatus", resolved_by = v_staff, resolved_at = clock_timestamp(), resolution_note = v_note
   WHERE conversation_id = p_conv AND status = 'open';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value, note)
  VALUES ('message_reports_' || p_outcome, 'conversation', p_conv, v_staff, jsonb_build_object('reports', v_n), v_note);
  RETURN v_n;
END
$$;


--
-- Name: _reveal_phone(uuid, public."ContactChannel"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._reveal_phone(p_listing uuid, p_channel public."ContactChannel" DEFAULT NULL::public."ContactChannel") RETURNS TABLE(revealed_phone text, revealed_telegram text, revealed_channels text[], revealed_channel public."ContactChannel", reveals_left integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid     uuid := public._chat_uid();
  v_l       record;
  v_p       record;
  v_eff     text[];
  v_channel text;
  v_limit   integer := public._cfg('reveal_daily_limit')::integer;
  v_used    integer;
  v_seen    boolean;
BEGIN
  SELECT l.id, l.owner_id, l.status, l.deleted_at INTO v_l FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_l.owner_id = v_uid THEN
    RAISE EXCEPTION 'cannot_reveal_own_listing';
  END IF;
  IF NOT public._has_verified_phone(v_uid) THEN
    RAISE EXCEPTION 'phone_not_verified';
  END IF;
  IF NOT public.listing_is_discoverable(v_l.status, v_l.deleted_at) OR public._pair_blocked(v_uid, v_l.owner_id) THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;
  SELECT p.phone_number, p.contact_channels, p.telegram_username INTO v_p FROM public.profiles p
   WHERE p.id = v_l.owner_id AND p.role = 'user' AND p.status = 'active' AND p.deleted_at IS NULL;
  v_eff := public._effective_contact_channels(v_p.contact_channels, v_p.phone_number, v_p.telegram_username);
  IF coalesce(array_length(v_eff, 1), 0) = 0 THEN
    RAISE EXCEPTION 'lister_phone_unavailable';
  END IF;
  v_channel := coalesce(p_channel::text, v_eff[1]);
  IF NOT (v_channel = ANY (v_eff)) THEN
    RAISE EXCEPTION 'contact_channel_disabled';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('reveal:' || v_uid::text, 0));
  SELECT EXISTS (SELECT 1 FROM public.contact_reveals r
                  WHERE r.viewer_id = v_uid AND r.listing_id = p_listing AND r.at > now() - interval '24 hours') INTO v_seen;
  SELECT count(DISTINCT r.listing_id)::integer INTO v_used FROM public.contact_reveals r
   WHERE r.viewer_id = v_uid AND r.at > now() - interval '24 hours';
  IF NOT v_seen AND v_used >= v_limit THEN
    RAISE EXCEPTION 'reveal_limit_reached';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.contact_reveals r
                  WHERE r.viewer_id = v_uid AND r.listing_id = p_listing AND r.channel::text = v_channel AND r.at > now() - interval '24 hours') THEN
    INSERT INTO public.contact_reveals (listing_id, viewer_id, lister_id, channel) VALUES (p_listing, v_uid, v_l.owner_id, v_channel::"ContactChannel");
    PERFORM public._log_listing_event(p_listing, 'reveal', v_uid);
    IF NOT v_seen THEN
      v_used := v_used + 1;
    END IF;
  END IF;
  RETURN QUERY SELECT
    CASE WHEN v_eff && ARRAY['phone', 'whatsapp'] THEN v_p.phone_number END,
    CASE WHEN 'telegram' = ANY (v_eff) THEN v_p.telegram_username END,
    v_eff, v_channel::"ContactChannel", greatest(v_limit - v_used, 0);
END
$$;


--
-- Name: _revenue_rows(timestamp with time zone, timestamp with time zone, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._revenue_rows(p_from timestamp with time zone, p_to timestamp with time zone, p_bucket text DEFAULT 'month'::text) RETURNS TABLE(bucket text, product_kind text, product_code text, product_name text, orders integer, units integer, gross text, refunded_gross text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  IF p_bucket NOT IN ('day', 'month', 'all') THEN
    RAISE EXCEPTION 'invalid_input' USING DETAIL = 'bucket';
  END IF;
  RETURN QUERY
  SELECT CASE p_bucket WHEN 'day' THEN to_char(o.confirmed_at AT TIME ZONE 'Africa/Addis_Ababa', 'YYYY-MM-DD')
                       WHEN 'month' THEN to_char(o.confirmed_at AT TIME ZONE 'Africa/Addis_Ababa', 'YYYY-MM')
                       ELSE 'all' END AS b,
         cp.kind::text, cp.code, cp.name_en,
         count(DISTINCT o.id)::integer, sum(oi.quantity)::integer,
         sum(oi.unit_amount * oi.quantity)::text,
         coalesce(sum(oi.unit_amount * oi.quantity) FILTER (WHERE o.status = 'refunded'), 0)::text
    FROM public.orders o
    JOIN public.order_items oi ON oi.order_id = o.id
    JOIN public.catalog_prices cpr ON cpr.id = oi.price_id
    JOIN public.catalog_products cp ON cp.id = cpr.product_id
   WHERE o.status IN ('confirmed', 'refunded') AND o.confirmed_at >= p_from AND o.confirmed_at < p_to
   GROUP BY 1, cp.kind, cp.code, cp.name_en
   ORDER BY 1, cp.kind, cp.code;
END
$$;


--
-- Name: _revenue_summary(timestamp with time zone, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._revenue_summary(p_from timestamp with time zone, p_to timestamp with time zone) RETURNS TABLE(confirmed_orders integer, subtotal text, vat_amount text, total text, refunded_orders integer, refunded_total text, awaiting_review_orders integer, awaiting_review_total text, awaiting_payment_orders integer, awaiting_payment_total text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT
    (SELECT count(*)::integer FROM public.orders o WHERE o.status IN ('confirmed', 'refunded') AND o.confirmed_at >= p_from AND o.confirmed_at < p_to),
    (SELECT coalesce(sum(o.subtotal), 0)::text FROM public.orders o WHERE o.status IN ('confirmed', 'refunded') AND o.confirmed_at >= p_from AND o.confirmed_at < p_to),
    (SELECT coalesce(sum(o.vat_amount), 0)::text FROM public.orders o WHERE o.status IN ('confirmed', 'refunded') AND o.confirmed_at >= p_from AND o.confirmed_at < p_to),
    (SELECT coalesce(sum(o.total), 0)::text FROM public.orders o WHERE o.status IN ('confirmed', 'refunded') AND o.confirmed_at >= p_from AND o.confirmed_at < p_to),
    (SELECT count(*)::integer FROM public.orders o WHERE o.status = 'refunded' AND o.refunded_at >= p_from AND o.refunded_at < p_to),
    (SELECT coalesce(sum(o.total), 0)::text FROM public.orders o WHERE o.status = 'refunded' AND o.refunded_at >= p_from AND o.refunded_at < p_to),
    (SELECT count(*)::integer FROM public.orders o WHERE o.status = 'payment_submitted'),
    (SELECT coalesce(sum(o.total), 0)::text FROM public.orders o WHERE o.status = 'payment_submitted'),
    (SELECT count(*)::integer FROM public.orders o WHERE o.status = 'awaiting_payment'),
    (SELECT coalesce(sum(o.total), 0)::text FROM public.orders o WHERE o.status = 'awaiting_payment');
END
$$;


--
-- Name: _review_spot_check(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._review_spot_check(p_id uuid, p_outcome text, p_note text DEFAULT NULL::text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid     uuid;
  v_listing uuid;
BEGIN
  v_uid := public._require_staff(ARRAY['admin', 'moderator']);
  IF p_outcome NOT IN ('confirmed', 'removed') THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'outcome'; END IF;
  UPDATE public.listing_spot_checks
     SET reviewed_by = v_uid, reviewed_at = now(), outcome = p_outcome, note = nullif(btrim(p_note), '')
   WHERE id = p_id AND reviewed_at IS NULL
  RETURNING listing_id INTO v_listing;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value, note)
  VALUES ('listing_spot_checked', 'listing', v_listing, v_uid, jsonb_build_object('outcome', p_outcome, 'spot_check', p_id),
          nullif(btrim(p_note), ''));
  RETURN true;
END
$$;


--
-- Name: _revision_media_carry(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._revision_media_carry(p_from uuid, p_to uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_moved integer;
BEGIN
  UPDATE public.listing_media m SET pending_revision_id = p_to
    FROM public.listing_revisions f, public.listing_revisions t, public.listings l
   WHERE f.id = p_from AND t.id = p_to AND f.listing_id = t.listing_id AND t.status = 'pending'
     AND m.pending_revision_id = f.id AND l.id = f.listing_id
     AND (l.owner_id = auth.uid() OR coalesce(public.current_profile_role(), '') IN ('admin', 'moderator'));
  GET DIAGNOSTICS v_moved = ROW_COUNT;
  RETURN v_moved;
END
$$;


--
-- Name: _revoke_order_entitlements(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._revoke_order_entitlements(p_order uuid, p_actor uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  n integer;
  r record;
BEGIN
  n := public._revoke_order_stock(p_order, p_actor);
  FOR r IN
    SELECT DISTINCT sp.subscription_id FROM public.subscription_payments sp
      JOIN public.order_items oi ON oi.id = sp.order_item_id WHERE oi.order_id = p_order
  LOOP
    PERFORM public._sub_end(r.subscription_id, 'cancelled', 'refunded', true);
    n := n + 1;
  END LOOP;
  RETURN n;
END
$$;


--
-- Name: _revoke_order_stock(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._revoke_order_stock(p_order uuid, p_actor uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  n integer;
BEGIN
  PERFORM set_config('gezalink.transition', 'entitlement', true);
  WITH moved AS (
    UPDATE public.entitlements e SET status = 'revoked'
     WHERE e.status = 'available'
       AND e.source_order_item_id IN (SELECT oi.id FROM public.order_items oi WHERE oi.order_id = p_order)
    RETURNING e.id
  ), logged AS (
    INSERT INTO public.entitlement_ledger (entitlement_id, event, actor_id, note)
    SELECT m.id, 'revoked', p_actor, 'order refunded' FROM moved m
    RETURNING 1
  )
  SELECT count(*)::integer INTO n FROM moved;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN n;
END
$$;


--
-- Name: _send_message(uuid, text, text[], uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._send_message(p_conv uuid, p_body text, p_attachment_keys text[] DEFAULT '{}'::text[], p_client_id uuid DEFAULT NULL::uuid) RETURNS TABLE(message_id uuid, created boolean)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid       uuid := public._chat_uid();
  v_c         public.conversations;
  v_body      text := nullif(btrim(coalesce(p_body, '')), '');
  v_keys      text[] := coalesce(p_attachment_keys, '{}');
  v_id        uuid;
  v_at        timestamptz := clock_timestamp();
  v_recipient uuid;
BEGIN
  v_c := public._chat_conversation(p_conv, v_uid, true);

  IF p_client_id IS NOT NULL THEN
    SELECT m.id INTO v_id FROM public.messages m WHERE m.conversation_id = p_conv AND m.sender_id = v_uid AND m.client_id = p_client_id;
    IF FOUND THEN
      RETURN QUERY SELECT v_id, false;
      RETURN;
    END IF;
  END IF;

  IF v_c.status = 'blocked' THEN
    RAISE EXCEPTION 'conversation_blocked';
  ELSIF v_c.status = 'closed' THEN
    RAISE EXCEPTION 'conversation_closed';
  END IF;
  IF NOT public._has_verified_phone(v_uid) THEN
    RAISE EXCEPTION 'phone_not_verified';
  END IF;
  IF v_body IS NULL AND cardinality(v_keys) = 0 THEN
    RAISE EXCEPTION 'invalid_message';
  END IF;
  IF v_body IS NOT NULL AND char_length(v_body) > 2000 THEN
    RAISE EXCEPTION 'message_too_long';
  END IF;
  IF cardinality(v_keys) > 5 THEN
    RAISE EXCEPTION 'too_many_attachments';
  END IF;
  IF NOT public._message_keys_ok(p_conv, v_keys) THEN
    RAISE EXCEPTION 'invalid_attachment_key';
  END IF;

  INSERT INTO public.messages (conversation_id, sender_id, kind, body, attachment_keys, client_id, created_at)
  VALUES (p_conv, v_uid, CASE WHEN cardinality(v_keys) > 0 THEN 'image' ELSE 'text' END::"MessageKind", v_body, v_keys, p_client_id, v_at)
  RETURNING id INTO v_id;

  UPDATE public.conversations SET last_message_at = v_at, updated_at = v_at WHERE id = p_conv;
  UPDATE public.conversation_participants SET last_read_message_id = v_id WHERE conversation_id = p_conv AND profile_id = v_uid;
  v_recipient := CASE WHEN v_c.seeker_id = v_uid THEN v_c.lister_id ELSE v_c.seeker_id END;
  UPDATE public.conversation_participants SET archived = false WHERE conversation_id = p_conv AND profile_id = v_recipient AND archived;

  INSERT INTO public.job_outbox (kind, payload)
  VALUES ('message.push', jsonb_build_object('conversation_id', p_conv, 'message_id', v_id, 'recipient_id', v_recipient, 'sender_id', v_uid));

  RETURN QUERY SELECT v_id, true;
END
$$;


--
-- Name: _set_conversation_flags(uuid, boolean, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._set_conversation_flags(p_conv uuid, p_archived boolean DEFAULT NULL::boolean, p_muted boolean DEFAULT NULL::boolean) RETURNS TABLE(archived boolean, muted boolean)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := public._chat_uid();
BEGIN
  PERFORM public._chat_conversation(p_conv, v_uid);
  RETURN QUERY
    UPDATE public.conversation_participants p
       SET archived = coalesce(p_archived, p.archived), muted = coalesce(p_muted, p.muted)
     WHERE p.conversation_id = p_conv AND p.profile_id = v_uid
    RETURNING p.archived, p.muted;
END
$$;


--
-- Name: _set_feature_flag(text, boolean, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._set_feature_flag(p_key text, p_enabled boolean, p_audience jsonb) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := public._require_staff(ARRAY['admin']);
  v_old record;
BEGIN
  IF p_enabled IS NULL OR NOT public._flag_audience_ok(p_audience) THEN
    RAISE EXCEPTION 'invalid_audience' USING ERRCODE = 'P0001';
  END IF;
  SELECT f.enabled, f.audience INTO v_old FROM public.feature_flags f WHERE f.key = p_key FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'flag_not_found' USING ERRCODE = 'P0001';
  END IF;
  IF v_old.enabled = p_enabled AND v_old.audience = p_audience THEN
    RETURN false;
  END IF;
  UPDATE public.feature_flags SET enabled = p_enabled, audience = p_audience, updated_by = v_uid WHERE key = p_key;
  RETURN true;
END
$$;


--
-- Name: _set_my_contact_preferences(text[], text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._set_my_contact_preferences(p_channels text[], p_telegram text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
DECLARE
  v_uid      uuid := public._chat_uid();
  v_channels text[];
  v_tg       text;
  v_old      record;
BEGIN
  IF p_channels IS NULL THEN
    RAISE EXCEPTION 'invalid_contact_channel';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_channels) c WHERE c IS NULL OR c NOT IN ('phone', 'whatsapp', 'telegram')) THEN
    RAISE EXCEPTION 'invalid_contact_channel';
  END IF;
  SELECT coalesce(array_agg(k.c ORDER BY k.o), ARRAY[]::text[]) INTO v_channels
    FROM (VALUES ('phone', 1), ('whatsapp', 2), ('telegram', 3)) AS k(c, o) WHERE k.c = ANY (p_channels);

  v_tg := nullif(regexp_replace(btrim(coalesce(p_telegram, '')), '^(https?://)?(t\.me/|telegram\.me/)?@?', '', 'i'), '');
  IF 'telegram' = ANY (v_channels) THEN
    IF v_tg IS NULL THEN
      RAISE EXCEPTION 'telegram_username_required';
    END IF;
    IF v_tg !~ '^[A-Za-z][A-Za-z0-9_]{4,31}$' THEN
      RAISE EXCEPTION 'telegram_username_invalid';
    END IF;
  ELSIF v_tg IS NOT NULL AND v_tg !~ '^[A-Za-z][A-Za-z0-9_]{4,31}$' THEN
    RAISE EXCEPTION 'telegram_username_invalid';
  END IF;
  IF (v_channels && ARRAY['phone', 'whatsapp']) AND NOT public._has_verified_phone(v_uid) THEN
    RAISE EXCEPTION 'phone_not_verified';
  END IF;

  SELECT p.contact_channels, p.telegram_username INTO v_old FROM public.profiles p WHERE p.id = v_uid;
  UPDATE public.profiles SET contact_channels = v_channels, telegram_username = v_tg, updated_at = now() WHERE id = v_uid;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value)
  VALUES ('contact_preferences_changed', 'profile', v_uid, v_uid,
          jsonb_build_object('channels', v_old.contact_channels, 'telegram_username', v_old.telegram_username),
          jsonb_build_object('channels', v_channels, 'telegram_username', v_tg));
  RETURN jsonb_build_object('channels', to_jsonb(v_channels), 'telegram_username', v_tg, 'phone_verified', public._has_verified_phone(v_uid));
END
$_$;


--
-- Name: _set_notification_locale(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._set_notification_locale(p_locale text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := public._notification_caller(true);
BEGIN
  IF p_locale IS NULL OR p_locale NOT IN ('en', 'am') THEN
    RAISE EXCEPTION 'invalid_notification_locale';
  END IF;
  UPDATE public.profiles SET notification_prefs = coalesce(notification_prefs, '{}'::jsonb) || jsonb_build_object('locale', p_locale), updated_at = now()
   WHERE id = v_uid;
  RETURN p_locale;
END
$$;


--
-- Name: _set_notification_preference(text, text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._set_notification_preference(p_category text, p_channel text, p_enabled boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := public._notification_caller(true);
BEGIN
  IF p_category IS NULL OR p_channel IS NULL OR p_enabled IS NULL OR NOT public._notification_pair_ok(p_category, p_channel) THEN
    RAISE EXCEPTION 'invalid_notification_preference';
  END IF;
  IF p_category IN ('billing', 'security') THEN
    -- locked on: asking for "on" changes nothing, asking for "off" is refused
    IF NOT p_enabled THEN
      RAISE EXCEPTION 'notification_locked';
    END IF;
  ELSE
    INSERT INTO public.notification_preferences (profile_id, category, channel, enabled)
    VALUES (v_uid, p_category, p_channel, p_enabled)
    ON CONFLICT (profile_id, category, channel) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now();
  END IF;
  RETURN jsonb_build_object('category', p_category, 'channel', p_channel,
                            'enabled', public._notification_allowed(v_uid, p_category, p_channel),
                            'locked', p_category IN ('billing', 'security'));
END
$$;


--
-- Name: _set_profile_status(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._set_profile_status(p_profile uuid, p_status text, p_reason text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := public._require_staff(ARRAY['admin', 'moderator']);
  v_caller public.profiles%ROWTYPE;
  v_t public.profiles%ROWTYPE;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  r record;
  n_listings integer := 0;
  n_revisions integer := 0;
BEGIN
  SELECT * INTO v_caller FROM public.profiles WHERE id = v_uid;
  IF v_caller.status <> 'active' THEN RAISE EXCEPTION 'account_suspended'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('active', 'suspended', 'deleted') THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'status'; END IF;
  IF p_profile = v_uid THEN RAISE EXCEPTION 'cannot_change_own_access'; END IF;
  SELECT * INTO v_t FROM public.profiles WHERE id = p_profile FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'user_not_found' USING ERRCODE = 'P0002'; END IF;
  IF p_status = 'deleted' AND v_caller.role <> 'admin' THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001'; END IF;
  IF v_caller.role = 'moderator' AND v_t.role <> 'user' THEN RAISE EXCEPTION 'non_staff_target'; END IF;
  IF v_t.status = 'deleted' OR v_t.status::text = p_status THEN RAISE EXCEPTION 'invalid_status'; END IF;
  IF p_status = 'active' AND v_t.status <> 'suspended' THEN RAISE EXCEPTION 'invalid_status'; END IF;
  IF p_status IN ('suspended', 'deleted') THEN
    IF v_reason IS NULL THEN RAISE EXCEPTION 'reason_required'; END IF;
    IF char_length(v_reason) > 500 THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'reason'; END IF;
  END IF;

  -- DEC-9: a removal archives the person's listings in this transaction (a suspension leaves them up)
  IF p_status = 'deleted' THEN
    FOR r IN SELECT rv.id FROM public.listing_revisions rv JOIN public.listings l ON l.id = rv.listing_id
              WHERE l.owner_id = p_profile AND rv.status = 'pending' ORDER BY rv.id LOOP
      PERFORM public._move_revision(r.id, 'withdrawn', 'pending', 'account_removed', NULL);
      n_revisions := n_revisions + 1;
    END LOOP;
    FOR r IN SELECT l.id, l.status FROM public.listings l
              WHERE l.owner_id = p_profile AND l.deleted_at IS NULL AND l.status NOT IN ('rented', 'sold', 'removed', 'archived')
              ORDER BY l.id LOOP
      IF r.status = 'under_offer' THEN
        PERFORM set_config('gezalink.offer_note', 'account_removed', true);
        PERFORM public._transition_listing(r.id, 'active', 'under_offer');
        PERFORM set_config('gezalink.offer_note', '', true);
      END IF;
      IF public._move_listing(r.id, 'archived') THEN
        n_listings := n_listings + 1;
      END IF;
    END LOOP;
  END IF;

  UPDATE public.profiles SET status = p_status::public."ProfileStatus", updated_at = now() WHERE id = p_profile;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES (CASE p_status WHEN 'active' THEN 'user_reinstated' WHEN 'suspended' THEN 'user_suspended' ELSE 'user_access_removed' END,
          'profile', p_profile, v_uid,
          jsonb_build_object('status', v_t.status),
          CASE WHEN p_status = 'deleted'
               THEN jsonb_build_object('status', p_status, 'reason', v_reason, 'listings_archived', n_listings, 'revisions_withdrawn', n_revisions)
               ELSE jsonb_build_object('status', p_status, 'reason', v_reason) END,
          CASE p_status WHEN 'active' THEN 'Account reinstated'
                        WHEN 'suspended' THEN 'Account suspended: ' || v_reason
                        ELSE 'Access removed: ' || v_reason || ' (' || n_listings || ' listing' || CASE WHEN n_listings = 1 THEN '' ELSE 's' END || ' archived)' END);

  IF p_status = 'suspended' THEN
    INSERT INTO public.job_outbox (kind, payload)
    VALUES ('notification.send', jsonb_build_object('key', 'account.suspended', 'recipient_id', p_profile, 'entity_id', p_profile,
                                                    'vars', jsonb_build_object('reason', v_reason)));
  ELSIF p_status = 'active' THEN
    INSERT INTO public.job_outbox (kind, payload)
    VALUES ('notification.send', jsonb_build_object('key', 'account.reinstated', 'recipient_id', p_profile, 'entity_id', p_profile,
                                                    'vars', '{}'::jsonb));
  END IF;

  RETURN jsonb_build_object('id', p_profile, 'status', p_status, 'previous', v_t.status, 'role', v_t.role)
         || CASE WHEN p_status = 'deleted' THEN jsonb_build_object('listings_archived', n_listings) ELSE '{}'::jsonb END;
END
$$;


--
-- Name: _settings_current(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._settings_current() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v jsonb;
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  SELECT to_jsonb(s) INTO v FROM public.system_configuration s ORDER BY s.created_at DESC, s.id DESC LIMIT 1;
  IF v IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('system_configuration'));
    SELECT to_jsonb(s) INTO v FROM public.system_configuration s ORDER BY s.created_at DESC, s.id DESC LIMIT 1;
    IF v IS NULL THEN
      INSERT INTO public.system_configuration (id) VALUES (gen_random_uuid()::text);
      SELECT to_jsonb(s) INTO v FROM public.system_configuration s ORDER BY s.created_at DESC, s.id DESC LIMIT 1;
    END IF;
  END IF;
  RETURN v;
END
$$;


--
-- Name: _settings_history(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._settings_history(p_limit integer DEFAULT 20) RETURNS TABLE(version_id text, created_at timestamp with time zone, created_by uuid, created_by_name text, note text, config jsonb)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  RETURN QUERY
  SELECT s.id, s.created_at, s.created_by_id, p.full_name,
         (SELECT a.note FROM public.audit_logs a
           WHERE a.entity_type = 'system_configuration' AND a.entity_id::text = s.id AND a.action = 'system_configuration_changed'
           ORDER BY a.created_at DESC LIMIT 1),
         to_jsonb(s)
    FROM public.system_configuration s
    LEFT JOIN public.profiles p ON p.id = s.created_by_id
   ORDER BY s.created_at DESC, s.id DESC
   LIMIT greatest(least(p_limit, 100), 1);
END
$$;


--
-- Name: _settings_save(jsonb, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._settings_save(p_patch jsonb, p_note text DEFAULT NULL::text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := public._require_staff(ARRAY['admin']);
  v_editable text[] := ARRAY[
    'offer_counter_cap', 'offer_response_hours', 'spot_check_rate', 'vat_rate', 'free_window_duration_days',
    'premium_slots_per_page', 'featured_slots_per_city', 'reveal_daily_limit', 'billing_enforce',
    'badge_fast_reply_hours', 'badge_fast_reply_min_threads',
    'banned_words_en', 'banned_words_am', 'flagged_words_en', 'flagged_words_am',
    'call_center_phone', 'company_whatsapp', 'company_telegram'];
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_cur jsonb;
  v_new jsonb;
  v_key text;
  v_changed text[] := ARRAY[]::text[];
  v_id text := gen_random_uuid()::text;
  v_old_vals jsonb := '{}'::jsonb;
  v_new_vals jsonb := '{}'::jsonb;
BEGIN
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001', DETAIL = 'patch';
  END IF;
  IF v_note IS NOT NULL AND length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001', DETAIL = 'note';
  END IF;
  FOR v_key IN SELECT jsonb_object_keys(p_patch) LOOP
    IF NOT (v_key = ANY (v_editable)) THEN
      RAISE EXCEPTION 'unknown_setting' USING ERRCODE = 'P0001', DETAIL = v_key;
    END IF;
  END LOOP;

  -- two saves queue here, so the second one copies the first one's version, not the one before it
  PERFORM pg_advisory_xact_lock(hashtext('system_configuration'));
  SELECT to_jsonb(s) INTO v_cur FROM public.system_configuration s ORDER BY s.created_at DESC, s.id DESC LIMIT 1;
  IF v_cur IS NULL THEN
    INSERT INTO public.system_configuration (id) VALUES (gen_random_uuid()::text);
    SELECT to_jsonb(s) INTO v_cur FROM public.system_configuration s ORDER BY s.created_at DESC, s.id DESC LIMIT 1;
  END IF;

  FOR v_key IN SELECT jsonb_object_keys(p_patch) LOOP
    IF (v_cur -> v_key) IS DISTINCT FROM (p_patch -> v_key) THEN
      v_changed := v_changed || v_key;
      v_old_vals := v_old_vals || jsonb_build_object(v_key, v_cur -> v_key);
      v_new_vals := v_new_vals || jsonb_build_object(v_key, p_patch -> v_key);
    END IF;
  END LOOP;
  IF cardinality(v_changed) = 0 THEN
    RAISE EXCEPTION 'no_change' USING ERRCODE = 'P0001';
  END IF;
  IF 'billing_enforce' = ANY (v_changed) AND v_note IS NULL THEN
    RAISE EXCEPTION 'reason_required' USING ERRCODE = 'P0001';
  END IF;

  v_new := v_cur || p_patch || jsonb_build_object(
    'id', v_id, 'created_at', clock_timestamp(), 'updated_at', clock_timestamp(), 'created_by_id', v_uid);
  INSERT INTO public.system_configuration SELECT (jsonb_populate_record(NULL::public.system_configuration, v_new)).*;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('system_configuration_changed', 'system_configuration', v_id::uuid, v_uid, v_old_vals, v_new_vals, v_note);
  RETURN v_id;
END
$$;


--
-- Name: _staff_assign(uuid, text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._staff_assign(p_profile uuid, p_role text, p_full_name text DEFAULT NULL::text, p_phone text DEFAULT NULL::text, p_email text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := public._require_staff(ARRAY['admin']);
  v_caller_status public."ProfileStatus";
  v_t public.profiles%ROWTYPE;
  v_old text;
  v_name text := nullif(btrim(coalesce(p_full_name, '')), '');
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_created boolean := false;
  v_constraint text;
BEGIN
  SELECT status INTO v_caller_status FROM public.profiles WHERE id = v_uid;
  IF v_caller_status <> 'active' THEN RAISE EXCEPTION 'account_suspended'; END IF;
  IF p_role IS NULL OR p_role NOT IN ('admin', 'moderator', 'finance', 'user') THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'role'; END IF;
  IF p_profile = v_uid THEN RAISE EXCEPTION 'cannot_change_own_access'; END IF;

  SELECT * INTO v_t FROM public.profiles WHERE id = p_profile FOR UPDATE;
  IF NOT FOUND THEN
    IF p_role = 'user' THEN RAISE EXCEPTION 'user_not_found' USING ERRCODE = 'P0002'; END IF;
    IF v_name IS NULL OR v_email IS NULL THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'name_and_email'; END IF;
    BEGIN
      INSERT INTO public.profiles (id, full_name, phone_number, email, role, status)
      VALUES (p_profile, v_name, v_phone, v_email, p_role::public."UserRole", 'active');
    EXCEPTION WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
      RAISE EXCEPTION '%', CASE WHEN v_constraint = 'uq_profiles_phone_number' THEN 'phone_in_use' ELSE 'email_in_use' END;
    END;
    v_created := true;
    v_old := NULL;
  ELSE
    v_old := v_t.role::text;
    IF v_old = p_role THEN RAISE EXCEPTION 'no_change'; END IF;
    IF p_role <> 'user' AND (v_t.status <> 'active' OR v_t.deleted_at IS NOT NULL) THEN RAISE EXCEPTION 'invalid_status'; END IF;
    IF p_role <> 'user' AND v_old = 'user' AND EXISTS (
         SELECT 1 FROM public.listings l WHERE l.owner_id = p_profile AND l.deleted_at IS NULL
            AND l.status NOT IN ('rejected', 'removed', 'archived', 'expired', 'rented', 'sold')) THEN
      RAISE EXCEPTION 'staff_owns_listings';
    END IF;
    IF v_old = 'admin' AND p_role <> 'admin' AND NOT EXISTS (
         SELECT 1 FROM public.profiles a WHERE a.role = 'admin' AND a.status = 'active' AND a.deleted_at IS NULL AND a.id <> p_profile) THEN
      RAISE EXCEPTION 'last_admin';
    END IF;
    UPDATE public.profiles
       SET role = p_role::public."UserRole",
           account_type = CASE WHEN p_role <> 'user' THEN NULL ELSE account_type END,
           updated_at = now()
     WHERE id = p_profile;
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES (CASE WHEN p_role = 'user' THEN 'staff_role_revoked' ELSE 'staff_role_granted' END,
          'profile', p_profile, v_uid,
          CASE WHEN v_old IS NULL THEN NULL ELSE jsonb_build_object('role', v_old) END,
          jsonb_build_object('role', p_role),
          CASE WHEN v_created THEN 'Staff invited with role ' || p_role
               ELSE 'Role changed from ' || v_old || ' to ' || p_role END);

  RETURN jsonb_build_object('id', p_profile, 'role', p_role, 'previous_role', v_old, 'created', v_created);
END
$$;


--
-- Name: _staff_entitlement_ledger(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._staff_entitlement_ledger(p_profile uuid, p_limit integer DEFAULT 50) RETURNS TABLE(id uuid, entitlement_id uuid, event text, actor_id uuid, actor_name text, listing_id uuid, at timestamp with time zone, note text, kind text, source text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT g.id, g.entitlement_id, g.event, g.actor_id, a.full_name, g.listing_id, g.at, g.note, e.kind::text, e.source::text
    FROM public.entitlement_ledger g
    JOIN public.entitlements e ON e.id = g.entitlement_id
    LEFT JOIN public.profiles a ON a.id = g.actor_id
   WHERE e.user_id = p_profile
   ORDER BY g.at DESC, g.id
   LIMIT least(greatest(coalesce(p_limit, 50), 1), 200);
END
$$;


--
-- Name: _staff_invite_check(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._staff_invite_check(p_email text, p_phone text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  RETURN jsonb_build_object(
    'email_in_use', v_email IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles p WHERE lower(p.email) = v_email),
    'phone_in_use', v_phone IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.phone_number = v_phone));
END
$$;


--
-- Name: _staff_list(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._staff_list() RETURNS TABLE(id uuid, full_name text, email text, phone_number text, role text, status text, created_at timestamp with time zone, last_sign_in_at timestamp with time zone, invited boolean)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  RETURN QUERY
  SELECT p.id, p.full_name, p.email, p.phone_number, p.role::text, p.status::text, p.created_at, b."lastSignInAt",
         (b."lastSignInAt" IS NULL)
    FROM public.profiles p
    LEFT JOIN public.ba_user b ON b.id = p.id
   WHERE p.role <> 'user'
   ORDER BY (p.role = 'admin') DESC, p.created_at;
END
$$;


--
-- Name: _staff_user_entitlements(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._staff_user_entitlements(p_profile uuid, p_limit integer DEFAULT 200) RETURNS TABLE(id uuid, kind text, category text, purpose text, duration_days integer, source text, status text, consumed_by_listing_id uuid, listing_title text, consumed_at timestamp with time zone, valid_until timestamp with time zone, created_at timestamp with time zone, order_reference text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT e.id, e.kind::text, e.category::text, e.purpose::text, e.duration_days, e.source::text, e.status::text,
         e.consumed_by_listing_id, l.title, e.consumed_at, e.valid_until, e.created_at, o.reference
    FROM public.entitlements e
    LEFT JOIN public.listings l ON l.id = e.consumed_by_listing_id
    LEFT JOIN public.order_items oi ON oi.id = e.source_order_item_id
    LEFT JOIN public.orders o ON o.id = oi.order_id
   WHERE e.user_id = p_profile
   ORDER BY e.created_at DESC, e.id
   LIMIT least(greatest(coalesce(p_limit, 200), 1), 500);
END
$$;


--
-- Name: _stamp_listing_review(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._stamp_listing_review(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  UPDATE public.listings l SET reviewed_hash = public._listing_content_hash(l) WHERE l.id = p_id;
END
$$;


--
-- Name: _start_boost(uuid, public."BoostKind", uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._start_boost(p_listing uuid, p_kind public."BoostKind", p_entitlement uuid, p_days integer) RETURNS TABLE(boost_id uuid, status text, starts_at timestamp with time zone, ends_at timestamp with time zone)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_city   uuid;
  v_start  timestamptz := now();
  v_status "BoostStatus";
  v_end    timestamptz;
  v_id     uuid;
BEGIN
  IF p_kind = 'featured' THEN
    SELECT sc.city_id INTO v_city FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id WHERE l.id = p_listing;
    PERFORM pg_advisory_xact_lock(hashtextextended('boost_featured_city:' || v_city::text, 0));
    v_start := public._featured_next_start(v_city, p_days);
  END IF;
  v_status := CASE WHEN v_start <= now() THEN 'active' ELSE 'scheduled' END;
  v_end := v_start + make_interval(days => p_days);
  INSERT INTO public.listing_boosts (listing_id, kind, entitlement_id, city_id, duration_days, starts_at, ends_at, status)
  VALUES (p_listing, p_kind, p_entitlement, v_city, p_days, v_start, v_end, v_status)
  RETURNING id INTO v_id;
  RETURN QUERY SELECT v_id, v_status::text, v_start, v_end;
END
$$;


--
-- Name: _stats_rollup(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._stats_rollup(p_days integer DEFAULT NULL::integer) RETURNS TABLE(rows_written integer, days_covered integer, partitions_made integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_tz    constant text := 'Africa/Addis_Ababa';
  v_last  timestamptz;
  v_days  integer;
  v_from  timestamptz;
  v_rows  integer;
  v_parts integer;
BEGIN
  v_parts := public._ensure_listing_event_partitions(2);
  IF p_days IS NULL THEN
    SELECT max(s.computed_at) INTO v_last FROM public.listing_daily_stats s;
    v_days := CASE WHEN v_last IS NULL THEN 2 ELSE least(60, greatest(2, ceil(extract(epoch FROM (now() - v_last)) / 86400.0)::integer + 1)) END;
  ELSE
    v_days := least(60, greatest(1, p_days));
  END IF;
  v_from := ((date_trunc('day', now() AT TIME ZONE v_tz) - make_interval(days => v_days - 1)) AT TIME ZONE v_tz);

  INSERT INTO public.listing_daily_stats AS s (listing_id, day, source, impressions, views, favorites, reveals, conversations, offers, viewings, computed_at)
  SELECT e.listing_id, (e.at AT TIME ZONE v_tz)::date, e.source,
         count(*) FILTER (WHERE e.kind = 'impression'),
         count(DISTINCT coalesce(e.actor_id::text, e.session_id::text, e.id::text)) FILTER (WHERE e.kind = 'view'),
         count(*) FILTER (WHERE e.kind = 'favorite'),
         count(DISTINCT coalesce(e.actor_id::text, e.id::text)) FILTER (WHERE e.kind = 'reveal'),
         count(*) FILTER (WHERE e.kind = 'conversation'),
         count(*) FILTER (WHERE e.kind = 'offer'),
         count(*) FILTER (WHERE e.kind = 'viewing'),
         now()
    FROM public.listing_events e
   WHERE e.at >= v_from AND EXISTS (SELECT 1 FROM public.listings l WHERE l.id = e.listing_id)
   GROUP BY e.listing_id, (e.at AT TIME ZONE v_tz)::date, e.source
  ON CONFLICT (listing_id, day, source) DO UPDATE SET
    impressions = EXCLUDED.impressions, views = EXCLUDED.views, favorites = EXCLUDED.favorites, reveals = EXCLUDED.reveals,
    conversations = EXCLUDED.conversations, offers = EXCLUDED.offers, viewings = EXCLUDED.viewings, computed_at = EXCLUDED.computed_at;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN QUERY SELECT v_rows, v_days, v_parts;
END
$$;


--
-- Name: _sub_add_period(timestamp with time zone, public."BillingPeriod"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._sub_add_period(p_from timestamp with time zone, p_period public."BillingPeriod") RETURNS timestamp with time zone
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  SELECT ((p_from AT TIME ZONE 'UTC') + CASE p_period WHEN 'monthly' THEN interval '1 month' ELSE interval '1 year' END) AT TIME ZONE 'UTC'
$$;


--
-- Name: _sub_backed_listings(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._sub_backed_listings(p_sub uuid) RETURNS TABLE(listing_id uuid, entitlement_id uuid, status text, category public."ListingCategory", purpose public."ListingPurpose", ranked_at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT l.id, e.id, l.status::text, l.category, l.purpose, l.ranked_at
    FROM public.entitlements e
    JOIN public.listings l ON l.id = e.consumed_by_listing_id
   WHERE e.subscription_id = p_sub AND e.kind = 'listing_slot' AND e.status = 'consumed'
     AND l.deleted_at IS NULL AND l.status IN ('pending_review', 'active', 'paused', 'under_offer')
$$;


--
-- Name: _sub_cancel_open_orders(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._sub_cancel_open_orders(p_sub uuid, p_action text, p_note text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  n integer;
BEGIN
  PERFORM set_config('gezalink.transition', 'order', true);
  WITH moved AS (
    UPDATE public.orders o SET status = 'cancelled', cancelled_at = now()
     WHERE o.status = 'awaiting_payment'
       AND EXISTS (SELECT 1 FROM public.order_items oi
                    WHERE oi.order_id = o.id AND oi.meta ->> 'subscription_id' = p_sub::text AND oi.meta ->> 'action' = p_action)
    RETURNING o.id, o.user_id
  ), logged AS (
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
    SELECT 'order_cancelled', 'order', m.id, m.user_id, jsonb_build_object('status', 'awaiting_payment'),
           jsonb_build_object('status', 'cancelled'), p_note FROM moved m
    RETURNING 1
  )
  SELECT count(*)::integer INTO n FROM moved;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN n;
END
$$;


--
-- Name: _sub_end(uuid, public."SubscriptionStatus", text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._sub_end(p_sub uuid, p_to public."SubscriptionStatus", p_reason text, p_trim boolean) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_from   public."SubscriptionStatus";
  v_paused integer := 0;
BEGIN
  SELECT status INTO v_from FROM public.subscriptions WHERE id = p_sub FOR UPDATE;
  IF NOT FOUND OR v_from NOT IN ('active', 'past_due') THEN RETURN 0; END IF;
  PERFORM set_config('gezalink.transition', 'subscription', true);
  UPDATE public.subscriptions SET status = p_to, ended_at = now(), end_reason = p_reason, pending_plan_id = NULL, pending_plan_at = NULL,
         updated_at = clock_timestamp()
   WHERE id = p_sub;
  PERFORM set_config('gezalink.transition', '', true);

  PERFORM public._sub_expire_available(p_sub, false, 'subscription ' || p_reason);
  PERFORM public._sub_cancel_open_orders(p_sub, 'renew', 'subscription ' || p_reason);
  IF p_trim THEN
    v_paused := public._sub_trim_listings(p_sub, 0, 'subscription ' || p_reason);
  END IF;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('subscription_' || p_to::text, 'subscription', p_sub, NULL, jsonb_build_object('status', v_from),
          jsonb_build_object('status', p_to, 'reason', p_reason, 'paused', v_paused), p_reason);
  RETURN v_paused;
END
$$;


--
-- Name: _sub_expire_available(uuid, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._sub_expire_available(p_sub uuid, p_slots_only boolean, p_note text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  n integer;
BEGIN
  PERFORM set_config('gezalink.transition', 'entitlement', true);
  WITH moved AS (
    UPDATE public.entitlements e SET status = 'expired'
     WHERE e.subscription_id = p_sub AND e.status = 'available' AND (NOT p_slots_only OR e.kind = 'listing_slot')
    RETURNING e.id
  ), logged AS (
    INSERT INTO public.entitlement_ledger (entitlement_id, event, note) SELECT m.id, 'expired', p_note FROM moved m RETURNING 1
  )
  SELECT count(*)::integer INTO n FROM moved;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN n;
END
$$;


--
-- Name: _sub_grace_days(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._sub_grace_days() RETURNS integer
    LANGUAGE sql IMMUTABLE
    AS $$ SELECT 7 $$;


--
-- Name: _sub_mint_credits(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._sub_mint_credits(p_sub uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  s       public.subscriptions%ROWTYPE;
  v_cred  jsonb;
  v_end   timestamptz;
  v_made  integer := 0;
  v_ids   uuid[];
  v_n     integer;
  v_kind  text;
  v_dur   integer;
BEGIN
  LOOP
    SELECT * INTO s FROM public.subscriptions WHERE id = p_sub FOR UPDATE;
    EXIT WHEN NOT FOUND OR s.status <> 'active' OR s.credits_window_end >= s.current_period_end OR s.credits_window_end > now();
    v_end := least(public._sub_add_period(s.credits_window_end, 'monthly'), s.current_period_end);
    IF v_end > now() THEN
      SELECT pl.monthly_boost_credits INTO v_cred FROM public.plans pl WHERE pl.id = s.plan_id;
      FOREACH v_kind IN ARRAY ARRAY['premium', 'featured', 'refresh'] LOOP
        v_n := coalesce((v_cred ->> v_kind)::integer, 0);
        CONTINUE WHEN v_n < 1;
        v_dur := CASE WHEN v_kind = 'refresh' THEN NULL ELSE 7 END;
        WITH ins AS (
          INSERT INTO public.entitlements (user_id, kind, duration_days, source, subscription_id, valid_until)
          SELECT s.user_id, CASE v_kind WHEN 'premium' THEN 'boost_premium' WHEN 'featured' THEN 'boost_featured' ELSE 'refresh' END::"EntitlementKind",
                 v_dur, 'subscription', p_sub, v_end
            FROM generate_series(1, v_n)
          RETURNING id
        )
        SELECT array_agg(id) INTO v_ids FROM ins;
        PERFORM public._ent_log(i, 'granted', NULL, NULL, 'monthly credit') FROM unnest(v_ids) AS i;
        v_made := v_made + v_n;
      END LOOP;
    END IF;
    UPDATE public.subscriptions SET credits_window_end = v_end, updated_at = clock_timestamp() WHERE id = p_sub;
  END LOOP;
  RETURN v_made;
END
$$;


--
-- Name: _sub_notice(uuid, text, uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._sub_notice(p_user uuid, p_key text, p_entity uuid, p_vars jsonb) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  INSERT INTO public.job_outbox (kind, payload)
  VALUES ('notification.send', jsonb_build_object('key', p_key, 'recipient_id', p_user, 'entity_id', p_entity, 'vars', p_vars))
$$;


--
-- Name: _sub_open_renewal_order(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._sub_open_renewal_order(p_sub uuid) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT o.id FROM public.orders o
   WHERE o.status IN ('awaiting_payment', 'payment_submitted', 'rejected')
     AND EXISTS (SELECT 1 FROM public.order_items oi
                  WHERE oi.order_id = o.id AND oi.meta ->> 'subscription_id' = p_sub::text AND oi.meta ->> 'action' = 'renew')
   ORDER BY o.created_at DESC LIMIT 1
$$;


--
-- Name: _sub_prorata_credits(uuid, uuid, numeric, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._sub_prorata_credits(p_old_sub uuid, p_user uuid, p_fraction numeric, p_until timestamp with time zone) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_quota integer;
  v_n     integer;
  v_made  integer := 0;
  v_ids   uuid[];
BEGIN
  SELECT coalesce(pl.listing_quota, 0) INTO v_quota
    FROM public.subscriptions s JOIN public.plans pl ON pl.id = s.plan_id WHERE s.id = p_old_sub;
  v_n := floor(v_quota * p_fraction)::integer;
  IF v_n > 0 THEN
    WITH ins AS (
      INSERT INTO public.entitlements (user_id, kind, duration_days, source, valid_until)
      SELECT p_user, 'listing_slot', 30, 'credit', p_until FROM generate_series(1, v_n) RETURNING id
    )
    SELECT array_agg(id) INTO v_ids FROM ins;
    PERFORM public._ent_log(i, 'granted', NULL, NULL, 'upgrade credit') FROM unnest(v_ids) AS i;
    v_made := v_n;
  END IF;

  WITH moved AS (
    UPDATE public.entitlements e SET source = 'credit', subscription_id = NULL, valid_until = p_until
     WHERE e.subscription_id = p_old_sub AND e.status = 'available' AND e.kind IN ('boost_premium', 'boost_featured', 'refresh')
       AND (e.valid_until IS NULL OR e.valid_until > now())
    RETURNING e.id
  ), logged AS (
    INSERT INTO public.entitlement_ledger (entitlement_id, event, note) SELECT m.id, 'granted', 'carried over at upgrade' FROM moved m RETURNING 1
  )
  SELECT v_made + count(*)::integer INTO v_made FROM moved;
  RETURN v_made;
END
$$;


--
-- Name: _sub_set_expiry(uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._sub_set_expiry(p_sub uuid, p_to timestamp with time zone) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  n integer;
BEGIN
  UPDATE public.listings l SET expires_at = p_to, updated_at = now()
   WHERE l.id IN (SELECT b.listing_id FROM public._sub_backed_listings(p_sub) b WHERE b.status IN ('active', 'paused', 'under_offer'))
     AND l.expires_at IS DISTINCT FROM p_to;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE public.entitlements e SET valid_until = p_to
   WHERE e.subscription_id = p_sub AND e.kind = 'listing_slot' AND e.status = 'consumed' AND e.valid_until IS DISTINCT FROM p_to;
  RETURN n;
END
$$;


--
-- Name: _sub_sync_slots(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._sub_sync_slots(p_sub uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  s       public.subscriptions%ROWTYPE;
  v_quota integer;
  v_live  integer;
  v_avail integer;
  v_want  integer;
  v_days  integer;
  v_ids   uuid[];
BEGIN
  SELECT * INTO s FROM public.subscriptions WHERE id = p_sub FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;
  IF s.status <> 'active' THEN
    PERFORM public._sub_expire_available(p_sub, true, 'subscription is not active');
    RETURN 0;
  END IF;

  SELECT coalesce(pl.listing_quota, 0) INTO v_quota FROM public.plans pl WHERE pl.id = s.plan_id;
  SELECT count(*)::integer INTO v_live FROM public._sub_backed_listings(p_sub);
  SELECT count(*)::integer INTO v_avail FROM public.entitlements e
   WHERE e.subscription_id = p_sub AND e.kind = 'listing_slot' AND e.status = 'available';
  v_want := greatest(v_quota - v_live, 0);
  v_days := greatest(1, ceil(extract(epoch FROM (s.current_period_end - now())) / 86400)::integer);

  UPDATE public.entitlements e SET valid_until = s.current_period_end, duration_days = v_days
   WHERE e.subscription_id = p_sub AND e.kind = 'listing_slot' AND e.status = 'available'
     AND (e.valid_until IS DISTINCT FROM s.current_period_end OR e.duration_days IS DISTINCT FROM v_days);

  IF v_avail < v_want THEN
    WITH ins AS (
      INSERT INTO public.entitlements (user_id, kind, duration_days, source, subscription_id, valid_until)
      SELECT s.user_id, 'listing_slot', v_days, 'subscription', p_sub, s.current_period_end FROM generate_series(1, v_want - v_avail)
      RETURNING id
    )
    SELECT array_agg(id) INTO v_ids FROM ins;
    PERFORM public._ent_log(i, 'granted', NULL, NULL, 'subscription slot') FROM unnest(v_ids) AS i;
  ELSIF v_avail > v_want THEN
    PERFORM set_config('gezalink.transition', 'entitlement', true);
    WITH moved AS (
      UPDATE public.entitlements e SET status = 'expired'
       WHERE e.id IN (SELECT x.id FROM public.entitlements x
                       WHERE x.subscription_id = p_sub AND x.kind = 'listing_slot' AND x.status = 'available'
                       ORDER BY x.created_at DESC, x.id LIMIT v_avail - v_want)
      RETURNING e.id
    )
    INSERT INTO public.entitlement_ledger (entitlement_id, event, note) SELECT m.id, 'expired', 'above the plan quota' FROM moved m;
    PERFORM set_config('gezalink.transition', '', true);
  END IF;
  RETURN v_want;
END
$$;


--
-- Name: _sub_trim_listings(uuid, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._sub_trim_listings(p_sub uuid, p_keep integer, p_note text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  s       public.subscriptions%ROWTYPE;
  r       record;
  v_n     integer := 0;
  v_paused integer := 0;
  v_taken record;
BEGIN
  SELECT * INTO s FROM public.subscriptions WHERE id = p_sub;
  IF NOT FOUND THEN RETURN 0; END IF;
  PERFORM public._sub_expire_available(p_sub, true, p_note);

  FOR r IN
    SELECT b.* FROM public._sub_backed_listings(p_sub) b ORDER BY b.ranked_at ASC NULLS LAST, b.listing_id
  LOOP
    v_n := v_n + 1;
    IF v_n <= p_keep OR r.status = 'pending_review' THEN CONTINUE; END IF;

    -- the slot the listing held has done its work; the unique index allows one consumed slot per listing
    PERFORM set_config('gezalink.transition', 'entitlement', true);
    UPDATE public.entitlements SET status = 'expired' WHERE id = r.entitlement_id;
    PERFORM set_config('gezalink.transition', '', true);
    PERFORM public._ent_log(r.entitlement_id, 'expired', NULL, r.listing_id, p_note);

    SELECT t.* INTO v_taken FROM public._take_entitlement(s.user_id, 'listing_slot', r.category, r.purpose, r.listing_id, NULL) t;
    IF v_taken.entitlement_id IS NOT NULL THEN
      UPDATE public.listings SET expires_at = now() + make_interval(days => v_taken.duration_days), updated_at = now()
       WHERE id = r.listing_id;
    ELSE
      IF r.status = 'active' THEN
        PERFORM set_config('gezalink.transition', 'listing', true);
        UPDATE public.listings SET status = 'paused', updated_at = now() WHERE id = r.listing_id;
        PERFORM set_config('gezalink.transition', '', true);
        INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
        VALUES ('listing_paused_by_plan', 'listing', r.listing_id, NULL, jsonb_build_object('status', 'active'),
                jsonb_build_object('status', 'paused'), p_note);
        v_paused := v_paused + 1;
      END IF;
      UPDATE public.listings SET expires_at = now(), updated_at = now() WHERE id = r.listing_id;
    END IF;
  END LOOP;
  RETURN v_paused;
END
$$;


--
-- Name: _submit_offer(uuid, numeric, date, integer, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._submit_offer(p_listing uuid, p_amount numeric, p_move_in_date date DEFAULT NULL::date, p_lease_term_months integer DEFAULT NULL::integer, p_financing_note text DEFAULT NULL::text, p_message text DEFAULT NULL::text) RETURNS TABLE(offer_id uuid, conversation_id uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid     uuid := public._chat_uid();
  v_l       record;
  v_conv    uuid;
  v_id      uuid;
  v_today   date := (now() AT TIME ZONE 'Africa/Addis_Ababa')::date;
  v_fin     text := nullif(btrim(coalesce(p_financing_note, '')), '');
  v_msg     text := nullif(btrim(coalesce(p_message, '')), '');
BEGIN
  -- a share lock: a concurrent acceptance holds the row for update, so an offer cannot slip in beside the acceptance and miss being declined
  SELECT l.id, l.owner_id, l.status, l.deleted_at, l.price, l.purpose INTO v_l FROM public.listings l WHERE l.id = p_listing FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_l.owner_id = v_uid THEN
    RAISE EXCEPTION 'cannot_offer_own_listing';
  END IF;
  IF v_l.deleted_at IS NULL AND v_l.status = 'under_offer' THEN
    RAISE EXCEPTION 'listing_under_offer';
  END IF;
  IF v_l.deleted_at IS NOT NULL OR v_l.status <> 'active' THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;
  IF NOT public._has_verified_phone(v_uid) THEN
    RAISE EXCEPTION 'phone_not_verified';
  END IF;
  IF public._pair_blocked(v_uid, v_l.owner_id) THEN
    RAISE EXCEPTION 'conversation_blocked';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'invalid_offer';
  END IF;
  IF NOT public._offer_amount_ok(v_l.price, p_amount) THEN
    RAISE EXCEPTION 'offer_amount_out_of_range';
  END IF;
  IF v_l.purpose = 'rent' THEN
    IF p_move_in_date IS NULL OR p_move_in_date < v_today OR p_move_in_date > v_today + 366
       OR p_lease_term_months IS NULL OR p_lease_term_months NOT BETWEEN 1 AND 120 THEN
      RAISE EXCEPTION 'invalid_offer';
    END IF;
    v_fin := NULL;
  ELSE
    p_move_in_date := NULL;
    p_lease_term_months := NULL;
  END IF;
  IF (v_fin IS NOT NULL AND char_length(v_fin) > 300) OR (v_msg IS NOT NULL AND char_length(v_msg) > 500) THEN
    RAISE EXCEPTION 'invalid_offer';
  END IF;
  IF EXISTS (SELECT 1 FROM public.offers o WHERE o.listing_id = p_listing AND o.seeker_id = v_uid AND o.status IN ('pending', 'countered')) THEN
    RAISE EXCEPTION 'offer_already_open';
  END IF;

  SELECT oc.conversation_id INTO v_conv FROM public._open_conversation(p_listing) oc;

  INSERT INTO public.offers (listing_id, conversation_id, seeker_id, lister_id, amount, purpose, asking_price, move_in_date, lease_term_months,
                             financing_note, message, last_actor_id, expires_at)
  VALUES (p_listing, v_conv, v_uid, v_l.owner_id, p_amount, v_l.purpose, v_l.price, p_move_in_date, p_lease_term_months,
          v_fin, v_msg, v_uid, clock_timestamp() + public._offer_response_interval())
  ON CONFLICT (listing_id, seeker_id) WHERE status IN ('pending', 'countered') DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'offer_already_open';
  END IF;
  PERFORM public._offer_log(v_id, v_uid, 'submitted', p_amount, v_msg);
  RETURN QUERY SELECT v_id, v_conv;
END
$$;


--
-- Name: _subscription_renewals_due(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._subscription_renewals_due() RETURNS TABLE(subscription_id uuid, user_id uuid, plan_id uuid, billing_period public."BillingPeriod", current_period_end timestamp with time zone, due_window text, open_order_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT s.id, s.user_id, coalesce(s.pending_plan_id, s.plan_id), s.billing_period, s.current_period_end, w.due_window,
         public._sub_open_renewal_order(s.id)
    FROM public.subscriptions s
    CROSS JOIN LATERAL (
      SELECT CASE
        WHEN s.status = 'active' AND NOT s.cancel_at_period_end AND s.current_period_end > now() + interval '1 day'
             AND s.current_period_end <= now() + interval '7 days' AND s.renewal_notified_7d_for IS DISTINCT FROM s.current_period_end THEN '7d'
        WHEN s.status = 'active' AND NOT s.cancel_at_period_end AND s.current_period_end > now()
             AND s.current_period_end <= now() + interval '1 day' AND s.renewal_notified_1d_for IS DISTINCT FROM s.current_period_end THEN '1d'
        WHEN s.status = 'past_due' AND public._sub_open_renewal_order(s.id) IS NULL THEN 'past_due'
      END AS due_window
    ) w
   WHERE w.due_window IS NOT NULL
   ORDER BY s.current_period_end, s.id
$$;


--
-- Name: _subscription_tick(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._subscription_tick() RETURNS TABLE(past_due integer, lapsed integer, cancelled integer, plan_changes integer, credit_windows integer, listings_paused integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  r        record;
  v_pd     integer := 0;
  v_lp     integer := 0;
  v_ca     integer := 0;
  v_pc     integer := 0;
  v_cw     integer := 0;
  v_paused integer := 0;
  v_p      integer;
  v_grace  timestamptz;
  v_quota  integer;
BEGIN
  FOR r IN SELECT s.id, s.user_id, s.cancel_at_period_end, s.current_period_end FROM public.subscriptions s
            WHERE s.status = 'active' AND s.current_period_end <= now() ORDER BY s.current_period_end, s.id FOR UPDATE
  LOOP
    IF r.cancel_at_period_end THEN
      PERFORM public._sub_end(r.id, 'cancelled', 'cancelled', false);
      PERFORM public._sub_notice(r.user_id, 'subscription.cancelled', r.id, '{}'::jsonb);
      v_ca := v_ca + 1;
    ELSE
      v_grace := r.current_period_end + make_interval(days => public._sub_grace_days());
      PERFORM set_config('gezalink.transition', 'subscription', true);
      UPDATE public.subscriptions SET status = 'past_due', grace_until = v_grace, updated_at = clock_timestamp() WHERE id = r.id;
      PERFORM set_config('gezalink.transition', '', true);
      PERFORM public._sub_set_expiry(r.id, v_grace);
      PERFORM public._sub_sync_slots(r.id);
      INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value)
      VALUES ('subscription_past_due', 'subscription', r.id, NULL, jsonb_build_object('status', 'active'),
              jsonb_build_object('status', 'past_due', 'grace_until', v_grace));
      PERFORM public._sub_notice(r.user_id, 'subscription.past_due', r.id, jsonb_build_object('grace_days', public._sub_grace_days()));
      v_pd := v_pd + 1;
    END IF;
  END LOOP;

  FOR r IN SELECT s.id, s.user_id FROM public.subscriptions s
            WHERE s.status = 'past_due' AND s.grace_until <= now() ORDER BY s.grace_until, s.id FOR UPDATE
  LOOP
    v_p := public._sub_end(r.id, 'lapsed', 'lapsed', true);
    PERFORM public._sub_notice(r.user_id, 'subscription.lapsed', r.id, jsonb_build_object('paused', v_p));
    v_lp := v_lp + 1;
    v_paused := v_paused + v_p;
  END LOOP;

  FOR r IN SELECT s.id, s.user_id, s.pending_plan_id FROM public.subscriptions s
            WHERE s.status = 'active' AND s.pending_plan_id IS NOT NULL AND s.pending_plan_at <= now() ORDER BY s.pending_plan_at, s.id FOR UPDATE
  LOOP
    UPDATE public.subscriptions SET plan_id = r.pending_plan_id, pending_plan_id = NULL, pending_plan_at = NULL, updated_at = clock_timestamp()
     WHERE id = r.id;
    SELECT coalesce(pl.listing_quota, 0) INTO v_quota FROM public.plans pl WHERE pl.id = r.pending_plan_id;
    v_p := public._sub_trim_listings(r.id, v_quota, 'subscription downgraded');
    PERFORM public._sub_sync_slots(r.id);
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
    VALUES ('subscription_downgraded', 'subscription', r.id, NULL, jsonb_build_object('plan', r.pending_plan_id, 'paused', v_p));
    v_pc := v_pc + 1;
    v_paused := v_paused + v_p;
  END LOOP;

  FOR r IN SELECT s.id FROM public.subscriptions s
            WHERE s.status = 'active' AND s.credits_window_end <= now() AND s.credits_window_end < s.current_period_end ORDER BY s.id
  LOOP
    PERFORM public._sub_mint_credits(r.id);
    v_cw := v_cw + 1;
  END LOOP;

  RETURN QUERY SELECT v_pd, v_lp, v_ca, v_pc, v_cw, v_paused;
END
$$;


--
-- Name: _take_entitlement(uuid, public."EntitlementKind", public."ListingCategory", public."ListingPurpose", uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._take_entitlement(p_user uuid, p_kind public."EntitlementKind", p_category public."ListingCategory", p_purpose public."ListingPurpose", p_listing uuid, p_actor uuid) RETURNS TABLE(entitlement_id uuid, source text, duration_days integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_id    uuid;
  v_src   public."EntitlementSource";
  v_days  integer;
  v_round integer := 0;
  v_claimed integer;
BEGIN
  LOOP
    v_round := v_round + 1;
    IF v_round > 25 THEN
      -- a user spending more than 25 rows from under themselves in one call is a bug, not contention
      RAISE EXCEPTION 'entitlement_busy' USING ERRCODE = 'P0001';
    END IF;

    SELECT n.entitlement_id INTO v_id FROM public._next_entitlement(p_user, p_kind, p_category, p_purpose) n;
    IF v_id IS NULL THEN
      RETURN;
    END IF;

    PERFORM set_config('gezalink.transition', 'entitlement', true);
    UPDATE public.entitlements e
       SET status = 'consumed', consumed_by_listing_id = p_listing, consumed_at = now()
     WHERE e.id = v_id AND e.status = 'available' AND (e.valid_until IS NULL OR e.valid_until > now())
    RETURNING e.source, e.duration_days INTO v_src, v_days;
    GET DIAGNOSTICS v_claimed = ROW_COUNT;
    PERFORM set_config('gezalink.transition', '', true);

    IF v_claimed = 1 THEN
      PERFORM public._ent_log(v_id, 'consumed', p_actor, p_listing, NULL);
      RETURN QUERY SELECT v_id, v_src::text, v_days;
      RETURN;
    END IF;
    -- someone else took it between the pick and the claim: pick again
  END LOOP;
END
$$;


--
-- Name: _transition_listing(uuid, public."ListingStatus", public."ListingStatus"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._transition_listing(p_id uuid, p_to public."ListingStatus", p_from public."ListingStatus" DEFAULT NULL::public."ListingStatus") RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_cur public."ListingStatus";
BEGIN
  SELECT l.status INTO v_cur FROM public.listings l WHERE l.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_cur IS NOT DISTINCT FROM p_to OR (p_from IS NOT NULL AND v_cur IS DISTINCT FROM p_from) THEN
    RETURN false;
  END IF;
  PERFORM set_config('gezalink.transition', 'listing', true);
  UPDATE public.listings SET status = p_to, updated_at = now() WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN true;
END
$$;


--
-- Name: _transition_listings(uuid[], public."ListingStatus", public."ListingStatus"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._transition_listings(p_ids uuid[], p_to public."ListingStatus", p_from public."ListingStatus") RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_n integer;
BEGIN
  PERFORM set_config('gezalink.transition', 'listing', true);
  UPDATE public.listings SET status = p_to, updated_at = now()
   WHERE id = ANY (p_ids) AND status = p_from AND p_from IS DISTINCT FROM p_to;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN v_n;
END
$$;


--
-- Name: _transition_verification(uuid, public."VerificationStatus", public."VerificationStatus"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._transition_verification(p_id uuid, p_to public."VerificationStatus", p_from public."VerificationStatus" DEFAULT NULL::public."VerificationStatus") RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_cur public."VerificationStatus";
BEGIN
  SELECT v.status INTO v_cur FROM public.verifications v WHERE v.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'verification_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_cur IS NOT DISTINCT FROM p_to OR (p_from IS NOT NULL AND v_cur IS DISTINCT FROM p_from) THEN
    RETURN false;
  END IF;
  PERFORM set_config('gezalink.transition', 'verification', true);
  UPDATE public.verifications SET status = p_to, updated_at = now() WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN true;
END
$$;


--
-- Name: _unblock_user(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._unblock_user(p_blocked uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := public._chat_uid();
  v_id  uuid;
BEGIN
  DELETE FROM public.user_blocks WHERE blocker_id = v_uid AND blocked_id = p_blocked;
  FOR v_id IN SELECT c.id FROM public.conversations c
               WHERE (c.seeker_id = v_uid AND c.lister_id = p_blocked) OR (c.seeker_id = p_blocked AND c.lister_id = v_uid) ORDER BY c.id LOOP
    PERFORM public._conversation_sync(v_id);
  END LOOP;
END
$$;


--
-- Name: _update_notification_template(text, text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._update_notification_template(p_key text, p_channel text, p_locale text, p_title text, p_body text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := public._require_staff(ARRAY['admin']);
  v_old record;
BEGIN
  SELECT t.title, t.body INTO v_old FROM public.notification_templates t WHERE t.key = p_key AND t.channel = p_channel AND t.locale = p_locale FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'template_not_found' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.notification_templates SET title = p_title, body = p_body, updated_at = now(), updated_by = v_uid
   WHERE key = p_key AND channel = p_channel AND locale = p_locale;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('notification_template_edited', 'notification_template', md5(p_key || '|' || p_channel || '|' || p_locale)::uuid, v_uid,
          jsonb_build_object('title', v_old.title, 'body', v_old.body), jsonb_build_object('title', p_title, 'body', p_body),
          p_key || ' ' || p_channel || ' ' || p_locale);
  RETURN true;
END
$$;


--
-- Name: _user_detail(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._user_detail(p_profile uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid uuid := public._require_staff(ARRAY['admin', 'moderator', 'finance']);
  v_role text;
  v_p public.profiles%ROWTYPE;
  v_mod boolean;
  v_money boolean;
BEGIN
  SELECT role::text INTO v_role FROM public.profiles WHERE id = v_uid;
  v_mod := v_role IN ('admin', 'moderator');
  v_money := v_role IN ('admin', 'finance');
  SELECT * INTO v_p FROM public.profiles WHERE id = p_profile;
  IF NOT FOUND THEN RAISE EXCEPTION 'user_not_found' USING ERRCODE = 'P0002'; END IF;

  RETURN jsonb_build_object(
    'profile', jsonb_build_object(
      'id', v_p.id, 'full_name', v_p.full_name, 'email', v_p.email, 'phone_number', v_p.phone_number,
      'role', v_p.role, 'account_type', v_p.account_type, 'status', v_p.status, 'deleted_at', v_p.deleted_at,
      'created_at', v_p.created_at, 'updated_at', v_p.updated_at,
      'last_sign_in_at', (SELECT b."lastSignInAt" FROM public.ba_user b WHERE b.id = v_p.id),
      'trust_badges', to_jsonb(public._profile_trust_badges(v_p.id)),
      'member_badge', public._profile_member_badge(v_p.id),
      'agency', (SELECT jsonb_build_object('business_name', a.business_name, 'slug', a.slug) FROM public.agency_profiles a WHERE a.profile_id = v_p.id)),
    'verifications', CASE WHEN v_mod THEN coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', v.id, 'kind', v.kind, 'status', v.status, 'reason_code', v.reason_code,
                                          'expires_on', v.expires_on, 'reviewed_at', v.reviewed_at, 'created_at', v.created_at)
                       ORDER BY v.created_at DESC)
        FROM public.verifications v WHERE v.profile_id = p_profile), '[]'::jsonb) END,
    'listings', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'status', x.status, 'created_at', x.created_at,
                                          'expires_at', x.expires_at) ORDER BY x.created_at DESC)
        FROM (SELECT l.id, l.title, l.status, l.created_at, l.expires_at FROM public.listings l
               WHERE l.owner_id = p_profile AND l.deleted_at IS NULL ORDER BY l.created_at DESC LIMIT 25) x), '[]'::jsonb),
    'listings_total', (SELECT count(*) FROM public.listings l WHERE l.owner_id = p_profile AND l.deleted_at IS NULL),
    'listings_active', (SELECT count(*) FROM public.listings l WHERE l.owner_id = p_profile AND l.deleted_at IS NULL AND l.status = 'active'),
    'listings_open', (SELECT count(*) FROM public.listings l WHERE l.owner_id = p_profile AND l.deleted_at IS NULL AND l.status NOT IN ('rented', 'sold', 'removed', 'archived')),
    'orders', CASE WHEN v_money THEN coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', x.id, 'reference', x.reference, 'status', x.status, 'total', x.total,
                                          'currency', x.currency, 'created_at', x.created_at) ORDER BY x.created_at DESC)
        FROM (SELECT o.id, o.reference, o.status, o.total, o.currency, o.created_at FROM public.orders o
               WHERE o.user_id = p_profile ORDER BY o.created_at DESC LIMIT 15) x), '[]'::jsonb) END,
    'subscriptions', CASE WHEN v_money THEN coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', x.id, 'plan_code', x.code, 'plan_name', x.name_en, 'status', x.status,
                                          'billing_period', x.billing_period, 'current_period_end', x.current_period_end,
                                          'grace_until', x.grace_until, 'ended_at', x.ended_at, 'end_reason', x.end_reason)
                       ORDER BY x.created_at DESC)
        FROM (SELECT s.id, pl.code, pl.name_en, s.status, s.billing_period, s.current_period_end, s.grace_until, s.ended_at,
                     s.end_reason, s.created_at
                FROM public.subscriptions s JOIN public.plans pl ON pl.id = s.plan_id
               WHERE s.user_id = p_profile ORDER BY s.created_at DESC LIMIT 10) x), '[]'::jsonb) END,
    'reports', CASE WHEN v_mod THEN jsonb_build_object(
      'listing', coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', x.id, 'listing_id', x.listing_id, 'listing_title', x.title, 'reasons', x.reasons,
                                            'status', x.status, 'created_at', x.created_at) ORDER BY x.created_at DESC)
          FROM (SELECT r.id, r.listing_id, l.title, r.reasons, r.status, r.created_at FROM public.listing_reports r
                  JOIN public.listings l ON l.id = r.listing_id WHERE l.owner_id = p_profile
                 ORDER BY r.created_at DESC LIMIT 15) x), '[]'::jsonb),
      'message', coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', x.id, 'conversation_id', x.conversation_id, 'reason', x.reason,
                                            'status', x.status, 'created_at', x.created_at) ORDER BY x.created_at DESC)
          FROM (SELECT mr.id, mr.conversation_id, mr.reason, mr.status, mr.created_at FROM public.message_reports mr
                  JOIN public.messages m ON m.id = mr.message_id WHERE m.sender_id = p_profile
                 ORDER BY mr.created_at DESC LIMIT 15) x), '[]'::jsonb)) END,
    'audit', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', x.id, 'action', x.action, 'entity_type', x.entity_type, 'actor_id', x.actor_id,
                                          'actor_name', x.actor_name, 'old_value', x.old_value, 'new_value', x.new_value,
                                          'note', x.note, 'created_at', x.created_at) ORDER BY x.created_at DESC)
        FROM (SELECT a.id, a.action, a.entity_type, a.actor_id, ap.full_name AS actor_name, a.old_value, a.new_value, a.note, a.created_at
                FROM public.audit_logs a LEFT JOIN public.profiles ap ON ap.id = a.actor_id
               WHERE (a.actor_id = p_profile OR (a.entity_type = 'profile' AND a.entity_id = p_profile))
                 AND (v_role = 'admin' OR a.actor_id = v_uid)
               ORDER BY a.created_at DESC LIMIT 30) x), '[]'::jsonb),
    'audit_scope', CASE WHEN v_role = 'admin' THEN 'all' ELSE 'own' END);
END
$$;


--
-- Name: _users_search(text, text, text, text, text, text, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._users_search(p_q text DEFAULT NULL::text, p_role text DEFAULT NULL::text, p_account_type text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_badge text DEFAULT NULL::text, p_plan text DEFAULT NULL::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0) RETURNS TABLE(id uuid, full_name text, email text, phone_number text, role text, account_type text, status text, created_at timestamp with time zone, trust_badges text[], plan_code text, plan_status text, listings_total integer, reports_open integer, total_count bigint)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
DECLARE
  v_q text := nullif(btrim(coalesce(p_q, '')), '');
  v_like text;
  v_uuid uuid;
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator', 'finance']);
  IF p_role IS NOT NULL AND p_role NOT IN ('admin', 'moderator', 'finance', 'user', 'staff') THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'role'; END IF;
  IF p_account_type IS NOT NULL AND p_account_type NOT IN ('individual', 'agency', 'none') THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'account_type'; END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('active', 'suspended', 'deleted') THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'status'; END IF;
  IF p_badge IS NOT NULL AND p_badge NOT IN ('phone_verified', 'verified_owner', 'verified_agency', 'none') THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'badge'; END IF;
  IF v_q IS NOT NULL THEN
    v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    IF v_q ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN v_uuid := v_q::uuid; END IF;
  END IF;

  RETURN QUERY
  WITH hit AS (
    SELECT p.id AS pid, count(*) OVER () AS total
      FROM public.profiles p
     WHERE (p_role IS NULL OR (p_role = 'staff' AND p.role <> 'user') OR p.role::text = p_role)
       AND (p_account_type IS NULL OR (p_account_type = 'none' AND p.account_type IS NULL) OR p.account_type::text = p_account_type)
       AND (p_status IS NULL OR p.status::text = p_status)
       AND (v_q IS NULL OR p.id = v_uuid
            OR p.full_name ILIKE v_like OR p.email ILIKE v_like OR p.phone_number ILIKE v_like)
       AND (p_badge IS NULL
            OR (p_badge = 'none' AND cardinality(public._profile_trust_badges(p.id)) = 0)
            OR p_badge = ANY (public._profile_trust_badges(p.id)))
       AND (p_plan IS NULL
            OR (p_plan = 'none' AND NOT EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.user_id = p.id AND s.status IN ('active', 'past_due')))
            OR EXISTS (SELECT 1 FROM public.subscriptions s JOIN public.plans pl ON pl.id = s.plan_id
                        WHERE s.user_id = p.id AND s.status IN ('active', 'past_due') AND pl.code = p_plan))
     ORDER BY p.created_at DESC, p.id
     LIMIT v_limit OFFSET v_offset)
  SELECT p.id, p.full_name, p.email, p.phone_number, p.role::text, p.account_type::text, p.status::text, p.created_at,
         public._profile_trust_badges(p.id),
         sub.code, sub.status,
         (SELECT count(*)::integer FROM public.listings l WHERE l.owner_id = p.id AND l.deleted_at IS NULL),
         ((SELECT count(*) FROM public.listing_reports r JOIN public.listings l ON l.id = r.listing_id
            WHERE l.owner_id = p.id AND r.status = 'pending')
          + (SELECT count(*) FROM public.message_reports mr JOIN public.messages m ON m.id = mr.message_id
              WHERE m.sender_id = p.id AND mr.status = 'open'))::integer,
         h.total
    FROM hit h
    JOIN public.profiles p ON p.id = h.pid
    LEFT JOIN LATERAL (
      SELECT pl.code, s.status::text AS status FROM public.subscriptions s JOIN public.plans pl ON pl.id = s.plan_id
       WHERE s.user_id = p.id AND s.status IN ('active', 'past_due') ORDER BY s.created_at DESC LIMIT 1) sub ON true
   ORDER BY p.created_at DESC, p.id;
END
$_$;


--
-- Name: _viewing_build_slots(timestamp with time zone[], timestamp with time zone[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._viewing_build_slots(p_starts timestamp with time zone[], p_ends timestamp with time zone[]) RETURNS tstzrange[]
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public'
    AS $$
DECLARE
  v_slots tstzrange[];
  v_now   timestamptz := clock_timestamp();
BEGIN
  IF p_starts IS NULL OR p_ends IS NULL OR cardinality(p_starts) <> cardinality(p_ends) OR cardinality(p_starts) NOT BETWEEN 1 AND 3
     OR EXISTS (SELECT 1 FROM unnest(p_starts, p_ends) AS t(s, e) WHERE s IS NULL OR e IS NULL OR e <= s) THEN
    RAISE EXCEPTION 'viewing_slots_invalid';
  END IF;
  SELECT array_agg(tstzrange(t.s, t.e, '[)') ORDER BY t.s) INTO v_slots FROM unnest(p_starts, p_ends) AS t(s, e);
  IF NOT public._viewing_slots_shape_ok(v_slots) THEN
    RAISE EXCEPTION 'viewing_slots_invalid';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_slots) s WHERE lower(s) < v_now + public._viewing_min_lead()) THEN
    RAISE EXCEPTION 'viewing_slot_too_soon';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_slots) s WHERE lower(s) > v_now + public._viewing_max_ahead()) THEN
    RAISE EXCEPTION 'viewing_slot_too_far';
  END IF;
  RETURN v_slots;
END
$$;


--
-- Name: _viewing_slots_shape_ok(tstzrange[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._viewing_slots_shape_ok(p_slots tstzrange[]) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT p_slots IS NOT NULL
     AND cardinality(p_slots) BETWEEN 1 AND 3
     AND NOT EXISTS (
       SELECT 1 FROM unnest(p_slots) AS s
        WHERE s IS NULL OR isempty(s) OR lower_inf(s) OR upper_inf(s) OR NOT lower_inc(s) OR upper_inc(s)
           OR upper(s) - lower(s) < interval '15 minutes' OR upper(s) - lower(s) > interval '3 hours')
     AND NOT EXISTS (
       SELECT 1 FROM unnest(p_slots) WITH ORDINALITY AS a(s, i)
         JOIN unnest(p_slots) WITH ORDINALITY AS b(s, j) ON a.i < b.j AND a.s && b.s)
$$;


--
-- Name: viewings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.viewings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    seeker_id uuid NOT NULL,
    lister_id uuid NOT NULL,
    status public."ViewingStatus" DEFAULT 'requested'::public."ViewingStatus" NOT NULL,
    proposed_slots tstzrange[] NOT NULL,
    proposed_by uuid NOT NULL,
    confirmed_slot tstzrange,
    seeker_note text,
    meeting_note text,
    decline_reason text,
    cancel_reason text,
    cancelled_by uuid,
    confirmed_at timestamp with time zone,
    completed_at timestamp with time zone,
    reminded_24h_at timestamp with time zone,
    reminded_1h_at timestamp with time zone,
    outcome_prompted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT viewings_cancel_reason_length CHECK (((cancel_reason IS NULL) OR (char_length(cancel_reason) <= 300))),
    CONSTRAINT viewings_confirmed_slot_shape CHECK (((confirmed_slot IS NULL) OR ((NOT isempty(confirmed_slot)) AND (NOT lower_inf(confirmed_slot)) AND (NOT upper_inf(confirmed_slot))))),
    CONSTRAINT viewings_confirmed_slot_status CHECK (((status <> ALL (ARRAY['confirmed'::public."ViewingStatus", 'completed'::public."ViewingStatus", 'no_show'::public."ViewingStatus"])) OR (confirmed_slot IS NOT NULL))),
    CONSTRAINT viewings_decline_reason_length CHECK (((decline_reason IS NULL) OR (char_length(decline_reason) <= 300))),
    CONSTRAINT viewings_meeting_note_length CHECK (((meeting_note IS NULL) OR (char_length(meeting_note) <= 300))),
    CONSTRAINT viewings_proposed_by CHECK (((proposed_by = seeker_id) OR (proposed_by = lister_id))),
    CONSTRAINT viewings_seeker_note_length CHECK (((seeker_note IS NULL) OR (char_length(seeker_note) <= 500))),
    CONSTRAINT viewings_slots_shape CHECK (public._viewing_slots_shape_ok(proposed_slots)),
    CONSTRAINT viewings_two_people CHECK ((seeker_id <> lister_id))
);


--
-- Name: _viewing_for_update(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._viewing_for_update(p_viewing uuid, p_uid uuid) RETURNS public.viewings
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v public.viewings;
BEGIN
  SELECT w.* INTO v FROM public.viewings w WHERE w.id = p_viewing AND p_uid IN (w.seeker_id, w.lister_id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'viewing_not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v;
END
$$;


--
-- Name: _viewing_headline_start(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._viewing_headline_start(p_viewing uuid) RETURNS timestamp with time zone
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  SELECT coalesce(lower(v.confirmed_slot), (SELECT min(lower(s)) FROM unnest(v.proposed_slots) s)) FROM public.viewings v WHERE v.id = p_viewing
$$;


--
-- Name: _viewing_log(uuid, uuid, public."ViewingEventKind", text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._viewing_log(p_viewing uuid, p_actor uuid, p_event public."ViewingEventKind", p_note text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_v   public.viewings;
  v_msg uuid;
  v_at  timestamptz := clock_timestamp();
BEGIN
  SELECT v.* INTO v_v FROM public.viewings v WHERE v.id = p_viewing;
  INSERT INTO public.viewing_events (viewing_id, actor_id, event, note, at) VALUES (p_viewing, p_actor, p_event, p_note, v_at);
  INSERT INTO public.messages (conversation_id, sender_id, kind, ref_viewing_id, system_vars, created_at)
  VALUES (v_v.conversation_id, p_actor, 'viewing', p_viewing,
          jsonb_strip_nulls(jsonb_build_object('event', p_event::text, 'note', p_note, 'starts_at', public._viewing_headline_start(p_viewing))), v_at)
  RETURNING id INTO v_msg;
  UPDATE public.conversations SET last_message_at = v_at, updated_at = v_at WHERE id = v_v.conversation_id;
  IF p_actor IS NOT NULL THEN
    UPDATE public.conversation_participants SET last_read_message_id = v_msg WHERE conversation_id = v_v.conversation_id AND profile_id = p_actor;
  END IF;
  UPDATE public.conversation_participants SET archived = false
   WHERE conversation_id = v_v.conversation_id AND profile_id IS DISTINCT FROM p_actor AND archived;
  INSERT INTO public.job_outbox (kind, payload)
  SELECT 'message.push', jsonb_build_object('conversation_id', v_v.conversation_id, 'message_id', v_msg, 'recipient_id', cp.profile_id, 'sender_id', p_actor)
    FROM public.conversation_participants cp
   WHERE cp.conversation_id = v_v.conversation_id AND cp.profile_id IS DISTINCT FROM p_actor;
  RETURN v_msg;
END
$$;


--
-- Name: _viewing_max_ahead(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._viewing_max_ahead() RETURNS interval
    LANGUAGE sql IMMUTABLE
    AS $$ SELECT interval '30 days' $$;


--
-- Name: _viewing_min_lead(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._viewing_min_lead() RETURNS interval
    LANGUAGE sql IMMUTABLE
    AS $$ SELECT interval '2 hours' $$;


--
-- Name: _viewing_notify(uuid, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._viewing_notify(p_viewing uuid, p_key text, p_recipient uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  INSERT INTO public.job_outbox (kind, payload)
  SELECT 'notification.send', jsonb_build_object(
           'key', p_key, 'recipient_id', p_recipient, 'entity_id', w.id,
           'vars', jsonb_build_object('listing_title', l.title, 'starts_at', lower(w.confirmed_slot)))
    FROM public.viewings w JOIN public.listings l ON l.id = w.listing_id
   WHERE w.id = p_viewing
$$;


--
-- Name: _viewing_rows(uuid, uuid[], text, text, timestamp with time zone, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._viewing_rows(p_uid uuid, p_ids uuid[], p_box text, p_status text, p_before timestamp with time zone, p_limit integer) RETURNS TABLE(viewing_id uuid, conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text, listing_photo text, listing_area text, my_role text, status text, slots jsonb, proposed_by uuid, confirmed_start timestamp with time zone, confirmed_end timestamp with time zone, seeker_note text, meeting_note text, decline_reason text, cancel_reason text, cancelled_by uuid, confirmed_at timestamp with time zone, completed_at timestamp with time zone, created_at timestamp with time zone, updated_at timestamp with time zone, next_start timestamp with time zone, location_revealed boolean, pin_lat numeric, pin_lng numeric, counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[])
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT w.id, w.conversation_id, l.id, l.title, l.price, l.purpose::text, l.status::text,
         (SELECT lm.storage_url FROM public.listing_media lm WHERE lm.listing_id = l.id AND lm.media_type = 'image' AND lm.status = 'ready' AND lm.pending_revision_id IS NULL
           ORDER BY lm.is_primary DESC, lm.sort_order, lm.id LIMIT 1),
         sc.name || ', ' || ci.name,
         CASE WHEN w.seeker_id = p_uid THEN 'seeker' ELSE 'lister' END,
         w.status::text,
         (SELECT jsonb_agg(jsonb_build_object('starts_at', lower(s), 'ends_at', upper(s)) ORDER BY lower(s)) FROM unnest(w.proposed_slots) s),
         w.proposed_by, lower(w.confirmed_slot), upper(w.confirmed_slot), w.seeker_note,
         CASE WHEN w.lister_id = p_uid OR w.status IN ('confirmed', 'completed') THEN w.meeting_note END,
         w.decline_reason, w.cancel_reason, w.cancelled_by, w.confirmed_at, w.completed_at, w.created_at, w.updated_at,
         coalesce(lower(w.confirmed_slot),
                  (SELECT min(lower(s)) FROM unnest(w.proposed_slots) s WHERE lower(s) > clock_timestamp()),
                  (SELECT min(lower(s)) FROM unnest(w.proposed_slots) s)),
         w.status IN ('confirmed', 'completed'),
         CASE WHEN w.status IN ('confirmed', 'completed') THEN l.lat END,
         CASE WHEN w.status IN ('confirmed', 'completed') THEN l.lng END,
         cp.id, cpi.name, cpi.avatar, cpi.trust_badges, cpi.status_badges
    FROM public.viewings w
    JOIN public.listings l ON l.id = w.listing_id
    JOIN public.sub_cities sc ON sc.id = l.sub_city_id
    JOIN public.cities ci ON ci.id = sc.city_id
    CROSS JOIN LATERAL (SELECT CASE WHEN w.seeker_id = p_uid THEN w.lister_id ELSE w.seeker_id END AS id) cp
    CROSS JOIN LATERAL public._chat_counterpart(cp.id) cpi
   WHERE p_uid IN (w.seeker_id, w.lister_id)
     AND (p_ids IS NULL OR w.id = ANY (p_ids))
     AND (p_ids IS NOT NULL OR CASE p_box WHEN 'made' THEN w.seeker_id = p_uid WHEN 'received' THEN w.lister_id = p_uid ELSE true END)
     AND (p_ids IS NOT NULL OR CASE p_status
            WHEN 'open'   THEN w.status IN ('requested', 'rescheduled', 'confirmed')
            WHEN 'done'   THEN w.status IN ('completed', 'no_show')
            WHEN 'closed' THEN w.status IN ('declined', 'cancelled', 'expired')
            ELSE true END)
     AND (p_before IS NULL OR w.updated_at < p_before)
   ORDER BY CASE WHEN p_status = 'open' THEN
              coalesce(lower(w.confirmed_slot),
                       (SELECT min(lower(s)) FROM unnest(w.proposed_slots) s WHERE lower(s) > clock_timestamp()),
                       (SELECT min(lower(s)) FROM unnest(w.proposed_slots) s)) END ASC NULLS LAST,
            w.updated_at DESC, w.id
   LIMIT least(greatest(coalesce(p_limit, 30), 1), 100)
$$;


--
-- Name: _viewing_set_status(uuid, public."ViewingStatus"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._viewing_set_status(p_id uuid, p_to public."ViewingStatus") RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_prev text := coalesce(current_setting('gezalink.transition', true), '');
BEGIN
  PERFORM set_config('gezalink.transition', 'viewing', true);
  UPDATE public.viewings SET status = p_to, updated_at = clock_timestamp() WHERE id = p_id;
  PERFORM set_config('gezalink.transition', v_prev, true);
END
$$;


--
-- Name: _viewing_tick(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._viewing_tick(p_limit integer DEFAULT 500) RETURNS TABLE(expired integer, reminded_24h integer, reminded_1h integer, outcome_prompts integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v        record;
  v_limit  integer := least(greatest(coalesce(p_limit, 500), 1), 2000);
  v_exp    integer := 0;
  v_24     integer := 0;
  v_1      integer := 0;
  v_out    integer := 0;
BEGIN
  FOR v IN
    SELECT w.id FROM public.viewings w
     WHERE (w.status IN ('requested', 'rescheduled') AND NOT EXISTS (SELECT 1 FROM unnest(w.proposed_slots) s WHERE lower(s) > clock_timestamp()))
        OR (w.status = 'confirmed' AND upper(w.confirmed_slot) < clock_timestamp() - interval '7 days')
     ORDER BY w.updated_at LIMIT v_limit FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM public._viewing_set_status(v.id, 'expired');
    PERFORM public._viewing_log(v.id, NULL, 'expired', NULL);
    v_exp := v_exp + 1;
  END LOOP;

  FOR v IN
    SELECT w.id, w.seeker_id, w.lister_id FROM public.viewings w
     WHERE w.status = 'confirmed' AND w.reminded_24h_at IS NULL
       AND lower(w.confirmed_slot) > clock_timestamp() + interval '1 hour' AND lower(w.confirmed_slot) <= clock_timestamp() + interval '24 hours'
       AND w.confirmed_at < lower(w.confirmed_slot) - interval '24 hours'
     ORDER BY lower(w.confirmed_slot) LIMIT v_limit FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.viewings SET reminded_24h_at = clock_timestamp() WHERE id = v.id;
    PERFORM public._viewing_notify(v.id, 'viewing.reminder_24h', v.seeker_id);
    PERFORM public._viewing_notify(v.id, 'viewing.reminder_24h', v.lister_id);
    v_24 := v_24 + 1;
  END LOOP;

  FOR v IN
    SELECT w.id, w.seeker_id, w.lister_id FROM public.viewings w
     WHERE w.status = 'confirmed' AND w.reminded_1h_at IS NULL
       AND lower(w.confirmed_slot) > clock_timestamp() AND lower(w.confirmed_slot) <= clock_timestamp() + interval '1 hour'
     ORDER BY lower(w.confirmed_slot) LIMIT v_limit FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.viewings SET reminded_1h_at = clock_timestamp() WHERE id = v.id;
    PERFORM public._viewing_notify(v.id, 'viewing.reminder_1h', v.seeker_id);
    PERFORM public._viewing_notify(v.id, 'viewing.reminder_1h', v.lister_id);
    v_1 := v_1 + 1;
  END LOOP;

  FOR v IN
    SELECT w.id, w.lister_id FROM public.viewings w
     WHERE w.status = 'confirmed' AND w.outcome_prompted_at IS NULL AND upper(w.confirmed_slot) <= clock_timestamp()
     ORDER BY upper(w.confirmed_slot) LIMIT v_limit FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.viewings SET outcome_prompted_at = clock_timestamp() WHERE id = v.id;
    PERFORM public._viewing_notify(v.id, 'viewing.outcome_due', v.lister_id);
    v_out := v_out + 1;
  END LOOP;

  RETURN QUERY SELECT v_exp, v_24, v_1, v_out;
END
$$;


--
-- Name: _withdraw_offer(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._withdraw_offer(p_offer uuid, p_note text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_uid  uuid := public._chat_uid();
  v_o    public.offers;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  v_o := public._offer_for_update(p_offer, v_uid);
  IF v_o.seeker_id <> v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_o.status NOT IN ('pending', 'countered') THEN
    RAISE EXCEPTION 'offer_not_open';
  END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_offer';
  END IF;
  PERFORM public._offer_set_status(p_offer, 'withdrawn');
  UPDATE public.offers SET last_actor_id = v_uid WHERE id = p_offer;
  PERFORM public._offer_log(p_offer, v_uid, 'withdrawn', NULL, v_note);
END
$$;


--
-- Name: agency_slug_available(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agency_slug_available(p_slug text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT auth.uid() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.agency_profiles a WHERE a.slug = lower(btrim(p_slug)))
$$;


--
-- Name: become_agency(text, text, text, text, text, uuid, text, text, text[], text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.become_agency(p_business_name text, p_slug text, p_about_en text DEFAULT NULL::text, p_about_am text DEFAULT NULL::text, p_office_address text DEFAULT NULL::text, p_sub_city_id uuid DEFAULT NULL::uuid, p_office_phone text DEFAULT NULL::text, p_website text DEFAULT NULL::text, p_languages text[] DEFAULT '{}'::text[], p_logo_key text DEFAULT NULL::text, p_cover_key text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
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
$_$;


--
-- Name: become_owner(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.become_owner() RETURNS text
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: cancel_my_requirement(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cancel_my_requirement(p_requirement_id uuid) RETURNS json
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: cancel_showing(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cancel_showing(p_showing_id uuid) RETURNS jsonb
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: confirm_offer_draft(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.confirm_offer_draft(p_offer_id uuid) RETURNS jsonb
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: confirm_showing(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.confirm_showing(p_showing_id uuid) RETURNS jsonb
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: create_find_me_request(text, text, text, text[], uuid, numeric, numeric, integer, integer, integer, integer, date, date, integer, text, uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_find_me_request(p_contact text, p_name text DEFAULT NULL::text, p_purpose text DEFAULT NULL::text, p_property_types text[] DEFAULT NULL::text[], p_sub_city_id uuid DEFAULT NULL::uuid, p_budget_min numeric DEFAULT NULL::numeric, p_budget_max numeric DEFAULT NULL::numeric, p_bedrooms_min integer DEFAULT NULL::integer, p_bathrooms_min integer DEFAULT NULL::integer, p_area_min integer DEFAULT NULL::integer, p_area_max integer DEFAULT NULL::integer, p_move_in_from date DEFAULT NULL::date, p_move_in_to date DEFAULT NULL::date, p_occupant_count integer DEFAULT NULL::integer, p_notes text DEFAULT NULL::text, p_saved_search_id uuid DEFAULT NULL::uuid, p_device_id text DEFAULT NULL::text, p_sub_city_name text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: create_inquiry(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_inquiry(p_listing_id uuid, p_device_id text DEFAULT NULL::text, p_ip text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: current_actor(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.current_actor() RETURNS TABLE(id uuid, role text, status text, deleted_at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT p.id, p.role::text, p.status::text, p.deleted_at FROM public.profiles p WHERE p.id = auth.uid()
$$;


--
-- Name: current_profile_role(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.current_profile_role() RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT role::text FROM public.profiles WHERE id = auth.uid() AND deleted_at IS NULL
$$;


--
-- Name: delete_notification(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_notification(p_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  delete from public.in_app_notifications where id = p_id and recipient_id = v_uid;
  return jsonb_build_object('ok', true);
end; $$;


--
-- Name: ensure_lister_account(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ensure_lister_account() RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  UPDATE public.profiles SET account_type = 'individual'
   WHERE id = auth.uid() AND role = 'user' AND account_type IS NULL AND deleted_at IS NULL
$$;


--
-- Name: fn_audit_legacy_actions(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_audit_legacy_actions() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NEW.action::text ~ '^(lead|contact_attempt|property_request|callback)_' THEN
    RAISE EXCEPTION 'legacy_audit_action' USING ERRCODE = 'P0001', DETAIL = NEW.action::text;
  END IF;
  RETURN NEW;
END
$$;


--
-- Name: fn_audit_verification_submitted(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_audit_verification_submitted() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NEW.status = 'submitted' THEN
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
    VALUES ('verification_submitted', 'verification', NEW.id, NEW.profile_id,
            jsonb_build_object('kind', NEW.kind, 'status', 'submitted', 'profile_id', NEW.profile_id));
  END IF;
  RETURN NEW;
END
$$;


--
-- Name: fn_contact_reveals_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_contact_reveals_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'contact_reveals_immutable' USING ERRCODE = 'P0001';
END
$$;


--
-- Name: fn_conversations_follow_listing(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_conversations_follow_listing() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_id uuid;
BEGIN
  FOR v_id IN SELECT c.id FROM public.conversations c WHERE c.listing_id = NEW.id ORDER BY c.id LOOP
    PERFORM public._conversation_sync(v_id);
  END LOOP;
  RETURN NULL;
END
$$;


--
-- Name: fn_enqueue_media_analysis(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_enqueue_media_analysis() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  INSERT INTO public.job_outbox (kind, payload)
  VALUES ('listing_media.analyze', jsonb_build_object('media_id', NEW.id, 'listing_id', NEW.listing_id));
  RETURN NEW;
END
$$;


--
-- Name: fn_guard_status_transition(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_guard_status_transition() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_entity text := TG_ARGV[0];
  v_col    text := TG_ARGV[1];
  v_from   text := to_jsonb(OLD) ->> v_col;
  v_to     text := to_jsonb(NEW) ->> v_col;
  v_reason text;
  v_mode   text;
  v_actor  uuid;
BEGIN
  IF v_from IS NOT DISTINCT FROM v_to THEN
    RETURN NEW;
  END IF;

  v_reason := CASE
    WHEN v_to IS NULL THEN 'null_target'
    WHEN coalesce(current_setting('gezalink.transition', true), '') <> v_entity THEN 'unsanctioned_writer'
    WHEN v_from IS NOT NULL AND NOT EXISTS (
           SELECT 1 FROM public.workflow_transitions t
            WHERE t.entity = v_entity AND t.from_status = v_from AND t.to_status = v_to) THEN 'illegal_edge'
  END;
  IF v_reason IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT m.mode INTO v_mode FROM public.workflow_guard_mode m WHERE m.entity = v_entity;
  v_mode := coalesce(v_mode, 'enforce');

  IF v_mode = 'off' THEN
    RETURN NEW;
  ELSIF v_mode = 'log' THEN
    BEGIN
      v_actor := coalesce(
        nullif(current_setting('gezalink.actor', true), ''),
        nullif(coalesce(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', ''))::uuid;
    EXCEPTION WHEN others THEN
      v_actor := NULL;  -- a malformed actor must not fail the caller's write
    END;
    INSERT INTO public.workflow_transition_violations
           (entity, row_id, from_status, to_status, reason, actor_id, query)
    VALUES (v_entity, NEW.id, v_from, v_to, v_reason, v_actor, left(current_query(), 400));
    RAISE WARNING 'illegal_transition (log-only) %: % -> % [%]', v_entity, coalesce(v_from, 'NULL'), v_to, v_reason;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'illegal_transition' USING
    ERRCODE = 'P0001',
    DETAIL  = format('%s %s: %s -> %s', v_entity, NEW.id, coalesce(v_from, 'NULL'), coalesce(v_to, 'NULL'));
END
$$;


--
-- Name: fn_listing_boosts_cancel(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_listing_boosts_cancel() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._cancel_listing_boosts(NEW.id, 'listing_' || NEW.status::text);
  RETURN NULL;
END
$$;


--
-- Name: fn_listing_events_append_only(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_listing_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' AND TG_LEVEL = 'ROW' AND TG_TABLE_NAME = 'listing_events_default'
     AND current_setting('gezalink.partition_maintenance', true) = 'on'
     AND current_user = (SELECT r.rolname FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner WHERE c.oid = 'public.listing_events'::regclass) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'listing_events_append_only' USING ERRCODE = 'P0001';
END
$$;


--
-- Name: fn_listing_events_conversation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_listing_events_conversation() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._log_listing_event(NEW.listing_id, 'conversation', NEW.seeker_id);
  RETURN NULL;
END
$$;


--
-- Name: fn_listing_events_favorite(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_listing_events_favorite() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._log_listing_event(NEW.listing_id, 'favorite', NEW.profile_id);
  RETURN NULL;
END
$$;


--
-- Name: fn_listing_events_offer(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_listing_events_offer() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._log_listing_event(NEW.listing_id, 'offer', NEW.seeker_id);
  RETURN NULL;
END
$$;


--
-- Name: fn_listing_events_viewing(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_listing_events_viewing() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._log_listing_event(NEW.listing_id, 'viewing', NEW.seeker_id);
  RETURN NULL;
END
$$;


--
-- Name: fn_listing_price_history(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_listing_price_history() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF OLD.published_at IS NULL AND OLD.status IN ('draft', 'pending_payment', 'pending_review', 'rejected') THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.listing_price_history (listing_id, old_price, new_price, changed_by)
  VALUES (NEW.id, OLD.price, NEW.price, auth.uid());
  RETURN NULL;
END
$$;


--
-- Name: fn_listing_stamp_approved_media(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_listing_stamp_approved_media() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  NEW.approved_media_ids := coalesce((SELECT array_agg(m.id ORDER BY m.sort_order, m.created_at, m.id)
                                        FROM public.listing_media m
                                       WHERE m.listing_id = NEW.id AND m.media_type = 'image' AND m.pending_revision_id IS NULL), '{}');
  RETURN NEW;
END
$$;


--
-- Name: fn_listings_sync_sub_slots(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_listings_sync_sub_slots() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_sub uuid;
BEGIN
  SELECT e.subscription_id INTO v_sub FROM public.entitlements e
   WHERE e.consumed_by_listing_id = NEW.id AND e.kind = 'listing_slot' AND e.status = 'consumed' AND e.subscription_id IS NOT NULL
   LIMIT 1;
  IF v_sub IS NOT NULL THEN
    PERFORM public._sub_sync_slots(v_sub);
  END IF;
  RETURN NULL;
END
$$;


--
-- Name: fn_messages_follow_account(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_messages_follow_account() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  UPDATE public.messages SET body = NULL, deleted_at = clock_timestamp() WHERE sender_id = NEW.id AND deleted_at IS NULL;
  RETURN NULL;
END
$$;


--
-- Name: fn_notification_templates_guard(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_notification_templates_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_text   text := NEW.title || E'\n' || NEW.body;
  v_name   text;
  v_rest   text;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.key, NEW.channel, NEW.locale, NEW.category, NEW.deep_link_pattern, NEW.web_link_pattern, NEW.variables)
                          IS DISTINCT FROM (OLD.key, OLD.channel, OLD.locale, OLD.category, OLD.deep_link_pattern, OLD.web_link_pattern, OLD.variables) THEN
    RAISE EXCEPTION 'template_wording_only' USING ERRCODE = 'P0001';
  END IF;
  -- every placeholder is one the key declares ...
  FOR v_name IN SELECT m[1] FROM regexp_matches(v_text, '\{\{([a-z0-9_]+)\}\}', 'g') AS m LOOP
    IF NOT (v_name = ANY (NEW.variables)) THEN
      RAISE EXCEPTION 'template_variable_unknown' USING ERRCODE = 'P0001', DETAIL = v_name;
    END IF;
  END LOOP;
  -- ... and nothing else that looks like one is left over
  v_rest := regexp_replace(v_text, '\{\{[a-z0-9_]+\}\}', '', 'g');
  IF v_rest LIKE '%{{%' OR v_rest LIKE '%}}%' THEN
    RAISE EXCEPTION 'template_variable_malformed' USING ERRCODE = 'P0001';
  END IF;
  -- no exclamation mark, no emoji (spec §5)
  IF v_text ~ '[!！]' OR v_text ~ '[☀-➿\U0001F000-\U0001FAFF]' THEN
    RAISE EXCEPTION 'template_copy_rule' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;


--
-- Name: fn_notify_conversation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_notify_conversation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'conversation:' || NEW.id)::text);
  PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'inbox:' || NEW.seeker_id)::text);
  PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'inbox:' || NEW.lister_id)::text);
  RETURN NULL;
END
$$;


--
-- Name: fn_notify_in_app_notification(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_notify_in_app_notification() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'notifications:' || NEW.recipient_id)::text);
  RETURN NEW;
END;
$$;


--
-- Name: fn_notify_message(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_notify_message() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_c record;
BEGIN
  SELECT c.seeker_id, c.lister_id INTO v_c FROM public.conversations c WHERE c.id = NEW.conversation_id;
  PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'conversation:' || NEW.conversation_id)::text);
  IF TG_OP = 'INSERT' AND FOUND THEN
    PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'inbox:' || v_c.seeker_id)::text);
    PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'inbox:' || v_c.lister_id)::text);
  END IF;
  RETURN NULL;
END
$$;


--
-- Name: fn_notify_participant(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_notify_participant() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.last_read_message_id IS DISTINCT FROM OLD.last_read_message_id
     OR NEW.archived IS DISTINCT FROM OLD.archived OR NEW.muted IS DISTINCT FROM OLD.muted THEN
    PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'conversation:' || NEW.conversation_id)::text);
    PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'inbox:' || NEW.profile_id)::text);
  END IF;
  RETURN NULL;
END
$$;


--
-- Name: fn_offers_follow_listing(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_offers_follow_listing() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_o     record;
  v_actor uuid;
  v_note  text := nullif(current_setting('gezalink.offer_note', true), '');
BEGIN
  IF OLD.status = 'under_offer' AND NEW.status = 'active' THEN
    FOR v_o IN SELECT o.id, o.seeker_id, o.lister_id FROM public.offers o WHERE o.listing_id = NEW.id AND o.status = 'accepted' ORDER BY o.id FOR UPDATE LOOP
      v_actor := CASE WHEN auth.uid() IN (v_o.seeker_id, v_o.lister_id) THEN auth.uid() END;
      PERFORM public._offer_set_status(v_o.id, 'rescinded');
      PERFORM public._offer_log(v_o.id, v_actor, 'rescinded', NULL, v_note);
    END LOOP;
  ELSIF NEW.status IN ('rented', 'sold', 'expired', 'removed', 'archived') THEN
    FOR v_o IN SELECT o.id FROM public.offers o WHERE o.listing_id = NEW.id AND o.status IN ('pending', 'countered') ORDER BY o.id FOR UPDATE LOOP
      PERFORM public._offer_set_status(v_o.id, 'declined', 'listing_unavailable');
      PERFORM public._offer_log(v_o.id, NULL, 'declined', NULL, 'listing_unavailable');
    END LOOP;
  END IF;
  RETURN NULL;
END
$$;


--
-- Name: fn_revision_media_follow_status(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_revision_media_follow_status() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_primary text;
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;

  IF NEW.status = 'applied' THEN
    -- the photos the lister took out while the revision waited (they stayed public until now)
    DELETE FROM public.listing_media m
     WHERE m.listing_id = NEW.listing_id
       AND m.id::text IN (SELECT jsonb_array_elements_text(coalesce(NEW.changes -> 'media' -> 'remove', '[]'::jsonb)));
    UPDATE public.listing_media SET pending_revision_id = NULL WHERE pending_revision_id = NEW.id;

    -- what a moderator has now seen is the approved set
    UPDATE public.listings l
       SET approved_media_ids = coalesce((SELECT array_agg(m.id ORDER BY m.sort_order, m.created_at, m.id)
                                            FROM public.listing_media m
                                           WHERE m.listing_id = l.id AND m.media_type = 'image' AND m.pending_revision_id IS NULL), '{}')
     WHERE l.id = NEW.listing_id;

    -- the cover the lister chose among the waiting photos, else any cover the removals left standing
    v_primary := NEW.changes -> 'media' ->> 'primary';
    IF v_primary IS NOT NULL AND EXISTS (SELECT 1 FROM public.listing_media m WHERE m.id::text = v_primary AND m.listing_id = NEW.listing_id) THEN
      UPDATE public.listing_media m SET is_primary = (m.id::text = v_primary)
       WHERE m.listing_id = NEW.listing_id AND m.media_type = 'image';
    ELSIF NOT EXISTS (SELECT 1 FROM public.listing_media m WHERE m.listing_id = NEW.listing_id AND m.media_type = 'image' AND m.is_primary) THEN
      UPDATE public.listing_media SET is_primary = true
       WHERE id = (SELECT m.id FROM public.listing_media m WHERE m.listing_id = NEW.listing_id AND m.media_type = 'image'
                    ORDER BY m.sort_order, m.created_at, m.id LIMIT 1);
    END IF;
  ELSIF NEW.status IN ('rejected', 'withdrawn') AND coalesce(NEW.reason_code, '') <> 'superseded' THEN
    -- a revision that is replaced by a newer one hands its photos on (`_revision_media_carry`); any other end deletes them
    DELETE FROM public.listing_media WHERE pending_revision_id = NEW.id;
  END IF;
  RETURN NEW;
END
$$;


--
-- Name: fn_stamp_listing_closed(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_stamp_listing_closed() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
DECLARE
  v_closed constant text[] := ARRAY['rented', 'sold', 'expired', 'removed', 'archived'];
BEGIN
  IF NEW.status::text = ANY (v_closed) THEN
    -- closed to closed (a take-down of an expired listing) keeps the first date: the 30 days run from when it stopped being available
    NEW.closed_at := COALESCE(CASE WHEN OLD.status::text = ANY (v_closed) THEN OLD.closed_at END, now());
  ELSE
    NEW.closed_at := NULL;
  END IF;
  RETURN NEW;
END
$$;


--
-- Name: fn_stamp_review_queued(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_stamp_review_queued() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
  NEW.review_queued_at := now();
  RETURN NEW;
END
$$;


--
-- Name: fn_viewings_follow_listing(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_viewings_follow_listing() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v record;
BEGIN
  FOR v IN SELECT w.id FROM public.viewings w WHERE w.listing_id = NEW.id AND w.status IN ('requested', 'rescheduled', 'confirmed') ORDER BY w.id FOR UPDATE LOOP
    PERFORM public._viewing_set_status(v.id, 'cancelled');
    UPDATE public.viewings SET cancel_reason = 'listing_unavailable', cancelled_by = NULL WHERE id = v.id;
    PERFORM public._viewing_log(v.id, NULL, 'cancelled', 'listing_unavailable');
  END LOOP;
  RETURN NULL;
END
$$;


--
-- Name: get_boost_options(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_boost_options() RETURNS json
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: get_broker_status(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_broker_status() RETURNS json
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select json_build_object(
    'role', (select role::text from public.profiles where id = auth.uid()),
    'application_status', NULL::text
  );
$$;


--
-- Name: get_my_appointments(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_my_appointments() RETURNS jsonb
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: get_my_avatar_url(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_my_avatar_url() RETURNS text
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select avatar_url from public.profiles where id = auth.uid();
$$;


--
-- Name: get_my_boost_requests(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_my_boost_requests() RETURNS json
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: get_my_listings(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_my_listings() RETURNS json
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(json_agg(row_to_json(t) order by t.created_at desc), '[]'::json)
  from (
    select
      l.id, l.title, l.price::text as price, l.purpose::text as purpose,
      l.property_type::text as property_type, public._legacy_listing_status(l.status) as status,
      -- the keys installed builds read; v2 has no tier, boost flag or owner price drop on the listing row
      (l.status = 'active') as is_public, false as is_boosted, false as is_demoted, l.created_at,
      l.last_renewed_at, l.activated_at,
      null::text as deal_price, null::timestamptz as deal_expires_at,
      sc.name as subcity_name,
      (
        select m.storage_url from public.listing_media m
        where m.listing_id = l.id
        order by m.is_primary desc, m.created_at asc
        limit 1
      ) as cover_url
    from public.listings l
    join public.sub_cities sc on sc.id = l.sub_city_id
    where l.owner_id = auth.uid() and l.deleted_at is null
  ) t;
$$;


--
-- Name: get_my_notifications(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_my_notifications() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_uid uuid := auth.uid(); v jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'title', title, 'body', body, 'deep_link', deep_link,
           'is_read', is_read, 'created_at', created_at) order by created_at desc), '[]'::jsonb)
    into v from public.in_app_notifications where recipient_id = v_uid;
  return v;
end; $$;


--
-- Name: get_my_offers(integer, timestamp with time zone, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_my_offers(p_limit integer DEFAULT 20, p_cursor_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_id uuid DEFAULT NULL::uuid) RETURNS json
    LANGUAGE plpgsql STABLE
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: get_my_requirements(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_my_requirements() RETURNS json
    LANGUAGE plpgsql STABLE
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: get_notification_prefs(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_notification_prefs() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v uuid := auth.uid();
  v_prefs jsonb;
begin
  if v is null then raise exception 'unauthorized'; end if;
  select notification_prefs into v_prefs from public.profiles where id = v;
  return jsonb_build_object(
    'push_enabled', coalesce((v_prefs->>'push_enabled')::boolean, true),
    'listings',     coalesce((v_prefs->>'listings')::boolean, true),
    'deals',        coalesce((v_prefs->>'deals')::boolean, true),
    'showings',     coalesce((v_prefs->>'showings')::boolean, true),
    'account',      coalesce((v_prefs->>'account')::boolean, true)
  );
end $$;


--
-- Name: get_offer_contact(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_offer_contact(p_offer_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: get_offer_thread(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_offer_thread(p_offer_id uuid) RETURNS json
    LANGUAGE plpgsql STABLE
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: get_public_offer_counts(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_public_offer_counts(p_listing_ids uuid[]) RETURNS TABLE(listing_id uuid, offer_count integer)
    LANGUAGE sql STABLE
    AS $$
  SELECT NULL::uuid, NULL::integer WHERE false;
$$;


--
-- Name: list_cities(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.list_cities() RETURNS jsonb
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name
  ) order by c.name), '[]'::jsonb)
  from public.cities c
  where c.is_active = true;
$$;


--
-- Name: list_feature_flags(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.list_feature_flags() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT COALESCE(
    jsonb_agg(jsonb_build_object('key', key, 'enabled', enabled, 'audience', audience) ORDER BY key),
    '[]'::jsonb
  )
  FROM public.feature_flags
$$;


--
-- Name: list_sub_cities(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.list_sub_cities() RETURNS jsonb
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', sc.id, 'name', sc.name, 'city_id', sc.city_id, 'city_name', c.name
  ) order by c.name, sc.name), '[]'::jsonb)
  from public.sub_cities sc
  join public.cities c on c.id = sc.city_id
  where sc.is_active = true;
$$;


--
-- Name: listing_accepts_offers(public."ListingStatus", timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.listing_accepts_offers(p_status public."ListingStatus", p_deleted_at timestamp with time zone) RETURNS boolean
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  SELECT p_status = 'active' AND p_deleted_at IS NULL
$$;


--
-- Name: listing_is_discoverable(public."ListingStatus", timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.listing_is_discoverable(p_status public."ListingStatus", p_deleted_at timestamp with time zone) RETURNS boolean
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  SELECT p_status IN ('active', 'under_offer') AND p_deleted_at IS NULL
$$;


--
-- Name: mark_all_notifications_read(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_all_notifications_read() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.in_app_notifications set is_read = true, read_at = now()
   where recipient_id = v_uid and is_read = false;
  return jsonb_build_object('ok', true);
end; $$;


--
-- Name: mark_notification_read(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_notification_read(p_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.in_app_notifications set is_read = true, read_at = now()
   where id = p_id and recipient_id = v_uid;
  return jsonb_build_object('ok', true);
end; $$;


--
-- Name: moderation_decisions(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.moderation_decisions(p_listing uuid) RETURNS TABLE(id uuid, action text, actor_id uuid, actor_name text, note text, old_value jsonb, new_value jsonb, created_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  RETURN QUERY
    SELECT a.id, a.action, a.actor_id, p.full_name, a.note, a.old_value, a.new_value, a.created_at
      FROM public.audit_logs a LEFT JOIN public.profiles p ON p.id = a.actor_id
     WHERE a.entity_type = 'listing' AND a.entity_id = p_listing
     ORDER BY a.created_at DESC
     LIMIT 40;
END
$$;


--
-- Name: moderation_lister_summary(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.moderation_lister_summary(p_owner uuid) RETURNS TABLE(profile_id uuid, full_name text, account_type text, status text, member_since timestamp with time zone, agency_name text, trust_kinds text[], listings_total integer, listings_live integer, rejections integer, removals integer, last_removed_at timestamp with time zone, open_reports integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  RETURN QUERY
  SELECT p.id, p.full_name, p.account_type::text, p.status::text, p.created_at,
         (SELECT ag.business_name FROM public.agency_profiles ag WHERE ag.profile_id = p.id),
         coalesce((SELECT array_agg(DISTINCT v.kind::text ORDER BY v.kind::text) FROM public.verifications v
                    WHERE v.profile_id = p.id AND v.status = 'approved'
                      AND (v.expires_on IS NULL OR v.expires_on >= current_date)), ARRAY[]::text[]),
         (SELECT count(*)::integer FROM public.listings l WHERE l.owner_id = p.id AND l.deleted_at IS NULL),
         (SELECT count(*)::integer FROM public.listings l
           WHERE l.owner_id = p.id AND l.deleted_at IS NULL AND l.status IN ('active', 'paused', 'under_offer')),
         (SELECT count(*)::integer FROM public.audit_logs a JOIN public.listings l ON l.id = a.entity_id
           WHERE a.entity_type = 'listing' AND a.action = 'listing_rejected' AND l.owner_id = p.id),
         (SELECT count(*)::integer FROM public.audit_logs a JOIN public.listings l ON l.id = a.entity_id
           WHERE a.entity_type = 'listing' AND a.action = 'listing_removed' AND l.owner_id = p.id),
         (SELECT max(a.created_at) FROM public.audit_logs a JOIN public.listings l ON l.id = a.entity_id
           WHERE a.entity_type = 'listing' AND a.action = 'listing_removed' AND l.owner_id = p.id),
         (SELECT count(*)::integer FROM public.listing_reports r JOIN public.listings l ON l.id = r.listing_id
           WHERE l.owner_id = p.id AND r.status = 'pending')
    FROM public.profiles p
   WHERE p.id = p_owner;
END
$$;


--
-- Name: moderation_listing_place(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.moderation_listing_place(p_listing uuid) RETURNS TABLE(sub_city_name text, city_name text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  RETURN QUERY
    SELECT sc.name, ct.name FROM public.listings l
      JOIN public.sub_cities sc ON sc.id = l.sub_city_id JOIN public.cities ct ON ct.id = sc.city_id
     WHERE l.id = p_listing;
END
$$;


--
-- Name: moderation_listing_reports(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.moderation_listing_reports(p_listing uuid) RETURNS TABLE(id uuid, reasons text[], note text, status text, reporter_name text, review_note text, created_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  RETURN QUERY
    SELECT r.id, r.reasons, r.note, r.status::text, p.full_name, r.review_note, r.created_at
      FROM public.listing_reports r LEFT JOIN public.profiles p ON p.id = r.reporter_id
     WHERE r.listing_id = p_listing
     ORDER BY r.created_at DESC
     LIMIT 50;
END
$$;


--
-- Name: moderation_photo_matches(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.moderation_photo_matches(p_listing uuid, p_max_distance integer DEFAULT 6) RETURNS TABLE(media_id uuid, media_key text, other_media_id uuid, other_key text, distance integer, other_listing_id uuid, other_title text, other_status text, other_owner_id uuid, other_owner_name text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_owner uuid;
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  SELECT l.owner_id INTO v_owner FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN QUERY
    SELECT m.id, m.storage_url, o.id, o.storage_url,
           bit_count(('x' || m.phash)::bit(64) # ('x' || o.phash)::bit(64))::integer AS dist,
           ol.id, ol.title, ol.status::text, ol.owner_id, op.full_name
      FROM public.listing_media m
      JOIN public.listing_media o
        ON o.phash IS NOT NULL AND o.media_type = 'image' AND o.listing_id <> m.listing_id
       AND bit_count(('x' || m.phash)::bit(64) # ('x' || o.phash)::bit(64)) <= greatest(least(p_max_distance, 32), 0)
      JOIN public.listings ol
        ON ol.id = o.listing_id AND ol.owner_id <> v_owner AND ol.deleted_at IS NULL
       AND ol.status NOT IN ('rented', 'sold', 'removed', 'archived')
      JOIN public.profiles op ON op.id = ol.owner_id
     WHERE m.listing_id = p_listing AND m.media_type = 'image' AND m.phash IS NOT NULL
     ORDER BY dist, m.sort_order, o.created_at
     LIMIT 40;
END
$$;


--
-- Name: moderation_queue(text, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.moderation_queue(p_tab text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0) RETURNS TABLE(listing_id uuid, title text, price numeric, purpose public."ListingPurpose", property_type public."PropertyType", status public."ListingStatus", sub_city_name text, city_name text, cover_key text, photo_count integer, owner_id uuid, owner_name text, owner_account_type text, trust_kinds text[], check_pass integer, check_warn integer, check_fail integer, queued_at timestamp with time zone, decided_by_name text, decision_reason text, spot_check_id uuid, open_reports integer, has_pending_revision boolean, total bigint)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  IF p_tab NOT IN ('pending', 'spot_check', 'rejected', 'removed') THEN
    RAISE EXCEPTION 'invalid_input' USING DETAIL = 'tab';
  END IF;
  RETURN QUERY
  WITH rows AS (
    SELECT l.id AS lid, l.title AS ltitle, l.price AS lprice, l.purpose AS lpurpose, l.property_type AS ltype, l.status AS lstatus,
           sc.name AS sc_name, ct.name AS ct_name,
           (SELECT m.storage_url FROM public.listing_media m
             WHERE m.listing_id = l.id AND m.media_type = 'image'
             ORDER BY m.is_primary DESC, m.sort_order, m.created_at LIMIT 1) AS cover,
           (SELECT count(*)::integer FROM public.listing_media m WHERE m.listing_id = l.id AND m.media_type = 'image') AS photos,
           l.owner_id AS oid, o.full_name AS oname, o.account_type::text AS otype,
           coalesce((SELECT array_agg(DISTINCT v.kind::text ORDER BY v.kind::text) FROM public.verifications v
                      WHERE v.profile_id = l.owner_id AND v.status = 'approved'
                        AND (v.expires_on IS NULL OR v.expires_on >= current_date)), ARRAY[]::text[]) AS kinds,
           coalesce(ck.pass, 0) AS c_pass, coalesce(ck.warn, 0) AS c_warn, coalesce(ck.fail, 0) AS c_fail,
           CASE p_tab WHEN 'pending' THEN coalesce(l.review_queued_at, l.updated_at)
                      WHEN 'spot_check' THEN s.sampled_at
                      ELSE coalesce(d.created_at, l.updated_at) END AS at_time,
           dn.full_name AS dname, coalesce(d.note, l.rejection_reason) AS dreason,
           s.id AS spot_id,
           (SELECT count(*)::integer FROM public.listing_reports r WHERE r.listing_id = l.id AND r.status = 'pending') AS reports,
           EXISTS (SELECT 1 FROM public.listing_revisions r WHERE r.listing_id = l.id AND r.status = 'pending') AS revision
      FROM public.listings l
      JOIN public.sub_cities sc ON sc.id = l.sub_city_id
      JOIN public.cities ct ON ct.id = sc.city_id
      JOIN public.profiles o ON o.id = l.owner_id
      LEFT JOIN LATERAL (
        SELECT x.id, x.sampled_at FROM public.listing_spot_checks x
         WHERE x.listing_id = l.id AND x.reviewed_at IS NULL ORDER BY x.sampled_at DESC LIMIT 1) s ON p_tab = 'spot_check'
      LEFT JOIN LATERAL (
        SELECT a.created_at, a.note, a.actor_id FROM public.audit_logs a
         WHERE a.entity_type = 'listing' AND a.entity_id = l.id
           AND a.action = CASE p_tab WHEN 'rejected' THEN 'listing_rejected' ELSE 'listing_removed' END
         ORDER BY a.created_at DESC LIMIT 1) d ON p_tab IN ('rejected', 'removed')
      LEFT JOIN public.profiles dn ON dn.id = d.actor_id
      LEFT JOIN LATERAL (
        SELECT count(*) FILTER (WHERE c.status = 'pass')::integer AS pass,
               count(*) FILTER (WHERE c.status = 'warn')::integer AS warn,
               count(*) FILTER (WHERE c.status = 'fail')::integer AS fail
          FROM public.listing_moderation_checks c
         WHERE c.run_id = (SELECT c2.run_id FROM public.listing_moderation_checks c2
                            WHERE c2.listing_id = l.id ORDER BY c2.created_at DESC, c2.id LIMIT 1)) ck ON true
     WHERE l.deleted_at IS NULL
       AND CASE p_tab WHEN 'pending' THEN l.status = 'pending_review'
                      WHEN 'spot_check' THEN s.id IS NOT NULL
                      WHEN 'rejected' THEN l.status = 'rejected'
                      ELSE l.status = 'removed' END
  )
  SELECT r.lid, r.ltitle, r.lprice, r.lpurpose, r.ltype, r.lstatus, r.sc_name, r.ct_name, r.cover, r.photos,
         r.oid, r.oname, r.otype, r.kinds, r.c_pass, r.c_warn, r.c_fail,
         r.at_time, r.dname, r.dreason, r.spot_id, r.reports, r.revision, count(*) OVER ()
    FROM rows r
   ORDER BY CASE WHEN p_tab IN ('pending', 'spot_check') THEN r.at_time END ASC NULLS LAST,
            r.at_time DESC NULLS LAST, r.lid
   LIMIT greatest(least(p_limit, 100), 1) OFFSET greatest(p_offset, 0);
END
$$;


--
-- Name: moderation_tab_counts(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.moderation_tab_counts() RETURNS TABLE(pending integer, spot_check integer, rejected integer, removed integer, open_reports integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  RETURN QUERY SELECT
    (SELECT count(*)::integer FROM public.listings l WHERE l.deleted_at IS NULL AND l.status = 'pending_review'),
    (SELECT count(DISTINCT s.listing_id)::integer FROM public.listing_spot_checks s
       JOIN public.listings l ON l.id = s.listing_id AND l.deleted_at IS NULL WHERE s.reviewed_at IS NULL),
    (SELECT count(*)::integer FROM public.listings l WHERE l.deleted_at IS NULL AND l.status = 'rejected'),
    (SELECT count(*)::integer FROM public.listings l WHERE l.deleted_at IS NULL AND l.status = 'removed'),
    (SELECT count(*)::integer FROM public.listing_reports r WHERE r.status = 'pending');
END
$$;


--
-- Name: moderation_text_policy(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.moderation_text_policy() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT jsonb_build_object(
           'banned_words_en', to_jsonb(s.banned_words_en), 'banned_words_am', to_jsonb(s.banned_words_am),
           'flagged_words_en', to_jsonb(s.flagged_words_en), 'flagged_words_am', to_jsonb(s.flagged_words_am))
    FROM public.system_configuration s ORDER BY s.created_at DESC LIMIT 1
$$;


--
-- Name: my_account_facts(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_account_facts() RETURNS TABLE(account_type text, full_name text, agency_name text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT p.account_type::text, p.full_name, (SELECT ag.business_name FROM public.agency_profiles ag WHERE ag.profile_id = p.id)
    FROM public.profiles p WHERE p.id = auth.uid()
$$;


--
-- Name: my_agency(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_agency() RETURNS TABLE(business_name text, slug text, logo_key text, cover_key text, about_en text, about_am text, office_address text, sub_city_id uuid, office_phone text, website text, languages text[], license_number text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT a.business_name, a.slug, a.logo_key, a.cover_key, a.about_en, a.about_am, a.office_address, a.sub_city_id,
         a.office_phone, a.website, a.languages, a.license_number
    FROM public.agency_profiles a WHERE a.profile_id = auth.uid()
$$;


--
-- Name: notify_saved_search_matches(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_saved_search_matches() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
    where public.listing_is_discoverable(l.status, l.deleted_at)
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
end; $$;


--
-- Name: owner_add_listing_media(uuid, text, boolean, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_add_listing_media(p_listing_id uuid, p_storage_url text, p_is_primary boolean DEFAULT false, p_sort_order integer DEFAULT 0) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
$$;


--
-- Name: owner_clear_deal(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_clear_deal(p_id uuid) RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: owner_create_listing(text, text, numeric, text, text, uuid, integer, integer, numeric, boolean, boolean, boolean, boolean, boolean, boolean, boolean, numeric, numeric, integer, text, boolean, text, integer, text[], text[], text[], numeric, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_create_listing(p_title text, p_description text, p_price numeric, p_property_type text, p_purpose text, p_sub_city_id uuid, p_bedrooms integer DEFAULT 0, p_bathrooms integer DEFAULT 0, p_area_sqm numeric DEFAULT NULL::numeric, p_is_furnished boolean DEFAULT false, p_has_parking boolean DEFAULT false, p_has_generator boolean DEFAULT false, p_has_water_tank boolean DEFAULT false, p_has_elevator boolean DEFAULT false, p_has_security_guard boolean DEFAULT false, p_has_balcony_terrace boolean DEFAULT false, p_lat numeric DEFAULT NULL::numeric, p_lng numeric DEFAULT NULL::numeric, p_floor_count integer DEFAULT 0, p_woreda text DEFAULT NULL::text, p_is_negotiable boolean DEFAULT false, p_construction_status text DEFAULT 'ready_to_move'::text, p_kitchens integer DEFAULT NULL::integer, p_nearby_schools text[] DEFAULT NULL::text[], p_nearby_hospitals text[] DEFAULT NULL::text[], p_nearby_markets text[] DEFAULT NULL::text[], p_deal_price numeric DEFAULT NULL::numeric, p_deal_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_role     public."UserRole";
  v_status   public."ProfileStatus";
  v_id       uuid;
begin
  if auth.uid() is null then
    raise exception 'unauthenticated';
  end if;

  -- v2: any signed-in user may list; staff accounts cannot (roles-and-permissions §1); a suspended one cannot write.
  select role, status into v_role, v_status from public.profiles where id = auth.uid() and deleted_at is null;
  if v_role is null or v_role <> 'user' then
    raise exception 'not_an_owner';
  end if;
  if v_status <> 'active' then
    raise exception 'account_suspended';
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
    status, owner_id,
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
    'draft', auth.uid(),
    now(), now(), now()
  )
  returning id into v_id;

  -- the account type stays null until the first listing (roles-and-permissions §1)
  update public.profiles set account_type = 'individual' where id = auth.uid() and account_type is null;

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
$$;


--
-- Name: owner_delete_listing(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_delete_listing(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner  uuid;
  v_status public."ListingStatus";
begin
  select owner_id, status into v_owner, v_status from public.listings where id = p_id;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if not public._profile_active(auth.uid()) then
    raise exception 'account_suspended';
  end if;

  -- a terminal listing (rented, sold, removed, archived) has no way out, so it is only soft-deleted
  if v_status not in ('rented', 'sold', 'removed', 'archived') then
    perform public._transition_listing(p_id, 'archived', v_status);
  end if;

  update public.listings set deleted_at = now(), updated_at = now() where id = p_id;
end;
$$;


--
-- Name: owner_delete_listing_media(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_delete_listing_media(p_media_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner   uuid;
  v_listing uuid;
  v_primary boolean;
begin
  select l.owner_id, m.listing_id, m.is_primary
    into v_owner, v_listing, v_primary
  from public.listing_media m
  join public.listings l on l.id = m.listing_id
  where m.id = p_media_id and l.deleted_at is null;

  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  delete from public.listing_media where id = p_media_id;

  -- If the cover was removed, promote the next photo so a cover always exists.
  if v_primary then
    update public.listing_media set is_primary = true
    where id = (
      select id from public.listing_media
      where listing_id = v_listing
      order by sort_order asc, created_at asc
      limit 1
    );
  end if;
end;
$$;


--
-- Name: owner_delete_listing_video(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_delete_listing_video(p_media_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner uuid;
  v_uid   uuid := auth.uid();
begin
  select l.owner_id into v_owner
  from public.listing_media m
  join public.listings l on l.id = m.listing_id
  where m.id = p_media_id and m.media_type = 'video' and l.deleted_at is null;

  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> v_uid then
    raise exception 'forbidden';
  end if;

  delete from public.listing_media where id = p_media_id and media_type = 'video';
end;
$$;


--
-- Name: owner_get_listing(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_get_listing(p_id uuid) RETURNS json
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select row_to_json(t)
  from (
    select
      l.id, l.title, l.description, l.price::text as price,
      l.property_type::text as property_type, l.purpose::text as purpose,
      l.sub_city_id, public._legacy_listing_status(l.status) as status,
      l.lat::text as lat, l.lng::text as lng,
      l.is_negotiable,
      l.construction_status::text as construction_status,
      null::text as deal_price, null::timestamptz as deal_expires_at,
      pm.bedrooms, pm.bathrooms, pm.kitchens, pm.area_sqm::text as area_sqm,
      pm.floor_count, pm.woreda,
      pm.nearby_schools, pm.nearby_hospitals, pm.nearby_markets,
      pm.is_furnished, pm.has_parking, pm.has_generator, pm.has_water_tank,
      pm.has_elevator, pm.has_security_guard, pm.has_balcony_terrace
    from public.listings l
    left join public.property_metadata pm on pm.id = l.id
    where l.id = p_id and l.owner_id = auth.uid() and l.deleted_at is null
  ) t;
$$;


--
-- Name: owner_get_listing_video(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_get_listing_video(p_listing_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner uuid;
  v_out   jsonb;
begin
  select owner_id into v_owner
  from public.listings
  where id = p_listing_id and deleted_at is null;

  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  select jsonb_build_object('id', m.id, 'storage_url', m.storage_url, 'status', m.status::text)
    into v_out
  from public.listing_media m
  where m.listing_id = p_listing_id and m.media_type = 'video' and m.status <> 'failed'
  limit 1;

  return v_out; -- null when the listing has no video
end;
$$;


--
-- Name: owner_list_listing_media(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_list_listing_media(p_listing_id uuid) RETURNS json
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner uuid;
  v_out   json;
begin
  select owner_id into v_owner from public.listings where id = p_listing_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  select coalesce(json_agg(row_to_json(t) order by t.is_primary desc, t.sort_order asc, t.created_at asc), '[]'::json)
    into v_out
  from (
    select id, storage_url, is_primary, sort_order, created_at
    from public.listing_media
    where listing_id = p_listing_id and media_type = 'image'
  ) t;
  return v_out;
end;
$$;


--
-- Name: owner_list_offers(integer, timestamp with time zone, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_list_offers(p_limit integer DEFAULT 20, p_cursor_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_id uuid DEFAULT NULL::uuid, p_bucket text DEFAULT 'all'::text) RETURNS json
    LANGUAGE plpgsql STABLE
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: owner_notify_self(text, text, text, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_notify_self(p_template text, p_title text, p_body text, p_deep_link text, p_payload jsonb DEFAULT '{}'::jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if auth.uid() is null then
    return;
  end if;
  insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  values (auth.uid(), p_template, coalesce(p_payload, '{}'::jsonb), p_title, p_body, p_deep_link);
exception when others then
  -- Best-effort: a notification failure must never abort the owner's action.
  null;
end;
$$;


--
-- Name: owner_renew_listing(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_renew_listing(p_id uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner  uuid;
  v_status public."ListingStatus";
  v_title  text;
begin
  select owner_id, status, title into v_owner, v_status, v_title
  from public.listings where id = p_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if not public._profile_active(auth.uid()) then
    raise exception 'account_suspended';
  end if;
  if v_status <> 'active' then
    raise exception 'invalid_status';
  end if;

  update public.listings
    set last_renewed_at = now(), ranked_at = now(), updated_at = now()
    where id = p_id;

  perform public.owner_notify_self(
    'listing_renewed',
    'Listing renewed',
    '“' || v_title || '” is renewed and back in top placement for the next 30 days.',
    '/owner',
    jsonb_build_object('listing_id', p_id)
  );

  return 'renewed';
end;
$$;


--
-- Name: owner_request_video_upload(uuid, text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_request_video_upload(p_listing_id uuid, p_content_type text, p_size_bytes integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner uuid;
  v_uid   uuid := auth.uid();
  v_ext   text;
  v_key   text;
  v_id    uuid;
begin
  if v_uid is null then
    raise exception 'unauthenticated';
  end if;
  if exists (select 1 from public.profiles where id = v_uid and role = 'local_broker') then
    raise exception 'broker_not_allowed';
  end if;

  select owner_id into v_owner
  from public.listings
  where id = p_listing_id and deleted_at is null;

  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> v_uid then
    raise exception 'forbidden';
  end if;

  if p_content_type not in ('video/mp4', 'video/webm') then
    raise exception 'unsupported_format';
  end if;

  if p_size_bytes is null or p_size_bytes <= 0 or p_size_bytes > 50 * 1024 * 1024 then
    raise exception 'file_too_large';
  end if;

  if exists (
    select 1 from public.listing_media
    where listing_id = p_listing_id and media_type = 'video' and status <> 'failed'
  ) then
    raise exception 'video_already_exists';
  end if;

  v_ext := case when p_content_type = 'video/webm' then 'webm' else 'mp4' end;
  v_key := 'videos/' || p_listing_id || '/' || extract(epoch from now())::bigint || '-' || substr(md5(random()::text), 1, 8) || '.' || v_ext;

  insert into public.listing_media (
    listing_id, storage_url, watermark_status, watermarked_url, upload_source,
    is_primary, sort_order, uploaded_by_id, media_type, provider, status, size_bytes
  ) values (
    p_listing_id, v_key, 'applied', v_key, 'owner_upload',
    false, -1, v_uid, 'video', 'r2', 'pending', p_size_bytes
  ) returning id into v_id;

  return jsonb_build_object('media_id', v_id, 'object_key', v_key, 'content_type', p_content_type);
end;
$$;


--
-- Name: owner_set_media_order(uuid, uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_set_media_order(p_listing_id uuid, p_ids uuid[]) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner uuid;
begin
  select owner_id into v_owner from public.listings where id = p_listing_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  update public.listing_media m
     set sort_order = t.ord - 1
  from unnest(p_ids) with ordinality as t(mid, ord)
  where m.id = t.mid and m.listing_id = p_listing_id;
end;
$$;


--
-- Name: owner_set_primary_media(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_set_primary_media(p_media_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner   uuid;
  v_listing uuid;
begin
  select l.owner_id, m.listing_id into v_owner, v_listing
  from public.listing_media m
  join public.listings l on l.id = m.listing_id
  where m.id = p_media_id and l.deleted_at is null;

  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  update public.listing_media set is_primary = false where listing_id = v_listing;
  update public.listing_media set is_primary = true  where id = p_media_id;
end;
$$;


--
-- Name: owner_submit_listing(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_submit_listing(p_id uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner uuid;
  v_status public."ListingStatus";
begin
  select owner_id, status into v_owner, v_status from public.listings where id = p_id;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if not public._profile_active(auth.uid()) then
    raise exception 'account_suspended';
  end if;
  if v_status not in ('draft', 'rejected') then
    raise exception 'invalid_status';
  end if;

  perform public._transition_listing(p_id, 'pending_review', v_status);

  return public._legacy_listing_status('pending_review');
end;
$$;


--
-- Name: owner_update_listing(uuid, text, text, numeric, text, text, uuid, integer, integer, numeric, boolean, boolean, boolean, boolean, boolean, boolean, boolean, numeric, numeric, integer, text, boolean, text, integer, text[], text[], text[], numeric, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_update_listing(p_id uuid, p_title text, p_description text, p_price numeric, p_property_type text, p_purpose text, p_sub_city_id uuid, p_bedrooms integer DEFAULT 0, p_bathrooms integer DEFAULT 0, p_area_sqm numeric DEFAULT NULL::numeric, p_is_furnished boolean DEFAULT false, p_has_parking boolean DEFAULT false, p_has_generator boolean DEFAULT false, p_has_water_tank boolean DEFAULT false, p_has_elevator boolean DEFAULT false, p_has_security_guard boolean DEFAULT false, p_has_balcony_terrace boolean DEFAULT false, p_lat numeric DEFAULT NULL::numeric, p_lng numeric DEFAULT NULL::numeric, p_floor_count integer DEFAULT 0, p_woreda text DEFAULT NULL::text, p_is_negotiable boolean DEFAULT false, p_construction_status text DEFAULT 'ready_to_move'::text, p_kitchens integer DEFAULT NULL::integer, p_nearby_schools text[] DEFAULT NULL::text[], p_nearby_hospitals text[] DEFAULT NULL::text[], p_nearby_markets text[] DEFAULT NULL::text[], p_deal_price numeric DEFAULT NULL::numeric, p_deal_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
  if not public._profile_active(auth.uid()) then
    raise exception 'account_suspended';
  end if;
  if v_status not in ('draft', 'pending_review', 'active', 'paused', 'rejected') then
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

  -- v2: a live listing stays live while an edit waits for review (spec listing-lifecycle §1, listing_revisions, S3.1), so an
  -- edit no longer moves the status. v1 sent an edited active listing back to review.
  v_new := v_status;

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

  return public._legacy_listing_status(v_new);
end;
$$;


--
-- Name: public_agency_page(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.public_agency_page(p_slug text) RETURNS TABLE(profile_id uuid, business_name text, slug text, logo_key text, cover_key text, about_en text, about_am text, office_address text, sub_city_name text, city_name text, office_phone text, website text, languages text[], license_number text, member_since integer, trust_badges text[], status_badges text[])
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
$$;


--
-- Name: public_lister_page(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.public_lister_page(p_id uuid) RETURNS TABLE(profile_id uuid, display_name text, avatar_key text, member_since integer, trust_badges text[], status_badges text[], agency_slug text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
$$;


--
-- Name: register_push_token(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.register_push_token(p_token text, p_platform text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if coalesce(p_token, '') = '' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  insert into public.device_push_tokens (profile_id, expo_token, platform, updated_at)
  values (v_uid, p_token, p_platform, now())
  on conflict (expo_token) do update
    set profile_id = excluded.profile_id, platform = excluded.platform, updated_at = now();
  return jsonb_build_object('ok', true);
end; $$;


--
-- Name: report_fall_through(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.report_fall_through(p_offer_id uuid) RETURNS jsonb
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: report_listing(uuid, text[], text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.report_listing(p_listing_id uuid, p_reasons text[], p_note text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_note  text := nullif(trim(coalesce(p_note, '')), '');
  v_uid   uuid := auth.uid();
  v_owner uuid;
  v_role  text;
  v_status text;
  v_id    uuid;
begin
  -- only a listing the public can see: a draft, a pending or a removed listing answers exactly like an id that does not exist
  select l.owner_id into v_owner
  from public.listings l
  where l.id = p_listing_id and public.listing_is_discoverable(l.status, l.deleted_at);
  if not found then
    raise exception 'not_found';
  end if;

  if v_uid is not null then
    select a.role, a.status into v_role, v_status from public.current_actor() a;
    if v_status is distinct from 'active' then
      raise exception 'account_suspended';
    end if;
    -- the seeker cell of listing.report: a user, not the listing's lister (staff take listings down, they do not report them)
    if v_role is distinct from 'user' or v_owner = v_uid then
      raise exception 'forbidden';
    end if;
  end if;

  if (p_reasons is null or array_length(p_reasons, 1) is null) and v_note is null then
    raise exception 'empty_report';
  end if;

  insert into public.listing_reports (listing_id, reporter_id, reasons, note)
  values (p_listing_id, v_uid, coalesce(p_reasons, '{}'), v_note)
  returning id into v_id;

  return v_id;
end;
$$;


--
-- Name: request_boost(uuid, uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.request_boost(p_listing_id uuid, p_package_id uuid, p_bank_account_id uuid, p_bank_reference text) RETURNS uuid
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: respond_offer(uuid, text, numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.respond_offer(p_offer_id uuid, p_action text, p_counter_amount numeric DEFAULT NULL::numeric) RETURNS jsonb
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: sub_city_exists(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sub_city_exists(p_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (SELECT 1 FROM public.sub_cities WHERE id = p_id)
$$;


--
-- Name: submit_offer(uuid, numeric, integer, date, integer, text, boolean, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.submit_offer(p_listing_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_lease_duration_months integer DEFAULT NULL::integer, p_occupant_type text DEFAULT NULL::text, p_has_pets boolean DEFAULT false, p_move_in_end date DEFAULT NULL::date) RETURNS uuid
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: update_agency_profile(text, text, text, text, uuid, text, text, text[], text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_agency_profile(p_business_name text, p_about_en text, p_about_am text, p_office_address text, p_sub_city_id uuid, p_office_phone text, p_website text, p_languages text[], p_logo_key text, p_cover_key text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
$$;


--
-- Name: update_my_avatar(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_my_avatar(p_avatar_url text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.profiles set avatar_url = p_avatar_url, updated_at = now() where id = auth.uid();
  return jsonb_build_object('ok', true);
end;
$$;


--
-- Name: update_notification_prefs(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_notification_prefs(p_prefs jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v uuid := auth.uid();
begin
  if v is null then raise exception 'unauthorized'; end if;
  update public.profiles
     set notification_prefs = coalesce(notification_prefs, '{}'::jsonb) || jsonb_build_object(
           'push_enabled', coalesce((p_prefs->>'push_enabled')::boolean, true),
           'listings',     coalesce((p_prefs->>'listings')::boolean, true),
           'deals',        coalesce((p_prefs->>'deals')::boolean, true),
           'showings',     coalesce((p_prefs->>'showings')::boolean, true),
           'account',      coalesce((p_prefs->>'account')::boolean, true)
         ),
         updated_at = now()
   where id = v;
  return jsonb_build_object('ok', true);
end $$;


--
-- Name: verification_queue(text, text, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.verification_queue(p_tab text, p_kind text DEFAULT NULL::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0) RETURNS TABLE(verification_id uuid, kind public."VerificationKind", status public."VerificationStatus", profile_id uuid, profile_name text, account_type text, agency_name text, document_type text, document_no text, name_on_document text, expires_on date, evidence_count integer, submitted_at timestamp with time zone, decided_at timestamp with time zone, decided_by_name text, reason_code text, resubmission boolean, total bigint)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  IF p_tab NOT IN ('pending', 'approved', 'rejected', 'revoked', 'expiring') THEN
    RAISE EXCEPTION 'invalid_input' USING DETAIL = 'tab';
  END IF;
  IF p_kind IS NOT NULL AND p_kind NOT IN ('identity', 'business_license') THEN
    RAISE EXCEPTION 'invalid_input' USING DETAIL = 'kind';
  END IF;
  RETURN QUERY
  WITH rows AS (
    SELECT v.id AS vid, v.kind AS vkind, v.status AS vstatus, v.profile_id AS pid, p.full_name AS pname, p.account_type::text AS ptype,
           ag.business_name AS aname, v.document_type AS dtype, v.document_no AS dno, v.name_on_document AS dname,
           v.expires_on AS vexpires, cardinality(v.evidence_keys) AS ev,
           v.created_at AS vsubmitted,
           CASE v.status WHEN 'revoked' THEN coalesce(v.revoked_at, v.updated_at)
                         WHEN 'submitted' THEN NULL ELSE coalesce(v.reviewed_at, v.updated_at) END AS vdecided,
           coalesce(rb.full_name, rv.full_name) AS bname, v.reason_code AS vreason,
           EXISTS (SELECT 1 FROM public.verifications o
                    WHERE o.profile_id = v.profile_id AND o.kind = v.kind AND o.id <> v.id
                      AND o.status IN ('rejected', 'revoked') AND o.created_at < v.created_at) AS again
      FROM public.verifications v
      JOIN public.profiles p ON p.id = v.profile_id
      LEFT JOIN public.agency_profiles ag ON ag.profile_id = v.profile_id
      LEFT JOIN public.profiles rv ON rv.id = v.reviewed_by
      LEFT JOIN public.profiles rb ON rb.id = v.revoked_by
     WHERE v.kind IN ('identity', 'business_license')
       AND (p_kind IS NULL OR v.kind::text = p_kind)
       AND CASE p_tab WHEN 'pending'  THEN v.status = 'submitted'
                      WHEN 'approved' THEN v.status = 'approved'
                      WHEN 'rejected' THEN v.status = 'rejected'
                      WHEN 'revoked'  THEN v.status = 'revoked'
                      ELSE v.status = 'approved' AND v.expires_on IS NOT NULL AND v.expires_on <= current_date + 30 END
  )
  SELECT r.vid, r.vkind, r.vstatus, r.pid, r.pname, r.ptype, r.aname, r.dtype, r.dno, r.dname, r.vexpires, r.ev,
         r.vsubmitted, r.vdecided, r.bname, r.vreason, r.again, count(*) OVER ()
    FROM rows r
   ORDER BY CASE WHEN p_tab = 'pending' THEN r.vsubmitted END ASC NULLS LAST,
            CASE WHEN p_tab = 'expiring' THEN r.vexpires END ASC NULLS LAST,
            r.vdecided DESC NULLS LAST, r.vid
   LIMIT greatest(least(p_limit, 100), 1) OFFSET greatest(p_offset, 0);
END
$$;


--
-- Name: verification_subject(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.verification_subject(p_verification uuid) RETURNS TABLE(profile_id uuid, full_name text, account_type text, profile_status text, member_since timestamp with time zone, agency_name text, agency_license_number text, phone_verified boolean, trust_badges text[], listings_live integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  RETURN QUERY
  SELECT p.id, p.full_name, p.account_type::text, p.status::text, p.created_at,
         ag.business_name, ag.license_number,
         ('phone_verified' = ANY (public._profile_trust_badges(p.id))),
         public._profile_trust_badges(p.id),
         (SELECT count(*)::integer FROM public.listings l
           WHERE l.owner_id = p.id AND l.deleted_at IS NULL AND l.status IN ('active', 'paused', 'under_offer'))
    FROM public.verifications v
    JOIN public.profiles p ON p.id = v.profile_id
    LEFT JOIN public.agency_profiles ag ON ag.profile_id = p.id
   WHERE v.id = p_verification;
END
$$;


--
-- Name: verification_tab_counts(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.verification_tab_counts() RETURNS TABLE(pending integer, approved integer, rejected integer, revoked integer, expiring integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  RETURN QUERY SELECT
    (SELECT count(*)::integer FROM public.verifications v WHERE v.kind IN ('identity', 'business_license') AND v.status = 'submitted'),
    (SELECT count(*)::integer FROM public.verifications v WHERE v.kind IN ('identity', 'business_license') AND v.status = 'approved'),
    (SELECT count(*)::integer FROM public.verifications v WHERE v.kind IN ('identity', 'business_license') AND v.status = 'rejected'),
    (SELECT count(*)::integer FROM public.verifications v WHERE v.kind IN ('identity', 'business_license') AND v.status = 'revoked'),
    (SELECT count(*)::integer FROM public.verifications v
      WHERE v.kind IN ('identity', 'business_license') AND v.status = 'approved'
        AND v.expires_on IS NOT NULL AND v.expires_on <= current_date + 30);
END
$$;


--
-- Name: withdraw_offer(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.withdraw_offer(p_offer_id uuid) RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$$;


--
-- Name: ba_user; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ba_user (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    "emailVerified" boolean DEFAULT false NOT NULL,
    image text,
    "phoneNumber" text,
    "phoneNumberVerified" boolean,
    "lastSignInAt" timestamp(6) with time zone,
    "createdAt" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(6) with time zone NOT NULL
);


--
-- Name: users; Type: VIEW; Schema: auth; Owner: -
--

CREATE VIEW auth.users AS
 SELECT id,
    email,
    "phoneNumber" AS phone,
    jsonb_strip_nulls(jsonb_build_object('full_name', name, 'name', name, 'phone', "phoneNumber", 'phone_number', "phoneNumber")) AS raw_user_meta_data,
        CASE
            WHEN "emailVerified" THEN "updatedAt"
            ELSE NULL::timestamp with time zone
        END AS email_confirmed_at,
    "createdAt" AS created_at,
    "updatedAt" AS updated_at
   FROM public.ba_user u;


--
-- Name: _prisma_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public._prisma_migrations (
    id character varying(36) NOT NULL,
    checksum character varying(64) NOT NULL,
    finished_at timestamp with time zone,
    migration_name character varying(255) NOT NULL,
    logs text,
    rolled_back_at timestamp with time zone,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    applied_steps_count integer DEFAULT 0 NOT NULL
);


--
-- Name: listing_boosts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listing_boosts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    kind public."BoostKind" NOT NULL,
    entitlement_id uuid NOT NULL,
    city_id uuid,
    duration_days integer,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone,
    status public."BoostStatus" NOT NULL,
    cancelled_at timestamp with time zone,
    cancel_reason text,
    credit_entitlement_id uuid,
    started_notified_at timestamp with time zone,
    ending_notified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT ck_listing_boosts_shape CHECK ((((kind = 'refresh'::public."BoostKind") AND (ends_at IS NULL) AND (duration_days IS NULL) AND (city_id IS NULL) AND (status = 'ended'::public."BoostStatus")) OR ((kind = 'premium'::public."BoostKind") AND (ends_at > starts_at) AND (duration_days > 0) AND (city_id IS NULL)) OR ((kind = 'featured'::public."BoostKind") AND (ends_at > starts_at) AND (duration_days > 0) AND (city_id IS NOT NULL))))
);


--
-- Name: active_listing_boosts; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.active_listing_boosts AS
 SELECT b.listing_id,
    (b.kind)::text AS kind,
    b.city_id,
    b.starts_at,
    b.ends_at
   FROM (public.listing_boosts b
     JOIN public.listings l ON ((l.id = b.listing_id)))
  WHERE ((b.kind = ANY (ARRAY['premium'::public."BoostKind", 'featured'::public."BoostKind"])) AND (b.status = 'active'::public."BoostStatus") AND (b.starts_at <= now()) AND (b.ends_at > now()) AND public.listing_is_discoverable(l.status, l.deleted_at));


--
-- Name: agency_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agency_profiles (
    profile_id uuid NOT NULL,
    business_name text NOT NULL,
    slug text NOT NULL,
    logo_key text,
    cover_key text,
    about_en text,
    about_am text,
    office_address text,
    sub_city_id uuid,
    office_phone text,
    website text,
    languages text[] DEFAULT ARRAY[]::text[] NOT NULL,
    license_number text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agency_profiles_business_name_nonblank CHECK ((btrim(business_name) <> ''::text)),
    CONSTRAINT agency_profiles_slug_format CHECK ((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text))
);


--
-- Name: audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    action text NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    actor_id uuid,
    old_value jsonb,
    new_value jsonb,
    ip_address text,
    note text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT audit_logs_action_format CHECK ((action ~ '^[a-z][a-z0-9_]*$'::text))
);


--
-- Name: ba_account; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ba_account (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    "providerId" text NOT NULL,
    "accountId" text NOT NULL,
    "userId" uuid NOT NULL,
    "accessToken" text,
    "refreshToken" text,
    "idToken" text,
    "accessTokenExpiresAt" timestamp(6) with time zone,
    "refreshTokenExpiresAt" timestamp(6) with time zone,
    scope text,
    password text,
    "createdAt" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(6) with time zone NOT NULL
);


--
-- Name: ba_jwks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ba_jwks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    "publicKey" text NOT NULL,
    "privateKey" text NOT NULL,
    alg text,
    crv text,
    "createdAt" timestamp(6) with time zone NOT NULL,
    "expiresAt" timestamp(6) with time zone
);


--
-- Name: ba_session; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ba_session (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    token text NOT NULL,
    "expiresAt" timestamp(6) with time zone NOT NULL,
    "ipAddress" text,
    "userAgent" text,
    "userId" uuid NOT NULL,
    "portalRole" text,
    "portalStatus" text,
    "createdAt" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(6) with time zone NOT NULL
);


--
-- Name: ba_verification; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ba_verification (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    identifier text NOT NULL,
    value text NOT NULL,
    "expiresAt" timestamp(6) with time zone NOT NULL,
    "createdAt" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(6) with time zone NOT NULL
);


--
-- Name: billing_details; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.billing_details (
    profile_id uuid NOT NULL,
    legal_name text,
    tin text,
    address text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT billing_details_address CHECK (((address IS NULL) OR (char_length(address) <= 300))),
    CONSTRAINT billing_details_legal_name CHECK (((legal_name IS NULL) OR ((btrim(legal_name) <> ''::text) AND (char_length(legal_name) <= 160)))),
    CONSTRAINT billing_details_tin CHECK (((tin IS NULL) OR (tin ~ '^[0-9A-Za-z-]{5,20}$'::text)))
);


--
-- Name: catalog_prices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.catalog_prices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    amount numeric(15,2) NOT NULL,
    currency text DEFAULT 'ETB'::text NOT NULL,
    effective_from timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT catalog_prices_amount_range CHECK ((amount >= (0)::numeric)),
    CONSTRAINT catalog_prices_currency CHECK ((currency = 'ETB'::text))
);


--
-- Name: catalog_products; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.catalog_products (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    kind public."CatalogProductKind" NOT NULL,
    purpose public."ListingPurpose",
    category public."ListingCategory",
    duration_days integer,
    pack_size integer,
    plan_id uuid,
    billing_period public."BillingPeriod",
    name_en text NOT NULL,
    name_am text NOT NULL,
    is_active boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT catalog_products_code_format CHECK ((code ~ '^[a-z][a-z0-9_]*$'::text)),
    CONSTRAINT catalog_products_dimensions CHECK (
CASE kind
    WHEN 'posting_fee'::public."CatalogProductKind" THEN ((purpose IS NOT NULL) AND (category IS NOT NULL) AND ((duration_days >= 1) AND (duration_days <= 366)) AND (pack_size IS NULL) AND (plan_id IS NULL) AND (billing_period IS NULL))
    WHEN 'boost_premium'::public."CatalogProductKind" THEN (((duration_days >= 1) AND (duration_days <= 366)) AND (purpose IS NULL) AND (category IS NULL) AND (pack_size IS NULL) AND (plan_id IS NULL) AND (billing_period IS NULL))
    WHEN 'boost_featured'::public."CatalogProductKind" THEN (((duration_days >= 1) AND (duration_days <= 366)) AND (purpose IS NULL) AND (category IS NULL) AND (pack_size IS NULL) AND (plan_id IS NULL) AND (billing_period IS NULL))
    WHEN 'boost_refresh'::public."CatalogProductKind" THEN (((pack_size >= 1) AND (pack_size <= 1000)) AND (purpose IS NULL) AND (category IS NULL) AND (duration_days IS NULL) AND (plan_id IS NULL) AND (billing_period IS NULL))
    WHEN 'subscription'::public."CatalogProductKind" THEN ((plan_id IS NOT NULL) AND (billing_period IS NOT NULL) AND (purpose IS NULL) AND (category IS NULL) AND (duration_days IS NULL) AND (pack_size IS NULL))
    ELSE NULL::boolean
END),
    CONSTRAINT catalog_products_names_present CHECK (((btrim(name_en) <> ''::text) AND (btrim(name_am) <> ''::text)))
);


--
-- Name: cities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    country text DEFAULT 'Ethiopia'::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    timezone text DEFAULT 'Africa/Addis_Ababa'::text NOT NULL
);


--
-- Name: company_bank_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.company_bank_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bank_name text NOT NULL,
    account_name text NOT NULL,
    account_number text NOT NULL,
    kind public."BankAccountKind" DEFAULT 'bank'::public."BankAccountKind" NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT company_bank_accounts_account_name CHECK (((btrim(account_name) <> ''::text) AND (char_length(account_name) <= 120))),
    CONSTRAINT company_bank_accounts_account_number CHECK (((btrim(account_number) <> ''::text) AND (char_length(account_number) <= 40))),
    CONSTRAINT company_bank_accounts_bank_name CHECK (((btrim(bank_name) <> ''::text) AND (char_length(bank_name) <= 80))),
    CONSTRAINT company_bank_accounts_sort CHECK (((sort_order >= 0) AND (sort_order <= 10000)))
);


--
-- Name: company_profile; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.company_profile (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    legal_name text DEFAULT 'Gezalink'::text NOT NULL,
    tin text,
    address text,
    email text,
    phone text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT company_profile_address CHECK (((address IS NULL) OR (char_length(address) <= 300))),
    CONSTRAINT company_profile_email CHECK (((email IS NULL) OR (char_length(email) <= 120))),
    CONSTRAINT company_profile_legal_name CHECK (((btrim(legal_name) <> ''::text) AND (char_length(legal_name) <= 160))),
    CONSTRAINT company_profile_phone CHECK (((phone IS NULL) OR (char_length(phone) <= 40))),
    CONSTRAINT company_profile_tin CHECK (((tin IS NULL) OR (tin ~ '^[0-9A-Za-z-]{5,20}$'::text)))
);


--
-- Name: contact_reveals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.contact_reveals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    viewer_id uuid NOT NULL,
    lister_id uuid NOT NULL,
    channel public."ContactChannel" NOT NULL,
    at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT contact_reveals_two_people CHECK ((viewer_id <> lister_id))
);


--
-- Name: conversation_participants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.conversation_participants (
    conversation_id uuid NOT NULL,
    profile_id uuid NOT NULL,
    last_read_message_id uuid,
    muted boolean DEFAULT false NOT NULL,
    archived boolean DEFAULT false NOT NULL,
    last_push_at timestamp with time zone,
    digest_through_seq bigint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);


--
-- Name: cron_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cron_runs (
    id bigint NOT NULL,
    job text NOT NULL,
    started_at timestamp with time zone NOT NULL,
    finished_at timestamp with time zone NOT NULL,
    outcome text NOT NULL,
    error text,
    CONSTRAINT cron_runs_error_check CHECK (((error IS NULL) OR (char_length(error) <= 500))),
    CONSTRAINT cron_runs_job_check CHECK ((job ~ '^[a-z][a-z0-9-]*$'::text)),
    CONSTRAINT cron_runs_outcome_check CHECK ((outcome = ANY (ARRAY['ok'::text, 'failed'::text, 'skipped'::text])))
);


--
-- Name: cron_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.cron_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: cron_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.cron_runs_id_seq OWNED BY public.cron_runs.id;


--
-- Name: device_push_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.device_push_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    expo_token text NOT NULL,
    platform text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: entitlement_ledger; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.entitlement_ledger (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entitlement_id uuid NOT NULL,
    event text NOT NULL,
    actor_id uuid,
    listing_id uuid,
    at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    note text,
    CONSTRAINT ck_entitlement_ledger_event CHECK ((event = ANY (ARRAY['granted'::text, 'consumed'::text, 'released'::text, 'expired'::text, 'revoked'::text])))
);


--
-- Name: entitlements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.entitlements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind public."EntitlementKind" NOT NULL,
    category public."ListingCategory",
    purpose public."ListingPurpose",
    duration_days integer,
    source public."EntitlementSource" NOT NULL,
    source_order_item_id uuid,
    source_ordinal integer DEFAULT 1 NOT NULL,
    subscription_id uuid,
    status public."EntitlementStatus" DEFAULT 'available'::public."EntitlementStatus" NOT NULL,
    consumed_by_listing_id uuid,
    consumed_at timestamp with time zone,
    valid_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT ck_entitlements_order_link CHECK (((source_order_item_id IS NULL) OR (source = 'order'::public."EntitlementSource"))),
    CONSTRAINT ck_entitlements_ordinal CHECK ((source_ordinal >= 1)),
    CONSTRAINT ck_entitlements_shape CHECK ((((kind = 'listing_slot'::public."EntitlementKind") AND (duration_days IS NOT NULL) AND (duration_days > 0)) OR ((kind = ANY (ARRAY['boost_premium'::public."EntitlementKind", 'boost_featured'::public."EntitlementKind"])) AND (duration_days IS NOT NULL) AND (duration_days > 0) AND (category IS NULL) AND (purpose IS NULL)) OR ((kind = 'refresh'::public."EntitlementKind") AND (duration_days IS NULL) AND (category IS NULL) AND (purpose IS NULL)))),
    CONSTRAINT ck_entitlements_subscription_link CHECK (((subscription_id IS NULL) OR (source = 'subscription'::public."EntitlementSource")))
);


--
-- Name: feature_flags; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.feature_flags (
    key text NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    audience jsonb DEFAULT '{}'::jsonb NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT feature_flags_audience_object CHECK ((jsonb_typeof(audience) = 'object'::text)),
    CONSTRAINT feature_flags_key_format CHECK ((key ~ '^[a-z][a-z0-9_]*$'::text))
);


--
-- Name: in_app_notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.in_app_notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    recipient_id uuid NOT NULL,
    template_id text NOT NULL,
    payload jsonb NOT NULL,
    title text DEFAULT ''::text NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    deep_link text,
    is_read boolean DEFAULT false NOT NULL,
    read_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: invoice_counters; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invoice_counters (
    year integer NOT NULL,
    last_seq integer DEFAULT 0 NOT NULL,
    CONSTRAINT invoice_counters_range CHECK ((((year >= 2000) AND (year <= 9999)) AND (last_seq >= 0)))
);


--
-- Name: invoices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invoices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    user_id uuid NOT NULL,
    year integer NOT NULL,
    seq integer NOT NULL,
    number text NOT NULL,
    issued_at timestamp with time zone DEFAULT now() NOT NULL,
    buyer_name text NOT NULL,
    buyer_tin text,
    buyer_address text,
    seller jsonb NOT NULL,
    lines jsonb NOT NULL,
    vat_rate numeric(5,4) NOT NULL,
    subtotal numeric(15,2) NOT NULL,
    vat_amount numeric(15,2) NOT NULL,
    total numeric(15,2) NOT NULL,
    currency text DEFAULT 'ETB'::text NOT NULL,
    pdf_key_en text,
    pdf_key_am text,
    pdf_rendered_at timestamp with time zone,
    refunded_at timestamp with time zone,
    CONSTRAINT invoices_currency CHECK ((currency = 'ETB'::text)),
    CONSTRAINT invoices_lines_array CHECK ((jsonb_typeof(lines) = 'array'::text)),
    CONSTRAINT invoices_number_format CHECK ((number = ((('GZ-INV-'::text || (year)::text) || '-'::text) || lpad((seq)::text, 6, '0'::text)))),
    CONSTRAINT invoices_pdf_keys_private CHECK ((((pdf_key_en IS NULL) OR (pdf_key_en ~~ 'invoices/%'::text)) AND ((pdf_key_am IS NULL) OR (pdf_key_am ~~ 'invoices/%'::text)))),
    CONSTRAINT invoices_seq_positive CHECK ((seq >= 1)),
    CONSTRAINT invoices_totals_add_up CHECK (((subtotal + vat_amount) = total)),
    CONSTRAINT invoices_vat_rate_range CHECK (((vat_rate >= (0)::numeric) AND (vat_rate <= (1)::numeric)))
);


--
-- Name: job_outbox; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.job_outbox (
    id bigint NOT NULL,
    kind text NOT NULL,
    payload jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    claimed_at timestamp with time zone,
    done_at timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    deferred_at timestamp with time zone
);


--
-- Name: job_outbox_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.job_outbox_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: job_outbox_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.job_outbox_id_seq OWNED BY public.job_outbox.id;


--
-- Name: listing_daily_stats; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listing_daily_stats (
    listing_id uuid NOT NULL,
    day date NOT NULL,
    source public."ListingEventSource" DEFAULT 'organic'::public."ListingEventSource" NOT NULL,
    impressions integer DEFAULT 0 NOT NULL,
    views integer DEFAULT 0 NOT NULL,
    favorites integer DEFAULT 0 NOT NULL,
    reveals integer DEFAULT 0 NOT NULL,
    conversations integer DEFAULT 0 NOT NULL,
    offers integer DEFAULT 0 NOT NULL,
    viewings integer DEFAULT 0 NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_listing_daily_stats_counts CHECK (((impressions >= 0) AND (views >= 0) AND (favorites >= 0) AND (reveals >= 0) AND (conversations >= 0) AND (offers >= 0) AND (viewings >= 0)))
);


--
-- Name: listing_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listing_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    kind public."ListingEventKind" NOT NULL,
    source public."ListingEventSource" DEFAULT 'organic'::public."ListingEventSource" NOT NULL,
    actor_id uuid,
    session_id uuid,
    at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
)
PARTITION BY RANGE (at);


--
-- Name: listing_events_default; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listing_events_default (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    kind public."ListingEventKind" NOT NULL,
    source public."ListingEventSource" DEFAULT 'organic'::public."ListingEventSource" NOT NULL,
    actor_id uuid,
    session_id uuid,
    at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);


--
-- Name: listing_events_y2026m11; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listing_events_y2026m11 (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    kind public."ListingEventKind" NOT NULL,
    source public."ListingEventSource" DEFAULT 'organic'::public."ListingEventSource" NOT NULL,
    actor_id uuid,
    session_id uuid,
    at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);


--
-- Name: listing_events_y2026m12; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listing_events_y2026m12 (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    kind public."ListingEventKind" NOT NULL,
    source public."ListingEventSource" DEFAULT 'organic'::public."ListingEventSource" NOT NULL,
    actor_id uuid,
    session_id uuid,
    at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);


--
-- Name: listing_events_y2027m01; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listing_events_y2027m01 (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    kind public."ListingEventKind" NOT NULL,
    source public."ListingEventSource" DEFAULT 'organic'::public."ListingEventSource" NOT NULL,
    actor_id uuid,
    session_id uuid,
    at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);


--
-- Name: listing_events_y2027m02; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listing_events_y2027m02 (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    kind public."ListingEventKind" NOT NULL,
    source public."ListingEventSource" DEFAULT 'organic'::public."ListingEventSource" NOT NULL,
    actor_id uuid,
    session_id uuid,
    at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);


--
-- Name: listing_events_y2027m03; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listing_events_y2027m03 (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    kind public."ListingEventKind" NOT NULL,
    source public."ListingEventSource" DEFAULT 'organic'::public."ListingEventSource" NOT NULL,
    actor_id uuid,
    session_id uuid,
    at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);


--
-- Name: listing_media; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listing_media (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    storage_url text NOT NULL,
    watermark_status public."WatermarkStatus" DEFAULT 'pending'::public."WatermarkStatus" NOT NULL,
    watermarked_url text,
    upload_source public."MediaUploadSource" NOT NULL,
    is_primary boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    uploaded_by_id uuid NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    media_type public."MediaType" DEFAULT 'image'::public."MediaType" NOT NULL,
    provider public."MediaProvider" DEFAULT 'supabase'::public."MediaProvider" NOT NULL,
    status public."MediaAssetStatus" DEFAULT 'ready'::public."MediaAssetStatus" NOT NULL,
    size_bytes integer,
    phash text,
    width integer,
    height integer,
    is_blank boolean,
    analyzed_at timestamp with time zone,
    pending_revision_id uuid,
    CONSTRAINT ck_listing_media_phash CHECK (((phash IS NULL) OR (phash ~ '^[0-9a-f]{16}$'::text)))
);


--
-- Name: listing_moderation_checks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listing_moderation_checks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    revision_id uuid,
    run_id uuid NOT NULL,
    trigger text NOT NULL,
    check_name public."ListingCheckName" NOT NULL,
    status public."ListingCheckStatus" NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT ck_listing_check_trigger CHECK ((trigger = ANY (ARRAY['submit'::text, 'resubmit'::text, 'renew'::text, 'material_edit'::text, 'recheck'::text, 'live_edit'::text])))
);


--
-- Name: listing_price_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listing_price_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    old_price numeric(15,2) NOT NULL,
    new_price numeric(15,2) NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    changed_by uuid,
    note text,
    CONSTRAINT listing_price_history_amounts CHECK (((old_price >= (0)::numeric) AND (new_price >= (0)::numeric))),
    CONSTRAINT listing_price_history_changed CHECK ((old_price <> new_price))
);


--
-- Name: listing_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listing_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    reporter_id uuid,
    reasons text[] DEFAULT '{}'::text[] NOT NULL,
    note text,
    status public."ListingReportStatus" DEFAULT 'pending'::public."ListingReportStatus" NOT NULL,
    reviewed_by_id uuid,
    reviewed_at timestamp with time zone,
    review_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: listing_revisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listing_revisions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    requested_by uuid NOT NULL,
    changes jsonb NOT NULL,
    reasons text[] NOT NULL,
    status public."ListingRevisionStatus" DEFAULT 'pending'::public."ListingRevisionStatus" NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    reason_code text,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT listing_revisions_reason_format CHECK (((reason_code IS NULL) OR (reason_code ~ '^[a-z][a-z0-9_]*$'::text))),
    CONSTRAINT listing_revisions_reasons_present CHECK ((cardinality(reasons) > 0))
);


--
-- Name: listing_spot_checks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listing_spot_checks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    run_id uuid NOT NULL,
    sampled_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    outcome text,
    note text,
    CONSTRAINT ck_listing_spot_check_outcome CHECK (((outcome IS NULL) OR (outcome = ANY (ARRAY['confirmed'::text, 'removed'::text])))),
    CONSTRAINT ck_listing_spot_check_reviewed CHECK (((reviewed_at IS NULL) = (outcome IS NULL)))
);


--
-- Name: message_hides; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.message_hides (
    message_id uuid NOT NULL,
    profile_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);


--
-- Name: message_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.message_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    message_id uuid NOT NULL,
    reporter_id uuid NOT NULL,
    reason text NOT NULL,
    note text,
    status public."MessageReportStatus" DEFAULT 'open'::public."MessageReportStatus" NOT NULL,
    body_snapshot text,
    attachment_keys_snapshot text[] DEFAULT '{}'::text[] NOT NULL,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    resolution_note text,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT message_reports_note_length CHECK (((note IS NULL) OR (char_length(note) <= 500))),
    CONSTRAINT message_reports_reason CHECK ((reason = ANY (ARRAY['spam'::text, 'harassment'::text, 'scam'::text, 'inappropriate'::text, 'other'::text]))),
    CONSTRAINT message_reports_resolution_note_length CHECK (((resolution_note IS NULL) OR (char_length(resolution_note) <= 1000)))
);


--
-- Name: messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    conversation_id uuid NOT NULL,
    sender_id uuid,
    kind public."MessageKind" NOT NULL,
    body text,
    attachment_keys text[] DEFAULT '{}'::text[] NOT NULL,
    ref_offer_id uuid,
    ref_viewing_id uuid,
    system_code text,
    system_vars jsonb DEFAULT '{}'::jsonb NOT NULL,
    client_id uuid,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    edited_at timestamp with time zone,
    deleted_at timestamp with time zone,
    CONSTRAINT messages_attachment_count CHECK ((cardinality(attachment_keys) <= 5)),
    CONSTRAINT messages_attachment_keys CHECK (public._message_keys_ok(conversation_id, attachment_keys)),
    CONSTRAINT messages_body_length CHECK (((body IS NULL) OR ((char_length(body) >= 1) AND (char_length(body) <= 2000)))),
    CONSTRAINT messages_shape CHECK (((deleted_at IS NOT NULL) OR
CASE kind
    WHEN 'text'::public."MessageKind" THEN ((sender_id IS NOT NULL) AND (body IS NOT NULL) AND (cardinality(attachment_keys) = 0))
    WHEN 'image'::public."MessageKind" THEN ((sender_id IS NOT NULL) AND ((cardinality(attachment_keys) >= 1) AND (cardinality(attachment_keys) <= 5)))
    WHEN 'offer'::public."MessageKind" THEN (ref_offer_id IS NOT NULL)
    WHEN 'viewing'::public."MessageKind" THEN (ref_viewing_id IS NOT NULL)
    WHEN 'system'::public."MessageKind" THEN ((sender_id IS NULL) AND (system_code IS NOT NULL))
    ELSE NULL::boolean
END)),
    CONSTRAINT messages_system_code_format CHECK (((system_code IS NULL) OR (system_code ~ '^[a-z][a-z0-9_]*$'::text)))
);


--
-- Name: messages_seq_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.messages ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.messages_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: mobile_listing_media; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.mobile_listing_media AS
 SELECT lm.listing_id,
    lm.storage_url,
    lm.is_primary,
    lm.sort_order,
    lm.media_type
   FROM (public.listing_media lm
     JOIN public.listings l ON ((l.id = lm.listing_id)))
  WHERE (public.listing_is_discoverable(l.status, l.deleted_at) AND (lm.status = 'ready'::public."MediaAssetStatus") AND (lm.pending_revision_id IS NULL));


--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    full_name text NOT NULL,
    phone_number text,
    deleted_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    avatar_url text,
    notification_prefs jsonb,
    email text,
    role public."UserRole" DEFAULT 'user'::public."UserRole" NOT NULL,
    account_type public."AccountType",
    status public."ProfileStatus" DEFAULT 'active'::public."ProfileStatus" NOT NULL,
    contact_channels text[] DEFAULT ARRAY['phone'::text, 'whatsapp'::text] NOT NULL,
    telegram_username text,
    CONSTRAINT profiles_account_type_users_only CHECK (((role = 'user'::public."UserRole") OR (account_type IS NULL))),
    CONSTRAINT profiles_contact_channels_known CHECK ((contact_channels <@ ARRAY['phone'::text, 'whatsapp'::text, 'telegram'::text])),
    CONSTRAINT profiles_telegram_needs_username CHECK (((NOT ('telegram'::text = ANY (contact_channels))) OR (telegram_username IS NOT NULL))),
    CONSTRAINT profiles_telegram_username_shape CHECK (((telegram_username IS NULL) OR (telegram_username ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$'::text)))
);


--
-- Name: property_metadata; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.property_metadata (
    id uuid NOT NULL,
    karta_id text,
    woreda text,
    bedrooms integer DEFAULT 0 NOT NULL,
    bathrooms integer DEFAULT 0 NOT NULL,
    area_sqm numeric(10,2),
    floor_count integer DEFAULT 0 NOT NULL,
    is_furnished boolean DEFAULT false NOT NULL,
    has_parking boolean DEFAULT false NOT NULL,
    has_generator boolean DEFAULT false NOT NULL,
    has_water_tank boolean DEFAULT false NOT NULL,
    has_elevator boolean DEFAULT false NOT NULL,
    has_security_guard boolean DEFAULT false NOT NULL,
    has_balcony_terrace boolean DEFAULT false NOT NULL,
    utilities_status jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    kitchens integer,
    nearby_schools text[],
    nearby_hospitals text[],
    nearby_markets text[]
);


--
-- Name: sub_cities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sub_cities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    city_id uuid NOT NULL,
    name text NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    polygon jsonb,
    slug text
);


--
-- Name: verifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.verifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    kind public."VerificationKind" NOT NULL,
    status public."VerificationStatus" NOT NULL,
    document_type text,
    document_no text,
    evidence_keys text[] DEFAULT ARRAY[]::text[] NOT NULL,
    expires_on date,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    reason_code text,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    name_on_document text,
    tin text,
    revoked_by uuid,
    revoked_at timestamp with time zone,
    reminded_30d_at timestamp with time zone,
    reminded_7d_at timestamp with time zone,
    evidence_purged_at timestamp with time zone,
    CONSTRAINT ck_verifications_document_type CHECK (((document_type IS NULL) OR (document_type = ANY (ARRAY['national_id'::text, 'fayda'::text, 'passport'::text, 'driving_licence'::text, 'trade_license'::text, 'otp'::text])))),
    CONSTRAINT ck_verifications_licence_expiry CHECK (((kind <> 'business_license'::public."VerificationKind") OR (status <> 'submitted'::public."VerificationStatus") OR (expires_on IS NOT NULL))),
    CONSTRAINT verifications_reason_format CHECK (((reason_code IS NULL) OR (reason_code ~ '^[a-z][a-z0-9_]*$'::text)))
);


--
-- Name: mobile_listings; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.mobile_listings AS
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
    array_remove(public._profile_trust_badges(l.owner_id), 'phone_verified'::text) AS trust_badges,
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
    c.id AS city_id
   FROM ((((((public.listings l
     JOIN public.sub_cities sc ON ((sc.id = l.sub_city_id)))
     JOIN public.cities c ON ((c.id = sc.city_id)))
     LEFT JOIN public.property_metadata pm ON ((pm.id = l.id)))
     LEFT JOIN public.profiles o ON ((o.id = l.owner_id)))
     LEFT JOIN public.agency_profiles ap ON ((ap.profile_id = l.owner_id)))
     CROSS JOIN LATERAL ( SELECT (((((abs((((('x'::text || substr(md5(((l.id)::text || 'bearing'::text)), 1, 8)))::bit(32))::integer)::bigint) % (100000)::bigint))::double precision / (100000.0)::double precision) * (2)::double precision) * pi()) AS angle,
            ((120.0)::double precision + ((((abs((((('x'::text || substr(md5(((l.id)::text || 'dist'::text)), 1, 8)))::bit(32))::integer)::bigint) % (100000)::bigint))::double precision / (100000.0)::double precision) * (130.0)::double precision)) AS dist_m) j)
  WHERE public.listing_is_discoverable(l.status, l.deleted_at);


--
-- Name: mobile_sub_cities; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.mobile_sub_cities AS
 SELECT sc.id,
    sc.name AS subcity_name,
    c.name AS city_name,
    sc.city_id
   FROM (public.sub_cities sc
     JOIN public.cities c ON ((c.id = sc.city_id)));


--
-- Name: notification_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    channel public."NotificationChannel" NOT NULL,
    status public."NotificationStatus" DEFAULT 'queued'::public."NotificationStatus" NOT NULL,
    recipient text NOT NULL,
    template text NOT NULL,
    payload jsonb NOT NULL,
    entity_type text,
    entity_id uuid,
    provider_message_id text,
    sent_at timestamp(6) with time zone,
    delivered_at timestamp(6) with time zone,
    failed_at timestamp(6) with time zone,
    failure_reason text,
    retry_count integer DEFAULT 0 NOT NULL,
    alert_sent boolean DEFAULT false NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    dedupe_key text
);


--
-- Name: notification_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_preferences (
    profile_id uuid NOT NULL,
    category text NOT NULL,
    channel text NOT NULL,
    enabled boolean NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_notification_preferences_locked CHECK ((enabled OR (category <> ALL (ARRAY['billing'::text, 'security'::text])))),
    CONSTRAINT ck_notification_preferences_pair CHECK (public._notification_pair_ok(category, channel))
);


--
-- Name: notification_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_templates (
    key text NOT NULL,
    channel text NOT NULL,
    locale text NOT NULL,
    category text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    deep_link_pattern text NOT NULL,
    web_link_pattern text NOT NULL,
    variables text[] NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    CONSTRAINT ck_notification_templates_pair CHECK (public._notification_pair_ok(category, channel)),
    CONSTRAINT notification_templates_body_check CHECK (((btrim(body) <> ''::text) AND (length(body) <= 2000))),
    CONSTRAINT notification_templates_channel_check CHECK ((channel = ANY (ARRAY['in_app'::text, 'push'::text, 'email'::text]))),
    CONSTRAINT notification_templates_locale_check CHECK ((locale = ANY (ARRAY['en'::text, 'am'::text]))),
    CONSTRAINT notification_templates_title_check CHECK (((btrim(title) <> ''::text) AND (length(title) <= 200)))
);


--
-- Name: offer_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.offer_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    offer_id uuid NOT NULL,
    actor_id uuid,
    event public."OfferEventKind" NOT NULL,
    amount numeric(15,2),
    note text,
    at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT offer_events_note_length CHECK (((note IS NULL) OR (char_length(note) <= 500)))
);


--
-- Name: order_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    price_id uuid NOT NULL,
    product_kind public."CatalogProductKind" NOT NULL,
    quantity integer NOT NULL,
    unit_amount numeric(15,2) NOT NULL,
    target_listing_id uuid,
    target_plan_id uuid,
    meta jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_items_quantity_range CHECK (((quantity >= 1) AND (quantity <= 50))),
    CONSTRAINT order_items_unit_amount_range CHECK ((unit_amount >= (0)::numeric))
);


--
-- Name: orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    reference text NOT NULL,
    status public."OrderStatus" DEFAULT 'awaiting_payment'::public."OrderStatus" NOT NULL,
    subtotal numeric(15,2) NOT NULL,
    vat_amount numeric(15,2) NOT NULL,
    total numeric(15,2) NOT NULL,
    currency text DEFAULT 'ETB'::text NOT NULL,
    provider text DEFAULT 'manual_bank'::text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    confirmed_at timestamp with time zone,
    confirmed_by uuid,
    rejected_at timestamp with time zone,
    rejection_reason text,
    cancelled_at timestamp with time zone,
    refunded_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    reminded_at timestamp with time zone,
    CONSTRAINT ck_orders_confirmer_not_self CHECK (((confirmed_by IS NULL) OR (confirmed_by <> user_id))),
    CONSTRAINT orders_amounts_range CHECK (((subtotal >= (0)::numeric) AND (vat_amount >= (0)::numeric) AND (total >= (0)::numeric))),
    CONSTRAINT orders_currency CHECK ((currency = 'ETB'::text)),
    CONSTRAINT orders_provider CHECK ((provider = ANY (ARRAY['manual_bank'::text, 'chapa'::text, 'telebirr'::text]))),
    CONSTRAINT orders_reference_format CHECK ((reference ~ '^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$'::text)),
    CONSTRAINT orders_totals_add_up CHECK (((subtotal + vat_amount) = total))
);


--
-- Name: payment_receipts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payment_receipts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    payment_id uuid NOT NULL,
    storage_key text NOT NULL,
    sha256 text NOT NULL,
    payer_name text NOT NULL,
    payer_bank text,
    paid_at timestamp with time zone NOT NULL,
    bank_reference text,
    flagged_duplicate boolean DEFAULT false NOT NULL,
    uploaded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_receipts_payer_name_present CHECK (((btrim(payer_name) <> ''::text) AND (char_length(payer_name) <= 160))),
    CONSTRAINT payment_receipts_sha256_format CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT payment_receipts_storage_key_present CHECK ((btrim(storage_key) <> ''::text))
);


--
-- Name: payments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    provider text DEFAULT 'manual_bank'::text NOT NULL,
    amount numeric(15,2) NOT NULL,
    status public."PaymentStatus" DEFAULT 'pending'::public."PaymentStatus" NOT NULL,
    provider_ref text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payments_amount_sign CHECK (((amount >= (0)::numeric) OR ((status = 'refunded'::public."PaymentStatus") AND (amount < (0)::numeric)))),
    CONSTRAINT payments_provider CHECK ((provider = ANY (ARRAY['manual_bank'::text, 'chapa'::text, 'telebirr'::text])))
);


--
-- Name: plans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.plans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    name_en text NOT NULL,
    name_am text NOT NULL,
    listing_quota integer,
    monthly_boost_credits jsonb,
    max_listing_duration_days integer,
    analytics boolean DEFAULT false NOT NULL,
    priority_support boolean DEFAULT false NOT NULL,
    badge text,
    allowed_account_types public."AccountType"[] DEFAULT ARRAY['individual'::public."AccountType", 'agency'::public."AccountType"] NOT NULL,
    is_active boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT plans_accounts_nonempty CHECK ((cardinality(allowed_account_types) >= 1)),
    CONSTRAINT plans_active_needs_terms CHECK (((NOT is_active) OR ((listing_quota IS NOT NULL) AND (monthly_boost_credits IS NOT NULL) AND (max_listing_duration_days IS NOT NULL)))),
    CONSTRAINT plans_badge_known CHECK (((badge IS NULL) OR (badge = ANY (ARRAY['pro_member'::text, 'agency_member'::text])))),
    CONSTRAINT plans_code_known CHECK ((code = ANY (ARRAY['basic'::text, 'pro'::text, 'agency'::text]))),
    CONSTRAINT plans_credits_shape CHECK (((monthly_boost_credits IS NULL) OR ((jsonb_typeof(monthly_boost_credits) = 'object'::text) AND (monthly_boost_credits ?& ARRAY['premium'::text, 'featured'::text, 'refresh'::text]) AND ((((monthly_boost_credits - 'premium'::text) - 'featured'::text) - 'refresh'::text) = '{}'::jsonb) AND (jsonb_typeof((monthly_boost_credits -> 'premium'::text)) = 'number'::text) AND ((monthly_boost_credits ->> 'premium'::text) ~ '^[0-9]{1,4}$'::text) AND (jsonb_typeof((monthly_boost_credits -> 'featured'::text)) = 'number'::text) AND ((monthly_boost_credits ->> 'featured'::text) ~ '^[0-9]{1,4}$'::text) AND (jsonb_typeof((monthly_boost_credits -> 'refresh'::text)) = 'number'::text) AND ((monthly_boost_credits ->> 'refresh'::text) ~ '^[0-9]{1,4}$'::text)))),
    CONSTRAINT plans_duration_range CHECK (((max_listing_duration_days IS NULL) OR ((max_listing_duration_days >= 1) AND (max_listing_duration_days <= 366)))),
    CONSTRAINT plans_listing_quota_range CHECK (((listing_quota IS NULL) OR ((listing_quota >= 0) AND (listing_quota <= 100000)))),
    CONSTRAINT plans_names_present CHECK (((btrim(name_en) <> ''::text) AND (btrim(name_am) <> ''::text) AND (char_length(name_en) <= 60) AND (char_length(name_am) <= 60)))
);


--
-- Name: profile_activity_stats; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profile_activity_stats (
    profile_id uuid NOT NULL,
    median_first_reply_minutes integer,
    threads_30d integer DEFAULT 0 NOT NULL,
    responds_quickly boolean DEFAULT false NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_profile_activity_stats_counts CHECK (((threads_30d >= 0) AND ((median_first_reply_minutes IS NULL) OR (median_first_reply_minutes >= 0))))
);


--
-- Name: profile_badges; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.profile_badges AS
 SELECT p.id AS profile_id,
    public._profile_trust_badges(p.id) AS trust_badges,
    ARRAY( SELECT s.badge
           FROM ( SELECT public._profile_member_badge(p.id) AS badge,
                    0 AS ord
                  WHERE (public._profile_member_badge(p.id) IS NOT NULL)
                UNION ALL
                 SELECT 'responds_quickly'::text AS text,
                    1
                  WHERE COALESCE(a.responds_quickly, false)
                UNION ALL
                 SELECT 'member_since'::text AS text,
                    2) s
          ORDER BY s.ord) AS status_badges,
    (EXTRACT(year FROM p.created_at))::integer AS member_since
   FROM (public.profiles p
     LEFT JOIN public.profile_activity_stats a ON ((a.profile_id = p.id)))
  WHERE ((p.status = 'active'::public."ProfileStatus") AND (p.deleted_at IS NULL) AND ((p.id = auth.uid()) OR (EXISTS ( SELECT 1
           FROM public.agency_profiles ag
          WHERE (ag.profile_id = p.id))) OR (EXISTS ( SELECT 1
           FROM public.listings l
          WHERE ((l.owner_id = p.id) AND public.listing_is_discoverable(l.status, l.deleted_at))))));


--
-- Name: push_subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.push_subscriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    endpoint text NOT NULL,
    p256dh text NOT NULL,
    auth text NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: recently_viewed; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recently_viewed (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    listing_id uuid NOT NULL,
    viewed_at timestamp(6) with time zone DEFAULT now() NOT NULL
);


--
-- Name: saved_searches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.saved_searches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    name text NOT NULL,
    filters jsonb NOT NULL,
    last_notified_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: subscription_payments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.subscription_payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    subscription_id uuid NOT NULL,
    order_item_id uuid NOT NULL,
    action text NOT NULL,
    period_from timestamp with time zone NOT NULL,
    period_to timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT ck_subscription_payments_action CHECK ((action = ANY (ARRAY['start'::text, 'renew'::text, 'upgrade'::text])))
);


--
-- Name: subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.subscriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    plan_id uuid NOT NULL,
    pending_plan_id uuid,
    pending_plan_at timestamp with time zone,
    billing_period public."BillingPeriod" NOT NULL,
    status public."SubscriptionStatus" DEFAULT 'active'::public."SubscriptionStatus" NOT NULL,
    current_period_start timestamp with time zone NOT NULL,
    current_period_end timestamp with time zone NOT NULL,
    credits_window_end timestamp with time zone NOT NULL,
    grace_until timestamp with time zone,
    cancel_at_period_end boolean DEFAULT false NOT NULL,
    order_item_id uuid,
    renewal_notified_7d_for timestamp with time zone,
    renewal_notified_1d_for timestamp with time zone,
    ended_at timestamp with time zone,
    end_reason text,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT ck_subscriptions_pending CHECK (((pending_plan_id IS NULL) = (pending_plan_at IS NULL))),
    CONSTRAINT ck_subscriptions_period CHECK ((current_period_end > current_period_start))
);


--
-- Name: system_configuration; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.system_configuration (
    id text NOT NULL,
    boost_cap_per_subcity integer DEFAULT 10 NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    call_center_phone text,
    company_telegram text,
    company_whatsapp text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    created_by_id uuid,
    call_center_working_hours jsonb,
    offer_counter_cap integer DEFAULT 3 NOT NULL,
    spot_check_rate numeric(4,3) DEFAULT 0.200 NOT NULL,
    banned_words_en text[] DEFAULT ARRAY['western union'::text, 'moneygram'::text, 'wire transfer'::text, 'advance payment'::text, 'pay before viewing'::text, 'deposit before viewing'::text, 'send me money'::text, 'send money'::text, 'gift card'::text, 'bitcoin'::text, 'crypto'::text, 'guaranteed returns'::text, 'investment opportunity'::text] NOT NULL,
    banned_words_am text[] DEFAULT ARRAY['ዌስተርን ዩኒየን'::text, 'ቅድሚያ ክፍያ'::text, 'ገንዘብ ላኩ'::text, 'ቢትኮይን'::text] NOT NULL,
    flagged_words_en text[] DEFAULT ARRAY['commission'::text, 'broker fee'::text, 'agent fee'::text, 'brokerage'::text] NOT NULL,
    flagged_words_am text[] DEFAULT ARRAY['ኮሚሽን'::text, 'ደላላ'::text] NOT NULL,
    badge_fast_reply_hours numeric(5,2) DEFAULT 4 NOT NULL,
    badge_fast_reply_min_threads integer DEFAULT 5 NOT NULL,
    vat_rate numeric(5,4) DEFAULT 0.15 NOT NULL,
    billing_enforce boolean DEFAULT false NOT NULL,
    free_window_duration_days integer DEFAULT 30 NOT NULL,
    premium_slots_per_page integer DEFAULT 3 NOT NULL,
    featured_slots_per_city integer DEFAULT 4 NOT NULL,
    offer_response_hours integer DEFAULT 72 NOT NULL,
    reveal_daily_limit integer DEFAULT 20 NOT NULL,
    CONSTRAINT ck_sysconfig_badge_fast_reply_hours CHECK (((badge_fast_reply_hours > (0)::numeric) AND (badge_fast_reply_hours <= (168)::numeric))),
    CONSTRAINT ck_sysconfig_badge_fast_reply_min_threads CHECK (((badge_fast_reply_min_threads >= 1) AND (badge_fast_reply_min_threads <= 1000))),
    CONSTRAINT ck_sysconfig_counter_cap CHECK (((offer_counter_cap >= 1) AND (offer_counter_cap <= 50))),
    CONSTRAINT ck_sysconfig_featured_slots CHECK (((featured_slots_per_city >= 1) AND (featured_slots_per_city <= 20))),
    CONSTRAINT ck_sysconfig_free_window_days CHECK (((free_window_duration_days >= 1) AND (free_window_duration_days <= 365))),
    CONSTRAINT ck_sysconfig_offer_response_hours CHECK (((offer_response_hours >= 1) AND (offer_response_hours <= 720))),
    CONSTRAINT ck_sysconfig_premium_slots CHECK (((premium_slots_per_page >= 1) AND (premium_slots_per_page <= 10))),
    CONSTRAINT ck_sysconfig_reveal_daily_limit CHECK (((reveal_daily_limit >= 1) AND (reveal_daily_limit <= 1000))),
    CONSTRAINT ck_sysconfig_spot_check_rate CHECK (((spot_check_rate >= (0)::numeric) AND (spot_check_rate <= (1)::numeric))),
    CONSTRAINT ck_sysconfig_vat_rate CHECK (((vat_rate >= (0)::numeric) AND (vat_rate <= (1)::numeric)))
);


--
-- Name: user_blocks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_blocks (
    blocker_id uuid NOT NULL,
    blocked_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT user_blocks_not_self CHECK ((blocker_id <> blocked_id))
);


--
-- Name: user_favorites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_favorites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    listing_id uuid NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: viewing_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.viewing_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    viewing_id uuid NOT NULL,
    actor_id uuid,
    event public."ViewingEventKind" NOT NULL,
    note text,
    at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT viewing_events_note_length CHECK (((note IS NULL) OR (char_length(note) <= 500)))
);


--
-- Name: workflow_guard_mode; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workflow_guard_mode (
    entity text NOT NULL,
    mode text NOT NULL,
    changed_at timestamp(6) with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_workflow_guard_mode_entity CHECK ((entity ~ '^[a-z][a-z_]*$'::text)),
    CONSTRAINT ck_workflow_guard_mode_mode CHECK ((mode = ANY (ARRAY['off'::text, 'log'::text, 'enforce'::text])))
);


--
-- Name: workflow_transition_violations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workflow_transition_violations (
    id bigint NOT NULL,
    occurred_at timestamp(6) with time zone DEFAULT now() NOT NULL,
    entity text NOT NULL,
    row_id uuid,
    from_status text,
    to_status text,
    reason text NOT NULL,
    actor_id uuid,
    db_user text DEFAULT CURRENT_USER NOT NULL,
    query text,
    txid bigint DEFAULT txid_current() NOT NULL,
    CONSTRAINT ck_workflow_violation_reason CHECK ((reason = ANY (ARRAY['unsanctioned_writer'::text, 'illegal_edge'::text, 'null_target'::text])))
);


--
-- Name: workflow_transition_violations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.workflow_transition_violations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: workflow_transition_violations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.workflow_transition_violations_id_seq OWNED BY public.workflow_transition_violations.id;


--
-- Name: workflow_transitions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workflow_transitions (
    entity text NOT NULL,
    from_status text NOT NULL,
    to_status text NOT NULL,
    CONSTRAINT ck_workflow_transition_entity CHECK ((entity ~ '^[a-z][a-z_]*$'::text)),
    CONSTRAINT ck_workflow_transition_not_self CHECK ((from_status <> to_status))
);


--
-- Name: listing_events_default; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_events ATTACH PARTITION public.listing_events_default DEFAULT;


--
-- Name: listing_events_y2026m11; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_events ATTACH PARTITION public.listing_events_y2026m11 FOR VALUES FROM ('2026-11-01 00:00:00+00') TO ('2026-12-01 00:00:00+00');


--
-- Name: listing_events_y2026m12; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_events ATTACH PARTITION public.listing_events_y2026m12 FOR VALUES FROM ('2026-12-01 00:00:00+00') TO ('2027-01-01 00:00:00+00');


--
-- Name: listing_events_y2027m01; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_events ATTACH PARTITION public.listing_events_y2027m01 FOR VALUES FROM ('2027-01-01 00:00:00+00') TO ('2027-02-01 00:00:00+00');


--
-- Name: listing_events_y2027m02; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_events ATTACH PARTITION public.listing_events_y2027m02 FOR VALUES FROM ('2027-02-01 00:00:00+00') TO ('2027-03-01 00:00:00+00');


--
-- Name: listing_events_y2027m03; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_events ATTACH PARTITION public.listing_events_y2027m03 FOR VALUES FROM ('2027-03-01 00:00:00+00') TO ('2027-04-01 00:00:00+00');


--
-- Name: cron_runs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cron_runs ALTER COLUMN id SET DEFAULT nextval('public.cron_runs_id_seq'::regclass);


--
-- Name: job_outbox id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_outbox ALTER COLUMN id SET DEFAULT nextval('public.job_outbox_id_seq'::regclass);


--
-- Name: workflow_transition_violations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workflow_transition_violations ALTER COLUMN id SET DEFAULT nextval('public.workflow_transition_violations_id_seq'::regclass);


--
-- Name: _prisma_migrations _prisma_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public._prisma_migrations
    ADD CONSTRAINT _prisma_migrations_pkey PRIMARY KEY (id);


--
-- Name: agency_profiles agency_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agency_profiles
    ADD CONSTRAINT agency_profiles_pkey PRIMARY KEY (profile_id);


--
-- Name: audit_logs audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id);


--
-- Name: ba_account ba_account_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ba_account
    ADD CONSTRAINT ba_account_pkey PRIMARY KEY (id);


--
-- Name: ba_jwks ba_jwks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ba_jwks
    ADD CONSTRAINT ba_jwks_pkey PRIMARY KEY (id);


--
-- Name: ba_session ba_session_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ba_session
    ADD CONSTRAINT ba_session_pkey PRIMARY KEY (id);


--
-- Name: ba_user ba_user_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ba_user
    ADD CONSTRAINT ba_user_pkey PRIMARY KEY (id);


--
-- Name: ba_verification ba_verification_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ba_verification
    ADD CONSTRAINT ba_verification_pkey PRIMARY KEY (id);


--
-- Name: billing_details billing_details_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.billing_details
    ADD CONSTRAINT billing_details_pkey PRIMARY KEY (profile_id);


--
-- Name: catalog_prices catalog_prices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalog_prices
    ADD CONSTRAINT catalog_prices_pkey PRIMARY KEY (id);


--
-- Name: catalog_prices catalog_prices_product_id_effective_from_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalog_prices
    ADD CONSTRAINT catalog_prices_product_id_effective_from_key UNIQUE (product_id, effective_from);


--
-- Name: catalog_products catalog_products_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalog_products
    ADD CONSTRAINT catalog_products_code_key UNIQUE (code);


--
-- Name: catalog_products catalog_products_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalog_products
    ADD CONSTRAINT catalog_products_pkey PRIMARY KEY (id);


--
-- Name: cities cities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cities
    ADD CONSTRAINT cities_pkey PRIMARY KEY (id);


--
-- Name: company_bank_accounts company_bank_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.company_bank_accounts
    ADD CONSTRAINT company_bank_accounts_pkey PRIMARY KEY (id);


--
-- Name: company_profile company_profile_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.company_profile
    ADD CONSTRAINT company_profile_pkey PRIMARY KEY (id);


--
-- Name: contact_reveals contact_reveals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contact_reveals
    ADD CONSTRAINT contact_reveals_pkey PRIMARY KEY (id);


--
-- Name: conversation_participants conversation_participants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conversation_participants
    ADD CONSTRAINT conversation_participants_pkey PRIMARY KEY (conversation_id, profile_id);


--
-- Name: conversations conversations_listing_seeker_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_listing_seeker_key UNIQUE (listing_id, seeker_id);


--
-- Name: conversations conversations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_pkey PRIMARY KEY (id);


--
-- Name: cron_runs cron_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cron_runs
    ADD CONSTRAINT cron_runs_pkey PRIMARY KEY (id);


--
-- Name: device_push_tokens device_push_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_push_tokens
    ADD CONSTRAINT device_push_tokens_pkey PRIMARY KEY (id);


--
-- Name: entitlement_ledger entitlement_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entitlement_ledger
    ADD CONSTRAINT entitlement_ledger_pkey PRIMARY KEY (id);


--
-- Name: entitlements entitlements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entitlements
    ADD CONSTRAINT entitlements_pkey PRIMARY KEY (id);


--
-- Name: entitlements entitlements_source_order_item_id_source_ordinal_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entitlements
    ADD CONSTRAINT entitlements_source_order_item_id_source_ordinal_key UNIQUE (source_order_item_id, source_ordinal);


--
-- Name: feature_flags feature_flags_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feature_flags
    ADD CONSTRAINT feature_flags_pkey PRIMARY KEY (key);


--
-- Name: in_app_notifications in_app_notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.in_app_notifications
    ADD CONSTRAINT in_app_notifications_pkey PRIMARY KEY (id);


--
-- Name: invoice_counters invoice_counters_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_counters
    ADD CONSTRAINT invoice_counters_pkey PRIMARY KEY (year);


--
-- Name: invoices invoices_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_number_key UNIQUE (number);


--
-- Name: invoices invoices_order_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_order_id_key UNIQUE (order_id);


--
-- Name: invoices invoices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_pkey PRIMARY KEY (id);


--
-- Name: invoices invoices_year_seq_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_year_seq_key UNIQUE (year, seq);


--
-- Name: job_outbox job_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_outbox
    ADD CONSTRAINT job_outbox_pkey PRIMARY KEY (id);


--
-- Name: listing_boosts listing_boosts_entitlement_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_boosts
    ADD CONSTRAINT listing_boosts_entitlement_id_key UNIQUE (entitlement_id);


--
-- Name: listing_boosts listing_boosts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_boosts
    ADD CONSTRAINT listing_boosts_pkey PRIMARY KEY (id);


--
-- Name: listing_daily_stats listing_daily_stats_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_daily_stats
    ADD CONSTRAINT listing_daily_stats_pkey PRIMARY KEY (listing_id, day, source);


--
-- Name: listing_events listing_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_events
    ADD CONSTRAINT listing_events_pkey PRIMARY KEY (id, at);


--
-- Name: listing_events_default listing_events_default_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_events_default
    ADD CONSTRAINT listing_events_default_pkey PRIMARY KEY (id, at);


--
-- Name: listing_events_y2026m11 listing_events_y2026m11_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_events_y2026m11
    ADD CONSTRAINT listing_events_y2026m11_pkey PRIMARY KEY (id, at);


--
-- Name: listing_events_y2026m12 listing_events_y2026m12_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_events_y2026m12
    ADD CONSTRAINT listing_events_y2026m12_pkey PRIMARY KEY (id, at);


--
-- Name: listing_events_y2027m01 listing_events_y2027m01_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_events_y2027m01
    ADD CONSTRAINT listing_events_y2027m01_pkey PRIMARY KEY (id, at);


--
-- Name: listing_events_y2027m02 listing_events_y2027m02_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_events_y2027m02
    ADD CONSTRAINT listing_events_y2027m02_pkey PRIMARY KEY (id, at);


--
-- Name: listing_events_y2027m03 listing_events_y2027m03_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_events_y2027m03
    ADD CONSTRAINT listing_events_y2027m03_pkey PRIMARY KEY (id, at);


--
-- Name: listing_media listing_media_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_media
    ADD CONSTRAINT listing_media_pkey PRIMARY KEY (id);


--
-- Name: listing_moderation_checks listing_moderation_checks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_moderation_checks
    ADD CONSTRAINT listing_moderation_checks_pkey PRIMARY KEY (id);


--
-- Name: listing_price_history listing_price_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_price_history
    ADD CONSTRAINT listing_price_history_pkey PRIMARY KEY (id);


--
-- Name: listing_reports listing_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_reports
    ADD CONSTRAINT listing_reports_pkey PRIMARY KEY (id);


--
-- Name: listing_revisions listing_revisions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_revisions
    ADD CONSTRAINT listing_revisions_pkey PRIMARY KEY (id);


--
-- Name: listing_spot_checks listing_spot_checks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_spot_checks
    ADD CONSTRAINT listing_spot_checks_pkey PRIMARY KEY (id);


--
-- Name: listings listings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listings
    ADD CONSTRAINT listings_pkey PRIMARY KEY (id);


--
-- Name: message_hides message_hides_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.message_hides
    ADD CONSTRAINT message_hides_pkey PRIMARY KEY (message_id, profile_id);


--
-- Name: message_reports message_reports_message_reporter_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.message_reports
    ADD CONSTRAINT message_reports_message_reporter_key UNIQUE (message_id, reporter_id);


--
-- Name: message_reports message_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.message_reports
    ADD CONSTRAINT message_reports_pkey PRIMARY KEY (id);


--
-- Name: messages messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_pkey PRIMARY KEY (id);


--
-- Name: messages messages_seq_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_seq_key UNIQUE (seq);


--
-- Name: notification_logs notification_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_logs
    ADD CONSTRAINT notification_logs_pkey PRIMARY KEY (id);


--
-- Name: notification_preferences notification_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_preferences
    ADD CONSTRAINT notification_preferences_pkey PRIMARY KEY (profile_id, category, channel);


--
-- Name: notification_templates notification_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_templates
    ADD CONSTRAINT notification_templates_pkey PRIMARY KEY (key, channel, locale);


--
-- Name: offer_events offer_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offer_events
    ADD CONSTRAINT offer_events_pkey PRIMARY KEY (id);


--
-- Name: offers offers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offers
    ADD CONSTRAINT offers_pkey PRIMARY KEY (id);


--
-- Name: order_items order_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_pkey PRIMARY KEY (id);


--
-- Name: orders orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_pkey PRIMARY KEY (id);


--
-- Name: orders orders_reference_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_reference_key UNIQUE (reference);


--
-- Name: payment_receipts payment_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_receipts
    ADD CONSTRAINT payment_receipts_pkey PRIMARY KEY (id);


--
-- Name: payments payments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_pkey PRIMARY KEY (id);


--
-- Name: plans plans_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.plans
    ADD CONSTRAINT plans_code_key UNIQUE (code);


--
-- Name: plans plans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.plans
    ADD CONSTRAINT plans_pkey PRIMARY KEY (id);


--
-- Name: profile_activity_stats profile_activity_stats_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profile_activity_stats
    ADD CONSTRAINT profile_activity_stats_pkey PRIMARY KEY (profile_id);


--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);


--
-- Name: property_metadata property_metadata_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.property_metadata
    ADD CONSTRAINT property_metadata_pkey PRIMARY KEY (id);


--
-- Name: push_subscriptions push_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_pkey PRIMARY KEY (id);


--
-- Name: recently_viewed recently_viewed_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recently_viewed
    ADD CONSTRAINT recently_viewed_pkey PRIMARY KEY (id);


--
-- Name: saved_searches saved_searches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saved_searches
    ADD CONSTRAINT saved_searches_pkey PRIMARY KEY (id);


--
-- Name: sub_cities sub_cities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sub_cities
    ADD CONSTRAINT sub_cities_pkey PRIMARY KEY (id);


--
-- Name: subscription_payments subscription_payments_order_item_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscription_payments
    ADD CONSTRAINT subscription_payments_order_item_id_key UNIQUE (order_item_id);


--
-- Name: subscription_payments subscription_payments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscription_payments
    ADD CONSTRAINT subscription_payments_pkey PRIMARY KEY (id);


--
-- Name: subscriptions subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_pkey PRIMARY KEY (id);


--
-- Name: system_configuration system_configuration_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_configuration
    ADD CONSTRAINT system_configuration_pkey PRIMARY KEY (id);


--
-- Name: user_blocks user_blocks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_blocks
    ADD CONSTRAINT user_blocks_pkey PRIMARY KEY (blocker_id, blocked_id);


--
-- Name: user_favorites user_favorites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_favorites
    ADD CONSTRAINT user_favorites_pkey PRIMARY KEY (id);


--
-- Name: verifications verifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.verifications
    ADD CONSTRAINT verifications_pkey PRIMARY KEY (id);


--
-- Name: viewing_events viewing_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.viewing_events
    ADD CONSTRAINT viewing_events_pkey PRIMARY KEY (id);


--
-- Name: viewings viewings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.viewings
    ADD CONSTRAINT viewings_pkey PRIMARY KEY (id);


--
-- Name: workflow_guard_mode workflow_guard_mode_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workflow_guard_mode
    ADD CONSTRAINT workflow_guard_mode_pkey PRIMARY KEY (entity);


--
-- Name: workflow_transition_violations workflow_transition_violations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workflow_transition_violations
    ADD CONSTRAINT workflow_transition_violations_pkey PRIMARY KEY (id);


--
-- Name: workflow_transitions workflow_transitions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workflow_transitions
    ADD CONSTRAINT workflow_transitions_pkey PRIMARY KEY (entity, from_status, to_status);


--
-- Name: agency_profiles_slug_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX agency_profiles_slug_key ON public.agency_profiles USING btree (slug);


--
-- Name: agency_profiles_sub_city_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agency_profiles_sub_city_id_idx ON public.agency_profiles USING btree (sub_city_id);


--
-- Name: audit_logs_actor_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_logs_actor_id_idx ON public.audit_logs USING btree (actor_id);


--
-- Name: audit_logs_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_logs_created_at_idx ON public.audit_logs USING btree (created_at);


--
-- Name: audit_logs_entity_type_entity_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_logs_entity_type_entity_id_idx ON public.audit_logs USING btree (entity_type, entity_id);


--
-- Name: ba_account_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ba_account_userId_idx" ON public.ba_account USING btree ("userId");


--
-- Name: ba_account_userId_providerId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ba_account_userId_providerId_idx" ON public.ba_account USING btree ("userId", "providerId");


--
-- Name: ba_session_token_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ba_session_token_key ON public.ba_session USING btree (token);


--
-- Name: ba_session_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ba_session_userId_idx" ON public.ba_session USING btree ("userId");


--
-- Name: ba_user_email_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ba_user_email_key ON public.ba_user USING btree (email);


--
-- Name: ba_user_phoneNumber_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ba_user_phoneNumber_key" ON public.ba_user USING btree ("phoneNumber");


--
-- Name: ba_verification_identifier_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ba_verification_identifier_idx ON public.ba_verification USING btree (identifier);


--
-- Name: catalog_prices_product_id_effective_from_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX catalog_prices_product_id_effective_from_idx ON public.catalog_prices USING btree (product_id, effective_from DESC);


--
-- Name: catalog_products_kind_sort_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX catalog_products_kind_sort_order_idx ON public.catalog_products USING btree (kind, sort_order);


--
-- Name: cities_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX cities_name_key ON public.cities USING btree (name);


--
-- Name: company_bank_accounts_is_active_sort_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX company_bank_accounts_is_active_sort_order_idx ON public.company_bank_accounts USING btree (is_active, sort_order);


--
-- Name: company_profile_singleton; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX company_profile_singleton ON public.company_profile USING btree ((true));


--
-- Name: contact_reveals_lister_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX contact_reveals_lister_idx ON public.contact_reveals USING btree (lister_id, at DESC);


--
-- Name: contact_reveals_listing_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX contact_reveals_listing_idx ON public.contact_reveals USING btree (listing_id, at DESC);


--
-- Name: contact_reveals_viewer_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX contact_reveals_viewer_idx ON public.contact_reveals USING btree (viewer_id, at DESC);


--
-- Name: conversation_participants_profile_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX conversation_participants_profile_idx ON public.conversation_participants USING btree (profile_id);


--
-- Name: conversations_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX conversations_created_idx ON public.conversations USING btree (created_at);


--
-- Name: conversations_lister_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX conversations_lister_idx ON public.conversations USING btree (lister_id, last_message_at DESC NULLS LAST);


--
-- Name: conversations_listing_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX conversations_listing_idx ON public.conversations USING btree (listing_id);


--
-- Name: conversations_seeker_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX conversations_seeker_idx ON public.conversations USING btree (seeker_id, last_message_at DESC NULLS LAST);


--
-- Name: cron_runs_job_started_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cron_runs_job_started_idx ON public.cron_runs USING btree (job, started_at DESC);


--
-- Name: device_push_tokens_expo_token_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX device_push_tokens_expo_token_key ON public.device_push_tokens USING btree (expo_token);


--
-- Name: device_push_tokens_profile_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX device_push_tokens_profile_id_idx ON public.device_push_tokens USING btree (profile_id);


--
-- Name: device_push_tokens_profile_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX device_push_tokens_profile_idx ON public.device_push_tokens USING btree (profile_id);


--
-- Name: entitlement_ledger_entitlement_id_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX entitlement_ledger_entitlement_id_at_idx ON public.entitlement_ledger USING btree (entitlement_id, at);


--
-- Name: entitlements_expiry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX entitlements_expiry_idx ON public.entitlements USING btree (valid_until) WHERE ((status = 'available'::public."EntitlementStatus") AND (valid_until IS NOT NULL));


--
-- Name: entitlements_listing_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX entitlements_listing_idx ON public.entitlements USING btree (consumed_by_listing_id) WHERE (consumed_by_listing_id IS NOT NULL);


--
-- Name: entitlements_one_slot_per_listing; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX entitlements_one_slot_per_listing ON public.entitlements USING btree (consumed_by_listing_id) WHERE ((kind = 'listing_slot'::public."EntitlementKind") AND (status = 'consumed'::public."EntitlementStatus"));


--
-- Name: entitlements_subscription_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX entitlements_subscription_idx ON public.entitlements USING btree (subscription_id) WHERE (subscription_id IS NOT NULL);


--
-- Name: entitlements_user_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX entitlements_user_id_created_at_idx ON public.entitlements USING btree (user_id, created_at DESC);


--
-- Name: entitlements_user_stock_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX entitlements_user_stock_idx ON public.entitlements USING btree (user_id, kind, valid_until, created_at) WHERE (status = 'available'::public."EntitlementStatus");


--
-- Name: in_app_notifications_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX in_app_notifications_created_at_idx ON public.in_app_notifications USING btree (created_at);


--
-- Name: in_app_notifications_recipient_id_is_read_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX in_app_notifications_recipient_id_is_read_idx ON public.in_app_notifications USING btree (recipient_id, is_read);


--
-- Name: invoices_issued_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invoices_issued_at_idx ON public.invoices USING btree (issued_at DESC);


--
-- Name: invoices_user_id_issued_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invoices_user_id_issued_at_idx ON public.invoices USING btree (user_id, issued_at DESC);


--
-- Name: ix_workflow_violations_entity_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_workflow_violations_entity_time ON public.workflow_transition_violations USING btree (entity, occurred_at DESC);


--
-- Name: job_outbox_pending_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX job_outbox_pending_idx ON public.job_outbox USING btree (kind, created_at) WHERE ((done_at IS NULL) AND (deferred_at IS NULL));


--
-- Name: listing_boosts_featured_city_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_boosts_featured_city_idx ON public.listing_boosts USING btree (city_id, starts_at) WHERE ((kind = 'featured'::public."BoostKind") AND (status = ANY (ARRAY['scheduled'::public."BoostStatus", 'active'::public."BoostStatus"])));


--
-- Name: listing_boosts_kind_status_starts_at_ends_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_boosts_kind_status_starts_at_ends_at_idx ON public.listing_boosts USING btree (kind, status, starts_at, ends_at);


--
-- Name: listing_boosts_listing_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_boosts_listing_id_created_at_idx ON public.listing_boosts USING btree (listing_id, created_at DESC);


--
-- Name: listing_boosts_one_live_per_kind; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX listing_boosts_one_live_per_kind ON public.listing_boosts USING btree (listing_id, kind) WHERE ((kind <> 'refresh'::public."BoostKind") AND (status = ANY (ARRAY['scheduled'::public."BoostStatus", 'active'::public."BoostStatus"])));


--
-- Name: listing_boosts_refresh_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_boosts_refresh_idx ON public.listing_boosts USING btree (listing_id, starts_at DESC) WHERE (kind = 'refresh'::public."BoostKind");


--
-- Name: listing_daily_stats_day_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_daily_stats_day_idx ON public.listing_daily_stats USING btree (day);


--
-- Name: listing_events_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_events_at_idx ON ONLY public.listing_events USING btree (at);


--
-- Name: listing_events_default_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_events_default_at_idx ON public.listing_events_default USING btree (at);


--
-- Name: listing_events_listing_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_events_listing_idx ON ONLY public.listing_events USING btree (listing_id, at);


--
-- Name: listing_events_default_listing_id_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_events_default_listing_id_at_idx ON public.listing_events_default USING btree (listing_id, at);


--
-- Name: listing_events_y2026m11_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_events_y2026m11_at_idx ON public.listing_events_y2026m11 USING btree (at);


--
-- Name: listing_events_y2026m11_listing_id_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_events_y2026m11_listing_id_at_idx ON public.listing_events_y2026m11 USING btree (listing_id, at);


--
-- Name: listing_events_y2026m12_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_events_y2026m12_at_idx ON public.listing_events_y2026m12 USING btree (at);


--
-- Name: listing_events_y2026m12_listing_id_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_events_y2026m12_listing_id_at_idx ON public.listing_events_y2026m12 USING btree (listing_id, at);


--
-- Name: listing_events_y2027m01_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_events_y2027m01_at_idx ON public.listing_events_y2027m01 USING btree (at);


--
-- Name: listing_events_y2027m01_listing_id_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_events_y2027m01_listing_id_at_idx ON public.listing_events_y2027m01 USING btree (listing_id, at);


--
-- Name: listing_events_y2027m02_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_events_y2027m02_at_idx ON public.listing_events_y2027m02 USING btree (at);


--
-- Name: listing_events_y2027m02_listing_id_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_events_y2027m02_listing_id_at_idx ON public.listing_events_y2027m02 USING btree (listing_id, at);


--
-- Name: listing_events_y2027m03_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_events_y2027m03_at_idx ON public.listing_events_y2027m03 USING btree (at);


--
-- Name: listing_events_y2027m03_listing_id_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_events_y2027m03_listing_id_at_idx ON public.listing_events_y2027m03 USING btree (listing_id, at);


--
-- Name: listing_media_listing_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_media_listing_id_idx ON public.listing_media USING btree (listing_id);


--
-- Name: listing_media_listing_id_sort_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_media_listing_id_sort_order_idx ON public.listing_media USING btree (listing_id, sort_order);


--
-- Name: listing_media_one_video_per_listing; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX listing_media_one_video_per_listing ON public.listing_media USING btree (listing_id) WHERE ((media_type = 'video'::public."MediaType") AND (status <> 'failed'::public."MediaAssetStatus"));


--
-- Name: listing_media_pending_revision_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_media_pending_revision_idx ON public.listing_media USING btree (pending_revision_id) WHERE (pending_revision_id IS NOT NULL);


--
-- Name: listing_moderation_checks_listing_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_moderation_checks_listing_idx ON public.listing_moderation_checks USING btree (listing_id, created_at DESC);


--
-- Name: listing_moderation_checks_run_id_check_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX listing_moderation_checks_run_id_check_name_key ON public.listing_moderation_checks USING btree (run_id, check_name);


--
-- Name: listing_price_history_listing_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_price_history_listing_idx ON public.listing_price_history USING btree (listing_id, changed_at DESC);


--
-- Name: listing_reports_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_reports_created_at_idx ON public.listing_reports USING btree (created_at DESC);


--
-- Name: listing_reports_listing_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_reports_listing_id_idx ON public.listing_reports USING btree (listing_id);


--
-- Name: listing_reports_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_reports_status_idx ON public.listing_reports USING btree (status);


--
-- Name: listing_revisions_one_pending_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX listing_revisions_one_pending_key ON public.listing_revisions USING btree (listing_id) WHERE (status = 'pending'::public."ListingRevisionStatus");


--
-- Name: listing_revisions_status_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_revisions_status_created_at_idx ON public.listing_revisions USING btree (status, created_at);


--
-- Name: listing_spot_checks_listing_id_run_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX listing_spot_checks_listing_id_run_id_key ON public.listing_spot_checks USING btree (listing_id, run_id);


--
-- Name: listing_spot_checks_pending_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_spot_checks_pending_idx ON public.listing_spot_checks USING btree (sampled_at) WHERE (reviewed_at IS NULL);


--
-- Name: listings_activated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_activated_at_idx ON public.listings USING btree (activated_at);


--
-- Name: listings_archived_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_archived_at_idx ON public.listings USING btree (archived_at);


--
-- Name: listings_category_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_category_status_idx ON public.listings USING btree (category, status);


--
-- Name: listings_deleted_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_deleted_at_idx ON public.listings USING btree (deleted_at);


--
-- Name: listings_expires_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_expires_at_idx ON public.listings USING btree (expires_at);


--
-- Name: listings_last_renewed_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_last_renewed_at_idx ON public.listings USING btree (last_renewed_at);


--
-- Name: listings_lat_lng_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_lat_lng_idx ON public.listings USING btree (lat, lng);


--
-- Name: listings_live_facets_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_live_facets_idx ON public.listings USING btree (status, purpose, property_type, sub_city_id) WHERE (deleted_at IS NULL);


--
-- Name: listings_live_price_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_live_price_idx ON public.listings USING btree (price) WHERE (deleted_at IS NULL);


--
-- Name: listings_live_published_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_live_published_idx ON public.listings USING btree (published_at DESC NULLS LAST) WHERE (deleted_at IS NULL);


--
-- Name: listings_live_rank_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_live_rank_idx ON public.listings USING btree (ranked_at DESC NULLS LAST, quality_score DESC) WHERE (deleted_at IS NULL);


--
-- Name: listings_owner_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_owner_id_status_idx ON public.listings USING btree (owner_id, status);


--
-- Name: listings_property_type_purpose_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_property_type_purpose_idx ON public.listings USING btree (property_type, purpose);


--
-- Name: listings_status_ranked_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_status_ranked_at_idx ON public.listings USING btree (status, ranked_at DESC NULLS LAST);


--
-- Name: listings_sub_city_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_sub_city_id_status_idx ON public.listings USING btree (sub_city_id, status);


--
-- Name: message_reports_conversation_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX message_reports_conversation_idx ON public.message_reports USING btree (conversation_id, status);


--
-- Name: message_reports_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX message_reports_status_idx ON public.message_reports USING btree (status, created_at);


--
-- Name: messages_client_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX messages_client_id_key ON public.messages USING btree (conversation_id, sender_id, client_id) WHERE (client_id IS NOT NULL);


--
-- Name: messages_conversation_seq_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX messages_conversation_seq_idx ON public.messages USING btree (conversation_id, seq DESC);


--
-- Name: messages_ref_offer_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX messages_ref_offer_id_idx ON public.messages USING btree (ref_offer_id) WHERE (ref_offer_id IS NOT NULL);


--
-- Name: messages_ref_viewing_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX messages_ref_viewing_id_idx ON public.messages USING btree (ref_viewing_id) WHERE (ref_viewing_id IS NOT NULL);


--
-- Name: messages_sender_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX messages_sender_idx ON public.messages USING btree (sender_id) WHERE (sender_id IS NOT NULL);


--
-- Name: notification_logs_dedupe_key_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX notification_logs_dedupe_key_key ON public.notification_logs USING btree (dedupe_key);


--
-- Name: notification_logs_entity_type_entity_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notification_logs_entity_type_entity_id_idx ON public.notification_logs USING btree (entity_type, entity_id);


--
-- Name: notification_logs_recipient_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notification_logs_recipient_idx ON public.notification_logs USING btree (recipient);


--
-- Name: notification_logs_status_channel_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notification_logs_status_channel_idx ON public.notification_logs USING btree (status, channel);


--
-- Name: notification_logs_status_retry_count_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notification_logs_status_retry_count_idx ON public.notification_logs USING btree (status, retry_count);


--
-- Name: offer_events_offer_id_actor_id_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX offer_events_offer_id_actor_id_event_idx ON public.offer_events USING btree (offer_id, actor_id, event);


--
-- Name: offer_events_offer_id_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX offer_events_offer_id_at_idx ON public.offer_events USING btree (offer_id, at);


--
-- Name: offers_conversation_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX offers_conversation_id_idx ON public.offers USING btree (conversation_id);


--
-- Name: offers_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX offers_due_idx ON public.offers USING btree (expires_at) WHERE (status = ANY (ARRAY['pending'::public."OfferStatus", 'countered'::public."OfferStatus"]));


--
-- Name: offers_lister_id_updated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX offers_lister_id_updated_at_idx ON public.offers USING btree (lister_id, updated_at DESC);


--
-- Name: offers_listing_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX offers_listing_id_status_idx ON public.offers USING btree (listing_id, status);


--
-- Name: offers_one_open_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX offers_one_open_key ON public.offers USING btree (listing_id, seeker_id) WHERE (status = ANY (ARRAY['pending'::public."OfferStatus", 'countered'::public."OfferStatus"]));


--
-- Name: offers_seeker_id_updated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX offers_seeker_id_updated_at_idx ON public.offers USING btree (seeker_id, updated_at DESC);


--
-- Name: order_items_order_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_items_order_id_idx ON public.order_items USING btree (order_id);


--
-- Name: order_items_subscription_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_items_subscription_idx ON public.order_items USING btree (((meta ->> 'subscription_id'::text))) WHERE (meta ? 'subscription_id'::text);


--
-- Name: order_items_target_listing_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_items_target_listing_id_idx ON public.order_items USING btree (target_listing_id) WHERE (target_listing_id IS NOT NULL);


--
-- Name: orders_status_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_status_created_at_idx ON public.orders USING btree (status, created_at) WHERE (status = 'payment_submitted'::public."OrderStatus");


--
-- Name: orders_status_expires_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_status_expires_at_idx ON public.orders USING btree (status, expires_at) WHERE (status = 'awaiting_payment'::public."OrderStatus");


--
-- Name: orders_user_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_user_id_created_at_idx ON public.orders USING btree (user_id, created_at DESC);


--
-- Name: payment_receipts_payment_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payment_receipts_payment_id_idx ON public.payment_receipts USING btree (payment_id);


--
-- Name: payment_receipts_sha256_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payment_receipts_sha256_idx ON public.payment_receipts USING btree (sha256);


--
-- Name: payments_order_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payments_order_id_created_at_idx ON public.payments USING btree (order_id, created_at DESC);


--
-- Name: profiles_deleted_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX profiles_deleted_at_idx ON public.profiles USING btree (deleted_at);


--
-- Name: profiles_role_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX profiles_role_idx ON public.profiles USING btree (role) WHERE (role <> 'user'::public."UserRole");


--
-- Name: profiles_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX profiles_status_idx ON public.profiles USING btree (status) WHERE (status <> 'active'::public."ProfileStatus");


--
-- Name: property_metadata_area_sqm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX property_metadata_area_sqm_idx ON public.property_metadata USING btree (area_sqm);


--
-- Name: property_metadata_bedrooms_bathrooms_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX property_metadata_bedrooms_bathrooms_idx ON public.property_metadata USING btree (bedrooms, bathrooms);


--
-- Name: push_subscriptions_endpoint_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX push_subscriptions_endpoint_key ON public.push_subscriptions USING btree (endpoint);


--
-- Name: push_subscriptions_profile_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX push_subscriptions_profile_id_idx ON public.push_subscriptions USING btree (profile_id);


--
-- Name: recently_viewed_listing_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recently_viewed_listing_id_idx ON public.recently_viewed USING btree (listing_id);


--
-- Name: recently_viewed_profile_id_listing_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX recently_viewed_profile_id_listing_id_key ON public.recently_viewed USING btree (profile_id, listing_id);


--
-- Name: recently_viewed_profile_id_viewed_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recently_viewed_profile_id_viewed_at_idx ON public.recently_viewed USING btree (profile_id, viewed_at);


--
-- Name: saved_searches_profile_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX saved_searches_profile_id_idx ON public.saved_searches USING btree (profile_id);


--
-- Name: sub_cities_city_id_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sub_cities_city_id_name_key ON public.sub_cities USING btree (city_id, name);


--
-- Name: sub_cities_city_id_slug_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sub_cities_city_id_slug_key ON public.sub_cities USING btree (city_id, slug);


--
-- Name: subscription_payments_subscription_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX subscription_payments_subscription_id_created_at_idx ON public.subscription_payments USING btree (subscription_id, created_at DESC);


--
-- Name: subscriptions_one_live_per_user; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX subscriptions_one_live_per_user ON public.subscriptions USING btree (user_id) WHERE (status = ANY (ARRAY['active'::public."SubscriptionStatus", 'past_due'::public."SubscriptionStatus"]));


--
-- Name: subscriptions_status_current_period_end_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX subscriptions_status_current_period_end_idx ON public.subscriptions USING btree (status, current_period_end);


--
-- Name: subscriptions_user_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX subscriptions_user_id_created_at_idx ON public.subscriptions USING btree (user_id, created_at DESC);


--
-- Name: system_configuration_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX system_configuration_created_at_idx ON public.system_configuration USING btree (created_at);


--
-- Name: uq_catalog_products_variant; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_catalog_products_variant ON public.catalog_products USING btree (kind, purpose, category, duration_days, pack_size, plan_id, billing_period) NULLS NOT DISTINCT;


--
-- Name: uq_company_bank_accounts_number; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_company_bank_accounts_number ON public.company_bank_accounts USING btree (regexp_replace(lower(account_number), '[^a-z0-9]'::text, ''::text, 'g'::text));


--
-- Name: uq_profiles_email; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_profiles_email ON public.profiles USING btree (email);


--
-- Name: uq_profiles_phone_number; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_profiles_phone_number ON public.profiles USING btree (phone_number);


--
-- Name: user_blocks_blocked_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX user_blocks_blocked_idx ON public.user_blocks USING btree (blocked_id);


--
-- Name: user_favorites_listing_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX user_favorites_listing_id_idx ON public.user_favorites USING btree (listing_id);


--
-- Name: user_favorites_profile_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX user_favorites_profile_id_idx ON public.user_favorites USING btree (profile_id);


--
-- Name: user_favorites_profile_id_listing_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX user_favorites_profile_id_listing_id_key ON public.user_favorites USING btree (profile_id, listing_id);


--
-- Name: verifications_one_approved_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX verifications_one_approved_key ON public.verifications USING btree (profile_id, kind) WHERE (status = 'approved'::public."VerificationStatus");


--
-- Name: verifications_one_submitted_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX verifications_one_submitted_key ON public.verifications USING btree (profile_id, kind) WHERE (status = 'submitted'::public."VerificationStatus");


--
-- Name: verifications_profile_kind_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX verifications_profile_kind_status_idx ON public.verifications USING btree (profile_id, kind, status);


--
-- Name: viewing_events_viewing_id_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX viewing_events_viewing_id_at_idx ON public.viewing_events USING btree (viewing_id, at);


--
-- Name: viewings_confirmed_start_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX viewings_confirmed_start_idx ON public.viewings USING btree (lower(confirmed_slot)) WHERE (status = 'confirmed'::public."ViewingStatus");


--
-- Name: viewings_conversation_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX viewings_conversation_id_idx ON public.viewings USING btree (conversation_id);


--
-- Name: viewings_lister_id_updated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX viewings_lister_id_updated_at_idx ON public.viewings USING btree (lister_id, updated_at DESC);


--
-- Name: viewings_listing_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX viewings_listing_id_status_idx ON public.viewings USING btree (listing_id, status);


--
-- Name: viewings_one_open_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX viewings_one_open_key ON public.viewings USING btree (listing_id, seeker_id) WHERE (status = ANY (ARRAY['requested'::public."ViewingStatus", 'rescheduled'::public."ViewingStatus", 'confirmed'::public."ViewingStatus"]));


--
-- Name: viewings_seeker_id_updated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX viewings_seeker_id_updated_at_idx ON public.viewings USING btree (seeker_id, updated_at DESC);


--
-- Name: listing_events_default_at_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.listing_events_at_idx ATTACH PARTITION public.listing_events_default_at_idx;


--
-- Name: listing_events_default_listing_id_at_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.listing_events_listing_idx ATTACH PARTITION public.listing_events_default_listing_id_at_idx;


--
-- Name: listing_events_default_pkey; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.listing_events_pkey ATTACH PARTITION public.listing_events_default_pkey;


--
-- Name: listing_events_y2026m11_at_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.listing_events_at_idx ATTACH PARTITION public.listing_events_y2026m11_at_idx;


--
-- Name: listing_events_y2026m11_listing_id_at_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.listing_events_listing_idx ATTACH PARTITION public.listing_events_y2026m11_listing_id_at_idx;


--
-- Name: listing_events_y2026m11_pkey; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.listing_events_pkey ATTACH PARTITION public.listing_events_y2026m11_pkey;


--
-- Name: listing_events_y2026m12_at_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.listing_events_at_idx ATTACH PARTITION public.listing_events_y2026m12_at_idx;


--
-- Name: listing_events_y2026m12_listing_id_at_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.listing_events_listing_idx ATTACH PARTITION public.listing_events_y2026m12_listing_id_at_idx;


--
-- Name: listing_events_y2026m12_pkey; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.listing_events_pkey ATTACH PARTITION public.listing_events_y2026m12_pkey;


--
-- Name: listing_events_y2027m01_at_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.listing_events_at_idx ATTACH PARTITION public.listing_events_y2027m01_at_idx;


--
-- Name: listing_events_y2027m01_listing_id_at_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.listing_events_listing_idx ATTACH PARTITION public.listing_events_y2027m01_listing_id_at_idx;


--
-- Name: listing_events_y2027m01_pkey; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.listing_events_pkey ATTACH PARTITION public.listing_events_y2027m01_pkey;


--
-- Name: listing_events_y2027m02_at_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.listing_events_at_idx ATTACH PARTITION public.listing_events_y2027m02_at_idx;


--
-- Name: listing_events_y2027m02_listing_id_at_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.listing_events_listing_idx ATTACH PARTITION public.listing_events_y2027m02_listing_id_at_idx;


--
-- Name: listing_events_y2027m02_pkey; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.listing_events_pkey ATTACH PARTITION public.listing_events_y2027m02_pkey;


--
-- Name: listing_events_y2027m03_at_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.listing_events_at_idx ATTACH PARTITION public.listing_events_y2027m03_at_idx;


--
-- Name: listing_events_y2027m03_listing_id_at_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.listing_events_listing_idx ATTACH PARTITION public.listing_events_y2027m03_listing_id_at_idx;


--
-- Name: listing_events_y2027m03_pkey; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.listing_events_pkey ATTACH PARTITION public.listing_events_y2027m03_pkey;


--
-- Name: audit_logs trg_audit_legacy_actions; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_audit_legacy_actions BEFORE INSERT ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.fn_audit_legacy_actions();


--
-- Name: billing_details trg_billing_details_stamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_billing_details_stamp BEFORE UPDATE ON public.billing_details FOR EACH ROW EXECUTE FUNCTION public._billing_stamp();


--
-- Name: catalog_prices trg_catalog_prices_audit; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_catalog_prices_audit AFTER INSERT ON public.catalog_prices FOR EACH ROW EXECUTE FUNCTION public._catalog_price_audit();


--
-- Name: catalog_prices trg_catalog_prices_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_catalog_prices_immutable BEFORE DELETE OR UPDATE ON public.catalog_prices FOR EACH ROW EXECUTE FUNCTION public._catalog_price_immutable();


--
-- Name: catalog_prices trg_catalog_prices_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_catalog_prices_insert BEFORE INSERT ON public.catalog_prices FOR EACH ROW EXECUTE FUNCTION public._catalog_price_insert();


--
-- Name: catalog_prices trg_catalog_prices_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_catalog_prices_no_truncate BEFORE TRUNCATE ON public.catalog_prices FOR EACH STATEMENT EXECUTE FUNCTION public._catalog_price_immutable();


--
-- Name: catalog_products trg_catalog_products_activate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_catalog_products_activate BEFORE UPDATE OF is_active ON public.catalog_products FOR EACH ROW EXECUTE FUNCTION public._catalog_product_activate_guard();


--
-- Name: catalog_products trg_catalog_products_audit; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_catalog_products_audit AFTER UPDATE ON public.catalog_products FOR EACH ROW EXECUTE FUNCTION public._billing_row_audit('catalog_product_changed', 'catalog_product');


--
-- Name: catalog_products trg_catalog_products_stamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_catalog_products_stamp BEFORE UPDATE ON public.catalog_products FOR EACH ROW EXECUTE FUNCTION public._billing_stamp();


--
-- Name: company_bank_accounts trg_company_bank_accounts_audit; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_company_bank_accounts_audit AFTER INSERT OR UPDATE ON public.company_bank_accounts FOR EACH ROW EXECUTE FUNCTION public._billing_row_audit('bank_account_changed', 'company_bank_account');


--
-- Name: company_bank_accounts trg_company_bank_accounts_stamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_company_bank_accounts_stamp BEFORE UPDATE ON public.company_bank_accounts FOR EACH ROW EXECUTE FUNCTION public._billing_stamp();


--
-- Name: company_profile trg_company_profile_audit; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_company_profile_audit AFTER UPDATE ON public.company_profile FOR EACH ROW EXECUTE FUNCTION public._billing_row_audit('company_profile_changed', 'company_profile');


--
-- Name: company_profile trg_company_profile_stamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_company_profile_stamp BEFORE UPDATE ON public.company_profile FOR EACH ROW EXECUTE FUNCTION public._billing_stamp();


--
-- Name: contact_reveals trg_contact_reveals_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_contact_reveals_immutable BEFORE UPDATE ON public.contact_reveals FOR EACH ROW EXECUTE FUNCTION public.fn_contact_reveals_immutable();


--
-- Name: listings trg_conversations_follow_listing; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_conversations_follow_listing AFTER UPDATE OF status, deleted_at ON public.listings FOR EACH ROW WHEN (((old.status IS DISTINCT FROM new.status) OR (old.deleted_at IS DISTINCT FROM new.deleted_at))) EXECUTE FUNCTION public.fn_conversations_follow_listing();


--
-- Name: conversations trg_conversations_transition_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_conversations_transition_guard BEFORE UPDATE OF status ON public.conversations FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.fn_guard_status_transition('conversation', 'status');


--
-- Name: entitlement_ledger trg_entitlement_ledger_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_entitlement_ledger_immutable BEFORE DELETE OR UPDATE ON public.entitlement_ledger FOR EACH ROW EXECUTE FUNCTION public._entitlement_ledger_immutable();


--
-- Name: entitlement_ledger trg_entitlement_ledger_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_entitlement_ledger_no_truncate BEFORE TRUNCATE ON public.entitlement_ledger FOR EACH STATEMENT EXECUTE FUNCTION public._entitlement_ledger_immutable();


--
-- Name: entitlements trg_entitlements_transition_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_entitlements_transition_guard BEFORE UPDATE OF status ON public.entitlements FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.fn_guard_status_transition('entitlement', 'status');


--
-- Name: feature_flags trg_feature_flags_audit; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_feature_flags_audit AFTER INSERT OR DELETE OR UPDATE ON public.feature_flags FOR EACH ROW EXECUTE FUNCTION public._feature_flags_audit();


--
-- Name: feature_flags trg_feature_flags_stamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_feature_flags_stamp BEFORE INSERT OR UPDATE ON public.feature_flags FOR EACH ROW EXECUTE FUNCTION public._feature_flags_stamp();


--
-- Name: invoices trg_invoices_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_invoices_immutable BEFORE DELETE OR UPDATE ON public.invoices FOR EACH ROW EXECUTE FUNCTION public._invoice_immutable();


--
-- Name: invoices trg_invoices_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_invoices_no_truncate BEFORE TRUNCATE ON public.invoices FOR EACH STATEMENT EXECUTE FUNCTION public._invoice_immutable();


--
-- Name: listing_boosts trg_listing_boosts_transition_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_listing_boosts_transition_guard BEFORE UPDATE OF status ON public.listing_boosts FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.fn_guard_status_transition('boost', 'status');


--
-- Name: listing_events trg_listing_events_append_only; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_listing_events_append_only BEFORE DELETE OR UPDATE ON public.listing_events FOR EACH ROW EXECUTE FUNCTION public.fn_listing_events_append_only();


--
-- Name: conversations trg_listing_events_conversation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_listing_events_conversation AFTER INSERT ON public.conversations FOR EACH ROW EXECUTE FUNCTION public.fn_listing_events_conversation();


--
-- Name: user_favorites trg_listing_events_favorite; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_listing_events_favorite AFTER INSERT ON public.user_favorites FOR EACH ROW EXECUTE FUNCTION public.fn_listing_events_favorite();


--
-- Name: listing_events trg_listing_events_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_listing_events_no_truncate BEFORE TRUNCATE ON public.listing_events FOR EACH STATEMENT EXECUTE FUNCTION public.fn_listing_events_append_only();


--
-- Name: offers trg_listing_events_offer; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_listing_events_offer AFTER INSERT ON public.offers FOR EACH ROW EXECUTE FUNCTION public.fn_listing_events_offer();


--
-- Name: viewings trg_listing_events_viewing; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_listing_events_viewing AFTER INSERT ON public.viewings FOR EACH ROW EXECUTE FUNCTION public.fn_listing_events_viewing();


--
-- Name: listing_media trg_listing_media_analyze; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_listing_media_analyze AFTER INSERT ON public.listing_media FOR EACH ROW WHEN ((new.media_type = 'image'::public."MediaType")) EXECUTE FUNCTION public.fn_enqueue_media_analysis();


--
-- Name: listings trg_listing_price_history; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_listing_price_history AFTER UPDATE OF price ON public.listings FOR EACH ROW WHEN ((old.price IS DISTINCT FROM new.price)) EXECUTE FUNCTION public.fn_listing_price_history();


--
-- Name: listing_revisions trg_listing_revision_media; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_listing_revision_media AFTER UPDATE OF status ON public.listing_revisions FOR EACH ROW EXECUTE FUNCTION public.fn_revision_media_follow_status();


--
-- Name: listing_revisions trg_listing_revision_transition_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_listing_revision_transition_guard BEFORE UPDATE OF status ON public.listing_revisions FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.fn_guard_status_transition('listing_revision', 'status');


--
-- Name: listings trg_listing_stamp_approved_media; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_listing_stamp_approved_media BEFORE UPDATE OF status ON public.listings FOR EACH ROW WHEN (((new.status = 'active'::public."ListingStatus") AND (old.status = 'pending_review'::public."ListingStatus"))) EXECUTE FUNCTION public.fn_listing_stamp_approved_media();


--
-- Name: listings trg_listing_transition_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_listing_transition_guard BEFORE UPDATE OF status ON public.listings FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.fn_guard_status_transition('listing', 'status');


--
-- Name: listings trg_listings_cancel_boosts; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_listings_cancel_boosts AFTER UPDATE OF status ON public.listings FOR EACH ROW WHEN (((new.status = ANY (ARRAY['rented'::public."ListingStatus", 'sold'::public."ListingStatus", 'removed'::public."ListingStatus", 'archived'::public."ListingStatus"])) AND (old.status IS DISTINCT FROM new.status))) EXECUTE FUNCTION public.fn_listing_boosts_cancel();


--
-- Name: listings trg_listings_closed_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_listings_closed_at BEFORE UPDATE OF status ON public.listings FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.fn_stamp_listing_closed();


--
-- Name: listings trg_listings_review_queued; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_listings_review_queued BEFORE UPDATE OF status ON public.listings FOR EACH ROW WHEN (((new.status = 'pending_review'::public."ListingStatus") AND (old.status IS DISTINCT FROM new.status))) EXECUTE FUNCTION public.fn_stamp_review_queued();


--
-- Name: listings trg_listings_sync_sub_slots; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_listings_sync_sub_slots AFTER UPDATE OF status ON public.listings FOR EACH ROW WHEN (((old.status = ANY (ARRAY['pending_review'::public."ListingStatus", 'active'::public."ListingStatus", 'paused'::public."ListingStatus", 'under_offer'::public."ListingStatus"])) AND (new.status <> ALL (ARRAY['pending_review'::public."ListingStatus", 'active'::public."ListingStatus", 'paused'::public."ListingStatus", 'under_offer'::public."ListingStatus"])))) EXECUTE FUNCTION public.fn_listings_sync_sub_slots();


--
-- Name: profiles trg_messages_follow_account; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_messages_follow_account AFTER UPDATE OF status, deleted_at ON public.profiles FOR EACH ROW WHEN ((((new.status = 'deleted'::public."ProfileStatus") AND (old.status IS DISTINCT FROM new.status)) OR ((new.deleted_at IS NOT NULL) AND (old.deleted_at IS NULL)))) EXECUTE FUNCTION public.fn_messages_follow_account();


--
-- Name: notification_templates trg_notification_templates_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_notification_templates_guard BEFORE INSERT OR UPDATE ON public.notification_templates FOR EACH ROW EXECUTE FUNCTION public.fn_notification_templates_guard();


--
-- Name: conversations trg_notify_conversation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_notify_conversation AFTER UPDATE OF status ON public.conversations FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.fn_notify_conversation();


--
-- Name: in_app_notifications trg_notify_in_app_notification; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_notify_in_app_notification AFTER INSERT ON public.in_app_notifications FOR EACH ROW EXECUTE FUNCTION public.fn_notify_in_app_notification();


--
-- Name: messages trg_notify_message; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_notify_message AFTER INSERT OR UPDATE ON public.messages FOR EACH ROW EXECUTE FUNCTION public.fn_notify_message();


--
-- Name: conversation_participants trg_notify_participant; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_notify_participant AFTER UPDATE ON public.conversation_participants FOR EACH ROW EXECUTE FUNCTION public.fn_notify_participant();


--
-- Name: listings trg_offers_follow_listing; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_offers_follow_listing AFTER UPDATE OF status ON public.listings FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.fn_offers_follow_listing();


--
-- Name: offers trg_offers_transition_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_offers_transition_guard BEFORE UPDATE OF status ON public.offers FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.fn_guard_status_transition('offer', 'status');


--
-- Name: orders trg_orders_stamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_orders_stamp BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public._orders_stamp();


--
-- Name: orders trg_orders_transition_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_orders_transition_guard BEFORE UPDATE OF status ON public.orders FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.fn_guard_status_transition('order', 'status');


--
-- Name: plans trg_plans_audit; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_plans_audit AFTER UPDATE ON public.plans FOR EACH ROW EXECUTE FUNCTION public._billing_row_audit('plan_changed', 'plan');


--
-- Name: plans trg_plans_stamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_plans_stamp BEFORE UPDATE ON public.plans FOR EACH ROW EXECUTE FUNCTION public._billing_stamp();


--
-- Name: subscriptions trg_subscriptions_transition_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_subscriptions_transition_guard BEFORE UPDATE OF status ON public.subscriptions FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.fn_guard_status_transition('subscription', 'status');


--
-- Name: verifications trg_verification_transition_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_verification_transition_guard BEFORE UPDATE OF status ON public.verifications FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.fn_guard_status_transition('verification', 'status');


--
-- Name: verifications trg_verifications_audit_submitted; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_verifications_audit_submitted AFTER INSERT ON public.verifications FOR EACH ROW EXECUTE FUNCTION public.fn_audit_verification_submitted();


--
-- Name: listings trg_viewings_follow_listing; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_viewings_follow_listing AFTER UPDATE OF status ON public.listings FOR EACH ROW WHEN (((old.status IS DISTINCT FROM new.status) AND (new.status = ANY (ARRAY['rented'::public."ListingStatus", 'sold'::public."ListingStatus", 'expired'::public."ListingStatus", 'removed'::public."ListingStatus", 'archived'::public."ListingStatus"])))) EXECUTE FUNCTION public.fn_viewings_follow_listing();


--
-- Name: viewings trg_viewings_transition_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_viewings_transition_guard BEFORE UPDATE OF status ON public.viewings FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.fn_guard_status_transition('viewing', 'status');


--
-- Name: agency_profiles agency_profiles_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agency_profiles
    ADD CONSTRAINT agency_profiles_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: agency_profiles agency_profiles_sub_city_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agency_profiles
    ADD CONSTRAINT agency_profiles_sub_city_id_fkey FOREIGN KEY (sub_city_id) REFERENCES public.sub_cities(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ba_account ba_account_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ba_account
    ADD CONSTRAINT "ba_account_userId_fkey" FOREIGN KEY ("userId") REFERENCES public.ba_user(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ba_session ba_session_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ba_session
    ADD CONSTRAINT "ba_session_userId_fkey" FOREIGN KEY ("userId") REFERENCES public.ba_user(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: billing_details billing_details_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.billing_details
    ADD CONSTRAINT billing_details_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: catalog_prices catalog_prices_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalog_prices
    ADD CONSTRAINT catalog_prices_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.catalog_products(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: catalog_products catalog_products_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalog_products
    ADD CONSTRAINT catalog_products_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.plans(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: contact_reveals contact_reveals_lister_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contact_reveals
    ADD CONSTRAINT contact_reveals_lister_id_fkey FOREIGN KEY (lister_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: contact_reveals contact_reveals_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contact_reveals
    ADD CONSTRAINT contact_reveals_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: contact_reveals contact_reveals_viewer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contact_reveals
    ADD CONSTRAINT contact_reveals_viewer_id_fkey FOREIGN KEY (viewer_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: conversation_participants conversation_participants_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conversation_participants
    ADD CONSTRAINT conversation_participants_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: conversation_participants conversation_participants_last_read_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conversation_participants
    ADD CONSTRAINT conversation_participants_last_read_message_id_fkey FOREIGN KEY (last_read_message_id) REFERENCES public.messages(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: conversation_participants conversation_participants_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conversation_participants
    ADD CONSTRAINT conversation_participants_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: conversations conversations_lister_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_lister_id_fkey FOREIGN KEY (lister_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: conversations conversations_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: conversations conversations_seeker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_seeker_id_fkey FOREIGN KEY (seeker_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: entitlement_ledger entitlement_ledger_entitlement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entitlement_ledger
    ADD CONSTRAINT entitlement_ledger_entitlement_id_fkey FOREIGN KEY (entitlement_id) REFERENCES public.entitlements(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: entitlements entitlements_consumed_by_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entitlements
    ADD CONSTRAINT entitlements_consumed_by_listing_id_fkey FOREIGN KEY (consumed_by_listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: entitlements entitlements_source_order_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entitlements
    ADD CONSTRAINT entitlements_source_order_item_id_fkey FOREIGN KEY (source_order_item_id) REFERENCES public.order_items(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: entitlements entitlements_subscription_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entitlements
    ADD CONSTRAINT entitlements_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES public.subscriptions(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: entitlements entitlements_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entitlements
    ADD CONSTRAINT entitlements_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: listing_media fk_listing_media_listing; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_media
    ADD CONSTRAINT fk_listing_media_listing FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: listing_media fk_listing_media_pending_revision; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_media
    ADD CONSTRAINT fk_listing_media_pending_revision FOREIGN KEY (pending_revision_id) REFERENCES public.listing_revisions(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: listings fk_listings_owner; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listings
    ADD CONSTRAINT fk_listings_owner FOREIGN KEY (owner_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: property_metadata fk_property_metadata_listing; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.property_metadata
    ADD CONSTRAINT fk_property_metadata_listing FOREIGN KEY (id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: invoices invoices_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: invoices invoices_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: listing_boosts listing_boosts_city_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_boosts
    ADD CONSTRAINT listing_boosts_city_id_fkey FOREIGN KEY (city_id) REFERENCES public.cities(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: listing_boosts listing_boosts_credit_entitlement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_boosts
    ADD CONSTRAINT listing_boosts_credit_entitlement_id_fkey FOREIGN KEY (credit_entitlement_id) REFERENCES public.entitlements(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: listing_boosts listing_boosts_entitlement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_boosts
    ADD CONSTRAINT listing_boosts_entitlement_id_fkey FOREIGN KEY (entitlement_id) REFERENCES public.entitlements(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: listing_boosts listing_boosts_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_boosts
    ADD CONSTRAINT listing_boosts_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: listing_daily_stats listing_daily_stats_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_daily_stats
    ADD CONSTRAINT listing_daily_stats_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: listing_moderation_checks listing_moderation_checks_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_moderation_checks
    ADD CONSTRAINT listing_moderation_checks_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON DELETE CASCADE;


--
-- Name: listing_moderation_checks listing_moderation_checks_revision_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_moderation_checks
    ADD CONSTRAINT listing_moderation_checks_revision_id_fkey FOREIGN KEY (revision_id) REFERENCES public.listing_revisions(id) ON DELETE SET NULL;


--
-- Name: listing_price_history listing_price_history_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_price_history
    ADD CONSTRAINT listing_price_history_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: listing_price_history listing_price_history_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_price_history
    ADD CONSTRAINT listing_price_history_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: listing_reports listing_reports_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_reports
    ADD CONSTRAINT listing_reports_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON DELETE CASCADE;


--
-- Name: listing_reports listing_reports_reporter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_reports
    ADD CONSTRAINT listing_reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: listing_reports listing_reports_reviewed_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_reports
    ADD CONSTRAINT listing_reports_reviewed_by_id_fkey FOREIGN KEY (reviewed_by_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: listing_revisions listing_revisions_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_revisions
    ADD CONSTRAINT listing_revisions_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: listing_revisions listing_revisions_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_revisions
    ADD CONSTRAINT listing_revisions_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: listing_revisions listing_revisions_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_revisions
    ADD CONSTRAINT listing_revisions_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: listing_spot_checks listing_spot_checks_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_spot_checks
    ADD CONSTRAINT listing_spot_checks_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON DELETE CASCADE;


--
-- Name: listing_spot_checks listing_spot_checks_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_spot_checks
    ADD CONSTRAINT listing_spot_checks_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: listings listings_sub_city_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listings
    ADD CONSTRAINT listings_sub_city_id_fkey FOREIGN KEY (sub_city_id) REFERENCES public.sub_cities(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: message_hides message_hides_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.message_hides
    ADD CONSTRAINT message_hides_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.messages(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: message_hides message_hides_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.message_hides
    ADD CONSTRAINT message_hides_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: message_reports message_reports_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.message_reports
    ADD CONSTRAINT message_reports_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: message_reports message_reports_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.message_reports
    ADD CONSTRAINT message_reports_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.messages(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: message_reports message_reports_reporter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.message_reports
    ADD CONSTRAINT message_reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: message_reports message_reports_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.message_reports
    ADD CONSTRAINT message_reports_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: messages messages_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: messages messages_ref_offer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_ref_offer_id_fkey FOREIGN KEY (ref_offer_id) REFERENCES public.offers(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: messages messages_ref_viewing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_ref_viewing_id_fkey FOREIGN KEY (ref_viewing_id) REFERENCES public.viewings(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: messages messages_sender_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: notification_preferences notification_preferences_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_preferences
    ADD CONSTRAINT notification_preferences_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: notification_templates notification_templates_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_templates
    ADD CONSTRAINT notification_templates_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: offer_events offer_events_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offer_events
    ADD CONSTRAINT offer_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: offer_events offer_events_offer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offer_events
    ADD CONSTRAINT offer_events_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES public.offers(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: offers offers_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offers
    ADD CONSTRAINT offers_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: offers offers_last_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offers
    ADD CONSTRAINT offers_last_actor_id_fkey FOREIGN KEY (last_actor_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: offers offers_lister_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offers
    ADD CONSTRAINT offers_lister_id_fkey FOREIGN KEY (lister_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: offers offers_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offers
    ADD CONSTRAINT offers_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: offers offers_seeker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offers
    ADD CONSTRAINT offers_seeker_id_fkey FOREIGN KEY (seeker_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: order_items order_items_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: order_items order_items_price_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_price_id_fkey FOREIGN KEY (price_id) REFERENCES public.catalog_prices(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: order_items order_items_target_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_target_listing_id_fkey FOREIGN KEY (target_listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: order_items order_items_target_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_target_plan_id_fkey FOREIGN KEY (target_plan_id) REFERENCES public.plans(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: orders orders_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_confirmed_by_fkey FOREIGN KEY (confirmed_by) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: orders orders_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: payment_receipts payment_receipts_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_receipts
    ADD CONSTRAINT payment_receipts_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.payments(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: payments payments_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: profile_activity_stats profile_activity_stats_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profile_activity_stats
    ADD CONSTRAINT profile_activity_stats_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: recently_viewed recently_viewed_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recently_viewed
    ADD CONSTRAINT recently_viewed_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: recently_viewed recently_viewed_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recently_viewed
    ADD CONSTRAINT recently_viewed_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: sub_cities sub_cities_city_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sub_cities
    ADD CONSTRAINT sub_cities_city_id_fkey FOREIGN KEY (city_id) REFERENCES public.cities(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: subscription_payments subscription_payments_order_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscription_payments
    ADD CONSTRAINT subscription_payments_order_item_id_fkey FOREIGN KEY (order_item_id) REFERENCES public.order_items(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: subscription_payments subscription_payments_subscription_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscription_payments
    ADD CONSTRAINT subscription_payments_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES public.subscriptions(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: subscriptions subscriptions_order_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_order_item_id_fkey FOREIGN KEY (order_item_id) REFERENCES public.order_items(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: subscriptions subscriptions_pending_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_pending_plan_id_fkey FOREIGN KEY (pending_plan_id) REFERENCES public.plans(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: subscriptions subscriptions_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.plans(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: subscriptions subscriptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: user_blocks user_blocks_blocked_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_blocks
    ADD CONSTRAINT user_blocks_blocked_id_fkey FOREIGN KEY (blocked_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: user_blocks user_blocks_blocker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_blocks
    ADD CONSTRAINT user_blocks_blocker_id_fkey FOREIGN KEY (blocker_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: user_favorites user_favorites_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_favorites
    ADD CONSTRAINT user_favorites_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: user_favorites user_favorites_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_favorites
    ADD CONSTRAINT user_favorites_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: verifications verifications_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.verifications
    ADD CONSTRAINT verifications_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: verifications verifications_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.verifications
    ADD CONSTRAINT verifications_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: verifications verifications_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.verifications
    ADD CONSTRAINT verifications_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: viewing_events viewing_events_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.viewing_events
    ADD CONSTRAINT viewing_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: viewing_events viewing_events_viewing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.viewing_events
    ADD CONSTRAINT viewing_events_viewing_id_fkey FOREIGN KEY (viewing_id) REFERENCES public.viewings(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: viewings viewings_cancelled_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.viewings
    ADD CONSTRAINT viewings_cancelled_by_fkey FOREIGN KEY (cancelled_by) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: viewings viewings_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.viewings
    ADD CONSTRAINT viewings_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: viewings viewings_lister_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.viewings
    ADD CONSTRAINT viewings_lister_id_fkey FOREIGN KEY (lister_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: viewings viewings_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.viewings
    ADD CONSTRAINT viewings_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: viewings viewings_proposed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.viewings
    ADD CONSTRAINT viewings_proposed_by_fkey FOREIGN KEY (proposed_by) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: viewings viewings_seeker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.viewings
    ADD CONSTRAINT viewings_seeker_id_fkey FOREIGN KEY (seeker_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: agency_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.agency_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: audit_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: ba_account; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ba_account ENABLE ROW LEVEL SECURITY;

--
-- Name: ba_jwks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ba_jwks ENABLE ROW LEVEL SECURITY;

--
-- Name: ba_session; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ba_session ENABLE ROW LEVEL SECURITY;

--
-- Name: ba_user; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ba_user ENABLE ROW LEVEL SECURITY;

--
-- Name: ba_verification; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ba_verification ENABLE ROW LEVEL SECURITY;

--
-- Name: billing_details; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.billing_details ENABLE ROW LEVEL SECURITY;

--
-- Name: billing_details billing_details_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY billing_details_insert_own ON public.billing_details FOR INSERT TO authenticated WITH CHECK ((profile_id = auth.uid()));


--
-- Name: billing_details billing_details_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY billing_details_select_own ON public.billing_details FOR SELECT TO authenticated USING ((profile_id = auth.uid()));


--
-- Name: billing_details billing_details_update_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY billing_details_update_own ON public.billing_details FOR UPDATE TO authenticated USING ((profile_id = auth.uid())) WITH CHECK ((profile_id = auth.uid()));


--
-- Name: catalog_prices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.catalog_prices ENABLE ROW LEVEL SECURITY;

--
-- Name: catalog_prices catalog_prices_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY catalog_prices_insert ON public.catalog_prices FOR INSERT TO authenticated WITH CHECK (public._actor_role_in(ARRAY['admin'::text], true));


--
-- Name: catalog_prices catalog_prices_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY catalog_prices_select ON public.catalog_prices FOR SELECT TO anon, authenticated USING ((((effective_from <= now()) AND (EXISTS ( SELECT 1
   FROM public.catalog_products p
  WHERE ((p.id = catalog_prices.product_id) AND p.is_active)))) OR public._actor_role_in(ARRAY['admin'::text, 'finance'::text])));


--
-- Name: catalog_products; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.catalog_products ENABLE ROW LEVEL SECURITY;

--
-- Name: catalog_products catalog_products_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY catalog_products_select ON public.catalog_products FOR SELECT TO anon, authenticated USING ((is_active OR public._actor_role_in(ARRAY['admin'::text, 'finance'::text])));


--
-- Name: catalog_products catalog_products_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY catalog_products_update ON public.catalog_products FOR UPDATE TO authenticated USING (public._actor_role_in(ARRAY['admin'::text], true)) WITH CHECK (public._actor_role_in(ARRAY['admin'::text], true));


--
-- Name: cities; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cities ENABLE ROW LEVEL SECURITY;

--
-- Name: company_bank_accounts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.company_bank_accounts ENABLE ROW LEVEL SECURITY;

--
-- Name: company_bank_accounts company_bank_accounts_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY company_bank_accounts_insert ON public.company_bank_accounts FOR INSERT TO authenticated WITH CHECK (public._actor_role_in(ARRAY['admin'::text], true));


--
-- Name: company_bank_accounts company_bank_accounts_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY company_bank_accounts_select ON public.company_bank_accounts FOR SELECT TO authenticated USING (public._actor_role_in(ARRAY['admin'::text, 'finance'::text]));


--
-- Name: company_bank_accounts company_bank_accounts_select_active; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY company_bank_accounts_select_active ON public.company_bank_accounts FOR SELECT TO authenticated USING (is_active);


--
-- Name: company_bank_accounts company_bank_accounts_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY company_bank_accounts_update ON public.company_bank_accounts FOR UPDATE TO authenticated USING (public._actor_role_in(ARRAY['admin'::text], true)) WITH CHECK (public._actor_role_in(ARRAY['admin'::text], true));


--
-- Name: company_profile; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.company_profile ENABLE ROW LEVEL SECURITY;

--
-- Name: company_profile company_profile_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY company_profile_select ON public.company_profile FOR SELECT TO authenticated USING (public._actor_role_in(ARRAY['admin'::text, 'finance'::text]));


--
-- Name: company_profile company_profile_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY company_profile_update ON public.company_profile FOR UPDATE TO authenticated USING (public._actor_role_in(ARRAY['admin'::text], true)) WITH CHECK (public._actor_role_in(ARRAY['admin'::text], true));


--
-- Name: contact_reveals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.contact_reveals ENABLE ROW LEVEL SECURITY;

--
-- Name: conversation_participants; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.conversation_participants ENABLE ROW LEVEL SECURITY;

--
-- Name: conversation_participants conversation_participants_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY conversation_participants_select ON public.conversation_participants FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.conversations c
  WHERE ((c.id = conversation_participants.conversation_id) AND ((auth.uid() = c.seeker_id) OR (auth.uid() = c.lister_id))))));


--
-- Name: conversations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;

--
-- Name: conversations conversations_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY conversations_select ON public.conversations FOR SELECT TO authenticated USING (((auth.uid() = seeker_id) OR (auth.uid() = lister_id)));


--
-- Name: cron_runs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cron_runs ENABLE ROW LEVEL SECURITY;

--
-- Name: device_push_tokens; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.device_push_tokens ENABLE ROW LEVEL SECURITY;

--
-- Name: entitlement_ledger; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.entitlement_ledger ENABLE ROW LEVEL SECURITY;

--
-- Name: entitlement_ledger entitlement_ledger_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY entitlement_ledger_select_own ON public.entitlement_ledger FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.entitlements e
  WHERE ((e.id = entitlement_ledger.entitlement_id) AND (e.user_id = auth.uid())))));


--
-- Name: entitlements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.entitlements ENABLE ROW LEVEL SECURITY;

--
-- Name: entitlements entitlements_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY entitlements_select_own ON public.entitlements FOR SELECT TO authenticated USING ((user_id = auth.uid()));


--
-- Name: feature_flags; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.feature_flags ENABLE ROW LEVEL SECURITY;

--
-- Name: in_app_notifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.in_app_notifications ENABLE ROW LEVEL SECURITY;

--
-- Name: in_app_notifications in_app_notifications_recipient_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY in_app_notifications_recipient_select ON public.in_app_notifications FOR SELECT TO authenticated USING ((recipient_id = auth.uid()));


--
-- Name: invoice_counters; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invoice_counters ENABLE ROW LEVEL SECURITY;

--
-- Name: invoices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;

--
-- Name: invoices invoices_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invoices_select_own ON public.invoices FOR SELECT TO authenticated USING ((user_id = auth.uid()));


--
-- Name: job_outbox; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.job_outbox ENABLE ROW LEVEL SECURITY;

--
-- Name: listing_boosts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listing_boosts ENABLE ROW LEVEL SECURITY;

--
-- Name: listing_boosts listing_boosts_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY listing_boosts_select ON public.listing_boosts FOR SELECT TO authenticated USING (((EXISTS ( SELECT 1
   FROM public.listings l
  WHERE ((l.id = listing_boosts.listing_id) AND (l.owner_id = auth.uid())))) OR public._actor_role_in(ARRAY['admin'::text, 'moderator'::text, 'finance'::text])));


--
-- Name: listing_daily_stats; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listing_daily_stats ENABLE ROW LEVEL SECURITY;

--
-- Name: listing_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listing_events ENABLE ROW LEVEL SECURITY;

--
-- Name: listing_events_default; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listing_events_default ENABLE ROW LEVEL SECURITY;

--
-- Name: listing_events_y2026m11; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listing_events_y2026m11 ENABLE ROW LEVEL SECURITY;

--
-- Name: listing_events_y2026m12; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listing_events_y2026m12 ENABLE ROW LEVEL SECURITY;

--
-- Name: listing_events_y2027m01; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listing_events_y2027m01 ENABLE ROW LEVEL SECURITY;

--
-- Name: listing_events_y2027m02; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listing_events_y2027m02 ENABLE ROW LEVEL SECURITY;

--
-- Name: listing_events_y2027m03; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listing_events_y2027m03 ENABLE ROW LEVEL SECURITY;

--
-- Name: listing_media; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listing_media ENABLE ROW LEVEL SECURITY;

--
-- Name: listing_media listing_media_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY listing_media_delete ON public.listing_media FOR DELETE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.listings l
  WHERE ((l.id = listing_media.listing_id) AND (l.owner_id = auth.uid())))));


--
-- Name: listing_media listing_media_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY listing_media_insert ON public.listing_media FOR INSERT TO authenticated WITH CHECK (((uploaded_by_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.listings l
  WHERE ((l.id = listing_media.listing_id) AND (l.owner_id = auth.uid())))) AND ((pending_revision_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.listing_revisions r
  WHERE ((r.id = listing_media.pending_revision_id) AND (r.listing_id = listing_media.listing_id) AND (r.status = 'pending'::public."ListingRevisionStatus")))))));


--
-- Name: listing_media listing_media_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY listing_media_select ON public.listing_media FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.listings l
  WHERE (l.id = listing_media.listing_id))));


--
-- Name: listing_media listing_media_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY listing_media_update ON public.listing_media FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.listings l
  WHERE ((l.id = listing_media.listing_id) AND (l.owner_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.listings l
  WHERE ((l.id = listing_media.listing_id) AND (l.owner_id = auth.uid())))));


--
-- Name: listing_moderation_checks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listing_moderation_checks ENABLE ROW LEVEL SECURITY;

--
-- Name: listing_moderation_checks listing_moderation_checks_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY listing_moderation_checks_select ON public.listing_moderation_checks FOR SELECT TO authenticated USING (((COALESCE(public.current_profile_role(), ''::text) = ANY (ARRAY['admin'::text, 'moderator'::text])) OR (EXISTS ( SELECT 1
   FROM public.listings l
  WHERE ((l.id = listing_moderation_checks.listing_id) AND (l.owner_id = auth.uid()))))));


--
-- Name: listing_price_history; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listing_price_history ENABLE ROW LEVEL SECURITY;

--
-- Name: listing_price_history listing_price_history_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY listing_price_history_select ON public.listing_price_history FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.listings l
  WHERE (l.id = listing_price_history.listing_id))));


--
-- Name: listing_reports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listing_reports ENABLE ROW LEVEL SECURITY;

--
-- Name: listing_revisions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listing_revisions ENABLE ROW LEVEL SECURITY;

--
-- Name: listing_revisions listing_revisions_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY listing_revisions_insert ON public.listing_revisions FOR INSERT TO authenticated WITH CHECK (((requested_by = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.listings l
  WHERE ((l.id = listing_revisions.listing_id) AND (l.owner_id = auth.uid()))))));


--
-- Name: listing_revisions listing_revisions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY listing_revisions_select ON public.listing_revisions FOR SELECT TO authenticated USING (((requested_by = auth.uid()) OR (COALESCE(public.current_profile_role(), ''::text) = ANY (ARRAY['admin'::text, 'moderator'::text])) OR (EXISTS ( SELECT 1
   FROM public.listings l
  WHERE ((l.id = listing_revisions.listing_id) AND (l.owner_id = auth.uid()))))));


--
-- Name: listing_spot_checks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listing_spot_checks ENABLE ROW LEVEL SECURITY;

--
-- Name: listing_spot_checks listing_spot_checks_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY listing_spot_checks_select ON public.listing_spot_checks FOR SELECT TO authenticated USING ((COALESCE(public.current_profile_role(), ''::text) = ANY (ARRAY['admin'::text, 'moderator'::text])));


--
-- Name: listings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listings ENABLE ROW LEVEL SECURITY;

--
-- Name: listings listings_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY listings_insert_own ON public.listings FOR INSERT TO authenticated WITH CHECK (((owner_id = auth.uid()) AND (status = 'draft'::public."ListingStatus") AND (show_map = false) AND (deleted_at IS NULL)));


--
-- Name: listings listings_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY listings_select ON public.listings FOR SELECT TO authenticated USING (((owner_id = auth.uid()) OR (COALESCE(public.current_profile_role(), ''::text) = ANY (ARRAY['admin'::text, 'moderator'::text])) OR ((public.current_profile_role() = 'finance'::text) AND (status = 'pending_payment'::public."ListingStatus"))));


--
-- Name: listings listings_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY listings_update ON public.listings FOR UPDATE TO authenticated USING (((owner_id = auth.uid()) OR (COALESCE(public.current_profile_role(), ''::text) = ANY (ARRAY['admin'::text, 'moderator'::text])))) WITH CHECK (((owner_id = auth.uid()) OR (COALESCE(public.current_profile_role(), ''::text) = ANY (ARRAY['admin'::text, 'moderator'::text]))));


--
-- Name: message_hides; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.message_hides ENABLE ROW LEVEL SECURITY;

--
-- Name: message_hides message_hides_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY message_hides_select ON public.message_hides FOR SELECT TO authenticated USING ((profile_id = auth.uid()));


--
-- Name: message_reports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.message_reports ENABLE ROW LEVEL SECURITY;

--
-- Name: message_reports message_reports_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY message_reports_select ON public.message_reports FOR SELECT TO authenticated USING ((reporter_id = auth.uid()));


--
-- Name: messages; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

--
-- Name: messages messages_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY messages_select ON public.messages FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.conversations c
  WHERE ((c.id = messages.conversation_id) AND ((auth.uid() = c.seeker_id) OR (auth.uid() = c.lister_id))))));


--
-- Name: notification_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notification_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: notification_preferences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;

--
-- Name: notification_preferences notification_preferences_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notification_preferences_select ON public.notification_preferences FOR SELECT TO authenticated USING ((profile_id = auth.uid()));


--
-- Name: notification_templates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notification_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: offer_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.offer_events ENABLE ROW LEVEL SECURITY;

--
-- Name: offer_events offer_events_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY offer_events_select ON public.offer_events FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.offers o
  WHERE ((o.id = offer_events.offer_id) AND ((auth.uid() = o.seeker_id) OR (auth.uid() = o.lister_id))))));


--
-- Name: offers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.offers ENABLE ROW LEVEL SECURITY;

--
-- Name: offers offers_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY offers_select ON public.offers FOR SELECT TO authenticated USING (((auth.uid() = seeker_id) OR (auth.uid() = lister_id)));


--
-- Name: order_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;

--
-- Name: order_items order_items_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY order_items_insert_own ON public.order_items FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM public.orders o
  WHERE ((o.id = order_items.order_id) AND (o.user_id = auth.uid()) AND (o.status = 'awaiting_payment'::public."OrderStatus")))));


--
-- Name: order_items order_items_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY order_items_select_own ON public.order_items FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.orders o
  WHERE ((o.id = order_items.order_id) AND (o.user_id = auth.uid())))));


--
-- Name: orders; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

--
-- Name: orders orders_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY orders_insert_own ON public.orders FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (status = 'awaiting_payment'::public."OrderStatus")));


--
-- Name: orders orders_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY orders_select_own ON public.orders FOR SELECT TO authenticated USING ((user_id = auth.uid()));


--
-- Name: user_favorites own favorites; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "own favorites" ON public.user_favorites TO authenticated USING ((profile_id = auth.uid())) WITH CHECK ((profile_id = auth.uid()));


--
-- Name: recently_viewed own recently viewed; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "own recently viewed" ON public.recently_viewed TO authenticated USING ((profile_id = auth.uid())) WITH CHECK ((profile_id = auth.uid()));


--
-- Name: saved_searches own saved searches; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "own saved searches" ON public.saved_searches TO authenticated USING ((profile_id = auth.uid())) WITH CHECK ((profile_id = auth.uid()));


--
-- Name: payment_receipts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.payment_receipts ENABLE ROW LEVEL SECURITY;

--
-- Name: payment_receipts payment_receipts_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY payment_receipts_insert_own ON public.payment_receipts FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM (public.payments pay
     JOIN public.orders o ON ((o.id = pay.order_id)))
  WHERE ((pay.id = payment_receipts.payment_id) AND (o.user_id = auth.uid()) AND (pay.status = 'pending'::public."PaymentStatus")))));


--
-- Name: payment_receipts payment_receipts_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY payment_receipts_select_own ON public.payment_receipts FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM (public.payments pay
     JOIN public.orders o ON ((o.id = pay.order_id)))
  WHERE ((pay.id = payment_receipts.payment_id) AND (o.user_id = auth.uid())))));


--
-- Name: payments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

--
-- Name: payments payments_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY payments_insert_own ON public.payments FOR INSERT TO authenticated WITH CHECK (((provider = 'manual_bank'::text) AND (status = 'pending'::public."PaymentStatus") AND (EXISTS ( SELECT 1
   FROM public.orders o
  WHERE ((o.id = payments.order_id) AND (o.user_id = auth.uid()) AND (o.status = ANY (ARRAY['awaiting_payment'::public."OrderStatus", 'payment_submitted'::public."OrderStatus", 'rejected'::public."OrderStatus"])))))));


--
-- Name: payments payments_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY payments_select_own ON public.payments FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.orders o
  WHERE ((o.id = payments.order_id) AND (o.user_id = auth.uid())))));


--
-- Name: plans; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.plans ENABLE ROW LEVEL SECURITY;

--
-- Name: plans plans_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY plans_select ON public.plans FOR SELECT TO anon, authenticated USING ((is_active OR public._actor_role_in(ARRAY['admin'::text, 'finance'::text])));


--
-- Name: plans plans_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY plans_update ON public.plans FOR UPDATE TO authenticated USING (public._actor_role_in(ARRAY['admin'::text], true)) WITH CHECK (public._actor_role_in(ARRAY['admin'::text], true));


--
-- Name: profile_activity_stats; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profile_activity_stats ENABLE ROW LEVEL SECURITY;

--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: property_metadata; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.property_metadata ENABLE ROW LEVEL SECURITY;

--
-- Name: property_metadata property_metadata_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY property_metadata_insert ON public.property_metadata FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM public.listings l
  WHERE ((l.id = property_metadata.id) AND (l.owner_id = auth.uid())))));


--
-- Name: property_metadata property_metadata_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY property_metadata_select ON public.property_metadata FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.listings l
  WHERE (l.id = property_metadata.id))));


--
-- Name: property_metadata property_metadata_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY property_metadata_update ON public.property_metadata FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.listings l
  WHERE ((l.id = property_metadata.id) AND ((l.owner_id = auth.uid()) OR (COALESCE(public.current_profile_role(), ''::text) = ANY (ARRAY['admin'::text, 'moderator'::text]))))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.listings l
  WHERE ((l.id = property_metadata.id) AND ((l.owner_id = auth.uid()) OR (COALESCE(public.current_profile_role(), ''::text) = ANY (ARRAY['admin'::text, 'moderator'::text])))))));


--
-- Name: push_subscriptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

--
-- Name: recently_viewed; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.recently_viewed ENABLE ROW LEVEL SECURITY;

--
-- Name: saved_searches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.saved_searches ENABLE ROW LEVEL SECURITY;

--
-- Name: sub_cities; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sub_cities ENABLE ROW LEVEL SECURITY;

--
-- Name: subscription_payments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.subscription_payments ENABLE ROW LEVEL SECURITY;

--
-- Name: subscription_payments subscription_payments_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY subscription_payments_select ON public.subscription_payments FOR SELECT TO authenticated USING (((EXISTS ( SELECT 1
   FROM public.subscriptions s
  WHERE ((s.id = subscription_payments.subscription_id) AND (s.user_id = auth.uid())))) OR public._actor_role_in(ARRAY['admin'::text, 'finance'::text])));


--
-- Name: subscriptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;

--
-- Name: subscriptions subscriptions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY subscriptions_select ON public.subscriptions FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR public._actor_role_in(ARRAY['admin'::text, 'finance'::text])));


--
-- Name: system_configuration; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.system_configuration ENABLE ROW LEVEL SECURITY;

--
-- Name: user_blocks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;

--
-- Name: user_blocks user_blocks_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY user_blocks_select ON public.user_blocks FOR SELECT TO authenticated USING ((blocker_id = auth.uid()));


--
-- Name: user_favorites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_favorites ENABLE ROW LEVEL SECURITY;

--
-- Name: verifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.verifications ENABLE ROW LEVEL SECURITY;

--
-- Name: verifications verifications_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY verifications_insert ON public.verifications FOR INSERT TO authenticated WITH CHECK (((profile_id = auth.uid()) AND (status = 'submitted'::public."VerificationStatus") AND (kind = ANY (ARRAY['identity'::public."VerificationKind", 'business_license'::public."VerificationKind"])) AND (document_type IS NOT NULL) AND ((cardinality(evidence_keys) >= 1) AND (cardinality(evidence_keys) <= 3)) AND (NOT (EXISTS ( SELECT 1
   FROM unnest(verifications.evidence_keys) k(k)
  WHERE ((k.k !~~ (('verifications/'::text || (auth.uid())::text) || '/%'::text)) OR (k.k ~~ '%..%'::text))))) AND (EXISTS ( SELECT 1
   FROM public.current_actor() a(id, role, status, deleted_at)
  WHERE ((a.role = 'user'::text) AND (a.status = 'active'::text) AND (a.deleted_at IS NULL))))));


--
-- Name: verifications verifications_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY verifications_select ON public.verifications FOR SELECT TO authenticated USING (((profile_id = auth.uid()) OR (COALESCE(public.current_profile_role(), ''::text) = ANY (ARRAY['admin'::text, 'moderator'::text]))));


--
-- Name: viewing_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.viewing_events ENABLE ROW LEVEL SECURITY;

--
-- Name: viewing_events viewing_events_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY viewing_events_select ON public.viewing_events FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.viewings v
  WHERE ((v.id = viewing_events.viewing_id) AND ((auth.uid() = v.seeker_id) OR (auth.uid() = v.lister_id))))));


--
-- Name: viewings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.viewings ENABLE ROW LEVEL SECURITY;

--
-- Name: viewings viewings_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY viewings_select ON public.viewings FOR SELECT TO authenticated USING (((auth.uid() = seeker_id) OR (auth.uid() = lister_id)));


--
-- Name: workflow_guard_mode; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workflow_guard_mode ENABLE ROW LEVEL SECURITY;

--
-- Name: workflow_transition_violations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workflow_transition_violations ENABLE ROW LEVEL SECURITY;

--
-- Name: workflow_transitions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workflow_transitions ENABLE ROW LEVEL SECURITY;

--
-- PostgreSQL database dump complete
--


