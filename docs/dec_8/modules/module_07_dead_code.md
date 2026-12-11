# Module 7: Delete dead code

You are removing verified-unreferenced code. Resolves DEAD-001 (except `media.ts`, removed by Module 4), DEAD-002, DEAD-003, DEAD-005. Run Module 4 first.

## Context and goal

For each item the audit verified that the name occurs once in the whole repository (the definition), tests and generated files included, or that the file has no importer. Re-verify each one immediately before deleting: `git grep -nw "<name>"`.

## Target files

`packages/api/src` (definition lines from the audit):
- `validate-input.ts` (whole file, `validateInput`);
- `public/submit-media.ts` (whole file, `uploadPublicSubmissionFile`, line 44) and its `exports` entry in `packages/api/package.json`;
- `public/images.ts:3` `getPublicImageUrl` (delete the file if empty and drop its `exports` entry); `public/map.ts:24` `getListingsInBounds` (keep `getMapViewListings` and the `MapPin` type); `public/rate-limit.ts:77` `getInquirySubmitLimit` and its comment lines 20-24;
- `role-assignment.ts:68` `removeUserAccess` (keep `suspendUser`, `reinstateUser`, `getBlockImpact`; `reinstateUser` is referenced only by a test: check before deciding);
- `modules/billing/actions.ts:109` `listFinanceQueueAction`; `modules/engagement/actions.ts:108` `getOfferAction` (NOT the three reported-conversation actions at lines 75-87: Module 3 wires them);
- `core/authorize.ts:84` `authorizeCould`; `types.ts:16` `ADMIN_ROLES`; `logger.ts:24` `hashUserId`; `modules/identity/rules.ts:46` `REMINDER_DAYS`; `modules/notifications/templates.ts:1107-1108` `BOOST_DEEP_LINK` (points at the retired `/owner/<id>`) and `SUBSCRIPTION_DEEP_LINK`; `storage/r2.ts:301` `listR2ObjectsWithSize` and `:184` `__resetR2ClientsForTests`; `redis.ts:180` `__resetRedisForTests`.
- `index.ts` barrel lines for anything removed.

`marketplace-app/src` (only these files): `services/contact.ts` and `services/contact.test.ts`; `services/api/showings-repo.ts`; `services/api/deals-repo.ts`; `components/advisor-card.tsx`.

Portal and `ui-web`: `apps/portal/components/documents/DocumentsTable.tsx`; `apps/portal/components/ui/{aspect-ratio,scroll-area,searchable-select}.tsx`; `packages/ui-web/src/web/useSearchFilters.ts` and the `./web/useSearchFilters` entry in `packages/ui-web/package.json:12`; the `appointments` namespace (16 keys) in `apps/portal/messages/en.json` and `am.json`.

Dependencies (names verified unreferenced in their own package): `apps/portal/package.json`: `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `@radix-ui/react-slot`, `@tiptap/react`, `@tiptap/starter-kit`, `qrcode.react`; `apps/api/package.json`: `ioredis`; `packages/ui-web/package.json`: `class-variance-authority` (check `autoprefixer`, `postcss`, `tailwindcss` against any CSS or config file in that package before removing). Then `pnpm install --lockfile-only`.

## Steps

1. Re-run the `git grep -nw` check for each name; skip and report any that now has a reference.
2. Delete definitions, empty files, `exports` entries and barrel lines.
3. Remove the dependency entries; refresh the lockfile.
4. Remove the `appointments` i18n namespace from both locale files together.
5. Write `docs/dec_8/marketplace-app-deps.md` listing the `marketplace-app` dependencies that look unreferenced (`@expo/ui`, `base64-arraybuffer`, `expo-glass-effect`, `expo-symbols`; and, to check against `npx expo-doctor` and `app.json` plugins, `expo-system-ui`, `expo-updates`, `react-dom`, `react-native-screens`, `react-native-worklets`). Do NOT edit `marketplace-app/package.json` or its lockfile.
6. `infra/scripts/verify-legacy-sweep.sh --update` only if the sweep fails because counts went down; review the resulting diff of `infra/scripts/legacy-sweep-pending.txt` (counts may only decrease).

## Constraints

- Delete only what is listed. No refactors, no renames, no formatting changes.
- Do not delete `__tests__` utilities another test imports; check first.
- Leave the three reported-conversation actions and anything `modules-permissions.test.ts` expects.
- Do not stage `marketplace-app/package.json`, `package-lock.json` or any other pre-existing uncommitted `marketplace-app` change.

## Acceptance criteria

`pnpm type-check`, `pnpm lint`, `pnpm test`, `pnpm --filter @Gezalink/portal build`, `infra/scripts/verify-legacy-sweep.sh` (exit 0), and in `marketplace-app`: `npx tsc --noEmit` and `npx jest`. i18n parity (portal catalogs) stays equal. `git diff --stat` shows deletions (and the lockfile) only.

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
