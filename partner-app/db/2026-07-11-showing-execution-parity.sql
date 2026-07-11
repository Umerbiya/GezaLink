-- ============================================================================
-- Stage 7 Showing execution — bring the mobile broker RPCs to parity with the
-- portal field flow (packages/api/src/subcity-field.ts). Fixes:
--   • start:   guard against re-opening a finished showing; idempotent if already
--              started; write a showing_started audit row.
--   • verify:  require the showing to be in_progress (started first); idempotent
--              on re-verify; write a showing_verified audit row.
--   • complete: require in_progress; store the note in tenant_note (NOT bypass_note);
--              free the calendar slot on owner_cancelled; write a showing_completed
--              audit row; notify the city's Call Center on non-closing outcomes.
--
-- Idempotent (create or replace). Apply to the Supabase project.
-- ============================================================================

create or replace function public.start_broker_showing(p_showing_id uuid, p_lat numeric, p_lng numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b uuid := public._require_broker();
  v_sr record;
  v_started timestamptz;
begin
  select id, status, started_at, start_lat into v_sr
    from public.showing_requests
   where id = p_showing_id and assigned_broker_id = b;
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
  b uuid := public._require_broker();
  v_sr record;
begin
  select id, status, verification_code, code_verified_at into v_sr
    from public.showing_requests
   where id = p_showing_id and assigned_broker_id = b;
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
  b uuid := public._require_broker();
  v_sr record;
  v_final text;
begin
  if p_outcome not in ('interested','not_interested','needs_follow_up','owner_cancelled','tenant_did_not_attend') then
    raise exception 'invalid_input' using errcode='P0001';
  end if;
  select * into v_sr from public.showing_requests where id = p_showing_id and assigned_broker_id = b;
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
