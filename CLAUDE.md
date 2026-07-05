# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Monorepo Overview

Gezalink is a **pnpm + Turborepo** monorepo for an Ethiopian property rental/sales platform. The package manager is `pnpm@9.15.9` and Node ≥20.9.0 is required.

```
apps/
  portal/        — Admin dashboard (Next.js 16, port 3000) for super_admin / city_admin / subcity_admin
  public-web/    — Tenant-facing site (Next.js 16, port 3001) with i18n (en/am) via next-intl
packages/
  api/           — Server Actions and server-side data fetching; imported by both apps
  database/      — Prisma client singleton + schema + migrations + seed; all DB access goes through here
    prisma/      — Single source of truth: schema.prisma, migrations/, seed scripts
  core-sdk/      — Shared validators, types, sanitizers (no Next.js dependency)
  ui-web/        — Shared React components, Leaflet map, Tailwind utilities
supabase/
  functions/     — Edge Functions: index-listing-search, send-sms-hook
```

## Common Commands

All commands run from the repo root unless noted.

```bash
# Development
pnpm dev                          # all apps in parallel
pnpm dev:portal                   # portal only  (localhost:3000)
pnpm dev:public-web               # public-web only (localhost:3001)

# Build / type-check / lint
pnpm build
pnpm type-check
pnpm lint

# Database
pnpm db:generate                  # prisma generate (runs on postinstall too)
pnpm db:migrate                   # prisma migrate dev
pnpm db:studio                    # Prisma Studio
pnpm db:seed                      # seed via packages/database/prisma/seed.ts

# Storage
pnpm setup:storage                # create/reconcile the Supabase `media` bucket (required for image uploads)

# Single app (filter syntax)
pnpm --filter @Gezalink/portal   <script>
pnpm --filter @Gezalink/public-web <script>
```

## Architecture

### Authentication — Supabase Auth + Prisma profiles

Supabase handles auth sessions (JWTs). Each Supabase user has a matching `Profile` row in Postgres (`@Gezalink/database`). The role hierarchy is:

```
super_admin > city_admin > subcity_admin > local_broker / direct_owner / tenant
```

- **Portal middleware** (`apps/portal/src/middleware.ts`): decodes the Supabase JWT from cookies without a network call, then fetches the profile role via raw `fetch` (not `createServerClient`, which triggers WebSocket issues in middleware). RBAC rules map URL prefixes to allowed roles.
- **Public-web middleware** (`apps/public-web/src/middleware.ts`): uses `@supabase/ssr` + next-intl middleware chained together. Guards `/account`, `/owner`, `/broker` routes. Also blocks known scraper User-Agents on listing detail pages.

### `@Gezalink/api` — Server Actions hub

All portal and public-web data access goes through this package — **never import `@Gezalink/database` directly from app components**. Every exported function is a Next.js Server Action (`'use server'`).

Return shape convention:
```ts
type ServerActionResult<T> = { data: T; error: null } | { data: null; error: AppError }
```

Cron endpoints in `apps/portal/src/app/api/cron/` call dedicated functions from `@Gezalink/api/cron/*`. They are secured by `x-cron-secret` header matching `CRON_SECRET` env var.

### `@Gezalink/database` — Prisma singleton

- `DATABASE_URL` must point to the **pgBouncer pooler (port 6543)** with `?pgbouncer=true&connection_limit=1`. In production the client throws if the direct port 5432 is used.
- Import: `import prisma from '@Gezalink/database/client'` or `import { prisma } from '@Gezalink/database'`.
- Prisma is configured with `@prisma/adapter-pg` for connection pooling compatibility.
- Schema lives at `packages/database/prisma/schema.prisma` (single source, referenced by both `prisma.config.ts` files); run `pnpm db:generate` after any schema change.

### Public-web i18n

- `next-intl` with locales `en` and `am` (Amharic). Locale prefix is always present in the URL (`/en/...`, `/am/...`).
- Message files: `apps/public-web/messages/en.json` and `am.json`.
- All public-web routes live under `src/app/[locale]/`.

### Portal route structure

Routes live under `apps/portal/src/app/(portal)/` (route group, no URL segment). Top-level sections: `dashboard`, `users`, `brokers`, `listings`, `leads`, `showings`, `transactions`, `payouts`, `commission`, `geography`, `config`, `audit`.

### Shared UI

`@Gezalink/ui-web` exports a Leaflet-based `ListingMap`, a `Button` component, `cn` utility (clsx + tailwind-merge), and search-param helpers. Both apps configure Tailwind 4 via PostCSS.

## Environment Variables

Required in `.env.local` for both apps:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | pgBouncer pooler URL (port 6543) |
| `DIRECT_URL` | Direct Postgres URL for migrations |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only admin key |
| `CRON_SECRET` | Shared secret for cron API routes |
| `UPSTASH_REDIS_REST_URL` | Rate-limiting (optional in dev) |
| `UPSTASH_REDIS_REST_TOKEN` | Rate-limiting (optional in dev) |
| `SUPABASE_PROJECT_REF` | Used in Next.js image `remotePatterns` |

## Key Conventions

- **Server Actions return `ServerActionResult<T>`**, never throw to the client. Use `appError(code, message)` from `@Gezalink/api/errors` to construct errors.
- **Rate limiting**: `enforceRatelimit(identifier)` from `@Gezalink/api` silently no-ops if Upstash env vars are absent (safe for local dev).
- **Image optimization** in public-web is locked to the Supabase CDN hostname; adding other domains requires updating `next.config.ts`.
- **Cron jobs** run daily/weekly; all secured by `CRON_SECRET`. Job list: `listing-lifecycle`, `boost-expiry`, `lease-renewal`, `fomo-closeout`, `notifications`.
- **Workspace packages ship raw TypeScript** (no build step). Both Next.js apps use `transpilePackages` to compile them. Do not add a compile step to packages unless necessary.
