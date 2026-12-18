# Proposal: making the production WAL archive prunable (nothing here is approved or done)

Status: **PROPOSAL, for the owner's decision.** Per the owner's 2026-12-17 decision, no WAL file is pruned, no archiving or retention setting is changed, and no production base backup is taken until this is approved item by item. Evidence so far: `docs/dec_13/r5_3_wal_recovery.md`. The disk context: `docs/dec_13/r5_3_disk_cleanup_plan.md`.

## 1. Why this is time-sensitive

The archive grows by about 4.6 GB a day (273 to 286 forced 16 MiB segments, one per five minutes), so the 25 GB free reaches the 15 GB minimum for production image builds in about **two days**, and the owner's preferred 20% free (29 GB) is already not met. The same archive compresses to 0.07% of its size, which shows it holds almost no information: the cost is padding, not data.

## 2. The owner's six preconditions, and where each stands

| # | Precondition (from the decision) | State | What is needed |
|---|---|---|---|
| 1 | A valid base backup | **missing.** `pg_basebackup` has never been taken; the archive has nothing to replay onto | approval **A** below |
| 2 | The WAL chain verified | partly: segments 1 to `D/9B` on timeline 1 are contiguous (no gap) and every copied file matches its original (`r5_3_wal_recovery.md`). The chain **from the new base's start segment `S`** to the newest segment must be re-checked after 1 | none beyond 1 (read only, on the copy) |
| 3 | A successful restore in an isolated environment | the **procedure** is proven on a scratch Postgres (`wal-rehearsal.sh`); production's own base plus archive is not yet restored | after 1: restore the real base and the archive copy into a `--network none` container |
| 4 | Point-in-time recovery demonstrated | the procedure is proven (recovery stopped before the recorded commit); not yet on production's data | after 1: recover to a target time taken from a timestamped production row (read only on production), and compare counts of `listings`, `orders`, `profiles`, `audit_log` with production at that time |
| 5 | Retention documented | drafted in section 4 | the owner's decision on the numbers |
| 6 | A separate proposal before pruning | this document | the owner's approval of section 5 |

## 3. Approvals requested, each separate

**A. A production base backup (the only production action in this proposal).**
- Command, on the host: `docker exec gezalink-prod-postgres-1 pg_basebackup -U postgres -D /tmp/base-<UTC> -Ft -z -X none -c fast -l r56-base-<UTC> --manifest-checksums=SHA256`, then `docker cp` it to `/opt/gezalink-backups/base-<UTC>` and `docker exec ... rm -rf /tmp/base-<UTC>` (my own temporary directory, named in full).
- What it does to production: connects through the existing `local replication trust` rule (no setting changes), asks for a fast checkpoint (a short burst of writes, a 23 MB database, seconds), reads the data files, writes about 25 to 100 MB. It takes no lock that blocks application queries and needs no downtime. It writes `backup_label` and the start segment `S`.
- Disk: about 0.1 GB, on the same disk (25 GB free).
- Rollback: delete my own `/opt/gezalink-backups/base-<UTC>` and the `/tmp` copy. Nothing in Postgres changes.
- **Must not run during the release window**, and not while another backup or a heavy migration runs.

**B. Verification restores (no production contact, no approval needed beyond section 2 of the decision, listed so it is visible).** From the copy of A and the archive copy: `pg_verifybackup --wal-directory`, a restore into a `--network none` container, a recovery to a recorded target time, a count comparison. Output goes to `docs/dec_13/r5_3_rerun2/wal/`.

**C. Pruning (only after A and B are green, and only on a second explicit yes).**
- Dry run first: `pg_archivecleanup -n <archive> <first segment of the oldest retained base's backup_label>` prints what it would remove; I show you the list and the total.
- What goes: every segment older than the start segment of the oldest retained base backup, about 54 GB. What stays: that segment and everything after it.
- Why it is safe: the segments being removed are unreachable from any base backup (a recovery cannot start before a base's start segment), the compressed copy of all of them stays at `/opt/gezalink-backups/walarchive-20261217.tar.zst` (38.7 MB, checksummed), and B has already shown a restore from base plus archive.
- Rollback: untar the needed segments from the copy back into the volume.
- Command: `pg_archivecleanup <archive> <segment>` run from the production Postgres container's own tools or a throwaway `postgres:17` container that mounts the volume for that one command; I give the exact line with the real segment name after A.

**D. Stopping the growth (a setting change; a fourth, separate approval).** Options, none applied: (1) `archive_timeout = 3600` (24 segments a day, 0.4 GB, an hour of exposure instead of five minutes: the owner's call on the RPO); (2) compress in `archive_command` (the rehearsal shows `gunzip -c` as `restore_command` works; the compressed segments are 98.6% smaller, so the 5-minute interval can stay); (3) ship segments off the host with the existing `sync-wal.sh` and keep a short local window. (2) keeps the finest recovery point at almost no disk cost and is my recommendation, but it needs the verified restore of B first. Changing it is `ALTER SYSTEM` plus `pg_reload_conf()` (no restart), and the rollback is the same two statements with the old value.

## 4. Retention proposed (for the owner to set the numbers)

| What | Keep | Reason |
|---|---|---|
| Base backups | daily for 7 days, weekly for 4 weeks | the database is 23 MB, so a base is about 25 to 100 MB; 11 of them are about 1 GB |
| WAL | from the start segment of the oldest kept base to now, compressed | nothing earlier can be used |
| The 2026-12-17 copy | until the first verified base-plus-archive restore on production data, then until the owner says | the only record of segments 1 to `D/9B` |
| A recovery drill | monthly, on the restore-drill script (`infra/scripts/restore-drill.sh` already exists for the dump; it grows a WAL mode) | an archive that has never been restored is not a backup |

Owner decisions this needs: the recovery point objective (5 minutes now; what is acceptable), how long to keep base backups, whether the base backup is also copied off the host (the dump already is, W2).

## 5. What I will not do without a yes

Run A. Run C. Run D. Delete any file under `/var/lib/docker/volumes/gezalink-prod_walarchive`. Touch the temporary files I left on the host (`/tmp/walarchive-20261217.files`, `/tmp/walverify.py`, `/tmp/walverify.out`, `/tmp/walarchive-20261217.log`), which I will remove with the owner's approval of this proposal or on request.

## 6. Status after the owner's approval of A and the small cleanup (2026-12-18)

- **A done.** `pg_basebackup` (tar, gzip, `-X none`, fast checkpoint, SHA-256 manifest) taken 04:56 UTC; copied to `/opt/gezalink-backups/base-20261218T045619Z/` (6.1 MB, `SHA256SUMS` beside it); the temporary copy inside the container was removed. Start segment `S` = `000000010000000E00000011` (redo LSN `E/11000028`), timeline 1. No setting changed, no downtime.
- **B, first part done.** The base plus the archive was restored in a throwaway `postgres:17` container with `--network none` (archive volume mounted read-only) to the earliest consistent point (`E/11000158`): `listings` 54, `profiles` 23, `orders` 0 and `_prisma_migrations` 142, all equal to production. From `S` the archive has no gap. The scratch container and its directory were removed.
- **Not yet shown:** a recovery to a chosen target time on data written after the base (precondition 4), and the retention numbers (precondition 5). So **C (pruning) and D (stopping the growth) remain unapproved and undone**; the 57 GB archive is untouched.
- **Small cleanup done** (owner-approved, images only, by name, no prune): removed `gezalink-prod-{portal,api,scheduler}:pre-v2`, `gezalink-staging-portal:overlay` and one unused untagged staging image. `pre-R5.6` tags intact. Free space 15 GB to 19 GB (88% used). My four `/tmp` files and the 38 MB archive copy were not touched.
