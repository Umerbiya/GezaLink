-- Fix: "we couldn't find your profile" when self-listing.
--
-- become_owner() raised profile_not_found for a signed-in user with no public.profiles
-- row (account created before the on_auth_user_created trigger existed, or the profile
-- was never backfilled). Make it self-heal: create the profile for the authenticated
-- user (pulling name/phone from auth.users when present) and promote to direct_owner,
-- instead of erroring. Idempotent. Enum type name is PascalCase ("UserRole").

create or replace function public.become_owner()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid;
  v_role public."UserRole";
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'unauthenticated';
  end if;

  select role into v_role from public.profiles where id = v_uid;

  -- Self-heal: no profile yet → create one for this authenticated user as a direct_owner.
  if v_role is null then
    begin
      insert into public.profiles (
        id, full_name, phone_number, role, identity_verification_status, created_at, updated_at
      )
      select
        v_uid,
        coalesce(
          nullif(u.raw_user_meta_data ->> 'full_name', ''),
          nullif(u.raw_user_meta_data ->> 'name', ''),
          nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
          'Gezalink User'
        ),
        coalesce(
          nullif(u.phone, ''),
          nullif(u.raw_user_meta_data ->> 'phone', ''),
          'pending:' || v_uid::text
        ),
        'direct_owner', 'unverified', now(), now()
      from (select * from auth.users where id = v_uid) u
      on conflict (id) do nothing;
    exception when unique_violation then
      -- Phone already taken by another profile → fall back to a placeholder phone.
      insert into public.profiles (
        id, full_name, phone_number, role, identity_verification_status, created_at, updated_at
      ) values (
        v_uid, 'Gezalink User', 'pending:' || v_uid::text, 'direct_owner', 'unverified', now(), now()
      )
      on conflict (id) do nothing;
    end;

    -- Covers a session whose auth.users row is gone (deleted): still give it a profile
    -- so a valid session isn't left stranded.
    if not exists (select 1 from public.profiles where id = v_uid) then
      insert into public.profiles (
        id, full_name, phone_number, role, identity_verification_status, created_at, updated_at
      ) values (
        v_uid, 'Gezalink User', 'pending:' || v_uid::text, 'direct_owner', 'unverified', now(), now()
      )
      on conflict (id) do nothing;
    end if;

    return 'direct_owner';
  end if;

  -- Existing profile: only elevate a plain tenant; never downgrade an admin/broker.
  if v_role = 'tenant' then
    update public.profiles set role = 'direct_owner', updated_at = now() where id = v_uid;
    return 'direct_owner';
  end if;

  return v_role::text;
end;
$$;

grant execute on function public.become_owner() to authenticated;
