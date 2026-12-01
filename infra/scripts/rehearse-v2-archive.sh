#!/usr/bin/env bash
#
# v2 S2.2 — rehearse the archive migration on a LOCAL replica, end to end, including the rollback drill.
#
#   V2_REHEARSE_DATABASE_URL=postgres://gezalink:devpassword@localhost:55432/gezalink_s22 \
#     infra/scripts/rehearse-v2-archive.sh [--prisma] [--keep-dump <path>]
#
# What it does, in order:
#   1. pg_dump -Fc of the replica (the "pre-migration dump": the same artefact S2.6 takes of production first);
#   2. verify-v2-migration.sh snapshot  (source row counts and the discoverable set, before);
#   3. applies packages/database/prisma/migrations_archive/20261201100000_v2_archive (psql -1 by default; --prisma runs
#      `prisma migrate deploy` with DIRECT_URL set inline to the replica, which is what production will do);
#   4. verify-v2-migration.sh verify    (manifest = source counts, and the rest);
#   5. RESTORE DRILL: drops the database and restores it from the dump taken in step 1, then runs
#      verify-v2-migration.sh restored (every table back with its snapshot count, archive_v1 gone);
#   6. applies the migration a second time on the restored database and verifies again, so the rehearsal ends in the
#      migrated state and has shown that the rollback leaves the database re-migratable.
#
# SAFETY. The host must be local, the database must be the pre-archive v1 schema, and the script never reads a
# .env: the URL comes only from V2_REHEARSE_DATABASE_URL. Step 5 DROPS THE DATABASE it is given, so point it at a
# scratch copy (CREATE DATABASE gezalink_s22 TEMPLATE gezalink_s21), never at the long-lived replica you want to keep.
# pg_dump / pg_restore run inside the dev Postgres container (V2_REHEARSE_CONTAINER, default gezalink-dev-postgres)
# so the client version matches the server (the host client is older than Postgres 17).

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
VERIFY="$HERE/verify-v2-migration.sh"
MIG_NAME=20261201100000_v2_archive
MIG="$REPO/packages/database/prisma/migrations_archive/$MIG_NAME/migration.sql"
CONTAINER="${V2_REHEARSE_CONTAINER:-gezalink-dev-postgres}"

USE_PRISMA=0 KEEP_DUMP=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --prisma) USE_PRISMA=1 ;;
    --keep-dump) KEEP_DUMP="${2:?--keep-dump needs a path}"; shift ;;
    -h|--help) sed -n '2,28p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done

URL="${V2_REHEARSE_DATABASE_URL:-}"
[[ -n "$URL" ]] || { echo "error: set V2_REHEARSE_DATABASE_URL to a LOCAL scratch database (see the header)" >&2; exit 2; }
HOST="$(printf '%s' "$URL" | sed -E 's#^[a-z]+://([^@/]*@)?(\[[^]]+\]|[^:/?]+).*#\2#')"
case "$HOST" in localhost|127.0.0.1) ;; *) echo "error: host '$HOST' is not local. This script drops the database; it never runs against anything else." >&2; exit 2 ;; esac
DB="$(printf '%s' "${URL%%\?*}" | sed -E 's#.*/([^/]+)$#\1#')"
ADMIN_URL="${URL%/*}/postgres"
USER_="$(printf '%s' "$URL" | sed -E 's#^[a-z]+://([^:@/]*).*#\1#')"
case "$DB" in postgres|gezalink|template0|template1) echo "error: refusing to drop the database '$DB'; use a scratch copy (gezalink_s22)" >&2; exit 2 ;; esac
docker inspect "$CONTAINER" >/dev/null 2>&1 || { echo "error: container '$CONTAINER' is not running" >&2; exit 2; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
DUMP="${KEEP_DUMP:-$WORK/pre-migration.dump}"
SNAP="$WORK/source-counts.snapshot"
q() { psql "$URL" -X -q -v ON_ERROR_STOP=1 -A -t -c "$1"; }

step() { printf '\n\033[1m### %s\033[0m\n' "$*"; }
apply() {
  if [[ "$USE_PRISMA" == 1 ]]; then
    # DIRECT_URL inline wins over the root .env (dotenv never overrides a variable that is already set).
    # S2.5: the migration lives in migrations_archive/; stage it next to the baseline for this one deploy.
    cp -r "$(dirname "$MIG")" "$REPO/packages/database/prisma/migrations/$MIG_NAME"
    ( cd "$REPO/packages/database" && DIRECT_URL="$URL" DATABASE_URL="$URL" npx prisma migrate deploy ) || { rm -rf "$REPO/packages/database/prisma/migrations/$MIG_NAME"; return 1; }
    rm -rf "$REPO/packages/database/prisma/migrations/$MIG_NAME"
  else
    psql "$URL" -X -q -v ON_ERROR_STOP=1 -1 -f "$MIG"
    local sum; sum="$(sha256sum "$MIG" | cut -d' ' -f1)"
    psql "$URL" -X -q -v ON_ERROR_STOP=1 -v name="$MIG_NAME" -v sum="$sum" <<'SQL' >/dev/null
INSERT INTO _prisma_migrations (id, checksum, migration_name, finished_at, applied_steps_count)
SELECT gen_random_uuid()::text, :'sum', :'name', now(), 1
WHERE NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = :'name');
SQL
  fi
}

step "0. preconditions"
[[ "$(q "select count(*) from pg_class where relnamespace='public'::regnamespace and relname in ('customers','listing_transactions','offers','staff_assignments')")" == "4" ]] \
  || { echo "error: $DB does not look like the pre-archive v1 schema" >&2; exit 2; }
[[ "$(q "select count(*) from pg_namespace where nspname='archive_v1'")" == "0" ]] \
  || { echo "error: archive_v1 already exists in $DB; rebuild the scratch copy first" >&2; exit 2; }
echo "database: $DB on $HOST; $(q "select count(*) from public.listings") listings, $(q "select count(*) from public.profiles") profiles"
"$VERIFY" plan

step "1. pre-migration dump"
docker exec "$CONTAINER" pg_dump -U "$USER_" -d "$DB" -Fc > "$DUMP"
echo "$(du -h "$DUMP" | cut -f1) -> $DUMP"

step "2. snapshot of the source counts"
V2_VERIFY_DATABASE_URL="$URL" "$VERIFY" snapshot "$SNAP"

step "3. apply the migration ($([[ "$USE_PRISMA" == 1 ]] && echo 'prisma migrate deploy' || echo 'psql -1'))"
start=$(date +%s.%N); apply; end=$(date +%s.%N)
printf 'applied in %.1fs\n' "$(echo "$end - $start" | bc)"

step "4. verify"
V2_VERIFY_DATABASE_URL="$URL" "$VERIFY" verify "$SNAP"

step "5. restore drill: drop $DB and restore it from the dump"
psql "$ADMIN_URL" -X -q -v ON_ERROR_STOP=1 -c "select pg_terminate_backend(pid) from pg_stat_activity where datname='$DB' and pid <> pg_backend_pid()" >/dev/null
psql "$ADMIN_URL" -X -q -v ON_ERROR_STOP=1 -c "DROP DATABASE \"$DB\"" -c "CREATE DATABASE \"$DB\""
start=$(date +%s.%N)
# pg_restore exits non-zero on harmless "already exists" noise from extensions the new database inherits from template1;
# the real test is the verification that follows.
docker exec -i "$CONTAINER" pg_restore -U "$USER_" -d "$DB" --no-owner < "$DUMP" 2>"$WORK/restore.err" || true
end=$(date +%s.%N)
printf 'restored in %.1fs; %s line(s) on stderr' "$(echo "$end - $start" | bc)" "$(wc -l < "$WORK/restore.err")"
echo; grep -v '^$' "$WORK/restore.err" | head -5 | sed 's/^/    /' || true
V2_VERIFY_DATABASE_URL="$URL" "$VERIFY" restored "$SNAP"

step "6. apply again on the restored database, and verify again"
apply
V2_VERIFY_DATABASE_URL="$URL" "$VERIFY" verify "$SNAP"

echo
echo "REHEARSAL PASSED on $DB: migrate -> verify -> rollback from the dump -> verify rollback -> migrate -> verify."
if [[ -n "$KEEP_DUMP" ]]; then echo "pre-migration dump kept at $KEEP_DUMP"; fi
