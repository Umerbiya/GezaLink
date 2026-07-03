-- Advisor fix: enable RLS on public.profiles (Supabase Security Advisor: "RLS Disabled in Public").
--
-- Context: 20260613000005_rls_policies enabled RLS on listings/leads/payouts/etc. but NOT on
-- profiles, which is API-exposed. Until now profiles was protected only by column GRANTs (A5:
-- anon may read id, full_name, role, identity_verification_status, created_at, updated_at only).
-- This turns RLS on and adds policies that PRESERVE every existing legitimate access path, so it
-- is non-breaking for portal / public-web / mobile:
--
--   * public.fn_get_auth_user_role() is SECURITY DEFINER, so RLS on profiles does NOT break the
--     policies on listings/leads/etc. that call it.
--   * service_role bypasses RLS entirely -> server actions using the service key keep working.
--   * public.handle_new_user() (signup trigger) is SECURITY DEFINER -> profile creation keeps working.
--   * Column-level anon GRANTs (A5) still cap WHICH columns anon can read; policies cap WHICH rows.
--
-- Idempotent. Review before applying to the shared Supabase project (axsprpztosatvolqnyvm).

begin;

alter table public.profiles enable row level security;

-- Reads -------------------------------------------------------------------------------------
-- anon: unchanged surface. Column GRANTs (A5) already restrict anon to non-PII columns; this
-- just lets those grants through now that RLS is on. (Owner names for public listings, etc.)
drop policy if exists profiles_select_anon on public.profiles;
create policy profiles_select_anon on public.profiles
  for select to anon using (true);

-- authenticated: portal admin user-management and the web apps' `select('id, role')` rely on
-- reading profiles. Keep read visibility broad; tighten later if the portal narrows its queries.
drop policy if exists profiles_select_auth on public.profiles;
create policy profiles_select_auth on public.profiles
  for select to authenticated using (true);

-- Writes ------------------------------------------------------------------------------------
-- Every user may edit their own profile row.
drop policy if exists profiles_self_update on public.profiles;
create policy profiles_self_update on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- Admins manage profiles from the portal when acting as the `authenticated` role (role changes,
-- verification approvals). If your portal admin mutations run via service_role instead, this
-- policy is simply unused (service_role bypasses RLS) and harmless. fn_get_auth_user_role() is
-- SECURITY DEFINER so it can read the caller's role even under RLS.
drop policy if exists profiles_admin_write on public.profiles;
create policy profiles_admin_write on public.profiles
  for all to authenticated
  using (public.fn_get_auth_user_role() in ('super_admin','city_admin','subcity_admin'))
  with check (public.fn_get_auth_user_role() in ('super_admin','city_admin','subcity_admin'));

-- NOTE: no INSERT policy for anon/authenticated on purpose — profile rows are created only by the
-- SECURITY DEFINER signup trigger (handle_new_user) or service_role, both of which bypass RLS.

commit;

-- Verify:
--   select relrowsecurity from pg_class where oid = 'public.profiles'::regclass;   -- expect: t
--   select polname, polcmd from pg_policy where polrelid = 'public.profiles'::regclass;
