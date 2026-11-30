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
