-- Gezalink mobile: listing photos, map coordinates, and paid boosting (bank transfer).
--
-- Extends the owner self-listing write-path (see 2026-07-05-owner-broker-self-listing.sql):
--   • owner_create_listing now captures lat/lng + floor/woreda/karta (schema-fit).
--   • owner_add_listing_media: attach uploaded photos (Supabase Storage `media` bucket).
--   • Boosting: admin-editable pricing + bank accounts, a bank-transfer request flow,
--     and admin approve/reject that activates the boost.
--
-- Enum TYPE names are PascalCase in this DB (Prisma): "UserRole", "PropertyType", etc.
-- Idempotent — safe to re-run. APPLY to the shared Supabase project.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. owner_create_listing — add coordinates + extra metadata (schema-fit).
-- ─────────────────────────────────────────────────────────────────────────────
drop function if exists public.owner_create_listing(
  text, text, numeric, text, text, uuid, int, int, numeric,
  boolean, boolean, boolean, boolean, boolean, boolean, boolean);
drop function if exists public.owner_create_listing(
  text, text, numeric, text, text, uuid, int, int, numeric,
  boolean, boolean, boolean, boolean, boolean, boolean, boolean,
  numeric, numeric, int, text, text);

create function public.owner_create_listing(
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
  v_role public."UserRole";
  v_id   uuid;
begin
  if auth.uid() is null then
    raise exception 'unauthenticated';
  end if;

  select role into v_role from public.profiles where id = auth.uid();
  if v_role is null or v_role not in ('direct_owner', 'local_broker') then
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

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Listing photos — Storage upload policy + attach RPC.
-- ─────────────────────────────────────────────────────────────────────────────

-- Allow signed-in users to upload into media/listings/... (public bucket already
-- serves reads via public URL). Wrapped so re-runs don't fail on existing policy.
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'mobile_owner_upload_listing_media'
  ) then
    -- Resilient: if this role can't manage storage.objects policies, keep the rest
    -- of the migration and surface a NOTICE (add the policy via the dashboard).
    begin
      create policy "mobile_owner_upload_listing_media"
        on storage.objects for insert to authenticated
        with check (bucket_id = 'media' and (storage.foldername(name))[1] = 'listings');
    exception when insufficient_privilege then
      raise notice 'STORAGE POLICY SKIPPED (insufficient privilege). Add an INSERT policy on storage.objects for authenticated where bucket_id=media and first folder=listings, via the Supabase dashboard.';
    end;
  end if;
end;
$$;

-- Attach an uploaded photo (public URL) to a listing the caller owns.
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
-- 3. Boosting — pricing + bank accounts (admin-editable).
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.boost_packages (
  id            uuid primary key default gen_random_uuid(),
  label         text not null,
  duration_days int  not null,
  price_etb     numeric(15,2) not null,
  is_active     boolean not null default true,
  sort_order    int not null default 0,
  created_at    timestamptz not null default now()
);

create table if not exists public.boost_bank_accounts (
  id             uuid primary key default gen_random_uuid(),
  bank_name      text not null,
  account_name   text not null,
  account_number text not null,
  is_active      boolean not null default true,
  sort_order     int not null default 0,
  created_at     timestamptz not null default now()
);

alter table public.boost_packages enable row level security;
alter table public.boost_bank_accounts enable row level security;
revoke all on public.boost_packages from anon, authenticated;
revoke all on public.boost_bank_accounts from anon, authenticated;

-- Default pricing tiers (edit prices/durations anytime).
insert into public.boost_packages (id, label, duration_days, price_etb, sort_order) values
  ('b0057000-0000-4000-8000-000000000007', '7 days',  7,  500,  1),
  ('b0057000-0000-4000-8000-000000000030', '30 days', 30, 1500, 2),
  ('b0057000-0000-4000-8000-000000000090', '90 days', 90, 3500, 3)
on conflict (id) do nothing;

-- Placeholder bank accounts — REPLACE account_number/account_name with real values.
insert into public.boost_bank_accounts (id, bank_name, account_name, account_number, sort_order) values
  ('ba000000-0000-4000-8000-000000000001', 'Commercial Bank of Ethiopia', 'Gezalink PLC', '1000000000000', 1),
  ('ba000000-0000-4000-8000-000000000002', 'Awash Bank',                  'Gezalink PLC', '01300000000000', 2),
  ('ba000000-0000-4000-8000-000000000003', 'Dashen Bank',                 'Gezalink PLC', '00000000000000', 3)
on conflict (id) do nothing;

-- Boost record: capture the chosen package, bank, and the reference the user sends.
alter table public.listing_boost_records
  add column if not exists package_id      uuid references public.boost_packages(id),
  add column if not exists bank_account_id uuid references public.boost_bank_accounts(id),
  add column if not exists bank_name       text,
  add column if not exists bank_reference  text,
  add column if not exists payment_channel public."PaymentChannel" default 'bank_transfer',
  add column if not exists approved_by_id  uuid,
  add column if not exists approved_at     timestamptz;

-- ── Boost RPCs ────────────────────────────────────────────────────────────────

-- Packages + bank accounts for the boost purchase screen.
create or replace function public.get_boost_options()
returns json
language sql
security definer
set search_path = public
as $$
  select json_build_object(
    'packages', (
      select coalesce(
        json_agg(
          json_build_object(
            'id', id, 'label', label,
            'duration_days', duration_days, 'price_etb', price_etb::text
          ) order by sort_order
        ), '[]'::json)
      from public.boost_packages where is_active
    ),
    'banks', (
      select coalesce(
        json_agg(
          json_build_object(
            'id', id, 'bank_name', bank_name,
            'account_name', account_name, 'account_number', account_number
          ) order by sort_order
        ), '[]'::json)
      from public.boost_bank_accounts where is_active
    )
  );
$$;

-- Submit a bank-transfer boost request (pending until an admin approves).
create or replace function public.request_boost(
  p_listing_id     uuid,
  p_package_id     uuid,
  p_bank_account_id uuid,
  p_bank_reference text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner    uuid;
  v_status   public."ListingStatus";
  v_price    numeric;
  v_days     int;
  v_bankname text;
  v_id       uuid;
begin
  if auth.uid() is null then
    raise exception 'unauthenticated';
  end if;
  if p_bank_reference is null or length(trim(p_bank_reference)) < 3 then
    raise exception 'invalid_reference';
  end if;

  select owner_id, status into v_owner, v_status
  from public.listings where id = p_listing_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if v_status <> 'active' then
    raise exception 'listing_not_active';
  end if;

  select price_etb, duration_days into v_price, v_days
  from public.boost_packages where id = p_package_id and is_active;
  if v_price is null then
    raise exception 'invalid_package';
  end if;

  select bank_name into v_bankname
  from public.boost_bank_accounts where id = p_bank_account_id and is_active;
  if v_bankname is null then
    raise exception 'invalid_bank';
  end if;

  -- Block a second pending/active request for the same listing.
  if exists (
    select 1 from public.listing_boost_records
    where listing_id = p_listing_id and status = 'pending'
  ) then
    raise exception 'boost_pending';
  end if;

  insert into public.listing_boost_records (
    listing_id, requested_by_id, amount, duration_days, status,
    package_id, bank_account_id, bank_name, bank_reference, payment_channel, created_at
  ) values (
    p_listing_id, auth.uid(), v_price, v_days, 'pending',
    p_package_id, p_bank_account_id, v_bankname, trim(p_bank_reference), 'bank_transfer', now()
  )
  returning id into v_id;

  return v_id;
end;
$$;

-- The caller's boost requests with listing title + package label.
create or replace function public.get_my_boost_requests()
returns json
language sql
security definer
set search_path = public
as $$
  select coalesce(json_agg(row_to_json(t) order by t.created_at desc), '[]'::json)
  from (
    select
      r.id, r.status::text as status, r.amount::text as amount, r.duration_days,
      r.bank_name, r.bank_reference, r.created_at, r.expires_at,
      l.title as listing_title, l.id as listing_id,
      pk.label as package_label
    from public.listing_boost_records r
    join public.listings l on l.id = r.listing_id
    left join public.boost_packages pk on pk.id = r.package_id
    where r.requested_by_id = auth.uid()
  ) t;
$$;

-- Admin approve: activate the boost (respects the per-subcity Featured cap).
create or replace function public.approve_boost(p_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role    public."UserRole";
  v_listing uuid;
  v_status  public."PaymentStatus";
  v_days    int;
  v_subcity uuid;
  v_cap     int;
  v_active  int;
begin
  select role into v_role from public.profiles where id = auth.uid();
  if v_role is null or v_role not in ('super_admin', 'city_admin', 'subcity_admin') then
    raise exception 'forbidden';
  end if;

  select listing_id, status, duration_days into v_listing, v_status, v_days
  from public.listing_boost_records where id = p_id;
  if v_listing is null then
    raise exception 'not_found';
  end if;
  if v_status <> 'pending' then
    raise exception 'invalid_status';
  end if;

  select sub_city_id into v_subcity from public.listings where id = v_listing;
  select boost_cap_per_subcity into v_cap from public.system_configuration where id = 'GLOBAL_SETTINGS';
  v_cap := coalesce(v_cap, 10);
  if v_cap <= 0 then
    raise exception 'boosting_disabled';
  end if;

  select count(*) into v_active
  from public.listings
  where sub_city_id = v_subcity and is_boosted = true and deleted_at is null;
  if v_active >= v_cap then
    raise exception 'subcity_boost_cap_reached';
  end if;

  update public.listing_boost_records
    set status = 'confirmed', approved_by_id = auth.uid(), approved_at = now(),
        expires_at = now() + make_interval(days => coalesce(v_days, 7))
    where id = p_id;

  update public.listings
    set is_boosted = true, boosted_at = now(), updated_at = now()
    where id = v_listing;

  return 'confirmed';
end;
$$;

-- Admin reject: mark the payment failed (leaves the listing unboosted).
create or replace function public.reject_boost(p_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public."UserRole";
begin
  select role into v_role from public.profiles where id = auth.uid();
  if v_role is null or v_role not in ('super_admin', 'city_admin', 'subcity_admin') then
    raise exception 'forbidden';
  end if;

  update public.listing_boost_records
    set status = 'failed', approved_by_id = auth.uid(), approved_at = now()
    where id = p_id and status = 'pending';

  return 'failed';
end;
$$;

grant execute on function public.get_boost_options() to authenticated;
grant execute on function public.request_boost(uuid, uuid, uuid, text) to authenticated;
grant execute on function public.get_my_boost_requests() to authenticated;
grant execute on function public.approve_boost(uuid) to authenticated;
grant execute on function public.reject_boost(uuid) to authenticated;

commit;
