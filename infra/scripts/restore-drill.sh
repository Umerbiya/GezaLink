#!/usr/bin/env bash
#
# The restore drill (Phase 10 §13.4, rewritten for v2 in S7.2). An untested backup is not a backup: this restores one into a
# throwaway postgres:17 container, proves the restored database is usable the way the apps use it, and prints the measured RTO.
# It never touches a running stack, and it only READS the source it compares against.
#
#   # the newest nightly dump from R2 (rclone configured through RCLONE_CONFIG_R2_* as in infra/env/backup.env):
#   R2_BACKUP_BUCKET=gezalink-backups infra/scripts/restore-drill.sh
#
#   # a dump file you already have (a pre-migration dump, or one taken for the drill):
#   infra/scripts/restore-drill.sh --dump /opt/gezalink-backups/pre-v2-20261202T062114Z.dump
#
#   # either, and compare every table's row count with a live database (read-only; on a live source a difference can be
#   # drift since the dump, so differences are listed but only the structural checks decide pass or fail):
#   infra/scripts/restore-drill.sh --dump x.dump --compare-url postgres://...
#
# Run it from an operator machine or the VPS host, not from the `backup` container (no Docker socket there, §13.6).
#
# On the VPS that also runs staging, pass `--port 55436` (or any free one): the default, 55434, is the port staging's Postgres
# publishes, and the script refuses to start when the port is taken. (dec-13 R5.5)
#
# What changed in S7.2 and why:
#   - The restore keeps owners and privileges. `--no-owner --no-privileges` threw away the grants that row security, the column
#     grants and the SECURITY DEFINER doors rest on; a database restored that way answers `permission denied` to the app (or,
#     through service_role, ignores the money-table revokes of S7.1). Stand-in NOLOGIN roles are made for every role the dump names.
#   - pg_restore runs inside the postgres:17 container, so the host's client version does not matter (the host's pg_dump is 16 and
#     cannot read a 17 dump).
#   - The check is the v2 schema's, not the Phase 0 v1 row-count snapshot: migrations recorded, the status guard, the doors, the
#     security model (grants, row security, SECURITY DEFINER functions) and a read as `anon` and as `authenticated`.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"

DUMP=""
COMPARE_URL=""
PORT="${DRILL_PORT:-55434}"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dump) DUMP="$2"; shift 2 ;;
    --compare-url) COMPARE_URL="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    -h|--help) sed -n '2,34p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

command -v docker >/dev/null || { echo "docker not found on PATH" >&2; exit 1; }

CONTAINER="gezalink-restore-drill-$$"
WORKDIR="$(mktemp -d)"
# `-v` also removes the container's anonymous data volume: without it every drill leaves a full copy of the restored database
# behind on the host (dec-13 R5.5).
trap 'docker rm -f -v "$CONTAINER" >/dev/null 2>&1 || true; rm -rf "$WORKDIR"' EXIT

if (exec 3<>"/dev/tcp/127.0.0.1/${PORT}") 2>/dev/null; then
  echo "port ${PORT} on 127.0.0.1 is already in use (staging's Postgres publishes 55434): pass --port with a free one" >&2
  exit 1
fi

start_ts=$(date +%s)

if [[ -z "$DUMP" ]]; then
  : "${R2_BACKUP_BUCKET:?set R2_BACKUP_BUCKET (and RCLONE_CONFIG_R2_*), or pass --dump FILE}"
  command -v rclone >/dev/null || { echo "rclone not found on PATH: install it, or pass --dump FILE" >&2; exit 1; }
  # time;size;path, newest name last (the names are gezalink-YYYY-MM-DD.dump). The time is what the RPO is measured from.
  newest="$(rclone lsf --format tsp "r2:${R2_BACKUP_BUCKET}/daily/" | sort -t';' -k3 | tail -n 1)"
  [[ -n "$newest" ]] || { echo "no dump found in r2:${R2_BACKUP_BUCKET}/daily/" >&2; exit 1; }
  dump_time="${newest%%;*}"; latest="${newest##*;}"
  dump_epoch="$(date -d "$dump_time" +%s 2>/dev/null || true)"
  echo "→ fetching r2:${R2_BACKUP_BUCKET}/daily/${latest} (written ${dump_time})"
  fetch_start=$(date +%s)
  rclone copyto "r2:${R2_BACKUP_BUCKET}/daily/${latest}" "$WORKDIR/dump"
  fetch_s=$(( $(date +%s) - fetch_start ))
  DUMP="$WORKDIR/dump"
  LABEL="r2 daily/${latest}"
else
  [[ -f "$DUMP" ]] || { echo "no such dump: $DUMP" >&2; exit 1; }
  LABEL="$DUMP"
fi
echo "→ dump: $LABEL ($(du -h "$DUMP" | cut -f1))"

echo "→ starting a scratch postgres:17 on 127.0.0.1:${PORT} (removed on exit)"
docker run -d --name "$CONTAINER" -e POSTGRES_PASSWORD=drill -e POSTGRES_DB=gezalink \
  -p "127.0.0.1:${PORT}:5432" postgres:17 >/dev/null
for _ in $(seq 1 60); do
  docker exec "$CONTAINER" pg_isready -U postgres -d gezalink >/dev/null 2>&1 && break
  sleep 1
done
sleep 2
docker cp "$DUMP" "$CONTAINER:/tmp/drill.dump" >/dev/null

psqlc() { docker exec -i "$CONTAINER" psql -U postgres -d gezalink -X -q --no-psqlrc -v ON_ERROR_STOP=1 "$@"; }
q() { docker exec -i "$CONTAINER" psql -U postgres -d gezalink -X -q --no-psqlrc -t -A -c "$1"; }

echo "→ roles: roles.sql, then a NOLOGIN stand-in for every other role the dump names"
psqlc < "$REPO/infra/postgres/ci/roles.sql" >/dev/null
docker exec "$CONTAINER" sh -c 'pg_restore --schema-only -f - /tmp/drill.dump' \
  | grep -oE '(OWNER TO|GRANT [A-Za-z0-9, ()_."]+ TO|REVOKE [A-Za-z0-9, ()_."]+ FROM|ROLE) "?[a-z_][a-z0-9_]*"?' \
  | grep -oE '"?[a-z_][a-z0-9_]*"?$' | tr -d '"' | sort -u > "$WORKDIR/roles.txt" || true
while read -r role; do
  [[ -z "$role" || "$role" == "postgres" || "$role" == "public" ]] && continue
  psqlc -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE \"${role}\" NOLOGIN; END IF; END \$\$;" >/dev/null </dev/null
done < "$WORKDIR/roles.txt"
echo "   $(wc -l < "$WORKDIR/roles.txt") role name(s) in the dump"

echo "→ pg_restore (owners and privileges kept)"
restore_start=$(date +%s)
# roles.sql already made the `auth` schema and its functions; the dump's copies of those are the only expected errors.
if ! docker exec "$CONTAINER" pg_restore -U postgres -d gezalink -j 4 /tmp/drill.dump > "$WORKDIR/restore.log" 2>&1; then
  grep -E '^pg_restore: (error|warning)' "$WORKDIR/restore.log" | grep -vE 'schema "auth" already exists|function "(uid|jwt|role|email)" already exists|errors ignored on restore' > "$WORKDIR/restore-errors.log" || true
  if [[ -s "$WORKDIR/restore-errors.log" ]]; then
    echo "   pg_restore reported errors other than the expected auth-shim ones:" >&2
    head -20 "$WORKDIR/restore-errors.log" >&2
    exit 1
  fi
  echo "   (only the expected errors: the auth shim roles.sql already created)"
fi
restore_s=$(( $(date +%s) - restore_start ))
psqlc -c "ANALYZE" >/dev/null

fail=0
check() { # check <label> <sql returning t/f>
  local got; got="$(q "$2" 2>&1 || true)"
  if [[ "$got" == "t" ]]; then printf '   ok    %s\n' "$1"; else printf '   FAIL  %s (%s)\n' "$1" "$got"; fail=$((fail + 1)); fi
}

echo "→ structural checks"
repo_migrations=$(find "$REPO/packages/database/prisma/migrations" -mindepth 1 -maxdepth 1 -type d | wc -l)
applied=$(q "SELECT count(*) FROM public._prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL")
latest_mig=$(q "SELECT migration_name FROM public._prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name DESC LIMIT 1")
echo "   info  migrations recorded: ${applied} (this checkout has ${repo_migrations} in migrations/), newest ${latest_mig}"
check "no failed or half-applied migration" "SELECT NOT EXISTS (SELECT 1 FROM public._prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL)"
check "status guard: every guarded entity in enforce" "SELECT count(*) > 0 AND bool_and(mode = 'enforce') FROM public.workflow_guard_mode"
check "status guard: the trigger is on listings" "SELECT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.listings'::regclass AND tgname = 'trg_listing_transition_guard')"
check "the doors exist (_move_listing, _transition_listing, _move_order, _send_message)" "SELECT count(DISTINCT proname) = 4 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('_move_listing', '_transition_listing', '_move_order', '_send_message')"
check "SECURITY DEFINER functions restored (at least 43)" "SELECT count(*) >= 43 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.prosecdef"
check "row security on profiles, listings, messages, orders" "SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN ('public.profiles'::regclass, 'public.listings'::regclass, 'public.messages'::regclass, 'public.orders'::regclass)"
check "grants kept: authenticated may run _send_message" "SELECT has_function_privilege('authenticated', 'public._send_message(uuid,text,text[],uuid)', 'EXECUTE')"
check "grants kept: anon reads mobile_listings, not profiles" "SELECT has_table_privilege('anon', 'public.mobile_listings', 'SELECT') AND NOT has_table_privilege('anon', 'public.profiles', 'SELECT')"
check "S7.1 money revokes kept: service_role cannot UPDATE orders" "SELECT NOT has_table_privilege('service_role', 'public.orders', 'UPDATE')"
check "listing_events partitions attached" "SELECT count(*) >= 2 FROM pg_inherits WHERE inhparent = 'public.listing_events'::regclass"
as_role_ok() { # as_role_ok <label> <role> <claims json> <sql returning t/f>
  local got
  got="$(printf "BEGIN;\nSET LOCAL ROLE %s;\nSELECT set_config('request.jwt.claims', '%s', true);\n\\pset tuples_only on\n%s;\nROLLBACK;\n" "$2" "$3" "$4" \
    | docker exec -i "$CONTAINER" psql -U postgres -d gezalink -X -q --no-psqlrc -A 2>&1 | tail -n 1)"
  if [[ "$got" == "t" ]]; then printf '   ok    %s\n' "$1"; else printf '   FAIL  %s (%s)\n' "$1" "$got"; fail=$((fail + 1)); fi
}
as_role_ok "a read as anon works (mobile_listings)" anon '{}' "SELECT count(*) >= 0 FROM public.mobile_listings"
some_user="$(q "SELECT id FROM public.profiles WHERE role = 'user' AND status = 'active' LIMIT 1")"
if [[ -n "$some_user" ]]; then
  as_role_ok "a read as authenticated works (current_actor)" authenticated "{\"sub\":\"${some_user}\",\"role\":\"authenticated\"}" "SELECT (SELECT count(*) FROM public.current_actor()) = 1"
fi
if [[ "$(q "SELECT to_regnamespace('archive_v1') IS NOT NULL")" == "t" ]]; then
  check "archive_v1 restored with its manifest" "SELECT count(*) > 0 FROM archive_v1._manifest"
else
  echo "   info  no archive_v1 schema in this dump (expected for a database built from the v2 baseline)"
fi

echo "→ row counts (public and archive_v1)"
count_sql="SELECT n.nspname || '.' || c.relname, (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition AND n.nspname IN ('public', 'archive_v1') ORDER BY 1"
q "$count_sql" | tr '|' ' ' > "$WORKDIR/restored-counts.txt"
tables=$(wc -l < "$WORKDIR/restored-counts.txt")
rows=$(awk '{s += $2} END {print s + 0}' "$WORKDIR/restored-counts.txt")
echo "   ${tables} tables, ${rows} rows restored"
if [[ -n "$COMPARE_URL" ]]; then
  docker run --rm --network host postgres:17 psql "$COMPARE_URL" -X -q -t -A -c "BEGIN READ ONLY; $count_sql; COMMIT;" | grep -v '^\(BEGIN\|COMMIT\)$' | tr '|' ' ' > "$WORKDIR/source-counts.txt"
  diffs=$(diff <(sort "$WORKDIR/source-counts.txt") <(sort "$WORKDIR/restored-counts.txt") | grep -c '^[<>]' || true)
  if [[ "$diffs" -eq 0 ]]; then
    echo "   ok    every table's count equals the source"
  else
    echo "   DIFF  ${diffs} line(s) differ from the source (on a live source this can be drift since the dump):"
    diff <(sort "$WORKDIR/source-counts.txt") <(sort "$WORKDIR/restored-counts.txt") | grep '^[<>]' | head -20 | sed 's/^/         /'
  fi
fi

elapsed=$(( $(date +%s) - start_ts ))
echo
echo "→ measured RTO for this drill: ${elapsed}s (pg_restore ${restore_s}s${fetch_s:+, fetch from R2 ${fetch_s}s}), dump: ${LABEL}"
if [[ -n "${dump_epoch:-}" ]]; then
  age=$(( $(date +%s) - dump_epoch ))
  echo "→ dump age at the end of this drill (the RPO a restore of it would have had): $(( age / 3600 ))h $(( age % 3600 / 60 ))m (written ${dump_time}; the nightly run is 02:00 UTC, so the worst case is about 24h)"
fi
if [[ "$fail" -eq 0 ]]; then
  echo "→ PASS: the restored database is structurally the one the apps expect."
else
  echo "→ ${fail} structural check(s) FAILED: do not trust this backup until they are explained." >&2
fi
echo "Record the run (date, dump, RTO, result) in docs/ops/backups.md."
exit "$fail"
