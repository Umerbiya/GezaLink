-- C2: server-side showings (project.md §4.3). RPCs for signed-in users to
-- request / confirm / cancel a ShowingRequest; guests stay local.
-- SECURITY DEFINER, authenticated-only; ownership enforced via client_id = auth.uid().
-- Written against the LIVE showing_requests columns (which differ from schema.prisma:
-- live has assigned_salesperson_id, no lead_id — see A6 drift notes). Applied 2026-07-02.

create or replace function public.request_showing(p_listing_id uuid, p_preferred_date date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid        uuid := auth.uid();
  v_exists     boolean;
  v_showing_id uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;

  select true into v_exists from public.listings
   where id = p_listing_id and is_public = true and status = 'active' and deleted_at is null;
  if v_exists is null then raise exception 'listing_not_found' using errcode = 'P0002'; end if;

  insert into public.showing_requests (
    listing_id, client_id, status, scheduled_at, last_client_interaction_at, created_at, updated_at
  ) values (
    p_listing_id, v_uid, 'requested', p_preferred_date::timestamptz, now(), now(), now()
  )
  returning id into v_showing_id;

  return jsonb_build_object('showing_id', v_showing_id, 'status', 'requested', 'owner_confirmed', false);
end;
$$;

create or replace function public.confirm_showing(p_showing_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_uid uuid := auth.uid(); v_rows integer;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.showing_requests
     set client_confirmed = true, last_client_interaction_at = now(), updated_at = now()
   where id = p_showing_id and client_id = v_uid;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then raise exception 'not_found' using errcode = 'P0002'; end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.cancel_showing(p_showing_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_uid uuid := auth.uid(); v_rows integer;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.showing_requests
     set status = 'cancelled', last_client_interaction_at = now(), updated_at = now()
   where id = p_showing_id and client_id = v_uid;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then raise exception 'not_found' using errcode = 'P0002'; end if;
  return jsonb_build_object('ok', true);
end;
$$;

grant execute on function public.request_showing(uuid, date) to authenticated;
grant execute on function public.confirm_showing(uuid) to authenticated;
grant execute on function public.cancel_showing(uuid) to authenticated;
