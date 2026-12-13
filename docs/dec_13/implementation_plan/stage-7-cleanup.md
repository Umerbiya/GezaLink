# Stage 7: Cleanup track (no behaviour change)

Goal: the docs say what the code does, dead artefacts are gone, and lint is silent. **Every phase here is its own PR and never mixes with a build change.** R7.1, R7.2 and R7.4 can run any time after Stage 1's gate. R7.3 is the one schema change, and it rides the R5.6 release window.

## R7.1 Docs and comments reality sync

- **Type:** cleanup
- **Resolves:** AUD-023, AUD-020
- **Depends on:** R1.3

**Goal & scope.** Fix every stale statement listed in audit §3 (AUD-023a–h) and the CLAUDE.md lines this plan changes. **Out of scope:** rewriting docs wholesale. Comments only in source files (a `git diff` of `.ts` / `.tsx` shows comment lines only).

**Target.**
- `docs/architecture/marketplace.md:62,189`;
- `CLAUDE.md` (the `REDIS_URL` row :282, the `EMAIL_PROVIDER` row :297, the Prisma guard from R1.2, the migration-naming rule from R1.4, contact preferences shown as shipped only once R1.1 committed them);
- `packages/core-sdk/src/feature-flags/index.ts:50`;
- `apps/api/scripts/generate-openapi.ts:82,345` (then `pnpm generate:api`);
- `apps/api/src/errors.ts:7,37,241,296,322`, `apps/api/src/context.ts:26` (partner-app narrative; dec-8 M8's blocked scope, finished here);
- `packages/database/prisma.config.ts` comment (if R1.2 has not already removed it);
- `public/member-account.ts` comments (Supabase, "tenant"; if R2.4 left any).

**Steps.** Edit, regenerate the OpenAPI description, then run the sweep.

**Verification & acceptance.** `generated-freshness.test.ts` and the legacy sweep pass. `git diff -U0 -- '*.ts' '*.tsx'` shows only comment or string-literal description lines.

## R7.2 Remove dead code and artefacts

- **Type:** cleanup
- **Resolves:** AUD-024
- **Depends on:** R1.3

**Goal & scope.** Delete what audit §5 lists as dead (AUD-024a, b, d–h, j). **Out of scope:** the `push_subscriptions` table (R7.3), the four orphan RPC routes (R6.4), the "tenant" rename (R2.4).

**Target.**
- `packages/database/create-table.js`, `packages/database/create-push-table.ts`, `packages/database/sql/` (both v1 files);
- `scripts/backfill-unsplash-seed-media.ts`, `scripts/bulk-copy-media-to-r2.ts`, `scripts/reconcile-media-to-r2.ts`, `scripts/migrate-auth-users.ts` and the root `package.json` script `migrate:auth-users`. **Ask the owner first**: the Supabase migrations are finished, and the history is at `3ddd570`;
- `scripts/overnight-v2.sh` (**ask the owner**: dec-8 M8 left it pending);
- `apps/api/src/jobs/handlers.ts:39-42` (`isDeferredKind` / `erpnext.*`) and the comment in `routes/internal/index.ts:396`, after the owner confirms `SELECT count(*) FROM job_outbox WHERE kind LIKE 'erpnext.%'` is 0 on production (read-only);
- `apps/api/src/routes/v1/config.ts:28-40` (`partner`): keep accepting `app=partner` in the query schema only if an installed partner build could still call `/v1/config`, otherwise drop it and `MOBILE_MIN_VERSION_PARTNER` from the env examples;
- the env examples: `DATABASE_ENCRYPTION_KEY`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_PROJECT_REF`;
- local only (no PR): `rm -rf apps/portal/.open-next` in each clone.

**Steps.** Before deleting each name, `git grep -nw <name>`. Delete, then run the checks.

**Verification & acceptance.** `pnpm type-check`, `pnpm lint`, `pnpm test`, the legacy sweep and the mobile checks pass. `git grep` finds no reference to a removed file or symbol. `git diff --stat` shows deletions (plus the env examples and `package.json`).

## R7.3 Drop the orphan `push_subscriptions` table

- **Type:** cleanup
- **Resolves:** AUD-024
- **Depends on:** R7.2

**Goal & scope.** Remove the web-push table that no code reads or writes (baseline, `schema.prisma:1295`). **Out of scope:** any web-push feature.

**Target.** A new migration (named per R1.4), `packages/database/prisma/schema.prisma` (`model PushSubscription`), `infra/postgres/extracted/` after production applies it.

**Steps.**
1. The owner checks the production row count (read-only). If it is not 0, copy the rows into `archive_v1` in the same migration, the way S2.2 did, and add a `_manifest` row.
2. `DROP TABLE public.push_subscriptions`; remove the model; `pnpm db:generate` (scratch DB, guarded).
3. Ship in the R5.6 window.

**Verification & acceptance.** The migration applies on a CI-built database; `prisma generate` is clean; the api DB suites pass.

## R7.4 Lint warnings to zero

- **Type:** cleanup
- **Resolves:** AUD-025
- **Depends on:** R1.3

**Goal & scope.** Fix the 75 warnings (core-sdk 12, api 28, portal 35, as of 2026-12-13) and hold the line. **Out of scope:** new lint rules.

**Target.** The files the warnings name; each package's `lint` script (`--max-warnings 0`).

**Steps.** Fix by package, one commit each. Then add `--max-warnings 0`.

**Verification & acceptance.** `pnpm lint` reports 0 warnings; a deliberately added `any` fails CI.

## Exit gate

- R7.1, R7.2 and R7.4 done; R7.3 shipped in the release window.
- Trailer: `Dec13-Gate: 7`.
