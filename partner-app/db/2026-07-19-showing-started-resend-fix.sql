-- ============================================================================
-- Fix: re-tapping "Start Showing" on an already in_progress showing skipped
-- the tenant notification entirely (in_app_notifications insert lived only in
-- the fresh-start branch). Any showing that entered in_progress before the
-- 2026-07-18 notify fix shipped is permanently stuck: the mobile UI hides the
-- Start button once in_progress, so there was no way to (re)send the code.
--
-- Now both the fresh-start and idempotent-repeat paths reach the same notify
-- block, matching the SMS/push resend behaviour already documented in
-- partner-app/src/services/showings.ts (edge function fires on every call).
-- ============================================================================

begin;

create or replace function public.start_broker_showing(p_showing_id uuid, p_lat numeric, p_lng numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b         uuid := public._require_scheduler();
  v_sr      record;
  v_started timestamptz;
  v_client  uuid;
  v_code    text;
  v_title   text;
  v_fresh   boolean := false;
  v_located boolean;
begin
  select sr.id, sr.status, sr.started_at, sr.start_lat, sr.client_id, sr.verification_code
    into v_sr
    from public.showing_requests sr
   where sr.id = p_showing_id
     and (sr.assigned_rep_id = b or sr.assigned_broker_id = b);

  if v_sr.id is null then raise exception 'showing_not_found' using errcode = 'P0002'; end if;
  if v_sr.status in ('completed','cancelled') then
    raise exception 'already_finished' using errcode = 'P0001';
  end if;

  if v_sr.status = 'in_progress' then
    -- Idempotent re-tap ("Resend code"): keep the original tamper-evidence,
    -- but still (re)notify — the tenant may never have received it before.
    v_started := v_sr.started_at;
    v_client  := v_sr.client_id;
    v_code    := v_sr.verification_code;
    v_located := v_sr.start_lat is not null;
  else
    v_fresh   := true;
    v_started := now();

    update public.showing_requests
       set status     = 'in_progress',
           started_at = v_started,
           start_lat  = p_lat,
           start_lng  = p_lng,
           updated_at = now()
     where id = p_showing_id
     returning client_id, verification_code into v_client, v_code;

    v_located := p_lat is not null;

    insert into public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
    values (
      'showing_started', 'showing_request', p_showing_id, b,
      jsonb_build_object('status','in_progress','started_at',v_started,'lat',p_lat,'lng',p_lng)
    );
  end if;

  select l.title into v_title
    from public.listings l
    join public.showing_requests sr on sr.listing_id = l.id
   where sr.id = p_showing_id;

  -- In-app notification to tenant: fires on the FIRST start and every
  -- subsequent resend tap, mirroring the SMS/push resend behaviour.
  if v_client is not null then
    insert into public.in_app_notifications
      (recipient_id, template_id, payload, title, body, deep_link)
    values (
      v_client,
      'showing_started',
      jsonb_build_object('showing_id', p_showing_id, 'code', coalesce(v_code,'')),
      'Your representative has arrived',
      'Your Gezalink representative is at "' || coalesce(v_title,'the property') || '". '
        || case
             when v_code is not null
             then 'Show them your code: ' || v_code || '.'
             else 'Have your showing code ready.'
           end,
      '/applications'
    );
  end if;

  return jsonb_build_object('started_at', v_started, 'located', v_located, 'fresh', v_fresh);
end $$;
grant execute on function public.start_broker_showing(uuid, numeric, numeric) to authenticated;

commit;
