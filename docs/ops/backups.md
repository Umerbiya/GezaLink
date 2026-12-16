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
| 2026-12-16 | a fresh `pg_dump -Fc` of production (1.3 MB, 2,026 entries, 135 migrations recorded, newest `20261216100000_v2_flag_cleanup`), taken with the apps running; **not a nightly from R2, because production has none (see below)** | the VPS host, throwaway container beside staging (`--port 55436`) | 27 s / 11 s (no R2 fetch) | PASS: 14 structural checks, 130 tables and 4,775 rows restored, equal to production's totals taken just after; no container or volume left behind. First attempt failed on the script's role regex (`archive_reader`, fixed); log in `docs/dec_13/dr/restore-drill.log` |

## Recovery objectives (what is observed, not promised)

- **RTO** is the time from "restore" to "the apps answer": fetch the dump, `pg_restore`, check, start `api`, `scheduler`, `portal`. The drill measures the first three. Starting the apps and the health check are not drilled; `release_runbook.md` B.10 (W6) estimates them at 5 to 10 minutes. The time to notice and decide is not counted.
- **RPO** is how much is lost: everything written after the dump. The nightly runs at 02:00 UTC, so up to about 24 hours. WAL is shipped to R2 `wal/` every five minutes, which would allow a point-in-time restore to within minutes, **but replaying it is not scripted and has never been tested**: do not quote the WAL's figure until it has been.
- **Observed (dec-13 R5.5, 2026-12-16):**
  - **RTO, restore only: 27 s** for production's 1.3 MB dump (11 s of it `pg_restore -j 4`), on the shared 4-vCPU VPS. Add 5 to 10 minutes to start `api`, `scheduler` and `portal` and check health (the B.10 W6 estimate, not drilled): **about 6 to 11 minutes at today's size.** A restore from R2 would add the download, which was not measured because no backup is there. The time grows with the data; the S7.2 fixture (1.35 M rows) took 129 s.
  - **RPO: not bounded today.** Production has **no nightly dump** (next section), so what a restore would bring back is the newest manual dump: `/opt/gezalink-backups/pre-deploy-20261212T090146Z.dump`, four days old on 2026-12-16. With the nightly running it would be up to 24 hours. The WAL archive on the host (49.5 GB, never shipped, no base backup to replay it on) gives nothing: the point-in-time claim of the design is **not available**.

## What production actually has (checked 2026-12-16, dec-13 R5.5)

The table at the top describes the design. On production **none of the backup service is running**: there is no `gezalink-prod-backup` container (the image `gezalink-prod-backup:latest` was built on 2026-12-12 and carries the whole-database script), no `infra/env/backup.env`, no cron or timer, and **the R2 bucket `gezalink-backups` did not exist** (it was created empty and private on 2026-12-16 by the agent; no credential for it exists yet). The only dumps are the manual pre-deploy ones in `/opt/gezalink-backups` (newest `pre-deploy-20261212T090146Z.dump`, 1.2 MB).

**The WAL archive is filling the host's disk.** The production Postgres runs with `archive_mode = on`, `archive_timeout = 300` and copies a 16 MB segment to the `gezalink-prod_walarchive` volume every five minutes, idle or not (about 4.6 GB a day). Nothing ships or prunes it: 49.2 GB and 3,151 segments at 06:00 UTC, 49.5 GB at 07:45 UTC, on a disk with 20 GB free (87% used) that production shares with other stacks, so **about four days remain from 2026-12-16** unless something changes. Starting the backup service does not fix it by itself: it mounts the volume read-only and `rclone copy`s, so it would first upload 49 GB and then still never prune. Because the nightly is a logical `pg_dump` and no base backup exists, these segments cannot be replayed on anything. The decision (prune what is there, then either stop archiving or make the backup service prune what it has shipped) is the owner's; it is recorded in `docs/dec_13/deviations.md`, R5.5.

## Alerts

`apps/scheduler` reads `GET /internal/cron/health` every 10 minutes and POSTs each problem and each recovery to `ALERT_WEBHOOK_URL` as `{"text": "..."}` (`infra/env/scheduler.env`, per server, never committed; recreate the container to change it, `restart` does not re-read the file). Use **one webhook per environment**: the text carries no environment name. Two gaps, both known:

- **The health route fails while a job holds its lock** (found by the R5.5 alert test). `GET /internal/cron/health` answers HTTP 500 (`Cannot read properties of null (reading 'getTime')`, `cron-health.ts` `lock.held_since`) whenever a poll lands while a job holds its advisory lock: the query reads `pg_stat_activity` after `SET ROLE service_role`, which hides other sessions' times, so `held_since` is NULL. The scheduler polls at minutes ending in 0, which are also when `offer-expiry` (:20, :50), `notify-saved-searches` (:30) and the hourly jobs run: 4 of the 5 polls in the test failed, each a false `cron-health unreachable` alert, and a recovery waited for a poll that did not collide (07:40). Production runs this code. The fix is in `apps/api` (treat an unknown `held_since` as "not known to be stuck", with a test) and is not in R5.5's files.
- **A dead scheduler is silent.** The process that runs the jobs is also the one that reads the report and sends the alert, so when it stops nothing is sent; the first alert comes after it is started again and finds the jobs stale. Nothing outside the stack watches it.
- **A failed backup is silent.** `infra/backup/run.sh` logs `backup-full.sh failed` and retries within the 02:00 hour; no alert follows. The check is the age of the newest object in `daily/` (`rclone lsl "r2:$R2_BACKUP_BUCKET/daily/"`), which is what the drill prints.

## A real restore, in order

1. Stop `portal`, `api` and `scheduler` (`docker compose -p gezalink-prod ... stop portal api scheduler`), so nothing writes during the restore.
2. Take a dump of whatever is there now, even if it looks broken.
3. Restore into a fresh database on the same server: roles first (`provision-selfhost-db.sh`), then `pg_restore -d gezalink -j 4 <dump>` keeping owners and privileges (no `--no-owner`, no `--no-privileges`).
4. Run `restore-drill.sh`'s checks against it (the same SQL), then `prisma migrate status` with `DIRECT_URL` set inline to it: the release you start must match the migrations recorded.
5. Start `api`, then `scheduler`, then `portal`. Check `GET /internal/cron/health` (with the cron secret) before calling it done.
6. Write down what was lost: everything after the dump's time unless the WAL was replayed (point-in-time recovery from `wal/` is not scripted yet).
