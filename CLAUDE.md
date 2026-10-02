# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Repo Overview

Gezalink is an Ethiopian property rental/sales platform. The repo has two distinct halves that do **not** share tooling or a data-access layer:

1. **`pnpm` + Turborepo workspace** (`apps/portal`, `packages/*`) — the web app and its backend, on Prisma/Postgres.
2. **Two standalone Expo apps** (`marketplace-app/`, `partner-app/`) — mobile clients, each its own `npm` project (own `package-lock.json`, own `CLAUDE.md`/`AGENTS.md`). They are **not** pnpm workspace members (not listed in `pnpm-workspace.yaml`, no `workspace:*` deps) and talk **directly to Supabase** via `@supabase/supabase-js` and hand-written Postgres RPCs — they do not go through `@Gezalink/api` or Prisma at all.

```
apps/
  portal/            — Next.js 16 app, port 3000. Serves BOTH the admin dashboard
                        (/{locale}/admin/*) AND the public tenant-facing marketplace
                        (/{locale}/(public)/*, /{locale}/auth/*) from one deployment.
  api/                — Fastify REST service (@Gezalink/api-server), port 4000. The
                        surface the two Expo apps will use instead of PostgREST:
                        84 RPC routes + 11 direct table/view reads under /v1/*,
                        Better Auth at /v1/auth/*, the scheduler at /internal/*.
                        NOT used by the portal, which still calls packages/api
                        in-process via Server Actions. Added by Phase 3 of the
                        REST-API migration.
  scheduler/          — @Gezalink/scheduler, a dependency-free node-cron process
                        (Phase 9). POSTs apps/api's /internal/cron/:job and
                        /internal/jobs/drain on a schedule; has no @Gezalink/api
                        or @Gezalink/database dependency of its own — the cron
                        logic it triggers already lives behind apps/api.
packages/
  api/                — Server Actions + server-side data fetching; imported by
                        apps/portal AND apps/api
  auth/                — Better Auth factory (the instance is built in packages/api)
  api-client/          — Typed REST client for the two Expo apps. src/generated.ts is
                        generated from apps/api's registry; src/index.ts is written.
                        Zero dependencies — must type-check under React Native's
                        tsconfig (`pnpm --filter @Gezalink/api-client type-check:rn`).
  database/            — Prisma client singleton + schema + migrations + seed
    prisma/            — Single source of truth: schema.prisma, migrations/, seed scripts
  core-sdk/            — Shared validators, types, sanitizers (no Next.js dependency)
  ui-web/              — Shared React components, Leaflet map, Tailwind utilities (used by portal)
marketplace-app/      — Expo Router mobile app: tenant browsing/leads, owner self-listing
partner-app/          — Expo Router mobile app: broker/agent tools (listings, showings, deals)
infra/                — Self-hosted Postgres 17 (docker-compose.selfhost.yml), the
                        extracted live SQL surface, and the per-phase gate scripts
                        (verify-phase1/2/3.sh)
supabase/functions/   — Edge Functions still live on Supabase (mobile apps call these
                        directly until Phase 8 moves their transport): send-sms-hook,
                        presign-video-upload, notify-offer, notify-showing-started.
                        mirror-listing-media and index-listing-search were deleted in
                        Phase 6 — both were dead (no caller, and index-listing-search's
                        target column never existed on the live database).
```

**`apps/public-web` no longer exists.** It was deleted and its routes/functionality were merged into `apps/portal` under the `(public)` route group. Don't recreate a separate public-web app or assume `apps/public-web/*` paths exist — check `apps/portal/src/app/[locale]/(public)/` instead.

## Common Commands

### Web workspace (pnpm, run from repo root)

```bash
pnpm dev                          # every dev task (portal + api + scheduler)
pnpm dev:portal                   # localhost:3000
pnpm dev:api                      # localhost:4000 — the Fastify REST service
pnpm dev:scheduler                # the node-cron process; needs apps/api already running
pnpm build
pnpm type-check
pnpm lint
pnpm test                         # turbo run test → vitest in packages/api and packages/core-sdk

# Single test file (from repo root or inside the package)
pnpm --filter @Gezalink/api test -- media-url.test.ts
pnpm --filter @Gezalink/core-sdk test -- money.test.ts

# Database
pnpm db:generate                  # prisma generate (also runs on postinstall)
pnpm db:migrate                   # prisma migrate dev
pnpm db:studio
pnpm db:seed

pnpm setup:storage                # create/reconcile the Supabase `media` bucket

# apps/api's three generated artefacts. All derive from one registry; a test fails
# if any committed copy is stale, so run this after touching rpc/http-map.ts or
# re-extracting the live SQL surface.
pnpm generate:api                 # signatures + api-client + openapi.json

# Self-hosted Postgres 17 + the per-phase exit gates
docker compose -f infra/docker-compose.selfhost.yml up -d
infra/scripts/verify-phase3.sh    # runs the api suite WITH a database attached
infra/scripts/verify-phase4.sh    # storage: needs apps/portal/.env sourced for R2 creds

# Single app (filter syntax)
pnpm --filter @Gezalink/portal <script>
```

The portal builds as a Next.js `output: 'standalone'` bundle and runs as a plain
Node process — see `apps/portal/Dockerfile` (built from the repo root:
`docker build -f apps/portal/Dockerfile .`). There are no `cf:*` scripts; Phase 7
of `docs/api/migration-to-rest-api.md` removed the Cloudflare Workers deploy
target (`wrangler`, `@opennextjs/cloudflare`, `cron-entry.ts`).

### marketplace-app / partner-app (npm, run from within each directory — not part of the pnpm workspace)

```bash
cd marketplace-app   # or partner-app
npm install
npm start             # expo start
npx tsc --noEmit       # type-check
npx eslint .            # lint
npm test                 # marketplace-app: jest (node env, testMatch src/**/*.test.ts)
                          # partner-app: node --import tsx --test src/**/__tests__/*.test.ts

# Single test file
npx jest src/lib/date.test.ts                    # marketplace-app
node --import tsx --test src/lib/__tests__/foo.test.ts   # partner-app
```

CI only runs for `marketplace-app` on push/PR (`.github/workflows/mobile-ci.yml`, path-filtered to `marketplace-app/**`); `partner-app` currently has no CI workflow.

## Architecture

### Portal = admin dashboard + public marketplace, one Next.js app

`apps/portal/src/app/[locale]/` has three route groups, all behind `next-intl` locale prefixing (`en`/`am`):
- `admin/*` — super_admin / city_admin / subcity_admin / city_finance / call_center_agent dashboard.
- `(public)/*` — the tenant-facing marketplace (listings, map, favorites, owner self-serve, account) — this is what used to be the separate `public-web` app.
- `auth/*` — staff login/2FA, shared by the admin surface.

`apps/portal/src/middleware.ts` (the "Proxy") composes `next-intl`'s `createMiddleware` with RBAC in a single pass:
- Public marketplace routes get i18n only — no auth lookup, so guest page views stay network-free.
- `/admin/*` decodes the Supabase JWT from cookies (zero network), then does one `fetch` to the Supabase REST API for `profiles.role`/`assignment_status` (not `createServerClient`, which triggers WebSocket issues in middleware). Route → allowed-roles rules live in `ROUTE_RULES` in that file — check there before assuming a role can/can't reach a path. `assignment_status = 'revoked'` is a hard block; `'blocked'` passes through read-only (enforced by `assertActiveAssignment()` at the action layer, not middleware).
- `/account/*` and `/owner/*` only check cookie presence; role/`is_owner` gating happens at the page/action level.
- `/api/cron/*` is excluded from the middleware matcher entirely — cron routes authenticate via the `x-cron-secret` header instead.

### Role hierarchy

Portal staff: `super_admin > city_admin > subcity_admin`, plus lateral `city_finance` (payouts/reconciliation) and `call_center_agent` (managed-marketplace contact center). Marketplace side: `local_broker`, `tenant`. `direct_owner` was unified into `tenant` — ownership is now the `Profile.is_owner` boolean capability flag, not a separate role (see schema `Profile` model).

### `@Gezalink/api` — Server Actions hub

All portal data access goes through this package — **never import `@Gezalink/database` directly from app components**. Every exported function is a Next.js Server Action (`'use server'`). Return shape:
```ts
type ServerActionResult<T> = { data: T; error: null } | { data: null; error: AppError }
```
Exports are split into `public/*` (marketplace-facing: search, leads, owner listings, broker, showings, tenant-account, …) and top-level/root files (admin-facing: brokers, commission, payouts, disputes, …). Cron logic lives under `cron/*`. Two callers can invoke it: `apps/portal/src/app/api/cron/*` route handlers (legacy, Next-bound, authenticated via `x-cron-secret`) and, as of Phase 9, `apps/api`'s `POST /internal/cron/:job` (`apps/api/src/routes/internal/index.ts`), which `apps/scheduler` — a small dependency-free `node-cron` process, see `docs/api/migration-to-rest-api.md` §12 and `docs/api/phase-9-findings.md` — now calls on a schedule for all thirteen jobs, including `notifications` (extracted into `packages/api/src/cron/notification-retry.ts` so it can run outside Next; see that file's header). Both callers hit the same `@Gezalink/api/cron/*` functions and take the same Postgres advisory lock per job. `apps/api`'s copy pins the lock, the job call, and the unlock to one Postgres session via `prisma.$transaction` — the portal's copy still doesn't (a bare `$queryRaw` lock followed by a separate `$executeRaw` unlock, each its own pool checkout), which risks the unlock silently landing on a different session and leaving the lock stuck. Not fixed there because those routes are legacy and Phase 7/9 removes them; don't copy that pattern into new code (`docs/api/phase-9-findings.md` §0.2). The one live `pg_cron` job (`showing-reminder-15min`, pointed at a dead Vercel URL) was unscheduled against production 2026-09-30; `cron.job` is now empty (phase-9-findings §1).

### `@Gezalink/database` — Prisma singleton

- `DATABASE_URL` must point to the **pgBouncer pooler (port 6543)** with `?pgbouncer=true&connection_limit=1`. Production throws if port 5432 is used directly.
- Import via `import prisma from '@Gezalink/database/client'` or `import { prisma } from '@Gezalink/database'`.
- Uses `@prisma/adapter-pg` for connection pooling, a plain `pg.Pool` against the pgBouncer pooler. Both `apps/portal` and `apps/api` are long-running Node processes and share this one client-building path — no edge/Workers branch (removed in Phase 7; see `packages/database/src/client.ts`'s history if you need the old Hyperdrive logic).
- Schema at `packages/database/prisma/schema.prisma` (single source for both migrations and generated client); run `pnpm db:generate` after any schema change.
- **Every pooled connection starts as `service_role`** (`options: '-c role=service_role'`). Not tuning — the self-hosted `gezalink_app` role is `NOINHERIT` with zero direct grants, so without it a connection cannot read a single table (`42501 permission denied for schema public`). `DATABASE_SESSION_ROLE` overrides it. See `docs/api/phase-3-findings.md` §2.

### `@Gezalink/api-server` — the REST surface for the mobile apps

`apps/api` is the Fastify service the two Expo apps will talk to instead of PostgREST (Phase 3 of `docs/api/migration-to-rest-api.md`). Two rules matter more than anything else in it:

1. **Never call `prisma` directly from a request path.** Use `withUser(identity, tx => …)` from `@Gezalink/api/rpc-core`. It opens one transaction, sets `SET LOCAL ROLE authenticated|anon` and `request.jwt.claims`, and *that* is what makes `auth.uid()` resolve — which is what all 107 `SECURITY DEFINER` functions and the 6 RLS policies authorize from. A bare `prisma.*` call runs as `service_role`, which is `BYPASSRLS`, so it returns **every** user's rows with no error at all. This failure mode is silent by construction: broken authorization here produces empty or over-broad results, never an exception.
2. **Add an RPC by adding one entry to `src/rpc/http-map.ts`**, then `pnpm generate:api`. Argument names, types, defaults and return kinds are generated from the live catalog (`infra/postgres/extracted/`) — never hand-written, because a mistyped `numeric` or a missing `DEFAULT` fails silently. Routes, `packages/api-client` and `openapi.json` all derive from that one declaration, and a test fails if any committed generated file is stale.

`apps/api`'s `dev`/`start` scripts run `tsx --conditions=react-server`, not plain `tsx`. Don't drop that flag, and don't add a new entry point (a script, a worker) that imports `packages/api/src/cron/*` or `observability.ts`/`storage/r2.ts` without it. Those files carry `import 'server-only'` — a Next-bundler convention with no meaning under plain Node — and `server-only`'s real npm package throws unconditionally except under the `react-server` resolution condition, which only Next sets on its own. Without the flag every one of `apps/api`'s cron routes returns a generic `500` that looks identical to a real failure; this is exactly how Phase 3's twelve routes stayed silently broken until Phase 9's smoke test caught it (`docs/api/phase-9-findings.md` §0.1).

Error codes are API: the bare `RAISE EXCEPTION` text is passed through verbatim in both `error` and `message`, because all six client-side copy maps in the two Expo apps index on it. Never rewrite or prettify one.

### Portal deploys as a Node standalone container, not Cloudflare Workers or Vercel

Phase 7 of `docs/api/migration-to-rest-api.md` moved the portal off Cloudflare Workers: Workers cannot reach the self-hosted VPS Postgres without a Hyperdrive binding, which would have kept a Cloudflare dependency on the database path. `next.config.ts` sets `output: 'standalone'`; `apps/portal/Dockerfile` (built from the repo root) copies `.next/standalone` into a `node:22-alpine` image and runs `node apps/portal/server.js`. There is no `wrangler.jsonc`, `cron-entry.ts`, `vercel.json`, or `@opennextjs/cloudflare` dependency anymore — see the cron caveat under `@Gezalink/api` above for what replaced (and hasn't yet fully replaced) the old Cron Triggers dispatch table.

### Media storage: Cloudflare R2, in two buckets

Phase 4 of the REST-API migration finished this: **Supabase Storage is no longer read
or written.** `packages/api/src/storage.ts` is the only entry point, and the thing to
know before touching it is that there are two buckets and the split is a security
boundary, not organisation:

- **`R2_MEDIA_BUCKET` (public)** — attached to a CDN custom domain, so anything in it
  is world-readable by key with no signature. Prefixes: `listings/`, `videos/`,
  `avatars/`, `seed/`, `submissions/photos/`.
- **`R2_DOCS_BUCKET` (private)** — no custom domain; read only through an expiring
  presigned URL. Everything else: ownership proofs, identity documents, signed
  agreement photos, deal documents, `submissions/documents/`.

`bucketForKey(key)` routes by prefix and **defaults to private**, so a new prefix is
private until it is deliberately added to `PUBLIC_PREFIXES` — a change
`__tests__/storage-routing.test.ts` will make you state. If `R2_DOCS_BUCKET` is unset,
document writes **throw**; they are never redirected to the public bucket.

Use `putStorageObject` / `getStorageObject` / `deleteStorageObjects` /
`presignStoragePut` / `presignStorageGet` / `storageObjectExists` — all route by key.
`presignStorageGet` returns `null` for a public key on purpose (use `resolveMediaUrl`
and let the CDN serve it). `storageObjectExists` is **fail-closed**: any error returns
`false`, because `approveOwnershipVerification` gates on it.

`resolveMediaUrl` (`packages/api/src/media-url.ts`) is the shared resolver used
identically across all four apps — bare keys resolve to the CDN via
`NEXT_PUBLIC_MEDIA_CDN_BASE` / `EXPO_PUBLIC_MEDIA_CDN_BASE`, with a Supabase fallback
kept deliberately until Phase 12 so a bad CDN env var degrades rather than breaks.
That fallback and the Supabase host in `apps/portal/next.config.ts` are **one
decision** — remove them together or the fallback becomes an image `/_next/image`
refuses.

`docs/r2-migration-runbook.md` is the historical record;
`docs/api/phase-4-findings.md` is current where they disagree.

### Mobile apps bypass the Prisma/API layer entirely

`marketplace-app` and `partner-app` read/write the shared Supabase Postgres database directly through hand-written SQL views and RPCs (`SECURITY DEFINER` functions, RLS policies), called from the client via `@supabase/supabase-js`. Each app's `db/` folder is a **chronological log of SQL run by hand against the shared project** — not Prisma migrations, not auto-applied by any build step. `marketplace-app/db/README.md` documents known drift: these files were later consolidated into a tracked Prisma migration (`packages/database/prisma/migrations/20260702120000_Gezalink_mobile_backend/`). As of 2026-08-09 the live database's migration history has been **baselined** — all 28 migrations in `packages/database/prisma/migrations` are recorded as applied in `_prisma_migrations` (via `prisma migrate resolve --applied`), so `prisma migrate deploy` is unblocked and now only runs *new* migrations. This baseline records history without re-running DDL, so the live schema and the migration files are assumed (not guaranteed) to match; if you author a new Prisma migration, confirm it against the live schema before deploying. When changing anything schema-related, check whether it needs to land in both the Prisma schema *and* a new dated SQL file in the relevant app's `db/` folder, and update that app's `db/README.md` index.

As of `2026-08-06-restrict-broker-owner-listing.sql`, owner self-listing in `marketplace-app` is closed off — brokers manage listings exclusively via `partner-app`.

## Environment Variables

Required in `.env.local` for `apps/portal`:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | pgBouncer pooler URL (port 6543) |
| `DIRECT_URL` | Direct Postgres URL for migrations |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only admin key |
| `CRON_SECRET` | Shared secret for cron API routes |
| `REDIS_URL` | Rate limiting, self-hosted Redis via `ioredis` (optional in dev; absent in production silently disables rate limiting — see `packages/api/src/redis.ts`) |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | **Only** the revocation deny-list now, which runs in Edge middleware and needs an HTTP store. Rate limiting moved to `REDIS_URL` in Phase 3 |
| `SUPABASE_PROJECT_REF` | Used in Next.js image `remotePatterns` |
| `NEXT_PUBLIC_MEDIA_CDN_BASE` | R2 CDN host for **reads**; unset falls back to Supabase Storage (kept until Phase 12) |
| `R2_ENDPOINT` / `R2_MEDIA_BUCKET` / `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | Required — R2 is the store for all **writes**; absence is a hard failure, not a no-op |
| `R2_DOCS_BUCKET` | The private bucket for documents. Unset ⇒ document writes fail closed rather than landing in the CDN-served bucket |

Added by **Phase 2** of the REST-API migration (identity on Better Auth — see
`docs/api/migration-to-rest-api.md` §5 and `docs/api/phase-2-findings.md`):

| Variable | Purpose |
|---|---|
| `BETTER_AUTH_SECRET` | **Required, ≥32 random chars.** Signs session cookies, the cookie cache the portal middleware authorizes `/admin/*` from, and the sudo cookie in `session-security.ts`. The auth instance throws in production without it. |
| `BETTER_AUTH_URL` | Absolute origin Better Auth issues callbacks/links from (defaults to `PORTAL_ORIGIN`) |
| `PORTAL_ORIGIN` | Origin used in invite and password-reset links; fatal if unset in production |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google OAuth. Redirect URI is `{origin}/api/auth/callback/google` — register that with Google, not the old Supabase callback |
| `EMAIL_PROVIDER` | `resend` (default) or `http` |
| `EMAIL_FROM` | Sender for auth email; fatal if unset in production |
| `RESEND_API_KEY` | `EMAIL_PROVIDER=resend` |
| `EMAIL_GATEWAY_URL` / `EMAIL_GATEWAY_TOKEN` | `EMAIL_PROVIDER=http` |
| `SMS_PROVIDER`, `AT_API_KEY`/`AT_USERNAME`/`AT_SENDER`, `SMS_ETHIOPIA_API_KEY`, `SMS_GATEWAY_URL` | Already used by `notifications.ts`; **now also carry phone OTP**, which `supabase/functions/send-sms-hook` used to send |

`UPSTASH_REDIS_REST_URL`/`_TOKEN` gain a second job in Phase 2: they back the
revocation deny-list that makes `assignment_status='revoked'` take effect
immediately rather than at the next session-cache expiry. Absent in dev, the
middleware falls back to an authoritative database lookup; absent in production,
`markRevoked()` throws rather than silently degrading a security control.

`marketplace-app`/`partner-app` use the Expo-prefixed equivalents (`EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_MEDIA_CDN_BASE`, …) in their own `.env` files.

## Key Conventions

- **Server Actions return `ServerActionResult<T>`**, never throw to the client. Use `appError(code, message)` from `@Gezalink/api/errors`.
- **Rate limiting**: `enforceRatelimit(identifier)` from `@Gezalink/api` no-ops silently if Upstash env vars are absent.
- **Image optimization** in portal is locked to the Supabase CDN hostname (+ R2 CDN host if configured); adding other domains requires updating `next.config.ts`.
- **Workspace packages ship raw TypeScript** (no build step); `apps/portal` uses `transpilePackages` to compile them. Don't add a compile step to packages unless necessary.
- **Don't assume mobile and web share validation/types** — `marketplace-app`/`partner-app` duplicate logic locally (they can't import `@Gezalink/core-sdk` or `@Gezalink/api`, which are Next.js/Node-oriented). Check both sides when changing business rules that apply to both.
