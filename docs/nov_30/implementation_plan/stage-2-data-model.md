# Stage 2: data model reset and migration

Goal: the database contains only v2 concepts. The v1 data is safe in `archive_v1`. Users are mapped to the new roles and account types. A fresh baseline is in place. Release **R-B** (no visible change for seekers).

References: `../spec/data-model.md` (table fate, row mapping, constraints).

## S2.1 Dependency analysis of the SQL surface

- Script `infra/scripts/v2-sql-dependencies.sh`. For every table that will be archived, it lists the dependent views, triggers, functions (from `pg_depend` and a text search of `pg_get_functiondef`), RLS policies, grants and sequences, and outputs `docs/nov_30/sql_drop_list.md`.
- Review that list by hand. Mark every function as **drop**, **rewrite** (`listing_is_discoverable`, `listing_accepts_offers`, `mobile_listings`, realtime notify triggers, the `owner_*` listing RPCs still in use) or **keep**.
- Output: the ordered DROP plan (views → policies → triggers → functions → tables).

## S2.2 Archive migration (rehearsed on the replica)

Migration `2026xxxx_v2_archive`:
1. `CREATE SCHEMA archive_v1`. Revoke all privileges from `authenticated` and `anon`. Grant `SELECT` to an `archive_reader` role used only by admin tooling.
2. `CREATE TABLE archive_v1.<t> AS TABLE public.<t>` for every archived table, and `*_v1` renames for the name clashes. Record row counts in `archive_v1._manifest(table, rows, archived_at)`.
3. Execute the DROP plan from S2.1.
4. Replace the compatibility-window RPC functions with stubs that `RAISE EXCEPTION 'gone_upgrade_required'` (apps/api maps this to 410).

Rehearsal: run it on the replica, then `verify-v2-migration.sh` (counts in the manifest equal the source counts), then restore-drill the replica from the dump to prove rollback works.

## S2.3 Core schema and data transform

Migration `2026xxxx_v2_core_identity_listings`:
- New enums: `UserRole` (admin, moderator, finance, user), `AccountType`, `ProfileStatus`, the v2 `ListingStatus`, `ListingCategory`, `VerificationKind` and `VerificationStatus`.
- Columns on `profiles` and `listings` added and removed as in data-model §1. New tables: `agency_profiles`, `verifications`, `listing_price_history`, `feature_flags` (if not done in S0.2).
- Enum swap pattern: add a new column with the new enum, backfill it with `infra/scripts/v2-migrate-data.sql` (row mapping §4), drop the old column, rename. This is done in one transaction per table.
- Auth projection: the session claims, deny-list and middleware read `profiles.status` + `role` (v2). Remove the `profiles.assignment_status` trigger and the `staff_assignments` dependency. Remove `toV2Role()` from S1.6.
- Seed v2 `workflow_transitions` for listings and verifications. Set the guard mode to `enforce` for both.

## S2.4 Rewrite the kept SQL and reads

- `listing_is_discoverable()` → status in (`active`, `under_offer`) and `deleted_at IS NULL`. `listing_accepts_offers()` → status `active`. `packages/api/src/listing-visibility.ts` is updated to match, and the `listing-visibility.db.test.ts` parity test is kept.
- `mobile_listings` view: drop `deal_*` (after the compatibility window), add `trust_badges text[]`, `listing_badges text[]`, `agency_slug`, `agency_name`.
- Search queries (`public/search*.ts`, `map.ts`): remove the tier and boost logic (Stage 4 brings boosts back properly). Order by `ranked_at`.

## S2.5 New baseline and sweeps

- Re-extract the live SQL (`extract-live-sql.sh`) on the replica. Generate a new `00000000000000_baseline` with `generate-baseline.sh`. Move the pre-v2 migrations to `migrations_archive/`. Make sure a fresh DB builds (`roles.sql` + `migrate deploy`) in `portal-ci.yml` and `api-ci.yml`.
- `verify-legacy-sweep.sh` gets the v2 retired-term list (inventory §8).
- Delete the obsolete scripts: `verify-phase*.sh`, `check-transition-violations.sh` (replaced by an enforce-mode test), `verify-workflow-backfill.sh`.

## S2.6 Production cut-over and docs

- Production: `pg_dump`, then `migrate deploy` (archive + core), then `verify-v2-migration.sh`, then re-extract `infra/postgres/extracted/`. Same procedure as P5.1.
- Notify affected staff (R8 mapping). Brokers get an "Agency account" welcome message.
- Write `docs/architecture/marketplace.md` (the new canonical domain doc: modules, state machines, the entitlement gate, badges) and move `workflow.md` to `docs/archive/workflow-v1.md`. Update CLAUDE.md: the domain section, the "never write a status" list and the "Mobile apps and the database" paragraph.

## Stage 2 exit gate

- [ ] `archive_v1._manifest` counts equal the pre-migration counts.
- [ ] Every profile and listing is mapped. `verify-v2-migration.sh` passes on production.
- [ ] A fresh DB builds in CI. The legacy sweep is clean.
- [ ] Seekers see the same listings as before the migration (the before and after discoverable sets diff to empty).
- [ ] `stage_2_status.md`, `marketplace.md` and CLAUDE.md are updated.
