#!/usr/bin/env bash
#
# Phase 2 — the exit gate.
#
#   infra/scripts/verify-phase2.sh
#
# Exit 0 means identity has moved to Better Auth without breaking the `auth`
# compatibility shim Phase 1 built. Non-zero means read the report; do not build
# the REST API on top of it.
#
# Companion to verify-phase1.sh and deliberately narrower: Phase 1 proved the
# database carries the live SQL surface. This script proves that **replacing
# auth.users with a view over Better Auth did not change what the SQL sees.**
#
# Five sections:
#
#   A. The five Better Auth tables exist, with the right shape and id type
#   B. Authorization posture on those tables — RLS, ownership, grants
#   C. auth.users is a VIEW, and its column contract is unchanged
#   D. The three SECURITY DEFINER readers still work THROUGH it  ← the one that matters
#   E. Identity data reconciles with profiles
#
# WHY SECTION D EXISTS
#
# Same reason verify-phase1.sh has its section E, and it is the thing this phase
# could most easily get wrong. Three SECURITY DEFINER functions read auth.users on
# paths the two mobile apps depend on: adopt_guest_activity(), become_owner() and
# get_broker_context(). They run as the view's owner. If `ba_user` or the view is
# owned by a role without an RLS exemption — `ba_user` has RLS on and no policy —
# those functions read an EMPTY auth.users and raise nothing at all. Counting
# columns cannot see that. Section D builds a fixture inside a transaction, calls
# all three as `authenticated` with a JWT claim set, asserts they see the row, and
# rolls back.
#
# Every statement this script issues is inside a transaction that ends in
# ROLLBACK, so it is safe against a populated database.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"

SUPER_URL="${SELFHOST_SUPERUSER_URL:-postgres://postgres:devpassword@localhost:55433/gezalink}"

FAILED=0
pass() { printf '  \033[32mPASS\033[0m  %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m  %s\n' "$1"; FAILED=1; }
info() { printf '        %s\n' "$1"; }

local_major="$(psql --version 2>/dev/null | grep -oE '[0-9]+' | head -1 || echo 0)"
if [[ "${local_major:-0}" -ge 17 ]]; then
  run_q() { psql "$SUPER_URL" -X -A -t -q --no-psqlrc -f -; }
elif command -v docker >/dev/null 2>&1; then
  run_q() {
    docker run --rm -i --network=host -e PGURL="$SUPER_URL" postgres:17 \
      sh -c 'exec psql "$PGURL" -X -A -t -q --no-psqlrc -f -'
  }
else
  echo "error: need psql >= 17 or docker." >&2; exit 1
fi

# -q is passed to psql above so command tags (BEGIN / INSERT 0 1 / ROLLBACK) do
# not appear in the output; without it the last line of a multi-statement probe is
# "ROLLBACK" rather than the value the probe selected.
q() { printf '%s\n' "$1" | run_q 2>/dev/null; }

check_eq() {
  local label="$1" expected="$2" actual="$3"
  if [[ "$expected" == "$actual" ]]; then pass "$label: $actual"
  else fail "$label: got $actual, expected $expected"; fi
}

if ! q 'select 1' >/dev/null; then
  echo "error: cannot reach ${SUPER_URL%%\?*}" >&2
  echo "       docker compose -f infra/docker-compose.selfhost.yml up -d" >&2
  echo "       infra/scripts/provision-selfhost-db.sh" >&2
  exit 1
fi

printf '\n\033[1mPhase 2 gate — identity on Better Auth\033[0m\n'
printf '  %s\n' "${SUPER_URL%%\?*}"

# ===========================================================================
printf '\n\033[1mA. Better Auth tables\033[0m\n'
# ===========================================================================

check_eq "five ba_* tables exist" 5 \
  "$(q "select count(*) from pg_tables where schemaname='public' and tablename in ('ba_user','ba_session','ba_account','ba_verification','ba_jwks');")"

# The single most load-bearing column in the phase. Profile.id IS this value, 59
# models hang off it, auth.uid() casts the JWT sub to uuid, and the auth.users view
# casts it again inside SECURITY DEFINER functions. A text/cuid id here does not
# fail at migration time — it fails at query time, on a mobile request path.
for t in ba_user ba_session ba_account ba_verification ba_jwks; do
  check_eq "$t.id is uuid" uuid \
    "$(q "select data_type from information_schema.columns where table_schema='public' and table_name='$t' and column_name='id';")"
done
check_eq "ba_session.userId is uuid" uuid \
  "$(q "select data_type from information_schema.columns where table_schema='public' and table_name='ba_session' and column_name='userId';")"
check_eq "ba_account.userId is uuid" uuid \
  "$(q "select data_type from information_schema.columns where table_schema='public' and table_name='ba_account' and column_name='userId';")"

# The phone plugin's two columns, and the one we added for the orphan-reuse checks
# in users.ts / brokers.ts. Without lastSignInAt those checks cannot tell a leftover
# from a failed admin creation apart from a live account sharing an email address.
for col in phoneNumber phoneNumberVerified lastSignInAt; do
  check_eq "ba_user.$col exists" 1 \
    "$(q "select count(*) from information_schema.columns where table_schema='public' and table_name='ba_user' and column_name='$col';")"
done
# The middleware's zero-network authorization data.
for col in portalRole assignmentStatus; do
  check_eq "ba_session.$col exists" 1 \
    "$(q "select count(*) from information_schema.columns where table_schema='public' and table_name='ba_session' and column_name='$col';")"
done

check_eq "ba_user.email is UNIQUE (phone-only users need a synthetic address)" 1 \
  "$(q "select count(*) from pg_indexes where schemaname='public' and tablename='ba_user' and indexdef ilike '%UNIQUE%' and indexdef ilike '%email%';")"

# ===========================================================================
printf '\n\033[1mB. Authorization posture\033[0m\n'
# ===========================================================================

check_eq "RLS enabled on all five" 5 \
  "$(q "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in ('ba_user','ba_session','ba_account','ba_verification','ba_jwks') and c.relrowsecurity;")"

check_eq "no RLS policy on any of them (default-deny)" 0 \
  "$(q "select count(*) from pg_policies where schemaname='public' and tablename in ('ba_user','ba_session','ba_account','ba_verification','ba_jwks');")"

# A single grant here would expose bcrypt/scrypt password hashes (ba_account) or
# the encrypted JWT signing key (ba_jwks) to anything that can reach the database
# as a request role.
check_eq "anon/authenticated/PUBLIC have NO privilege on them" 0 \
  "$(q "select count(*) from information_schema.role_table_grants where table_schema='public' and table_name in ('ba_user','ba_session','ba_account','ba_verification','ba_jwks') and grantee in ('anon','authenticated','PUBLIC');")"

check_eq "service_role can read/write all five" 5 \
  "$(q "select count(distinct table_name) from information_schema.role_table_grants where table_schema='public' and table_name in ('ba_user','ba_session','ba_account','ba_verification','ba_jwks') and grantee='service_role' and privilege_type='SELECT';")"

# The Phase 1 finding, applied to the new tables. See section D for why it matters.
check_eq "all five owned by gezalink_owner" 5 \
  "$(q "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_roles r on r.oid=c.relowner where n.nspname='public' and c.relname in ('ba_user','ba_session','ba_account','ba_verification','ba_jwks') and r.rolname='gezalink_owner';")"

check_eq "gezalink_owner still has BYPASSRLS and is NOT a superuser" "true|false" \
  "$(q "select rolbypassrls || '|' || rolsuper from pg_roles where rolname='gezalink_owner';")"

# ===========================================================================
printf '\n\033[1mC. auth.users is a view, with the Phase 1 column contract\033[0m\n'
# ===========================================================================

check_eq "auth.users is a VIEW" 1 \
  "$(q "select count(*) from pg_views where schemaname='auth' and viewname='users';")"
check_eq "auth.users is NOT also a table" 0 \
  "$(q "select count(*) from pg_tables where schemaname='auth' and tablename='users';")"
check_eq "auth.users owned by gezalink_owner" gezalink_owner \
  "$(q "select r.rolname from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_roles r on r.oid=c.relowner where n.nspname='auth' and c.relname='users';")"

# security_invoker must stay OFF: the readers are SECURITY DEFINER functions
# running as the owner, and ba_user is default-deny. Turning it on is the exact
# silent-empty failure this phase is guarding against.
check_eq "auth.users is NOT security_invoker" "f" \
  "$(q "select coalesce((select 't' from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='auth' and c.relname='users' and c.reloptions::text ilike '%security_invoker=true%'), 'f');")"

# The exact column list Phase 1 landed as a table. The swap must not change what
# the three readers see, so the contract is asserted column by column.
for col in id email phone raw_user_meta_data email_confirmed_at created_at updated_at; do
  check_eq "auth.users.$col present" 1 \
    "$(q "select count(*) from information_schema.columns where table_schema='auth' and table_name='users' and column_name='$col';")"
done
check_eq "auth.users.id is uuid (the cast Phase 1 warned about)" uuid \
  "$(q "select data_type from information_schema.columns where table_schema='auth' and table_name='users' and column_name='id';")"
check_eq "auth.users.email_confirmed_at is a timestamptz, not a boolean" "timestamp with time zone" \
  "$(q "select data_type from information_schema.columns where table_schema='auth' and table_name='users' and column_name='email_confirmed_at';")"

check_eq "SELECT granted to authenticated + service_role, and NOT anon" "authenticated,service_role" \
  "$(q "select string_agg(distinct grantee, ',' order by grantee) from information_schema.role_table_grants where table_schema='auth' and table_name='users' and grantee in ('anon','authenticated','service_role');")"

check_eq "the four auth.* shim functions survive untouched" 4 \
  "$(q "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='auth' and p.proname in ('uid','jwt','role','email');")"

# Phase 1's headline count. Phase 2 must not have changed it: handle_new_user() is
# kept deliberately (orphaned) so the number stays 114.
check_eq "public function count unchanged from Phase 1" 114 \
  "$(q "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public';")"
check_eq "handle_new_user() kept (orphaned, for parity)" 1 \
  "$(q "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='handle_new_user';")"
check_eq "on_auth_user_created trigger is gone (cannot exist on a view)" 0 \
  "$(q "select count(*) from pg_trigger where tgname='on_auth_user_created' and not tgisinternal;")"

# ===========================================================================
printf '\n\033[1mD. The three readers, THROUGH the view\033[0m\n'
# ===========================================================================
# This is the section that would catch a broken migration. Everything above can
# pass while these return nothing.

FIXTURE_UID='cafe0000-0000-4000-8000-00000000cafe'

read_probe() {
  # $1 = label, $2 = SQL expression evaluated as `authenticated` with the JWT
  #      claim set to the fixture user, $3 = expected value.
  local label="$1" expr="$2" expected="$3"
  local actual
  actual="$(q "
BEGIN;
SET LOCAL ROLE gezalink_owner;
INSERT INTO public.ba_user (id, name, email, \"emailVerified\", \"phoneNumber\", \"phoneNumberVerified\", \"createdAt\", \"updatedAt\")
VALUES ('$FIXTURE_UID', 'Gate Fixture', 'gate-fixture@example.invalid', true, '+251900000001', true, now(), now());
INSERT INTO public.profiles (id, full_name, phone_number, role, identity_verification_status, created_at, updated_at)
VALUES ('$FIXTURE_UID', 'Gate Fixture', '+251900000001', 'tenant', 'unverified', now(), now());
RESET ROLE;
SET LOCAL ROLE gezalink_app;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{\"sub\":\"$FIXTURE_UID\",\"role\":\"authenticated\",\"email\":\"gate-fixture@example.invalid\"}', true);
SELECT $expr;
ROLLBACK;
" | tail -1)"
  check_eq "$label" "$expected" "$actual"
}

# The shim itself, read the way the RPCs read it.
read_probe "auth.uid() resolves the JWT claim" "auth.uid()::text" "$FIXTURE_UID"
read_probe "auth.role() resolves the role claim" "auth.role()" "authenticated"
read_probe "auth.email() resolves the email claim" "auth.email()" "gate-fixture@example.invalid"

# The view, as an authenticated request sees it.
read_probe "auth.users resolves through the view" \
  "(select count(*) from auth.users where id = auth.uid())::text" "1"
read_probe "the raw_user_meta_data keys become_owner() reads are present" \
  "(select (raw_user_meta_data ->> 'full_name') || '|' || (raw_user_meta_data ->> 'phone') from auth.users where id = auth.uid())" \
  "Gate Fixture|+251900000001"

# And the three functions themselves. get_broker_context() reading a non-null email
# proves the SECURITY DEFINER → view → ba_user chain holds end to end: it is the
# value that comes back EMPTY, with no error, if any leg of ownership is wrong.
read_probe "get_broker_context() reads the email through the view" \
  "coalesce(public.get_broker_context() ->> 'email', '<EMPTY>')" "gate-fixture@example.invalid"
read_probe "adopt_guest_activity() runs (reads u.phone, u.email)" \
  "(public.adopt_guest_activity() ? 'linked_leads')::text" "true"

# become_owner() needs its own probe: its whole point is self-healing a MISSING
# profile from auth.users, so the fixture must not create one.
become_owner_probe="$(q "
BEGIN;
SET LOCAL ROLE gezalink_owner;
INSERT INTO public.ba_user (id, name, email, \"emailVerified\", \"phoneNumber\", \"phoneNumberVerified\", \"createdAt\", \"updatedAt\")
VALUES ('$FIXTURE_UID', 'Heal Me', 'heal-me@example.invalid', true, '+251900000002', true, now(), now());
RESET ROLE;
SET LOCAL ROLE gezalink_app;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{\"sub\":\"$FIXTURE_UID\",\"role\":\"authenticated\"}', true);
SELECT public.become_owner();
RESET ROLE;
SELECT coalesce((select full_name || '|' || phone_number || '|' || is_owner::text from public.profiles where id = '$FIXTURE_UID'), '<NO PROFILE>');
ROLLBACK;
" | tail -1)"
check_eq "become_owner() self-heals a missing profile from auth.users" \
  "Heal Me|+251900000002|true" "$become_owner_probe"

# ===========================================================================
printf '\n\033[1mE. Identity reconciliation\033[0m\n'
# ===========================================================================
# The plan's §2.3 gate. A profile with no ba_user row is a user who can never log
# in again; a super_admin among them is an outage.

profiles_total="$(q "select count(*) from public.profiles where deleted_at is null;")"
ba_total="$(q "select count(*) from public.ba_user;")"
info "non-deleted profiles: $profiles_total    ba_user rows: $ba_total"

if [[ "${profiles_total:-0}" -eq 0 ]]; then
  info "SKIPPED — no profile rows. Structure only; run infra/scripts/migrate-data.sh"
  info "          and scripts/migrate-auth-users.ts, then re-run this section."
else
  check_eq "every non-deleted profile has a ba_user with the same uuid" 0 \
    "$(q "select count(*) from public.profiles p left join public.ba_user u on u.id = p.id where u.id is null and p.deleted_at is null;")"

  check_eq "no staff profile is missing an identity" 0 \
    "$(q "select count(*) from public.profiles p left join public.ba_user u on u.id = p.id where u.id is null and p.deleted_at is null and p.role::text in ('super_admin','city_admin','subcity_admin','city_finance','call_center_agent','advisor');")"

  info "ba_user with no profile: $(q "select count(*) from public.ba_user u left join public.profiles p on p.id = u.id where p.id is null;") (expected for registrations in progress)"
  info "credential accounts:     $(q "select count(*) from public.ba_account where \"providerId\"='credential' and password is not null;")"
  info "still on bcrypt:         $(q "select count(*) from public.ba_account where password ~ '^\\\$2[aby]?\\\$';") (upgraded to scrypt on next sign-in)"
  info "oauth links:             $(q "select count(*) from public.ba_account where \"providerId\" <> 'credential';")"
  info "passwordless users:      $(q "select count(*) from public.ba_user u where not exists (select 1 from public.ba_account a where a.\"userId\" = u.id and a.\"providerId\"='credential' and a.password is not null);") (OAuth-only / invited-never-set)"
fi

# ===========================================================================
printf '\n'
if [[ "$FAILED" -eq 0 ]]; then
  printf '\033[32m\033[1mPhase 2 gate: OPEN\033[0m\n\n'
  exit 0
fi
printf '\033[31m\033[1mPhase 2 gate: CLOSED\033[0m — fix the failures above before Phase 3.\n\n'
exit 1
