-- A2: server-side lead submission (project.md §2.6.1-2.6.4, §6.2).
-- SECURITY DEFINER RPC callable by anon + authenticated. Resolves the routing
-- SubCity Admin, enforces per-contact velocity limits, dedupes recent duplicates,
-- inserts the Lead, and returns the SubCity routing phone.
-- Applied 2026-07-02 to shared Supabase (axsprpztosatvolqnyvm).

-- Give the (only) existing SubCity Admin a routing number so reveals are demoable.
update public.subcity_admin_profiles
   set subcity_phone_number = '251911439955'
 where subcity_phone_number is null;

create or replace function public.submit_lead(
  p_listing_id uuid,
  p_name text,
  p_contact text,
  p_email text default null,
  p_message text default null,
  p_allow_direct_call boolean default false,
  p_tc_accepted boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub_city   uuid;
  v_owner_phone text;
  v_admin_id   uuid;
  v_admin_phone text;
  v_lead_id    uuid;
  v_recent     integer;
  v_contact    text := regexp_replace(coalesce(p_contact, ''), '\s', '', 'g');
begin
  if p_tc_accepted is not true then
    raise exception 'tc_required' using errcode = 'P0001';
  end if;
  if length(coalesce(p_name, '')) = 0 or length(v_contact) = 0 then
    raise exception 'invalid_input' using errcode = 'P0001';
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

  -- Anti-spam velocity: max 5 leads per contact per hour (§6.2).
  select count(*) into v_recent
    from public.leads
   where prospect_contact = v_contact
     and created_at > now() - interval '1 hour';
  if v_recent >= 5 then
    raise exception 'rate_limited' using errcode = 'P0003';
  end if;

  -- Route to the sub-city's admin, else any active admin.
  select id, subcity_phone_number into v_admin_id, v_admin_phone
    from public.subcity_admin_profiles
   where assigned_sub_city_id = v_sub_city and is_active
   order by created_at limit 1;
  if v_admin_id is null then
    select id, subcity_phone_number into v_admin_id, v_admin_phone
      from public.subcity_admin_profiles
     where is_active order by created_at limit 1;
  end if;
  if v_admin_id is null then
    raise exception 'no_route' using errcode = 'P0004';
  end if;

  -- Dedupe: reuse a recent lead for the same listing + contact.
  select id into v_lead_id
    from public.leads
   where listing_id = p_listing_id
     and prospect_contact = v_contact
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

  return jsonb_build_object(
    'lead_id', v_lead_id,
    'routing_phone', coalesce(nullif(v_admin_phone, ''), v_owner_phone),
    'routed_to', case when nullif(v_admin_phone, '') is not null then 'subcity' else 'owner' end
  );
end;
$$;

grant execute on function
  public.submit_lead(uuid, text, text, text, text, boolean, boolean)
  to anon, authenticated;
