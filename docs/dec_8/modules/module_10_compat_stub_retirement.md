# Module 10: Retire the compatibility stubs (gated)

You are deleting the v1 compatibility surface, but only after production evidence says nobody uses it. Resolves GAP-005. Do Module 7 first.

## Context and goal

21 SQL functions answer `RAISE EXCEPTION 'gone_upgrade_required'` (`infra/postgres/extracted/functions.sql`; names: `become_owner`, `cancel_my_requirement`, `cancel_showing`, `confirm_offer_draft`, `confirm_showing`, `create_find_me_request`, `create_inquiry`, `get_boost_options`, `get_my_appointments`, `get_my_boost_requests`, `get_my_offers`, `get_my_requirements`, `get_offer_contact`, `get_offer_thread`, `owner_clear_deal`, `owner_list_offers`, `report_fall_through`, `request_boost`, `respond_offer`, `submit_offer`, `withdraw_offer`; `CLAUDE.md` counts 22: reconcile the number). `apps/api` maps them to HTTP 410 (`apps/api/src/errors.ts:240,332`, `apps/api/src/rpc/http-map.ts`). `docs/nov_30/STATUS.md` records S7.3 as blocked: "compatibility window not proven closed". The plan is `docs/nov_30/implementation_plan/stage-7-launch.md` S7.3.

## Gate (first, mandatory)

Run `infra/scripts/v1-endpoint-usage.sh` against production access logs covering at least 30 days and the oldest app version still receiving traffic (you will need the owner to run it on the server or provide the logs: production is the VPS `161.97.86.152`, compose project `gezalink-prod`; touch only `gezalink-prod-*`, and do not run anything there yourself without the owner's explicit go-ahead). Write the result (calls per stub and app versions seen) under S7.3 in `docs/nov_30/stage_7_status.md`. If any stub was called by a supported app version in the last 14 days, STOP: report and delete nothing.

## Target files (only after the gate passes)

- New migration `packages/database/prisma/migrations/<timestamp>_v2_drop_compat_stubs/migration.sql`: `DROP FUNCTION IF EXISTS public.<name>(<full signature>)` for each; take signatures from `infra/postgres/extracted/functions-index.txt`.
- `apps/api/src/rpc/http-map.ts` (remove the entries first in your order of work), `packages/api/src/rpc.ts` and `rpc-core.ts` (matching names), `apps/api/src/errors.ts` (`GONE` set, only if nothing else raises it).
- Regenerate, never hand-edit: `pnpm generate:api`; re-extract `infra/postgres/extracted/*` with `infra/scripts/extract-live-sql.sh --replica` against the scratch replica.
- `infra/postgres/ci/baseline-reference-data.sql` if it names a stub; `infra/scripts/legacy-sweep-pending.txt` (ratchet down with `verify-legacy-sweep.sh --update`); tests `registry.test.ts`, `route-surface.test.ts`, `error-contract.test.ts`, `partner-removed.test.ts`; `CLAUDE.md` counts.

## Steps

1. Gate. 2. Remove the HTTP mapping so a deploy-order mistake yields 404, not a 500. 3. Run `infra/scripts/v2-sql-dependencies.sh` to confirm no view, trigger or function depends on a stub. 4. Write the drop migration; apply it to a scratch database built with `roles.sql` + `migrate deploy`. 5. Regenerate and re-extract. 6. Update tests and counts.

## Constraints

- A migration and its application code ship in one deploy window (`CLAUDE.md`, "Old application code and the new schema must not run together").
- Never run the migration against the root `.env` database; scratch databases only. Production is applied by the owner from the runbook.
- Do not drop anything not on the list.

## Acceptance criteria

Fresh-database build passes (`roles.sql` then `prisma migrate deploy`); `pnpm generate:api` produces no diff on a second run; `infra/scripts/verify-schema-drift.sh` passes; `verify-legacy-sweep.sh` exits 0 with a smaller pending file; `pnpm --filter @Gezalink/api test` (with the scratch `DATABASE_URL`) and `pnpm --filter @Gezalink/api-server test` pass. Rollback is a restore from the pre-deploy dump (`docs/ops/backups.md`); say so in your report.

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
