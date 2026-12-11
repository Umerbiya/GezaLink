# Module 2: Outbox claims become leases

You are fixing a reliability gap in the `job_outbox` drain. Resolves GAP-001 of the audit.

## Context and goal

`POST /internal/jobs/drain` claims rows, runs their handler, then marks them done or releases them (`apps/api/src/routes/internal/index.ts:186-218`, `apps/api/src/jobs/drain.ts:42-76`). The claim query requires `claimed_at IS NULL` (line 190) and the claim transaction commits before the handler runs. If the process dies between the claim and `markDone` / `release` (a deploy, an OOM during an invoice PDF render), `claimed_at` stays set and no later drain selects the row. `git grep claimed_at` shows no reset anywhere. `GET /internal/cron/health` counts the row as waiting (`internal/index.ts:384-385`) and eventually alerts, but recovery is manual SQL. Goal: a claim older than a lease (10 minutes) is claimable again, counts as an attempt, and is parked after `MAX_ATTEMPTS`.

Affected job kinds (`apps/api/src/jobs/handlers.ts`): `listing_media.analyze`, `notification.send`, `listing.review`, `invoice.render`, `message.push`.

## Target files

- `apps/api/src/routes/internal/index.ts`: `prismaDrainStore.claim` (lines 186-205), `/jobs/stats` (lines 444-466), the outbox query in `/cron/health` (lines 383-392).
- `apps/api/src/jobs/handlers.ts`: add `export const OUTBOX_LEASE_MINUTES = 10;` beside `MAX_ATTEMPTS`, with a comment stating the longest handler runtime it must exceed.
- `apps/api/src/jobs/drain.ts`: park a reclaimed row whose `attempts > MAX_ATTEMPTS` without running the handler.
- `apps/api/src/cron-health.ts`: add stale-claim input and a `stale_claims` field to the outbox report; `healthy` is false when a claim has been stale for more than one lease.
- Tests: `apps/api/src/__tests__/jobs-drain.test.ts`, `apps/api/src/__tests__/cron-health.test.ts`, and the route test that exercises the real database (`route-surface.test.ts` has the pattern) for one end-to-end case.

## Steps

1. Claim query: `WHERE done_at IS NULL AND deferred_at IS NULL AND (claimed_at IS NULL OR claimed_at < now() - make_interval(mins => $3)) AND ($2::text[] IS NULL OR kind = ANY($2::text[])) ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED`. Use the database clock only. Keep `attempts = attempts + 1` in the follow-up update.
2. In `drain()`, before looking up the handler: if `job.attempts > MAX_ATTEMPTS`, call `store.markDeferred(job.id, 'lease expired N times')`, count it as deferred, and skip the handler.
3. Read each handler named above and confirm it is idempotent on `ctx.jobId` (the `handlers.ts` header claims it). If one is not, fix it in this module and add a test; list the files you touched.
4. `/jobs/stats`: add `stale_claims` per kind. `/cron/health`: include it in the outbox section and the verdict.

## Constraints

- No schema change: `job_outbox` already has `claimed_at` and `attempts`. Do not add a migration.
- Do not change handler signatures or the `DrainStore` interface beyond adding the lease parameter to `claim`.
- Do not touch the scheduler (`apps/scheduler`).

## Acceptance criteria

- `jobs-drain.test.ts` (fake store): a row claimed 11 minutes ago is claimed again; one claimed 2 minutes ago is not; the sixth claim of one row parks it with the lease message and the handler is not called.
- A real-database test inserts a claimed row, backdates `claimed_at`, calls `POST /internal/jobs/drain`, and sees `done_at` set (skip with a clear message when no database is configured, like the other `*.db` tests).
- `pnpm --filter @Gezalink/api-server test -- jobs-drain cron-health route-surface` passes, then the baseline commands.
- Manual (scratch stack): queue an `invoice.render` job, kill the API during the drain, wait past the lease, drain again: the job completes. State if not run.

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
