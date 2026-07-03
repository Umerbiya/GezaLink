-- C3: read a signed-in user's applications from the server (project.md §2.6.7).
-- Returns their leads (authenticated_prospect_id = auth.uid()) with listing summary
-- and the latest matching showing. SECURITY DEFINER, authenticated-only. Applied 2026-07-02.

create or replace function public.get_my_applications()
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

  select coalesce(jsonb_agg(app_row order by created_at desc), '[]'::jsonb)
    into v_result
  from (
    select
      ld.created_at,
      jsonb_build_object(
        'lead_id', ld.id,
        'listing_id', ld.listing_id,
        'listing_title', l.title,
        'subcity', sc.name,
        'city', c.name,
        'price', l.price,
        'purpose', l.purpose,
        'cover_image', (
          select m.storage_url from public.listing_media m
           where m.listing_id = l.id order by m.is_primary desc, m.created_at asc limit 1
        ),
        'submitted_at', ld.created_at,
        'allow_direct_call', ld.allow_direct_call,
        'status', ld.status,
        'showing', (
          select jsonb_build_object(
            'server_id', s.id, 'status', s.status,
            'client_confirmed', s.client_confirmed, 'owner_confirmed', s.owner_confirmed,
            'scheduled_at', s.scheduled_at
          )
          from public.showing_requests s
          where s.listing_id = ld.listing_id and s.client_id = v_uid
          order by s.created_at desc limit 1
        )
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
