# Phase 0 findings — Supabase → self-hosted migration

**Status:** Phase 0 complete. **Gate OPEN** — the one real blocker was fixed on 2026-09-28 (§6).
**Run:** 2026-09-28, branch `portal-audit-fixes`, against the live database via `DIRECT_URL`.
**Companion to:** [`migration-to-rest-api.md`](./migration-to-rest-api.md) §3.

Reproduce everything here with:

```bash
set -a && . apps/portal/.env && set +a
infra/scripts/extract-live-sql.sh          # 0.2 — live SQL surface → infra/postgres/extracted/
docker compose -f infra/docker-compose.dev.yml up -d
infra/scripts/build-dev-replica.sh         # 0.4 — local replica
infra/scripts/verify-schema-drift.sh       # 0.1 / 0.5 — the gate
```

---

## 0. Summary

Phase 0's job was to find out whether the repository describes the production
database. **It does not.** That is the headline finding, and it changes Phase 1.

| Gate | Result |
|---|---|
| Local replica matches live, object for object | **PASS** — 60 tables, 114 functions, 107 `SECURITY DEFINER`, 56 RLS tables, 6 policies |
| Password hashes are all bcrypt | **PASS** — 22/22 `$2a$` cost 10 |
| Zero orphans between `auth.users` and `profiles` | **PASS** — 0 both directions |
| Storage inventory recorded | **PASS** — 35 objects, 5.29 MB, one bucket |
| Live schema matches `prisma/schema.prisma` | **WAS FAIL** — 35 statements, one a live bug. **Fixed** 2026-09-28; 29 remain, all accepted (§2.2–2.3) |
| Migration history is internally consistent | **PASS** — the duplicate row is Prisma's recovery pattern, not corruption (§3, corrected) |
| ~~Rebuild the database from migration files~~ | **IMPOSSIBLE** — see §1 |

One real blocker — a user-facing production bug Phase 0 turned up
incidentally — **found and fixed** (§6). The second item this document
originally listed as a blocker turned out not to be one; §3 records the
correction.

---

## 1. The repository cannot rebuild the production database

The plan's §0.1 assumed the migration files and the live schema might have
drifted, and that the fix was to reconcile them. The real situation is a
category worse: **large parts of production have no source at all.**

Four independent proofs, in increasing order of severity:

**a. `prisma migrate deploy` dies 9 migrations into 54.**
Migration `20260613000004_notification_retry_fields` runs
`ALTER TABLE public.in_app_notifications`. Nothing before it creates that
table. On a clean PostgreSQL 17:

```
Applying migration `20260613000004_notification_retry_fields`
Error: P3018   ERROR: relation "public.in_app_notifications" does not exist
```

**b. 18 production tables have no `CREATE TABLE` anywhere in the repository.**
Not in `packages/database/prisma/migrations/`, not in any of the six hand-run
SQL folders:

```
calendar_slots          cities                   city_admin_profiles
city_finance_profiles   commission_rules         company_payment_accounts
call_center_assignments disputes                 in_app_notifications
invoices                leads                    ledger_adjustments
listing_boost_records   listing_transactions     payout_requests
sub_cities              subcity_admin_profiles   system_configuration
```

These reached production through `prisma db push` or by hand. `leads`,
`invoices` and `listing_transactions` are core business tables.

**c. 102 of the 114 live functions are invisible to Prisma.**
`prisma migrate deploy` reads only `packages/database/prisma/migrations/`,
which defines 25 functions. The other 102 — including every RPC the mobile
apps call — come from the hand-run folders, which no tool replays.

**d. Replaying would create objects production does not have.**
`20260613000003_media_pipeline` installs the `trg_watermark_media` triggers and
the `watermark_retry_15m` cron job, both of which `POST` to a Supabase Edge
Function. Live has neither. Rebuilding from files would resurrect a broken
webhook.

### Why this happened

`CLAUDE.md` records that the live database was baselined on 2026-08-09 with
`prisma migrate resolve --applied`. That marks migrations as applied **without
running their DDL** — 34 of the 54 carry `applied_steps_count = 0`. The
baseline records history; it never proved the history was true. For 33 of them
the DDL had genuinely been run by hand. For one it had not (§3).

### Consequence for Phase 1

> **Phase 1 must migrate from a dump of the live database, not by replaying
> migrations.** `infra/postgres/extracted/live-schema.sql` — a full
> `pg_dump --schema-only` of `public`, `auth` and `storage` — is now the
> authoritative source, and the local replica is built from it. The plan's
> "build a throwaway DB from the migration files alone" step is deleted, not
> deferred: it cannot be made to work without inventing the DDL for 18 tables.

The one piece of good news: that dump is **self-contained**. It references
`extensions.`, `cron.`, `net.` and `vault` exactly zero times, so restoring it
onto a stock PostgreSQL 17 needs no Supabase extensions at all.

---

## 2. Drift between live and `prisma/schema.prisma`

35 statements when measured. §2.1 was fixed on 2026-09-28, taking it to **29**,
all of which are accepted rather than fixed — see §2.2–2.3. Itemised here
because "explainable line by line" was the gate.

### 2.1 A missing table — and a live production bug ✅ **FIXED 2026-09-28**

`recently_viewed` is in `schema.prisma` (model `RecentlyViewed`) and has a
written migration (`20260723120000_add_recently_viewed`) that is **recorded as
applied with `applied_steps_count = 0` while the table does not exist.**

This is not cosmetic. `packages/api/src/public/recently-viewed.ts` queries it
through Prisma from three Server Actions, and every one swallows the failure:

| Function | Called from | Behaviour today |
|---|---|---|
| `recordView()` | listing detail page | throws, caught, `console.error` — no view is ever recorded |
| `listRecentlyViewed()` | `RecentlyViewedRail` on the homepage and listing pages | throws, caught — rail is permanently empty for signed-in users |
| `syncGuestRecentlyViewed()` | `lib/sync/orchestrator.ts` on login | throws, caught — guest history is discarded at sign-in |

So the recently-viewed feature had never worked in production for signed-in
users, and failed silently.

**Resolved.** The existing migration was applied to the live database on
2026-09-28 and its `applied_steps_count` corrected to 1. Verified afterwards:
4 columns, 4 indexes, both foreign keys with `ON DELETE CASCADE`, RLS enabled,
the `own recently viewed` policy present for `authenticated`, and
`SELECT/INSERT/UPDATE/DELETE` granted to `authenticated` (plus `service_role`
by default privilege, so the portal's admin client can read it).

The upsert and select that the three Server Actions emit were then executed
against live inside a transaction and rolled back: the upsert succeeded, the
unique constraint collapsed a repeat into one row, and the select returned it.
`prisma migrate diff` dropped from 35 statements to 29 with zero
`recently_viewed` references remaining.

### 2.2 Foreign-key naming and referential actions — 15 drops, 11 adds

None of these are functional defects in the live database; all are places where
`prisma migrate dev` would rewrite production if run today.

**Five renames** — same columns, name differs because the datamodel added a
`map:` after the constraint already existed:

| Live | Datamodel |
|---|---|
| `offers_listing_id_fkey` | `fk_offer_listing` |
| `offers_tenant_id_fkey` | `fk_offer_tenant` |
| `offer_events_offer_id_fkey` | `fk_offer_event_offer` |
| `offer_advisor_actions_offer_id_fkey` | `fk_offer_advisor_action_offer` |
| `offer_advisor_actions_advisor_id_fkey` | `fk_offer_advisor_action_advisor` |

**Four recreated under the same name** — live omits `ON UPDATE CASCADE`, which
Prisma emits by default. Inert in practice: every referenced key is a UUID
primary key that is never updated.

`advisor_profiles_assigned_sub_city_id_fkey`, `fk_advisor_profile_id`,
`listing_reports_listing_id_fkey`, `fk_offer_advisor`.

**Six dropped and never re-added** — constraints that exist in the live
database but are not modelled in Prisma at all:

`advisor_profiles.fk_advisor_profile_blocked_by`,
`lister_verification_tasks.fk_lister_verification_lead`,
`lister_verification_tasks.fk_lister_verification_offer`,
`lister_verification_tasks.fk_lister_verification_resolved_by`,
`listing_reports.listing_reports_reporter_id_fkey`,
`listing_reports.listing_reports_reviewed_by_id_fkey`.

These are real referential integrity that a future `prisma migrate dev` would
silently delete. They should be added to the datamodel as relations.

### 2.3 Column and index differences

| Object | Live | Datamodel | Assessment |
|---|---|---|---|
| `listings.deal_price` | `numeric` (unconstrained) | `Decimal(15,2)` | Live accepts more precision than the model. Harmless on read; align the model. |
| `offers.updated_at` | `DEFAULT now()` | no default | Prisma sets the value itself. Cosmetic. |
| `listing_reports.reasons` | `DEFAULT '{}'::text[]` | no default | Cosmetic. |
| `listing_reports_created_at_idx` | `(created_at DESC)` | `(created_at)` | Live's is strictly better for the query that uses it. Keep live; add `sort: Desc` to the model. |

---

## 3. Migration history — the duplicate row is fine (corrected)

`_prisma_migrations` holds **two rows** for `20260924160000_lead_closure_reason`
against one directory on disk (55 rows, 54 migrations).

**An earlier draft of this document called that corruption and proposed
deleting a row. That was wrong.** Inspecting the rows shows Prisma's documented
failure-recovery pattern:

| ctid | started | finished | rolled_back | meaning |
|---|---|---|---|---|
| `(1,16)` | 15:29:09 | — | 15:30:54 | the failed attempt — `42710: type "LeadClosureReason" already exists`, with the full error in `logs` |
| `(1,17)` | 15:30:54 | 15:30:54 | — | the successful `migrate resolve --applied` |

Prisma ignores rows with `rolled_back_at` set, and `prisma migrate status`
against live reports **"Database schema is up to date!"**. The failed row is an
audit trail. **Leave it.**

`verify-schema-drift.sh` now counts only non-rolled-back rows, and additionally
shells out to `prisma migrate status` — which is the authoritative check.

Worth stating plainly, because it is the lesson of §2.1: `migrate status` reads
the bookkeeping table only. It reported "up to date" while `recently_viewed`
was missing from production. **A clean `migrate status` is not evidence the
schema is correct** — only a diff against the live schema is.

---

## 4. Corrections to the plan's inventory

The migration plan's §0 table counts `CREATE` statements across SQL **files**.
Files re-create the same object repeatedly, so those numbers overstate the live
surface — in one case by 7×. Counted against the live database:

| Plan says | Live actually has | Why it matters |
|---|---|---|
| 270 `SECURITY DEFINER` functions | **107** (of 114 total) | The Phase 12 port-to-Prisma backlog is 40% of the size assumed. |
| 35 RLS policies | **5** | RLS is *not* where authorization lives — see §5. |
| 413 `GRANT … TO authenticated` | **43** table + 110 routine | |
| 74 `GRANT … TO anon` | **32** table + 18 routine | |
| 218 `auth.uid()` call sites | 6 migration files + 107 secdef function bodies | |
| 51 RPCs called from mobile | **49**, all present live | No dangling client calls. |
| 5 `pg_cron` jobs | **1** | §4.1. |
| PostgreSQL 16 target | live is **17.6** | §4.2. |
| `pg_trgm` trigram indexes on `listings.title` | **not installed**, no trigram index exists | Delete from the plan. |
| 3 hand-run SQL folders | **6** | §4.3. |
| 28 migrations (per `CLAUDE.md`) | **54** on disk, 55 rows recorded | `CLAUDE.md` is stale. |

### 4.1 There is one cron job, and it points at a dead host

```
showing-reminder-15min  */15 * * * *
  net.http_post(url := 'https://geza-link-portal.vercel.app/api/cron/showing-reminder', …)
```

The portal deploys to **Cloudflare Workers**, not Vercel (`CLAUDE.md`,
`wrangler.jsonc`). This job has been firing every 15 minutes at a Vercel URL
that no longer serves the app. Worth checking independently of the migration —
showing reminders may not have been sent for some time.

It is also the only consumer of `supabase_vault` (it reads `cron_secret` from
`vault.decrypted_secrets`) and the only consumer of `pg_net`. Replacing this
one job retires both extensions.

The plan's other four jobs — `listing_demotion_30d`, `listing_soft_delete_60d`,
`listing_archive_90d`, `listing_boost_expiry` — do not exist in `cron.job`.

### 4.2 The live server is PostgreSQL 17.6, not 16

The plan targets 16 throughout. Migrating 17.6 → 16 is a **major-version
downgrade**, which `pg_dump`/`pg_restore` does not support. All infrastructure
here is built on 17. Two practical consequences:

- A PostgreSQL **16** client cannot dump the live database at all
  (`pg_dump: server version 17.6; pg_dump version 16.15`). The extraction
  scripts use catalog queries via `psql` (version-tolerant) and run `pg_dump`
  from a `postgres:17` container.
- `docker-compose.dev.yml` and `infra/postgres/Dockerfile` pin 17.

### 4.3 There are six hand-run SQL locations, not three

The plan names `db/`, `marketplace-app/db/` and `partner-app/db/`. Also:

| Location | Files |
|---|---|
| `db/` | 5 |
| `marketplace-app/db/` | 71 |
| `partner-app/db/` | 28 |
| `packages/database/prisma/*.sql` | 3 |
| `packages/database/prisma/patches/` | 1 |
| `packages/database/sql/` | 2 |
| `packages/database/phase1_migration.sql`, `scratch.sql` | 2 |

`packages/database/prisma/2026-07-10-listing-high-value.sql` is the sole source
for `set_listing_high_value()`, which is attached to a live trigger on
`listings`. Searching only the three documented folders would have missed it.

---

## 5. Authorization does not live in RLS

The single most important thing to carry into Phase 1.

**55 tables have RLS enabled. Five policies exist.** The other 50 tables are
therefore *default-deny* for `anon` and `authenticated` — RLS with no
permissive policy denies everything. The five that do have policies are
`in_app_notifications`, `offers`, `offer_events`, `saved_searches`,
`user_favorites`.

Everything else works through two mechanisms:

1. **107 `SECURITY DEFINER` functions**, which execute as their owner and so
   bypass RLS on the tables they touch. All 107 set `search_path TO 'public'`.
   This is where the mobile apps' authorization actually lives.
2. **`service_role` has `BYPASSRLS`**, which is how the portal's admin client
   reads all 59 tables.

A third, easily missed: **the three `mobile_*` views are owned by `postgres`
and are not `security_invoker`**, so they read their base tables with the
owner's privileges. Their filtering (`is_public`, `status = 'active'`,
`deleted_at IS NULL`) is in the `WHERE` clause, not in a policy.

> Recreate those views under a different owner, or with
> `security_invoker = true`, or create the functions as `SECURITY INVOKER`, or
> drop `BYPASSRLS` from `service_role` — and the database returns **empty
> results instead of errors**. Nothing raises. Anonymous listing search just
> goes blank. `verify-schema-drift.sh` asserts all four properties.

### On the `auth.uid()` shim

The plan proposes defining `auth.uid()` as reading `request.jwt.claims`, and
describes it as byte-identical to Supabase's. It is not. The live definition
checks a **legacy per-claim GUC first**:

```sql
-- live
SELECT coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
```

Equivalent for `auth.uid()` as long as our API only ever sets
`request.jwt.claims` — but `auth.jwt()` differs more materially, returning
`NULL` rather than `'{}'::jsonb` when unset. **Phase 1 should lift all four
definitions verbatim** from `infra/postgres/extracted/live-schema.sql` rather
than paraphrasing them. They cost nothing to copy.

---

## 6. Applied before Phase 1

**1. Created the `recently_viewed` table** — ✅ **applied to live 2026-09-28**,
fixing the §2.1 production bug. The migration was already written and correct,
including its RLS policy and `authenticated` grant:

```bash
psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -1 \
  -f packages/database/prisma/migrations/20260723120000_add_recently_viewed/migration.sql

psql "$DIRECT_URL" -c "
  UPDATE _prisma_migrations SET applied_steps_count = 1
  WHERE migration_name = '20260723120000_add_recently_viewed';"
```

Verification is recorded in §2.1. `prisma migrate diff` went 35 → 29
statements.

**2. ~~Remove the duplicate migration row~~ — NOT DONE, and should not be.**
An earlier draft proposed deleting it. Inspecting the rows first showed it is
Prisma's normal failure-recovery pattern, and `prisma migrate status` against
live reports clean. Deleting it would have destroyed an audit record and fixed
nothing. See §3 for the correction; `verify-schema-drift.sh` was updated to
count only non-rolled-back rows and to defer to `migrate status`.

**Remaining drift is accepted, not fixed — and baselined.** The 29 statements
in §2.2–2.3 are recorded verbatim in
`infra/postgres/extracted/accepted-drift.sql`, and section B of the gate
compares against that file rather than demanding zero drift. A gate that can
never open trains everyone to ignore it; a gate that fails only when drift
*changes* stays meaningful. Verified by removing one statement from the
baseline — the gate failed and named the exact statement.

That file is a fingerprint, not a migration. **Never run it**: it would rename
foreign keys on a live database for no benefit and would drop the six
constraints below that exist in production but are not modelled in Prisma.

The correct permanent resolution is to align `schema.prisma` *to production*
during Phase 1 — including adding those six foreign keys, which a future
`prisma migrate dev` would otherwise silently delete. That empties the
baseline.

### Also worth doing, outside this migration

- Check whether showing reminders have been silently failing since the portal
  moved off Vercel (§4.1).
- Update `CLAUDE.md`: it says 28 migrations; there are 54.

---

## 7. Phase 0 exit criteria

| Criterion | Status |
|---|---|
| `prisma migrate diff` against live is empty or fully explained | **Explained** — §2, all 35 statements |
| `infra/postgres/extracted/` committed | **Done** — schema, functions, policies, grants, views, triggers, indexes, extensions, cron, storage, row counts |
| Password-hash algorithm confirmed bcrypt | **Done** — 22/22 `$2a$` cost 10, no MFA factors |
| Local Compose stack boots | **Done** — PostgreSQL 17 + Redis |
| ~~`prisma migrate deploy` succeeds against it~~ | **Replaced** — impossible (§1). The replica is built from the live dump and verified object-for-object instead. |
| Storage object count + bytes recorded | **Done** — 35 objects, 5,292,954 bytes, bucket `media` (public, 5 MB limit) |
| Blocking fixes applied | **Done** — §6 |
| `verify-schema-drift.sh` exits 0 | **Done** — all three sections pass; drift matches the accepted baseline |

### Effect on the schedule

Phase 0 was budgeted at 3 days and the plan at ~63 engineering-days to cutover.
Two adjustments, in opposite directions:

- **Phase 12 shrinks.** 107 `SECURITY DEFINER` functions to port, not 270.
- **Phase 1 changes shape but not size.** Dump-and-restore instead of
  replay-and-reconcile — arguably simpler, since the dump is self-contained and
  needs no Supabase extensions.

Nothing found here extends the critical path. The risk that grew is
§5: the migration's real failure mode is not "the SQL does not run", it is
"the SQL runs and silently returns nothing".
