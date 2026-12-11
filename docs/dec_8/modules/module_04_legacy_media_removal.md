# Module 4: Remove the legacy listing-media path

You are deleting a superseded, weaker code path. Resolves BUG-003, BUG-004 and the `media.ts` part of DEAD-001.

## Context and goal

Two photo paths exist. The live one is `packages/api/src/modules/listings/media.ts` (`addMedia`, `deleteMedia`, `setPrimaryMedia`, `setMediaOrder`, all behind `loadEditable`: ownership via `assertCan('listing.update')`, editable status only, `MAX_PHOTOS` 20, keys under `listings/<id>/`), used by the wizard and the app through contracts. The legacy one is `packages/api/src/media.ts` (344 lines, bare `prisma` as `service_role`) plus the portal route `apps/portal/src/app/api/listings/[id]/media/route.ts`:
- the route (`POST`, line 19) calls `uploadProcessedMedia` (`media.ts:39`), which has no photo cap, no editable-status check, and no moderation revision hook; and `req.formData()` buffers the whole body before the 5 MB check on line 28;
- `setPrimaryMedia` (`media.ts:136-165`) authorizes `listingId` but updates `listingMedia where id = mediaId` (line 157) without checking that the media belongs to that listing;
- nothing in `apps/portal`, `marketplace-app` or the packages calls the route or any `media.ts` export except the route itself (verify with the grep below); `packages/api/src/index.ts:7` re-exports the file from a barrel that client components import.

Goal: delete the route and the file so the only photo path is the module's.

## Target files

- Delete `apps/portal/src/app/api/listings/[id]/media/route.ts` (and the empty `api/listings/[id]` and `api/listings` directories).
- Delete `packages/api/src/media.ts` (after the grep check below).
- Modify `packages/api/src/index.ts` (remove `export * from './media';`, line 7).
- Modify `packages/api/src/__tests__/root-actions-permissions.test.ts` (remove the `media.ts#...` allow-list entries; `:65` is one).
- Modify `apps/portal/package.json` and `pnpm-lock.yaml` to drop `sharp` only if no other portal file imports it (`git grep -n "from 'sharp'" -- apps/portal`).
- Check, and edit only if it dangles: `apps/portal/next.config.ts` (any `sharp` entry), `packages/api/package.json` `exports` (any `media` entry).

## Steps

1. Run `git grep -nE "uploadProcessedMedia|setPrimaryMedia|deleteMedia|reorderMedia|requestVideoUpload|confirmVideoUpload|getListingVideo|getListingMedia|/api/listings/" -- apps packages marketplace-app/src ':!docs'`. Every hit must be inside `packages/api/src/media.ts`, the route, the module's own `modules/listings/*`, contracts, or the test allow-list. If anything else appears, stop and report it.
2. Delete the route, then `media.ts`, then fix the barrel and the test allow-list.
3. If `sharp` is unused in the portal, remove it from `apps/portal/package.json` and run `pnpm install --lockfile-only` at the repo root.
4. `git grep -n "uploadProcessedMedia"` must now return nothing.

## Constraints

- Do not edit `modules/listings/media.ts`, `apps/api/src/routes/v1/media.ts`, the wizard, or `storage.ts`.
- Do not touch `marketplace-app/`.
- `apps/api/src/jobs/analyze-media.ts` keeps its own `sharp`.

## Acceptance criteria

- `pnpm type-check`, `pnpm lint`, `pnpm --filter @Gezalink/api test`, `pnpm --filter @Gezalink/portal test` pass.
- `pnpm --filter @Gezalink/portal build` succeeds (proves no dangling import; the database being unreachable at build time is expected, per `docs/nov_30/stage_7_status.md`).
- `git grep -n "api/listings/\[id\]/media\|uploadProcessedMedia"` finds nothing outside `docs/`.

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
