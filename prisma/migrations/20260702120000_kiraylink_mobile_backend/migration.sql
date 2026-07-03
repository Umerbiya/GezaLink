-- KirayLink mobile backend — consolidated, idempotent schema objects.
-- These were hand-applied to the shared Supabase DB on 2026-07-02 while building the
-- mobile app (originals: marketplace-app/db/*.sql). Folded here so Prisma tracks them.
--
-- Because they are already deployed, mark this migration applied WITHOUT re-running:
--     prisma migrate resolve --applied 20260702120000_kiraylink_mobile_backend
-- (It is also safe to actually run — every statement is idempotent.)
--
-- Seed/demo DATA (sample listings, coords, subcity phone) is intentionally NOT here;
-- it lives in marketplace-app/db/2026-07-02-listings-public-read-and-seed.sql.

-- ── A1: auto-create a profiles row on signup ────────────────────────────────
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (
    id, full_name, phone_number, role, identity_verification_status, created_at, updated_at
  ) values (
    new.id,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'full_name', ''),
      nullif(new.raw_user_meta_data ->> 'name', ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      'KirayLink User'
    ),
    coalesce(nullif(new.phone, ''), nullif(new.raw_user_meta_data ->> 'phone', ''), 'pending:' || new.id::text),
    'tenant', 'unverified', now(), now()
  )
  on conflict (id) do nothing;
  return new;
exception when others then
  raise warning 'handle_new_user failed for %: %', new.id, sqlerrm;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users for each row execute function public.handle_new_user();

-- ── User-owned tables: saved searches + favorites RLS ───────────────────────
create table if not exists public.saved_searches (
  id               uuid primary key default gen_random_uuid(),
  profile_id       uuid not null,
  name             text not null,
  filters          jsonb not null,
  last_notified_at timestamptz,
  created_at       timestamptz not null default now()
);
create index if not exists saved_searches_profile_id_idx on public.saved_searches (profile_id);

alter table public.saved_searches enable row level security;
alter table public.user_favorites enable row level security;

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.saved_searches to authenticated;
grant select, insert, delete on public.user_favorites to authenticated;

drop policy if exists "own saved searches" on public.saved_searches;
create policy "own saved searches" on public.saved_searches
  for all to authenticated using (profile_id = auth.uid()) with check (profile_id = auth.uid());

drop policy if exists "own favorites" on public.user_favorites;
create policy "own favorites" on public.user_favorites
  for all to authenticated using (profile_id = auth.uid()) with check (profile_id = auth.uid());

-- ── A5: anon PII lockdown on profiles ───────────────────────────────────────
revoke select on public.profiles from anon;
grant select (id, full_name, role, identity_verification_status, created_at, updated_at)
  on public.profiles to anon;

-- ── Public read-only listings views (owner_phone gated below the anti-leak threshold) ──
create or replace view public.mobile_listings as
select
  l.id, l.title, l.description, l.price, l.property_type, l.purpose,
  l.is_boosted, l.is_demoted, l.listing_tier, l.ownership_verification_status,
  l.lat, l.lng, l.activated_at, l.last_renewed_at, l.created_at,
  sc.name as subcity_name, c.name as city_name,
  pm.bedrooms, pm.bathrooms, pm.area_sqm,
  pm.has_parking, pm.has_generator, pm.has_water_tank, pm.has_elevator,
  pm.has_security_guard, pm.has_balcony_terrace, pm.is_furnished,
  o.full_name as owner_name,
  case when l.price < 40000 then o.phone_number else null end as owner_phone
from public.listings l
join public.sub_cities sc on sc.id = l.sub_city_id
join public.cities c on c.id = sc.city_id
left join public.property_metadata pm on pm.id = l.id
left join public.profiles o on o.id = l.owner_id
where l.is_public = true and l.status = 'active' and l.deleted_at is null;

create or replace view public.mobile_listing_media as
select lm.listing_id, lm.storage_url, lm.is_primary
from public.listing_media lm
join public.listings l on l.id = lm.listing_id
where l.is_public = true and l.status = 'active' and l.deleted_at is null;

grant select on public.mobile_listings to anon, authenticated;
grant select on public.mobile_listing_media to anon, authenticated;

-- ── A3: lead velocity log ───────────────────────────────────────────────────
create table if not exists public.lead_submission_log (
  id         uuid primary key default gen_random_uuid(),
  ip         text,
  device_id  text,
  phone      text not null,
  listing_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists lead_log_phone_time  on public.lead_submission_log (phone, created_at);
create index if not exists lead_log_ip_time      on public.lead_submission_log (ip, created_at);
create index if not exists lead_log_device_time  on public.lead_submission_log (device_id, created_at);
alter table public.lead_submission_log enable row level security;

-- ── A2 + A3: submit_lead RPC (8-arg) ────────────────────────────────────────
drop function if exists public.submit_lead(uuid, text, text, text, text, boolean, boolean);
create or replace function public.submit_lead(
  p_listing_id uuid, p_name text, p_contact text, p_email text default null,
  p_message text default null, p_allow_direct_call boolean default false,
  p_tc_accepted boolean default false, p_device_id text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub_city uuid; v_owner_phone text; v_admin_id uuid; v_admin_phone text;
  v_lead_id uuid; v_contact text := regexp_replace(coalesce(p_contact, ''), '\s', '', 'g');
  v_ip text; v_count integer;
begin
  if p_tc_accepted is not true then raise exception 'tc_required' using errcode = 'P0001'; end if;
  if length(coalesce(p_name, '')) = 0 or length(v_contact) = 0 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  begin
    v_ip := nullif(btrim(split_part(
      coalesce((current_setting('request.headers', true))::json ->> 'x-forwarded-for', ''), ',', 1)), '');
  exception when others then v_ip := null; end;

  select count(*) into v_count from public.lead_submission_log
    where phone = v_contact and created_at > now() - interval '1 hour';
  if v_count >= 5 then raise exception 'rate_limited' using errcode = 'P0003'; end if;
  if p_device_id is not null then
    select count(*) into v_count from public.lead_submission_log
      where device_id = p_device_id and created_at > now() - interval '1 hour';
    if v_count >= 8 then raise exception 'rate_limited' using errcode = 'P0003'; end if;
  end if;
  if v_ip is not null then
    select count(*) into v_count from public.lead_submission_log
      where ip = v_ip and created_at > now() - interval '1 hour';
    if v_count >= 30 then raise exception 'rate_limited' using errcode = 'P0003'; end if;
  end if;

  select l.sub_city_id, o.phone_number into v_sub_city, v_owner_phone
    from public.listings l left join public.profiles o on o.id = l.owner_id
   where l.id = p_listing_id and l.is_public = true and l.status = 'active' and l.deleted_at is null;
  if v_sub_city is null then raise exception 'listing_not_found' using errcode = 'P0002'; end if;

  select id, subcity_phone_number into v_admin_id, v_admin_phone
    from public.subcity_admin_profiles
   where assigned_sub_city_id = v_sub_city and is_active order by created_at limit 1;
  if v_admin_id is null then
    select id, subcity_phone_number into v_admin_id, v_admin_phone
      from public.subcity_admin_profiles where is_active order by created_at limit 1;
  end if;
  if v_admin_id is null then raise exception 'no_route' using errcode = 'P0004'; end if;

  select id into v_lead_id from public.leads
   where listing_id = p_listing_id and prospect_contact = v_contact
     and created_at > now() - interval '1 hour' order by created_at desc limit 1;

  if v_lead_id is null then
    insert into public.leads (
      listing_id, prospect_name, prospect_contact, prospect_email, message,
      allow_direct_call, authenticated_prospect_id, assigned_subcity_admin_id,
      status, unlocked_at, sla_due_at, tc_accepted_at, created_at
    ) values (
      p_listing_id, p_name, v_contact, nullif(p_email, ''), coalesce(p_message, ''),
      coalesce(p_allow_direct_call, false), auth.uid(), v_admin_id,
      'unlocked', now(), now() + interval '2 hours', now(), now()
    ) returning id into v_lead_id;
  end if;

  insert into public.lead_submission_log (ip, device_id, phone, listing_id)
  values (v_ip, p_device_id, v_contact, p_listing_id);

  return jsonb_build_object(
    'lead_id', v_lead_id,
    'routing_phone', coalesce(nullif(v_admin_phone, ''), v_owner_phone),
    'routed_to', case when nullif(v_admin_phone, '') is not null then 'subcity' else 'owner' end
  );
end;
$$;

grant execute on function
  public.submit_lead(uuid, text, text, text, text, boolean, boolean, text) to anon, authenticated;

-- ── B3: historical adoption — link guest leads to the profile on sign-in ────
create or replace function public.adopt_guest_activity()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid(); v_phone_key text; v_email text; v_leads integer := 0;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select right(regexp_replace(coalesce(u.phone, ''), '\D', '', 'g'), 9), lower(nullif(u.email, ''))
    into v_phone_key, v_email from auth.users u where u.id = v_uid;
  update public.leads set authenticated_prospect_id = v_uid
   where authenticated_prospect_id is null
     and ((coalesce(v_phone_key, '') <> ''
            and right(regexp_replace(coalesce(prospect_contact, ''), '\D', '', 'g'), 9) = v_phone_key)
          or (v_email is not null and lower(prospect_email) = v_email));
  get diagnostics v_leads = row_count;
  return jsonb_build_object('linked_leads', v_leads);
end;
$$;

grant execute on function public.adopt_guest_activity() to authenticated;

-- ── C2: server-side showings (request / confirm / cancel) ───────────────────
-- Written against the LIVE showing_requests columns (assigned_salesperson_id, no lead_id).
create or replace function public.request_showing(p_listing_id uuid, p_preferred_date date)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_uid uuid := auth.uid(); v_exists boolean; v_showing_id uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select true into v_exists from public.listings
   where id = p_listing_id and is_public = true and status = 'active' and deleted_at is null;
  if v_exists is null then raise exception 'listing_not_found' using errcode = 'P0002'; end if;
  insert into public.showing_requests (
    listing_id, client_id, status, scheduled_at, last_client_interaction_at, created_at, updated_at
  ) values (p_listing_id, v_uid, 'requested', p_preferred_date::timestamptz, now(), now(), now())
  returning id into v_showing_id;
  return jsonb_build_object('showing_id', v_showing_id, 'status', 'requested', 'owner_confirmed', false);
end;
$$;

create or replace function public.confirm_showing(p_showing_id uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_uid uuid := auth.uid(); v_rows integer;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.showing_requests set client_confirmed = true, last_client_interaction_at = now(), updated_at = now()
   where id = p_showing_id and client_id = v_uid;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then raise exception 'not_found' using errcode = 'P0002'; end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.cancel_showing(p_showing_id uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_uid uuid := auth.uid(); v_rows integer;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.showing_requests set status = 'cancelled', last_client_interaction_at = now(), updated_at = now()
   where id = p_showing_id and client_id = v_uid;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then raise exception 'not_found' using errcode = 'P0002'; end if;
  return jsonb_build_object('ok', true);
end;
$$;

grant execute on function public.request_showing(uuid, date) to authenticated;
grant execute on function public.confirm_showing(uuid) to authenticated;
grant execute on function public.cancel_showing(uuid) to authenticated;

-- ── C3: read a signed-in user's applications (leads + latest showing) ────────
create or replace function public.get_my_applications()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_uid uuid := auth.uid(); v_result jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(app_row order by created_at desc), '[]'::jsonb) into v_result
  from (
    select ld.created_at, jsonb_build_object(
      'lead_id', ld.id, 'listing_id', ld.listing_id, 'listing_title', l.title,
      'subcity', sc.name, 'city', c.name, 'price', l.price, 'purpose', l.purpose,
      'cover_image', (select m.storage_url from public.listing_media m
                       where m.listing_id = l.id order by m.is_primary desc, m.created_at asc limit 1),
      'submitted_at', ld.created_at, 'allow_direct_call', ld.allow_direct_call, 'status', ld.status,
      'showing', (select jsonb_build_object('server_id', s.id, 'status', s.status,
                    'client_confirmed', s.client_confirmed, 'owner_confirmed', s.owner_confirmed,
                    'scheduled_at', s.scheduled_at)
                  from public.showing_requests s
                  where s.listing_id = ld.listing_id and s.client_id = v_uid
                  order by s.created_at desc limit 1)
    ) as app_row
    from public.leads ld
    join public.listings l on l.id = ld.listing_id
    join public.sub_cities sc on sc.id = l.sub_city_id
    join public.cities c on c.id = sc.city_id
    where ld.authenticated_prospect_id = v_uid
  ) t;
  return v_result;
end;
$$;

grant execute on function public.get_my_applications() to authenticated;

-- ── C7: mobile push tokens + notification read/mark RPCs; C6 saved-search matcher ──
create table if not exists public.device_push_tokens (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null,
  expo_token text not null unique,
  platform text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists device_push_tokens_profile_idx on public.device_push_tokens (profile_id);
alter table public.device_push_tokens enable row level security;

create or replace function public.register_push_token(p_token text, p_platform text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if coalesce(p_token, '') = '' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  insert into public.device_push_tokens (profile_id, expo_token, platform, updated_at)
  values (v_uid, p_token, p_platform, now())
  on conflict (expo_token) do update set profile_id = excluded.profile_id, platform = excluded.platform, updated_at = now();
  return jsonb_build_object('ok', true);
end; $$;

create or replace function public.get_my_notifications()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'body', body,
           'deep_link', deep_link, 'is_read', is_read, 'created_at', created_at) order by created_at desc), '[]'::jsonb)
    into v from public.in_app_notifications where recipient_id = v_uid;
  return v;
end; $$;

create or replace function public.mark_notification_read(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.in_app_notifications set is_read = true, read_at = now() where id = p_id and recipient_id = v_uid;
  return jsonb_build_object('ok', true);
end; $$;

create or replace function public.mark_all_notifications_read()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.in_app_notifications set is_read = true, read_at = now() where recipient_id = v_uid and is_read = false;
  return jsonb_build_object('ok', true);
end; $$;

grant execute on function public.register_push_token(text, text) to authenticated;
grant execute on function public.get_my_notifications() to authenticated;
grant execute on function public.mark_notification_read(uuid) to authenticated;
grant execute on function public.mark_all_notifications_read() to authenticated;

-- C6: saved-search matcher — call from a scheduled job (push-send is separate ops).
create or replace function public.notify_saved_search_matches()
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; v_count integer; v_notified integer := 0; v_types text[];
begin
  for r in select * from public.saved_searches loop
    v_types := case when jsonb_typeof(r.filters -> 'types') = 'array'
                    then array(select lower(jsonb_array_elements_text(r.filters -> 'types'))) end;
    select count(*) into v_count
    from public.listings l
    join public.sub_cities sc on sc.id = l.sub_city_id
    left join public.property_metadata pm on pm.id = l.id
    where l.is_public = true and l.status = 'active' and l.deleted_at is null
      and (r.last_notified_at is null or l.created_at > r.last_notified_at)
      and (v_types is null or array_length(v_types, 1) is null or l.property_type::text = any (v_types))
      and (r.filters ->> 'purpose' is null or l.purpose::text = (r.filters ->> 'purpose'))
      and ((r.filters ->> 'priceMin') is null or l.price >= (r.filters ->> 'priceMin')::numeric)
      and ((r.filters ->> 'priceMax') is null or l.price <= (r.filters ->> 'priceMax')::numeric)
      and ((r.filters ->> 'minBeds') is null or coalesce(pm.bedrooms, 0) >= (r.filters ->> 'minBeds')::int)
      and ((r.filters ->> 'subcity') is null or sc.name ilike '%' || (r.filters ->> 'subcity') || '%');
    if v_count > 0 then
      insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      values (r.profile_id, 'saved_search_match',
        jsonb_build_object('saved_search_id', r.id, 'match_count', v_count),
        'New matches for “' || r.name || '”',
        v_count || ' new ' || case when v_count = 1 then 'listing matches' else 'listings match' end || ' your saved search.',
        '/saved-searches');
      update public.saved_searches set last_notified_at = now() where id = r.id;
      v_notified := v_notified + 1;
    end if;
  end loop;
  return jsonb_build_object('notified', v_notified);
end; $$;
