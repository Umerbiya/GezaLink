# R5.3: the production WAL archive, its compressed copy and the recovery rehearsal (2026-12-17)

Authority: the owner's "R5.3 Decisions: F3, F5, WAL Recovery and Android", section 2. **Approved:** a compressed copy of the archive, its checksum and decompression check, a base-backup recovery rehearsal on an isolated scratch Postgres. **Not approved, and not done:** pruning, any archive or retention setting change, deleting any WAL file. The original archive was only read.

## 1. The copy

| | |
|---|---|
| Source | Docker volume `gezalink-prod_walarchive` (`/var/lib/docker/volumes/gezalink-prod_walarchive/_data`), read only |
| Destination | `/opt/gezalink-backups/walarchive-20261217.tar.zst` (same disk as the archive; checked first: 25 GB free, the copy needed about 0.1 GB, so the disk was not put at risk) |
| What was copied | the 3,483 segments at least 2 minutes old at the start (the list is the file list taken at that moment; the newest segments, still being written, are left out on purpose) |
| Size | 58,436,833,280 bytes of tar (54.4 GiB of segments) became **38,681,031 bytes** (38.7 MB) with `zstd -6` |
| Method | `tar --files-from=<list> \| zstd -T1 -6`, both under `ionice -c3 nice -n19`, written to `.partial` and renamed only when the pipeline succeeded. About 12 minutes |
| Checksum | SHA-256 `d7a8bafc1d560bb726a1206936ac0fea5261257c7cd8ce54ecabd6d546cc4024`, stored in `walarchive-20261217.tar.zst.sha256`; `sha256sum -c` passes |
| Decompression | `zstd -t` passes; the stream decompresses to exactly 58,436,833,280 bytes |
| Per-file check | every member's SHA-256 compared with the original file on the volume: see section 2 |
| Effect on the disk | +38.7 MB. Free space stayed at 25 GB |

### 1.1 What the archive is

- **Contiguous.** One timeline (`00000001`), segment `000000010000000000000001` through `000000010000000D0000009B`, 3,483 files, no gap (checked from the file list), no `.history`, `.backup` or `.partial` file.
- **99.9% padding.** The production database is 23 MB and writes little; `archive_timeout = 300` forces a 16 MiB segment every five minutes whatever the activity. That is why 54.4 GiB compresses to 38.7 MB (0.07%).
- **It cannot restore anything today.** There is no base backup (`pg_basebackup` has never been taken), so the segments have nothing to replay onto. This is the finding that makes pruning unsafe to propose first.

## 2. Per-file verification

Run on the host at idle priority after the copy: a script streamed the archive through `zstd -dc`, hashed every member, and hashed the original file of the same name on the volume. **3,483 members compared, 3,483 identical, 0 mismatches, 0 members missing from the volume, `zstd` exit status 0.** (Output: `docs/dec_13/r5_3_rerun2/wal/copy-verification-20261217.txt`.) This proves the copy equals the originals as they were when read; it does not prove the segments are replayable, because there is no base backup to replay them onto (section 1.1).

## 3. The recovery rehearsal (isolated, scratch)

Script: `docs/dec_13/r5_3_rerun2/harness/wal-rehearsal.sh`. Output: `docs/dec_13/r5_3_rerun2/wal/rehearsal-20261217.txt`.

**Isolation.** Every container ran with `--network none` (no network interface but loopback, so no route to production or anywhere else), from the stock `postgres:17` image (17.12), on one throwaway named volume that the script creates and removes. Nothing on production was contacted or used, and the rehearsal does not use the production archive: it builds its own small one.

| Step | Result |
|---|---|
| 1. A primary with `archive_mode=on` and the same `archive_command` shape as production | archived segments as it ran (8 by the end) |
| 2. `pg_basebackup -X none` (the WAL comes from the archive, like production's design) with a SHA-256 manifest, then `pg_verifybackup --wal-directory=<archive>` | "all required WAL segments have been archived", "backup successfully verified" |
| 3. Rows written before the backup (1,000), after it (A, 500), then T1 recorded, then rows after T1 (B, 300) | primary: 1,000 / 500 / 300 |
| 4. **Point-in-time recovery to T1** (`recovery_target_time`, promote) | `pre-backup=1000`, `A=500`, **no B rows**. Postgres logged "recovery stopping before commit of transaction 741" at the first B commit |
| 5. Recovery to the end of the archive | all 1,800 rows |
| 6. Recovery from a **gzip-compressed** archive (`restore_command = gunzip -c .../%f.gz > %p`) to T1 | the same result as step 4. The archive shrank from 117,440,850 to 1,585,692 bytes (98.6% smaller) |

What this proves: the procedure (base backup, verify, archive, PITR, compressed restore) works on this Postgres version with this configuration shape. What it does not prove: that **production's** archive can restore production. That needs a real base backup (not approved yet) and a restore of it, which the pruning proposal asks for.

## 4. State of the owner's conditions

| Condition | State |
|---|---|
| Confirm destination and free space first | done (section 1) |
| Do not delete or modify the original archive | done: I only read it (`tar` reading a file list, then `python3` reading each file for the check) and wrote nothing to the volume. Postgres kept archiving new segments meanwhile, which is its own writing |
| Do not connect the scratch database to production | done: `--network none` |
| Document recovery results | this file |
| Pruning, archive settings, deleting WAL | **not done, not approved.** Separate proposal: `docs/dec_13/r5_3_wal_pruning_proposal.md` |

The scratch containers and volume were removed by the script itself. No file of mine remains on the host except the copy, its checksum, and two files in `/tmp` (`walarchive-20261217.files`, `walverify.py` with its log), which are listed in the proposal for removal with the owner's approval.
