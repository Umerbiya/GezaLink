-- Appointments module fix (2026-07-23).
--
-- Replaces the lead-centric `get_my_applications` feed for the mobile appointments
-- module with a showing-centric one. The old feed iterated the caller's `leads` and
-- attached "the latest showing for this listing", which had two defects:
--   1. N leads on the same listing all resolved to the SAME showing id -> the app's
--      FlatList rendered duplicate keys and crashed ("two children with the same key").
--   2. Only the latest showing per listing was returned, so a `completed` viewing was
--      masked by any newer `scheduled`/`requested` showing on the same listing, and its
--      status never surfaced to the tenant.
--
-- An appointment IS a showing_request, so we return one row per showing_request
-- (client_id = auth.uid()). `showing_requests.id` is the primary key, guaranteeing
-- unique ids, and each row carries its own real status (including `scheduled` and
-- `in_progress`, which the old feed never distinguished).
--
-- SECURITY DEFINER, authenticated-only, scoped to the caller. Applied 2026-07-23.

create or replace function public.get_my_appointments()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;

  select coalesce(jsonb_agg(app_row order by scheduled_at desc nulls last), '[]'::jsonb)
    into v_result
  from (
    select
      s.scheduled_at,
      jsonb_build_object(
        'server_id', s.id,
        'status', s.status,
        'client_confirmed', s.client_confirmed,
        'owner_confirmed', s.owner_confirmed,
        'scheduled_at', s.scheduled_at,
        'listing_id', l.id,
        'listing_title', l.title,
        'subcity', sc.name,
        'city', c.name,
        'price', l.price,
        'purpose', l.purpose,
        'cover_image', (
          select m.storage_url from public.listing_media m
           where m.listing_id = l.id order by m.is_primary desc, m.created_at asc limit 1
        )
      ) as app_row
    from public.showing_requests s
    join public.listings l on l.id = s.listing_id
    join public.sub_cities sc on sc.id = l.sub_city_id
    join public.cities c on c.id = sc.city_id
    where s.client_id = v_uid
  ) t;

  return v_result;
end;
$$;

grant execute on function public.get_my_appointments() to authenticated;
