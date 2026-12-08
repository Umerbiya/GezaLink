# Backups and the restore drill

Owner: whoever is on call for the VPS. Written in S7.2 (`docs/nov_30/stage_7_status.md`).

## What is backed up

| What | How | Where | Kept |
|---|---|---|---|
| The whole `gezalink` database (every schema: `public`, `auth`, `archive_v1`, ...) | `pg_dump -Fc`, nightly at 02:00 UTC, by the `backup` service (`infra/backup/backup-full.sh`) | R2 `r2:$R2_BACKUP_BUCKET/daily/` (Sunday's copy also in `weekly/`, the 1st's in `monthly/`) | 7 daily, 4 weekly, 12 monthly |
| WAL | `archive_command` to the `walarchive` volume, shipped every 5 minutes (`infra/backup/sync-wal.sh`) | R2 `wal/` | as `sync-wal.sh` prunes |
| Media and documents | R2 itself (two buckets, see `CLAUDE.md`) | R2 | not copied elsewhere |

Until S7.2 the nightly dump named two schemas (`public`, `auth`); `archive_v1`, created at the S2.6 cut-over, was not in any nightly dump. The dump is now of the whole database.

Roles are cluster objects and are never in a dump. On a new server they come from `infra/scripts/provision-selfhost-db.sh` (and `infra/postgres/ci/roles.sql` for `anon`, `authenticated`, `service_role` and the `auth` shim).

## The restore drill (quarterly, and after any change to the backup scripts)

```bash
# the newest nightly dump from R2 (rclone configured as in infra/env/backup.env)
R2_BACKUP_BUCKET=gezalink-backups RCLONE_CONFIG_R2_TYPE=s3 ... infra/scripts/restore-drill.sh

# or a dump file, and a read-only comparison of every table's row count with a live database
infra/scripts/restore-drill.sh --dump /path/to.dump --compare-url postgres://...
```

It restores into a throwaway `postgres:17` container on port 55434 (removed on exit) **with owners and privileges**, then checks: no half-applied migration, the status guard in `enforce`, the doors, the SECURITY DEFINER functions, row security, the grants the apps depend on (including S7.1's money-table revokes), the `listing_events` partitions, a read as `anon` and as `authenticated`, `archive_v1._manifest` when the schema is there, and the row counts. Exit 0 is a pass. On a live source, a row-count difference can be drift since the dump; the structural checks decide.

Ask before running the comparison against production: it is read-only, but it is a full count of every table.

## Drill log

| Date | Dump | Where | RTO (total / pg_restore) | Result |
|---|---|---|---|---|
| 2026-12-08 | 70 MB dump of the S7.2 load fixture (50,000 listings, 1.35 M rows, 67 tables) | developer laptop, local Docker | 129 s / 69 s | PASS: 13 structural checks, every row count equal to the source |
| | the first production nightly dump from R2 | VPS host | | not run yet (no production backup has been drilled since v2) |

## A real restore, in order

1. Stop `portal`, `api` and `scheduler` (`docker compose -p gezalink-prod ... stop portal api scheduler`), so nothing writes during the restore.
2. Take a dump of whatever is there now, even if it looks broken.
3. Restore into a fresh database on the same server: roles first (`provision-selfhost-db.sh`), then `pg_restore -d gezalink -j 4 <dump>` keeping owners and privileges (no `--no-owner`, no `--no-privileges`).
4. Run `restore-drill.sh`'s checks against it (the same SQL), then `prisma migrate status` with `DIRECT_URL` set inline to it: the release you start must match the migrations recorded.
5. Start `api`, then `scheduler`, then `portal`. Check `GET /internal/cron/health` (with the cron secret) before calling it done.
6. Write down what was lost: everything after the dump's time unless the WAL was replayed (point-in-time recovery from `wal/` is not scripted yet).
