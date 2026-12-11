# Module 6: Make feature flags mean something

You are aligning feature flags with their effects. Resolves GAP-003 and DEAD-004.

## Context and goal

`FLAG_KEYS` (`packages/core-sdk/src/feature-flags/index.ts:11-24`) has 12 keys. Searching `apps`, `packages` and `marketplace-app/src` (excluding tests, docs and migrations):
- `v2_boosts` (line 17) has no reader.
- `v1_partner_sunset_notice` (line 23) has no reader; the partner app was deleted in S1.2.
- `v2_billing` (line 16) is read only by `marketplace-app/src/app/(tabs)/account.tsx:106` and `invoices.tsx:28`. The portal's `/pricing`, `/dashboard/orders`, `/dashboard/invoices`, `/dashboard/plan` and every `modules/billing` service ignore it. `v2_subscriptions` is read by `modules/billing/subscriptions.ts` and the app's `plan.tsx`.

`/admin/flags` (S6.1) lets Admin toggle these with no effect, which makes the S7.5 launch kill switch a placebo. The evaluator treats an absent or malformed row as OFF (`packages/api/src/modules/admin/flags.ts`).

## Decision needed first (ask the owner, one question)

"Should `v2_billing` switch off every paid action (orders, boosts, subscriptions, invoices) on web, app and API?" Recommended answer: yes. If the owner says no, take Path B.

## Target files

Path A (enforce):
- `packages/api/src/modules/billing/{orders,boosts,subscriptions,posting-fee}.ts` and `modules/billing/actions.ts`: a flag check at the start of each purchase entry point (open order, apply or buy a boost, start, renew, upgrade a plan, open a posting-fee order), returning `DomainError('feature_disabled')`. Reads that Finance needs and receipt upload on an existing order stay available.
- `apps/portal/src/app/[locale]/(public)/(member)/dashboard/{orders,invoices,plan}/**` and `(public)/pricing/**`: `notFound()` when `v2_billing` is off (use `apps/portal/lib/flags.ts` as the other flagged pages do).
- Error mapping for the new code: `apps/api/src/errors.ts`, `marketplace-app/src/lib/listing-errors.ts` and `apps/portal/messages/{en,am}.json` (the error copy), `apps/api/src/__tests__/error-contract.test.ts` (the pinned client-code count).
- Tests next to each service.

Path B (delete): remove `v2_boosts` and `v2_billing` from `FLAG_KEYS`, the app's `useFlag` calls, and add a migration deleting their `feature_flags` rows.

Both paths: remove `v1_partner_sunset_notice` from `FLAG_KEYS`, add a migration `DELETE FROM public.feature_flags WHERE key = 'v1_partner_sunset_notice'` (look at `packages/database/prisma/migrations/20261130110000_feature_flags` and `20261211100000_v2_admin_console` for the table, the seed and the door `_set_feature_flag`), and fix `modules/admin/flag-admin.ts` and its test if they enumerate keys.

## Constraints

- A flag check never replaces `assertCan`; the permission scanner (`modules-permissions.test.ts`) must still find it.
- Do not change `billing_enforce` (a system setting, S4.3) or any price, VAT or entitlement logic.
- Do not write to `feature_flags` except through a migration seed or `_set_feature_flag`.
- If you add a migration, build and run it only on a scratch database.

## Acceptance criteria

- Path A: for each guarded entry point, a test with the flag off expects `feature_disabled`, with it on expects the old behaviour; a test that Finance can still open `/admin/payments` data with the flag off.
- `FLAG_KEYS` contains no key that has no production reader (add a test that greps for each key, modelled on `no-verified-flags.test.ts`).
- `pnpm --filter @Gezalink/api test -- flags billing`, `pnpm --filter @Gezalink/api-server test -- error-contract`, `pnpm --filter @Gezalink/portal test`, then the baseline commands.
- On a scratch database, flip `v2_billing` through `_set_feature_flag` and show a purchase refused, then allowed.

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
