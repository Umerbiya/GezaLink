# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Repo Overview

Gezalink is an Ethiopian property rental/sales platform. The repo has two distinct halves that do **not** share tooling or a data-access layer:

1. **`pnpm` + Turborepo workspace** (`apps/portal`, `packages/*`) — the web app and its backend, on Prisma/Postgres.
2. **One standalone Expo app** (`marketplace-app/`) — the mobile client, its own `npm` project (own `package-lock.json`, own `CLAUDE.md`/`AGENTS.md`). `partner-app/` (the broker app) was retired and deleted in v2 (S1.2, decision D3); it is recoverable from git history. The app is **not** a pnpm workspace member (not listed in `pnpm-workspace.yaml`, no `workspace:*` deps); it talks to `apps/api` over REST through `@Gezalink/api-client` (Phase 8). It never imports `@Gezalink/api` or Prisma, and `@supabase/supabase-js` is no longer a dependency of the app.

```
apps/
  portal/            — Next.js 16 app, port 3000. Serves BOTH the admin dashboard
                        (/{locale}/admin/*) AND the public tenant-facing marketplace
                        (/{locale}/(public)/*, /{locale}/auth/*) from one deployment.
  api/                — Fastify REST service (@Gezalink/api-server), port 4000. The
                        surface the Expo app uses instead of PostgREST:
                        48 RPC routes (S1.5 removed the 41 partner-only ones) + 11 direct table/view reads under /v1/*,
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
  api-client/          — Typed REST client for the Expo app. src/generated.ts is
                        generated from apps/api's registry; src/index.ts is written.
                        Zero dependencies — must type-check under React Native's
                        tsconfig (`pnpm --filter @Gezalink/api-client type-check:rn`).
                        src/shared/ holds the pure helpers the Expo app uses.
  database/            — Prisma client singleton + schema + migrations + seed
    prisma/            — Single source of truth: schema.prisma, migrations/, seed scripts
  core-sdk/            — Shared validators, types, sanitizers (no Next.js dependency)
  ui-web/              — Shared React components, Leaflet map, Tailwind utilities (used by portal)
marketplace-app/      — Expo Router mobile app: tenant browsing, inquiries, offers, appointments
infra/                — Self-hosted Postgres 17 (docker-compose.selfhost.yml), the
                        extracted SQL surface, the Prisma baseline inputs (ci/roles.sql) and
                        the v2 gate scripts (verify-v2-*.sh, verify-legacy-sweep.sh)
```

**`apps/public-web` no longer exists.** It was deleted and its routes/functionality were merged into `apps/portal` under the `(public)` route group. Don't recreate a separate public-web app or assume `apps/public-web/*` paths exist — check `apps/portal/src/app/[locale]/(public)/` instead.

## Documentation

- `docs/architecture/workflow.md`: canonical description of the brokerage workflow. Read it before changing anything in that domain.
- `docs/architecture/permission-matrix.md`: the per-cell permission table `PERMISSION_MATRIX` is checked against (`permissions-doc-parity.test.ts`). Update it with any matrix change.
- `docs/oct_19/audit.md` (architecture and workflow audit, 2026-10-19) and `docs/oct_19/implementation_plan.md` (the phased fix plan built from it). Task IDs such as `P2.3` refer to the plan.
- **Archived docs.** Older docs that code comments and this file still cite (`docs/api/*` migration plan and phase findings, `docs/new/implementation_plan/*`, `docs/r2-migration-runbook.md`, `docs/adr/*`, the Sep-2026 advisor and call-center plans) were removed from the tree. Each is still readable at commit `3ddd570`: `git show 3ddd570:docs/api/phase-9-findings.md`. Treat them as historical. Where they disagree with the code or `workflow.md`, the code wins.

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

# apps/api's three generated artefacts. All derive from one registry; a test fails
# if any committed copy is stale, so run this after touching rpc/http-map.ts or
# re-extracting the live SQL surface.
pnpm generate:api                 # signatures + api-client + openapi.json

# Self-hosted Postgres 17, and a database built the way CI builds one
docker compose -f infra/docker-compose.selfhost.yml up -d
psql "$DIRECT_URL" -f infra/postgres/ci/roles.sql && pnpm --filter @Gezalink/database exec prisma migrate deploy
#   then: pnpm --filter @Gezalink/api test   (the suites that need a database run for real; api-ci.yml does this)
infra/scripts/verify-legacy-sweep.sh   # retired v1/v2 terms; fails on a new hit (the pending ones are pinned in legacy-sweep-pending.txt)

# Single app (filter syntax)
pnpm --filter @Gezalink/portal <script>
```

The portal builds as a Next.js `output: 'standalone'` bundle and runs as a plain
Node process — see `apps/portal/Dockerfile` (built from the repo root:
`docker build -f apps/portal/Dockerfile .`). There are no `cf:*` scripts; Phase 7
of `docs/api/migration-to-rest-api.md` removed the Cloudflare Workers deploy
target (`wrangler`, `@opennextjs/cloudflare`, `cron-entry.ts`).

### marketplace-app (npm, run from within the directory — not part of the pnpm workspace)

```bash
cd marketplace-app
npm install
npm start             # expo start
npx tsc --noEmit       # type-check
npx eslint .            # lint
npm test                 # jest (node env, testMatch src/**/*.test.ts)

# Single test file
npx jest src/lib/date.test.ts
```

CI runs on push/PR: `.github/workflows/mobile-ci.yml` (path-filtered to `marketplace-app/**`).

## Architecture

### Portal = admin dashboard + public marketplace, one Next.js app

`apps/portal/src/app/[locale]/` has three route groups, all behind `next-intl` locale prefixing (`en`/`am`):
- `admin/*` — staff console for the v2 roles admin / moderator / finance (see Roles). The route tree is dashboard, listings, listing-reports, users, geography, settings, system-config, audit, notifications; every removed v1 prefix is a 404 (`REMOVED_ADMIN_PREFIXES`).
- `(public)/*` — the tenant-facing marketplace (listings, map, favorites, owner self-serve, account) — this is what used to be the separate `public-web` app.
- `auth/*` — staff login/2FA, shared by the admin surface.

`apps/portal/src/middleware.ts` (the "Proxy") composes `next-intl`'s `createMiddleware` with RBAC in a single pass:
- Public marketplace routes get i18n only — no auth lookup, so guest page views stay network-free.
- `/admin/*` verifies the Better Auth session cookie (signed cookie cache — no network), consults the revocation deny-list, then checks `ROUTE_RULES` (`apps/portal/lib/route-rules.ts`) for the role. See the header of `apps/portal/src/middleware.ts`. `profiles.status` is the gate: only `active` reaches the console (`suspended` and `deleted` are both on the deny-list; a session stamped before the S2.3 migration carries v1 values, which parse to nothing and fall back to the authoritative `/api/auth/session-context` lookup, so staff re-establish access without signing in again). Reads on the portal stay Edge-safe: `@Gezalink/core-sdk/roles` is the only import.
- `/account/*` and `/owner/*` only check cookie presence; role and account gating (`user`, status `active`) happens at the page/action level.
- `/api/*` is excluded from the middleware matcher entirely. The portal has no cron routes; crons run in `apps/api` (see below).

### Roles (v2, S1.6)

Four roles, in `packages/core-sdk/src/roles`: the staff roles `admin`, `moderator` and `finance`, and `user`. Since the S2.3 migration `profiles.role` and `profiles.status` ARE the v2 values (`UserRole`, `ProfileStatus`: active, suspended, deleted), so **nothing is mapped at read time any more**: `toV2Role()` / `toV2Status()` are gone, and `parseRole()` / `parseStatus()` / `isStaffRole()` accept only exactly a v2 value (a stale v1 string, such as `super_admin` in a pre-migration session cookie, is no role, never a guess). `suspended` keeps reads and refuses every write (`account_suspended`); `deleted` refuses everything. The migration's mapping (R8) is in `infra/scripts/v2-migrate-data.sql`, recorded row by row in `archive_v1.v2_migration_map`: `super_admin` → admin, `city_admin` → moderator, `city_finance` → finance, `subcity_admin` / `intake_agent` / `advisor` → user (an audit row each), `local_broker` → user + agency account, `tenant` → user (`individual` if they owned a listing); blocked → suspended, revoked → deleted.

"Seeker" and "lister" are relationships to a listing or thread, not roles; a `user` is evaluated against both. Staff cannot list, chat or buy, and cannot act on rows that are theirs (separation of duties). There is no geographic scope in v2: a moderator or finance member sees the whole platform. `account_type` (individual or agency) is lister presentation, not authority, and a badge is never a permission input. The one authorization source is `PERMISSION_MATRIX` in `packages/api/src/core/permissions.ts` (52 keys, spec `docs/nov_30/spec/roles-and-permissions.md` §3), checked cell by cell against `docs/architecture/permission-matrix.md`. Admin routes: `apps/portal/lib/route-rules.ts` (spec §4). Staff sign-in always needs the emailed code (`packages/auth/src/two-factor-policy.ts`).

The v1 brokerage hierarchy (`super_admin > city_admin > subcity_admin`, advisors, intake agents, executors, capturers, designated closers) is gone from the code. `docs/architecture/workflow.md` still describes it until S2.6 archives it; where it disagrees with the code, the code wins.

### Brokerage workflow domain (Customer / Requirement / Inquiry / Showing / Offer / Deal) — v1, code deleted

**Stage 1 deleted the application code for this workflow** (`domain/*`, `actions/*`, the admin routes, partner-app). What is left is the v1 **database** (tables, `SECURITY DEFINER` functions, guard triggers) and the compatibility-window RPCs marketplace-app still calls, until Stage 2 drops or 410-stubs them (`docs/nov_30/sql_drop_list.md`). Treat the rest of this section as a description of that SQL, not of anything you can build on. Where it disagrees with the code, the code wins. The shape:

```
Inquiry ──► Customer ──► PropertyRequirement (current_advisor_id = THE owner)
                          ├─ requirement_listings (shortlist)
                          ├─ ShowingRequest   (executor_id = who runs it; never ownership)
                          ├─ Offer            (customer + requirement + listing)
                          └─ Activity / FollowUp
                                   Offer accepted ──► Agreement (offer_id) ──► Deal (offer_id UNIQUE) ──► finance
```

- **Never write a status directly.** Requirement, offer, showing and customer status change only through the SQL core `_transition_requirement` / `_transition_offer` / `_transition_showing` / `_transition_customer`. Guard triggers (`trg_*_transition_guard`, table `workflow_transitions`) raise `illegal_transition` for any other writer, Prisma and psql included. Terminal states have no way out; a returning customer gets a new requirement. **The same rule now covers listing, deal verification, payout, agreement and agreement-code status** (`_transition_listing` / `_deal` / `_payout` / `_agreement` / `_agreement_code`; TS doors in `listing-transition.ts` and `status-transition.ts`), but those five shipped in **log mode** (`workflow_guard_mode`, `workflow_transition_violations`, P2.1). That is v1 history: the listing guard is `enforce` since S2.3 and the other four went to `archive_v1`. Don't add a bare `UPDATE ... SET status` for any status column.
- **State-changing writes live in SQL** (`SECURITY DEFINER`), once, because the portal and `apps/api` both need them. The v1 `domain/*` workflow modules and the `actions/*` wrappers were deleted in v2 S1.4; `packages/api/src/domain/` is now only the re-export shims for the kernel in `core/` (`permissions`, `authorize`, `actor`, `errors`), and new work goes in `packages/api/src/modules/*` (`modules-permissions.test.ts` scans it). `public/*` is scanned the same way (`public-actions-permissions.test.ts`): every export reaches the matrix or carries `// permissions: n/a — <reason>`.
- **One owner per concept.** `property_requirements.current_advisor_id` is the only current-advisor field and `_assign_requirement_advisor` its only writer; there is no advisor column on `offers`. No showing operation changes it.
- **One customer per person**: `customer_contacts` is `UNIQUE (kind, value)` on normalized values. A guest links to a profile only through a *verified* contact (`_link_customer_profile`).
- **Offers, showings and activities reference a requirement through a composite FK `(requirement_id, customer_id)`**, so they cannot point at another customer's requirement.
- **Every new action needs a `PERMISSION_MATRIX` key** (`docs/architecture/permission-matrix.md`), with an allow and a deny test. The v1 workflow rules that used to sit here (the advisor never acts for the property side, only the designated closer closes a deal) went with the workflow in S1.4.
- Status of a profile is `profiles.status` (S2.3): `staff_assignments` and `profiles.assignment_status` are gone, and `role-assignment.ts` (`suspendUser` / `reinstateUser` / `removeUserAccess`) writes the one column, then the deny-list and the session stamps (`ba_session."portalRole"` / `"portalStatus"`). The per-role `is_active` flags went with their tables to `archive_v1`.
- **v2 status machines (S2.3, guard in `enforce`):** `listing` (12 statuses, 21 edges plus `removed` / `archived` from any non-terminal state; spec `listing-lifecycle.md` §1) and `verification` (submitted → approved | rejected, approved → revoked) are the only entities left in `workflow_transitions` / `workflow_guard_mode`; v1 graphs were copied to `archive_v1.v2_workflow_*_v1` and emptied. Doors: `_transition_listing` / `_transition_listings` / `_transition_verification` (TS: `transitionListing` in `listing-transition.ts`). `status-transition.ts`, `setListingDeal` and the deal/price-drop tables are gone: a price change is a `listing_price_history` row. `mobile_listings` (S2.4) has no tier, boost or demotion column; it adds `ranked_at`, `trust_badges`, `listing_badges`, `agency_slug`, `agency_name`, and keeps `deal_price` / `deal_expires_at` (typed NULLs) and `ownership_verification_status` for installed builds until the compatibility window ends. The feed and search order by `ranked_at`.
- `legacy_record_map` / `legacy_crm_archive` are permanent, read-only provenance for pre-rewrite records. No workflow code reads them. `infra/scripts/verify-legacy-sweep.sh` fails if a retired term (lead, contact attempt, call-center role, …) reappears outside its documented exceptions.

### `@Gezalink/api` — Server Actions hub

All portal data access goes through this package — **never import `@Gezalink/database` directly from app components**. Every exported function in `public/*` and the root files is a Next.js Server Action (`'use server'`); `core/*` and `modules/*` are the plain-module layer beneath them. Return shape:
```ts
type ServerActionResult<T> = { data: T; error: null } | { data: null; error: AppError }
```
Exports are split into `core/*` (the kernel: permissions matrix, authorize, actor, errors — no `'use server'`, importable by `apps/api` and tests), `modules/*` (the v2 services, empty scaffolds until Stage 3), `public/*` (marketplace-facing: search, map, listing detail, favorites, saved searches, owner listings, tenant-account, … plus the v1 offers/showings code that Stage 5 replaces) and top-level/root files (admin-facing: users, listings, geography, boost, company-payment-accounts, …). Cron logic lives under `cron/*`, and it has exactly one caller: `apps/api`'s `POST /internal/cron/:job` (`apps/api/src/routes/internal/index.ts`), which `apps/scheduler` (a small dependency-free `node-cron` process) calls on a schedule for all seven jobs (`listing-lifecycle`, `boost-expiry`, `notify-saved-searches`, `media-reconcile`, `showing-reminder`, `offer-expiry`, and `notifications`; the other six were removed in v2 S1.4), including `notifications` (in `packages/api/src/cron/notification-retry.ts` so it can run outside Next). Each job takes its own Postgres advisory lock, pinned with the job call and the unlock to one session via `prisma.$transaction`. A bare `$queryRaw` lock followed by a separate `$executeRaw` unlock can land on two different pool connections and leave the lock stuck, so don't use that pattern. The portal's old `/api/cron/*` route handlers were deleted 2026-10-19 (`docs/oct_19/implementation_plan.md` P1.1); don't add cron routes to the portal. The one live `pg_cron` job (`showing-reminder-15min`, pointed at a dead Vercel URL) was unscheduled against production 2026-09-30; `cron.job` is now empty (phase-9-findings §1).

### `@Gezalink/database` — Prisma singleton

- `DATABASE_URL` must point to the **pgBouncer pooler (port 6543)** with `?pgbouncer=true&connection_limit=1`. Production throws if port 5432 is used directly.
- Import via `import prisma from '@Gezalink/database/client'` or `import { prisma } from '@Gezalink/database'`.
- Uses `@prisma/adapter-pg` for connection pooling, a plain `pg.Pool` against the pgBouncer pooler. Both `apps/portal` and `apps/api` are long-running Node processes and share this one client-building path — no edge/Workers branch (removed in Phase 7; see `packages/database/src/client.ts`'s history if you need the old Hyperdrive logic).
- Schema at `packages/database/prisma/schema.prisma` (single source for both migrations and generated client); run `pnpm db:generate` after any schema change.
- **Every pooled connection starts as `service_role`** (`options: '-c role=service_role'`). Not tuning — the self-hosted `gezalink_app` role is `NOINHERIT` with zero direct grants, so without it a connection cannot read a single table (`42501 permission denied for schema public`). `DATABASE_SESSION_ROLE` overrides it. See `docs/api/phase-3-findings.md` §2.

### `@Gezalink/api-server` — the REST surface for the mobile app

`apps/api` is the Fastify service the Expo app talks to instead of PostgREST (Phase 3 of `docs/api/migration-to-rest-api.md`). Two rules matter more than anything else in it:

1. **Never call `prisma` directly from a request path.** Use `withUser(identity, tx => …)` from `@Gezalink/api/rpc-core`. It opens one transaction, sets `SET LOCAL ROLE authenticated|anon` and `request.jwt.claims`, and *that* is what makes `auth.uid()` resolve — which is what all 107 `SECURITY DEFINER` functions and the 6 RLS policies authorize from. A bare `prisma.*` call runs as `service_role`, which is `BYPASSRLS`, so it returns **every** user's rows with no error at all. This failure mode is silent by construction: broken authorization here produces empty or over-broad results, never an exception.
2. **Add an RPC by adding one entry to `src/rpc/http-map.ts`**, then `pnpm generate:api`. Argument names, types, defaults and return kinds are generated from the live catalog (`infra/postgres/extracted/`) — never hand-written, because a mistyped `numeric` or a missing `DEFAULT` fails silently. Routes, `packages/api-client` and `openapi.json` all derive from that one declaration, and a test fails if any committed generated file is stale.

`apps/api`'s `dev`/`start` scripts run `tsx --conditions=react-server`, not plain `tsx`. Don't drop that flag, and don't add a new entry point (a script, a worker) that imports `packages/api/src/cron/*` or `observability.ts`/`storage/r2.ts` without it. Those files carry `import 'server-only'` — a Next-bundler convention with no meaning under plain Node — and `server-only`'s real npm package throws unconditionally except under the `react-server` resolution condition, which only Next sets on its own. Without the flag every one of `apps/api`'s cron routes returns a generic `500` that looks identical to a real failure; this is exactly how Phase 3's twelve routes (of the thirteen jobs it had then; seven remain) stayed silently broken until Phase 9's smoke test caught it (`docs/api/phase-9-findings.md` §0.1).

Error codes are API: the bare `RAISE EXCEPTION` text is passed through verbatim in both `error` and `message`, because every client-side copy map in marketplace-app indexes on it. Never rewrite or prettify one.

### v2 contract-first endpoints and modules (S0.3)

New v2 endpoints are **contract-first** (decision R7), not `http-map.ts` entries: declare `defineEndpoint({ method, path, auth, input, output, errors })` in `packages/core-sdk/src/contracts/<module>.ts`, register it in that folder's `index.ts`, add its handler to `HANDLERS` in `apps/api/src/routes/v1/contracts.ts` (a missing one is a compile error), then `pnpm generate:api`. That emits `packages/api-client/src/contracts.generated.ts` (typed `client.contract('<module>.<name>', input)`) and the OpenAPI entries; a test fails if it is stale. The handler is a one-liner into `packages/api/src/modules/<module>/service.ts`, which runs inside `withUser` and takes `(tx, actor, input)`. Module layout and ownership: `docs/nov_30/master_plan.md` §4 and each module's `README.md`. The kernel (`PERMISSION_MATRIX`, `authorize`, `actor`, `DomainError`) is `packages/api/src/core/`; `domain/{permissions,authorize,actor,errors}.ts` are re-export shims until Stage 2. Known gap (still open after S1.6): `loadActor` cannot run under `withUser` (`authenticated` has no grant on `profiles`) — see `docs/nov_30/stage_0_status.md` S0.3 Open.

**Guardrails (S0.4).** `packages/api/eslint.config.mjs` makes importing `@Gezalink/database` inside `src/modules/**` an error (type-only imports and `*.db.test.ts` are exempt). `modules-permissions.test.ts` (scanner: `__tests__/permission-scan.ts`) requires every export of `modules/*/actions.ts` and every `HANDLERS` entry in `apps/api/src/routes/v1/contracts.ts` to reach `assertCan` / `assertCouldAct` / `authorize*` through the service it calls, or to carry `// permissions: n/a — <reason>`; a handler must delegate into a `modules/<m>` service. Write guard-trigger tests with `assertTransitionGuarded(tx, table, from, to, rowIn)` from `db-harness.ts` (needs the superuser `DATABASE_URL`).

### Portal deploys as a Node standalone container, not Cloudflare Workers or Vercel

Phase 7 of `docs/api/migration-to-rest-api.md` moved the portal off Cloudflare Workers: Workers cannot reach the self-hosted VPS Postgres without a Hyperdrive binding, which would have kept a Cloudflare dependency on the database path. `next.config.ts` sets `output: 'standalone'`; `apps/portal/Dockerfile` (built from the repo root) copies `.next/standalone` into a `node:22-alpine` image and runs `node apps/portal/server.js`. There is no `wrangler.jsonc`, `cron-entry.ts`, `vercel.json`, or `@opennextjs/cloudflare` dependency anymore — `apps/scheduler` → `apps/api` replaced the old Cron Triggers dispatch table.

### Media storage: Cloudflare R2, in two buckets

Phase 4 of the REST-API migration finished this and Phase 12 removed the leftovers: **Supabase Storage is no longer read
or written, and no Supabase code remains in the tree.** `packages/api/src/storage.ts` is the only entry point, and the thing to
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
`NEXT_PUBLIC_MEDIA_CDN_BASE` / `EXPO_PUBLIC_MEDIA_CDN_BASE`. With no base set it returns
the bare key, so a missing env var is a visibly broken image rather than a silent one.
Private-bucket keys (documents) never go through it: use `resolveStorageHref` in
`storage.ts`, which presigns them.

`docs/r2-migration-runbook.md` is the historical record;
`docs/api/phase-4-findings.md` is current where they disagree.

### Mobile app and the database

`marketplace-app` reaches Postgres only through `apps/api`'s hand-written SQL views and RPCs (`SECURITY DEFINER` functions, RLS policies) — see the `@Gezalink/api-server` section. `marketplace-app/db/` is a **chronological log of SQL run by hand against the shared project** — not Prisma migrations, not auto-applied by any build step. `marketplace-app/db/README.md` documents known drift: these files were later consolidated into a tracked Prisma migration (`packages/database/prisma/migrations/20260702120000_Gezalink_mobile_backend/`). As of 2026-08-09 the live database's migration history has been **baselined** — all 28 migrations in `packages/database/prisma/migrations` are recorded as applied in `_prisma_migrations` (via `prisma migrate resolve --applied`), so `prisma migrate deploy` is unblocked and now only runs *new* migrations. This baseline records history without re-running DDL, so the live schema and the migration files are assumed (not guaranteed) to match; if you author a new Prisma migration, confirm it against the live schema before deploying. When changing anything schema-related, check whether it needs to land in both the Prisma schema *and* a new dated SQL file in `marketplace-app/db/`, and update its `db/README.md` index. (`partner-app/db/` went with partner-app; its SQL is in git history and in the Prisma baseline.)

**The baseline is the v2 schema (S2.5, 2026-12-01).** `packages/database/prisma/migrations/00000000000000_baseline` is generated by `infra/scripts/generate-baseline.sh` from `infra/postgres/extracted/`, which `infra/scripts/extract-live-sql.sh --replica` took from a local replica with the v2 migrations applied. Every earlier migration, the old baseline (`00000000000000_baseline_v1`) and the three v2 migrations are in `migrations_archive/` (history, not a build path; its README says how S2.6 applies the three to production). A fresh database is `infra/postgres/ci/roles.sql` then `prisma migrate deploy` (`portal-ci.yml`, `api-ci.yml`, `lighthouse.yml`, on Postgres 17); it was checked object-for-object and privilege-for-privilege against the replica. Until S2.6 re-extracts production, `extracted/` describes the replica: `cron-jobs.txt`, `storage-*`, `auth-inventory.txt`, `table-rowcounts.txt` and `extensions.txt` are still production's, taken 2026-10-21. `verify-schema-drift.sh` and `accepted-drift.sql` were re-baselined on the new schema.

The paragraph below is the P2.6 history; production's `_prisma_migrations` still carries those rows.

**Migration history is baselined (P2.6, 2026-10-20) and production is migrated (P5.1, 2026-10-20).** `packages/database/prisma/migrations/00000000000000_baseline` is production's schema as of the extraction that existed then, generated by `infra/scripts/generate-baseline.sh`; the 80-odd older migrations moved to `migrations_archive/` (history, not a build path). A fresh database is `infra/postgres/ci/roles.sql` then `prisma migrate deploy` (CI does exactly this on Postgres 17: `portal-ci.yml` and `api-ci.yml`). The baseline was recorded with `prisma migrate resolve --applied`, and all 22 migrations from `20261019120000` to `20261023130000` were then applied with `migrate deploy`; `migrate status` is clean. The old pre-baseline rows stay in `_prisma_migrations` and show as "not found locally"; that is expected. The root `.env` still points at the Supabase database, so Prisma commands run from `packages/database` hit production: that is deliberate for `migrate deploy`, dangerous for anything else. 

**Production state (2026-10-20):** `infra/postgres/extracted/` was re-extracted after the deploy and now reflects the live catalog, including Phases 2–4 (the hand-appended blocks are gone). A pre-deploy dump is at `~/gezalink-prod-pre-phase5.dump` on the operator's machine (not in the repo). `20261023110000` dropped `system_configuration.company_commission_percentage` (value at the time: 20.00). `20261020100000` needed no manual cleanup (no offer had two agreements). Still open under P5.1: set `REDIS_URL`, `EMAIL_FROM`, `RESEND_API_KEY` on the portal host before it restarts, ship both mobile builds, and flip `workflow_guard_mode` to `enforce` per entity after 7 clean days of `infra/scripts/check-transition-violations.sh` (listing, then deal and payout, then agreement and code). Operating constants (offer timing, counter cap, reserve window, lease lead, budget band, variance tolerance) are `system_configuration` columns read via `getSystemSettings()` / SQL `_cfg(key)`, not code constants.

As of `2026-08-06-restrict-broker-owner-listing.sql`, brokers cannot self-list through `marketplace-app` (`broker_not_allowed`); the broker listing flow lived in `partner-app`, which is retired (S1.2), so the two brokers who used it sign in to `marketplace-app` with the same account; the SQL restriction itself is revisited with the v2 listing model (Stages 2–3). Tenants with `is_owner` still self-list in `marketplace-app`.

## Environment Variables

Required in `.env.local` for `apps/portal`:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | pgBouncer pooler URL (port 6543) |
| `DIRECT_URL` | Direct Postgres URL for migrations |
| `REDIS_URL` | Rate limiting, self-hosted Redis via `ioredis` (optional in dev; the **portal refuses to start in production without it** — `apps/portal/src/boot-env.ts` — because rate limiting and the staff login lockout run on it; `apps/api` still only warns) |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | **Only** the revocation deny-list now, which runs in Edge middleware and needs an HTTP store. Rate limiting moved to `REDIS_URL` in Phase 3 |
| `NEXT_PUBLIC_MEDIA_CDN_BASE` | R2 CDN host for **reads**; also added to `next/image` `remotePatterns` and the CSP |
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
revocation deny-list that makes `profiles.status` `suspended` / `deleted` take effect
immediately rather than at the next session-cache expiry. Absent in dev, the
middleware falls back to an authoritative database lookup; absent in production,
`markRevoked()` throws rather than silently degrading a security control.

`marketplace-app` uses the Expo-prefixed equivalents (`EXPO_PUBLIC_MEDIA_CDN_BASE`, …) in its own `.env` file. There is no Supabase configuration anywhere: the legacy-session bridge and its env vars were deleted 2026-10-19 (P1.5).

## Key Conventions

- **Server Actions return `ServerActionResult<T>`**, never throw to the client. Use `appError(code, message)` from `@Gezalink/api/errors`.
- **Rate limiting**: `enforceRatelimit(identifier)` from `@Gezalink/api` uses `REDIS_URL` and no-ops silently when it is unset (`apps/api` warns at boot in production; the portal exits). Staff login also has a per-account lockout (`login-lockout.ts`, 5 failures → 15 min), and the three staff roles (v2 `admin` / `moderator` / `finance`, i.e. v1 `super_admin` / `city_admin` / `city_finance`) can only get a session through the emailed-code step (`packages/auth/src/two-factor-policy.ts`, enforced in the `session.create.before` hook); there is no `REQUIRE_2FA` flag any more.
- **"Can a customer see and act on this listing" has one definition** (P5.6): SQL `listing_is_discoverable(status, deleted_at)` / `listing_accepts_offers(status, deleted_at)` (no `is_public` since S2.3; since S2.4 discoverable = `active` or `under_offer`, accepts offers = `active` only) and TypeScript `packages/api/src/listing-visibility.ts` (`LISTING_DISCOVERABLE`, `isListingDiscoverable`). Don't write `status = 'active' …` into a new query or view; a test fails if the TypeScript form reappears, and `listing-visibility.db.test.ts` pins SQL to TypeScript for every `ListingStatus`. `call_center_phone` / `call_center_working_hours` and per-role `is_active` are deliberate and documented (permanent name; availability, never authority).
- **Image optimization** in portal is locked to the R2 CDN host (`NEXT_PUBLIC_MEDIA_CDN_BASE`); adding other domains requires updating `next.config.ts`.
- **Workspace packages ship raw TypeScript** (no build step); `apps/portal` uses `transpilePackages` to compile them. Don't add a compile step to packages unless necessary.
- **Mobile and web don't share code.** `marketplace-app` can't import `@Gezalink/core-sdk` or `@Gezalink/api` (Next.js/Node-oriented). Pure helpers the app shares with the web side (phone normalization, media URLs, money, video validation, the renewal clock) live once in `packages/api-client/src/shared/`, exported from the package root; each app keeps thin wrappers in `src/lib/`. Phone normalization there is held byte-identical to `core-sdk` and SQL `_normalize_phone` by `packages/core-sdk/src/__fixtures__/msisdn.json`. Check the web side too when changing a business rule that applies to both.
