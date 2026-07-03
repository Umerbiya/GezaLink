-- C7: mobile push tokens + in-app notification read/mark RPCs (project.md §4.6).
-- C6: saved-search match → in_app_notifications (a cron/scheduler calls notify_saved_search_matches).
-- SECURITY DEFINER, authenticated-only where auth.uid() is needed. Applied 2026-07-02.

-- Expo push tokens (distinct from the web-push `push_subscriptions` model).
create table if not exists public.device_push_tokens (
  id         uuid primary key default gen_random_uuid(),
  profile_id uuid not null,
  expo_token text not null unique,
  platform   text,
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
  on conflict (expo_token) do update
    set profile_id = excluded.profile_id, platform = excluded.platform, updated_at = now();
  return jsonb_build_object('ok', true);
end; $$;

create or replace function public.get_my_notifications()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'title', title, 'body', body, 'deep_link', deep_link,
           'is_read', is_read, 'created_at', created_at) order by created_at desc), '[]'::jsonb)
    into v from public.in_app_notifications where recipient_id = v_uid;
  return v;
end; $$;

create or replace function public.mark_notification_read(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.in_app_notifications set is_read = true, read_at = now()
   where id = p_id and recipient_id = v_uid;
  return jsonb_build_object('ok', true);
end; $$;

create or replace function public.mark_all_notifications_read()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.in_app_notifications set is_read = true, read_at = now()
   where recipient_id = v_uid and is_read = false;
  return jsonb_build_object('ok', true);
end; $$;

grant execute on function public.register_push_token(text, text) to authenticated;
grant execute on function public.get_my_notifications() to authenticated;
grant execute on function public.mark_notification_read(uuid) to authenticated;
grant execute on function public.mark_all_notifications_read() to authenticated;

-- ── C6: saved-search matcher (call from a scheduled job; push-send is separate ops) ──
-- For each saved search, finds public listings created after last_notified_at that match the
-- stored filters (types/purpose/price/beds/subcity), inserts one in_app_notification summarizing
-- the new matches, and advances last_notified_at. Returns the number of searches notified.
create or replace function public.notify_saved_search_matches()
returns jsonb language plpgsql security definer set search_path = public as $$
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
