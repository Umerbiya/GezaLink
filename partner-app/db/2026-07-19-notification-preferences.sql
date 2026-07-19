-- ---------------------------------------------------------------------------
-- Notification preferences (pr-broker Part 11: Account → "Notification
-- Preferences"). Per-user JSON of booleans stored on the profile. A missing key
-- or null column means "enabled" — the in-app row is always written (source of
-- truth); these gate the Expo push courtesy layer.
--
--   { "push_enabled": bool, "listings": bool, "deals": bool,
--     "showings": bool, "account": bool }
-- ---------------------------------------------------------------------------

alter table public.profiles add column if not exists notification_prefs jsonb;

create or replace function public.get_notification_prefs()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v uuid := auth.uid();
  v_prefs jsonb;
begin
  if v is null then raise exception 'unauthorized'; end if;
  select notification_prefs into v_prefs from public.profiles where id = v;
  -- Defaults: everything on.
  return jsonb_build_object(
    'push_enabled', coalesce((v_prefs->>'push_enabled')::boolean, true),
    'listings',     coalesce((v_prefs->>'listings')::boolean, true),
    'deals',        coalesce((v_prefs->>'deals')::boolean, true),
    'showings',     coalesce((v_prefs->>'showings')::boolean, true),
    'account',      coalesce((v_prefs->>'account')::boolean, true)
  );
end $$;
grant execute on function public.get_notification_prefs() to authenticated;

create or replace function public.update_notification_prefs(p_prefs jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v uuid := auth.uid();
begin
  if v is null then raise exception 'unauthorized'; end if;
  update public.profiles
     set notification_prefs = coalesce(notification_prefs, '{}'::jsonb) || jsonb_build_object(
           'push_enabled', coalesce((p_prefs->>'push_enabled')::boolean, true),
           'listings',     coalesce((p_prefs->>'listings')::boolean, true),
           'deals',        coalesce((p_prefs->>'deals')::boolean, true),
           'showings',     coalesce((p_prefs->>'showings')::boolean, true),
           'account',      coalesce((p_prefs->>'account')::boolean, true)
         ),
         updated_at = now()
   where id = v;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.update_notification_prefs(jsonb) to authenticated;
