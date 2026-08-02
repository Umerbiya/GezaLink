-- Fix: the mobile client's deleteNotification() (marketplace-app/src/services/
-- supabase/notifications-repo.ts) issued a direct `delete from in_app_notifications`
-- via PostgREST. RLS is enabled on in_app_notifications with zero policies (see
-- db/2026-07-02-c7-notifications.sql — every other operation there already goes
-- through a SECURITY DEFINER RPC), so the direct delete was always rejected with a
-- 403. The client swallowed the error and removed the row from local state
-- optimistically, so the notification looked deleted until the next refresh()
-- pulled the (never-actually-deleted) row back down from the server.
--
-- Mirrors mark_notification_read's shape: SECURITY DEFINER, scoped to auth.uid().
-- APPLY to the shared Supabase project.

begin;

create or replace function public.delete_notification(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  delete from public.in_app_notifications where id = p_id and recipient_id = v_uid;
  return jsonb_build_object('ok', true);
end; $$;

grant execute on function public.delete_notification(uuid) to authenticated;

commit;
