-- Gezalink mobile: close the marketplace-app owner self-listing flow to BROKERS.
--
-- Context: broker login is now unified across partner-app and marketplace-app (same
-- phone / same Supabase Auth identity). A broker can sign into marketplace-app as a
-- plain tenant-view session. Business rule (decided): brokers create, manage, and
-- watermark listings EXCLUSIVELY in partner-app, where the two-tier commission split
-- and local_broker_id linkage live. They must NOT be able to create or attach media
-- to listings through marketplace-app's owner RPCs.
--
-- Before this migration the owner write-path RPCs did the OPPOSITE of what we want:
--   • owner_create_listing explicitly allowed role = 'local_broker'.
--   • owner_add_listing_media / owner_request_video_upload gated on ownership only.
-- Hiding the mobile UI is cosmetic; a broker session could still call these RPCs
-- directly. This migration makes the SERVER the boundary: any local_broker caller is
-- rejected with 'broker_not_allowed'.
--
-- Tenant / direct_owner self-listing is preserved unchanged (owner capability =
-- profiles.is_owner OR the legacy role 'direct_owner').
--
-- Idempotent — safe to re-run. APPLY to the shared Supabase project.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. owner_create_listing — reject brokers; keep tenant/direct_owner owner check.
--    Current 26-parameter signature with text[] nearby-facility NAME lists, per
--    2026-08-02-nearby-facility-names.sql (which superseded the earlier int-count
--    version). This is the overload the mobile client actually calls. Body is
--    otherwise identical to that migration.
-- ─────────────────────────────────────────────────────────────────────────────

-- Defensive: drop the superseded int-nearby overload if it lingers, so this file
-- leaves exactly one owner_create_listing (no ambiguous, broker-allowing overload).
drop function if exists public.owner_create_listing(
  text, text, numeric, text, text, uuid,
  int, int, numeric, boolean, boolean, boolean, boolean, boolean, boolean, boolean,
  numeric, numeric, int, text, boolean, text, int, int, int, int
);

create or replace function public.owner_create_listing(
  p_title               text,
  p_description         text,
  p_price               numeric,
  p_property_type       text,
  p_purpose             text,
  p_sub_city_id         uuid,
  p_bedrooms            int      default 0,
  p_bathrooms           int      default 0,
  p_area_sqm            numeric  default null,
  p_is_furnished        boolean  default false,
  p_has_parking         boolean  default false,
  p_has_generator       boolean  default false,
  p_has_water_tank      boolean  default false,
  p_has_elevator        boolean  default false,
  p_has_security_guard  boolean  default false,
  p_has_balcony_terrace boolean  default false,
  p_lat                 numeric  default null,
  p_lng                 numeric  default null,
  p_floor_count         int      default 0,
  p_woreda              text     default null,
  p_is_negotiable       boolean  default false,
  p_construction_status text     default 'ready_to_move',
  p_kitchens            int      default null,
  p_nearby_schools      text[]   default null,
  p_nearby_hospitals    text[]   default null,
  p_nearby_markets      text[]   default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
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
  -- Everyone else needs owner capability: is_owner (a tenant who tapped "List your
  -- property") or the legacy direct_owner role.
  if coalesce(v_is_owner, false) = false and v_role <> 'direct_owner' then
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
$$;

grant execute on function public.owner_create_listing(
  text, text, numeric, text, text, uuid,
  int, int, numeric, boolean, boolean, boolean, boolean, boolean, boolean, boolean,
  numeric, numeric, int, text, boolean, text, int, text[], text[], text[]
) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. owner_add_listing_media — reject brokers (belt-and-suspenders: the ownership
--    check already blocks them since they can no longer own a marketplace listing,
--    but the media-attach path must independently refuse a broker session).
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.owner_add_listing_media(
  p_listing_id uuid,
  p_storage_url text,
  p_is_primary boolean default false,
  p_sort_order int default 0
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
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

grant execute on function public.owner_add_listing_media(uuid, text, boolean, int) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. owner_request_video_upload — reject brokers before minting the placeholder
--    row + presign authorization (the Edge Function trusts uploaded_by_id).
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.owner_request_video_upload(
  p_listing_id uuid,
  p_content_type text,
  p_size_bytes int
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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

grant execute on function public.owner_request_video_upload(uuid, text, int) to authenticated;

commit;
