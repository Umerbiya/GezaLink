#!/usr/bin/env bash
# Entrypoint for the `backup` service in infra/docker-compose.prod.yml.
#
# A plain loop, not a cron daemon — this container's only job is these two
# schedules, `restart: unless-stopped` already gives it a supervisor, and
# apps/scheduler already established the "no extra scheduling dependency"
# pattern for this codebase (its own header: "no @Gezalink/api/@Gezalink/
# database dependency of its own — it only needs fetch and a clock").
#
#   */5  → sync-wal.sh    (§13.4's "5-minute WAL archiving")
#   0 2  → backup-full.sh (nightly pg_dump; 02:00 container-local time,
#                          picked to land after the portal's own 0 2 →
#                          listing-lifecycle cron job, see apps/scheduler/
#                          src/schedule.ts, so the dump isn't racing it)
set -euo pipefail

log() { printf '[backup] %s %s\n' "$(date -u +%FT%TZ)" "$1"; }

last_full_day=""

while true; do
  sync-wal.sh || log "sync-wal.sh failed — will retry next tick"

  today="$(date -u +%F)"
  hour="$(date -u +%H)"
  if [[ "$hour" == "02" && "$today" != "$last_full_day" ]]; then
    if backup-full.sh; then
      last_full_day="$today"
    else
      log "backup-full.sh failed — will retry at the next 02:00 tick"
    fi
  fi

  sleep 300
done
