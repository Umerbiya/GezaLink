# Module 3: Moderation console for reported chat messages

You are wiring an admin screen that already has its backend. Resolves GAP-002 of the audit.

## Context and goal

Users report chat messages (web: `apps/portal/components/inbox/thread-view.tsx:324`; app: `marketplace-app/src/app/inbox/[id].tsx:236`), which writes `message_reports`. The service, the SQL and three server actions exist (`packages/api/src/modules/engagement/moderation.ts:56,73,119`; `actions.ts:75-87`: `listReportedConversationsAction`, `readReportedConversationAction`, `resolveReportedConversationAction`; SQL `_moderation_reported_conversations`, `_moderation_read_conversation`, `_resolve_conversation_reports` in `packages/database/prisma/migrations/20261206100000_v2_messaging/migration.sql:933,963`). Nothing calls the actions: `/admin/moderation/reports` (`apps/portal/src/app/[locale]/admin/moderation/reports/page.tsx:1,14`) lists only `listing_reports` through `getListingReports`. Goal: Admin and Moderator can list reported conversations, read one (audited), and resolve or dismiss it.

Domain rules (from `CLAUDE.md`, S5.1): a moderator reads only a thread with an open report; the read is audited as `conversation_read_by_staff`; the reported message body is snapshotted at report time; staff cannot read other threads. The matrix key is `report.resolve` (note 11 of `docs/architecture/permission-matrix.md`); a suspended staff member keeps reads and is refused writes; Finance has no access. The staff console is English only.

## Target files

- Modify `apps/portal/src/app/[locale]/admin/moderation/reports/page.tsx` and `apps/portal/lib/reports.ts` (tab model).
- Create `apps/portal/components/moderation/ConversationReportsQueue.tsx` and `ConversationReportDetail.tsx` (follow `ReportsQueue.tsx` and `ModerationDetailView.tsx` for the component, Card, Badge and Button usage).
- Only if you add a route instead of a tab: `apps/portal/lib/route-rules.ts`, `apps/portal/lib/sidebar-nav.ts` and their tests (`route-rules.test.ts`, `sidebar-nav.test.ts` pin role by role to spec §4). Prefer a tab on the existing page; it needs neither.
- Do not change `packages/api/src/modules/engagement/*` unless you find a defect; if you do, say so and add a test.

## Steps

1. Add a "Chat messages" tab beside the listing-report tabs. The list calls `listReportedConversationsAction()`; show what the service returns (reason, number of reports, newest report time, status), oldest first.
2. Detail view: load only on an explicit click that says "Viewing this conversation is recorded in the audit log", then call `readReportedConversationAction({ conversation_id })`. Show the thread with the reported message(s) highlighted. Show no phone or email (the service returns none).
3. Resolve form: outcome `resolved` or `dismissed`, optional note, through `resolveReportedConversationAction`; on success `router.refresh()`.
4. Map errors (`conversation_not_found`, `forbidden`, `account_suspended`) to short messages; add empty, loading and error states.
5. Hide the tab and route for Finance (check `route-rules.ts` for the existing moderation rule and follow it).

## Constraints

- No migration, no new matrix key, no new contract or endpoint. English-only copy, no i18n catalog edits.
- Do not change the listing-report tabs' behaviour (Module 5 may change their data source later).
- Do not auto-load a thread on page open.

## Acceptance criteria

- `pnpm --filter @Gezalink/portal type-check && pnpm --filter @Gezalink/portal test && pnpm --filter @Gezalink/portal lint` pass; add tests for the tab selection helper and, if routes changed, the role rules.
- `pnpm --filter @Gezalink/api test -- modules-permissions root-actions-permissions` still passes.
- With a scratch database: file a report as user A on user B's message, sign in as a moderator, see it in the tab, read it (an audit row `conversation_read_by_staff` exists), resolve it (status changes). If you cannot run the portal and a browser, say the UI was not exercised.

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
