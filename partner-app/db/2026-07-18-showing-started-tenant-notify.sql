-- ============================================================================
-- Showing-started tenant notification (partner-app §10.1 gap-fill).
--
-- When the representative starts a showing via start_broker_showing, the tenant
-- now receives an in-app notification ("Your rep has arrived — show them your
-- code"). SMS + Expo push are fired from the notify-showing-started Edge
-- Function called by the partner-app immediately after this RPC succeeds.
--
-- Also adds showing_started to notification_logs for the portal audit trail.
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
begin
  select sr.id, sr.status, sr.started_at, sr.start_lat
    into v_sr
    from public.showing_requests sr
   where sr.id = p_showing_id
     and (sr.assigned_rep_id = b or sr.assigned_broker_id = b);

  if v_sr.id is null then raise exception 'showing_not_found' using errcode = 'P0002'; end if;
  if v_sr.status in ('completed','cancelled') then
    raise exception 'already_finished' using errcode = 'P0001';
  end if;
  -- Idempotent: second tap returns the first recorded start (GPS + time are evidence).
  if v_sr.status = 'in_progress' then
    return jsonb_build_object('started_at', v_sr.started_at, 'located', (v_sr.start_lat is not null));
  end if;

  v_started := now();

  -- Advance status and capture client / code for notifications.
  update public.showing_requests
     set status     = 'in_progress',
         started_at = v_started,
         start_lat  = p_lat,
         start_lng  = p_lng,
         updated_at = now()
   where id = p_showing_id
   returning client_id, verification_code into v_client, v_code;

  -- Listing title for notification copy.
  select l.title into v_title
    from public.listings l
    join public.showing_requests sr on sr.listing_id = l.id
   where sr.id = p_showing_id;

  -- Audit log (unchanged behaviour).
  insert into public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
  values (
    'showing_started', 'showing_request', p_showing_id, b,
    jsonb_build_object('status','in_progress','started_at',v_started,'lat',p_lat,'lng',p_lng)
  );

  -- In-app notification to tenant: visible in marketplace-app notification centre.
  -- SMS + Expo push are handled by the notify-showing-started Edge Function.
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

  return jsonb_build_object('started_at', v_started, 'located', (p_lat is not null));
end $$;
grant execute on function public.start_broker_showing(uuid, numeric, numeric) to authenticated;

commit;
