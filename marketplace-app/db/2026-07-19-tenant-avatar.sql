-- Tenant avatar / profile photo (Audit item 3, MARKETPLACE_APP_AUDIT.md).
--
-- `profiles.avatar_url` already exists — added by
-- partner-app/db/2026-07-19-broker-profile-photo.sql on the shared `profiles`
-- table (idempotent `add column if not exists`, so no-op if already applied).
-- Mobile tenant RLS on `profiles` is portal-owned and not guaranteed to allow a
-- self-row read/write from the client, so — matching every other mobile-owned
-- interaction in this app (request_showing, get_my_applications, etc.) — expose a
-- small SECURITY DEFINER RPC pair scoped to auth.uid().
--
-- Storage: the existing `mobile_owner_upload_listing_media` policy
-- (2026-07-06-fix-listing-photo-upload.sql) only allows the 'listings' folder.
-- Avatars need their own folder, scoped to the uploading user's own subfolder.

alter table public.profiles add column if not exists avatar_url text;

create or replace function public.get_my_avatar_url()
returns text
language sql
security definer
set search_path = public
as $$
  select avatar_url from public.profiles where id = auth.uid();
$$;
grant execute on function public.get_my_avatar_url() to authenticated;

create or replace function public.update_my_avatar(p_avatar_url text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.profiles set avatar_url = p_avatar_url, updated_at = now() where id = auth.uid();
  return jsonb_build_object('ok', true);
end;
$$;
grant execute on function public.update_my_avatar(text) to authenticated;

-- Self-owned avatar folder: media/avatars/{auth.uid()}/...
drop policy if exists "mobile_user_upload_avatar" on storage.objects;
create policy "mobile_user_upload_avatar"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = 'avatars'
    and (storage.foldername(name))[2] = auth.uid()::text
  );

drop policy if exists "mobile_user_update_avatar" on storage.objects;
create policy "mobile_user_update_avatar"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = 'avatars'
    and (storage.foldername(name))[2] = auth.uid()::text
  )
  with check (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = 'avatars'
    and (storage.foldername(name))[2] = auth.uid()::text
  );

drop policy if exists "mobile_user_delete_avatar" on storage.objects;
create policy "mobile_user_delete_avatar"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = 'avatars'
    and (storage.foldername(name))[2] = auth.uid()::text
  );
