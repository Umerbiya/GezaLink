-- Unify tenant/direct_owner: owning/listing property is a capability layered on top
-- of `tenant` (public.profiles.is_owner), not a mutually-exclusive role. Previously
-- become_owner() overwrote role 'tenant' -> 'direct_owner', permanently losing tenant
-- status; a tenant could never both browse/rent AND list a property. Schema change
-- (Profile.is_owner boolean, default false) already applied via `prisma db push`.
--
-- Rewrites the two RPCs that actually gated on role = 'direct_owner':
--   • become_owner(): sets is_owner = true instead of flipping role.
--   • owner_create_listing(): checks is_owner OR role = 'local_broker' instead of
--     role IN ('direct_owner', 'local_broker'). Uses the CURRENT 21-parameter
--     signature (lat/lng/floor/woreda/karta) from 2026-07-05-boost-and-listing-media.sql,
--     which superseded the original 16-parameter version.
--
-- owner_submit_listing, owner_delete_listing, get_my_listings, owner_add_listing_media,
-- apply_for_broker, get_broker_status all gate on ownership (owner_id = auth.uid()) or
-- on unrelated checks — verified by reading every function body; no changes needed there.
--
-- Idempotent — safe to re-run. APPLY to the shared Supabase project (axsprpztosatvolqnyvm).

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. become_owner() — grant is_owner instead of overwriting role.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.become_owner()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid;
  v_role     public."UserRole";
  v_is_owner boolean;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'unauthenticated';
  end if;

  select role, is_owner into v_role, v_is_owner from public.profiles where id = v_uid;

  -- Self-heal: no profile yet -> create one for this authenticated user, already
  -- an owner (role stays 'tenant' — owning is additive, not a distinct identity).
  if v_role is null then
    begin
      insert into public.profiles (
        id, full_name, phone_number, role, is_owner, identity_verification_status, created_at, updated_at
      )
      select
        v_uid,
        coalesce(
          nullif(u.raw_user_meta_data ->> 'full_name', ''),
          nullif(u.raw_user_meta_data ->> 'name', ''),
          nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
          'Gezalink User'
        ),
        coalesce(
          nullif(u.phone, ''),
          nullif(u.raw_user_meta_data ->> 'phone', ''),
          'pending:' || v_uid::text
        ),
        'tenant', true, 'unverified', now(), now()
      from (select * from auth.users where id = v_uid) u
      on conflict (id) do nothing;
    exception when unique_violation then
      -- Phone already taken by another profile -> fall back to a placeholder phone.
      insert into public.profiles (
        id, full_name, phone_number, role, is_owner, identity_verification_status, created_at, updated_at
      ) values (
        v_uid, 'Gezalink User', 'pending:' || v_uid::text, 'tenant', true, 'unverified', now(), now()
      )
      on conflict (id) do nothing;
    end;

    -- Covers a session whose auth.users row is gone (deleted): still give it a profile
    -- so a valid session isn't left stranded.
    if not exists (select 1 from public.profiles where id = v_uid) then
      insert into public.profiles (
        id, full_name, phone_number, role, is_owner, identity_verification_status, created_at, updated_at
      ) values (
        v_uid, 'Gezalink User', 'pending:' || v_uid::text, 'tenant', true, 'unverified', now(), now()
      )
      on conflict (id) do nothing;
    end if;

    return 'tenant';
  end if;

  -- Already an owner: idempotent no-op.
  if v_is_owner then
    return v_role::text;
  end if;

  -- Grant owner capability without touching role — a tenant keeps browsing/renting
  -- ability while gaining the ability to list. Admin/broker/staff roles are
  -- unaffected either way since this only sets a flag, never demotes.
  update public.profiles set is_owner = true, updated_at = now() where id = v_uid;
  return v_role::text;
end;
$$;

grant execute on function public.become_owner() to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. owner_create_listing() — check is_owner instead of role = 'direct_owner'.
--    Current 21-parameter signature (lat/lng/floor/woreda/karta), superseding the
--    original 16-parameter version.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.owner_create_listing(
  p_title          text,
  p_description    text,
  p_price          numeric,
  p_property_type  text,
  p_purpose        text,
  p_sub_city_id    uuid,
  p_bedrooms       int  default 0,
  p_bathrooms      int  default 0,
  p_area_sqm       numeric default null,
  p_is_furnished   boolean default false,
  p_has_parking    boolean default false,
  p_has_generator  boolean default false,
  p_has_water_tank boolean default false,
  p_has_elevator   boolean default false,
  p_has_security_guard boolean default false,
  p_has_balcony_terrace boolean default false,
  p_lat            numeric default null,
  p_lng            numeric default null,
  p_floor_count    int default 0,
  p_woreda         text default null,
  p_karta_id       text default null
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
  if v_role is null or (coalesce(v_is_owner, false) = false and v_role <> 'local_broker') then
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
    status, listing_tier, is_public, listing_source, owner_id,
    lat, lng, last_renewed_at, created_at, updated_at
  ) values (
    trim(p_title), nullif(trim(coalesce(p_description, '')), ''), p_price,
    p_property_type::public."PropertyType", p_purpose::public."ListingPurpose", p_sub_city_id,
    'draft', 'tier_1_free', false, 'owner_self_listed', auth.uid(),
    p_lat, p_lng, now(), now(), now()
  )
  returning id into v_id;

  insert into public.property_metadata (
    id, bedrooms, bathrooms, area_sqm, floor_count, is_furnished, woreda, karta_id,
    has_parking, has_generator, has_water_tank, has_elevator,
    has_security_guard, has_balcony_terrace, created_at, updated_at
  ) values (
    v_id, coalesce(p_bedrooms, 0), coalesce(p_bathrooms, 0), p_area_sqm,
    coalesce(p_floor_count, 0), coalesce(p_is_furnished, false),
    nullif(trim(coalesce(p_woreda, '')), ''), nullif(trim(coalesce(p_karta_id, '')), ''),
    coalesce(p_has_parking, false), coalesce(p_has_generator, false), coalesce(p_has_water_tank, false),
    coalesce(p_has_elevator, false), coalesce(p_has_security_guard, false),
    coalesce(p_has_balcony_terrace, false), now(), now()
  );

  return v_id;
end;
$$;

grant execute on function public.owner_create_listing(
  text, text, numeric, text, text, uuid, int, int, numeric,
  boolean, boolean, boolean, boolean, boolean, boolean, boolean,
  numeric, numeric, int, text, text) to authenticated;

commit;
