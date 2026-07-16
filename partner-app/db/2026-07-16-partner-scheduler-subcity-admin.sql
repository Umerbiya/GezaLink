-- ============================================================================
-- Partner app — open the Schedule surface to SubCity Admins as well as Premium
-- brokers. Both roles conduct field showings and own a 4-slot daily calendar
-- (calendar_slots.owner_id = their profile id; showing_requests.assigned_rep_id
-- = their profile id — set uniformly for every role by scheduling.ts).
--
-- This migration:
--   • adds _require_scheduler() / _can_reschedule() — accept local_broker AND
--     subcity_admin, keyed on the matching sub-profile row.
--   • widens get_broker_context() to resolve a subcity_admin identity.
--   • re-points the schedule + showing-execution RPCs from _require_broker()
--     to _require_scheduler(), and keys showings on assigned_rep_id (with a
--     legacy fallback to assigned_broker_id) so premium-broker behavior is
--     byte-for-byte unchanged while subcity admins are newly included.
--
-- Idempotent (create or replace). Apply to the Supabase project, then this is a
-- no-op on any later db push.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Any field operator with a personal calendar: an approved local broker OR a
-- subcity admin. Returns the profile id; raises 'not_broker' otherwise so the
-- existing client copy still applies.
create or replace function public._require_scheduler()
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  select p.id into v
    from public.profiles p
   where p.id = auth.uid()
     and (
       (p.role = 'local_broker'   and exists (select 1 from public.local_broker_profiles   lb where lb.id = p.id)) or
       (p.role = 'subcity_admin'  and exists (select 1 from public.subcity_admin_profiles sa where sa.id = p.id))
     );
  if v is null then raise exception 'not_broker' using errcode = 'P0001'; end if;
  return v;
end $$;
grant execute on function public._require_scheduler() to authenticated;

-- Reschedule authority: subcity admins always; brokers only at the premium tier.
create or replace function public._can_reschedule(p_id uuid)
returns boolean language sql security definer set search_path = public as $$
  select
    exists (select 1 from public.subcity_admin_profiles sa where sa.id = p_id)
    or coalesce((select lb.tier::text from public.local_broker_profiles lb where lb.id = p_id), '') = 'premium';
$$;
grant execute on function public._can_reschedule(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- get_broker_context — central identity/gating object. Now resolves either a
-- local broker or a subcity admin. Callable by any auth user.
-- ---------------------------------------------------------------------------
create or replace function public.get_broker_context()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v uuid := auth.uid();
  v_prof record;
  v_lb record;
  v_sa record;
  v_app record;
  v_email text;
begin
  if v is null then return null; end if;
  select * into v_prof from public.profiles where id = v;
  if v_prof is null then return jsonb_build_object('application_status', 'none'); end if;

  select email into v_email from auth.users where id = v;

  -- SubCity Admin identity — no broker application / tier; approved by definition.
  if v_prof.role = 'subcity_admin' then
    select sa.*, sc.name as subcity_name into v_sa
      from public.subcity_admin_profiles sa
      left join public.sub_cities sc on sc.id = sa.assigned_sub_city_id
     where sa.id = v;

    return jsonb_build_object(
      'profile_id', v_prof.id,
      'full_name', v_prof.full_name,
      'phone', v_prof.phone_number,
      'email', v_email,
      'role', v_prof.role,
      'tier', null,
      'subcity_id', v_sa.assigned_sub_city_id,
      'subcity_name', v_sa.subcity_name,
      'is_active', coalesce(v_sa.is_active, true) and coalesce(v_sa.assignment_status::text, 'active') <> 'revoked',
      'is_blocked', coalesce(v_sa.blocked_from_showings, false)
                    or coalesce(v_sa.assignment_status::text, 'active') = 'blocked',
      'member_since', v_prof.created_at,
      'identity_status', v_prof.identity_verification_status,
      'license_status', null,
      'application_status', 'approved',
      'application_reason', null,
      'application_reference', null
    );
  end if;

  -- Local broker identity (unchanged).
  select lb.*, sc.name as subcity_name into v_lb
    from public.local_broker_profiles lb
    left join public.sub_cities sc on sc.id = lb.primary_sub_city_id
   where lb.id = v;

  select * into v_app
    from public.broker_applications
   where applicant_id = v or phone = v_prof.phone_number
   order by created_at desc limit 1;

  return jsonb_build_object(
    'profile_id', v_prof.id,
    'full_name', v_prof.full_name,
    'phone', v_prof.phone_number,
    'email', v_email,
    'role', v_prof.role,
    'tier', v_lb.tier,
    'subcity_id', v_lb.primary_sub_city_id,
    'subcity_name', v_lb.subcity_name,
    'is_active', coalesce(v_lb.is_active, false),
    'is_blocked', coalesce(v_lb.compliance_flag, false),
    'member_since', v_prof.created_at,
    'identity_status', v_prof.identity_verification_status,
    'license_status', null,
    'application_status', coalesce(
      v_app.status,
      case when v_lb.id is not null then 'approved' else 'none' end
    ),
    'application_reason', v_app.rejection_reason,
    'application_reference', case
      when v_app.id is not null
      then 'KL-' || to_char(v_app.created_at, 'YYYY') || '-' ||
           lpad((abs(hashtext(v_app.id::text)) % 100000)::text, 5, '0')
      else null end
  );
end $$;
grant execute on function public.get_broker_context() to authenticated;

-- ---------------------------------------------------------------------------
-- Schedule (pr-broker Part 9) — now open to subcity admins via _require_scheduler().
-- Available slots are synthesized client-side; only blocks + showings have rows.
-- ---------------------------------------------------------------------------
create or replace function public.list_broker_slots(p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b uuid := public._require_scheduler();
begin
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', cs.id, 'slot_index', public._slot_index(cs.start_at),
      'slot_type', case
        when cs.slot_type = 'showing_scheduled' and sr.status = 'completed' then 'completed'
        else cs.slot_type::text end,
      'start_at', cs.start_at, 'end_at', cs.end_at, 'note', cs.note,
      'showing_request_id', cs.showing_request_id,
      'showing_status', sr.status, 'showing_outcome', sr.outcome,
      'lead_ref', case when ld.id is not null
        then 'LD-' || to_char(ld.created_at,'YYYY') || '-' || lpad((abs(hashtext(ld.id::text)) % 100000)::text,5,'0') end,
      'listing_id', l.id, 'property_title', l.title,
      'tenant_name', coalesce(ld.prospect_name, cp.full_name),
      'tenant_phone', coalesce(ld.prospect_contact, cp.phone_number)
    )), '[]'::jsonb)
    from public.calendar_slots cs
    left join public.showing_requests sr on sr.id = cs.showing_request_id
    left join public.leads ld on ld.id = sr.lead_id
    left join public.listings l on l.id = sr.listing_id
    left join public.profiles cp on cp.id = sr.client_id
    where cs.owner_id = b
      and cs.start_at >= p_from::timestamptz
      and cs.start_at < (p_to + 1)::timestamptz
  );
end $$;
grant execute on function public.list_broker_slots(date, date) to authenticated;

create or replace function public.block_broker_slot(p_date date, p_slot_index int, p_type text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b uuid := public._require_scheduler();
  s timestamptz; e timestamptz; v_id uuid;
begin
  if p_type not in ('personal_time','company_activity') then raise exception 'invalid_input' using errcode='P0001'; end if;
  select start_at, end_at into s, e from public._slot_bounds(p_date, p_slot_index);

  if exists (
    select 1 from public.calendar_slots
     where owner_id = b and start_at = s and slot_type = 'showing_scheduled'
  ) then raise exception 'slot_taken' using errcode='P0002'; end if;

  -- Replace any existing personal/company block on the same slot.
  delete from public.calendar_slots
   where owner_id = b and start_at = s and slot_type in ('personal_time','company_activity');

  insert into public.calendar_slots (owner_id, slot_type, start_at, end_at, updated_at)
  values (b, p_type::public."CalendarSlotType", s, e, now())
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;
grant execute on function public.block_broker_slot(date, int, text) to authenticated;

create or replace function public.unblock_broker_slot(p_slot_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b uuid := public._require_scheduler();
begin
  delete from public.calendar_slots
   where id = p_slot_id and owner_id = b and slot_type in ('personal_time','company_activity');
  if not found then raise exception 'not_found' using errcode='P0002'; end if;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.unblock_broker_slot(uuid) to authenticated;

create or replace function public.reschedule_broker_showing(p_showing_id uuid, p_date date, p_slot_index int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b uuid := public._require_scheduler();
  s timestamptz; e timestamptz; v_slot uuid; v_client uuid; v_title text;
begin
  if not public._can_reschedule(b) then raise exception 'not_premium' using errcode='P0001'; end if;
  select start_at, end_at into s, e from public._slot_bounds(p_date, p_slot_index);

  -- Ownership: the showing must sit on this rep's calendar.
  select cs.id into v_slot from public.calendar_slots cs
   where cs.showing_request_id = p_showing_id and cs.owner_id = b;
  if v_slot is null then raise exception 'showing_not_found' using errcode='P0002'; end if;

  -- Target slot must be free (no block, no other showing).
  if exists (select 1 from public.calendar_slots where owner_id=b and start_at=s and id <> v_slot) then
    raise exception 'slot_taken' using errcode='P0003';
  end if;

  update public.calendar_slots set start_at = s, end_at = e, updated_at = now() where id = v_slot;
  update public.showing_requests
     set scheduled_at = s, updated_at = now(),
         bypass_note = coalesce(bypass_note,'') -- no-op guard
   where id = p_showing_id
   returning client_id into v_client;

  select l.title into v_title from public.showing_requests sr join public.listings l on l.id = sr.listing_id where sr.id = p_showing_id;

  if v_client is not null then
    insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    values (v_client, 'showing_rescheduled', jsonb_build_object('showing_id', p_showing_id),
            'Showing rescheduled',
            'Your showing for ' || coalesce(v_title,'the property') || ' has been moved to ' || to_char(s, 'Mon DD, HH24:MI') || '.',
            null);
  end if;

  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.reschedule_broker_showing(uuid, date, int) to authenticated;

-- ---------------------------------------------------------------------------
-- Showing execution (pr-broker Part 10) — keyed on assigned_rep_id (uniform
-- conductor attribution for every role) with a legacy assigned_broker_id
-- fallback, so premium brokers are unaffected and subcity admins are included.
-- ---------------------------------------------------------------------------
create or replace function public.get_broker_showing(p_showing_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b uuid := public._require_scheduler(); v jsonb;
begin
  select jsonb_build_object(
    'id', sr.id, 'status', sr.status, 'outcome', sr.outcome,
    'started_at', sr.started_at, 'code_verified', (sr.code_verified_at is not null),
    'scheduled_at', sr.scheduled_at,
    'lead_id', sr.lead_id,
    'lead_ref', case when ld.id is not null
      then 'LD-' || to_char(ld.created_at,'YYYY') || '-' || lpad((abs(hashtext(ld.id::text)) % 100000)::text,5,'0') end,
    'listing_id', l.id, 'property_title', l.title,
    'tenant_name', coalesce(ld.prospect_name, cp.full_name),
    'tenant_phone', coalesce(ld.prospect_contact, cp.phone_number)
  ) into v
  from public.showing_requests sr
  left join public.leads ld on ld.id = sr.lead_id
  left join public.listings l on l.id = sr.listing_id
  left join public.profiles cp on cp.id = sr.client_id
  where sr.id = p_showing_id and (sr.assigned_rep_id = b or sr.assigned_broker_id = b);
  if v is null then raise exception 'showing_not_found' using errcode='P0002'; end if;
  return v;
end $$;
grant execute on function public.get_broker_showing(uuid) to authenticated;

create or replace function public.start_broker_showing(p_showing_id uuid, p_lat numeric, p_lng numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b uuid := public._require_scheduler();
  v_sr record;
  v_started timestamptz;
begin
  select id, status, started_at, start_lat into v_sr
    from public.showing_requests
   where id = p_showing_id and (assigned_rep_id = b or assigned_broker_id = b);
  if v_sr.id is null then raise exception 'showing_not_found' using errcode='P0002'; end if;
  if v_sr.status in ('completed','cancelled') then
    raise exception 'already_finished' using errcode='P0001';
  end if;
  -- Idempotent: don't reset the recorded start time / GPS on a repeat tap.
  if v_sr.status = 'in_progress' then
    return jsonb_build_object('started_at', v_sr.started_at, 'located', (v_sr.start_lat is not null));
  end if;

  v_started := now();
  update public.showing_requests
     set status = 'in_progress', started_at = v_started, start_lat = p_lat, start_lng = p_lng, updated_at = now()
   where id = p_showing_id;

  insert into public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
    values ('showing_started', 'showing_request', p_showing_id, b,
      jsonb_build_object('status', 'in_progress', 'started_at', v_started, 'lat', p_lat, 'lng', p_lng));

  return jsonb_build_object('started_at', v_started, 'located', (p_lat is not null));
end $$;
grant execute on function public.start_broker_showing(uuid, numeric, numeric) to authenticated;

create or replace function public.verify_broker_showing_code(p_showing_id uuid, p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b uuid := public._require_scheduler();
  v_sr record;
begin
  select id, status, verification_code, code_verified_at into v_sr
    from public.showing_requests
   where id = p_showing_id and (assigned_rep_id = b or assigned_broker_id = b);
  if v_sr.id is null then raise exception 'showing_not_found' using errcode='P0002'; end if;
  -- Idempotent: already verified → success.
  if v_sr.code_verified_at is not null then return jsonb_build_object('verified', true); end if;
  -- Must be started before a code can be verified (Stage 7 order).
  if v_sr.status <> 'in_progress' then raise exception 'not_started' using errcode='P0001'; end if;
  if v_sr.verification_code is null then raise exception 'no_code' using errcode='P0001'; end if;
  if v_sr.verification_code <> regexp_replace(coalesce(p_code,''), '\s', '', 'g') then
    raise exception 'code_mismatch' using errcode='P0003';
  end if;

  update public.showing_requests
     set client_confirmed = true, code_verified_at = now(),
         last_client_interaction_at = now(), updated_at = now()
   where id = p_showing_id;

  insert into public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
    values ('showing_verified', 'showing_request', p_showing_id, b, jsonb_build_object('code_verified', true));

  return jsonb_build_object('verified', true);
end $$;
grant execute on function public.verify_broker_showing_code(uuid, text) to authenticated;

create or replace function public.complete_broker_showing(p_showing_id uuid, p_outcome text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b uuid := public._require_scheduler();
  v_sr record;
  v_final text;
begin
  if p_outcome not in ('interested','not_interested','needs_follow_up','owner_cancelled','tenant_did_not_attend') then
    raise exception 'invalid_input' using errcode='P0001';
  end if;
  select * into v_sr from public.showing_requests
   where id = p_showing_id and (assigned_rep_id = b or assigned_broker_id = b);
  if v_sr is null then raise exception 'showing_not_found' using errcode='P0002'; end if;
  -- Must be started before it can be completed (Stage 7 order).
  if v_sr.status <> 'in_progress' then raise exception 'not_started' using errcode='P0001'; end if;

  -- Attendance rule: a no-show is only valid when the code was never verified,
  -- and any other outcome requires a verified code.
  if p_outcome = 'tenant_did_not_attend' and v_sr.code_verified_at is not null then
    raise exception 'invalid_input' using errcode='P0001';
  end if;
  if p_outcome <> 'tenant_did_not_attend' and v_sr.code_verified_at is null then
    raise exception 'code_required' using errcode='P0003';
  end if;

  v_final := case when p_outcome = 'owner_cancelled' then 'cancelled' else 'completed' end;

  update public.showing_requests
     set status = v_final::public."ShowingStatus",
         outcome = p_outcome::public."ShowingOutcome",
         tenant_note = coalesce(p_note, tenant_note),
         updated_at = now()
   where id = p_showing_id;

  -- Lead transitions.
  if v_sr.lead_id is not null then
    update public.leads set status = case p_outcome
        when 'interested' then 'negotiating'
        when 'not_interested' then 'archived'
        else status end
      where id = v_sr.lead_id;
  end if;

  -- Owner cancellation → free the booked calendar slot + flag the listing for an
  -- availability re-check.
  if p_outcome = 'owner_cancelled' then
    delete from public.calendar_slots where showing_request_id = p_showing_id;
    update public.listings set last_verified_at = null where id = v_sr.listing_id;
  end if;

  insert into public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
    values ('showing_completed', 'showing_request', p_showing_id, b,
      jsonb_build_object('status', v_sr.status),
      jsonb_build_object('status', v_final, 'outcome', p_outcome),
      p_note);

  -- Notify the city's Call Center to re-engage on non-closing outcomes.
  if p_outcome in ('not_interested','needs_follow_up','owner_cancelled','tenant_did_not_attend')
     and v_sr.city_id is not null then
    insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    select cca.profile_id, 'showing_outcome', jsonb_build_object('showing_id', p_showing_id),
      'Showing outcome recorded',
      'A showing was marked "' || replace(p_outcome, '_', ' ') || '". Re-engagement may be needed.',
      '/dashboard/call-center'
    from public.call_center_assignments cca
    where cca.city_id = v_sr.city_id;
  end if;

  return jsonb_build_object('ok', true, 'outcome', p_outcome);
end $$;
grant execute on function public.complete_broker_showing(uuid, text, text) to authenticated;

commit;
