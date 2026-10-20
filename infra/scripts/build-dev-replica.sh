#!/usr/bin/env bash
#
# Phase 0.4 — build the local development replica.
#
# Restores the extracted live schema into the local Postgres, applies the
# extracted grants, and baselines Prisma's migration history against it.
#
#   docker compose -f infra/docker-compose.dev.yml up -d
#   infra/scripts/build-dev-replica.sh
#
# WHY A DUMP RESTORE AND NOT `prisma migrate deploy`
#
# The plan assumed the replica could be built by replaying migration files.
# It cannot. Measured on 2026-09-28:
#
#   * 18 live tables — cities, leads, invoices, in_app_notifications,
#     listing_transactions, payout_requests and 12 more — have no CREATE TABLE
#     in ANY .sql file in this repository. They reached production through
#     `prisma db push` or by hand.
#   * The history is order-broken regardless: migration 20260613000004 ALTERs
#     in_app_notifications, which nothing before it creates. `migrate deploy`
#     dies there, 9 migrations into 54.
#   * 102 of the 114 live functions come from the hand-run db/ folders, which
#     `migrate deploy` never reads.
#   * Replaying would also CREATE objects live does not have — the
#     trg_watermark_media triggers and the watermark_retry_15m cron job, both
#     of which POST to a Supabase Edge Function that no longer exists.
#
# The live database is the only complete source of truth. That is a finding,
# not a workaround — Phase 1 must migrate from a dump for the same reason.
#
# Re-runnable: drops and recreates the public/auth/storage schemas each time.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EXTRACTED="$HERE/../postgres/extracted"
DB_URL="${DEV_DATABASE_URL:-postgres://gezalink:devpassword@localhost:55432/gezalink}"

if [[ ! -f "$EXTRACTED/live-schema.sql" ]]; then
  echo "error: $EXTRACTED/live-schema.sql is missing." >&2
  echo "       Run infra/scripts/extract-live-sql.sh against the live database first." >&2
  exit 1
fi

echo "→ target: ${DB_URL%%\?*}"

# --- wait for the container to accept connections --------------------------
for _ in $(seq 1 60); do
  if psql "$DB_URL" -X -q -c 'select 1' >/dev/null 2>&1; then break; fi
  sleep 1
done
psql "$DB_URL" -X -q -c 'select 1' >/dev/null

# --- reset ------------------------------------------------------------------
# Dropped but NOT recreated: the dump opens with its own `CREATE SCHEMA public`
# (and auth, and storage), so pre-creating any of them makes the restore fail
# on line 33. Dropping public also drops the pg_net shim that 01-extensions.sql
# installed there, which is why it is reinstated after the restore.
echo "→ resetting schemas"
psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 <<'SQL'
DROP SCHEMA IF EXISTS public  CASCADE;
DROP SCHEMA IF EXISTS auth    CASCADE;
DROP SCHEMA IF EXISTS storage CASCADE;
SQL

# --- restore the live structure --------------------------------------------
# ON_ERROR_STOP is deliberately on: a partially-restored replica that looks
# healthy is worse than no replica.
echo "→ restoring live schema"
psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -f "$EXTRACTED/live-schema.sql" >/dev/null

echo "→ reinstating schema-level grants and the pg_net shim"
psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 <<'SQL'
GRANT USAGE ON SCHEMA public  TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA auth    TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA storage TO anon, authenticated, service_role;
CREATE EXTENSION IF NOT EXISTS pg_net;
SQL

# --- grants -----------------------------------------------------------------
# Dumped with --no-acl (the live ACLs name Supabase-internal roles like
# supabase_admin that do not exist here), so grants are applied from the
# separately-extracted files, which only ever name the three roles we create.
echo "→ applying grants"
for f in grants-table.sql grants-sequence.sql grants-routine.sql; do
  [[ -s "$EXTRACTED/$f" ]] || continue
  psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -f "$EXTRACTED/$f" >/dev/null
done

# --- baseline Prisma's migration history ------------------------------------
# The replica now matches live structurally, so every migration is, by
# definition, already applied. Recording them prevents `prisma migrate dev`
# from trying to replay history that cannot replay.
echo "→ baselining migration history"
psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE IF NOT EXISTS _prisma_migrations (
  id                  varchar(36) PRIMARY KEY,
  checksum            varchar(64)  NOT NULL,
  finished_at         timestamptz,
  migration_name      varchar(255) NOT NULL,
  logs                text,
  rolled_back_at      timestamptz,
  started_at          timestamptz  NOT NULL DEFAULT now(),
  applied_steps_count integer      NOT NULL DEFAULT 0
);
SQL

MIGRATIONS_DIR="$HERE/../../packages/database/prisma/migrations"
# P2.6: migrations dated at or before the extraction are inside the dump (the baseline stands for
# all of them); newer ones are NOT, so they are applied for real, in order, instead of being
# recorded as applied without running (which left the replica silently behind production's plan).
CUTOFF="$(sed -n 's/^extracted_at_utc *= *//p' "$EXTRACTED/EXTRACTION.txt" | tr -d '-:TZ' | cut -c1-14)"
for dir in "$MIGRATIONS_DIR"/*/; do
  name="$(basename "$dir")"
  [[ -f "$dir/migration.sql" ]] || continue
  if [[ "${name:0:14}" -gt "$CUTOFF" ]]; then
    echo "→ applying $name"
    psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -1 -f "$dir/migration.sql" >/dev/null
  fi
  checksum="$(sha256sum "$dir/migration.sql" | cut -d' ' -f1)"
  psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 \
    -v name="$name" -v checksum="$checksum" <<'SQL' >/dev/null
INSERT INTO _prisma_migrations (id, checksum, migration_name, finished_at, applied_steps_count)
SELECT gen_random_uuid()::text, :'checksum', :'name', now(), 0
WHERE NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = :'name');
SQL
done

# --- report -----------------------------------------------------------------
echo
echo "→ replica contents"
psql "$DB_URL" -X -A -t -F' ' <<'SQL'
select 'tables    ', count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind='r'
union all select 'views     ', count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind in ('v','m')
union all select 'functions ', count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.prokind='f'
union all select 'secdef fns', count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.prosecdef and p.prokind='f'
union all select 'rls tables', count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind='r' and c.relrowsecurity
union all select 'policies  ', count(*) from pg_policies where schemaname='public'
union all select 'migrations', count(*) from _prisma_migrations;
SQL

echo
echo "→ done. Compare against infra/postgres/extracted/ with verify-schema-drift.sh"
