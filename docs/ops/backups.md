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

It restores into a throwaway `postgres:17` container on port 55434 (removed on exit, with its data volume; pass `--port` when that port is taken, as it is on the VPS that also runs staging) **with owners and privileges**, then checks: no half-applied migration, the status guard in `enforce`, the doors, the SECURITY DEFINER functions, row security, the grants the apps depend on (including S7.1's money-table revokes), the `listing_events` partitions, a read as `anon` and as `authenticated`, `archive_v1._manifest` when the schema is there, and the row counts. It ends with the measured RTO (fetch from R2, `pg_restore`, total) and, for a dump fetched from R2, the dump's age: the RPO a restore of it would have had. Exit 0 is a pass. On a live source, a row-count difference can be drift since the dump; the structural checks decide.

Ask before running the comparison against production: it is read-only, but it is a full count of every table.

## Drill log

| Date | Dump | Where | RTO (total / pg_restore) | Result |
|---|---|---|---|---|
| 2026-12-08 | 70 MB dump of the S7.2 load fixture (50,000 listings, 1.35 M rows, 67 tables) | developer laptop, local Docker | 129 s / 69 s | PASS: 13 structural checks, every row count equal to the source |
| | the newest production nightly dump from R2 | the VPS host, throwaway container beside staging | | **not run yet**: dec-13 R5.5, steps in `docs/dec_13/release_runbook.md` Part E; the row is filled from the owner's output |

## Recovery objectives (what is observed, not promised)

- **RTO** is the time from "restore" to "the apps answer": fetch the dump, `pg_restore`, check, start `api`, `scheduler`, `portal`. The drill measures the first three. Starting the apps and the health check are not drilled; `release_runbook.md` B.10 (W6) estimates them at 5 to 10 minutes. The time to notice and decide is not counted.
- **RPO** is how much is lost: everything written after the dump. The nightly runs at 02:00 UTC, so up to about 24 hours. WAL is shipped to R2 `wal/` every five minutes, which would allow a point-in-time restore to within minutes, **but replaying it is not scripted and has never been tested**: do not quote the WAL's figure until it has been.
- **Observed:** not yet. R5.5 fills this section after the first drill of a production dump (see the drill log above).

## Alerts

`apps/scheduler` reads `GET /internal/cron/health` every 10 minutes and POSTs each problem and each recovery to `ALERT_WEBHOOK_URL` as `{"text": "..."}` (`infra/env/scheduler.env`, per server, never committed; recreate the container to change it, `restart` does not re-read the file). Use **one webhook per environment**: the text carries no environment name. Two gaps, both known:

- **A dead scheduler is silent.** The process that runs the jobs is also the one that reads the report and sends the alert, so when it stops nothing is sent; the first alert comes after it is started again and finds the jobs stale. Nothing outside the stack watches it.
- **A failed backup is silent.** `infra/backup/run.sh` logs `backup-full.sh failed` and retries within the 02:00 hour; no alert follows. The check is the age of the newest object in `daily/` (`rclone lsl "r2:$R2_BACKUP_BUCKET/daily/"`), which is what the drill prints.

## A real restore, in order

1. Stop `portal`, `api` and `scheduler` (`docker compose -p gezalink-prod ... stop portal api scheduler`), so nothing writes during the restore.
2. Take a dump of whatever is there now, even if it looks broken.
3. Restore into a fresh database on the same server: roles first (`provision-selfhost-db.sh`), then `pg_restore -d gezalink -j 4 <dump>` keeping owners and privileges (no `--no-owner`, no `--no-privileges`).
4. Run `restore-drill.sh`'s checks against it (the same SQL), then `prisma migrate status` with `DIRECT_URL` set inline to it: the release you start must match the migrations recorded.
5. Start `api`, then `scheduler`, then `portal`. Check `GET /internal/cron/health` (with the cron secret) before calling it done.
6. Write down what was lost: everything after the dump's time unless the WAL was replayed (point-in-time recovery from `wal/` is not scripted yet).
