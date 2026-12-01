# Stage 2 status

## S2.1 Dependency analysis of the SQL surface

**Shipped** (analysis tooling and a review document only: no migration, no application code, no i18n string, nothing applied to any database)

| Layer | What |
|---|---|
| `infra/scripts/v2-sql-dependencies.sh` + `.sql` | For every table whose verdict is `drop`: dependent views (`pg_rewrite`), RLS policies, triggers (including the one on `auth.users`), functions found two ways (`pg_depend`, and a word-boundary search of every `pg_get_functiondef()`, because `pg_depend` cannot see inside plpgsql), foreign keys from kept tables, table grants and column ACLs, owned sequences, enum types. Also the function **call graph**, the columns S2.3 drops (and which kept SQL still reads them), and the v1-only `ListingStatus` literals. Merges that with the verdicts and writes the generated half of `docs/nov_30/sql_drop_list.md`, ending in the ordered DROP plan. Flags: `--check`, `--stdout`, `--rehearse`. |
| `infra/scripts/v2-sql-verdicts.tsv` | The hand-reviewed decision for each object: kind, name (globs allowed, first match wins), `drop` / `rewrite` / `keep`, the migration that acts on it (S2.2 / S2.3 / S2.4), a reason. 77 tables, 24 columns, 206 functions, 5 views, the triggers, policies, constraints and enum overrides. |
| `docs/nov_30/sql_drop_list.md` | A hand-written preface (the 12 decisions in §A, taken as best practice at your request) and the generated tables. |
| `infra/scripts/build-dev-replica.sh` | One-token fix (`tr -d ':TZ-'`). |

**Result:** 50 archived tables (49 in the spec + `customer_phone_otps`) plus `identity_verifications` (S2.3); **134 functions dropped in S2.2**, 4 more in S2.3, 36 rewritten, 32 kept; 2 views dropped, 2 rewritten; 2 foreign keys; 43 triggers dropped (38 on archived tables and 3 on kept tables in S2.2, plus 2 in S2.3: `trg_set_listing_high_value` and the one on `auth.users`); 2 policies. The DROP plan is 49 statements (2 foreign keys, 1 views, 2 policies, 41 triggers, 1 functions, 1 tables, 1 types).

**Verification**

- `--check` passes on the real verdicts. Against a deliberately broken copy it reports 11 problems (an undecided function, a stale row, a keep calling a dropped function, a keep naming an archived table, a keep view over a dropped view, a keep trigger on a dropped function, a bad phase); the copy was discarded.
- `--rehearse`: the plan ran inside `BEGIN … ROLLBACK` on `gezalink_s21`, 49 statements, 0 failed; tables 77 → 27, views 5 → 3, functions 206 → 72, 6 triggers and 4 policies left in `public`. The live post-plan scan of objects that still name something removed (25) equals the static analysis (§10) exactly. The replica was unchanged afterwards.
- The first rehearsal **failed 3 of 49** (a broken regex in the rehearsal's own `mobile_listings` rewrite, which exposed that the view chain `mobile_listings → listing_current_deals → listing_promotions` blocks the table drop). That is what turned `mobile_listings` into an S2.2 rewrite in the verdicts.
- `pnpm type-check`, `pnpm lint`, `pnpm test` all exit 0 (mostly turbo cache hits: no TypeScript changed; the api suite skips 340 database-backed tests without a database). `pnpm generate:api` leaves `packages/api-client` and `apps/api` unchanged.
- `verify-legacy-sweep.sh` exits 1 (554 lines) and none of the hits are in files this phase added; it is S2.5's job to give it the v2 term list.

### Deviations from the plan

- **The replica is a second database, `gezalink_s21`, in the existing dev container**, not a rebuild of `gezalink` (stale, and holds the S0.2 rehearsal state). `build-dev-replica.sh` was pointed at it through `DEV_DATABASE_URL`. The script stopped after restoring the schema because its date cutoff re-applies migrations the checked-in dump already contains; I applied the two `20261130*` migrations by hand and recorded all 29. Not fixed here (S2.5 owns the baseline and extraction).
- **More than the plan asked for:** enum types, column readers, v1 status literals, the call graph and the rehearsal. They were needed to make the list trustworthy: the call graph found the callers the text search cannot (`owner_create_listing` → `_set_listing_deal`, `fn_listing_unavailable_cascade` → `_listing_unavailable_cascade`), and the rehearsal found the view chain.
- **The plan says the script outputs `sql_drop_list.md`; it outputs the generated half.** The verdicts and the review decisions are hand-written, so they live in `v2-sql-verdicts.tsv` and the preface. The script replaces only what is between its two markers.
- **The rehearsal's session guard is "one transaction that always rolls back, TEMP tables only"**, not `default_transaction_read_only`: Postgres refuses `CREATE TEMP TABLE` in a read-only transaction.
- **The Stage 1 exit gate has not passed** (`STATUS.md`: "phases done, gate pending"; `MOBILE_MIN_VERSION_MARKETPLACE` is still open). S2.1 is analysis only, so I went ahead; S2.2 onwards should not.

### Decisions taken (detail in `sql_drop_list.md` §A)

You delegated the review ("choose the correct and best practice choice"), so each §A item was decided on that basis and recorded; reverse any of them by editing the verdicts file or the gate below. The ones that change later phases:

- **Gate on S2.6:** `MOBILE_MIN_VERSION_MARKETPLACE` raised, and `infra/scripts/v1-endpoint-usage.sh` showing no meaningful traffic on the 22 compatibility RPCs. Without both, the S2.2 stubs would cut off live builds.
- **S2.2 and S2.3 ship together** in production.
- **S2.2 must also snapshot** `listings`, `profiles` and `system_configuration` whole into `archive_v1` (`*_v1`, in `_manifest`) before S2.3 drops their columns. This is not in the plan.
- **S2.2's rehearsal runs on a replica with data**, not the schema-only one used here.
- **Nine unnamed `system_configuration` columns** are deferred to S2.3, not dropped by assumption.
- Spec corrected: `data-model.md` §1 (`customer_phone_otps` added to the archive list; the non-existent `sub_cities` columns removed).

### Open

- Re-run the script against a freshly extracted replica during the S2.6 pre-flight (it takes seconds) to catch drift between the extraction and production.
- No gate hook yet: `infra/scripts/v2-gates/stage-2.sh` is still the placeholder. Once the replica is part of the gate, `v2-sql-dependencies.sh --check` is the line to add.
- The Stage 1 exit gate has not passed; S2.2 should wait for it.

## S2.2 Archive migration (rehearsed on the replica, never run against production)

**Shipped**

| Layer | What |
|---|---|
| DB migration | `packages/database/prisma/migrations/20261201100000_v2_archive/migration.sql` (one transaction, no down migration; rollback is the pre-migration `pg_dump`). It creates the `archive_v1` schema and the `archive_reader` role (no grant to `anon` / `authenticated`, RLS on every archive table with one policy for the reader, `SELECT` only), copies **55 tables** (the 50 archived ones, with `invoices` / `payments` / `offers` / `offer_events` landing as `*_v1`, plus the five kept tables whose columns S2.3 drops: `listings_v1`, `profiles_v1`, `system_configuration_v1`, `cities_v1`, `identity_verifications_v1`), records `archive_v1._manifest(table_name, source_table, kind, rows, archived_at)`, rewrites what must change before any drop (`mobile_listings`, the three `owner_*` listing RPCs, `get_broker_status`), turns the **22 compatibility RPCs into `gone_upgrade_required` stubs**, and then runs the 49-statement DROP plan from `sql_drop_list.md` §11. |
| Scripts | `infra/scripts/verify-v2-migration.sh` (`snapshot` / `verify` / `restored` / `plan`), `infra/scripts/rehearse-v2-archive.sh` (the whole rehearsal including the rollback drill), `infra/scripts/seed-v2-rehearsal-data.sql` (synthetic, production-shaped rows for a scratch replica), and a Stage 2 gate hook (`v2-gates/stage-2.sh`: the migration's DROP plan equals the reviewed drop list). |
| `apps/api`, `apps/scheduler`, `packages/api` | The jobs that only ran against archived tables are removed (below), and three kept pieces of code that named a dropped table are fixed (below). |
| Tests | 21 v1 db suites deleted, two db suites adapted (below). |
| Skipped layers | core-sdk contracts, portal web/admin, marketplace-app, i18n: nothing in them. Installed marketplace-app builds get `410 gone_upgrade_required` from the stubs. |

**How the migration protects itself**

- It refuses to run twice (`archive_v1` exists) or on anything that is not the v1 schema.
- It `LOCK`s every source table `ACCESS EXCLUSIVE` before it counts, so the count it records is the count it copies, then checks `count(copy) = count(source)` per table and aborts otherwise.
- Enum columns (and enum arrays) become `text` in the archive: the DROP plan removes 54 enum types, and the archive has to outlive them. Primary keys are carried over, because the S2.3 data move joins on them.
- A post-condition block fails the migration if any archived table is still in `public`, if the manifest has the wrong size, or if `anon` / `authenticated` / `PUBLIC` can read anything in `archive_v1`.
- The DROP plan inside the migration is a verbatim copy of the drop list's §11, between `-- BEGIN DROP PLAN` and `-- END DROP PLAN`; `verify-v2-migration.sh plan` (and the Stage 2 gate hook) fail if the two differ.

**Rehearsal** (replica `gezalink_s22`, a scratch copy of `gezalink_s21`, local Postgres 17)

Run with `infra/scripts/rehearse-v2-archive.sh` (psql `-1`) and again with `--prisma` (`prisma migrate deploy` with `DIRECT_URL` set inline to the replica, which first printed `database "gezalink_s22" … at "localhost:55432"`). Both passed every step:

| Step | Result |
|---|---|
| pre-migration `pg_dump -Fc` | 1.1 MB |
| apply | 1.2 s (psql), 2.6 s (`migrate deploy`) |
| `verify-v2-migration.sh verify` | PASS: 55 tables; manifest = snapshot source count = live archive count for every one; 328 rows across the 55 archive tables; no archived table left in `public`; no enum column, no grant, RLS on in `archive_v1`; all 22 stubs raise `gone_upgrade_required` (`get_public_offer_counts` returns no rows); every function and enum in the plan is gone; `mobile_listings` has the same ids as before (42 listings, md5 equal) and `deal_*` are NULL |
| catalog after | tables 77 → 27, views 5 → 3, functions 206 → 72, 6 triggers, 4 policies: exactly what the S2.1 rehearsal predicted |
| **restore drill** (drop the database, `pg_restore` from the dump) | 11 s, 0 lines on stderr. `verify-v2-migration.sh restored`: every source table back with its snapshot count, `archive_v1` gone, discoverable set unchanged |
| re-apply on the restored database, verify again | PASS: the rollback leaves the database migratable |

The verifier was shown to fail: with the migrated replica tampered four ways (a manifest count off by one, a row deleted from an archive table, `SELECT` granted to `authenticated`, a stub replaced by a function that does not raise) it reported exactly that failure each time. The tampering was reverted by restoring the replica from the dump.

CI-style check: a fresh `postgres:17`, `infra/postgres/ci/roles.sql`, `prisma migrate deploy` and `migrate status` ("Database schema is up to date") work with the new migration. The `packages/api` suite (1102 passed, 9 skipped) and the `apps/api` suite (302 passed) pass against that database; both passed before the migration too.

### Deviations from the plan and from S2.1

- **The rehearsal data is synthetic, not a production dump** (S2.1 decision A.11 said "restored with data from the pre-migration production dump"). The replica is schema-only; the two production dumps on the operator's machine are from 2026-10-20/21 (before 22 later migrations) and in a format the host's `pg_restore` 16 cannot read; and restoring real people's rows into a developer database is a step I should not take unasked. `seed-v2-rehearsal-data.sql` generates rows with exactly production's row counts (`table-rowcounts.txt`), real enum values and arrays, and real single-column foreign keys, with the CHECKs, partial unique indexes and composite FKs dropped **in the scratch copy only**. It proves the copy, the counts, the `*_v1` renames, the enum-to-text conversion and the order of the drops. It does not prove anything about production's actual data, which is why S2.6 still runs `verify` against production.
- **Two more snapshots than A.12 listed:** `cities_v1` (`anti_leakage_threshold_etb` goes in S2.3) and `identity_verifications_v1` (the table is dropped in S2.3, and archiving it costs nothing).
- **The archive is hardened beyond "no grants":** RLS on every archive table, enum columns as text, primary keys kept.
- **`get_public_offer_counts` returns no rows instead of raising.** It is a public read that the v1 listing-detail screen calls and `throw`s on (`deals-repo.ts`); 410 would break browsing for an old build, and "no open negotiations" is true. The other 21 compatibility RPCs raise as planned. Only `get_broker_status` keeps answering (`application_status: null`).
- **The owner listing RPCs ignore `p_deal_price` / `p_deal_expires_at`** (kept in the signatures for installed builds) rather than erroring. `owner_delete_listing` no longer consults the archived deal tables.
- **Three scheduled jobs are removed**, because their only tables moved to `archive_v1` and they would have failed on every run: `offer-expiry` (lock 2011, returns in S5.2), `showing-reminder` (2010, returns as viewing-reminder in S5.3) and `boost-expiry` (2002, returns in S4.5). Their files, `packages/api` exports, `apps/api` registrations, scheduler targets and `cron-workflow.test.ts` are gone; four jobs remain (`listing-lifecycle`, `notify-saved-searches`, `media-reconcile`, `notifications`). The lock ids stay retired.
- **`listing-lifecycle` (a kept job) and `media-reconcile`** named dropped tables: the first included the `local_broker` relation (the day-27 / day-57 renewal notice now goes to the owner only, until the S2.3 data move makes a former broker the owner of their listings), the second read `ownership_verifications` and `legal_documents` for its broken-reference report (those two reads are gone; the job never deleted from the private bucket, so nothing is reaped). Without these fixes `listing-lifecycle` would have stopped expiring listings the moment the migration ran.
- **21 db test suites deleted** (all tracked, all in git history): they exercised the SQL this migration drops (`agreement-authority`, `agreement-one-per-offer`, `deals`, `designated-closer`, `guest-offers`, `integrity-triggers`, `lifecycle-cascades`, `listing-reservations-promotions`, `listing-withdrawal`, `money-side-transition-guards`, `my-requirements`, `offers`, `p4-capture-settings`, `p4-disputes`, `partner-offer-keyed`, `showing-executor`, `showings`, `sql-core`, `staff-assignments`, `transition-guards`, `waiting-requirements`: about 7 k lines). `assert-transition-guarded` now proves the helper on the `listing` guard instead of the archived `customers` one, `listing-transition-guard` loses its two `upsert_broker_listing` cases and its dependency on `_transition_requirement` (`LISTING_GUARD_SQL` replaces `PHASE_1_7`), and `db-harness.ts`'s `baseFixture` no longer builds deals or a customer. The v2 guard tests arrive with their tables (S2.3, S3.1, S5.x).
- **The Stage 1 exit gate had not passed** when I started (the S2.1 notes said S2.2 should wait for it). S2.2 only touches the replica, so I went ahead, and nothing below depends on that gate; the production cut-over (S2.6) still does.

### Found: TypeScript still reads the archived tables (S2.3's job, and S2.6's blocker)

S2.1 analysed the SQL surface. The TypeScript data layer was not part of it, and a scan of the non-test sources for the 50 archived tables (raw SQL and Prisma models) finds code that will fail once the tables are gone, all of it behind `schema.prisma`, which this phase deliberately leaves alone (its 50 models go with the S2.3 schema work, because removing them now breaks the build everywhere at once):

`packages/api/src/`: `dashboard.ts`, `users.ts`, `role-assignment.ts`, `audit.ts`, `profile.ts`, `listings.ts`, `verifications.ts`, `documents.ts`, `boost.ts`, `company-payment-accounts.ts`, `notify-offer.ts`, `notify-showing.ts`, `public/offers.ts`, `public/showings.ts`, `public/listing-detail.ts`, `public/owner-listings.ts`; `apps/api/src/routes/v1/documents.ts` (`agreements`); `apps/portal/src/app/[locale]/admin/geography/[cityId]/page.tsx` (`city_admin_profiles`).

Most are the v1 admin and workflow surface that Stage 1 stopped routing to, so they may be dead code today; the live ones are the auth projection (`role-assignment.ts`, `users.ts`, `dashboard.ts`, which S2.3 moves to `profiles.status`), `listings.ts`, `public/listing-detail.ts` and `public/owner-listings.ts`. **S2.3 has to clear this list before S2.2 and S2.3 ship to production together.** Nothing in this phase touches production, so nothing is broken today.

### For S2.6 (production cut-over)

- Take the pre-migration `pg_dump`, then `verify-v2-migration.sh snapshot <file>` against production (read-only session), apply, then `verify` with the same file. The script is read-only and is the production verify step.
- The migration creates a cluster-level role (`archive_reader`); the production migration user needs `CREATEROLE` (or create the role first). It takes `ACCESS EXCLUSIVE` locks on 55 tables, so quiesce writers first.
- Re-run `v2-sql-dependencies.sh` against a freshly extracted replica to catch drift between the extraction and production (still open from S2.1).
- CLAUDE.md still says seven cron jobs and describes `offer-expiry` / `showing-reminder`; S2.6 owns that rewrite.
- `verify-phase3.sh` still probes `/internal/cron/offer-expiry`; it is deleted in S2.5.
- Still open from S2.1: `MOBILE_MIN_VERSION_MARKETPLACE` and `v1-endpoint-usage.sh` must show no meaningful traffic on the 22 stubbed RPCs before S2.6 runs.
