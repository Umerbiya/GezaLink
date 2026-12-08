#!/usr/bin/env bash
# One nightly full dump, shipped to R2, with the §13.4 retention policy
# (7 daily, 4 weekly, 12 monthly). Called by run.sh; safe to run by hand too:
#
#   docker compose -f infra/docker-compose.prod.yml exec backup backup-full.sh
set -euo pipefail

: "${BACKUP_DATABASE_URL:?direct (non-pooled) superuser connection string — pg_dump needs a full session, not a pgBouncer transaction-pooled one}"
: "${R2_BACKUP_BUCKET:?e.g. gezalink-backups}"

log() { printf '[backup-full] %s %s\n' "$(date -u +%FT%TZ)" "$1"; }

stamp="$(date -u +%F)"
dow="$(date -u +%u)"    # 1 = Monday .. 7 = Sunday
dom="$(date -u +%d)"

dump_file="/tmp/gezalink-${stamp}.dump"

# The whole database, not a schema list (v2 S7.2). The Phase 10 dump named `public` and `auth`, which was the
# whole schema then; v2 S2.2 added `archive_v1` (the read-only v1 archive, kept on purpose and read by S4.1's
# migration), and a schema list silently leaves out whatever is added next. Roles are cluster objects and are
# never in a dump: infra/postgres/ci/roles.sql and provision-selfhost-db.sh create them, and restore-drill.sh
# makes stand-ins for every role the dump names so its grants restore.
log "dumping the whole database from \$BACKUP_DATABASE_URL"
pg_dump -Fc "$BACKUP_DATABASE_URL" -f "$dump_file"

log "uploading to r2:${R2_BACKUP_BUCKET}/daily/"
rclone copyto "$dump_file" "r2:${R2_BACKUP_BUCKET}/daily/gezalink-${stamp}.dump"

if [[ "$dow" == "7" ]]; then
  log "Sunday — also promoting to weekly/"
  rclone copyto "$dump_file" "r2:${R2_BACKUP_BUCKET}/weekly/gezalink-${stamp}.dump"
fi

if [[ "$dom" == "01" ]]; then
  log "1st of the month — also promoting to monthly/"
  rclone copyto "$dump_file" "r2:${R2_BACKUP_BUCKET}/monthly/gezalink-${stamp}.dump"
fi

rm -f "$dump_file"

prune() {
  local prefix="$1" keep="$2"
  # Oldest-first listing, drop everything past the retention count. Plain
  # `head -n $N` (not GNU's `-n -N`), because the backup image's userland is
  # Alpine/busybox, whose `head` doesn't support a negative count.
  local all total drop stale
  # `|| true` on the whole pipeline, not just this assignment: under
  # `pipefail`, `rclone lsf | sort` propagates rclone's exit status even
  # though `sort` itself succeeds, and `weekly/`/`monthly/` legitimately
  # don't exist yet until the first Sunday/1st-of-the-month promotion — that
  # must read as "nothing to prune," not abort the whole nightly run.
  all="$(rclone lsf "r2:${R2_BACKUP_BUCKET}/${prefix}/" 2>/dev/null | sort || true)"
  total="$(printf '%s\n' "$all" | grep -c . || true)"
  drop=$(( total - keep ))
  [[ "$drop" -le 0 ]] && return 0
  stale="$(printf '%s\n' "$all" | head -n "$drop")"
  [[ -z "$stale" ]] && return 0
  while IFS= read -r name; do
    [[ -z "$name" ]] && continue
    log "pruning ${prefix}/${name} (past the ${keep}-copy retention window)"
    rclone deletefile "r2:${R2_BACKUP_BUCKET}/${prefix}/${name}"
  done <<< "$stale"
}

prune daily 7
prune weekly 4
prune monthly 12

log "done"
