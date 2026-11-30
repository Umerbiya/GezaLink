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
