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
