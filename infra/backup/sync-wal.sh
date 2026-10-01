#!/usr/bin/env bash
# Ships whatever `archive_command` has written to the shared `walarchive`
# volume (see infra/postgres/postgresql.conf) up to R2, every 5 minutes —
# §13.4's "5-minute WAL archiving" / point-in-time recovery. `rclone copy`
# only transfers what's new, so re-running this on a partial failure is safe.
set -euo pipefail

: "${R2_BACKUP_BUCKET:?e.g. gezalink-backups}"

rclone copy /walarchive "r2:${R2_BACKUP_BUCKET}/wal/" --min-age 10s
