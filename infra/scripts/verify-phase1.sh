#!/usr/bin/env bash
#
# Phase 1 — the exit gate.
#
#   infra/scripts/verify-phase1.sh
#
# Exit 0 means the self-hosted database is ready for Phase 2. Non-zero means
# read the report; do not build identity on top of it.
#
# Six sections, each answering a question the others cannot:
#
#   A. Is Supabase actually gone?      extensions, schemas, tables
#   B. Do the four legs of authorization hold?
#   C. Does it match live, object for object?
#   D. Does the auth shim behave like the real auth.uid() family?
#   E. Does a real request work end to end?   ← the one that matters
#   F. Did the data arrive intact?     (skipped until migrate-data.sh has run)
#
# WHY SECTION E EXISTS
#
# Phase 0 established that this migration's failure mode is not "the SQL does
# not run" — it is "the SQL runs and silently returns nothing" (findings §5).
# 56 tables have RLS enabled and 6 policies exist, so 50 are default-deny;
# everything works through SECURITY DEFINER functions running as an owner that
# bypasses RLS, and through three views that are not security_invoker. Break
# any of that and nothing raises. Counting objects cannot see it. So section E
# builds a minimal fixture inside a transaction, exercises the anonymous and
# authenticated paths against it, and rolls the whole thing back.
#
# Section E is also why this script is safe to run against a populated
# database: every statement it issues is inside a transaction that ends in
# ROLLBACK.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
EXTRACTED="$REPO/infra/postgres/extracted"

SUPER_URL="${SELFHOST_SUPERUSER_URL:-postgres://postgres:devpassword@localhost:55433/gezalink}"

FAILED=0
pass() { printf '  \033[32mPASS\033[0m  %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m  %s\n' "$1"; FAILED=1; }
info() { printf '        %s\n' "$1"; }

local_major="$(psql --version 2>/dev/null | grep -oE '[0-9]+' | head -1 || echo 0)"
if [[ "${local_major:-0}" -ge 17 ]]; then
  run_q() { psql "$SUPER_URL" -X -A -t --no-psqlrc -f -; }
elif command -v docker >/dev/null 2>&1; then
  run_q() {
    docker run --rm -i --network=host -e PGURL="$SUPER_URL" postgres:17 \
      sh -c 'exec psql "$PGURL" -X -A -t --no-psqlrc -f -'
  }
else
  echo "error: need psql >= 17 or docker." >&2; exit 1
fi

q() { printf '%s\n' "$1" | run_q 2>/dev/null; }

check_eq() {
  local label="$1" expected="$2" actual="$3"
  if [[ "$expected" == "$actual" ]]; then pass "$label: $actual"
  else fail "$label: got $actual, expected $expected"; fi
}

if ! q 'select 1' >/dev/null; then
  echo "error: cannot reach ${SUPER_URL%%\?*}" >&2
  echo "       docker compose -f infra/docker-compose.selfhost.yml up -d" >&2
  exit 1
fi

# ===========================================================================
echo
echo "A. Supabase platform independence"
echo "──────────────────────────────────────────────────────────────────────"

exts="$(q "select string_agg(extname, ',' order by extname) from pg_extension")"
check_eq "installed extensions" "plpgsql" "$exts"

# Named individually so a failure says which one came back, not just "differs".
# pgcrypto and uuid-ossp are live extensions that nothing live uses: no function
# calls uuid_generate_v*, crypt, gen_salt, digest or hmac, and the 59 columns
# defaulting to gen_random_uuid() are served by core PostgreSQL, which has had
# that function built in since 13 (findings §4, and the dev replica's
# 01-extensions.sql). pg_trgm was never installed at all.
for e in pg_net pg_cron supabase_vault pgcrypto "uuid-ossp" pg_trgm pg_stat_statements; do
  n="$(q "select count(*) from pg_extension where extname = '$e'")"
  [[ "$n" == "0" ]] && pass "$e absent" || fail "$e is installed"
done

for s in storage vault cron net graphql realtime _realtime extensions; do
  n="$(q "select count(*) from pg_namespace where nspname = '$s'")"
  [[ "$n" == "0" ]] && pass "schema $s absent" || fail "schema $s still exists"
done

# The auth schema survives, but only as the shim: four functions, one relation.
auth_rels="$(q "select coalesce(string_agg(c.relname, ',' order by c.relname), '')
                from pg_class c join pg_namespace n on n.oid = c.relnamespace
                where n.nspname = 'auth' and c.relkind in ('r','p','v','m')")"
check_eq "auth relations" "users" "$auth_rels"

auth_fns="$(q "select string_agg(p.proname, ',' order by p.proname)
               from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'auth' and p.prokind = 'f'")"
check_eq "auth functions" "email,jwt,role,uid" "$auth_fns"

trg="$(q "select count(*) from pg_trigger t
          join pg_class c on c.oid = t.tgrelid
          join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'auth' and not t.tgisinternal")"
[[ "$trg" == "0" ]] && pass "on_auth_user_created dropped" \
                    || fail "$trg trigger(s) still on auth relations"

ob="$(q "select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relname = 'job_outbox'")"
[[ "$ob" == "1" ]] && pass "job_outbox present (the pg_net replacement)" \
                   || fail "job_outbox missing"

# ===========================================================================
echo
echo "B. The four legs of authorization"
echo "──────────────────────────────────────────────────────────────────────"
# Findings §5. Break any one and the database returns empty results, not errors.

for r in anon authenticated service_role gezalink_owner gezalink_app; do
  n="$(q "select count(*) from pg_roles where rolname = '$r'")"
  [[ "$n" == "1" ]] && pass "role $r exists" || fail "role $r missing"
done

# Leg 1 — service_role bypasses RLS. This is how the portal's admin client
# reads all 57 RLS-enabled tables.
b="$(q "select rolbypassrls from pg_roles where rolname = 'service_role'")"
[[ "$b" == "t" ]] && pass "service_role has BYPASSRLS" \
                  || fail "service_role lost BYPASSRLS — the portal goes blind"

# Leg 2 — the object owner bypasses RLS. On Supabase the owner is `postgres`,
# a superuser, which bypasses RLS unconditionally; gezalink_owner reproduces
# that one property and nothing else. Without it, contact_attempts (FORCE ROW
# LEVEL SECURITY, zero policies) is default-denied to its own owner, so
# create_contact_attempt() stops working with no error. Section E proves it
# empirically; this asserts the attribute.
b="$(q "select rolbypassrls from pg_roles where rolname = 'gezalink_owner'")"
[[ "$b" == "t" ]] && pass "gezalink_owner has BYPASSRLS" \
                  || fail "gezalink_owner lost BYPASSRLS — FORCE-RLS tables go silently empty"
b="$(q "select rolsuper from pg_roles where rolname = 'gezalink_owner'")"
[[ "$b" == "f" ]] && pass "gezalink_owner is NOT a superuser" \
                  || fail "gezalink_owner is a superuser — BYPASSRLS alone is enough"

# Leg 3 — the 107 SECURITY DEFINER functions keep that owner.
bad="$(q "select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.prokind = 'f'
            and pg_get_userbyid(p.proowner) <> 'gezalink_owner'")"
[[ "$bad" == "0" ]] && pass "all public functions owned by gezalink_owner" \
                    || fail "$bad function(s) have a different owner"

bad="$(q "select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind in ('r','v','m')
            and pg_get_userbyid(c.relowner) <> 'gezalink_owner'")"
[[ "$bad" == "0" ]] && pass "all public tables and views owned by gezalink_owner" \
                    || fail "$bad relation(s) have a different owner"

# Leg 4 — the mobile_* views read their base tables as the owner. Flip them to
# security_invoker and every anonymous listing search returns zero rows,
# because listings has RLS on and no policy grants anon anything.
inv="$(q "select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind = 'v'
            and 'security_invoker=true' = any(coalesce(c.reloptions, '{}'))")"
[[ "$inv" == "0" ]] && pass "mobile views are not security_invoker" \
                    || fail "$inv view(s) are security_invoker — anon reads return nothing"

# The application login role. NOINHERIT is deliberate: it is Supabase's
# `authenticator`, and the API reaches privileges only through SET LOCAL ROLE.
b="$(q "select rolinherit from pg_roles where rolname = 'gezalink_app'")"
[[ "$b" == "f" ]] && pass "gezalink_app is NOINHERIT (SET ROLE per request)" \
                  || fail "gezalink_app inherits — it would carry service_role's grants by default"
b="$(q "select rolcanlogin from pg_roles where rolname = 'gezalink_app'")"
[[ "$b" == "t" ]] && pass "gezalink_app can log in" || fail "gezalink_app cannot log in"
n="$(q "select count(*) from pg_auth_members m
        join pg_roles r on r.oid = m.roleid
        join pg_roles g on g.oid = m.member
        where g.rolname = 'gezalink_app'
          and r.rolname in ('anon','authenticated','service_role')")"
check_eq "gezalink_app memberships" "3" "$n"

b="$(q "select rolcanlogin from pg_roles where rolname = 'gezalink_owner'")"
[[ "$b" == "f" ]] && pass "gezalink_owner cannot log in" \
                  || fail "gezalink_owner can log in — it should only be reachable with SET ROLE"

# The NOINHERIT contract, exercised rather than inferred. A bare connection must
# be denied LOUDLY — that is the property that makes a forgotten SET ROLE in
# Phase 3 or Phase 7 a crash instead of an empty page. Skipped when the app
# password is not the one this database was provisioned with.
APP_URL="${SELFHOST_APP_URL:-}"
if [[ -z "$APP_URL" && "$SUPER_URL" == *localhost* ]]; then
  APP_URL="postgres://gezalink_app:${SELFHOST_APP_PASSWORD:-devpassword}@localhost:55433/gezalink"
fi
if [[ -n "$APP_URL" ]]; then
  app_q() {
    if [[ "${local_major:-0}" -ge 17 ]]; then
      psql "$APP_URL" -X -A -t --no-psqlrc -c "$1" 2>&1
    else
      docker run --rm -i --network=host postgres:17 \
        sh -c "exec psql \"$APP_URL\" -X -A -t --no-psqlrc -c \"$1\"" 2>&1
    fi
  }
  out="$(app_q 'select count(*) from public.profiles')"
  if [[ "$out" == *"permission denied"* ]]; then
    pass "gezalink_app is denied without SET ROLE (loudly, not silently)"
  else
    fail "gezalink_app read public.profiles with no SET ROLE: $out"
  fi
  # psql prints a status tag per statement, so the count is the last line.
  out="$(app_q 'set role service_role; select count(*) from public.profiles' | tail -1)"
  if [[ "$out" =~ ^[0-9]+$ ]]; then
    pass "gezalink_app can SET ROLE service_role and read"
  else
    fail "gezalink_app could not SET ROLE service_role: $out"
  fi
else
  info "SKIPPED — set SELFHOST_APP_URL to exercise the gezalink_app login"
fi

# ===========================================================================
echo
echo "C. Object parity with the live database"
echo "──────────────────────────────────────────────────────────────────────"
# The extracted/ files are the measurement of live taken in Phase 0. job_outbox
# is the one object THIS phase adds, so table and RLS counts are live + 1 — plus
# whatever later phases have since added, which is what ADDED_TABLES tracks.
#
# Phase 2 added five (the Better Auth tables). Keeping them in one list here,
# rather than adjusting three magic numbers, is the difference between a gate that
# still means something after Phase 3 and one that everybody learns to ignore.

# Tables that exist in the self-hosted database and NOT in the Phase 0 measurement
# of live, by the phase that added them. Everything here is excluded from the
# parity comparisons below and added to the expected totals.
ADDED_TABLES=(job_outbox ba_user ba_session ba_account ba_verification ba_jwks)
ADDED_COUNT=${#ADDED_TABLES[@]}
# `'a','b',…` for use in SQL NOT IN clauses.
ADDED_SQL_LIST="$(printf "'%s'," "${ADDED_TABLES[@]}")"; ADDED_SQL_LIST="${ADDED_SQL_LIST%,}"
info "excluding $ADDED_COUNT table(s) added after the Phase 0 measurement: ${ADDED_TABLES[*]}"

live_tables=$(wc -l < "$EXTRACTED/table-rowcounts.txt")
check_eq "tables (live + $ADDED_COUNT added)" "$((live_tables + ADDED_COUNT))" \
  "$(q "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
        where n.nspname='public' and c.relkind='r'")"

live_fns=$(wc -l < "$EXTRACTED/functions-index.txt")
check_eq "functions" "$live_fns" \
  "$(q "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='public' and p.prokind='f'")"

live_secdef=$(grep -c 'SECURITY DEFINER' "$EXTRACTED/functions-index.txt")
check_eq "SECURITY DEFINER functions" "$live_secdef" \
  "$(q "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='public' and p.prosecdef and p.prokind='f'")"

# All six added tables carry RLS with no policy, so they count here too.
live_rls=$(wc -l < "$EXTRACTED/rls-tables.txt")
check_eq "RLS-enabled tables (live + $ADDED_COUNT added)" "$((live_rls + ADDED_COUNT))" \
  "$(q "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
        where n.nspname='public' and c.relkind='r' and c.relrowsecurity")"

live_pol=$(grep -c '^CREATE POLICY' "$EXTRACTED/policies.sql")
check_eq "policies" "$live_pol" "$(q "select count(*) from pg_policies where schemaname='public'")"

live_views=$(grep -c '^CREATE OR REPLACE VIEW' "$EXTRACTED/views.sql")
check_eq "views" "$live_views" \
  "$(q "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
        where n.nspname='public' and c.relkind in ('v','m')")"

# Counts prove nothing about bodies. Compare identities.
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
cut -d'|' -f1 "$EXTRACTED/functions-index.txt" | sort > "$WORK/fn-live.txt"
q "select p.proname||'('||pg_get_function_identity_arguments(p.oid)||')'
   from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='public' and p.prokind='f'" | sort > "$WORK/fn-new.txt"
if diff -q "$WORK/fn-live.txt" "$WORK/fn-new.txt" >/dev/null; then
  pass "function signatures identical to live"
else
  fail "function signatures differ from live"
  diff "$WORK/fn-live.txt" "$WORK/fn-new.txt" | head -20 | sed 's/^/        /'
fi

# Grants. live-schema.sql is dumped --no-acl, so if these are missing the
# database looks perfect and every request is denied.
live_tg=$(grep -c . "$EXTRACTED/grants-table.sql")
new_tg="$(q "select count(*) from (
   select distinct table_schema, table_name, grantee, privilege_type
     from information_schema.role_table_grants
    where table_schema = 'public' and table_name NOT IN ($ADDED_SQL_LIST)
      and grantee in ('anon','authenticated','service_role')) x")"
live_tg_privs=$(grep -o '^GRANT [^ ]*\(, [^ ]*\)*' "$EXTRACTED/grants-table.sql" \
                | sed 's/^GRANT //' | tr ',' '\n' | tr -d ' ' | grep -c .)
check_eq "table privileges replayed" "$live_tg_privs" "$new_tg"
info "from $live_tg GRANT statements in extracted/grants-table.sql"

live_rg=$(grep -c . "$EXTRACTED/grants-routine.sql")
new_rg="$(q "select count(*) from information_schema.role_routine_grants
             where specific_schema = 'public'
               and grantee in ('anon','authenticated','service_role')")"
check_eq "routine EXECUTE grants replayed" "$live_rg" "$new_rg"

# Sequences. The plan's exit criteria call for advancing them after the data
# load; public has none to advance — every primary key is a uuid. job_outbox's
# bigserial is the only sequence, and it is new and empty. Asserted so the
# statement stays true rather than merely remembered.
seqs="$(q "select coalesce(string_agg(sequencename, ',' order by sequencename), '')
           from pg_sequences where schemaname = 'public'")"
check_eq "sequences in public" "job_outbox_id_seq" "$seqs"

# ===========================================================================
echo
echo "D. The auth shim"
echo "──────────────────────────────────────────────────────────────────────"
# Lifted from live verbatim rather than paraphrased. The plan's §1.1 rewrote
# auth.uid() to read only request.jwt.claims; the real one reads the legacy
# per-claim GUC first, and auth.jwt() returns NULL (not '{}') when unset. Both
# differences are asserted here so a future "simplification" fails loudly.

U=11111111-1111-1111-1111-111111111111
V=22222222-2222-2222-2222-222222222222

# The GUC is set in a FROM subquery rather than a transaction so that psql
# emits exactly one line: BEGIN/SET/COMMIT status tags would otherwise have to
# be filtered, and filtering output is how a check starts passing for the wrong
# reason. A scalar subquery in FROM is guaranteed to evaluate before the target
# list. Each q() is its own connection, so the setting never leaks.
claim() { q "select $2 from (select set_config('request.jwt.claims', '$1', false)) s"; }

check_eq "auth.uid() from request.jwt.claims" "$U" \
  "$(claim "{\"sub\":\"$U\",\"role\":\"authenticated\"}" "auth.uid()")"

check_eq "auth.uid() from legacy request.jwt.claim.sub" "$V" \
  "$(q "select auth.uid() from (select set_config('request.jwt.claim.sub', '$V', false)) s")"

check_eq "auth.role() from request.jwt.claims" "authenticated" \
  "$(claim "{\"sub\":\"$U\",\"role\":\"authenticated\"}" "auth.role()")"

check_eq "auth.email() from request.jwt.claims" "a@b.c" \
  "$(claim "{\"sub\":\"$U\",\"email\":\"a@b.c\"}" "auth.email()")"

check_eq "auth.uid() is NULL when unset" "" "$(q "select auth.uid()")"
check_eq "auth.role() is NULL when unset" "" "$(q "select auth.role()")"
check_eq "auth.jwt() is NULL when unset (not '{}')" "" "$(q "select auth.jwt()")"

# ===========================================================================
echo
echo "E. End-to-end request paths (fixture, rolled back)"
echo "──────────────────────────────────────────────────────────────────────"
# Everything below happens inside ONE transaction that ends in ROLLBACK, so
# this is safe against a database holding production data.

E_OWNER=33333333-3333-3333-3333-333333333333
E_OTHER=44444444-4444-4444-4444-444444444444

e_out="$(printf '%s\n' "
begin;
set local role gezalink_owner;

insert into public.cities (id, name)
  values ('55555555-5555-5555-5555-555555555555', 'ZZ Probe City');
insert into public.sub_cities (id, city_id, name)
  values ('66666666-6666-6666-6666-666666666666',
          '55555555-5555-5555-5555-555555555555', 'ZZ Probe Subcity');
insert into public.profiles (id, full_name, phone_number, role, is_owner)
  values ('$E_OWNER', 'ZZ Probe Owner', '+251900000000', 'tenant', true);

-- One listing the public should see, one it should not.
insert into public.listings
  (id, title, price, property_type, purpose, sub_city_id, status, is_public,
   listing_source, owner_id, updated_at)
values
  ('77777777-7777-7777-7777-777777777777', 'ZZ Probe Public', 50000,
   'apartment', 'rent', '66666666-6666-6666-6666-666666666666', 'active', true,
   'owner_self_listed', '$E_OWNER', now()),
  ('88888888-8888-8888-8888-888888888888', 'ZZ Probe Draft', 50000,
   'apartment', 'rent', '66666666-6666-6666-6666-666666666666', 'draft', false,
   'owner_self_listed', '$E_OWNER', now());

reset role;

-- ANONYMOUS: reads the mobile_* views. These are not security_invoker, so they
-- read listings as gezalink_owner. If ownership or BYPASSRLS were wrong this
-- returns 0 and raises nothing.
set local role anon;
select 'anon_sees_public|' || count(*) from public.mobile_listings
  where id = '77777777-7777-7777-7777-777777777777';
select 'anon_hides_draft|' || count(*) from public.mobile_listings
  where id = '88888888-8888-8888-8888-888888888888';

-- ANONYMOUS WRITE through a SECURITY DEFINER function into a table with FORCE
-- ROW LEVEL SECURITY and no policy. This is the single most fragile path in
-- the whole migration: FORCE removes the owner's ordinary RLS exemption, so it
-- works only because gezalink_owner has BYPASSRLS.
select 'anon_contact_attempt|' ||
  case when (public.create_contact_attempt(
               '77777777-7777-7777-7777-777777777777', '+251911111111', 'zz-probe')
            ) ? 'contact_attempt_id' then 1 else 0 end;

reset role;

-- Read the row back as service_role, not as anon: anon holds exactly three
-- table grants live (SELECT on the three mobile_* views) and none on
-- contact_attempts. It can create an attempt through the function and cannot
-- read the table — which is the intended shape, and worth asserting from the
-- side that is allowed to look.
set local role service_role;
select 'contact_attempt_row|' || count(*) from public.contact_attempts
  where device_id = 'zz-probe';

reset role;

-- AUTHENTICATED: the owner sees exactly their own listings.
set local role authenticated;
set local request.jwt.claims = '{\"sub\":\"$E_OWNER\",\"role\":\"authenticated\"}';
select 'owner_my_listings|' || json_array_length(public.get_my_listings());
set local request.jwt.claims = '{\"sub\":\"$E_OTHER\",\"role\":\"authenticated\"}';
select 'other_my_listings|' || json_array_length(public.get_my_listings());

rollback;
" | run_q 2>&1)"

e_get() { printf '%s\n' "$e_out" | grep -m1 "^$1|" | cut -d'|' -f2; }

if ! printf '%s\n' "$e_out" | grep -q 'anon_sees_public|'; then
  fail "fixture transaction did not complete"
  printf '%s\n' "$e_out" | grep -i 'error' | head -5 | sed 's/^/        /'
else
  check_eq "anon sees the public listing via mobile_listings" "1" "$(e_get anon_sees_public)"
  check_eq "anon does not see the draft listing"              "0" "$(e_get anon_hides_draft)"
  check_eq "anon create_contact_attempt() succeeds"           "1" "$(e_get anon_contact_attempt)"
  check_eq "  → row landed in contact_attempts (FORCE RLS)"   "1" "$(e_get contact_attempt_row)"
  check_eq "authenticated owner sees their own listings"      "2" "$(e_get owner_my_listings)"
  check_eq "a different user sees none of them"               "0" "$(e_get other_my_listings)"
fi

# The fixture must leave nothing behind.
left="$(q "select count(*) from public.cities where name = 'ZZ Probe City'")"
[[ "$left" == "0" ]] && pass "fixture rolled back cleanly" \
                     || fail "fixture rows survived — the probe wrote to the database"

# ===========================================================================
echo
echo "F. Data load"
echo "──────────────────────────────────────────────────────────────────────"

# `pg_stat_user_tables.n_live_tup` was the original test here, and it is the wrong
# one: it is a planner ESTIMATE, not a count, and it does not return to zero when
# rows are deleted — it waits for autovacuum. Phase 2's fixture testing inserted
# and then removed rows, which left the estimate non-zero and made this section run
# against a database it should have skipped, reporting 40-odd false failures.
#
# `profiles` is the sentinel because `migrate-data.sh` cannot succeed without it
# and nothing else can meaningfully exist without it either. An exact count costs
# one sequential scan of a table that is empty in precisely the case we are testing
# for.
total="$(q "select count(*) from public.profiles")"
if [[ "${total:-0}" -eq 0 ]]; then
  info "SKIPPED — structure only, no rows loaded (public.profiles is empty)."
  info "Run infra/scripts/migrate-data.sh to load, then re-run this script."
else
  diffs=0
  while IFS='|' read -r t expected; do
    actual="$(q "select count(*) from public.\"$t\"")"
    if [[ "$actual" != "$expected" ]]; then
      fail "row count $t: got $actual, live had $expected"
      diffs=$((diffs + 1))
    fi
  done < "$EXTRACTED/table-rowcounts.txt"
  if [[ "$diffs" -eq 0 ]]; then
    pass "row counts match live on all $(wc -l < "$EXTRACTED/table-rowcounts.txt") tables"
    info "counts are from extracted/table-rowcounts.txt ($(grep extracted_at "$EXTRACTED/EXTRACTION.txt" | cut -d= -f2 | xargs))"
    info "a live database that has moved since will differ — re-extract before cutover"
  fi
fi

# ===========================================================================
echo
if [[ $FAILED -eq 0 ]]; then
  echo "Phase 1 gate OPEN — the self-hosted database carries the live SQL surface"
  echo "with no Supabase platform left. Next: Phase 2 (Better Auth)."
else
  echo "Phase 1 gate CLOSED — see docs/api/phase-1-findings.md."
fi
exit $FAILED
