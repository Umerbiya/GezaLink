# Module 8: Repo hygiene and stale narrative

You are removing v1-era artefacts and out-of-date comments. Resolves DEAD-006, DEAD-007, COMP-005. Run Modules 4 and 7 first.

## Context and goal

The repository root and `scripts/` still hold files from the v1 product and from overnight runs. `data.md` (lines 1-8) is a table of test accounts for retired roles with the shared password `Gezalink@2025`; `scripts/sync-auth-users.ts:34-37` says that password "sits in git history, so it is public". `scripts/sync-auth-users.ts` reads `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (Supabase is gone) and creates `super_admin` / `local_broker` / `tenant` users that `parseRole` refuses since S2.3, so it cannot work. Several comments describe systems that no longer exist and make the live rule harder to find.

## Target files

Delete (after the citation check in step 1):
- `data.md`, `overnight.out`, `scripts/sync-auth-users.ts`;
- `logs/overnight_20261202_223007/`, `logs/overnight_20261203_053801/` (then add `logs/` and `*.out` to `.gitignore`);
- `docs/nov_30/s2_3_rehearsal.out`, `s2_4_rehearsal.out`, `stage_2_gate/*.out`, `stage_4_gate/*.out` (move to `docs/archive/nov_30_runs/` instead if a document links them);
- `packages/database/prisma/2026-07-10-commission-rules.sql`, `2026-07-10-listing-high-value.sql`, `packages/database/prisma/patches/` (v1 hand-applied SQL; `docs/archive` if cited).

Rewrite or delete: `todo_v2.md` and `temporary-development-bypass.md` (both written for the v1 roles; the latter keeps "Partner Mobile App" and "Public Web App" sections).

Ask the owner before touching: `scripts/overnight-v2.sh`, `marketplace-app/db/` (84 files; its README says do not add to it), `infra/postgres/extracted/storage-objects.tsv` (35 production object keys, includes avatar paths with profile ids) and anything else under `infra/postgres/extracted/` (the baseline generator reads it).

Comments to shorten to the current rule (keep every explanation of a non-obvious reason; change no code): `apps/portal/src/middleware.ts:38,112,122` (Supabase REST lookup that no longer exists), `packages/api/src/auth.ts:18-56`, `packages/api/src/cron/media-reconcile.ts:47,57,172,212`, `packages/api/src/redis.ts:40-47` (Workers history), `apps/api/src/routes/internal/index.ts:2-32,150-170`, `apps/scheduler/src/schedule.ts:1-14`, `packages/api/src/index.ts:7-30`.

## Steps

1. For each file to delete: `git grep -n "<basename>" -- . ':!docs/archive'`. Fix each citation (`CLAUDE.md`, runbooks, `package.json`, scripts) in the same change. Keep `scripts/migrate-auth-users.ts` (referenced by `package.json` and `seed.ts`), `migrations_archive/` and `marketplace-app/db/`.
2. `data.md`: before deleting, check whether any environment (replica, staging, production) still has those accounts: `SELECT email FROM ba_user WHERE email ILIKE '%@gezalink.test'` on each. Do NOT delete rows; list what you find in your report so the owner can disable them.
3. Edit the comments listed; each header becomes two to five lines: what the file does and the one invariant a reader must not break.
4. Update `.gitignore`.

## Constraints

- Comments only in source files: `git diff` for any `.ts`/`.tsx` must show comment lines changed and nothing else.
- Do not delete anything under `docs/archive/`, `packages/database/prisma/migrations*/`, or `infra/postgres/extracted/` without the owner's answer.
- Do not touch `marketplace-app/` (uncommitted work).

## Acceptance criteria

`git status` shows deletions, moves and comment edits only; `pnpm type-check`, `pnpm lint`, `pnpm test:scripts`, `pnpm test`; `infra/scripts/verify-legacy-sweep.sh` exit 0; `git grep -n "Gezalink@2025" -- . ':!docs/archive'` returns nothing; your report lists any environment where the test accounts still exist.

## Repository context (read first)

Gezalink: pnpm + Turborepo workspace (`apps/portal` Next.js 16 on port 3000, `apps/api` Fastify on port 4000, `apps/scheduler`, `packages/{api,auth,core-sdk,api-client,database,ui-web}`) plus the standalone Expo app `marketplace-app/` (npm, not a workspace member). Read `/CLAUDE.md` and `/AGENTS.md` at the repo root before editing; AGENTS.md says the installed Next.js has breaking changes, so read `node_modules/next/dist/docs/` before touching Next code. Findings referenced below are in `docs/dec_8/AUDIT_REPORT.md`; the module's place in the plan is in `docs/dec_8/REMEDIATION_PLAN.md`.

Standing rules:
- The root `.env` is PRODUCTION. Never run the Prisma CLI, a migration or a database-writing test with it loaded. Set `DATABASE_URL` and `DIRECT_URL` inline to a scratch database (for example `postgres://gezalink:devpassword@localhost:55432/<scratch>` from `infra/docker-compose.dev.yml`; build it with `psql "$DIRECT_URL" -f infra/postgres/ci/roles.sql && pnpm --filter @Gezalink/database exec prisma migrate deploy`). Use a Postgres 17 `pg_dump`/`pg_restore`.
- Never write a status column directly; statuses change only through their SQL doors. Authorization has one source, `PERMISSION_MATRIX` (`packages/api/src/core/permissions.ts`); a new action needs a key, an allow test, a deny test and a line in `docs/architecture/permission-matrix.md`.
- Never import `@Gezalink/database` inside `packages/api/src/modules/**`. Never call `prisma` from an `apps/api` request path (use `withUser`).
- Generated files (`packages/api-client/src/*.generated.ts`, `apps/api/openapi.json`, signatures) are never hand-edited: run `pnpm generate:api`.
- `marketplace-app/package.json`, `marketplace-app/package-lock.json` and several `marketplace-app/src` files hold another person's uncommitted work. Do not stage, reset, checkout or reformat them. Do not run `git checkout`, `git restore` or `git reset` on a dirty tree; copy a file aside before a risky edit.
- Do not touch any file outside the "Target files" list. If a needed change falls outside it, stop and report instead of widening the scope.
- Do not commit unless asked. If asked, end the message with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Report faithfully: failing tests are reported with their output; steps you could not run (no database, no device, no browser) are named as not run.
- Baseline before and after: `pnpm type-check`, `pnpm lint`, `pnpm test` from the repo root.
