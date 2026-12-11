# Module 11: Complexity refactors (deferred, after launch)

Resolves COMP-001, COMP-003, COMP-004, OPS-001. Not a launch blocker. Each numbered step is its own commit and review; stop after any step.

## Context and goal

`packages/api/src` has two data-access styles. The v2 modules (`modules/*`) run inside `withUser` (the real `authenticated` role, row security on), authorize with `assertCan`, change state through SQL doors and are tested as the real roles. The root files `account.ts` (189 lines), `audit.ts` (109), `geography.ts` (401, 19 `prisma.` calls), `listings.ts` (206), `listing-reports.ts` (137), `notifications.ts` (187), `profile.ts` (45), `session-security.ts` (177) use bare `prisma` as `service_role` (BYPASSRLS), authorize by hand, and end every action with `console.error('[Error]', e); return err('INTERNAL', ...)` (86 `console.*` calls in non-test `packages/api/src`). The defects in BUG-005 to BUG-007 live in this style. Goal: move the remaining root actions into modules, one at a time, without changing what a screen sees.

## Target files and steps

1. **Geography** (`geography.ts`, 12 exported actions): create `packages/api/src/modules/admin/geography.ts` (service functions taking `(tx, actor, input)`), a migration with one SQL door per write (`_geo_create_city`, ... each `_require_staff(admin)`, each writing its audit row in the same transaction; deletion refused while sub-cities or listings reference the row), matrix keys already exist (`location.manage`, already used by `geography.ts`), actions in `modules/admin/actions.ts`; keep the portal call sites by re-exporting the same names; delete `geography.ts`. Tests: `*.db.test.ts` as the real roles (allow and deny), `modules-permissions.test.ts`, `geography-permissions.test.ts` updated.
2. **Notifications, account, profile**: `notifications.ts` (in-app list, mark read, delete) to `modules/notifications`; `account.ts` and `profile.ts` to `modules/identity`; `session-security.ts` stays (it is cookie logic) but loses its `prisma` call to a module reader.
3. **Listings admin list**: confirm `/admin/listings` reads through `modules/admin` or `modules/listings`; if so delete `listings.ts` and its barrel line.
4. **Logging**: route every remaining non-test `console.*` in `packages/api/src` through `logger.ts` (it carries request ids); add an ESLint `no-console` rule scoped to `packages/api/src/**` with the logger allowed.
5. **Large files** (COMP-003): split `marketplace-app/src/app/listing/[id].tsx` (780 lines), `public/search.ts` (681), `modules/engagement/conversations.ts` (640), `ModerationDetailView.tsx` (614), `listing-gallery.tsx` (613), `auth-modal-host.tsx` (563) by concern when each is next edited; no standalone PR. Never in the same commit as a behaviour change.
6. **Fixture coverage** (COMP-004): add a test that, for every JSON in `packages/core-sdk/src/__fixtures__`, finds at least one `core-sdk` test and one `api-client` or app test that reads it, and fails otherwise.

## Constraints

- Behaviour-preserving: response shapes, error codes (error codes are API; never rewrite one) and revalidation paths stay identical. Run the portal build after each step.
- Every action keeps (or gains) `assertCan`; add the deny test beside each allow test. Never add a bare `UPDATE ... SET status`.
- Do not touch `marketplace-app` files that carry uncommitted work.

## Acceptance criteria

Per step: `pnpm type-check`, `pnpm lint`, `pnpm test`; the relevant `*.db.test.ts` pass against a scratch database; `pnpm --filter @Gezalink/portal build`; the permission scanners pass; `git grep` shows no remaining caller of a deleted export.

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
