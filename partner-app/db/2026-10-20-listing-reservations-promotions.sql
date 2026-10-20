-- ============================================================================
-- Reservation and promotion state out of `listings` (docs/oct_19/implementation_plan.md P2.5;
-- mirrors Prisma migration 20261020160000_listing_reservations_promotions). The owner price drop is a
-- listing_promotions row and the two-tier reserve a listing_reservations row; `deal_price`,
-- `deal_expires_at` (and the reserve columns) are no longer columns of `listings`. Every function below
-- still RETURNS deal_price / deal_expires_at under the same names and types, now read from the live
-- promotion. Re-emitted in full; same signatures and grants. Apply the Prisma migration first (it creates
-- the tables, views and the _set_listing_deal / _open_reservation helpers and drops the columns).
-- ============================================================================

-- upsert_broker_listing
CREATE OR REPLACE FUNCTION public.upsert_broker_listing(p_id uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  b uuid := public._require_broker();
  v_tier text := public._broker_tier(b);
  v_status text;
  v_public boolean;
  v_source text := case when v_tier = 'premium' then 'premium_broker_sourced' else 'standard_broker_sourced' end;
  v_id uuid := p_id;
  v_imgs jsonb := coalesce(p_payload->'images', '[]'::jsonb);
  v_key text;
  v_i int := 0;
  v_price numeric := (p_payload->>'price')::numeric;
  v_deal_price numeric := nullif(p_payload->>'deal_price', '')::numeric;
  v_deal_expires_at timestamptz := nullif(p_payload->>'deal_expires_at', '')::timestamptz;
  v_nearby_schools text[] := case when p_payload->'nearby_schools' is null then null
    else array(select jsonb_array_elements_text(p_payload->'nearby_schools')) end;
  v_nearby_hospitals text[] := case when p_payload->'nearby_hospitals' is null then null
    else array(select jsonb_array_elements_text(p_payload->'nearby_hospitals')) end;
  v_nearby_markets text[] := case when p_payload->'nearby_markets' is null then null
    else array(select jsonb_array_elements_text(p_payload->'nearby_markets')) end;
  
  v_cur public."ListingStatus";
  v_restatus boolean;
begin
  -- Standard → Pending Approval; Verified/Premium → Active immediately (pr-broker §7.2).
  v_status := case when v_tier = 'standard' then 'pending_verification' else 'active' end;
  v_public := (v_status = 'active');

  if v_deal_price is not null and (v_deal_price <= 0 or v_deal_price >= v_price) then
    raise exception 'invalid_deal_price' using errcode = 'P0001';
  end if;
  if v_deal_price is not null and v_deal_expires_at is null then
    raise exception 'deal_needs_expiry' using errcode = 'P0001';
  end if;
  if v_deal_expires_at is not null and v_deal_expires_at <= now() then
    raise exception 'deal_expiry_in_past' using errcode = 'P0001';
  end if;
  if v_deal_expires_at is not null and v_deal_expires_at > now() + interval '30 days' then
    raise exception 'deal_duration_too_long' using errcode = 'P0001';
  end if;

  if v_id is null then
    insert into public.listings (
      title, description, price, is_negotiable, property_type, purpose, sub_city_id, listing_source,
      owner_id, local_broker_id, status, is_public, activated_at, updated_at, rejection_reason,
      lat, lng
    ) values (
      p_payload->>'title', nullif(p_payload->>'description', ''),
      v_price, coalesce((p_payload->>'is_negotiable')::boolean, false), (p_payload->>'property_type')::public."PropertyType",
      (p_payload->>'purpose')::public."ListingPurpose", (p_payload->>'subcity_id')::uuid, v_source::public."ListingSource",
      b, b, v_status::public."ListingStatus", v_public,
      case when v_public then now() else null end, now(), null,
      nullif(p_payload->>'lat', '')::numeric, nullif(p_payload->>'lng', '')::numeric
    ) returning id into v_id;
  else
    -- P2.1: an edit re-submits a listing for review (standard tier) or keeps it live
    -- (premium) only when the listing is in a state an edit may move. A listing that is
    -- reserved, under offer, rented, sold or admin-closed keeps its status: before this,
    -- editing one silently flipped it to active and public.
    select status into v_cur from public.listings
     where id = v_id and local_broker_id = b and deleted_at is null for update;
    if not found then raise exception 'listing_not_found' using errcode='P0002'; end if;
    v_restatus := v_cur not in ('reserved', 'under_offer', 'rented', 'sold', 'closed');
    if v_restatus then
      perform public._transition_listing(v_id, v_status::public."ListingStatus");
    end if;

    update public.listings set
      title = p_payload->>'title',
      description = nullif(p_payload->>'description', ''),
      price = v_price,
      is_negotiable = coalesce((p_payload->>'is_negotiable')::boolean, false),
      property_type = (p_payload->>'property_type')::public."PropertyType",
      purpose = (p_payload->>'purpose')::public."ListingPurpose",
      sub_city_id = (p_payload->>'subcity_id')::uuid,
      is_public = case when v_restatus then v_public else is_public end,
      lat = nullif(p_payload->>'lat', '')::numeric,
      lng = nullif(p_payload->>'lng', '')::numeric,
      
      -- Keep prior rejection_reason so the SubCity review screen can show a
      -- "Resubmission" badge with context; it is cleared on approval.
      activated_at = case when v_restatus and v_public and activated_at is null then now() else activated_at end,
      updated_at = now()
    where id = v_id and local_broker_id = b and deleted_at is null;
    if not found then raise exception 'listing_not_found' using errcode='P0002'; end if;
  end if;

  -- The deal lives in listing_promotions (P2.5); the clock resets only when the terms change.
  perform public._set_listing_deal(v_id, v_deal_price, v_deal_expires_at);

  -- property_metadata (1:1 with listing id)
  insert into public.property_metadata (
    id, woreda, bedrooms, bathrooms, kitchens, area_sqm, floor_count,
    nearby_schools, nearby_hospitals, nearby_markets,
    is_furnished, has_parking, has_generator, has_water_tank, has_elevator, has_security_guard, has_balcony_terrace,
    updated_at
  )
  values (
    v_id, p_payload->>'woreda',
    coalesce((p_payload->>'bedrooms')::int, 0), coalesce((p_payload->>'bathrooms')::int, 0),
    nullif(p_payload->>'kitchens', '')::int,
    nullif(p_payload->>'area_sqm','')::numeric, coalesce((p_payload->>'floor')::int, 0),
    v_nearby_schools, v_nearby_hospitals, v_nearby_markets,
    (p_payload->'amenities') ? 'Furnished',
    (p_payload->'amenities') ? 'Parking',
    (p_payload->'amenities') ? 'Generator',
    (p_payload->'amenities') ? 'Water Tank',
    (p_payload->'amenities') ? 'Elevator',
    (p_payload->'amenities') ? 'Security Guard',
    (p_payload->'amenities') ? 'Balcony / Terrace',
    now()
  )
  on conflict (id) do update set
    woreda = excluded.woreda, bedrooms = excluded.bedrooms, bathrooms = excluded.bathrooms,
    kitchens = excluded.kitchens,
    area_sqm = excluded.area_sqm, floor_count = excluded.floor_count,
    nearby_schools = excluded.nearby_schools, nearby_hospitals = excluded.nearby_hospitals,
    nearby_markets = excluded.nearby_markets,
    is_furnished = excluded.is_furnished, has_parking = excluded.has_parking,
    has_generator = excluded.has_generator, has_water_tank = excluded.has_water_tank,
    has_elevator = excluded.has_elevator, has_security_guard = excluded.has_security_guard,
    has_balcony_terrace = excluded.has_balcony_terrace,
    updated_at = now();

  -- Replace photos with the submitted ordered set. Scoped to media_type =
  -- 'image' so a video row uploaded via broker_request_video_upload survives
  -- unrelated listing edits.
  delete from public.listing_media where listing_id = v_id and media_type = 'image';
  for v_key in select jsonb_array_elements_text(v_imgs) loop
    insert into public.listing_media (listing_id, storage_url, upload_source, is_primary, sort_order, uploaded_by_id, media_type)
    values (v_id, v_key, 'owner_upload', v_i = 0, v_i, b, 'image');
    v_i := v_i + 1;
  end loop;

  return jsonb_build_object('id', v_id, 'status', v_status);
end $function$;

-- clear_broker_deal
CREATE OR REPLACE FUNCTION public.clear_broker_deal(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker();
begin
  perform 1 from public.listings where id = p_id and local_broker_id = b and deleted_at is null;
  if not found then raise exception 'listing_not_found' using errcode='P0002'; end if;
  perform public._set_listing_deal(p_id, null, null);
  update public.listings set updated_at = now() where id = p_id;
end $function$;

-- get_broker_listing
CREATE OR REPLACE FUNCTION public.get_broker_listing(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker(); v jsonb;
begin
  select jsonb_build_object(
    'id', l.id, 'title', l.title, 'description', l.description, 'price', l.price,
    'purpose', l.purpose, 'property_type', l.property_type,
    'status', case when l.status='draft' and l.rejection_reason is not null then 'rejected' else l.status::text end,
    'subcity_id', l.sub_city_id, 'subcity_name', sc.name, 'woreda', pm.woreda,
    'bedrooms', pm.bedrooms, 'bathrooms', pm.bathrooms, 'kitchens', pm.kitchens, 'area_sqm', pm.area_sqm,
    'floor_count', pm.floor_count,
    'nearby_schools', pm.nearby_schools, 'nearby_hospitals', pm.nearby_hospitals, 'nearby_markets', pm.nearby_markets,
    'amenities', (
      select coalesce(jsonb_agg(val), '[]'::jsonb)
      from (
        select 'Parking' as val where pm.has_parking
        union all select 'Generator' where pm.has_generator
        union all select 'Water Tank' where pm.has_water_tank
        union all select 'Elevator' where pm.has_elevator
        union all select 'Security Guard' where pm.has_security_guard
        union all select 'Balcony / Terrace' where pm.has_balcony_terrace
        union all select 'Furnished' where pm.is_furnished
      ) a
    ),
    'cover_url', (select storage_url from public.listing_media m where m.listing_id=l.id and m.media_type = 'image' order by is_primary desc, sort_order asc limit 1),
    'images', coalesce((select jsonb_agg(storage_url order by sort_order) from public.listing_media m where m.listing_id=l.id and m.media_type = 'image'), '[]'::jsonb),
    'video', (
      select jsonb_build_object('id', m.id, 'storage_url', m.storage_url, 'status', m.status::text)
      from public.listing_media m
      where m.listing_id = l.id and m.media_type = 'video' and m.status <> 'failed'
      limit 1
    ),
    'open_offers', (select count(*) from public.offers o where o.listing_id = l.id and o.status in ('submitted', 'countered')),
    'rejection_reason', l.rejection_reason, 'suspended', (l.status='closed'),
    'is_negotiable', l.is_negotiable, 'is_high_value', l.is_high_value,
    'deal_price', (select d.deal_price from public.listing_current_deals d where d.listing_id = l.id), 'deal_expires_at', (select d.deal_expires_at from public.listing_current_deals d where d.listing_id = l.id)
  ) into v
  from public.listings l
  left join public.sub_cities sc on sc.id = l.sub_city_id
  left join public.property_metadata pm on pm.id = l.id
  where l.id = p_id and l.local_broker_id = b and l.deleted_at is null;
  if v is null then raise exception 'listing_not_found' using errcode='P0002'; end if;
  return v;
end $function$;

-- list_broker_listings
CREATE OR REPLACE FUNCTION public.list_broker_listings(p_status text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker();
begin
  return (
    select coalesce(jsonb_agg(row order by row->>'created_at' desc), '[]'::jsonb) from (
      select jsonb_build_object(
        'id', l.id, 'title', l.title, 'description', l.description, 'price', l.price,
        'purpose', l.purpose, 'property_type', l.property_type,
        'status', case when l.status = 'draft' and l.rejection_reason is not null then 'rejected' else l.status::text end,
        'subcity_id', l.sub_city_id, 'subcity_name', sc.name, 'woreda', pm.woreda,
        'bedrooms', pm.bedrooms, 'bathrooms', pm.bathrooms, 'kitchens', pm.kitchens, 'area_sqm', pm.area_sqm,
        'floor_count', pm.floor_count,
        'nearby_schools', pm.nearby_schools, 'nearby_hospitals', pm.nearby_hospitals, 'nearby_markets', pm.nearby_markets,
        'amenities', (
          select coalesce(jsonb_agg(val), '[]'::jsonb)
          from (
            select 'Parking' as val where pm.has_parking
            union all select 'Generator' where pm.has_generator
            union all select 'Water Tank' where pm.has_water_tank
            union all select 'Elevator' where pm.has_elevator
            union all select 'Security Guard' where pm.has_security_guard
            union all select 'Balcony / Terrace' where pm.has_balcony_terrace
            union all select 'Furnished' where pm.is_furnished
          ) a
        ),
        'cover_url', (select storage_url from public.listing_media m where m.listing_id = l.id and m.media_type = 'image' order by is_primary desc, sort_order asc limit 1),
        'images', '[]'::jsonb,
        'open_offers', (select count(*) from public.offers o where o.listing_id = l.id and o.status in ('submitted', 'countered')),
        'rejection_reason', l.rejection_reason,
        'suspended', (l.status = 'closed'),
        'is_negotiable', l.is_negotiable,
        'is_high_value', l.is_high_value,
        'deal_price', (select d.deal_price from public.listing_current_deals d where d.listing_id = l.id), 'deal_expires_at', (select d.deal_expires_at from public.listing_current_deals d where d.listing_id = l.id),
        'created_at', l.created_at
      ) as row
      from public.listings l
      left join public.sub_cities sc on sc.id = l.sub_city_id
      left join public.property_metadata pm on pm.id = l.id
      where l.local_broker_id = b and l.deleted_at is null
        and (
          p_status is null
          or (p_status = 'rejected' and l.status = 'draft' and l.rejection_reason is not null)
          or (p_status <> 'rejected' and l.status::text = p_status)
        )
    ) q
  );
end $function$;

-- report_fall_through
CREATE OR REPLACE FUNCTION public.report_fall_through(p_offer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid           uuid := auth.uid();
  v_o             record;
  v_role          public."OfferActorRole";
  v_recipient     uuid;
  v_actor_name    text;
  b               record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;

  SELECT o.id, o.listing_id, o.status, o.backup_queued_at,
         c.profile_id AS customer_profile,
         coalesce(l.local_broker_id, l.owner_id) AS responder,
         l.is_single_unit, l.is_high_value, l.title, l.status AS listing_status
    INTO v_o
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    LEFT JOIN public.customers c ON c.id = o.customer_id
   WHERE o.id = p_offer_id
     FOR UPDATE OF o;
  IF v_o.id IS NULL THEN RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002'; END IF;

  v_role := public._offer_actor_role(public._offer_party(p_offer_id, v_uid));
  IF v_role IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001'; END IF;
  IF v_o.status IS DISTINCT FROM 'accepted' THEN RAISE EXCEPTION 'not_accepted' USING ERRCODE = 'P0001'; END IF;

  -- The offer itself always closes — a backup tenant's arrangement genuinely can
  -- collapse, and that report must be recorded either way (audit trail).
  PERFORM public._transition_offer(p_offer_id, 'fell_through', v_uid);
  UPDATE public.offers SET last_actor_role = v_role WHERE id = p_offer_id;
  INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type)
  VALUES (p_offer_id, v_uid, v_role, 'fell_through');

  -- Tier-aware reopen. B3 GUARD: only the offer that HOLDS the reserve may collapse
  -- it. A backup-queued offer is by definition not the holder; reporting its
  -- fall-through leaves the listing, the reserve and the rest of the queue alone.
  IF v_o.is_single_unit AND v_o.backup_queued_at IS NULL THEN
    IF v_o.listing_status = 'reserved' THEN
      IF public._transition_listing(v_o.listing_id, 'active', 'reserved') THEN
          PERFORM public._release_reservation(v_o.listing_id, 'fell_through');
        END IF;

      FOR b IN
        SELECT o2.id, c2.profile_id AS recipient
          FROM public.offers o2 LEFT JOIN public.customers c2 ON c2.id = o2.customer_id
         WHERE o2.listing_id = v_o.listing_id AND o2.backup_queued_at IS NOT NULL
      LOOP
        UPDATE public.offers SET backup_queued_at = NULL, updated_at = now() WHERE id = b.id;
        INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
        VALUES (b.recipient, 'reservation_lapsed',
                jsonb_build_object('offer_id', b.id, 'listing_id', v_o.listing_id),
                'Listing available again',
                'A reservation on a listing you offered on fell through — the listing is open again and your offer is active.',
                '/offers/' || b.id);
      END LOOP;

    ELSIF v_o.listing_status = 'under_offer' THEN
      -- Tier 1: reopen to active only if no other accepted offer remains.
      IF NOT EXISTS (SELECT 1 FROM public.offers
                      WHERE listing_id = v_o.listing_id AND status = 'accepted' AND id <> p_offer_id) THEN
        PERFORM public._transition_listing(v_o.listing_id, 'active', 'under_offer');
      END IF;
    END IF;
  END IF;

  -- Notify the counterparty ("not a terms rejection").
  v_recipient := CASE WHEN v_role = 'customer' THEN v_o.responder ELSE v_o.customer_profile END;
  SELECT full_name INTO v_actor_name FROM public.profiles WHERE id = v_uid;
  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  VALUES (v_recipient, 'offer_fell_through',
          jsonb_build_object('offer_id', p_offer_id, 'listing_id', v_o.listing_id),
          'Arrangement fell through',
          coalesce(v_actor_name, 'The other party')
            || ' reported the accepted offer fell through — this is not a rejection of your terms. '
            || CASE WHEN v_o.backup_queued_at IS NOT NULL
                    THEN 'This offer was a backup — the listing stays reserved for the tenant who signed first.'
                    WHEN v_o.is_high_value THEN 'Your GezaLink advisor will follow up on next steps.'
                    ELSE 'The listing is open again for new offers.' END,
          '/offers/' || p_offer_id);

  PERFORM public._notify_offer_advisor(
    p_offer_id, 'offer_fell_through_advisor', 'Accepted offer fell through',
    CASE WHEN v_o.backup_queued_at IS NOT NULL
         THEN 'A BACKUP offer on "' || coalesce(v_o.title, 'a listing')
              || '" fell through — the listing''s reserve is unaffected and still held by the signing tenant.'
         ELSE 'An accepted offer on "' || coalesce(v_o.title, 'a listing')
              || '" fell through — re-coordinate with the parties and re-market the listing.' END,
    ARRAY[v_uid, v_recipient]);

  RETURN jsonb_build_object('status', 'fell_through', 'state', 'fell_through',
                            'recipient_id', v_recipient, 'backup_queued', (v_o.backup_queued_at IS NOT NULL));
END
$function$;

