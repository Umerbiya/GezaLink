#!/usr/bin/env bash
#
# Phase 10 — the quarterly restore drill (docs/api/migration-to-rest-api.md
# §13.4: "schedule a quarterly restore drill: restore last night's dump into a
# scratch DB and run the Phase 1.6 row-count check. Write down the measured
# RTO."). An untested backup is not a backup — this is what tests it.
#
# Pulls the newest daily dump out of R2, restores it into a throwaway
# `postgres:17` container (never the production stack — this script never
# touches infra/docker-compose.prod.yml), runs the same row-count check
# migrate-data.sh and verify-phase1.sh §F use, and prints the elapsed time as
# the measured RTO. The scratch container is removed either way.
#
# Run from an operator's machine or the VPS host — NOT from inside the
# `backup` container, which deliberately has no Docker socket (§13.6:
# "Docker socket not exposed").
#
#   R2_BACKUP_BUCKET=gezalink-backups \
#   RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare \
#   RCLONE_CONFIG_R2_ACCESS_KEY_ID=... RCLONE_CONFIG_R2_SECRET_ACCESS_KEY=... \
#   RCLONE_CONFIG_R2_ENDPOINT=https://<account>.r2.cloudflarestorage.com \
#     infra/scripts/restore-drill.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
EXTRACTED="$REPO/infra/postgres/extracted"

: "${R2_BACKUP_BUCKET:?e.g. gezalink-backups}"
command -v rclone >/dev/null || { echo "rclone not found on PATH — install it or run this on the backup host" >&2; exit 1; }
command -v docker >/dev/null || { echo "docker not found on PATH" >&2; exit 1; }

CONTAINER="gezalink-restore-drill-$$"
WORKDIR="$(mktemp -d)"
trap 'docker rm -f "$CONTAINER" >/dev/null 2>&1 || true; rm -rf "$WORKDIR"' EXIT

start_ts=$(date +%s)

latest="$(rclone lsf "r2:${R2_BACKUP_BUCKET}/daily/" | sort | tail -n 1)"
[[ -n "$latest" ]] || { echo "no dump found in r2:${R2_BACKUP_BUCKET}/daily/" >&2; exit 1; }
echo "→ restoring r2:${R2_BACKUP_BUCKET}/daily/${latest}"
rclone copyto "r2:${R2_BACKUP_BUCKET}/daily/${latest}" "$WORKDIR/dump"

echo "→ starting a scratch postgres:17 (port 55434, discarded on exit)"
docker run -d --name "$CONTAINER" \
  -e POSTGRES_PASSWORD=drill -e POSTGRES_DB=gezalink \
  -p 127.0.0.1:55434:5432 postgres:17 >/dev/null
for _ in $(seq 1 30); do
  docker exec "$CONTAINER" pg_isready -U postgres -d gezalink >/dev/null 2>&1 && break
  sleep 1
done

DRILL_URL="postgres://postgres:drill@localhost:55434/gezalink"
echo "→ pg_restore"
pg_restore -d "$DRILL_URL" --no-owner --no-privileges -j 4 "$WORKDIR/dump" \
  || echo "  (non-fatal warnings from pg_restore are normal — role/extension ownership isn't recreated in the scratch DB)"

echo "→ row-count check against infra/postgres/extracted/table-rowcounts.txt"
q() { psql "$DRILL_URL" -X -q --no-psqlrc -t -A -c "$1"; }
diffs=0
while IFS='|' read -r t expected; do
  [[ -z "$t" ]] && continue
  got="$(q "select count(*) from public.\"$t\"" 2>/dev/null || echo "ERR")"
  if [[ "$got" == "$expected" ]]; then
    printf '   ok    %-34s %s\n' "$t" "$got"
  else
    printf '   DIFF  %-34s snapshot=%s restored=%s\n' "$t" "$expected" "$got"
    diffs=$((diffs + 1))
  fi
done < "$EXTRACTED/table-rowcounts.txt"

end_ts=$(date +%s)
elapsed=$((end_ts - start_ts))

echo
echo "→ measured RTO for this drill: ${elapsed}s (dump: ${latest})"
if [[ "$diffs" -eq 0 ]]; then
  echo "→ PASS — restored row counts match the Phase 0 snapshot on every table."
  echo "  NOTE: the snapshot is a point-in-time baseline, not live — a DIFF here"
  echo "  only means drift since extraction, not necessarily a bad dump. Cross-"
  echo "  check against live counts before treating a DIFF as a backup failure."
else
  echo "→ $diffs table(s) differ from the snapshot — investigate before trusting this backup." >&2
fi

echo "Record this run's elapsed time in the backup runbook (§13.4)."
exit $diffs
