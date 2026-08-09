-- Broker listing form parity with marketplace-app's owner self-listing form:
-- kitchens count, nearby schools/hospitals/markets (name lists), and the
-- limited-time price-drop "deal" (deal_price / deal_expires_at).
--
-- These columns already exist on the shared `listings` / `property_metadata`
-- tables (added by marketplace-app's 2026-08-01-listing-kitchens-nearby.sql,
-- 2026-08-02-nearby-facility-names.sql, 2026-08-06-listing-deals.sql) — this
-- file only re-declares them with `if not exists` guards (idempotent, no-op
-- if already applied) and extends the BROKER-facing RPCs to read/write them.
-- Brokers never call the owner_* RPCs (see marketplace-app's
-- 2026-08-06-restrict-broker-owner-listing.sql), so those columns were never
-- reachable from partner-app until now.
--
-- Supersedes the upsert_broker_listing / list_broker_listings / get_broker_listing
-- versions in 2026-07-24-listing-video-upload.sql (kept: the media_type='image'
-- scoping fix and the `video` field on get_broker_listing).
--
-- Idempotent — safe to re-run. APPLY to the shared Supabase project.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Columns (idempotent; no-op if marketplace-app's migrations already ran).
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.property_metadata
  add column if not exists kitchens int,
  add column if not exists nearby_schools text[],
  add column if not exists nearby_hospitals text[],
  add column if not exists nearby_markets text[];

alter table public.listings
  add column if not exists deal_price numeric,
  add column if not exists deal_expires_at timestamptz,
  add column if not exists deal_started_at timestamptz;

do $$ begin
  alter table public.listings
    add constraint listings_deal_price_below_asking
    check (deal_price is null or deal_price < price);
exception when duplicate_object then null; end $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. upsert_broker_listing — append kitchens, nearby_*, deal_price/deal_expires_at.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.upsert_broker_listing(p_id uuid, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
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
  v_prev_deal_price numeric;
  v_prev_deal_expiry timestamptz;
  v_deal_started_at timestamptz;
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
    v_deal_started_at := case when v_deal_price is not null then now() else null end;

    insert into public.listings (
      title, description, price, is_negotiable, property_type, purpose, sub_city_id, listing_source,
      owner_id, local_broker_id, status, is_public, activated_at, updated_at, rejection_reason,
      lat, lng, deal_price, deal_expires_at, deal_started_at
    ) values (
      p_payload->>'title', nullif(p_payload->>'description', ''),
      v_price, coalesce((p_payload->>'is_negotiable')::boolean, false), (p_payload->>'property_type')::public."PropertyType",
      (p_payload->>'purpose')::public."ListingPurpose", (p_payload->>'subcity_id')::uuid, v_source::public."ListingSource",
      b, b, v_status::public."ListingStatus", v_public,
      case when v_public then now() else null end, now(), null,
      nullif(p_payload->>'lat', '')::numeric, nullif(p_payload->>'lng', '')::numeric,
      v_deal_price, v_deal_expires_at, v_deal_started_at
    ) returning id into v_id;
  else
    select deal_price, deal_expires_at into v_prev_deal_price, v_prev_deal_expiry
    from public.listings where id = v_id and local_broker_id = b and deleted_at is null;

    -- Reset the deal clock only when the deal is newly set or its terms changed;
    -- an unchanged deal keeps its original deal_started_at.
    v_deal_started_at := case
      when v_deal_price is null then null
      when v_prev_deal_price is distinct from v_deal_price
        or v_prev_deal_expiry is distinct from v_deal_expires_at then now()
      else (select deal_started_at from public.listings where id = v_id)
    end;

    update public.listings set
      title = p_payload->>'title',
      description = nullif(p_payload->>'description', ''),
      price = v_price,
      is_negotiable = coalesce((p_payload->>'is_negotiable')::boolean, false),
      property_type = (p_payload->>'property_type')::public."PropertyType",
      purpose = (p_payload->>'purpose')::public."ListingPurpose",
      sub_city_id = (p_payload->>'subcity_id')::uuid,
      status = v_status::public."ListingStatus",
      is_public = v_public,
      lat = nullif(p_payload->>'lat', '')::numeric,
      lng = nullif(p_payload->>'lng', '')::numeric,
      deal_price = v_deal_price,
      deal_expires_at = v_deal_expires_at,
      deal_started_at = v_deal_started_at,
      -- Keep prior rejection_reason so the SubCity review screen can show a
      -- "Resubmission" badge with context; it is cleared on approval.
      activated_at = case when v_public and activated_at is null then now() else activated_at end,
      updated_at = now()
    where id = v_id and local_broker_id = b and deleted_at is null;
    if not found then raise exception 'listing_not_found' using errcode='P0002'; end if;
  end if;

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
end $$;
grant execute on function public.upsert_broker_listing(uuid, jsonb) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. list_broker_listings / get_broker_listing — surface the new fields.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.list_broker_listings(p_status text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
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
        'active_leads', (select count(*) from public.leads ld where ld.listing_id = l.id and ld.status not in ('archived','converted')),
        'rejection_reason', l.rejection_reason,
        'suspended', (l.status = 'closed'),
        'is_negotiable', l.is_negotiable,
        'is_high_value', l.is_high_value,
        'deal_price', l.deal_price, 'deal_expires_at', l.deal_expires_at,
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
end $$;
grant execute on function public.list_broker_listings(text) to authenticated;

create or replace function public.get_broker_listing(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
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
    'active_leads', (select count(*) from public.leads ld where ld.listing_id=l.id and ld.status not in ('archived','converted')),
    'rejection_reason', l.rejection_reason, 'suspended', (l.status='closed'),
    'is_negotiable', l.is_negotiable, 'is_high_value', l.is_high_value,
    'deal_price', l.deal_price, 'deal_expires_at', l.deal_expires_at
  ) into v
  from public.listings l
  left join public.sub_cities sc on sc.id = l.sub_city_id
  left join public.property_metadata pm on pm.id = l.id
  where l.id = p_id and l.local_broker_id = b and l.deleted_at is null;
  if v is null then raise exception 'listing_not_found' using errcode='P0002'; end if;
  return v;
end $$;
grant execute on function public.get_broker_listing(uuid) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. clear_broker_deal — one-tap "End deal now" (mirrors owner_clear_deal).
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.clear_broker_deal(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare b uuid := public._require_broker();
begin
  update public.listings
    set deal_price = null, deal_expires_at = null, deal_started_at = null, updated_at = now()
    where id = p_id and local_broker_id = b and deleted_at is null;
  if not found then raise exception 'listing_not_found' using errcode='P0002'; end if;
end $$;
grant execute on function public.clear_broker_deal(uuid) to authenticated;

commit;
