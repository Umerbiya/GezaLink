# Stage 0 status

## v1 freeze (announced 2026-11-30)

**v1 is bug-fix only from now on.** No new v1 workflow features.

- Bug fixes land on `main` and are forward-ported to `v2/main`.
- All v2 work happens on `v2/main` and short-lived branches off it, named `v2/s<stage>.<phase>-<slug>`.
- `v2/main` is the long-lived integration branch. Progress is tracked in `STATUS.md` through `Phase:` and `Phase-Done:` commit trailers.

## S0.1 Clean working tree and freeze v1 feature work

Started from `chore/phase-5-owner-authz-validation-leftovers` with 214 uncommitted paths. Nothing was reset, checked out, stashed or deleted. Each group was committed:

| Group | What | Commits |
|---|---|---|
| B | Shared UI package trim (`packages/ui-web`), new portal deps (`cmdk`, `embla-carousel-react`, `sonner`), lockfile, `public/search.ts` and `report-listing.ts` | `a1821f4` |
| A | Public marketplace redesign (portal components, `(public)` pages, lib helpers, i18n, QA assets) | `982ef99`, `f0cb73a` |
| C | Lighthouse CI config moved to `lighthouserc.cjs` | `a98c02e` |
| D | `docs/UI`, `docs/oct_24` | `3f2577d` |
| E | v2 plan docs, `v2:status` tooling and workflow, on `v2/main` | `93edf74` |

Verified before committing A–D: `pnpm type-check` clean, `pnpm lint` 0 errors (153 pre-existing warnings), `pnpm test` green.

### Deviations from the plan

- `lighthouserc.json` was already staged for deletion before this session started, so its removal landed in `a1821f4` (group B) rather than with the Lighthouse commit `a98c02e` (group C).
- The `chore(v2): start S0.1` marker was committed after the housekeeping commits rather than before them. No product code was written before it.
- Fixed a missing space in the root `package.json` (`"generate:api":"pnpm` became `"generate:api": "pnpm`).

### Exit-gate exception: CI not run

The S0.1 exit says "CI green". CI could not run: every GitHub Actions run, including ones from months ago, ends in `startup_failure` with the annotation "The job was not started because your account is locked due to a billing issue" (payment authorization failed; the account has no payment method). Verified 2026-11-30 on runs for `v2/main` (`f0089b2`) and the chore branch (`3f2577d`).

Verification was local instead: `pnpm type-check` clean, `pnpm lint` 0 errors, `pnpm test` green, run on the tree before groups A-D were committed. `git status` is clean on `v2/main`.

**Open follow-up:** once the account lock is cleared, re-run CI. `portal-ci` and `api-ci` push-trigger only on `main` and on pull requests, so open a PR from `v2/main` into `main` to run the full suites. Any failure there is a bug fix on v2/main, not a reopening of S0.1.

### Not done in S0.1

`main` has not been fast-forwarded. It is 99 commits behind the chore branch and needs an explicit go-ahead.

## S0.2 Feature flags

**Shipped**

| Layer | What |
|---|---|
| DB | `20261130100000_feature_flag_audit_action` (enum value `feature_flag_changed`, its own migration because an enum value cannot be used in the transaction that adds it) and `20261130110000_feature_flags`: table `feature_flags(key PK, enabled, audience jsonb, description, updated_by, updated_at)`, RLS on with no grant to `anon`/`authenticated`, a stamp trigger, an audit trigger writing `audit_logs`, the SECURITY DEFINER readers `list_feature_flags()` and `current_profile_role()`, and the 12 seed flags, all off. |
| core-sdk | `src/feature-flags/`: `FLAG_KEYS`, `featureFlagAudienceSchema` (strict), `appConfigSchema`. |
| api module | `modules/admin/flags.ts`: `isEnabled(key, actor?, tx?)`, `evaluateFlags`, `matchesAudience`, `flagActorFor`, `isBillingEnforced`, 30 s in-process cache. |
| apps/api | `GET /v1/config` returns `{ flags, min_supported_version, billing_enforce }`. |
| portal | `lib/flags.ts` (`getFlags()`, `isFlagEnabled()`) and `components/flag.tsx` (`<Flag name fallback>`). |
| marketplace-app | `src/config/remote-config.ts` and `providers/remote-config-provider.tsx` (`useFlag`, `useRemoteConfig`): cached copy first, fetch at boot, on sign-in/out and on foreground (throttled to 30 s). |

**Audience semantics.** `{}` is everyone. `roles`, `profile_ids` and `percent` are OR-ed. `percent` is `fnv1a("<key>:<profile id>") % 100 < percent`, so it is stable per person and different per flag. A restricted audience never matches a guest. A malformed audience, an unknown flag or a failed first load is **off**; if a refresh fails the last snapshot keeps serving.

**Toggling until S6.1** (service role, e.g. on the replica or via the production SQL console): `UPDATE public.feature_flags SET enabled = true WHERE key = 'v2_moderation';` Each change writes an `audit_logs` row (`action = feature_flag_changed`, `note = <key>`). A toggle is visible within 30 s in each process.

### Deviations from the plan

- **`GET /v1/config` did not exist.** Only `GET /v1/config/min-version?app=` did. `/config` is new, a hand-written route in `routes/v1/config.ts`, not an S0.3 contract (the contract pipeline was not finished when this landed). `/config/min-version` is kept for shipped builds, and both read the same `MOBILE_MIN_VERSION_*` env vars. `?app=` defaults to `marketplace`.
- **`billing_enforce` is a constant `false`.** `system_configuration.billing_enforce` does not exist yet (Stage 4, S4.1 adds it). `isBillingEnforced()` is the single seam to change then.
- **`current_profile_role()` is an extra SQL function.** `authenticated` has no grant on `profiles`, so `loadActor` cannot run under `withUser` (the same reason `list_cities()` exists). Role audiences are resolved through this function instead.
- **`updated_by` has no foreign key**, matching `audit_logs.actor_id`, so Prisma's model and the SQL agree.
- **Portal pages that use `getFlags()` / `<Flag>` render per request** (`connection()`), otherwise a prerendered page would bake in the flags at build time. Do not put a flag in the shared public layout.
- **`marketplace-app`'s `UpdateGate` still calls `/config/min-version`.** It was left alone; `min_supported_version` from `/config` is available through `useRemoteConfig()` when the gate is moved over.
- **S0.2 was built on S0.3's uncommitted scaffold.** `flags.ts` uses `core/tx.ts` and the `modules/admin` index, and `/v1/config` relies on the `./modules/*` export map. S0.3's in-progress files were committed first as `c3b32d2` (`wip(v2): S0.3 …`, no `Phase-Done`; S0.3 stays 🟡), so every commit compiles.
- **One S0.3 regression fixed in passing.** `owner-authorization.test.ts` mocked `../domain/actor`, but `core/authorize.ts` now imports `./actor`, so the mock was bypassed and the test failed. The mock now targets `../core/actor` (in `c3b32d2`).
- **No i18n and no admin UI**: flags add no user-visible strings, and the admin toggle is S6.1.
- No permission-matrix key: reading a flag is not a protected action (`// permissions: n/a`). The write path (S6.1) will add one.

### Open

- The two migrations were rehearsed on the **dev replica only** (`localhost:55432`), applied there by `psql`, so the replica's `_prisma_migrations` does not list them. **They have not been applied to production**; that needs your go-ahead and a `pg_dump` first.
- `infra/postgres/extracted/` has not been re-extracted, so it does not yet list `list_feature_flags()`, `current_profile_role()` or `feature_flags`. Re-extract after the production deploy.
- Flags are not yet used by any screen. The first consumers are S1.1 (hide removed surfaces) and S3.x.

## S0.3 Module scaffold and contract pipeline (R6, R7)

**Shipped**

| Layer | What |
|---|---|
| DB | None. The pilot reads through the existing `list_cities()` / `list_sub_cities()` functions. |
| core-sdk | `src/contracts/`: `defineEndpoint({ method, path, auth, input, output, errors })` (zod), `locations.ts` (the pilot), `index.ts` (the registry, keyed `<module>.<name>`), `./contracts` export. Definition-time checks: strict input, path params must be input keys, snake_case error codes, only `GET` may be public. |
| api core | `packages/api/src/core/{permissions,authorize,actor,errors}.ts` (moved with `git mv`), `core/tx.ts` (`Tx`), `core/index.ts`. `domain/{permissions,authorize,actor,errors}.ts` are one-line `export *` re-exports, so no importer changed. Exports `./core`, `./core/tx`, `./modules/*`. |
| api modules | `modules/{identity,listings,discovery,billing,engagement,notifications,admin}/` with `service.ts`, `queries.ts`, `transitions.ts`, `actions.ts`, `index.ts`, `README.md` (ownership and rules from master plan §4). Only `admin` has code: the locations service. |
| apps/api | `routes/v1/contracts.ts`: one loop registers every contract. Order: handler from a typed map (a missing handler is a compile error) → 401 → strict zod input → `withUser(identity, tx => service(tx, actor, input))` → zod output (a service that breaks its contract is a 500, never forwarded) → error mapping. `GET /v1/locations/cities` and `GET /v1/locations/sub-cities`; the `/v1/geography/*` RPC aliases are untouched. |
| generators | `pnpm generate:api` now also runs `generate:contracts`, which writes `packages/api-client/src/contracts.generated.ts` (route table, input types, **output types**, error codes; no imports). `generate-openapi.ts` adds the contract operations with real request and response schemas. Both go through `zod/v4`'s `toJSONSchema`; the TS emitter (`apps/api/scripts/contract-schema.ts`) throws on any schema it does not support. |
| api-client | `client.contract(name, input?)`, typed from the generated file, same `{ data, error }` shape as `call()`. Still dependency-free; `type-check:rn` passes. |
| marketplace-app | `fetchCities()` in `services/api/geography-repo.ts` calls `locations.listCities` (jest test added). |
| tests | `core-sdk` contracts (9), `api-client` contract calls (4), `apps/api` `contracts.test.ts` (registration, 422 before the database, error mapping, and with a database the parity of both contract endpoints against the RPC aliases), the stale-artefact test for `contracts.generated.ts`, `modules-scaffold.test.ts` (files present, shims are the same bindings), admin locations service tests. |

**Verification** (2026-11-30): `pnpm type-check`, `pnpm lint` (0 errors, warnings unchanged), `pnpm test` all green; `pnpm generate:api` leaves the tree clean; `pnpm --filter @Gezalink/api-client type-check:rn` passes; `marketplace-app` `tsc`, `eslint`, `npm test` (158) pass. The database-backed `contracts.test.ts` and `generated-freshness.test.ts` were run against the local self-host Postgres (`localhost:55433`, not production): 15/15, and the pilot returns 8 cities and 8 sub-cities, identical to the RPC aliases.

### Deviations from the plan

- **The pilot calls the SQL functions, not Prisma tables.** `anon` and `authenticated` hold no grant on `cities` / `sub_cities`, so `tx.city.findMany` would fail with `42501`. `modules/admin/queries.ts` is the one place that changes when Stage 2 re-homes the tables.
- **`defineEndpoint` uses `zod/v4`** (inside the installed zod 3.25), because only v4 emits JSON Schema, which the type generator and OpenAPI are built from. Existing code keeps `zod` v3. Ids in the pilot are `z.guid()`, not `z.uuid()`: v4's `uuid` insists on an RFC version nibble and would turn a seeded id into a 500.
- **`apps/api` gained a `@Gezalink/core-sdk` dependency** (workspace link; the lockfile diff is that one line).
- **Output is validated at runtime**, unlike the 89 RPCs (which stay byte-identical pass-through). Deliberate: a contract states its shape.
- **No permission-matrix key.** Both pilot reads are public reference data and carry `// permissions: n/a`. The v2 matrix is rewritten in S1.6.
- **`fetchCities()` has no screen caller today**, so the pilot is exercised by its jest test and the API test, not by a screen. `fetchSubCities()` was not moved: it reads the all-sub-cities direct read with a different shape, and the contract returns active sub-cities only, which would change the owner screens' behaviour.
- **Layers skipped:** DB migration, portal web, portal admin and i18n (no user-visible strings, no new error codes).
- **`owner-authorization.test.ts`** mocked `../domain/actor`, which `core/authorize.ts` bypasses once it imports `./actor` directly; it now mocks `../core/actor` (fixed in `c3b32d2`). The three `vi.mock('../domain/…')` paths in other tests keep working because their subjects still import through the re-exports.
- **Process:** this session was interrupted and S0.3's files were committed as `c3b32d2` (`wip(v2): S0.3 …`, trailer `Phase`) so S0.2 could build on them. This phase's final commit carries `Phase-Done: S0.3`.

### Open

- **First `required` contract must solve the actor load.** `authenticated` has no grant on `profiles`, so `loadActor` inside `withUser` fails with `42501` (also the reason `current_profile_role()` exists). `routes/v1/contracts.ts` says so; resolve through a `SECURITY DEFINER` reader or the S1.6 roles work, and prove it with a `*.db.test.ts`.
- **The S0.4 guardrails are not in place yet**: no lint rule keeps bare `prisma` out of `modules/**`, and no test yet scans contract handlers for `assertCan`.
- `domain/{permissions,authorize,actor,errors}.ts` are shims; delete them with `domain/*` in Stage 1.
- CI could not run (billing lock, see S0.1); verification above is local.

## S0.4 Guardrails

**Shipped**

| Guard | What | Proof it can fail |
|---|---|---|
| Lint: no bare prisma in `modules/**` | `packages/api/eslint.config.mjs`: `@typescript-eslint/no-restricted-imports` on `@Gezalink/database` and `@Gezalink/database/*` for `src/modules/**`, `*.db.test.ts` exempt. `import()` and `require()` are not seen by that rule, so `no-restricted-syntax` closes them (and repeats the `prisma as any` selector, because a later config block replaces the earlier one). | Six bad forms (named, default-from-subpath, re-export, namespace, dynamic import, require) all error; a type-only import, a `*.db.test.ts` and a file outside `modules/` do not. Kept permanently as `modules-prisma-lint.test.ts`, which lints in-memory text through the real config, so no bad file sits in the tree. |
| Test: actions and contract handlers reach the matrix | `__tests__/permission-scan.ts` (TypeScript-AST scanner that follows calls through relative imports, `import * as ns`, `@Gezalink/api/modules/<m>` and `index.ts` re-exports) and `__tests__/modules-permissions.test.ts`. Rule: each export of `modules/*/actions.ts` and each entry of `HANDLERS` reaches `assertCan` / `assertCouldAct` / `authorize*`, or carries `// permissions: n/a — <reason ≥15 chars>`; a stale opt-out fails; a handler must delegate into a `modules/<m>` service; `HANDLERS` keys must equal the contract registry. | In the real tree: a bad `actions.ts` export and a handler into a non-authorizing service both failed the suite (2 failures), then both were reverted. In the suite: 15 fixture cases written to a temp dir (no assert, assert only in a comment or string, only a boolean `can()`, opt-out with no reason, stale opt-out, arrow-function export, value/default/re-export in `actions.ts`, handler with inline logic). |
| Helper: `assertTransitionGuarded` | `db-harness.ts`. Asserts the table has an enabled `fn_guard_status_transition` trigger, that a bare `UPDATE … SET status` raises `illegal_transition`, and that the sanctioned write succeeds exactly on an edge of `workflow_transitions`. Runs the probe in `enforce` mode whatever `workflow_guard_mode` says, inside a rolled-back savepoint. Used by `assert-transition-guarded.db.test.ts` on `customers` and `listings` (a `log`-mode entity). | Throws for: no trigger, a DISABLED trigger, a look-alike trigger function that allows everything, a factory that returns a row in the wrong status. On the real `customers` table with `trg_customer_transition_guard` disabled in the transaction it throws `DISABLED`. A correctly guarded look-alike table passes, so the fixtures fail for the stated reason. |

**Verification** (2026-11-30): `pnpm type-check`, `pnpm lint` (0 errors; warnings are the existing ones), `pnpm test` all green; `pnpm generate:api` leaves `packages/api-client` and `apps/api` unchanged. With the self-host Postgres attached (`localhost:55433`, superuser URL, not production): `assert-transition-guarded`, `listing-transition-guard`, `transition-guards`, `money-side-transition-guards` and the two new `modules-*` suites, 118 tests, pass.

### Deviations from the plan

- **`assertTransitionGuarded(tx, table, from, to, rowIn)`, not `(table, from, to)`.** The helper has to UPDATE a real row, and no generic code can build a row that satisfies each table's CHECKs, so the caller passes a factory `rowIn(from)`. It also needs the transaction.
- **The helper needs a superuser session** (`SET LOCAL ROLE postgres`, to put the entity in `enforce` for the probe). Against `gezalink_app` it fails with `permission denied to set role "postgres"`; the existing `listing-transition-guard.db.test.ts` does the same, so use `postgres://postgres:…@localhost:55433/gezalink` as `verify-phase3.sh`'s `SUPER_URL` does. Without `DATABASE_URL` the suite skips.
- **The permission scan is a new AST scanner, not an edit of the regex scan.** `public-actions-permissions.test.ts` is unchanged: a regex over a function's text cannot follow `action → service → assertCan`, and rewriting the v1 scan would change the verdict on 19 `public/*` modules for no v2 gain. The opt-out syntax, the reason rule and the stale-opt-out rule are the same. Two differences on purpose: the boolean `can()` / `couldAct()` do not count (a function that ignores their answer would pass), and comments and strings never count.
- **Every `modules/*/actions.ts` is still `export {}`**, so today the action half of the scan has nothing to check beyond "nothing unanalyzable". The contract handlers (2) are the live subject. The proof of the action half is the real-tree failure and the fixtures above.
- **Layers skipped:** DB migration, core-sdk, `apps/api` routes, portal, mobile, i18n (no user-visible strings, no new error codes).

### Open

- **`core/actor.ts` and `core/authorize.ts` still import the bare prisma client**, and the lint rule does not cover `core/` (the plan scoped it to `modules/**`). `loadActor` is the S0.3 known gap (`authenticated` has no grant on `profiles`); the S1.6 roles work is where it goes away.
- The scan proves an export *reaches* an authorization call by name, not that the call asks about the right resource, and a callee that authorizes something unrelated would satisfy it. The per-key allow and deny tests remain the proof of that.
- CI could not run (billing lock, see S0.1); verification above is local.

## S0.5 Gate scripts and environments

**Shipped**

| What | Where |
|---|---|
| Stage gate runner | `infra/scripts/verify-v2-stage.sh <N> [--hooks-only] [--skip-mobile]` |
| Per-stage hooks (empty placeholders, `exit 0`) | `infra/scripts/v2-gates/stage-{0..7}.sh` |
| Helpers for hooks (`pass` / `fail` / `warn` / `skip` / `info` / `summary`) | `infra/scripts/v2-gates/lib.sh` |
| Dev-replica refresh and staging target | documented below; nothing provisioned |

### The gate script

`verify-v2-stage.sh N` runs every step even after a failure, then prints a summary and exits non-zero if anything failed.

- **A. Standard verification:** `pnpm type-check`, `pnpm lint`, `pnpm test`; `pnpm generate:api` must change nothing in `packages/api-client` or `apps/api`; `marketplace-app` `tsc`, `eslint`, `npm test`.
- **B. Database-backed suites.** `pnpm test` does not pass `DATABASE_URL` through turbo, so every `*.db.test.ts` skips itself and looks like a pass. This section starts a throwaway `postgres:17` container (what CI's service container is; needs docker), builds a database the way CI does (`infra/postgres/ci/roles.sql`, then `prisma migrate deploy` and `migrate status` with `DIRECT_URL` set inline to that database, banner checked), runs the `apps/api` suite and the `packages/api` `*.db.test.ts` suites with zero skips allowed, **boots `apps/api` under `tsx --conditions=react-server`** and probes `/health`, `/v1/config`, `/v1/locations/cities` and the 401 on `/internal/cron/*`, then removes the container. `V2_GATE_DB=require` makes an unreachable database a failure (use it for a real stage exit); the default `auto` only warns. `V2_GATE_PG_URL` points it at an existing local superuser URL instead, refusing a non-local host.
- **C. Stage hook:** runs `infra/scripts/v2-gates/stage-N.sh` as a subprocess (`STAGE` and `REPO` exported); its exit code is its verdict. A missing hook is a **FAIL**, not a skip. A hook that prints nothing is flagged as a placeholder. Later stages fill their hook in as they ship: new matrix keys, guard-trigger probes, flag state, `workflow_guard_mode`.

The plan wrote `verify-v2-stage<N>.sh` in one place and `verify-v2-stage.sh <N>` is what was asked; this is the latter.

**The generated-artefact check compares before and after.** `git diff --exit-code` cannot tell "stale" from "not committed yet", so the script snapshots `git status` and the diff hash of those two paths, regenerates, and fails only if the snapshot changed. If those paths had uncommitted changes to begin with it passes with a WARN.

**What the gate found the first time it ran** (both fixed in `1b4e5c1`, a separate commit from the gate itself):

1. **`apps/api` could not start** since S0.3. `core/index.ts` re-exported `permissions.ts` with `export *`; Node's static named-import check cannot see those names, so `tsx --conditions=react-server src/index.ts` died with `does not provide an export named 'isPermissionDenied'` (imported by `routes/v1/contracts.ts`). vitest and Next resolve it, so every suite was green. The exports are named now, and `apps/api/src/__tests__/node-esm-load.test.ts` loads the contract routes in a real Node child process (verified to fail against the old form).
2. **`direct-reads.test.ts` was stale** since P5.6 (it asserted `is_public = true` inline in the `mobile_listings` view, which now calls `listing_is_discoverable()`). It pins the call and the function body instead, so the privacy predicates stay covered.

**Verification** (2026-11-30). The runner was exercised for real, five times, finding and then confirming the two fixes above. On the last full run before this commit (`V2_GATE_DB=require`, mobile included), everything passed: `type-check`, `lint`, `test`; `marketplace-app` tsc, eslint, jest; `prisma migrate deploy` (29 migrations) and `migrate status` on the scratch database; `apps/api` suite (337 passed); `packages/api` db suites (460 passed, none skipped); `apps/api` booted, `/health`, `/v1/config`, `/v1/locations/cities` 200, `/internal/cron/*` without the secret 401. The throwaway container was removed each time. Runner behaviours checked by hand: bad or missing stage number and unknown flag (exit 2), a hook that fails (exit 1), a missing hook (FAIL), a placeholder hook (PASS, flagged), `--hooks-only`.

Two caveats, stated plainly:

- **No single green run on the final tree.** The overnight runner (`scripts/overnight-v2.sh`) started S0.6 in this same working tree at 22:20 while the last run was in progress, so that run's "generated artefacts are stale" FAIL is S0.6's uncommitted edits to `apps/api/src/{env,server}.ts` and `packages/api-client/src/index.ts` landing between the before and after snapshots (the script reported them by name), not drift in a generated file. Every other line of that run was PASS. The gate is not meaningful while another session edits `apps/api` or `packages/api-client`.
- **One unexplained 500.** In one of the five runs `GET /v1/locations/cities` returned 500 right after the db suites; the previous and the following runs, and eight hand-started boots on a database that had just had both suites run against it, all returned 200. It was not reproduced and the cause is unknown. The script now prints the response body and the server's error-level log lines when a probe fails, so a recurrence leaves evidence; that failure branch itself has not been exercised.

### Dev-replica refresh

**What the replica is, which the plan's wording ("refreshed from production") hides.** `build-dev-replica.sh` restores `infra/postgres/extracted/live-schema.sql`, a `--schema-only` dump (public, auth, storage), plus the extracted grants, into the `gezalink-dev-postgres` container (`localhost:55432`, user `gezalink`). It then applies every Prisma migration dated **after** `EXTRACTION.txt`'s `extracted_at_utc` and records all of them in `_prisma_migrations`. **No production data is copied**, and the only step that reads production is the extraction. Today `extracted_at_utc` is `2026-10-21T06:56:19Z`.

**The replica is stale right now** (measured 2026-11-30): it has no `ba_user` (Better Auth), no `job_outbox`, `auth.users` is still a table, 54 recorded migrations ending `20260925170000_advisor_case_workspace`, zero rows, and `feature_flags` only because S0.2 was applied by `psql`. The checked-in `live-schema.sql` does contain `ba_user`, so a rebuild fixes this. The **self-host database** (`localhost:55433`) is stale in a different way: Better Auth and 23 profiles, but 24 migrations ending `20261008110000` and no `feature_flags`. **Neither can run the current portal or api.** The gate does not use either (see B).

Refresh, in order:

```bash
# 1. Local only. Start the containers if they are not up.
docker compose -f infra/docker-compose.dev.yml up -d

# 2. Touches PRODUCTION (read-only catalog queries and a schema-only pg_dump).
#    Ask first. DIRECT_URL is set on this one command; do not `source` the root .env
#    into your shell, and do not export it.
DIRECT_URL='<production session-mode URL>' infra/scripts/extract-live-sql.sh
git diff --stat infra/postgres/extracted/      # commit the diff; it is the record of drift

# 3. Local only. DESTRUCTIVE to the replica: drops and recreates public, auth, storage.
#    It reads DEV_DATABASE_URL (default localhost:55432), never DIRECT_URL or a .env file.
infra/scripts/build-dev-replica.sh

# 4. Check it. Run WITHOUT DIRECT_URL: sections B and C of the drift script use it to
#    read production, and are skipped when it is unset, which is what you want here.
infra/scripts/verify-schema-drift.sh
```

Rules that follow from this:

- **Re-extract after every production deploy** before rebuilding. The script applies every migration newer than the extraction, so a migration production already has and the dump already contains is applied a second time.
- **Any Prisma CLI command aimed at a replica needs `DIRECT_URL` inline**, because `packages/database/prisma.config.ts` loads the root `.env` (production) and dotenv never overrides a variable that is already set:
  `DIRECT_URL='postgres://gezalink:devpassword@localhost:55432/gezalink' pnpm --filter @Gezalink/database exec prisma migrate status`. Check the `Datasource … at localhost` line in the output before trusting anything.
- **`pnpm db:seed` is not safe with a bare environment.** `prisma/run-seed.ts` copies `DIRECT_URL` over `DATABASE_URL`, so under the root `.env` it seeds production. Always set `DIRECT_URL` inline.
- `build-dev-replica.sh` has no guard on `DEV_DATABASE_URL`: it drops schemas on whatever it is given. Never export that variable from a production shell.

Not run in this phase: step 2 touches production, and step 3 would discard the replica's current state (the S0.2 `psql` rehearsal). Neither was needed for the script, and both want your go-ahead.

### Staging target (portal + api + scheduler)

**Not provisioned.** It needs a host that is reachable from phones, which costs money, so nothing was created. Design and what is already known:

- **Shape: `infra/docker-compose.prod.yml`, unchanged, with staging env files.** It already runs `postgres`, `pgbouncer`, `redis`, `api`, `portal` and `scheduler`, builds the three apps from the repo, and has the health checks. Staging is that stack with its own `infra/env/{api,portal,scheduler}.env` (copies of the `.example` files; `BETTER_AUTH_SECRET` identical across api and portal, `CRON_SECRET` identical across api and scheduler) and its own origin, e.g. `api.staging.<domain>` and `staging.<domain>`, with `AUTH_COOKIE_DOMAIN` on the shared apex. `NODE_ENV=production` makes `DATABASE_URL` go through pgbouncer on `:6543`, so the stack cannot be shortened to "the apps straight at the replica".
- **Database: the refreshed dev replica's content, in the stack's own `postgres` service**, restored with the same two steps `build-dev-replica.sh` does (dump restore, then migrations newer than the extraction), then `infra/scripts/provision-selfhost-db.sh` for `gezalink_app`, which is what pgbouncer logs in as. The replica container on `localhost:55432` has no `gezalink_app` role and is not reachable from a host elsewhere; it stays the local dev database. Data on staging is seed data (`pnpm db:seed` with `DIRECT_URL` inline), not a production copy: personal data stays out.
- **Disposable and separate:** its own R2 buckets (or a `staging/` prefix policy decided first) and its own email/SMS credentials, so a staging write cannot reach a production bucket or a real person. `R2_*` is a hard failure when unset, so this has to be settled before the first boot.
- **Mobile preview builds:** `marketplace-app/eas.json`'s `preview` profile sets only `EXPO_PUBLIC_WEB_BASE_URL` (the old Workers URL) and `EXPO_PUBLIC_MEDIA_CDN_BASE`. `EXPO_PUBLIC_API_BASE_URL` is not in `eas.json`, so it comes from an EAS environment or secret that was not inspected. A staging preview build needs it pointed at the staging api, and the web URL at the staging portal.
- **Local equivalent, free, today:** `pnpm dev:portal`, `pnpm dev:api`, `pnpm dev:scheduler` against a database built the way the gate builds one (`infra/postgres/ci/roles.sql` then `prisma migrate deploy` with `DIRECT_URL` inline). Useful for the portal and api; not reachable from a phone off the LAN.

**Decision for you before anything is provisioned:** which host (the existing VPS that is meant to run production, a second small VPS, or a managed service), and the monthly cost you accept. I have not created, priced or reserved anything.

### Deviations from the plan

- **`DIRECT_URL` is not what `build-dev-replica.sh` reads.** It takes `DEV_DATABASE_URL`. `DIRECT_URL` inline applies to `extract-live-sql.sh` (which needs production's URL) and to every Prisma command. Documented as it is, not changed.
- **The gate's database is a throwaway container, not the replica.** The plan implied running against the replica. Both local databases are stale, and a suite that passes on stale state says nothing about the tree under test. The provisioned self-host cluster also cannot stand in for CI: the migrations (`20261020110000`, `20261020120000`) hand ownership to `gezalink_owner` when that role exists, and on that cluster it does (with no grants in a new database), so every `SECURITY DEFINER` function in a scratch database there fails with `permission denied` for `service_role`. A fresh cluster behaves like CI's.
- **Two real defects fixed outside S0.5's scope** (see "What the gate found"), because the new boot check cannot pass without them.
- **Staging was documented, not built**: provisioning costs money (you asked to be consulted first). The plan's "so mobile preview builds can point at it" is therefore not met yet.
- **Layers skipped:** DB migration, core-sdk, api module, apps/api routes, portal, mobile, i18n. A script and documentation phase; no user-visible strings or error codes.

### Open

- Staging host decision (above) and the staging env files, R2 and email/SMS accounts.
- Refresh both local databases when next needed (steps 2-3 above need your go-ahead).
- `stage-N.sh` hooks are placeholders until their stages fill them in.
- **CI still cannot run** (billing lock, see S0.1). `verify-v2-stage.sh` is the local substitute for the `api-ci` job, and found problems CI would have. Neither `api-ci` nor `portal-ci` has been observed green on this tree.
- `marketplace-app` is checked by the gate but `partner-app` is not (it is retired in S1.2).

## S0.6 Observability for the change

**Done.** `apps/api` logs one `endpoint_called` event per answered `/v1/*` request, and `infra/scripts/v1-endpoint-usage.sh` turns the log into counts per route per app version. This is the measurement behind the v1 compatibility window: a legacy route can go when no supported app version still calls it.

### What it records

`apps/api/src/observability/endpoint-usage.ts`, an `onResponse` hook registered in `server.ts`. Fields: `route` (the route *pattern*, never the URL, so ids and query strings stay out), `kind` (`rpc` / `contract` / `direct`), `name` (the Postgres function or contract), `method`, `status`, `app`, `app_version`, `platform`, `authed`, `duration_ms`, `sample_rate`. Requests that match no route and everything outside `/v1/` are not logged.

- **App version comes from headers.** `@Gezalink/api-client` takes `app: { name, version, platform }` and sends `x-app-name` / `x-app-version` / `x-app-platform`. `marketplace-app` and `partner-app` pass `Constants.expoConfig.version` and `Platform.OS`. The values are client-supplied, so the server clamps each to a short `[A-Za-z0-9._+-]` token: anything else is `invalid`, a missing header is `unknown`. A build that predates this change shows up as `unknown`, which is itself the answer to "who is still on an old build".
- **Sampled.** `ENDPOINT_CALLED_SAMPLE_RATE`, default `0.25` in production and `1` elsewhere, `0` disables. Uniform per request, no bias toward errors. Each line carries `sample_rate` and the script weights it by `1/sample_rate`; the `LINES` column shows the raw count behind an estimate.
- **Level.** The event is `info`; a `LOG_LEVEL` above `info` hides it.

### The script

```bash
infra/scripts/v1-endpoint-usage.sh --docker api               # compose logs of the api service, last 7 days
infra/scripts/v1-endpoint-usage.sh --days 14 --kind rpc api.log.gz
infra/scripts/v1-endpoint-usage.sh --app marketplace --json < api.log
```

Reads files (`.gz` ok), stdin, or `docker compose logs`. Needs `jq`. Prints a table (route, kind, app, version, estimated calls, raw lines, estimated 5xx, last seen) and a per-app-version rollup. An empty result prints a warning on stderr, because "no traffic" and "events not being logged" look the same.

### Verification

`apps/api/src/__tests__/endpoint-usage.test.ts` (real server, captured log stream: route pattern, version, header clamping, no log for unmatched routes, rate 0, sampling, env parsing), `v1-endpoint-usage-script.test.ts` (weighting, window, grouping, filters, bad usage) and two header tests in `packages/api-client/src/index.test.ts`.

### Deviations from the plan

- **Logs, not a table.** The plan names a "dashboard query or script"; the script reads the log stream rather than a database table. A table would add a write to every request and would be reset by the Stage 2 data migration; the log needs neither. The cost is retention: the script sees only as much history as the log source keeps, so `--days 7` needs seven days of retained api logs.
- **Header names are new** (`x-app-*`); nothing sent them before.

### Open

- **Retention.** Confirm the VPS keeps at least 7 days of `api` container logs (Docker's default `json-file` driver has no rotation limit unless `docker-compose.prod.yml` sets one; it was not checked on the host).
- **Shipped builds do not send the header yet**, so until a build containing this change is released, all traffic reads `unknown / unknown`. Counts per *route* are valid immediately; per-*version* counts start accumulating with the next marketplace-app / partner-app release.
- Staging is still not provisioned (S0.5), so the event has been exercised only in tests and locally.

### Gate run and a finding about S0.5's "unexplained 500"

`infra/scripts/verify-v2-stage.sh 0` passes in full (19 checks, mobile included) on this tree. While getting there, two earlier runs failed `GET /v1/locations/cities is 500`, and it is the same 500 S0.5 recorded as unexplained. The cause is not the api: **`stop_api` kills the `pnpm` wrapper, not the `node` process under it, so every gate run leaves an `apps/api` listening on `:4398`.** The next run's own server then dies with `EADDRINUSE`, and the probes are answered by the previous run's orphan, which is connected to a scratch database that has been dropped (hence a 500 with nothing in the new `boot.log`). Run it twice in a row and the second run fails; it passed when the port happened to be free. Confirmed by `ss -ltnp` and by the `failed to listen` line in the boot log. Not fixed here (the script has uncommitted edits of yours and is S0.5's); the fix is to kill the process group, or to fail the boot check when the port is already taken. Until then: `ss -ltnp | grep :4398` before a gate run.
