#!/usr/bin/env bash
#
# Phase 1 — provision the self-hosted database.
#
# Turns an empty PostgreSQL 17 into the database the VPS runs: Supabase's
# schema, functions, policies and grants, minus Supabase.
#
#   docker compose -f infra/docker-compose.selfhost.yml up -d
#   infra/scripts/provision-selfhost-db.sh
#   infra/scripts/verify-phase1.sh
#
# Against a real VPS:
#   SELFHOST_SUPERUSER_URL=postgres://postgres@db.internal/gezalink \
#   SELFHOST_APP_PASSWORD="$(openssl rand -base64 24)" \
#   infra/scripts/provision-selfhost-db.sh
#
# WHAT IT DOES, AND WHY IN THIS ORDER
#
#   1. roles            before anything else: 417 extracted grants name
#                       anon/authenticated/service_role, and a GRANT to a role
#                       that does not exist is an error, not a warning
#   2. reset            drop public/auth/storage — the dump creates all three
#                       itself and fails if they already exist
#   3. restore          extracted/live-schema.sql, verbatim, under
#                       SET ROLE gezalink_owner
#   4. transform        selfhost/10-transform.sql — the only edit
#   5. verify the edit  public object counts before vs. after, so a CASCADE
#                       that reached further than intended stops the run
#   6. grants           extracted/grants-*.sql, then selfhost/20-grants.sql
#
# WHY NOT `prisma migrate deploy`
#
# It cannot rebuild this database. 18 production tables have no CREATE TABLE in
# the repository, the history is order-broken 9 migrations into 54, and 102 of
# 114 live functions never entered Prisma's history at all. See
# docs/api/phase-0-findings.md §1, and the header of build-dev-replica.sh.
# The live dump is the only complete source; this script starts from it.
#
# Re-runnable. Refuses to wipe a database that has rows unless --force.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
EXTRACTED="$REPO/infra/postgres/extracted"
SELFHOST="$REPO/infra/postgres/selfhost"

SUPER_URL="${SELFHOST_SUPERUSER_URL:-postgres://postgres:devpassword@localhost:55433/gezalink}"
APP_PASSWORD="${SELFHOST_APP_PASSWORD:-devpassword}"
FORCE=0
[[ "${1:-}" == "--force" ]] && FORCE=1

# ---------------------------------------------------------------------------
# A PostgreSQL 17 client.
#
# The same constraint that bit Phase 0: a 16 client cannot read a 17 dump's
# \restrict/\unrestrict meta-commands, and live-schema.sql opens with one.
# Prefer a local psql when it is new enough, otherwise borrow one from a
# container — identical to how extract-live-sql.sh sources pg_dump.
# ---------------------------------------------------------------------------
local_major="$(psql --version 2>/dev/null | grep -oE '[0-9]+' | head -1 || echo 0)"
if [[ "${local_major:-0}" -ge 17 ]]; then
  PSQL_MODE=local
elif command -v docker >/dev/null 2>&1; then
  PSQL_MODE=docker
  echo "→ local psql is ${local_major}; using a postgres:17 container"
else
  echo "error: need psql >= 17 (have ${local_major}) or docker." >&2
  exit 1
fi

# Reads SQL on stdin. $1 is the connection URL.
run_sql() {
  if [[ "$PSQL_MODE" == local ]]; then
    psql "$1" -X -q --no-psqlrc -v ON_ERROR_STOP=1 -f -
  else
    docker run --rm -i --network=host -e PGURL="$1" postgres:17 \
      sh -c 'exec psql "$PGURL" -X -q --no-psqlrc -v ON_ERROR_STOP=1 -f -'
  fi
}

# Reads SQL on stdin, prints unaligned tuples only.
run_q() {
  if [[ "$PSQL_MODE" == local ]]; then
    psql "$1" -X -A -t --no-psqlrc -v ON_ERROR_STOP=1 -f -
  else
    docker run --rm -i --network=host -e PGURL="$1" postgres:17 \
      sh -c 'exec psql "$PGURL" -X -A -t --no-psqlrc -v ON_ERROR_STOP=1 -f -'
  fi
}

q() { printf '%s\n' "$1" | run_q "$SUPER_URL"; }

# ---------------------------------------------------------------------------
# Preconditions
# ---------------------------------------------------------------------------
for f in "$EXTRACTED/live-schema.sql" "$SELFHOST/00-roles.sql" \
         "$SELFHOST/10-transform.sql" "$SELFHOST/20-grants.sql"; do
  [[ -f "$f" ]] || { echo "error: missing $f" >&2; exit 1; }
done

# A truncated dump restores cleanly and is silently incomplete — the worst
# possible failure for this phase. pg_dump always ends with this marker.
if ! tail -5 "$EXTRACTED/live-schema.sql" | grep -q 'PostgreSQL database dump complete'; then
  echo "error: extracted/live-schema.sql is truncated. Re-run extract-live-sql.sh." >&2
  exit 1
fi

if [[ -z "$APP_PASSWORD" ]]; then
  echo "error: SELFHOST_APP_PASSWORD is empty." >&2
  exit 1
fi
if [[ "$APP_PASSWORD" == devpassword && "$SUPER_URL" != *localhost* && "$SUPER_URL" != *127.0.0.1* ]]; then
  echo "error: refusing to set the default dev password on a non-local target." >&2
  exit 1
fi

echo "→ target: ${SUPER_URL%%\?*}"

for _ in $(seq 1 60); do
  q 'select 1' >/dev/null 2>&1 && break
  sleep 1
done
q 'select 1' >/dev/null

# ---------------------------------------------------------------------------
# 1. Roles
# ---------------------------------------------------------------------------
echo "→ roles"
{
  printf "\\\\set app_password '%s'\n" "${APP_PASSWORD//\'/\'\'}"
  cat "$SELFHOST/00-roles.sql"
} | run_sql "$SUPER_URL"

# ---------------------------------------------------------------------------
# 2. Reset
# ---------------------------------------------------------------------------
# Dropped but NOT recreated: live-schema.sql opens with its own CREATE SCHEMA
# for all three, and pre-creating any of them makes the restore fail on line 26.
rows="$(q "select coalesce(sum(n_live_tup), 0) from pg_stat_user_tables
           where schemaname = 'public'" || echo 0)"
if [[ "${rows:-0}" -gt 0 && "$FORCE" -eq 0 ]]; then
  echo "error: public schema holds ~${rows} rows. This would destroy them." >&2
  echo "       Re-run with --force if that is what you want." >&2
  exit 1
fi

echo "→ resetting schemas"
run_sql "$SUPER_URL" <<'SQL'
-- Dropping three schemas wholesale produces some 300 lines of "drop cascades
-- to ..." notices. The evidence that matters is the before/after count below,
-- not the list.
SET client_min_messages = warning;
DROP SCHEMA IF EXISTS public  CASCADE;
DROP SCHEMA IF EXISTS auth    CASCADE;
DROP SCHEMA IF EXISTS storage CASCADE;
SQL

# ---------------------------------------------------------------------------
# 3. Restore the live structure, owned by gezalink_owner
# ---------------------------------------------------------------------------
# Ownership is not cosmetic. SECURITY DEFINER functions run as their owner, and
# on Supabase that owner is a superuser, which bypasses RLS unconditionally.
# gezalink_owner reproduces just that one property with BYPASSRLS. Restore as
# anyone else and contact_attempts (FORCE RLS, no policies) plus the three
# mobile_* views go quietly empty — see selfhost/00-roles.sql.
echo "→ restoring live schema as gezalink_owner"
{
  echo 'SET ROLE gezalink_owner;'
  cat "$EXTRACTED/live-schema.sql"
} | run_sql "$SUPER_URL" >/dev/null

count_public() {
  q "select
       (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
         where n.nspname='public' and c.relkind='r')
       || '|' ||
       (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
         where n.nspname='public' and c.relkind in ('v','m'))
       || '|' ||
       (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
         where n.nspname='public' and p.prokind='f')
       || '|' ||
       (select count(*) from pg_policies where schemaname='public')"
}
before="$(count_public)"

# ---------------------------------------------------------------------------
# 4. The transform
# ---------------------------------------------------------------------------
echo "→ applying selfhost/10-transform.sql"
{
  echo 'SET ROLE gezalink_owner;'
  echo 'SET client_min_messages = warning;'
  cat "$SELFHOST/10-transform.sql"
} | run_sql "$SUPER_URL" >/dev/null

after="$(count_public)"

# ---------------------------------------------------------------------------
# 5. Prove the transform only did what it says
# ---------------------------------------------------------------------------
# The transform drops the `storage` schema with CASCADE and 27 auth tables with
# CASCADE. Both are believed to have no dependents in `public`. "Believed" is
# not a property; this is. The only intended change to public is +1 table
# (job_outbox).
IFS='|' read -r bt bv bf bp <<<"$before"
IFS='|' read -r at av af ap <<<"$after"
if [[ "$at" != "$((bt + 1))" || "$av" != "$bv" || "$af" != "$bf" || "$ap" != "$bp" ]]; then
  echo "error: the transform changed public beyond job_outbox." >&2
  echo "       before  tables=$bt views=$bv functions=$bf policies=$bp" >&2
  echo "       after   tables=$at views=$av functions=$af policies=$ap" >&2
  echo "       expected tables+1 and nothing else. A CASCADE reached into public." >&2
  exit 1
fi
echo "   public unchanged except +1 table (job_outbox): ${af} functions, ${av} views, ${ap} policies intact"

# ---------------------------------------------------------------------------
# 6. Grants
# ---------------------------------------------------------------------------
# live-schema.sql is dumped --no-acl (the live ACLs name supabase_admin,
# authenticator and dashboard_user, none of which exist here), so every
# privilege any role has comes from these files.
echo "→ applying grants"
for f in grants-table.sql grants-sequence.sql grants-routine.sql; do
  [[ -s "$EXTRACTED/$f" ]] || continue
  { echo 'SET ROLE gezalink_owner;'; cat "$EXTRACTED/$f"; } | run_sql "$SUPER_URL" >/dev/null
done
{ echo 'SET ROLE gezalink_owner;'; cat "$SELFHOST/20-grants.sql"; } | run_sql "$SUPER_URL" >/dev/null

# 90-phase2-auth-users-view.sql is deliberately NOT applied: public.ba_user
# does not exist until Better Auth's models land in Phase 2.

# ---------------------------------------------------------------------------
# Report
# ---------------------------------------------------------------------------
echo
echo "→ provisioned"
run_q "$SUPER_URL" <<'SQL'
select 'tables       ' || count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind='r'
union all select 'views        ' || count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind in ('v','m')
union all select 'functions    ' || count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.prokind='f'
union all select 'secdef fns   ' || count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.prosecdef and p.prokind='f'
union all select 'rls tables   ' || count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind='r' and c.relrowsecurity
union all select 'policies     ' || count(*) from pg_policies where schemaname='public'
union all select 'auth fns     ' || count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='auth' and p.prokind='f'
union all select 'extensions   ' || string_agg(extname, ', ' order by extname) from pg_extension;
SQL

echo
echo "→ next: infra/scripts/verify-phase1.sh"
echo "        structure only — no rows. Load data with infra/scripts/migrate-data.sh."
