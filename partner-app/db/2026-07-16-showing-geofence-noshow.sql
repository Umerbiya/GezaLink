-- ============================================================================
-- Stage 7 hardening (pr.md §7.1, §7.3):
--   • Start Showing soft geofence — compare the start GPS to the listing and
--     flag showing_requests.is_suspicious_location when it is missing or beyond
--     ~300m. The showing still starts; the flag surfaces for Finance / audit.
--   • No-show now requires a reason (tenant_did_not_attend must carry a note).
--
-- Rebuilds start_broker_showing / complete_broker_showing on top of the
-- _require_scheduler() versions (2026-07-16-partner-scheduler-subcity-admin.sql),
-- so SubCity-Admin support is preserved. Idempotent — apply to the Supabase
-- project; a later db push is then a no-op.
-- ============================================================================

begin;

-- Prisma-owned column; added here idempotently (matches schema.prisma).
alter table public.showing_requests
  add column if not exists is_suspicious_location boolean not null default false;

-- ---------------------------------------------------------------------------
-- Start Showing + soft geofence.
-- ---------------------------------------------------------------------------
create or replace function public.start_broker_showing(p_showing_id uuid, p_lat numeric, p_lng numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b uuid := public._require_scheduler();
  v_sr record;
  v_dist numeric := null;
  v_suspicious boolean := true;  -- default: unverifiable location is suspicious
  v_started timestamptz;
begin
  select sr.id, sr.status, sr.started_at, sr.start_lat, l.lat as list_lat, l.lng as list_lng
    into v_sr
    from public.showing_requests sr
    join public.listings l on l.id = sr.listing_id
   where sr.id = p_showing_id and (sr.assigned_rep_id = b or sr.assigned_broker_id = b);
  if v_sr.id is null then raise exception 'showing_not_found' using errcode='P0002'; end if;
  if v_sr.status in ('completed','cancelled') then
    raise exception 'already_finished' using errcode='P0001';
  end if;
  -- Idempotent: don't reset the recorded start time / GPS / flag on a repeat tap.
  if v_sr.status = 'in_progress' then
    return jsonb_build_object('started_at', v_sr.started_at, 'located', (v_sr.start_lat is not null));
  end if;

  -- Soft geofence (~300m). Missing GPS or missing listing coords → stays flagged.
  if p_lat is not null and p_lng is not null and v_sr.list_lat is not null and v_sr.list_lng is not null then
    v_dist := 2 * 6371000 * asin(sqrt(
      power(sin(radians(v_sr.list_lat - p_lat) / 2), 2) +
      cos(radians(p_lat)) * cos(radians(v_sr.list_lat)) *
      power(sin(radians(v_sr.list_lng - p_lng) / 2), 2)
    ));
    v_suspicious := v_dist > 300;
  end if;

  v_started := now();
  update public.showing_requests
     set status = 'in_progress', started_at = v_started, start_lat = p_lat, start_lng = p_lng,
         is_suspicious_location = v_suspicious, updated_at = now()
   where id = p_showing_id;

  insert into public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
    values ('showing_started', 'showing_request', p_showing_id, b,
      jsonb_build_object('status', 'in_progress', 'started_at', v_started, 'lat', p_lat, 'lng', p_lng,
        'distance_m', round(v_dist), 'location_verified', not v_suspicious));

  return jsonb_build_object('started_at', v_started, 'located', (p_lat is not null), 'location_verified', not v_suspicious);
end $$;
grant execute on function public.start_broker_showing(uuid, numeric, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- Complete Showing — no-show now requires a reason.
-- ---------------------------------------------------------------------------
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
  if v_sr.status <> 'in_progress' then raise exception 'not_started' using errcode='P0001'; end if;

  -- Attendance rule: a no-show is only valid when the code was never verified,
  -- any other outcome requires a verified code, and a no-show needs a reason.
  if p_outcome = 'tenant_did_not_attend' and v_sr.code_verified_at is not null then
    raise exception 'invalid_input' using errcode='P0001';
  end if;
  if p_outcome <> 'tenant_did_not_attend' and v_sr.code_verified_at is null then
    raise exception 'code_required' using errcode='P0003';
  end if;
  if p_outcome = 'tenant_did_not_attend' and coalesce(btrim(p_note), '') = '' then
    raise exception 'reason_required' using errcode='P0003';
  end if;

  v_final := case when p_outcome = 'owner_cancelled' then 'cancelled' else 'completed' end;

  update public.showing_requests
     set status = v_final::public."ShowingStatus",
         outcome = p_outcome::public."ShowingOutcome",
         tenant_note = coalesce(p_note, tenant_note),
         updated_at = now()
   where id = p_showing_id;

  if v_sr.lead_id is not null then
    update public.leads set status = case p_outcome
        when 'interested' then 'negotiating'
        when 'not_interested' then 'archived'
        else status end
      where id = v_sr.lead_id;
  end if;

  if p_outcome = 'owner_cancelled' then
    delete from public.calendar_slots where showing_request_id = p_showing_id;
    update public.listings set last_verified_at = null where id = v_sr.listing_id;
  end if;

  insert into public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
    values ('showing_completed', 'showing_request', p_showing_id, b,
      jsonb_build_object('status', v_sr.status),
      jsonb_build_object('status', v_final, 'outcome', p_outcome),
      p_note);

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
