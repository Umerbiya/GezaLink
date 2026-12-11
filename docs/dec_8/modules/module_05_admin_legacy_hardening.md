# Module 5: Harden the remaining legacy admin actions

You are fixing three weaknesses in pre-v2 admin code. Resolves BUG-005, BUG-006, BUG-007.

## Context and goal

- **BUG-005** `packages/api/src/listing-reports.ts:89-131` (`updateListingReportStatus`): `prisma.listingReport.update` (line 107) and `prisma.auditLog.create` (line 118) run as two statements, no transaction. A failure of the second leaves the status changed and no audit row, and the caller is told it failed.
- **BUG-006** `packages/api/src/audit.ts:67-72` (`getAuditLogs`): filtering by `actor_role` loads every profile with that role into memory and passes the ids as an `IN` list (for `user`, all users). Line 53 ends the day with `to.setHours(23,59,59,999)` in the server's zone; the platform's day is Africa/Addis_Ababa (+03:00, no DST).
- **BUG-007** `packages/api/src/listing-reports.ts:11,33-85` (`getListingReports`): `findMany` with no `take`; authorization is `REVIEW_ROLES = ['admin','moderator']` compared to the role string, not the permission matrix (`report.resolve` is the key; reads of it stay allowed to a suspended moderator).

Goal: atomic write plus audit; bounded, filtered-in-SQL reads; zone-correct date ranges; matrix-based authorization.

## Target files

- `packages/api/src/listing-reports.ts`, `packages/api/src/audit.ts`.
- `apps/portal/src/app/[locale]/admin/moderation/reports/page.tsx`, `apps/portal/components/moderation/ReportsQueue.tsx`, `apps/portal/lib/reports.ts` (+ its test): pagination and counts. Module 3 also edits `reports/page.tsx`; if it has not merged, keep your edit to the listing-report fetch and the pagination controls only.
- `packages/api/src/modules/admin/rules.ts` or a new small helper (check `modules/admin/rules.ts` and `packages/core-sdk` first) for Addis Ababa day bounds.
- Tests: `packages/api/src/__tests__/root-actions-permissions.test.ts` (update expectations if the permission call changes), new `packages/api/src/__tests__/audit-filters.test.ts` (pure, for the bounds helper), a `*.db.test.ts` for atomicity.
- A migration only if you choose the SQL-door route (see step 1); otherwise none.

## Steps

1. Atomicity: wrap the update and the audit insert in one `prisma.$transaction`. (Optional, larger: a `_resolve_listing_report` SQL function that does both and is `_require_staff(admin, moderator)`; choose only if you also want the `listing_report` status guarded. Default to the transaction.)
2. Authorization: replace the role-string list with the matrix. Writes: `authorizeFor('report.resolve')` (already used). Reads: `assertCouldAct` semantics so a suspended moderator keeps the read; follow how `modules/listings/moderation.ts` asks for its reads.
3. `getListingReports`: cursor pagination (`take` 50 plus `cursor`), tab counts from a grouped count, not from the page. Update `countReports`/`parseReportTab` and the portal page and queue accordingly.
4. `getAuditLogs`: filter by relation (`actor: { role: ... }`) or `EXISTS` instead of loading ids; compute `date_from` start and `date_to` end as Addis Ababa day bounds from an explicit helper (`+03:00` constant; state that Addis has no DST).

## Constraints

- Keep response shapes of both functions backward compatible for `AuditLogTable` and `ReportsQueue` except for the added cursor fields.
- Do not change how a report affects a listing (the listing-status doors are untouched).
- Do not touch `modules/engagement/*` (Module 3).

## Acceptance criteria

- Unit test: the bounds helper turns a `date_to` of `2026-12-31` into `2026-12-31T20:59:59.999Z`.
- DB test (scratch database): a failing audit insert (for example a deliberately invalid `actor_id`) leaves the report's status unchanged.
- Permission tests: a suspended moderator reads reports and is refused `updateListingReportStatus`; Finance is refused both.
- `pnpm --filter @Gezalink/api test -- root-actions-permissions audit`, `pnpm --filter @Gezalink/portal test -- reports`, then the baseline commands.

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
