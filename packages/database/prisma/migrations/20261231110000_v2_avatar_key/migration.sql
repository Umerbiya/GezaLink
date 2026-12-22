-- dec-22 SEC-02: `update_my_avatar` stored whatever it was given, and `resolveMediaUrl` passes an absolute URL through, so a member
-- could point the avatar other people load at a server of their own. It now takes null (remove the avatar) or a key in the caller's own
-- folder, which is what `POST /v1/media/avatar/presign` mints (`avatars/<caller>/<uuid>.<ext>`). Google sign-in does not come through
-- here (nothing but this function writes `profiles.avatar_url`). Rows already stored are not rewritten.

CREATE OR REPLACE FUNCTION public.update_my_avatar(p_avatar_url text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_avatar_url is not null and p_avatar_url !~ ('^avatars/' || auth.uid()::text || '/[A-Za-z0-9_-]+\.[A-Za-z0-9]+$') then
    raise exception 'invalid_avatar_key';
  end if;
  update public.profiles set avatar_url = p_avatar_url, updated_at = now() where id = auth.uid();
  return jsonb_build_object('ok', true);
end;
$$;
