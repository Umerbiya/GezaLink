# Disk cleanup plan for the shared VPS (2026-12-17, R5.3)

**Nothing in this document has been run.** Every command below is a proposal that needs the owner's explicit approval, one item at a time.
The inventory behind it was read only (`docker system df -v`, `docker image inspect`, `docker builder du`, `ls`, `du`, `gzip -c | wc -c` on archive segments, `psql` selects), run over ssh to `161.97.86.152`
on 2026-12-17 between 10:10 and 10:35 UTC. Raw output: `docs/dec_13/r5_3_rerun2/disk/`.

## 0. The numbers that matter

| | |
|---|---|
| Disk | `/dev/sda1` 146 GB, 121 GB used, **25 GB free (84%)** |
| Growth | the production WAL archive adds **about 4.6 GB a day** (273 to 286 segments a day of 16 MiB, 2026-12-12 to 2026-12-16) |
| Time to your 15 GB minimum | **about 2 days** (25 - 15 = 10 GB at 4.6 GB a day), and to full about 5 days, before any build |
| What a production build needs | the api image is 2.0 GB unique, the portal 0.2 GB, the scheduler 1.4 GB; building both images (B.10 P2) adds roughly 4 to 6 GB of images plus cache growth, and the build itself needs working space |

**Free space is a gate for R5.6.** The window may not start a production build below 15 GB free (your absolute minimum), and the run should report `df -h /` immediately before building (it is in B.10 P2).
At today's growth rate that number is reached about 2 days from now unless the WAL archive is dealt with first; nothing else on this list is big enough to change that.

## 1. The WAL archive (the real problem): 55 GB on disk, 58.2 GB by Docker's count

**Resource:** Docker volume `gezalink-prod_walarchive`, path `/var/lib/docker/volumes/gezalink-prod_walarchive/_data`. 3,479 files of 16 MiB, oldest `000000010000000000000001` (2026-10-01), newest `000000010000000D0000009x` (today).
**In use:** yes. The production `postgres` service writes to it through `archive_command = 'test ! -f /walarchive/%f && cp %p /walarchive/%f'`; `pg_stat_archiver` shows 3,386 archived, 0 failed. The `backup` service that would ship it to R2 **does not exist** on production (no container in any state), so nothing reads or prunes it.

**What is in it (measured, read only):**

- **Almost nothing.** Sampled segments compress with `gzip -c` to **23 to 25 KiB of 16,384 KiB** (the first segment, with the initial load, to 2.3 MiB). Of the newest 300 segments, **none** compress to more than 1 MiB. The database is 23 MB and has produced only **120 MB of WAL** since its statistics reset on 2026-12-03 (`pg_stat_wal`). Segments are being forced out every 300 s by `archive_timeout = 300`, mostly zero padding.
  Compressed, the whole archive is roughly 55 GB x (24 / 16,384) = **about 80 MB** (plus the few real ones).
- **It cannot restore anything today.** There is no base backup: no `backup_label` in the data directory, no backup container, and `docs/ops/backups.md` records the same (R5.5, 2026-12-16). WAL is replayed on top of a physical base backup; the existing dumps (`/opt/gezalink-backups/*.dump`) are logical, so they cannot be a replay base.
- No replication slot holds WAL back (`pg_replication_slots`: 0). `wal_keep_size = 0`. `pg_wal` itself is 64 MB.

**Constraints you set:** no manual deletion of WAL files, volumes or backups; no change to archiving or retention settings without a verified recovery plan. This plan respects both: step 1.1 deletes nothing, 1.2 is the recovery plan and is verified before anything else, 1.3 prunes only what that recovery plan proves is not needed, and the settings change (1.4) comes last and separately.

### 1.1 Preserve everything in a compressed copy (no deletion, no setting change)

> **DONE 2026-12-17** (owner approved): `/opt/gezalink-backups/walarchive-20261217.tar.zst`, 38.7 MB, SHA-256 and per-file verification pass; details in `r5_3_wal_recovery.md`. It differs from the command below in two ways: a file list taken first (segments at least 2 minutes old) instead of `tar -C ... .`, and `zstd -6` instead of `-10`.

- **Space:** writes about 0.1 GB to `/opt/gezalink-backups/` (already on the same disk, currently 25 MB); reclaims 0.
- **Impact:** read only on the archive; CPU for a few minutes at low priority on a 4-core shared host (`nice`, `ionice`); no effect on Postgres or any service.
- **Proposed command (run on the host, as the user that owns `/opt/gezalink-backups`):**
  ```
  d=/var/lib/docker/volumes/gezalink-prod_walarchive/_data
  nice -n 19 ionice -c3 tar -C "$d" -cf - . | nice -n 19 zstd -T2 -10 -o /opt/gezalink-backups/walarchive-20261217.tar.zst
  zstd -t /opt/gezalink-backups/walarchive-20261217.tar.zst
  tar -I zstd -tf /opt/gezalink-backups/walarchive-20261217.tar.zst | grep -c '^\./0000'   # must equal: ls "$d" | wc -l
  sha256sum /opt/gezalink-backups/walarchive-20261217.tar.zst > /opt/gezalink-backups/walarchive-20261217.tar.zst.sha256
  ```
  Acceptance: the segment count in the archive equals the count on the volume at the moment of the copy (the volume keeps growing, so compare with the listing taken just before), `zstd -t` passes, the checksum is written.

### 1.2 The recovery plan that makes pruning safe (a base backup, rehearsed first)

> **Scratch rehearsal DONE 2026-12-17** (`harness/wal-rehearsal.sh`, results in `r5_3_wal_recovery.md`). **The production `pg_basebackup` is NOT approved and NOT done**; it and everything after it are in `r5_3_wal_pruning_proposal.md`, which supersedes 1.2 to 1.4 here.

The database is 23 MB, so a physical base backup is about 100 MB and takes seconds. With one, the archive from that moment on **is** a usable point-in-time recovery chain, and everything before the backup's start segment is provably useless.

- **Rehearse on a throwaway Postgres 17 first, not on production.** On the workstation or the staging host: start `postgres:17`, enable `archive_mode`, take `pg_basebackup`, let it archive, restore the base plus archive into a second container with `restore_command` and `recovery_target_time`, and check the data. This is isolated staging-side work and I can do it on request; it needs no approval beyond what you have given for staging.
- **Then, on production (approval needed):**
  ```
  docker exec gezalink-prod-postgres-1 pg_basebackup -U postgres -D /tmp/base-20261217 -Ft -z -X none -c fast -l r56-base
  docker cp gezalink-prod-postgres-1:/tmp/base-20261217 /opt/gezalink-backups/base-20261217
  docker exec gezalink-prod-postgres-1 rm -rf /tmp/base-20261217
  ```
  `pg_hba.conf` already allows `local replication ... trust` and 127.0.0.1, so no setting changes. The backup ends with a `backup_label` naming its start segment (call it `S`); record `S` in `docs/ops/backups.md`.
- **Verify:** restore that base plus the archived segments onto staging (or a scratch container) with `restore_command = 'cp /archive/%f %p'` and confirm the row counts of `listings`, `orders`, `profiles` match production at the target time. Only then go to 1.3.

### 1.3 Prune what the verified recovery chain does not need

- **Space:** reclaims about **54 GB** (every segment older than `S`; keeps those from `S` on).
- **Impact:** none on running services (Postgres only appends); rollback unaffected (the compressed copy from 1.1 still holds the old segments); rebuilds unaffected.
- **Proposed command (the PostgreSQL tool for this, not `rm`), after 1.1 and 1.2 are verified:**
  ```
  docker run --rm -v gezalink-prod_walarchive:/walarchive postgres:17 pg_archivecleanup -n /walarchive <S-from-backup_label>   # dry run: prints what would go
  docker run --rm -v gezalink-prod_walarchive:/walarchive postgres:17 pg_archivecleanup    /walarchive <S-from-backup_label>   # the real one
  ```

### 1.4 Stop the growth (a setting change, separate approval, after 1.2 is verified)

- Option A, **in `postgresql.conf`**: `archive_timeout = 3600` (an hour; 24 segments a day, 0.4 GB a day) or higher. Needs a reload, no restart. The cost is a larger RPO for the archive (up to an hour of WAL not yet archived) which the base backup plus nightly dump already bound.
- Option B: compress at archive time: `archive_command = 'test ! -f /walarchive/%f.zst && zstd -q -3 -o /walarchive/%f.zst %p'` (and `restore_command` with `zstd -d`). Keeps the 5-minute RPO at about 0.3 GB a month. Needs a rehearsal of the restore with compressed segments (1.2) before it is trusted.
- Option C: ship and prune through the existing `infra/backup/sync-wal.sh` plus the `backup` service once the R2 bucket and `backup.env` exist (R5.5 documents they do not). Needs R2 credentials from you.

I recommend 1.1, 1.2 (rehearsal, then production), 1.3, then option B or C. If you want growth stopped at once while the rehearsal runs, option A alone is a one-line reload; it is the only item here that changes a setting, so it is yours to approve.

## 2. Docker build cache: 5.774 GB (5.514 GB private + 0.26 GB shared)

**Identifiers:** 49 records, none in use right now; the largest are `adwgwfpn3cg3wv6ity9ajxh0f` (1.795 GB), `l8p5rxs9rx1jtme7ouab4fl7g` (1.408 GB), four of 316 MB, one of 283 MB, four of 186 MB; every top record was last used about 2 hours ago, i.e. by this session's staging builds (the docker daemon is shared, and the cache is not labelled by project, so a prune clears any project's cache).
**In use:** no. **Impact:** none on running services or rollback. The next build (including B.10 P2's production build) starts cold: the `pnpm install` and `prisma generate` layers are rebuilt, about 5 to 10 minutes longer, and **the cache is rebuilt during that build, so the disk cost comes back**.
**Recommendation: do not prune now.** It keeps the production build fast, and the WAL step makes it unnecessary. If you need the space first:
- **Space:** about 5.5 GB. **Command:** `docker builder prune --filter until=1h -f` does nothing today (everything is under 3 hours old); the plain form is
  ```
  docker builder prune -f
  ```
  or, to keep a working set, `docker builder prune --keep-storage 2GB -f` (reclaims about 3.5 GB).

## 3. Images: Docker reports 10.2 GB reclaimable, but more than half of it is not ours

"Reclaimable" counts every image no running container uses, including other projects'. Inventory with project, use and unique size (what a removal really frees):

| Image (ID) | Project | In use | Unique size | Recommendation |
|---|---|---|---|---|
| `gezalink-prod-api:latest` `1f1ce895f183`, `-portal:latest` `9313b6113137`, `-scheduler:latest` `ddabbb16bb3f` | ours, **production** | yes | 1.97 + 0.19 + 1.26 GB | keep. **Before the release builds, tag them as the rollback target:** `docker tag gezalink-prod-api:latest gezalink-prod-api:pre-r56` (and portal, scheduler). A tag costs no space, and a build of `latest` would otherwise overwrite the only rollback image. Add this to B.10 P2. |
| `gezalink-staging-api:latest`, `-portal:latest`, `-scheduler:latest`, pgbouncer, `postgres:17`, redis, mailpit, node | ours, staging | yes | in use | keep |
| `gezalink-prod-api:pre-v2` `af33dad5d239`, `-scheduler:pre-v2` `8ca4a3bf69b8`, `-portal:pre-v2` `cdf9617fc79e` | ours, production, built 2026-10-21 | no | **1.918 + 1.526 + 0.399 = 3.84 GB** | **Candidate, your decision.** They predate the v2 cut-over of 2026-12-02 and the schema changed (`CLAUDE.md`: old code and the new schema must not run together), so they are not a usable rollback for the current database. Command if you agree: `docker rmi gezalink-prod-api:pre-v2 gezalink-prod-scheduler:pre-v2 gezalink-prod-portal:pre-v2`. Impact: none on running services; loses the ability to start the pre-v2 code (which needs the pre-v2 database, now only in `archive_v1` and the 2026-12-02 dump). |
| `gezalink-prod-backup:latest` `de7bb91a802c` | ours | no (service not running) | 0.59 GB | keep: it is the image of the backup service, which production does not run yet (`docs/ops/backups.md`) |
| `gezalink-staging-portal:overlay` `2c1c68d78be3` | ours | no | 5 MB | not worth removing |
| untagged `2338f630dad4` (labels: project `gezalink-staging`, service `portal`, 2026-12-15) | ours | no | 13 kB | not worth removing |
| `grafana/k6:latest` `3d8e5c7f1d53`, `alpine:latest` `deacde40308b` | ours (load scripts) | no | 98 MB, 0.1 MB | keep |
| untagged `07616aebb7e7`, `b818c12662b7`, `76f682ff3a0c` (next start, labels `v1.0.3`, `v1.0.4`) and `90c8233660bb` (gunicorn) | **dtfms (another project)** | no | 0.75 + 0.76 + 1.61 + 1.52 = **4.64 GB** | not ours: not touched. The dtfms owner can remove them with `docker rmi <id>` each. |
| `dtfms/frontend:prev`, `dtfms/backend:prev` | dtfms | no | 0.75 + 0.29 GB | not ours |
| everything else (`custom-erpnext`, `rental-*`, `postgres:15/16`, `clamav`, `registry`, ...) | other projects | yes | in use | not ours |

**Never run** `docker system prune`, `docker image prune` or `docker volume prune` here: an unscoped `docker image prune` would also delete the four untagged dtfms images (it removes every dangling image), which are not ours.
**Total that is ours and safely removable:** 3.84 GB (the three `pre-v2` images) if you agree, plus the cache of section 2.

## 4. Logs and temporary files

| Resource | Size | In use | Notes and proposed command |
|---|---|---|---|
| `/var/log/journal` (journald) | 1,008 MB, no `SystemMaxUse` set | yes | host-wide, so the host owner's call. `journalctl --vacuum-size=200M` frees about 800 MB; set `SystemMaxUse=200M` in `/etc/systemd/journald.conf` to stop it growing. |
| Our container logs | largest 22.8 MB (`gezalink-prod-api-1`), 10.1 MB portal, 4.1 MB staging postgres | yes | no action; Docker's `json-file` has no size cap on this host (`daemon.json` has none), so a cap (`max-size`, `max-file`) in the compose files is the durable fix, a change to production's compose file for the release owner. The big logs are erpnext's (257 MB, 250 MB, 129 MB): not ours. |
| `/opt/gezalink-deploy/.turbo/cache` | 4.7 GB | no | a regenerable Turborepo cache inside the deploy tree. It is in `.dockerignore`, so it is **not** sent to builds. Removal frees 4.7 GB with no effect on services or rebuilds: `rm -rf /opt/gezalink-deploy/.turbo/cache`. It sits in the tree you told me never to edit, so it is yours to approve. |
| `/root/.vscode-server` | 4.0 GB | someone's session | not ours. |
| `/var/cache/apt` | 139 MB | no | `apt-get clean`; two old kernels in `/boot` (running `5.15.0-204`): `apt autoremove --purge` frees a few hundred MB; host-wide. |
| `/tmp`, `/var/tmp` | 2.1 MB | | nothing to do. |
| Backups `/opt/gezalink-backups` | 25 MB | | **not touched**; newest dump 2026-12-12 (B.2 takes a new one). |
| Database volumes (`gezalink-prod_pgdata` 115 MB, `gezalink-staging_pgdata` 516 MB, redis) | | yes | **not touched.** |

## 5. What each approval would buy

| Order | Action | Frees | Approval |
|---|---|---|---|
| 1 | 1.1 compressed copy of the archive | 0 (adds 0.1 GB) | yes |
| 2 | 1.2 base-backup rehearsal on a scratch Postgres (mine), then production base backup | 0 | rehearsal: none needed; production step: yes |
| 3 | 1.3 `pg_archivecleanup` | **about 54 GB** | yes, after 2 is verified |
| 4 | 1.4 stop the growth (A, B or C) | prevents 4.6 GB a day | yes, a setting change |
| 5 | `.turbo/cache` | 4.7 GB | yes |
| 6 | `pre-v2` images | 3.84 GB | yes |
| 7 | build cache | 5.5 GB | optional, costs build time |
| 8 | journald vacuum, `apt clean` | about 0.9 GB | host owner |

After 1 to 4 the disk is at about 46% used (121 GB - 54 GB = 67 GB of 146 GB), which clears both your 15 GB minimum and the "prefer 20% free" target with large margin; none of 5 to 8 is needed for the release.
