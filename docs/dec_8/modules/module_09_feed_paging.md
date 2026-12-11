# Module 9: Page the app feed and bound the read endpoints

You are changing the feed contract between `apps/api` and `marketplace-app`. Resolves PERF-001 and BUG-008. Do Wave 1 modules first.

## Context and goal

`GET /v1/listings` (`apps/api/src/routes/v1/direct-reads.ts:66-86`) defaults `limit` to 1000 (line 71) and is callable by guests; the app (`marketplace-app/src/services/api/listings-repo.ts`) asks with no limit and filters on the phone. `docs/nov_30/stage_7_status.md` (S7.2 finding 4) measured: 1,000 rows cost about 125 ms of database time each, one API process saturates near 15 feeds a second, 20/s gave p95 3.25 s and 28% failures, while a 50-row page does 50/s at p95 57 ms. `GET /v1/listings/media?ids=` (`direct-reads.ts:109-123`) validates uuids but not how many.

Goal: page the feed (server default 50, max 100) with the new default applied only to clients that opt in, so installed builds keep working; the new app pages and pushes its filters to the server; cap `ids` at 100.

## Constraint specific to this module

`marketplace-app/package.json`, `package-lock.json` and several `marketplace-app/src` files carry another person's uncommitted changes (`git status`). Ask the owner to commit or stash them before you start. Never `git checkout`, `restore` or `reset` them, and do not stage files you did not change. If they are not resolved, do the API half only and report that the app half is blocked.

## Target files

- `apps/api/src/routes/v1/direct-reads.ts` (feed query and `ids` cap), its tests under `apps/api/src/__tests__/`.
- If the response type changes: run `pnpm generate:api` and commit the generated files; do not hand-edit them.
- `marketplace-app/src/services/api/listings-repo.ts`, `src/services/listings.ts`, `src/services/listings-cache.ts`, and the screens that consume the feed (find them with `git grep -n "fetchListings\|listings-repo" -- marketplace-app/src`).
- `infra/load/search.js` (the app-feed scenario's `limit`) and `docs/nov_30/stage_7_status.md` (S7.2 "Open": record the new numbers).

## Steps

1. API: keep `limit` default 1000 for requests without a marker; when the request carries `x-app-feed: 2` (or `?v=2`) the default is 50 and the maximum 100. Keep the stable total order (`ranked_at DESC NULLS LAST, quality_score DESC, created_at DESC, id`); prefer a keyset cursor on those four columns, else cap `offset` at 5,000. Return 422 `invalid_input` above the maximum for marked requests.
2. `/listings/media`: reject more than 100 ids (422 `invalid_input`).
3. App: send the marker, request the next page when the list nears its end, send the active filters (city, type, price, bedrooms) through the existing search contract instead of filtering the downloaded set, keep the Premium strip and Featured logic (`api-client/src/shared/premium-strip.ts`) unchanged, and make the offline cache store the first page only.
4. Re-run the k6 feed scenario from `infra/load/README.md` against a scratch fixture (`infra/load/seed-load.sql`) and record the numbers.

## Acceptance criteria

- API tests: unmarked request unchanged (1000 default); marked request default 50, max 100, 101 refused; 101 ids refused.
- `pnpm --filter @Gezalink/api-server test`, then in `marketplace-app`: `npx tsc --noEmit` and `npx jest`; then the baseline commands.
- k6 feed at 50 req/s with the marker: p95 under 200 ms and no failures on the scratch fixture, or the real numbers stated.
- State plainly that no device run was done unless one was.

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
