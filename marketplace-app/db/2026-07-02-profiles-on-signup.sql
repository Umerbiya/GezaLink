-- A1: auto-create a public.profiles row when a Supabase auth user is created.
-- Idempotent & defensive — a profile-creation failure must never block signup.
-- Applied 2026-07-02 to shared Supabase (axsprpztosatvolqnyvm).
--
-- SECURITY DEFINER so it runs as the function owner (postgres) and can write to
-- public.profiles even though GoTrue inserts as supabase_auth_admin.

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (
    id, full_name, phone_number, role, identity_verification_status, created_at, updated_at
  ) values (
    new.id,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'full_name', ''),
      nullif(new.raw_user_meta_data ->> 'name', ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      'KirayLink User'
    ),
    coalesce(
      nullif(new.phone, ''),
      nullif(new.raw_user_meta_data ->> 'phone', ''),
      'pending:' || new.id::text
    ),
    'tenant',
    'unverified',
    now(),
    now()
  )
  on conflict (id) do nothing;

  return new;
exception
  when others then
    -- Never abort the auth signup because of profile creation.
    raise warning 'handle_new_user failed for %: %', new.id, sqlerrm;
    return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_user();

-- Backfill any existing auth users that lack a profile (safe no-op if none).
insert into public.profiles (id, full_name, phone_number, role, identity_verification_status, created_at, updated_at)
select
  u.id,
  coalesce(nullif(u.raw_user_meta_data ->> 'full_name', ''), nullif(split_part(coalesce(u.email,''),'@',1),''), 'KirayLink User'),
  coalesce(nullif(u.phone, ''), 'pending:' || u.id::text),
  'tenant',
  'unverified',
  now(),
  now()
from auth.users u
left join public.profiles p on p.id = u.id
where p.id is null
on conflict (id) do nothing;
