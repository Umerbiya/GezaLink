-- F3 security audit — run periodically (or in CI against a staging DB) to confirm the
-- anon surface stays minimal. Read-only. See A5 for the lockdown this verifies.

\echo '== objects anon can SELECT (expect: only mobile_listings, mobile_listing_media) =='
select table_name
from information_schema.role_table_grants
where grantee = 'anon' and table_schema = 'public' and privilege_type = 'SELECT'
order by table_name;

\echo '== anon-readable profiles columns (must NOT include phone_number) =='
select column_name
from information_schema.role_column_grants
where grantee = 'anon' and table_schema = 'public' and table_name = 'profiles'
order by column_name;

\echo '== phone_number readable by anon? (expect phone_leak = 0) =='
select count(*) as phone_leak
from information_schema.role_column_grants
where grantee = 'anon' and table_name = 'profiles' and column_name = 'phone_number';

\echo '== RLS enabled on user-owned tables (expect all t) =='
select relname, relrowsecurity as rls_enabled
from pg_class
where relname in ('user_favorites', 'saved_searches', 'lead_submission_log', 'device_push_tokens')
order by relname;

\echo '== per-user policies (expect own-row policies on user_favorites & saved_searches) =='
select tablename, policyname, roles
from pg_policies
where tablename in ('user_favorites', 'saved_searches')
order by tablename, policyname;
