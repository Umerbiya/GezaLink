# S2.6 production cut-over runbook

Status: **drafted 2026-12-01, nothing run.** Every step marked **STOP** needs your go-ahead before I run it. I will not start the next step until you say so, and I will print each command's output before asking.

What this does: applies the three v2 migrations to production (`20261201100000_v2_archive`, `20261201120000_v2_core_identity_listings`, `20261201140000_v2_visibility_and_mobile_views`), verifies them against pre-migration counts, deploys the matching application builds, and re-extracts the SQL surface. Same shape as P5.1. All three were rehearsed on the replica (S2.2 to S2.4) and the new baseline was proven on a fresh database (S2.5). **They have never seen production's actual rows**: the rehearsal data was synthetic with production's counts.

## 0. Things only you can tell me (blocking)

| # | Question | Why it matters |
|---|---|---|
| Q-A | **Which database is "production" today?** The root `.env` has `DIRECT_URL` and `DATABASE_URL` on `localhost:5432` / `:6543`, which I read as a tunnel or local pooler, and I cannot tell where it goes. CLAUDE.md still says Supabase. The Phase 11 self-hosted cut-over (`infra/docker-compose.prod.yml`) may or may not have happened. | Decides how I connect, how writers are stopped, and whether the dump comes from a Supabase host or from the VPS. |
| Q-B | **How are `apps/api`, `apps/portal` and `apps/scheduler` deployed and stopped?** (`docker compose` on the VPS, a platform, or by hand) | The migration takes `ACCESS EXCLUSIVE` locks on 55 tables and renames `ba_session."assignmentStatus"`. Old code and the new schema must not run together. |
| Q-C | **The connection URL, given to me inline for each command, never read from a file.** It must be a role with `CREATEROLE` (the migration creates `archive_reader`) and it must be the direct (session) connection, not a transaction pooler. | `CREATE ROLE`, `LOCK TABLE` and multi-statement DDL do not survive a transaction pooler. |
| Q-D | **Is a maintenance window acceptable now?** Data is test data per `partner_sunset.md` (2026-12-01), so I assume yes and that the window can be short (minutes), but I want it said. | |
| Q-E | **The mobile gates (below).** | Without them the 410 stubs cut off live builds. |

## 1. Go / no-go gates (all must hold before step 1)

| Gate | How I check it | Status |
|---|---|---|
| S2.1 to S2.5 done, Stage 1 exit gate passed | `docs/nov_30/STATUS.md` | ✅ (2026-12-01) |
| `MOBILE_MIN_VERSION_MARKETPLACE` raised above every build that calls the 22 stubbed RPCs, and it has been there 14 days (master plan §8) | You tell me the value and the date it was set. `GET /v1/config` on production shows it | ❓ **yours**. If you waive the 14 days because no real users exist, say so and I record the waiver in `stage_2_status.md` |
| No meaningful traffic on the 22 compatibility RPCs | `infra/scripts/v1-endpoint-usage.sh --days 7 --kind rpc` against production's API logs (needs the log source; Q-B) | ❓ |
| Working tree is the commit being deployed | The build comes from the commit that carries this runbook's S2.6 docs, which is the same tree CI passed on | to do at step 1 |
| A restorable dump exists and is readable by a v17 client | Step 2 | |
| `pg_dump` / `pg_restore` client is **17**. The host's is 16.15, which cannot dump a v17 server and could not read the 2026-10 dumps (S2.2 notes). I use `docker run --rm --network host postgres:17 …` | | |

## 2. The steps

All commands run from the repo root on your machine unless stated. `PROD` is the URL from Q-C, exported **inline per command**, e.g. `PROD='postgres://…' cmd`. It is never written into a file or `.env`, and the Prisma CLI is never run without `DIRECT_URL` set inline (the root `.env` is production, see memory).

### Step 1: pre-flight (read-only) — **STOP, go-ahead 1**

Read-only. Takes no locks.

```bash
# 1a. connectivity, role and server version
psql "$PROD" -X -c "select version(), current_user, (select rolcreaterole from pg_roles where rolname = current_user) as createrole"

# 1b. is production on the schema this runbook was written for? Migration state first.
cd packages/database && DIRECT_URL="$PROD" DATABASE_URL="$PROD" npx prisma migrate status ; cd ../..
#   Expected: the v1 baseline plus everything to 20261025100000 applied; older rows "not found locally" (expected).
#   If anything in migrations_archive/ dated 20261008..20261130 is NOT applied, STOP: those go first, in name order.

# 1c. catalog drift: dump production's schema to the scratch dir and diff it against the v1 extraction the S2.1
#     verdicts were written from (the extraction as of commit 41549af, before S2.5 replaced it).
docker run --rm --network host postgres:17 pg_dump "$PROD" --schema-only --no-owner --no-privileges -n public > "$SCRATCH/prod-schema.sql"
git show 41549af:infra/postgres/extracted/live-schema.sql > "$SCRATCH/v1-extracted.sql"
diff <(grep -E '^(CREATE|ALTER) ' "$SCRATCH/v1-extracted.sql" | sort) <(grep -E '^(CREATE|ALTER) ' "$SCRATCH/prod-schema.sql" | sort) | head -80
#   Any table, function or column production has that the verdicts file (infra/scripts/v2-sql-verdicts.tsv) does not name = STOP.

# 1d. row counts against the numbers the rehearsal used (table-rowcounts.txt is production's, 2026-10-21)
psql "$PROD" -X -A -F'|' -c "select relname, n_live_tup from pg_stat_user_tables order by 1" > "$SCRATCH/prod-rowcounts.txt"
```

I report: server version, whether the role can `CREATEROLE`, `migrate status`, the drift diff, and the row counts next to the rehearsal's.

### Step 2: quiesce writers — **STOP, go-ahead 2**

Stops traffic. Reversible by restarting.

1. Stop `scheduler` first (so no cron fires mid-migration), then `portal`, then `api` (method: Q-B). Put up the maintenance page if there is one.
2. Confirm nothing else is connected:
   ```bash
   psql "$PROD" -X -c "select pid, usename, application_name, state, left(query, 60) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()"
   ```
   Only the Supabase or platform system sessions may remain. Anything else, I name it and we decide.

### Step 3: the pre-migration dump (the rollback point) — **STOP, go-ahead 3**

Read-only on the database. Writes a file on your machine.

```bash
BACKUP_DIR="$HOME"; TS="$(date -u +%Y%m%dT%H%M%SZ)"
docker run --rm --network host -v "$BACKUP_DIR:/out" postgres:17 \
  pg_dump "$PROD" --format=custom --no-owner -f "/out/gezalink-prod-pre-v2-$TS.dump"
sha256sum "$BACKUP_DIR/gezalink-prod-pre-v2-$TS.dump" | tee "$BACKUP_DIR/gezalink-prod-pre-v2-$TS.dump.sha256"
# prove it is readable by a v17 client and has the tables (this is the lesson of the 2026-10 dumps):
docker run --rm -v "$BACKUP_DIR:/out" postgres:17 pg_restore --list "/out/gezalink-prod-pre-v2-$TS.dump" | grep -c "TABLE DATA"
```

I do not continue unless the dump is non-trivial in size, the checksum is written and `pg_restore --list` reads it. You decide whether to copy it off the machine too (recommended).

### Step 4: snapshots (read-only session) — **STOP, go-ahead 4**

`verify-v2-migration.sh` forces `default_transaction_read_only`, so it cannot change anything.

```bash
V2_VERIFY_DATABASE_URL="$PROD" infra/scripts/verify-v2-migration.sh snapshot      "$SCRATCH/source-counts.snapshot"
V2_VERIFY_DATABASE_URL="$PROD" infra/scripts/verify-v2-migration.sh snapshot-core "$SCRATCH/core.snapshot"
```

I show you both files. Two things to read by hand before we apply, because the synthetic rehearsal could not show them:
- **staff-owned listings**: the `note` line (a listing owned by a staff role; staff cannot list in v2, so I show you what rule maps them to);
- **listings that rule L10 maps to `paused`** (`active` in v1 but not public, so mapping to `active` would publish them).

Any profile or listing no rule maps, or a count that looks wrong against the dump, is a stop.

### Step 5: apply the migrations (the three v2 ones, plus anything newer in `migrations/`) — **STOP, go-ahead 5 (the irreversible one without a restore)**

> **`migrate deploy` applies every migration in `packages/database/prisma/migrations/` after the baseline, not only the three below.** At the commit this was written, that is also `20261201160000_v2_listing_lifecycle` (S3.1: listing grants and row security, `_move_listing`, `listing_revisions`, the price-history trigger, `current_actor()`). It sorts after the three, applies in the same window, and the app build at step 7 needs it. `verify-core` knows about it: when `listing_revisions` exists it expects `listing_revision:3` in the guard graph and `listing_revision:enforce` in the guard modes, and lets `authenticated` hold SELECT (never a write) on `verifications` and `listing_price_history`. **Rehearsed 2026-12-01** on a seeded local copy with `rehearse-v2-core.sh` (psql path: all steps through the restore drill and the clean-copy step passed, 152 checks, 0 failures; `--prisma` path: the deploy applied all four and `verify` / `verify-core` / the guard test passed).
>
> **Pin the commit.** Production gets whatever is in `migrations/` at the commit you deploy, so before go-ahead 5 I list `ls packages/database/prisma/migrations` at that commit and we agree the exact set. Do not deploy from a working tree with uncommitted migrations. `20261201180000_v2_listing_checks` (S3.2) is now committed and is a fifth migration in the same `migrate deploy`: it adds `listing_moderation_checks`, `listing_spot_checks`, the `listing_media` analysis columns and enqueue trigger, five `system_configuration` columns, and the SQL doors of the automated checks. It creates `job_outbox` only `IF NOT EXISTS` (production has it from provisioning, a CI-built database does not), and it **enqueues one `listing_media.analyze` job per photo of every non-terminal listing** (a few thousand rows on the migrated data, drained five minutes at a time by the scheduler); the pHash of the migrated photos arrives over the first hours after the deploy, and until a photo is analysed its listing's duplicate-photo and image-quality checks read `warn`. Rehearsed on a database built the way CI builds one (`roles.sql` + `migrate deploy`, three migrations, `migrate status` clean); **not** rehearsed on production's data. Needs `sharp` in the `apps/api` image (it is in `apps/api/package.json` now).
>
> `20261201200000_v2_moderation_console` (S3.3) is committed and is a **sixth** migration in the same `migrate deploy`. It adds `listings.review_queued_at` (backfilled from `updated_at` for the listings now in `pending_review`) with its trigger, and eight functions (`moderation_queue`, `moderation_tab_counts`, `moderation_lister_summary`, `moderation_photo_matches`, `moderation_listing_place`, `moderation_decisions`, `moderation_listing_reports`, `_review_spot_check`, `_enqueue_listing_notification`) granted to `authenticated` and `service_role` only. No data move and nothing destructive; it does not touch `job_outbox` (it only inserts into it from `_enqueue_listing_notification`). `apps/api` must be deployed with the same commit, because it registers the `notification.send` kind: a job queued before the worker knows the kind is released with an error and picked up after, never lost. Rehearsed on the S3.2 scratch database (applied, 66 module and API tests as the real roles); **not** rehearsed on production's data.

> `20261201220000_v2_verification_badges` (S3.4) is committed and is a **seventh** migration in the same `migrate deploy`. It adds columns to `verifications` (`name_on_document`, `tin`, `revoked_by`, `revoked_at`, `reminded_30d_at`, `reminded_7d_at`, `evidence_purged_at`) and two CHECKs (document types; a submitted licence needs its renewal date: **fails if production holds a `submitted` `business_license` row without `expires_on`, which cannot exist before S3.4**), column INSERT grants and a row-security policy for `authenticated` on `verifications` (so `verify-core`'s "authenticated holds at most SELECT" reads table-level grants and still passes; the column grants are new), the door `_move_verification`, the system functions `_record_phone_verification` / `_expire_verifications` / `_remind_verification_expiry` / `_refresh_profile_activity_stats` (service role only), `_profile_trust_badges`, the `profile_badges` view, the table `profile_activity_stats`, two `system_configuration` columns, and it **replaces the `mobile_listings` view** with the same columns (only `trust_badges` is computed through the function). No data move, nothing destructive. `apps/api` and `apps/scheduler` must deploy with the same commit (two new cron jobs, `badge-refresh` and `verification-expiry`, and the `verification.*` notification templates). The Better Auth phone hook (`@Gezalink/auth`) starts writing phone rows on the next OTP; migrated accounts already have theirs (V3). Rehearsed on the S3.3 scratch database and on one built by `roles.sql` + `migrate deploy`; **not** rehearsed on production's data.

> `20261202140000_v2_catalog_plans` (S4.1) is committed and is a later migration in the same `migrate deploy` (after S3.5's `20261202100000_v2_lister_web`). It creates three enums, the tables `plans`, `catalog_products`, `catalog_prices` (append only, by trigger) and `company_bank_accounts`, with row security, column grants for `authenticated`, audit triggers and the seed (30 inactive, unpriced products and three TBD plans); it adds `system_configuration.vat_rate` and replaces `_cfg()` with `vat_rate` in its whitelist. **It reads `archive_v1.v2_handoff_bank_accounts`** (written by S2.3, so production has it) and copies each usable row into `company_bank_accounts`; it raises a NOTICE with the counts, which belongs in the execution log. Nothing destructive, no table is dropped or altered apart from the one column. Rehearsed on a database built by `roles.sql` + `migrate deploy` and on one with the S2.3 handoff rows; **not** rehearsed on production's data. The new admin pages need the portal built from the same commit.

Takes `ACCESS EXCLUSIVE` locks on 55 tables. The method is `migrations_archive/README.md`'s: stage the three directories next to the baseline, `migrate deploy`, remove the copies.

```bash
cd packages/database
M="20261201100000_v2_archive 20261201120000_v2_core_identity_listings 20261201140000_v2_visibility_and_mobile_views"
for m in $M; do cp -r prisma/migrations_archive/$m prisma/migrations/$m; done
DIRECT_URL="$PROD" DATABASE_URL="$PROD" npx prisma migrate deploy ; RC=$?
for m in $M; do rm -rf prisma/migrations/$m; done
cd ../.. ; echo "migrate deploy exit: $RC"; git status --short packages/database
```

The staged copies are removed whatever happens, and `git status` must show nothing under `packages/database`. If the exit code is not 0, **I stop and do not retry**: I show you the error and the state (`migrate status`, `select * from _prisma_migrations order by started_at desc limit 5`), and we choose between fixing forward and the rollback in section 3.

### Step 6: verify — **STOP, go-ahead 6**

Read-only.

```bash
V2_VERIFY_DATABASE_URL="$PROD" infra/scripts/verify-v2-migration.sh verify      "$SCRATCH/source-counts.snapshot"
V2_VERIFY_DATABASE_URL="$PROD" infra/scripts/verify-v2-migration.sh verify-core "$SCRATCH/core.snapshot"
```

Pass means exit 0 from both: `archive_v1._manifest` counts equal the snapshot, every profile and listing mapped to its rule's target, the discoverable set unchanged, the structural checks (the three status doors, guard mode `enforce`, `archive_reader` privileges, the 22 stubs raising `gone_upgrade_required`). That is the Stage 2 exit gate's first, second and fourth lines. I paste the full output. **A failure here means the apps stay off.**

Then I read these by hand and show you:

```sql
select rule, count(*) from archive_v1.v2_migration_map group by 1 order by 1;                      -- every rule, with counts
select action, count(*) from audit_logs where action = 'staff_access_removed' group by 1;           -- who lost staff access (P4)
select count(*) from agency_profiles;                                                               -- brokers that became agencies (A1)
```

I print profile ids only, never emails or phone numbers. Contact details are read at send time, in step 9, and only after you approve a send.

### Step 7: deploy the matching application builds — **STOP, go-ahead 7**

Old code and the new schema must not run together. Order: `api`, then `portal`, then `scheduler`.

1. Build from the commit this runbook ships in (Q-B says how). Compare `infra/env/*.example` with production's env for anything added since the last deploy; I list the names and you confirm them. `MOBILE_MIN_VERSION_MARKETPLACE` is one of them (gate).
2. Start `api`, wait for `/health`, then `portal`, then `scheduler`.
3. Smoke, all read-only except the sign-in:
   - `GET /v1/config`: `min_supported_version` is what Q-E says, the flags are as expected.
   - anonymous read of `mobile_listings`: the count equals the discoverable count in `core.snapshot`.
   - one of the 22 stubbed RPCs returns HTTP 410 `gone_upgrade_required`.
   - **you** sign in to `/en/admin` as an admin (the staff emailed-code step). Existing staff sessions were stamped with v1 status, so they fall back to the authoritative lookup (CLAUDE.md, middleware), and you may be asked to sign in again.
   - a seeker page and a listing detail page render (they read `ranked_at` and the new badges).
   - `apps/scheduler` logs one `dispatch ok` for `notifications` (lock 1001) and `listing-lifecycle` (lock 2001). **The lifecycle cron's first run** only expires listings whose `expires_at` has passed; the migration sets every migrated active listing's to cut-over + 60 days (D16, Q4), so nothing should expire. I check the log line count.

### Step 8: re-extract the SQL surface — **STOP, go-ahead 8**

Read-only against production, then a local commit.

```bash
DIRECT_URL="$PROD" infra/scripts/extract-live-sql.sh        # no --replica: this is production
git diff --stat infra/postgres/extracted
```

The replica-extracted files and production's should differ only cosmetically (S2.5 proved the fresh database equals the replica). Anything else is drift and I report it before committing. This step also refreshes `cron-jobs.txt`, `storage-*`, `auth-inventory.txt`, `table-rowcounts.txt` and `extensions.txt` to the post-migration production numbers. Then `pnpm generate:api && git diff --exit-code packages/api-client apps/api`, `infra/scripts/verify-schema-drift.sh`, `infra/scripts/verify-legacy-sweep.sh`.

### Step 9: notifications — drafted, **not sent**

See `s2_6_notifications.md`. The lists come from step 6's queries. Nothing is sent without your OK, and `partner_sunset.md` says there are no real brokers or staff to tell, so you may decide to send nothing.

## 3. Rollback

| Where we are | What it costs | How |
|---|---|---|
| Before step 5 (nothing applied) | Nothing | Restart the apps. |
| Step 5 failed or step 6 failed, **apps never restarted** | Writes since step 3: none (the writers were off) | Restore the step-3 dump over the database (`pg_restore --clean --if-exists --no-owner` with the v17 client, **its own go-ahead: it drops every object**), then `verify-v2-migration.sh restored` and `restored-core` with the same snapshot files, then restart the **old** build. The rehearsal drilled exactly this (S2.2 step 6) and showed the database is re-migratable afterwards. |
| After step 7 | Everything written since the apps came up is lost on a restore | Do not restore blindly. We look at what has been written first; fixing forward is almost always cheaper. The point of keeping the apps off until step 6 passes is to avoid this. |

`archive_reader` is a cluster-level role. A restore does not drop it, and creating it again is idempotent in the migration (`IF NOT EXISTS`).

## 4. Done when (Stage 2 exit gate)

- [ ] `archive_v1._manifest` counts equal the pre-migration counts (step 6)
- [ ] `verify-v2-migration.sh verify` and `verify-core` pass on production (step 6)
- [ ] Seekers see the same listings before and after (the discoverable-set line of step 6 and the `mobile_listings` count of step 7)
- [ ] A fresh database builds in CI, and the legacy sweep is ratcheted, not clean (the pending hits are pinned in `legacy-sweep-pending.txt`; S2.5 said so)
- [ ] `stage_2_status.md`, `docs/architecture/marketplace.md` and `CLAUDE.md` are updated (this phase's doc work, done)

Only then does the closing commit carry `Phase-Done: S2.6`.

## 5. Step 1 results (2026-12-02, read-only) and what they change

**Answers to section 0.**

| | Finding |
|---|---|
| Q-A: production | Self-hosted on the VPS `161.97.86.152` (SSH config entry exists, key auth works). Compose project `gezalink-prod`: `gezalink-prod-postgres-1` (postgres:17, **no published port**), `-pgbouncer-1`, `-redis-1`, `-portal-1`, `-api-1`, `-scheduler-1`, all up four weeks. Public site `https://gezalink.et/en`, API `https://api.gezalink.et` (behind Traefik of the `erpnext-v16` stack and Cloudflare). **The VPS is shared** with dtfms, rental and erpnext: every command touches only `gezalink-prod-*`. |
| Q-B: deploy | `/opt/gezalink-deploy` is an rsynced copy of the repo (not a git checkout) with `infra/docker-compose.prod.yml`. Images (`gezalink-prod-{portal,api,scheduler}:latest`) are built on the server (`docker compose build`, logs in `/opt/gezalink-backups/deploy*.log`). 93 GB free. Earlier dumps: `/opt/gezalink-backups/pre-*.dump`. |
| Q-C: connection | No URL needed. Everything runs as `postgres` (superuser, so `CREATEROLE` is fine) through `docker exec gezalink-prod-postgres-1 psql -U postgres -d gezalink`, and `pg_dump` is the container's own version 17. For the verifier, a local `psql` shim forwards over ssh (it ignores the URL; the verifier's `default_transaction_read_only=on` is still applied by the server). |

**Pre-flight results.**

- PostgreSQL 17.11, database `gezalink`, 18 MB. Roles: `postgres` (superuser), `gezalink_owner`, `gezalink_app` (login), `anon`, `authenticated`, `service_role`.
- `_prisma_migrations`: 108 rows, newest `20261025100000_settle_leftovers`, **none unfinished**. So the replica's assumption (`20261024*` and `20261025*` applied) holds.
- 77 public tables, 202 functions: the same 77 tables the S2.1 verdicts cover. `archive_v1` and `archive_reader` do not exist yet. `profiles.role` is still an enum (v1).
- **Drift against the extraction the verdicts were written from: one table, `public.job_outbox`** (the self-host job queue; empty; not touched by the S2.2 / S2.3 / S2.4 migrations). Functions identical (202 / 202). Nothing the verdicts do not name.
- Row counts equal the rehearsal's: 23 profiles, 54 listings, 114 listing_media, 28 inquiries, 3 offers, 3 showing_requests, 2 local_broker_profiles, 1 listing_boost_records, 89 audit_logs, 9 staff_assignments, 69 legacy_record_map, 42 legacy_crm_archive.
- **`GET /v1/config` is 404 on the live API** (the build is from October). **No min-version gate is deployed in production**, so the "raised for 14 days" gate cannot have been met. If any v1 `marketplace-app` build is installed anywhere, the 22 stubbed RPCs cut it off at the moment of the migration, with no update prompt. It is your call whether that matters (all data is test data per `partner_sunset.md`); the waiver is recorded in `stage_2_status.md` once you give it.

**What this changes in the plan.**

1. **Deploy from a pinned, clean commit, in a separate worktree.** `main`'s branch has moved on: `migrations/` at HEAD has S3.1 (`160000`), S3.2 (`180000`) and S3.3 (`200000`), and the working tree has S3.4 work in progress. Only the three v2 migrations plus S3.1 were rehearsed. Recommended: cut over **Stage 2 only**, from the commit `afb9ab7` (the S2.6 docs commit, whose `migrations/` holds the baseline and nothing else, so `migrate deploy` applies exactly the three v2 migrations), and ship S3.x later as ordinary releases; they apply cleanly after it by name order. The alternative (HEAD at `7786614`, six migrations) needs a fresh rehearsal first, and `verify-core` has not been taught the S3.2 and S3.3 end states.
2. **Migrations are applied through the container, not from this machine**, because Postgres has no published port: `scp` the three `migration.sql` files, then `docker exec -i gezalink-prod-postgres-1 psql -U postgres -d gezalink -v ON_ERROR_STOP=1 -1 < file`, and insert the `_prisma_migrations` row for each with its sha256, exactly as `rehearse-v2-core.sh`'s psql path does (the path that passed its 152 checks including the restore drill). `prisma migrate deploy` stays unused here.
3. **Quiesce = stop `gezalink-prod-scheduler-1`, then `-portal-1`, then `-api-1`** (`docker compose -p gezalink-prod ... stop`, or `docker stop` by name). Traefik and Cloudflare then answer 502 for gezalink.et until step 7; nothing else on the VPS is affected.
4. **Dump** with the container's pg_dump into `/opt/gezalink-backups/pre-v2-<ts>.dump`, checksum it, `pg_restore --list` it inside the container, and `scp` a copy to this machine.
5. **Deploy (step 7)**: rsync the pinned commit's tree to `/opt/gezalink-deploy` (without overwriting `infra/env/*`, `infra/.env`, `infra/secrets`), `docker compose -p gezalink-prod -f infra/docker-compose.prod.yml build api portal scheduler`, then `up -d` in the order api, portal, scheduler. The env-file diff against `infra/env/*.example` is shown to you with the values masked.

## 6. Decisions and progress (2026-12-02)

- **Deploy commit: `afb9ab7`, Stage 2 only** (decided by the owner, "choose for me", recommendation taken). Its `migrations/` holds only the baseline; the three v2 migrations are byte-identical to the rehearsed ones (sha256 `81cb8447…`, `f2132b36…`, `766016f1…`). The build tree is a separate git worktree of that commit, so the working tree with other sessions' uncommitted S3.4 work is never touched. S3.1 and later ship as ordinary releases afterwards.
- **Min-version gate: waived** (owner: development stage, production holds test data only). Consequence accepted: any installed v1 `marketplace-app` build gets `410 gone_upgrade_required` from the 22 stubs with no update prompt.
- **Step 1** done 2026-12-02 (read-only). **Step 2** done 2026-12-02: `gezalink-prod-scheduler-1`, `-portal-1` and `-api-1` stopped (clean exits), no open transaction, only 8 idle pgbouncer sessions; `gezalink.et` and `api.gezalink.et` answer 404 from the proxy while they are down. Rollback of step 2: `docker start gezalink-prod-api-1 gezalink-prod-portal-1 gezalink-prod-scheduler-1`.
- **Next: step 3 (the dump), waiting for its own go-ahead.**

## 7. Execution log (2026-12-02)

| Step | Result |
|---|---|
| 3 dump | `/opt/gezalink-backups/pre-v2-20261202T062114Z.dump` (934 KB, 77 tables, sha256 `10a8ac1c…`), copied to `~/gezalink-backups/`, `pg_restore --list` (v17) reads it. |
| 4 snapshots | 55 tables, 30 mapping rules, 23 profiles, 54 listings; 12 `active` listings are soft-deleted, so the discoverable set is empty before and after. A first attempt produced a near-empty snapshot because the ssh shim swallowed the verifier's stdin (`while read` loops ended after one iteration); redone with `ssh -n`, the bad files kept as `BAD-*`. |
| 5 apply | Dry run in one rolled-back transaction, then the real run in one transaction: `archive_reader` pre-created as `postgres`, the three migrations as `SET ROLE gezalink_owner` (so new objects match the existing owner), three `_prisma_migrations` rows. 63 archive tables, 29 public tables. |
| 6 verify | `verify` PASS (21 checks), `verify-core` PASS (49 checks), 0 failures. |
| 7 deploy | Server tree backed up (`deploy-tree-pre-v2-*.tgz`), old images tagged `:pre-v2`, `apps/` and `packages/` replaced from `afb9ab7` with `--delete`, env files untouched. **The portal Dockerfile needed a build-time `BETTER_AUTH_SECRET` placeholder** (`next build` imports the auth module; fixed in `apps/portal/Dockerfile`, same pattern as `lighthouse.yml`). api, portal, scheduler up and healthy; gezalink.et and api.gezalink.et answer 200. |

**Correction to step 1.** I read "108 migrations, newest `20261025100000`" as "matches the replica" and missed that `20261130100000` / `20261130110000` (S0.2, feature flags) were never applied to production, because the S2.x rehearsals ran on a replica that had them. The three v2 migrations do not depend on them, so the apply and `verify-core` passed, but the v2 baseline contains `feature_flags`, `list_feature_flags()` and `current_profile_role()`, which production lacked: the API logged `function public.list_feature_flags() does not exist` and `/v1/config` returned empty flags. **Fixed 2026-12-02**: `20261130110000_feature_flags` applied (dry run, then real; part 1 skipped: `AuditAction` is text since S2.3), 12 flags seeded, all off. A schema diff of production against the extracted v2 schema now shows only `job_outbox` (production has it, the baseline does not; S3.2 creates it `IF NOT EXISTS`).

**Lesson for the runbook:** step 1 must compare the *set* of archive migrations against `_prisma_migrations`, not just the newest name. `comm -13 <(select migration_name from _prisma_migrations | sort) <(ls migrations_archive | sort)` would have shown the two missing.
