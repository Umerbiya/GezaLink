#!/usr/bin/env bash
#
# Phase 0.2 — extract the complete SQL surface of the live database into
# version control.
#
# Everything Supabase hosts for us (functions, policies, grants, triggers,
# views, extensions, cron jobs) exists ONLY in the live database. This script
# pulls it into infra/postgres/extracted/ so Phase 1 has an authoritative list
# of what the self-hosted database must recreate.
#
# Re-runnable and deterministic: every query is explicitly ordered so that
# re-running it produces a byte-identical file unless the database actually
# changed. Commit the diff.
#
# Usage:
#   set -a && . apps/portal/.env && set +a
#   infra/scripts/extract-live-sql.sh
#
# Requires: psql (a 16 client is fine against a 17 server for queries), and
# DIRECT_URL pointing at the session-mode pooler.
#
# --replica (v2 S2.5): extract the SQL surface of a LOCAL replica instead of production, for the window in
# which the v2 migrations are rehearsed and not yet deployed. Only the files that describe the SQL surface
# are rewritten (live-schema.sql, functions*, policies, grants-*, views, triggers, indexes, rls-tables).
# The records of PRODUCTION (extensions.txt, cron-jobs.txt, storage-*, auth-inventory.txt,
# table-rowcounts.txt) are left exactly as they were: the replica has no cron, no storage objects, no users
# and no rows, and the rehearsal seed, the restore drill and the S2.6 pre-flight read them as production's
# numbers. S2.6 re-runs this script WITHOUT --replica against production after the deploy. The host must be
# local; the mode refuses anything else.
#
#   DIRECT_URL=postgres://gezalink:devpassword@localhost:55432/<db> infra/scripts/extract-live-sql.sh --replica
#
# NOTE: this script writes NO personal data and NO secrets. The auth.users
# export (password hashes + PII) is deliberately a separate, gitignored script
# — see export-auth-users.sh.

set -euo pipefail

OUT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../postgres/extracted" && pwd)"
: "${DIRECT_URL:?DIRECT_URL is not set — source apps/portal/.env first}"

REPLICA=0
case "${1:-}" in
  --replica) REPLICA=1 ;;
  "") ;;
  *) echo "unknown argument: $1 (the only flag is --replica)" >&2; exit 2 ;;
esac
if [[ "$REPLICA" == 1 ]]; then
  host="$(printf '%s' "$DIRECT_URL" | sed -E 's#^[a-z]+://([^@/]*@)?(\[[^]]+\]|[^:/?]+).*#\2#')"
  case "$host" in localhost|127.0.0.1) ;; *) echo "error: --replica needs a local host, got '$host'" >&2; exit 2 ;; esac
fi

# The replica carries only the extensions the self-hosted image installs, not production's (pg_cron, vault, ...):
# extensions.txt stays what production reported.
EXT_OUT="$OUT/extensions.txt"
[[ "$REPLICA" == 1 ]] && EXT_OUT=/dev/null

q() { psql "$DIRECT_URL" -X -A -t --no-psqlrc -c "$1"; }

echo "→ extracting to $OUT"

# ---------------------------------------------------------------------------
# Server identity — recorded so a future reader knows what this was taken from.
# ---------------------------------------------------------------------------
{
  echo "extracted_at_utc = $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "server_version   = $(q 'select version();')"
  echo "current_database = $(q 'select current_database();')"
  echo "extracted_by     = ${USER:-unknown}"
  if [[ "$REPLICA" == 1 ]]; then
    echo "source           = local replica (v2 migrations applied, no rows). SQL-surface files only."
    echo "production_measurements = extensions.txt, cron-jobs.txt, storage-*, auth-inventory.txt, table-rowcounts.txt: taken 2026-10-21T06:56:19Z from production, unchanged"
  fi
} > "$OUT/EXTRACTION.txt"

# ---------------------------------------------------------------------------
# THE PRIMARY ARTIFACT — a full schema dump of public, auth and storage.
#
# Everything below this point is a catalog query producing a reviewable,
# diffable slice. This is the thing Phase 1 actually restores from, and the
# thing build-dev-replica.sh builds the local replica out of. It must be
# regenerated in the same run as the slices, or the two disagree — which is
# exactly the failure this comment exists to prevent.
#
# --no-owner --no-acl: the live ACLs name Supabase-internal roles
# (supabase_admin, authenticator, dashboard_user) that will not exist on the
# VPS, so a restore would fail on them. Grants are captured separately below,
# and those only ever name anon/authenticated/service_role.
#
# pg_dump refuses to run against a server newer than itself, and the live
# server is 17.6 — so a PostgreSQL 16 client cannot do this at all. Prefer a
# local pg_dump when it is new enough, otherwise borrow one from a container.
# ---------------------------------------------------------------------------
server_major="$(q 'show server_version_num;')"
server_major="$((server_major / 10000))"
local_major="$(pg_dump --version 2>/dev/null | grep -oE '[0-9]+' | head -1 || echo 0)"

dump_args=(--schema-only --no-owner --no-acl --no-comments
           --schema=public --schema=auth --schema=storage)

if [[ "${local_major:-0}" -ge "$server_major" ]]; then
  echo "→ dumping schema with local pg_dump ${local_major}"
  pg_dump "$DIRECT_URL" "${dump_args[@]}" > "$OUT/live-schema.sql"
elif command -v docker >/dev/null 2>&1; then
  echo "→ local pg_dump is ${local_major}, server is ${server_major}; using postgres:${server_major} container"
  docker run --rm --network=host -e PGURL="$DIRECT_URL" "postgres:${server_major}" \
    sh -c "pg_dump \"\$PGURL\" ${dump_args[*]}" > "$OUT/live-schema.sql"
else
  echo "error: need pg_dump >= ${server_major} (have ${local_major}) or docker." >&2
  exit 1
fi

# A truncated dump is worse than none — it restores cleanly and is silently
# incomplete. pg_dump always ends with this marker.
if ! tail -5 "$OUT/live-schema.sql" | grep -q 'PostgreSQL database dump complete'; then
  echo "error: live-schema.sql is truncated — refusing to leave a partial dump." >&2
  exit 1
fi

# ---------------------------------------------------------------------------
# Extensions — name, version, and the schema they live in. The schema matters:
# pgcrypto/uuid-ossp sit in `extensions`, not `public`, and search_path in the
# self-hosted build must match or gen_random_uuid() defaults break.
# ---------------------------------------------------------------------------
q "select e.extname||'|'||e.extversion||'|'||n.nspname
   from pg_extension e join pg_namespace n on n.oid = e.extnamespace
   order by 1;" > "$EXT_OUT"

# ---------------------------------------------------------------------------
# Functions. pg_get_functiondef() round-trips exactly, including SECURITY
# DEFINER, volatility, search_path settings and the dollar-quoted body.
# Ordered by identity so diffs are stable across runs.
# ---------------------------------------------------------------------------
q "select pg_get_functiondef(p.oid)||E';\n'
   from pg_proc p
   join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prokind = 'f'
   order by p.proname, pg_get_function_identity_arguments(p.oid);" \
  > "$OUT/functions.sql"

# A flat index of the same, for review and for tracking the Phase 12 port to
# Prisma. `secdef` is the column that matters: those functions carry the
# authorization the mobile apps depend on.
q "select p.proname||'('||pg_get_function_identity_arguments(p.oid)||')|'
       ||case when p.prosecdef then 'SECURITY DEFINER' else 'invoker' end||'|'
       ||pg_get_userbyid(p.proowner)
   from pg_proc p
   join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prokind = 'f'
   order by p.proname, pg_get_function_identity_arguments(p.oid);" \
  > "$OUT/functions-index.txt"

# ---------------------------------------------------------------------------
# Row-level security: which tables have it enabled, and every policy.
# ---------------------------------------------------------------------------
q "select n.nspname||'.'||c.relname||'|'
       ||case when c.relrowsecurity then 'enabled' else 'disabled' end||'|'
       ||case when c.relforcerowsecurity then 'forced' else 'not-forced' end
   from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
   order by 1;" > "$OUT/rls-tables.txt"

q "select 'ALTER TABLE '||quote_ident(schemaname)||'.'||quote_ident(tablename)
       ||' ENABLE ROW LEVEL SECURITY;'
   from pg_tables t
   where schemaname = 'public'
     and exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
                 where n.nspname=t.schemaname and c.relname=t.tablename and c.relrowsecurity)
   order by 1;
   " > "$OUT/policies.sql"

q "select 'CREATE POLICY '||quote_ident(policyname)||' ON '
       ||quote_ident(schemaname)||'.'||quote_ident(tablename)
       ||' AS '||permissive
       ||' FOR '||cmd
       ||' TO '||array_to_string(roles, ', ')
       ||coalesce(' USING ('||qual||')', '')
       ||coalesce(' WITH CHECK ('||with_check||')', '')||';'
   from pg_policies
   where schemaname = 'public'
   order by tablename, policyname;" >> "$OUT/policies.sql"

# ---------------------------------------------------------------------------
# Grants. Three files because they replay in a different order than they read:
# schema usage first, then tables/sequences, then routines.
# ---------------------------------------------------------------------------
q "select 'GRANT '||string_agg(distinct privilege_type, ', ' order by privilege_type)
       ||' ON '||quote_ident(table_schema)||'.'||quote_ident(table_name)
       ||' TO '||quote_ident(grantee)||';'
   from information_schema.role_table_grants
   where grantee in ('anon','authenticated','service_role')
     and table_schema = 'public'
   group by table_schema, table_name, grantee
   order by 1;" > "$OUT/grants-table.sql"

q "select 'GRANT EXECUTE ON FUNCTION '||quote_ident(n.nspname)||'.'
       ||quote_ident(p.proname)||'('||pg_get_function_identity_arguments(p.oid)||')'
       ||' TO '||quote_ident(a.rolname)||';'
   from pg_proc p
   join pg_namespace n on n.oid = p.pronamespace
   cross join (select rolname from pg_authid
               where rolname in ('anon','authenticated','service_role')) a
   where n.nspname = 'public'
     and has_function_privilege(a.rolname, p.oid, 'EXECUTE')
     and p.prokind = 'f'
   order by 1;" > "$OUT/grants-routine.sql"

q "select 'GRANT '||string_agg(distinct privilege_type, ', ' order by privilege_type)
       ||' ON SEQUENCE '||quote_ident(object_schema)||'.'||quote_ident(object_name)
       ||' TO '||quote_ident(grantee)||';'
   from information_schema.role_usage_grants
   where grantee in ('anon','authenticated','service_role')
     and object_schema = 'public'
   group by object_schema, object_name, grantee
   order by 1;" > "$OUT/grants-sequence.sql"

# ---------------------------------------------------------------------------
# Views and triggers — both are hand-written SQL that lives only in the live DB.
# ---------------------------------------------------------------------------
q "select 'CREATE OR REPLACE VIEW '||quote_ident(schemaname)||'.'
       ||quote_ident(viewname)||' AS'||E'\n'||definition
   from pg_views where schemaname = 'public'
   order by viewname;" > "$OUT/views.sql"

q "select 'CREATE MATERIALIZED VIEW '||quote_ident(schemaname)||'.'
       ||quote_ident(matviewname)||' AS'||E'\n'||definition
   from pg_matviews where schemaname = 'public'
   order by matviewname;" >> "$OUT/views.sql"

q "select pg_get_triggerdef(t.oid)||';'
   from pg_trigger t
   join pg_class c on c.oid = t.tgrelid
   join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and not t.tgisinternal
   order by c.relname, t.tgname;" > "$OUT/triggers.sql"

# ---------------------------------------------------------------------------
# Indexes — Prisma owns most, but hand-run SQL in db/ added others.
# ---------------------------------------------------------------------------
q "select indexdef||';' from pg_indexes
   where schemaname = 'public' order by tablename, indexname;" \
  > "$OUT/indexes.sql"

if [[ "$REPLICA" == 1 ]]; then
  echo "→ done (replica: production measurements left untouched). Review and commit infra/postgres/extracted/"
  exit 0
fi

# ---------------------------------------------------------------------------
# Scheduled jobs. pg_cron lives in the `cron` schema on the Supabase instance.
# ---------------------------------------------------------------------------
q "select jobid||'|'||jobname||'|'||schedule||'|'||active||'|'
       ||replace(command, E'\n', ' ')
   from cron.job order by jobid;" > "$OUT/cron-jobs.txt"

# ---------------------------------------------------------------------------
# Storage inventory — sizes the R2 copy in Phase 4 and gives the reconciliation
# target for `rclone check`.
# ---------------------------------------------------------------------------
q "select bucket_id||'|'||count(*)||'|'||coalesce(sum((metadata->>'size')::bigint),0)
   from storage.objects group by bucket_id order by 1;" \
  > "$OUT/storage-summary.txt"

q "select bucket_id||E'\t'||name||E'\t'||coalesce(metadata->>'size','')||E'\t'
       ||coalesce(metadata->>'mimetype','')||E'\t'||created_at
   from storage.objects order by bucket_id, name;" \
  > "$OUT/storage-objects.tsv"

q "select id||'|'||name||'|'||public||'|'||coalesce(file_size_limit::text,'')
   from storage.buckets order by id;" > "$OUT/storage-buckets.txt"

# ---------------------------------------------------------------------------
# Phase 0.3 — auth inventory, AGGREGATES ONLY.
#
# Deliberately no rows: the plan's `COPY (SELECT ... FROM auth.users) TO` would
# put 22 bcrypt password hashes plus every user's email and phone number into
# git history, where they are effectively unrevocable. The row-level export is
# a separate script that writes outside the repository — export-auth-users.sh.
#
# What has to be true before Phase 2 can start is answered by the aggregates:
#   * every password hash is bcrypt (Better Auth can verify those directly, so
#     users keep their passwords; anything else means writing a verifier)
#   * no user is missing a profile and no profile is missing a user (the
#     zero-orphan gate for the Phase 2 import)
#   * how many OAuth identities must survive (a lost Google link does not fail
#     loudly — it silently creates a duplicate account on next sign-in)
# ---------------------------------------------------------------------------
{
  echo "# Aggregates only — no rows, no hashes, no PII. Safe to commit."
  echo "# Generated by extract-live-sql.sh; see export-auth-users.sh for the row export."
  echo
  echo "[password hash algorithms]"
  psql "$DIRECT_URL" -X -A -t --no-psqlrc -F'|' -c \
    "select 'bcrypt-\$'||split_part(encrypted_password,'\$',2) as algo,
            'cost='||split_part(encrypted_password,'\$',3) as cost,
            count(*)
     from auth.users where encrypted_password is not null
     group by 1,2 order by 1,2;"
  echo
  echo "[user counts]"
  psql "$DIRECT_URL" -X -A -t --no-psqlrc -F'|' -c \
    "select 'total', count(*) from auth.users
     union all select 'with_password', count(encrypted_password) from auth.users
     union all select 'email_set', count(email) from auth.users
     union all select 'phone_set', count(phone) from auth.users
     union all select 'email_confirmed', count(email_confirmed_at) from auth.users
     union all select 'phone_confirmed', count(phone_confirmed_at) from auth.users
     union all select 'banned', count(banned_until) from auth.users
     union all select 'soft_deleted', count(deleted_at) from auth.users
     union all select 'mfa_factors', count(*) from auth.mfa_factors;"
  echo
  echo "[oauth identities by provider]"
  psql "$DIRECT_URL" -X -A -t --no-psqlrc -F'|' -c \
    "select provider, count(*) from auth.identities group by provider order by provider;"
  echo
  echo "[referential integrity — both must be 0]"
  psql "$DIRECT_URL" -X -A -t --no-psqlrc -F'|' -c \
    "select 'users_without_profile',
            (select count(*) from auth.users u
              left join public.profiles p on p.id = u.id where p.id is null)
     union all
     select 'profiles_without_user',
            (select count(*) from public.profiles p
              left join auth.users u on u.id = p.id where u.id is null);"
} > "$OUT/auth-inventory.txt"

# ---------------------------------------------------------------------------
# Row counts per table — the verification target for the Phase 1 data load and
# the Phase 11 cutover. Exact counts, not reltuples estimates.
# ---------------------------------------------------------------------------
psql "$DIRECT_URL" -X -A -t --no-psqlrc -c "
  select string_agg(
    format('select %L as table_name, count(*) as n from public.%I', relname, relname),
    E'\nunion all\n' order by relname)
  from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
  where ns.nspname = 'public' and c.relkind = 'r';" \
  | psql "$DIRECT_URL" -X -A -t --no-psqlrc -F '|' -f - \
  | sort > "$OUT/table-rowcounts.txt"

echo "→ done. Review and commit infra/postgres/extracted/"
