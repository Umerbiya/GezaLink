-- Broker listing lifecycle parity: renew + boost.
--
-- Context: brokers manage listings exclusively via partner-app (see
-- 2026-08-06-restrict-broker-owner-listing.sql in marketplace-app/db). That migration
-- closed the marketplace-app owner_* write RPCs to brokers, but never gave partner-app
-- its own renew/boost path — so brokers had no in-app way to reset the 30/60-day
-- renewal clock or request a Featured-placement boost on their own listings. This file
-- adds broker-scoped equivalents, following the existing `_require_broker()` +
-- `local_broker_id = b` scoping pattern (not the owner_id-based owner_* RPCs).
--
-- Boost package/bank lookups (`get_boost_options`) and the requester's own boost-request
-- history (`get_my_boost_requests`) are already generic — grant execute to `authenticated`
-- with no owner/broker distinction — so partner-app calls those directly; only the
-- listing-scoped write path (`request_boost`) needs a broker-scoped sibling.
--
-- Also extends list_broker_listings / get_broker_listing with the boost/renewal fields
-- (is_boosted, boosted_at, boost_expires_at, boost_pending, is_demoted, expires_at,
-- last_renewed_at, activated_at, created_at) needed to drive the partner-app UI.
--
-- Idempotent — safe to re-run. APPLY to the shared Supabase project.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. renew_broker_listing — reset the 30/60-day clock, clear demotion.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.renew_broker_listing(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b uuid := public._require_broker();
  v_status public."ListingStatus";
begin
  select status into v_status
  from public.listings where id = p_id and local_broker_id = b and deleted_at is null;
  if v_status is null then raise exception 'listing_not_found' using errcode = 'P0002'; end if;
  if v_status <> 'active' then raise exception 'invalid_status' using errcode = 'P0001'; end if;

  update public.listings
    set last_renewed_at = now(), is_demoted = false, updated_at = now()
    where id = p_id;

  return jsonb_build_object('id', p_id, 'renewed', true);
end $$;
grant execute on function public.renew_broker_listing(uuid) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. request_broker_boost — bank-transfer boost request (pending until an admin
--    approves via the existing approve_boost/reject_boost admin RPCs). Mirrors
--    marketplace-app's request_boost but scoped to local_broker_id instead of
--    owner_id, and gated through _require_broker() rather than a bare auth check.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.request_broker_boost(
  p_listing_id      uuid,
  p_package_id      uuid,
  p_bank_account_id uuid,
  p_bank_reference  text
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  b uuid := public._require_broker();
  v_status   public."ListingStatus";
  v_price    numeric;
  v_days     int;
  v_bankname text;
  v_id       uuid;
begin
  if p_bank_reference is null or length(trim(p_bank_reference)) < 3 then
    raise exception 'invalid_reference' using errcode = 'P0001';
  end if;

  select status into v_status
  from public.listings where id = p_listing_id and local_broker_id = b and deleted_at is null;
  if v_status is null then raise exception 'listing_not_found' using errcode = 'P0002'; end if;
  if v_status <> 'active' then raise exception 'listing_not_active' using errcode = 'P0001'; end if;

  select price_etb, duration_days into v_price, v_days
  from public.boost_packages where id = p_package_id and is_active;
  if v_price is null then raise exception 'invalid_package' using errcode = 'P0001'; end if;

  select bank_name into v_bankname
  from public.boost_bank_accounts where id = p_bank_account_id and is_active;
  if v_bankname is null then raise exception 'invalid_bank' using errcode = 'P0001'; end if;

  -- Block a second pending request for the same listing.
  if exists (
    select 1 from public.listing_boost_records
    where listing_id = p_listing_id and status = 'pending'
  ) then
    raise exception 'boost_pending' using errcode = 'P0001';
  end if;

  insert into public.listing_boost_records (
    listing_id, requested_by_id, amount, duration_days, status,
    package_id, bank_account_id, bank_name, bank_reference, payment_channel, created_at
  ) values (
    p_listing_id, b, v_price, v_days, 'pending',
    p_package_id, p_bank_account_id, v_bankname, trim(p_bank_reference), 'bank_transfer', now()
  )
  returning id into v_id;

  return v_id;
end $$;
grant execute on function public.request_broker_boost(uuid, uuid, uuid, text) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. list_broker_listings / get_broker_listing — surface renewal/boost fields.
--    Supersedes the versions in 2026-08-07-broker-listing-parity.sql (adds fields
--    only; existing selections are unchanged).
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
        'is_boosted', l.is_boosted, 'boosted_at', l.boosted_at,
        'boost_pending', exists(select 1 from public.listing_boost_records r where r.listing_id = l.id and r.status = 'pending'),
        'is_demoted', l.is_demoted, 'expires_at', l.expires_at,
        'last_renewed_at', l.last_renewed_at, 'activated_at', l.activated_at,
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
    'deal_price', l.deal_price, 'deal_expires_at', l.deal_expires_at,
    'is_boosted', l.is_boosted, 'boosted_at', l.boosted_at,
    'boost_expires_at', (
      select r.expires_at from public.listing_boost_records r
      where r.listing_id = l.id and r.status = 'confirmed'
      order by r.expires_at desc nulls last limit 1
    ),
    'boost_pending', exists(select 1 from public.listing_boost_records r where r.listing_id = l.id and r.status = 'pending'),
    'is_demoted', l.is_demoted, 'expires_at', l.expires_at,
    'last_renewed_at', l.last_renewed_at, 'activated_at', l.activated_at, 'created_at', l.created_at
  ) into v
  from public.listings l
  left join public.sub_cities sc on sc.id = l.sub_city_id
  left join public.property_metadata pm on pm.id = l.id
  where l.id = p_id and l.local_broker_id = b and l.deleted_at is null;
  if v is null then raise exception 'listing_not_found' using errcode='P0002'; end if;
  return v;
end $$;
grant execute on function public.get_broker_listing(uuid) to authenticated;

commit;
