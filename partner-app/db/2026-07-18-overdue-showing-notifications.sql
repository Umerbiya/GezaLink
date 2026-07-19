-- ============================================================================
-- Overdue showing notifications.
--
-- When a scheduled (unstarted) showing's slot end time has passed, notify:
--   1. The assigned representative (broker / subcity admin who calls this fn).
--   2. City admin(s) for the listing's city.
--   3. Call center agents assigned to that city.
--
-- Deduplication: a single overdue notification per showing per 8-hour window,
-- so calling this on every schedule-screen focus does not spam inboxes.
--
-- Called from the partner-app whenever the representative opens today's
-- schedule and the app detects at least one slot-time has passed.
-- ============================================================================

begin;

create or replace function public.notify_overdue_showings()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b       uuid := public._require_scheduler();
  v_rec   record;
  v_count int := 0;
begin
  for v_rec in
    select
      sr.id        as showing_id,
      l.title      as listing_title,
      l.sub_city_id,
      sc.city_id
    from public.calendar_slots cs
    join public.showing_requests sr on sr.id = cs.showing_request_id
    join public.listings          l  on l.id  = sr.listing_id
    join public.sub_cities        sc on sc.id = l.sub_city_id
    where cs.owner_id = b
      and cs.slot_type = 'showing_scheduled'
      and sr.status in ('scheduled','dispatched','confirmed')  -- not yet started
      and cs.end_at < now()
      -- Rep not already notified for this showing in the last 8 h
      and not exists (
        select 1 from public.in_app_notifications n
        where n.recipient_id = b
          and n.template_id = 'showing_overdue'
          and (n.payload->>'showing_id')::uuid = sr.id
          and n.created_at > now() - interval '8 hours'
      )
  loop
    -- 1. Notify the rep.
    insert into public.in_app_notifications
      (recipient_id, template_id, payload, title, body, deep_link)
    values (
      b, 'showing_overdue',
      jsonb_build_object('showing_id', v_rec.showing_id),
      'Showing time passed',
      'Your showing for ' || coalesce(v_rec.listing_title,'the property')
        || ' was not started on time. Please reschedule or start now if the tenant is present.',
      null
    );
    v_count := v_count + 1;

    -- 2. Notify city admins for the listing's city (deduped per showing).
    insert into public.in_app_notifications
      (recipient_id, template_id, payload, title, body, deep_link)
    select
      cap.id, 'showing_overdue',
      jsonb_build_object('showing_id', v_rec.showing_id, 'rep_id', b),
      'Showing not started on time',
      'A scheduled showing for ' || coalesce(v_rec.listing_title,'a property')
        || ' was not started on time.',
      null
    from public.city_admin_profiles cap
    where cap.assigned_city_id = v_rec.city_id
      and not exists (
        select 1 from public.in_app_notifications n2
        where n2.recipient_id = cap.id
          and n2.template_id = 'showing_overdue'
          and (n2.payload->>'showing_id')::uuid = v_rec.showing_id
          and n2.created_at > now() - interval '8 hours'
      );

    -- 3. Notify call center agents assigned to this city (deduped per showing).
    insert into public.in_app_notifications
      (recipient_id, template_id, payload, title, body, deep_link)
    select
      cca.profile_id, 'showing_overdue',
      jsonb_build_object('showing_id', v_rec.showing_id, 'rep_id', b),
      'Showing not started on time',
      'A scheduled showing for ' || coalesce(v_rec.listing_title,'a property')
        || ' was not started on time.',
      null
    from public.call_center_assignments cca
    where cca.city_id = v_rec.city_id
      and not exists (
        select 1 from public.in_app_notifications n3
        where n3.recipient_id = cca.profile_id
          and n3.template_id = 'showing_overdue'
          and (n3.payload->>'showing_id')::uuid = v_rec.showing_id
          and n3.created_at > now() - interval '8 hours'
      );
  end loop;

  return jsonb_build_object('notified', v_count);
end $$;
grant execute on function public.notify_overdue_showings() to authenticated;

commit;
