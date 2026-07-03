-- A3: lead velocity / rate limiting (project.md §6.2).
-- Adds per-phone (primary), per-device, and per-IP hourly caps to submit_lead,
-- backed by a dedicated log table (keeps the shared `leads` schema untouched).
-- Applied 2026-07-02 to shared Supabase (axsprpztosatvolqnyvm).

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

-- Only the SECURITY DEFINER RPC touches this table; deny everyone else.
alter table public.lead_submission_log enable row level security;

-- Replace the 7-arg RPC with an 8-arg version (adds p_device_id, defaulted so
-- existing callers still match via PostgREST).
drop function if exists public.submit_lead(uuid, text, text, text, text, boolean, boolean);

create or replace function public.submit_lead(
  p_listing_id uuid,
  p_name text,
  p_contact text,
  p_email text default null,
  p_message text default null,
  p_allow_direct_call boolean default false,
  p_tc_accepted boolean default false,
  p_device_id text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub_city    uuid;
  v_owner_phone text;
  v_admin_id    uuid;
  v_admin_phone text;
  v_lead_id     uuid;
  v_contact     text := regexp_replace(coalesce(p_contact, ''), '\s', '', 'g');
  v_ip          text;
  v_count       integer;
begin
  if p_tc_accepted is not true then
    raise exception 'tc_required' using errcode = 'P0001';
  end if;
  if length(coalesce(p_name, '')) = 0 or length(v_contact) = 0 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  -- Client IP from the PostgREST request GUC (null when called outside PostgREST).
  begin
    v_ip := nullif(btrim(split_part(
      coalesce((current_setting('request.headers', true))::json ->> 'x-forwarded-for', ''), ',', 1)), '');
  exception when others then
    v_ip := null;
  end;

  -- Velocity caps over the last hour.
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

  -- Listing must be publicly visible.
  select l.sub_city_id, o.phone_number
    into v_sub_city, v_owner_phone
    from public.listings l
    left join public.profiles o on o.id = l.owner_id
   where l.id = p_listing_id
     and l.is_public = true and l.status = 'active' and l.deleted_at is null;
  if v_sub_city is null then
    raise exception 'listing_not_found' using errcode = 'P0002';
  end if;

  -- Route to the sub-city's admin, else any active admin.
  select id, subcity_phone_number into v_admin_id, v_admin_phone
    from public.subcity_admin_profiles
   where assigned_sub_city_id = v_sub_city and is_active
   order by created_at limit 1;
  if v_admin_id is null then
    select id, subcity_phone_number into v_admin_id, v_admin_phone
      from public.subcity_admin_profiles where is_active order by created_at limit 1;
  end if;
  if v_admin_id is null then
    raise exception 'no_route' using errcode = 'P0004';
  end if;

  -- Dedupe: reuse a recent lead for the same listing + contact.
  select id into v_lead_id
    from public.leads
   where listing_id = p_listing_id and prospect_contact = v_contact
     and created_at > now() - interval '1 hour'
   order by created_at desc limit 1;

  if v_lead_id is null then
    insert into public.leads (
      listing_id, prospect_name, prospect_contact, prospect_email, message,
      allow_direct_call, authenticated_prospect_id, assigned_subcity_admin_id,
      status, unlocked_at, sla_due_at, tc_accepted_at, created_at
    ) values (
      p_listing_id, p_name, v_contact, nullif(p_email, ''), coalesce(p_message, ''),
      coalesce(p_allow_direct_call, false), auth.uid(), v_admin_id,
      'unlocked', now(), now() + interval '2 hours', now(), now()
    )
    returning id into v_lead_id;
  end if;

  -- Record the attempt for velocity accounting.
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
  public.submit_lead(uuid, text, text, text, text, boolean, boolean, text)
  to anon, authenticated;
