-- Gezalink mobile: owner listing management — renew, edit (→ re-review), and
-- richer "my listings" data (renewal timing) + in-app notifications.
--
-- Builds on 2026-07-05-owner-broker-self-listing.sql. Editing a LIVE listing
-- sends it back to pending_verification (admin re-approves); renewing an active
-- listing resets the 30/60-day clock and clears demotion. Each owner action
-- drops an in_app_notification for the owner (see 2026-07-02-c7-notifications.sql).
--
-- Enum TYPE names are PascalCase (Prisma). Idempotent. APPLY to the shared project.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- Small helper: insert an in-app notification (mobile notification center).
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.owner_notify_self(
  p_template text,
  p_title    text,
  p_body     text,
  p_deep_link text,
  p_payload  jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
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

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. owner_renew_listing — reset the 30/60-day clock, clear demotion.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.owner_renew_listing(p_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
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
  if v_status <> 'active' then
    raise exception 'invalid_status';
  end if;

  update public.listings
    set last_renewed_at = now(), is_demoted = false, updated_at = now()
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

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. owner_update_listing — edit fields; a LIVE listing returns to review.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.owner_update_listing(
  p_id             uuid,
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
  p_woreda         text default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner   uuid;
  v_status  public."ListingStatus";
  v_new     public."ListingStatus";
begin
  select owner_id, status into v_owner, v_status
  from public.listings where id = p_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  -- Only editable while draft / pending / active (not rented/sold/closed/expired).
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

  -- Editing a LIVE listing sends it back for admin re-approval; drafts stay
  -- drafts (submit separately), pending stays pending.
  v_new := case when v_status = 'active' then 'pending_verification'::public."ListingStatus"
                else v_status end;

  update public.listings set
    title         = trim(p_title),
    description   = nullif(trim(coalesce(p_description, '')), ''),
    price         = p_price,
    property_type = p_property_type::public."PropertyType",
    purpose       = p_purpose::public."ListingPurpose",
    sub_city_id   = p_sub_city_id,
    lat           = p_lat,
    lng           = p_lng,
    status        = v_new,
    updated_at    = now()
  where id = p_id;

  insert into public.property_metadata (
    id, bedrooms, bathrooms, area_sqm, floor_count, is_furnished, woreda,
    has_parking, has_generator, has_water_tank, has_elevator,
    has_security_guard, has_balcony_terrace, created_at, updated_at
  ) values (
    p_id, coalesce(p_bedrooms, 0), coalesce(p_bathrooms, 0), p_area_sqm,
    coalesce(p_floor_count, 0), coalesce(p_is_furnished, false),
    nullif(trim(coalesce(p_woreda, '')), ''),
    coalesce(p_has_parking, false), coalesce(p_has_generator, false), coalesce(p_has_water_tank, false),
    coalesce(p_has_elevator, false), coalesce(p_has_security_guard, false),
    coalesce(p_has_balcony_terrace, false), now(), now()
  )
  on conflict (id) do update set
    bedrooms = excluded.bedrooms, bathrooms = excluded.bathrooms, area_sqm = excluded.area_sqm,
    floor_count = excluded.floor_count, is_furnished = excluded.is_furnished, woreda = excluded.woreda,
    has_parking = excluded.has_parking, has_generator = excluded.has_generator,
    has_water_tank = excluded.has_water_tank, has_elevator = excluded.has_elevator,
    has_security_guard = excluded.has_security_guard, has_balcony_terrace = excluded.has_balcony_terrace,
    updated_at = now();

  if v_new = 'pending_verification' and v_status = 'active' then
    perform public.owner_notify_self(
      'listing_edited_review',
      'Listing under review',
      'Your edits to “' || trim(p_title) || '” were submitted. It will go live again once an admin approves.',
      '/owner',
      jsonb_build_object('listing_id', p_id)
    );
  end if;

  return v_new::text;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. owner_get_listing — full fields for the edit form (owner-scoped).
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.owner_get_listing(p_id uuid)
returns json
language sql
security definer
set search_path = public
as $$
  select row_to_json(t)
  from (
    select
      l.id, l.title, l.description, l.price::text as price,
      l.property_type::text as property_type, l.purpose::text as purpose,
      l.sub_city_id, l.status::text as status,
      l.lat::text as lat, l.lng::text as lng,
      pm.bedrooms, pm.bathrooms, pm.area_sqm::text as area_sqm, pm.floor_count, pm.woreda,
      pm.is_furnished, pm.has_parking, pm.has_generator, pm.has_water_tank,
      pm.has_elevator, pm.has_security_guard, pm.has_balcony_terrace
    from public.listings l
    left join public.property_metadata pm on pm.id = l.id
    where l.id = p_id and l.owner_id = auth.uid() and l.deleted_at is null
  ) t;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. get_my_listings — add last_renewed_at + activated_at (renewal warnings).
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.get_my_listings()
returns json
language sql
security definer
set search_path = public
as $$
  select coalesce(json_agg(row_to_json(t) order by t.created_at desc), '[]'::json)
  from (
    select
      l.id, l.title, l.price::text as price, l.purpose::text as purpose,
      l.property_type::text as property_type, l.status::text as status,
      l.is_public, l.is_boosted, l.is_demoted, l.created_at,
      l.last_renewed_at, l.activated_at,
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

grant execute on function public.owner_renew_listing(uuid) to authenticated;
grant execute on function public.owner_update_listing(
  uuid, text, text, numeric, text, text, uuid, int, int, numeric,
  boolean, boolean, boolean, boolean, boolean, boolean, boolean,
  numeric, numeric, int, text) to authenticated;
grant execute on function public.owner_get_listing(uuid) to authenticated;
grant execute on function public.get_my_listings() to authenticated;

commit;
