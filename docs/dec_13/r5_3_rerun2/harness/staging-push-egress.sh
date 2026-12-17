#!/usr/bin/env bash
# R5.3 C5.7: open and close the ONE staging egress exception a real-device push test needs (exp.host). NOT RUN: it waits for the owner's
# approval of this exact change (docs/dec_13/r5_3_external_checks.md section 5a).
#
#   staging-push-egress.sh status   read only: the override line and what the api container resolves exp.host to
#   staging-push-egress.sh open     comment out the single `exp.host:0.0.0.0` line, recreate api, scheduler, portal (staging project only)
#   staging-push-egress.sh close    put the line back from the backup `open` made, recreate the same three, verify 0.0.0.0 again
#
# Staging only, by construction: the file edited is /opt/gezalink-staging/infra/docker-compose.staging.override.yml, which production never
# loads (production's project is `gezalink-prod`, built from /opt/gezalink-deploy), and every compose call here is `-p gezalink-staging`.
# Nothing is rebuilt; env and compose only. SMS and e-mail gateway lines (africastalking, smsethiopia, resend) are not touched.
set -euo pipefail
H=${STAGING_HOST:-161.97.86.152}
DIR=/opt/gezalink-staging
F=infra/docker-compose.staging.override.yml
LINE='exp.host:0.0.0.0'
ssh "$H" bash -s -- "${1:-status}" "$DIR" "$F" "$LINE" <<'REMOTE'
set -euo pipefail
cmd=$1 dir=$2 f=$3 line=$4
cd "$dir"
DC="docker compose -p gezalink-staging -f infra/docker-compose.prod.yml -f $f"
resolve() { docker exec gezalink-staging-api-1 getent hosts exp.host 2>&1 | head -1 || true; }
state() { grep -n "exp.host" "$f"; echo "api resolves exp.host -> $(resolve)"; }
recreate() { $DC up -d --no-build --no-deps api scheduler portal 2>&1 | tail -6; }
case "$cmd" in
  status) state ;;
  open)
    grep -q "^  - \"$line\"" "$f" || { echo "refusing: the active line is not there (already open?)"; state; exit 1; }
    cp -p "$f" "$f.before-push"
    sed -i "s|^  - \"$line\"|  # - \"$line\"   # OPEN for the C5.7 push test; \`staging-push-egress.sh close\` restores it|" "$f"
    $DC config -q && echo "compose file parses"
    recreate; echo "--- $(date -u +%FT%TZ) OPEN"; state ;;
  close)
    [ -f "$f.before-push" ] || { echo "refusing: no backup $f.before-push (not opened by this script?)"; exit 1; }
    cp -p "$f.before-push" "$f"
    $DC config -q && echo "compose file parses"
    recreate; echo "--- $(date -u +%FT%TZ) CLOSED"; state
    resolve | grep -q '^0.0.0.0' && echo "exp.host is blocked again" || { echo "NOT BLOCKED: check now"; exit 2; }
    rm -f "$f.before-push" ;;
  *) echo "usage: $0 status|open|close"; exit 64 ;;
esac
REMOTE
