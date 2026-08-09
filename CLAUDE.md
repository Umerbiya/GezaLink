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
packages/
  api/                — Server Actions + server-side data fetching; imported by apps/portal
  database/            — Prisma client singleton + schema + migrations + seed
    prisma/            — Single source of truth: schema.prisma, migrations/, seed scripts
  core-sdk/            — Shared validators, types, sanitizers (no Next.js dependency)
  ui-web/              — Shared React components, Leaflet map, Tailwind utilities (used by portal)
marketplace-app/      — Expo Router mobile app: tenant browsing/leads, owner self-listing
partner-app/          — Expo Router mobile app: broker/agent tools (listings, showings, deals)
supabase/functions/   — Edge Functions: index-listing-search, send-sms-hook
```

**`apps/public-web` no longer exists.** It was deleted and its routes/functionality were merged into `apps/portal` under the `(public)` route group. Don't recreate a separate public-web app or assume `apps/public-web/*` paths exist — check `apps/portal/src/app/[locale]/(public)/` instead.

## Common Commands

### Web workspace (pnpm, run from repo root)

```bash
pnpm dev                          # portal (only pnpm app currently in the workspace)
pnpm dev:portal                   # same, explicit filter — localhost:3000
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

# Single app (filter syntax)
pnpm --filter @Gezalink/portal <script>
```

Portal-specific Cloudflare scripts (run inside `apps/portal`, or via `pnpm --filter @Gezalink/portal`):

```bash
pnpm cf:build      # opennextjs-cloudflare build
pnpm cf:preview     # build + wrangler preview
pnpm cf:deploy      # build + wrangler deploy
pnpm cf:typegen     # regenerate cloudflare-env.d.ts from wrangler.jsonc bindings
```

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
Exports are split into `public/*` (marketplace-facing: search, leads, owner listings, broker, showings, tenant-account, …) and top-level/root files (admin-facing: brokers, commission, payouts, disputes, …). Cron logic lives under `cron/*` and is invoked both by `apps/portal/src/app/api/cron/*` route handlers and, on the Cloudflare deploy, by `apps/portal/cron-entry.ts`'s `scheduled` handler (see below).

### `@Gezalink/database` — Prisma singleton

- `DATABASE_URL` must point to the **pgBouncer pooler (port 6543)** with `?pgbouncer=true&connection_limit=1`. Production throws if port 5432 is used directly.
- Import via `import prisma from '@Gezalink/database/client'` or `import { prisma } from '@Gezalink/database'`.
- Uses `@prisma/adapter-pg` for connection pooling compatibility (Cloudflare Workers deploy uses a Hyperdrive binding on top of this — see `apps/portal/wrangler.jsonc`).
- Schema at `packages/database/prisma/schema.prisma` (single source for both migrations and generated client); run `pnpm db:generate` after any schema change.

### Portal deploys to Cloudflare Workers, not Vercel

`apps/portal` builds via `@opennextjs/cloudflare` and deploys as a Cloudflare Worker (`wrangler.jsonc`). `vercel.json`'s cron schedules are **inert** on this deploy target — the real dispatch table is `apps/portal/cron-entry.ts`, which wraps the OpenNext worker's `fetch` handler with a `scheduled` handler that self-invokes the matching `/api/cron/*` route for each Cron Trigger. If you add a new cron job, register it in *both* `wrangler.jsonc`'s `triggers.crons` and `cron-entry.ts`'s `CRON_ROUTES` map, not just the portal cron API route.

### Media storage: Supabase Storage → Cloudflare R2 migration (in progress)

Listing media is mid-migration from Supabase Storage to R2. `packages/api/src/media-url.ts` (`resolveMediaUrl`) is the shared resolver used identically across all four apps (portal, marketplace-app, partner-app) — bare object keys resolve to the CDN if `NEXT_PUBLIC_MEDIA_CDN_BASE` / `EXPO_PUBLIC_MEDIA_CDN_BASE` is set, otherwise fall back to Supabase. `packages/api/src/storage/r2.ts` + `storage/mirror.ts` hold the R2 client and dual-write/mirror helpers. Check `docs/r2-migration-runbook.md` for current phase status before touching upload/media-serving code — some of its file references (e.g. `apps/public-web/next.config.ts`) predate the public-web merge and are stale.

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
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Rate-limiting (optional in dev) |
| `SUPABASE_PROJECT_REF` | Used in Next.js image `remotePatterns` |
| `NEXT_PUBLIC_MEDIA_CDN_BASE` | Optional R2 CDN host; unset falls back to Supabase Storage |

`marketplace-app`/`partner-app` use the Expo-prefixed equivalents (`EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_MEDIA_CDN_BASE`, …) in their own `.env` files.

## Key Conventions

- **Server Actions return `ServerActionResult<T>`**, never throw to the client. Use `appError(code, message)` from `@Gezalink/api/errors`.
- **Rate limiting**: `enforceRatelimit(identifier)` from `@Gezalink/api` no-ops silently if Upstash env vars are absent.
- **Image optimization** in portal is locked to the Supabase CDN hostname (+ R2 CDN host if configured); adding other domains requires updating `next.config.ts`.
- **Workspace packages ship raw TypeScript** (no build step); `apps/portal` uses `transpilePackages` to compile them. Don't add a compile step to packages unless necessary.
- **Don't assume mobile and web share validation/types** — `marketplace-app`/`partner-app` duplicate logic locally (they can't import `@Gezalink/core-sdk` or `@Gezalink/api`, which are Next.js/Node-oriented). Check both sides when changing business rules that apply to both.
