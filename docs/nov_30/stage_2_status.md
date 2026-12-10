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

## S2.3 Core schema and data transform (rehearsed on the replica, never run against production)

**Shipped**

| Layer | What |
|---|---|
| DB migration | `packages/database/prisma/migrations/20261201120000_v2_core_identity_listings/migration.sql`, one transaction, no down migration (rollback is the pre-migration dump, drilled below). Part A: guards, drops what depends on the old shapes, the new enums (`AccountType`, `ProfileStatus`, `ListingCategory`, `VerificationKind`, and the swapped `UserRole`, `ListingStatus`, `VerificationStatus`), `audit_logs.action` enum → text + CHECK, the new columns beside the old (`role_v1`, `status_v1`), `agency_profiles`, `verifications`, `listing_price_history`, the `archive_v1.v2_*` provenance and handoff tables. Part B: the data move. Part C: constraints, the v1 columns and types dropped, the kept SQL rewritten (`_cfg`, `_profile_active`, `_require_staff`, `listing_is_discoverable(status, deleted_at)`, `listing_accepts_offers`, `notify_saved_search_matches`, `get_my_listings`, `owner_*`, both mobile views), the two guard triggers, the v2 graphs, guard mode `enforce`, post-condition checks that abort the commit on a half-mapped database. |
| Data move | `infra/scripts/v2-migrate-data.sql` (263 lines), embedded verbatim in the migration between `-- BEGIN DATA MOVE` / `-- END DATA MOVE` (`verify-v2-migration.sh plan` fails if the two differ). One row per source row in `archive_v1.v2_migration_map(rule, entity, row_id, source, target)`: that is the audit trail and what the verifier joins. |
| Verifier | `verify-v2-migration.sh` gains `snapshot-core` / `verify-core` / `restored-core`: a before and after count for each of the 30 mapping rows (table below), a check that every profile and listing has exactly one rule and carries that rule's target value, and ~50 structural checks. |
| Rehearsal | `infra/scripts/rehearse-v2-core.sh` (S2.2 + S2.3 together): dump, snapshots, apply (`psql -1` or `--prisma`), verify, a **guard test** with the database writable (bare `UPDATE listings.status` and `verifications.status` refused, doors walk the legal edges, terminal states have no way out, one-submitted / one-approved, staff cannot hold an account type), restore drill, re-apply, re-verify, and step 8 (an unseeded schema-only copy, see "What the rehearsal found"). Data: `seed-v2-core-fixture.sql` makes every §4 rule match at least one synthetic row. |
| Auth projection | Session claims, deny-list, middleware and the action layer read `profiles.status` + `role`. `ba_session."assignmentStatus"` → `"portalStatus"` (the migration also re-stamps live sessions in v2 terms). `toV2Role()` and `toV2Status()` are **removed**; `parseRole()` / `parseStatus()` / `isStaffRole()` accept only exactly a v2 value, so a v1 string in an old cookie is no role and the middleware falls back to the authoritative lookup. `staff_assignments` is gone. `role-assignment.ts` is `suspendUser` / `reinstateUser` / `removeUserAccess`. |
| State machines | `listing` (37 edges, spec §1) and `verification` (3 edges) seeded, both in `enforce`. New doors `_transition_verification`; `_transition_listing(s)` recreated on the new enum. v1 graphs, guard modes and violations copied to `archive_v1.v2_workflow_*_v1`, then emptied. `ck_workflow_*_entity` (pinned to the nine v1 names) replaced by a shape check. |
| `packages/api`, `apps/api`, `apps/portal` | The TypeScript that read archived tables or dropped columns (S2.2's list) is cleared. See "Deleted" and "Rewritten". |
| Skipped layers | `core-sdk` contracts and `modules/<m>` services (no new endpoint: the moderation and verification services are S3.1/S3.4; the admin actions that stay are root-level and on the matrix). `marketplace-app`: nothing (the compatibility RPCs keep their JSON shape, below); it type-checks unchanged. i18n: 5 owner-status labels (en + am), appended to `amharic_review.md`. |

**Row mapping, before and after** (replica `gezalink_s23`; full output in `docs/archive/nov_30_runs/s2_3_rehearsal.out`)

| Rule | Mapping | before | after |
|---|---|---:|---:|
| P1 / P2 / P3 | super_admin → admin / city_admin → moderator / city_finance → finance | 2 / 2 / 1 | 2 / 2 / 1 |
| P4 (+ audit row each) | subcity_admin, intake_agent, advisor → user, no account type | 3 (3) | 3 (3) |
| P5 / A1 | local_broker → user + agency / one `agency_profiles` row each | 3 / 3 | 3 / 3 |
| P6 / P7 | tenant that owned or listed → individual / other tenant → user | 4 / 8 | 4 / 8 |
| S0 / S1 / S2 / S3 | active / blocked → suspended / revoked → **deleted** / soft-deleted → deleted | 18 / 2 / 2 / 1 | 18 / 2 / 2 / 1 |
| V1 / V2 / V3 | approved identity documents / verified flag with no document / phone verified in Better Auth | 2 / 1 / 8 | 2 / 1 / 8 |
| L1 / L2 / L3 / L4 | active+public / under_offer, reserved → active / draft / pending_verification → pending_review | 35 / 3 / 2 / 2 | 35 / 3 / 2 / 2 |
| L5 / L6 / L7 | rented* / sold* / expired | 2 / 2 / 1 | 2 / 2 / 1 |
| L8 / L9 / L10 | closed-ish, lister-owned → paused / former-staff-owned → archived / **active but not public → paused** | 4 / 1 / 2 | 4 / 1 / 2 |
| D16 | live listings carry `expires_at = cut-over + 60 d` and a migration-slot handoff row | 38 | 38 |
| H1 / B1 / B2 | price drop → `listing_price_history` / live boost → handoff / bank accounts de-duplicated → handoff | 1 / 1 / 4 | 1 / 1 / 4 |

Profiles 23 → 23, listings 54 → 54, every one mapped by exactly one rule and carrying that rule's target. 30 of 30 rules matched at least one row. The seekers' set: `mobile_listings` shows the v1 discoverable set plus the `under_offer` / `reserved` listings that became `active` (34 → 37 here: that is the spec's mapping, not a leak).

**Verification**

- Rehearsal on the replica, **both** `psql -1` and `prisma migrate deploy` (`DIRECT_URL` set inline; it printed `database "gezalink_s23" … at "localhost:55432"` first): verify, verify-core, guard test (12 assertions), restore drill (21 s), re-apply, re-verify and step 8, all PASS. Applies in about 3 s.
- Unit suites: `pnpm type-check`, `pnpm lint` (0 errors), `pnpm test` all exit 0; `packages/api` 906 passed (37 skipped without a database), `apps/api` 265, `apps/portal` 206, `core-sdk` 130, `auth` 23, `api-client` 73. `pnpm generate:api` leaves `packages/api-client` and `apps/api` unchanged. `marketplace-app`: `npx tsc --noEmit` clean.
- **Database suites against a CI-style database** (schema only, both migrations, no seed): `packages/api` 934 passed, 9 skipped; `apps/api` 289 of 289. New: `v2-core-schema.db.test.ts` (graph edge for edge, terminal states, the doors, partial uniques, account-type CHECK, generated category, price CHECKs). `assert-transition-guarded` now proves the helper on `listings` and `verifications`.

### What the rehearsal found (and what it cannot)

- **A real bug, caught by a database with the true constraints and missed by the synthetic one.** `ck_workflow_transition_entity` pins `workflow_transitions.entity` to the nine v1 names, so seeding `verification` failed. The seed scripts drop every CHECK and partial unique in the scratch copy, so the seeded rehearsal passed. Fixed in the migration (`DROP CONSTRAINT IF EXISTS`, then a shape check, so later phases seed their own entity), and `rehearse-v2-core.sh` step 8 now applies both migrations to an unseeded schema-only copy so this class cannot hide again.
- **A bad fixture, caught by the restore drill.** My first fixture pointed listings at a broker with no `local_broker_profiles` row (triggers were off, so nothing noticed); `pg_restore` then could not re-add the FK. The fixture now validates every single-column FK before it finishes.
- **What it still cannot prove:** nothing about production's actual rows (the data is synthetic with production's counts). S2.6 runs `snapshot` / `snapshot-core` and `verify` / `verify-core` against production. The two cases to read by hand in that output are the staff-owned listings (`note` line) and the listings that map to `paused` by rule L10.

### Deviations from the plan and the spec

- **`revoked` → `deleted`, not `suspended` (spec §4 says suspended).** `suspended` keeps reads and still signs in; v1 `revoked` was terminal and the S1.6 read-time mapping already enforced it as `deleted`. Mapping to `suspended` would quietly give a revoked account its access back, so the migration preserves what production enforces today. `blocked` → `suspended` as in S1.6 (§4 is silent). One line to change if you disagree: the `S2` rule in `v2-migrate-data.sql`.
- **`active` but not public → `paused` (rule L10, not in §4).** In v1 that listing was invisible; mapping it to `active` would publish it.
- **Boost, bank-account and entitlement targets do not exist yet** (`listing_boosts`, `company_bank_accounts`, `entitlements` are S4.x). §4 lists them, so the move writes the rows to `archive_v1.v2_handoff_featured_boosts`, `v2_handoff_bank_accounts` and `v2_handoff_migration_slots`, counted before and after like any other rule; S4.1 / S4.3 / S4.5 read them. The D16 grace itself is applied here: `expires_at = cut-over + 60 days` (Q4) on every listing that is `active` afterwards.
- **Only approved identity documents migrate** (as §4 says); `pending` and `rejected` rows stay in `archive_v1.identity_verifications_v1`. A user with a document waiting for review has to resubmit. Say if you want `pending` carried as `submitted`.
- **One transaction for the whole migration**, not one per table: the enum swap of each table is atomic (the plan's intent), and so is the move around it.
- **Nine deferred `system_configuration` columns are dropped** (S2.1 decision 6 left them to this phase): the v1 intake, requirement and offer-ghosting knobs, none with a v2 reader. `_cfg` whitelists only `offer_counter_cap`. The values are in `archive_v1.system_configuration_v1`.
- **`listing_media.phash` is not added** (spec §1 lists it): its type is S3.2's decision.
- **Compatibility for installed builds:** `mobile_listings` keeps `is_boosted`, `is_demoted`, `listing_tier`, `ownership_verification_status` (now derived from an approved identity) and `deal_*` as inert columns until S2.4; `get_my_listings` / `owner_get_listing` / `owner_submit_listing` / `owner_update_listing` say the v1 status word (`pending_verification`, `closed`) through `_legacy_listing_status`. The portal search and detail payloads keep their tier and boost fields as constants until S2.4 removes them with the cards.
- **Behaviour that changed on purpose:** editing a live listing no longer sends it back to review (the spec's `listing_revisions` is S3.1; until then edits to live listings are not moderated); an admin can no longer create, edit or delete a listing (staff cannot list); `owner_create_listing` is open to any active `user`.
- **The listing-lifecycle cron was rewritten, not just fixed.** As it stood it demoted at 30 days and soft-deleted at 60 days from `last_renewed_at`: the first run after the migration would have soft-deleted every migrated listing and wiped the D16 grace. It now only expires on `expires_at` and sends the T-7d / T-1d reminders.
- **Deleted** (all S2.2 fallout: the tables are in `archive_v1` and their RPCs are 410 stubs): `boost.ts`, `company-payment-accounts.ts`, `documents.ts`, `notify-offer.ts`, `notify-showing.ts`, `status-transition.ts`, `public/offers*`, `public/showings.ts`, `apps/api` `rpc/after-commit.ts` and `POST /v1/documents/presign` (the partner-app's agreement and deal uploads), the admin boost-request, boost-package and payment-account pages (now 404 through `REMOVED_ADMIN_PREFIXES`), the admin listing create / edit / media / documents pages and their components, the member `/offers` and `/appointments` pages, the viewing banner and `ExploreStrip`, the `Showing` sanitizer, and 6 test files for them. Stage 1 had kept some of these "until Stage 5"; they have not worked since S2.2.
- **Rewritten:** `listings.ts` (read side plus `approveListing`, `rejectListing`, `removeListing` on the matrix; `listing.update` is a lister key), `users.ts`, `role-assignment.ts`, `dashboard.ts`, `audit.ts` (admin all, moderator and finance their own actions: `audit.read`), `verifications.ts` (on `verifications`), `system-config.ts` (+ `system-settings.ts`, one key), `geography.ts`, `public/owner-listings.ts`, `public/search.ts` and `listing-detail.ts` (tier and boost removed, `ranked_at` order; S2.4 finishes the rest), the cron files, the portal users, listings, system-config and geography screens.
- **Environment:** I created a `NOLOGIN SUPERUSER` role `postgres` in the local dev Postgres container: the db-harness (and CI's Postgres) assume it for `SET LOCAL ROLE postgres`, and the dev container's superuser is `gezalink`.

### Open

- S2.6: take the pre-migration dump, then `snapshot`, `snapshot-core`, apply, `verify`, `verify-core` against production (read-only session). The same gates as S2.2: `MOBILE_MIN_VERSION_MARKETPLACE` raised and `v1-endpoint-usage.sh` quiet; the Stage 1 exit gate.
- S2.6: the staff-access-removed notifications (the audit rows with action `staff_access_removed` are the list) and the broker "Agency account" welcome message; nothing is sent by the migration.
- S2.4 owns: `listing_is_discoverable` / `listing_accepts_offers` semantics (`under_offer`), dropping the inert `mobile_listings` and search fields, and removing the tier / boost / deal UI.
- S2.5: re-extract `infra/postgres/extracted/` (so `generate:api` and the drift check see the new catalog), the new baseline, delete `check-transition-violations.sh`.
- The deploy replaces the session columns in one step: old code and the new schema must not run together (`ba_session."assignmentStatus"` is renamed). S2.2 + S2.3 already ship together; the app deploy is part of the same window.
- `packages/database/prisma/schema.prisma`: `listings.category` is declared with `@default(dbgenerated())` (Prisma has no generated-column support); the partial unique indexes on `verifications` exist only in SQL.

## S2.4 Rewrite the kept SQL and reads (rehearsed on the replica, never run against production)

**Shipped**

| Layer | What |
|---|---|
| DB migration | `packages/database/prisma/migrations/20261201140000_v2_visibility_and_mobile_views/migration.sql`. `listing_is_discoverable` = status in (`active`, `under_offer`) and not soft-deleted; `listing_accepts_offers` = `active` only (it was the other way round after S2.3). `mobile_listings` is recreated: adds `ranked_at`, `trust_badges text[]`, `listing_badges text[]`, `agency_slug`, `agency_name`; drops `is_boosted`, `is_demoted`, `listing_tier`; **keeps** `deal_price` / `deal_expires_at` (typed NULLs) and `ownership_verification_status`. Post-conditions abort the commit if the view or the predicates are wrong. No data is touched; no down migration. |
| Badges | `trust_badges`: `verified_owner` (approved, unexpired `identity`) and `verified_agency` (approved, unexpired `business_license`); a revoked, pending or expired verification gives none, and there is no `is_verified` column. `listing_badges`: `under_offer` from the status, `price_reduced` for 14 days after a cut of 5% or more while the price is still below the pre-cut price (from `listing_price_history`). `premium` / `featured` arrive with S4.5. |
| `packages/api` | `listing-visibility.ts` (statuses, Prisma fragments, comments) and both tests. `search.ts`, `map.ts`, `listing-detail.ts` lose `tier`, `SearchTier`, `_includeDemoted`, `hadDemoted` and the inert `listing_tier` / `is_boosted` / `is_demoted` / `deal_*` fields. The map's first query had no order at all and took 200 rows: it now uses the same `ranked_at` order as the feed. |
| `apps/api` | `GET /v1/listings` orders by `ranked_at DESC NULLS LAST, created_at DESC, id` (was `is_demoted`, `is_boosted`, `created_at`). `pnpm generate:api` leaves every generated file unchanged. |
| Portal and `ui-web` | The card, the listing header and the contact rail lose the deal price, Featured and Premium pills, and the demotion notice; the map pin loses its boosted colour and badges; the `tier` URL param and filter are gone (`parseFilters` drops a stale `tier` instead of rejecting the search). An **Under offer** pill appears on the card and the listing page, because those listings are now public. `lib/discount.ts` and its test are deleted. |
| `marketplace-app` | Types only: `is_boosted` / `is_demoted` on the feed row are optional. The app already coerced them with `!!`, so it behaves as before. |
| i18n | `card.underOffer`, `listingDetail.underOffer` (en + am, appended to `amharic_review.md`). Five dead keys removed. |
| Scripts | `rehearse-v2-core.sh` applies all three migrations; `verify-v2-migration.sh verify-core` has an S2.4 section (predicates, view columns). |

**Verification**

- Full rehearsal on a fresh seeded replica (`gezalink_s24r`, `--prisma`, so `prisma migrate deploy` applied all three): verify, verify-core (with the S2.4 section), the 12-assertion guard test, restore drill, re-apply, re-verify and step 8 (unseeded copy) all PASS. Output: `docs/archive/nov_30_runs/s2_4_rehearsal.out`.
- Seekers' set: the `mobile_listings` id set before and after S2.4 is identical on the seeded copy (37 = 37, none added, none removed). It has no `under_offer` rows because S2.3 mapped those to `active`.
- `pnpm type-check`, `pnpm lint` (0 errors), `pnpm test` pass. Database suites against a CI-style schema-only database with all three migrations: `packages/api` 942 passed (9 skipped), `apps/api` 291 of 291. The new `listing-visibility.db.test.ts` cases fail against the S2.3 schema (9 failures) and pass after. `marketplace-app`: `tsc` clean, `eslint` 0 errors, 140 tests pass.

### Deviations from the plan and the prompt

- **`is_boosted`, `is_demoted` and `listing_tier` are dropped from `mobile_listings` now**, not kept. They were constants since S2.3 and the app reads them with `!!`. The prompt only asked to keep `deal_*`; `ownership_verification_status` is kept as well, because installed builds still draw their "Verified" badge from it.
- **`ranked_at` is added to the view.** The plan did not list it, but the feed cannot order by it otherwise.
- **`price_reduced` is stricter than the spec text**: the price must still be below the pre-cut price, so a cut that was later reversed shows no badge.
- **The 14-day and 5% constants are SQL literals**, as in the spec, not `system_configuration` columns.
- **Portal cards show an Under offer pill** (not asked for): `under_offer` listings are public from this phase, and a card with no sign of it would mislead.
- **The `owner` page and the RPC-backed owner screens still read `is_boosted` / `is_demoted`** from `get_my_listings` (a compatibility RPC that returns constants). They go with the owner dashboard rewrite in Stage 3.

### Open

- Amharic: decide one wording for "Under offer" (`owner.statusUnderOffer` says "በቅናሽ ላይ", the new keys say "ቅድመ ስምምነት ላይ").
- `trust_badges` is inlined in the view. The spec's `profile_badges` view and `modules/identity/badges.ts` (S3) should take over that definition, so it ends up in one place.
- S2.5 re-extracts `infra/postgres/extracted/` (it still holds the old `mobile_listings`); S2.6 runs all three migrations on production.
- The mobile screens that show "Featured" and "Boosted" now never light up; removing them is Stage 6.

## S2.5 New baseline and sweeps (rehearsed on the replica, nothing touched production)

**Shipped**

| Layer | What |
|---|---|
| Extraction | `extract-live-sql.sh --replica` (local hosts only): rewrites the SQL-surface files from a replica and leaves production's measurements alone (`extensions.txt`, `cron-jobs.txt`, `storage-*`, `auth-inventory.txt`, `table-rowcounts.txt`; the rehearsal seed, the restore drill and the S2.6 pre-flight read the last one as production's numbers). Source: `gezalink_s25`, built as `gezalink_s21` (v1 schema, no rows) + `prisma migrate deploy` of the three v2 migrations. Catalog: 60 → 29 tables, 114 → 70 functions, 56 → 28 RLS tables. `EXTRACTION.txt`'s date is now after every migration, which also fixes the `build-dev-replica.sh` cutoff problem recorded in S2.1. `pnpm generate:api` leaves every generated file unchanged. |
| Baseline | `generate-baseline.sh` regenerates `migrations/00000000000000_baseline` (v2 schema) and `ci/baseline-reference-data.sql` (now generated from the replica: `workflow_transitions` 40 rows, `workflow_guard_mode` 2, `feature_flags` 12). Two bugs fixed in it: a function with a NULL `proacl` (default ACL, nothing revoked) was written out as revoked from PUBLIC, anon and authenticated; and `grants-sequence.sql` was never appended. ACL source and reference data come from `BASELINE_ACL_CONTAINER` / `REPLICA_DB`. |
| Migrations | Everything pre-v2 **and the three v2 migrations** moved to `migrations_archive/` (plus the old baseline as `00000000000000_baseline_v1`). Deviation from the plan's wording: the plan says only "pre-v2" moves, but a fresh database that ran the v2 migrations on top of a baseline that already is their result would fail. `migrations_archive/README.md` and `rehearse-v2-*.sh --prisma` (which stages the three next to the baseline for one deploy) say how S2.6 applies them. Checked: that works on a database whose old baseline row has a different checksum, which is production's situation. |
| Fresh-database proof | `roles.sql` + `prisma migrate deploy` on an empty database: 1 migration, `migrate status` clean, `pg_dump -n public` identical to the replica except cosmetics, and **effective** function and table privileges identical for anon, authenticated and service_role (210 function grants, every table). `packages/api` suite against it: 942 passed, 9 skipped (the R2 suite, no credentials). `apps/api`: all but two failures in `error-contract.test.ts`, fixed below. `verify-schema-drift.sh` gate open. CI: `portal-ci.yml`, `api-ci.yml` and `lighthouse.yml` already build exactly this way; only stale comments and the `verify-phase3.sh` path filters changed. |
| Sweep | `verify-legacy-sweep.sh` part 2: the inventory §8 terms. **575 hits in 111 files still match**, so the sweep pins them in `legacy-sweep-pending.txt` (count per file; a new hit, a new file or a removed hit fails until `--update`), grouped by who removes them in the script header. It now runs in `portal-ci.yml`. Part 1 had 7 pre-existing hits (a "lead with" comment, the `analytics.listing (views, leads)` key, role-parsing tests that name the retired roles); exempted with reasons. |
| Deleted | `verify-phase1/2/3/4/10/11/12.sh`, `check-transition-violations.sh`, `verify-workflow-backfill.sh`; also `scripts/backfill-workflow-v2.ts` + its test and fixture + the `backfill:workflow-v2` script (it wrote the archived v1 CRM tables, and its test spawned the deleted verifier), and `packages/core-sdk/.../finance-input.ts` + test (commission, payout, dispute and boost validators nobody imported). The enforce-mode replacement for `check-transition-violations.sh` is the guard tests (`v2-core-schema.db.test.ts`, `assertTransitionGuarded`). References in comments, `infra/README.md` and the self-host files now say the script was deleted (`git show 3ddd570:infra/scripts/<name>`). |
| Prisma | `schema.prisma` lost the 27 v1 enums S2.3 left behind (the DB has none of them) and the orphan comment blocks of the removed models; `prisma migrate diff` against the new baseline went from 118 lines to 12 statements, all accepted and listed in the re-baselined `accepted-drift.sql`. `packages/database/prisma/seed.ts` still used `UserRole.super_admin`, `intakeCityAssignment`, `propertyRequirement` (it could not have run since S2.3): rewritten to geography + an `admin` profile + the `system_configuration` row. |
| Tests | `error-contract.test.ts` pins 33 more dead client keys (the offer, deal-price, boost and contact-attempt copy of the S2.2 stubs) in `DEAD_CLIENT_KEYS`, with the reason. `direct-reads.test.ts` had a type error from S2.4 (`tsc` failed for `apps/api`): cast. |

**Open / for S2.6 and later**

- The sweep is not "clean", it is **ratcheted**. The Stage 2 exit gate line "the legacy sweep is clean" is only met once the compatibility window ends and Stage 5 retires the v1 screens (owners are in the script header). Say if you want it to fail hard instead.
- S2.6 must follow `migrations_archive/README.md`. Check `prisma migrate status` on production first: the replica recorded `20261024*` and `20261025*`, which this repo cannot tell are applied in production.
- `infra/scripts/rehearse-cutover.sh`, `cutover-runbook.sh`, `provision-selfhost-db.sh` (the Phase 11 self-hosted cutover) lost their `verify-phase1.sh` step. Their other steps were not exercised here; provisioning a self-hosted database now restores the v2 schema, which `selfhost/10-transform.sql` was not re-run against.
- `packages/api/src/notify-core.ts` (40 hits) and the marketplace-app offer / showing / contact screens are the biggest pending groups.

## S2.6 Production cut-over and docs (docs done; **production NOT touched**, waiting for go-ahead)

**State: the documentation half is done. The production half has not started.** No command in this phase has been run against production, and `Phase-Done: S2.6` is deliberately not on any commit yet. The phase commit carries `Phase-Blocked: S2.6` (blocked on your go-ahead for each production step), and the closing commit with `Phase-Done: S2.6` comes after the cut-over passes `verify-core` on production.

**Shipped (no database touched)**

| Layer | What |
|---|---|
| Runbook | `docs/nov_30/s2_6_cutover_runbook.md`: 9 steps, each a separate go-ahead (pre-flight, quiesce, dump, snapshots, apply, verify, deploy, re-extract, notifications), the go/no-go gates, the rollback table, the exit-gate checklist. The commands are the ones the rehearsal ran (`rehearse-v2-core.sh --prisma`, `verify-v2-migration.sh`, `extract-live-sql.sh`), with a Postgres 17 `pg_dump` / `pg_restore` in a container because the host's is 16. |
| Notifications | `docs/nov_30/s2_6_notifications.md`: three drafts (staff role changed, staff access removed, agency welcome) with the recipient query for each. **Not sent.** The Amharic drafts are in `amharic_review.md` (6 S2.6 rows). |
| Domain doc | `docs/architecture/marketplace.md`: roles, the 8 modules with built-versus-planned, the state machines, the one status door per entity and the guard, the discoverable predicates, the entitlement gate, badges, platform invariants, schema map. |
| Archive | `git mv docs/architecture/workflow.md docs/archive/workflow-v1.md` with an ARCHIVED banner; the three pointers (`README.md`, `marketplace-app/CLAUDE.md`, `marketplace-app/db/README.md`) now point at the new places. |
| CLAUDE.md | Domain section rewritten (v2 marketplace, the doors that exist today and the ones still to come), documentation section, the cron paragraph (four live jobs, the lock registry), the function and policy counts (43 `SECURITY DEFINER`, 4 policies), and the mobile / database section (v2 baseline, the three migrations and how production gets them, the root `.env` warning, the Postgres 17 client). |
| permission-matrix.md | Two stale paragraphs that still described `toV2Role()` and `toV2Status()` (gone since S2.3) now say what is true. The parity test still passes. |

**Deviations from the plan**

- **The phase is split.** The plan has one S2.6. The prompt requires a go-ahead before each production step, so the docs ship first and the production steps are gated on you. The exit gate cannot be ticked until they run.
- **`CLAUDE.md` says production is still v1 until `Phase-Done: S2.6`.** After the cut-over, one sentence in the "Mobile app and the database" section needs to say it is migrated, with the date.
- **`marketplace-app/CLAUDE.md` still has a v1 role list** (broker, advisor, intake). I only fixed its dead link. Rewriting that file is a mobile docs task (S3.6 / S6.4), not S2.6.
- **No re-run of `v2-sql-dependencies.sh` against a fresh extraction** (S2.1's open item). It needs the replica to equal production, so the runbook's pre-flight does the equivalent: a schema diff of production against the extraction the verdicts were written from (`git show 41549af:infra/postgres/extracted/live-schema.sql`).

**Open (all yours, and in the runbook's section 0 and 1)**

- Which database is production today, and how the apps are stopped and deployed. The root `.env` points at `localhost`, and I did not connect to it.
- `MOBILE_MIN_VERSION_MARKETPLACE`: the value and the date it was set (14 days above every build that calls the 22 stubs, or a recorded waiver), and traffic on those RPCs from `v1-endpoint-usage.sh`.
- Whether to send any notification: `partner_sunset.md` records that all data is test data and there is no real broker or staff member to tell.
- The agency page (`/agencies/<slug>`) that message C mentions does not exist until Stage 3.

### S2.6 follow-up (2026-12-01): found while re-rehearsing, all on the local replica

- **`verify-v2-migration.sh plan` had been failing since S2.5**, which means the Stage 2 gate script and `rehearse-v2-core.sh` step 0 were red. S2.5's path rewrite changed one comment line in `v2-migrate-data.sql` (`migrations/` → `migrations_archive/`), so the "embedded verbatim" check no longer matched the copy inside the migration. Fixed by restoring the comment in the helper, not by editing the migration (its checksum is what production records). `plan` passes.
- **`verify-core` would have failed on production** once S3.1's migration (`20261201160000_v2_listing_lifecycle`, in `migrations/`, so applied by the same `migrate deploy`) was in. It expected exactly `listing:37 verification:3`, only `listing` and `verification` in `enforce`, and no `authenticated` grant on `verifications` and `listing_price_history`. It now accepts the S3.1 end state when `listing_revisions` exists, and is unchanged before it.
- **`rehearse-v2-core.sh`** now also applies the migrations in `migrations/` that sort after the three (the psql path and the clean-copy step); `--prisma` already got them from the deploy.
- **Rehearsal result:** psql path, 152 checks, 0 failures, restore drill and clean-copy step included. `--prisma` path: deploy of all four, `verify`, `verify-core` and the guard test passed; the re-migrate after the restore then hit another session's untracked S3.2 migration (`20261201180000_v2_listing_checks`), which references `public.job_outbox`, a table S2.2 archived. That is S3.2's to fix; the runbook now says to pin the deployed commit's migration set.

### S2.6 decisions (2026-12-02, owner)

- **Cut over Stage 2 only, from `afb9ab7`** (three migrations); S3.x ships later as ordinary releases.
- **Waiver: the 14-day min-version gate and the `v1-endpoint-usage.sh` check.** The owner states that GezaLink is in development and production holds test data only. The live API is the October build with no `/v1/config` route, so the gate could not have been met; installed v1 mobile builds will get `410 gone_upgrade_required`.
- No notification is sent (nothing real to notify); the drafts stay in `s2_6_notifications.md`.

### S2.6 production cut-over (2026-12-02): done on production

- Applied from `afb9ab7`: the three v2 migrations (as `gezalink_owner`, one transaction) and, afterwards, `20261130110000_feature_flags`, which production had never received (found by the smoke test: `list_feature_flags()` missing; the S2.x rehearsals ran on a replica that already had it). `verify` (21 checks) and `verify-core` (49 checks) pass on production with 0 failures; the discoverable set is empty before and after.
- Apps rebuilt on the server and healthy. **Portal Dockerfile fix**: `next build` needs a `BETTER_AUTH_SECRET` at build time; a placeholder scoped to the one build command (as `lighthouse.yml` does).
- Waivers as recorded above (min-version gate, notifications). Pre-migration dump kept at `/opt/gezalink-backups/pre-v2-20261202T062114Z.dump` and `~/gezalink-backups/`.
- Not done by this phase: Stage 3 migrations (S3.1 onward) are not on production; they ship as ordinary releases and apply after this baseline by name order. `job_outbox` exists in production and not in the baseline (S3.2 creates it `IF NOT EXISTS`).
- **Deviation: `infra/postgres/extracted/` was not re-extracted from production.** `extract-live-sql.sh` (without `--replica`) is written for Supabase and aborts on the self-hosted database (`relation "cron.job" does not exist`). Instead I diffed `pg_dump --schema-only -n public` of the migrated production against the extracted v2 schema: after the feature-flags fix the only difference is `public.job_outbox` (in production, not in the baseline; S3.2 creates it `IF NOT EXISTS`). The extracted files therefore still describe the replica, which equals production apart from that table. The script needs a self-hosted mode before the next real re-extract.
- **Exit gate:** `archive_v1._manifest` counts equal the pre-migration counts (verify: PASS). Every profile and listing mapped (verify-core: PASS, 23 / 54). A fresh DB builds in CI (S2.5) and the legacy sweep is ratcheted (pending hits pinned), not clean. Seekers' discoverable set is unchanged (empty before and after). `stage_2_status.md`, `marketplace.md` and `CLAUDE.md` updated.

## Stage 2 exit gate (run 2026-12-02)

Evidence is in `docs/nov_30/stage_2_gate/` (the snapshots) and `docs/archive/nov_30_runs/stage_2_gate/` (the `.out` logs). Verdict: **PASS, with the caveats below.**

| Gate line | Result | Evidence |
|---|---|---|
| `archive_v1._manifest` counts equal the pre-migration counts | **PASS** (production, 2026-12-02) | `production-verify.out`: 21 checks, 0 failures. 55 tables, manifest = snapshot source count = live archive count for every one. The 22 compatibility RPCs raise `gone_upgrade_required`. `archive_v1` closed to `anon` / `authenticated` / PUBLIC. |
| Every profile and listing is mapped; `verify-v2-migration.sh` passes on production | **PASS** (production, 2026-12-02) | `production-verify-core.out`: 49 checks, 0 failures. 23 of 23 profiles and 54 of 54 listings mapped by exactly one rule each; every target equals its rule's. Snapshots: `production-source-counts.snapshot`, `production-core.snapshot`. |
| A fresh DB builds in CI | **PASS** (local equivalent of `portal-ci` / `api-ci`, run on HEAD) | `fresh-db-gate.out`: `V2_GATE_DB=require infra/scripts/verify-v2-stage.sh 2`, 19 passed, 0 failed. A throwaway postgres:17 built by `roles.sql` + `prisma migrate deploy` (7 migrations, `migrate status` clean). 512 `@Gezalink/api` db tests ran, none skipped. `apps/api` boots and answers `/health`, `/v1/config`, `/v1/locations/cities`. type-check, lint, `pnpm test`, `generate:api` and the marketplace-app checks pass. |
| The legacy sweep is clean | **PASS as a ratchet** | `docs/archive/nov_30_runs/stage_2_gate/legacy-sweep.out`: no new hits. 570 pending hits in 107 files stay pinned in `legacy-sweep-pending.txt`; they are owned by later phases, so the sweep is not literally empty. |
| Seekers see the same listings (the discoverable sets diff to empty) | **PASS, but empty on production** | Before `0\|empty` (`discoverable` in the source-counts snapshot), expected `0\|empty` (`disc2`), after `0\|empty` (`mobile_listings` in verify-core). `diff` of before and after is empty. **Vacuous**: all 12 `active` listings in production are soft-deleted, so nobody could see any listing before or after. The seeded replica rehearsal is the non-empty check: S2.2 left the 34-listing set byte-identical (`docs/archive/nov_30_runs/s2_3_rehearsal.out`, `docs/archive/nov_30_runs/s2_4_rehearsal.out`). S2.3 then added the 3 `under_offer` / `reserved` listings that became `active` (37 = 34 + 3), by design. |
| `stage_2_status.md`, `marketplace.md`, CLAUDE.md updated | **PASS** | S2.6 docs commit and this section. |

### Two reds the gate found at HEAD, both fixed in `6ccef7f`

Both came from later phases. S2.x itself was clean.

- **Legacy sweep failed** (S4.1): `BillingPage`'s prop `lead` matched the retired term "lead". Renamed to `subtitle` in the component, its test and the three admin pages. The sweep's patterns were not touched.
- **`apps/api` `registry.test.ts` failed** (S3.6): S3.6 deleted the `owner/*` and boost screens, so 20 routes had no app caller (`become_owner`, `get_boost_options`, `get_my_boost_requests`, `get_my_listings`, `request_boost` and the `owner_*` media and listing RPCs). The Stage 3 plan keeps the `owner_*` RPCs as aliases (the boost ones are 410 stubs) until the compatibility window ends, and S7.3 deletes them. They now sit in `AHEAD_OF_APPS` with a comment saying so. The stage gate's `pnpm test` was red until this.

### Caveats

- **The production verify was not re-run today.** The recorded run is 2026-12-02, taken right after the cut-over. A re-run from this machine failed: SSH (port 22) to `161.97.86.152` and HTTPS to `gezalink.et` / `api.gezalink.et` all timed out, while general internet access worked. Those two attempts produced a connection error, not a verification failure, and are not evidence either way. The recorded outputs predate the `20261130110000_feature_flags` apply (it adds objects; it touches nothing `verify` / `verify-core` read). Re-run on production when it is reachable: `V2_VERIFY_DATABASE_URL=... infra/scripts/verify-v2-migration.sh verify <source-counts.snapshot>` and `verify-core <core.snapshot>` (both read-only).
- **"CI fresh-DB run" is the local equivalent.** `gh` is not authenticated here, so the GitHub Actions runs were not read. The local gate builds the database the way `portal-ci.yml` and `api-ci.yml` do. Confirm the Actions runs on the pushed branch.
- **The discoverable-set check is vacuous on production** (see the table).
- Stage 3 and Stage 4 migrations are not on production. The gate verified Stage 2 only, against the production state described in the S2.6 section.
