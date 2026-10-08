# Migration: Supabase → Custom REST API + self-hosted PostgreSQL on a VPS

**Status:** Phases 0–6 done (0–3 on 2026-09-28, 4–6 on 2026-09-29); Phase 7 done 2026-10-01 — all five deliverables verified in the working tree, one exit criterion (`next start` memory stable under sustained load) deferred to Phase 11's rehearsal (see [`phase-7-findings.md`](./phase-7-findings.md)); Phase 9 done and gate closed (2026-09-30, out of order — it has no dependency on Phase 7/8, see [`phase-9-findings.md`](./phase-9-findings.md)); Phase 10 infrastructure scaffolding done and locally verified (2026-09-30/10-01, also out of order — see [`phase-10-findings.md`](./phase-10-findings.md); not yet run against a real VPS); Phase 11 cutover **tooling** built and gated 2026-10-01 (`infra/scripts/{rehearse,cutover-runbook,rollback}-cutover.sh`, `verify-phase11.sh` — see [`phase-11-findings.md`](./phase-11-findings.md)); the rehearsal, the real T-0 run and a real rollback drill still need a real VPS/DNS/Supabase project and have NOT happened; Phase 8's service-layer swap for both mobile apps done 2026-10-01, one real defect found and fixed (a forged, unsigned session cookie in `partner-app`'s legacy-session migration — see [`phase-8-findings.md`](./phase-8-findings.md) §1), and that fix's server-side mechanism is now verified live end to end 2026-10-01 (same doc, §4 update); the remaining runtime exit criteria (a manual device pass, the device-side half of the session migration) still need a live `apps/api` + an actual device/simulator and have NOT happened
**Dependency pins added by Phase 2:** `better-auth@1.7.6` (exact), `bcryptjs@^3`
**Added by Phase 3:** `fastify@^5.2`, `@fastify/{cors,helmet,rate-limit}`, `ioredis@^5.4` — and `@upstash/ratelimit` + `@upstash/redis` **removed** from `packages/api` (§3.6)
**Author:** Umer Biya
**Created:** 2026-09-28
**Target stack:** Fastify (REST API) · Better Auth (identity) · self-hosted PostgreSQL **17** · Cloudflare R2 (media) · Docker Compose + Nginx (VPS)

> Phase 0 correction: the live server is PostgreSQL **17.6**, so 16 would be a major-version *downgrade* — unsupported by `pg_dump`/`pg_restore`. All infrastructure targets 17.

---

## 0. Executive summary

We are removing the Supabase *platform* (Auth/GoTrue, PostgREST, Storage, Realtime, Edge Functions) while keeping PostgreSQL as the database — now self-hosted on a VPS. Prisma already owns the portal's data access, so the portal's *data* path barely changes; what changes is **identity, storage, realtime, the mobile apps' entire data path, and the deploy target**.

The critical constraint discovered during review is that **the mobile apps' authorization lives in SQL, not in application code**:

> **These counts are superseded.** They count `CREATE` statements across SQL
> **files**, which re-create the same object repeatedly — overstating the live
> surface by up to 7×. Phase 0 measured the live database directly; the "live"
> column below is the real number. See
> [`phase-0-findings.md`](./phase-0-findings.md) §4.

| Supabase-coupled artifact | Counted in files | **Live** | Where |
|---|---|---|---|
| `auth.uid()` calls in SQL | 218 | 6 migration files + 107 function bodies | `packages/database/prisma/migrations/`, plus **six** hand-run SQL locations (findings §4.3) |
| `GRANT ... TO authenticated` | 413 | **43** table + 110 routine | same |
| `GRANT ... TO anon` | 74 | **32** table + 18 routine | same |
| `SECURITY DEFINER` functions | 270 | **107** (of 114 total) | same |
| `CREATE POLICY` (RLS) | 35 | **5** — on 55 RLS-enabled tables | same |
| `auth.users` reads | 16 (0 FKs) | 0 FKs confirmed | all `SELECT`, plus one `on_auth_user_created` trigger |
| Distinct RPCs called from mobile | 51 | **84** — see below | `marketplace-app/src/services/**`, `partner-app/src/services/**` |

> **The RPC count is superseded again, and by more than the others.** Phase 0's
> "49, all present live" and Appendix A's 51 both undercount: the real number is
> **84**, measured by Phase 3 from the call sites in both apps. Appendix A was
> assembled by grepping for `supabase.rpc('name')`, which finds every
> `marketplace-app` call and misses 35 in `partner-app`, because that app routes
> almost everything through its own `rpc<T>('name', args)` wrapper. The 35 are
> the whole broker workflow — deals, agreements, the calendar, the showing
> lifecycle, listings CRUD. Appendix A is corrected below; see
> [`phase-3-findings.md`](./phase-3-findings.md) §1.

Rewriting all of that into Fastify handlers before cutover would be a multi-month rewrite with an enormous regression surface across two production mobile apps. **So the plan does not do that.** Instead:

> **Core strategy — the `auth` compatibility shim.** Recreate the `auth` schema, the `anon`/`authenticated`/`service_role` database roles, and an `auth.uid()` that reads `current_setting('request.jwt.claims')`. The Fastify API sets that GUC per transaction from the Better Auth session. **All 107 SECURITY DEFINER functions, 5 RLS policies and 49 RPCs then keep working unchanged**, invoked through Prisma `$queryRaw` instead of PostgREST. RPCs get ported to native Prisma handlers *incrementally, after cutover*, one domain at a time, with no client-visible change.

This turns a rewrite into a transport swap. Cutover risk drops from "rewrite 49 authorization-critical functions" to "prove one GUC is set correctly".

Two Phase 0 corrections to that paragraph, both cheap to honour and expensive to miss:

- **Copy `auth.uid()`, don't paraphrase it.** The live definition is not the one above — it reads the legacy `request.jwt.claim.sub` GUC *first*, falling back to parsing `request.jwt.claims`. All four `auth.*` functions are in `infra/postgres/extracted/live-schema.sql`; lift them verbatim.
- **The shim is necessary but not sufficient.** Authorization rests on four legs, not one: the GUC, `service_role`'s `BYPASSRLS`, the 107 functions keeping their owner, and the three `mobile_*` views staying non-`security_invoker`. Break any leg and the database returns **empty results rather than errors** (findings §5).

A third correction, from Phase 1: **"keeping their owner" means the owner needs an RLS exemption of its own.** On Supabase that owner is `postgres`, a superuser, which bypasses row security unconditionally — and `contact_attempts` (`FORCE ROW LEVEL SECURITY`, zero policies) plus the three views depend on it. The self-hosted database introduces a fifth role, `gezalink_owner` (`NOLOGIN NOSUPERUSER BYPASSRLS`), that owns everything. Measured without it: 0 rows, no error. See [`phase-1-findings.md`](./phase-1-findings.md) §1.

**Phasing at a glance** (effort is rough engineering-days for one developer):

| Phase | Deliverable | Days | Blocks cutover? |
|---|---|---|---|
| 0 | Prep: inventory freeze, local Docker Postgres, schema-drift check — ✅ **done** | 3 | yes |
| 1 | Database independence: self-hosted PG, `auth` shim, extensions, data migration — ✅ **done** | 5 | yes |
| 2 | Identity: Better Auth, user + password-hash import, JWT claims, portal middleware — ✅ **done** | 8 | yes |
| 3 | The REST API: Fastify service, contract, RPC bridge, error mapping — ✅ **done** | 10 | yes |
| 4 | Storage: finish R2, replace Supabase Storage + `presign-video-upload` — ✅ **done** | 5 | yes |
| 5 | Realtime → SSE (6 subscriptions) — ✅ **done** | 3 | yes |
| 6 | Edge Functions → API routes (6 functions, not 5 — ✅ **done**) | 4 | yes |
| 7 | Portal off Cloudflare Workers → Node standalone container — ✅ **done** | 4 | yes |
| 8 | Mobile clients: swap the repo layer to REST (2 apps) — ✅ **service layer done** | 10 | yes |
| 9 | Scheduler: `pg_cron` + Cloudflare Cron Triggers → one scheduler | 2 | yes |
| 10 | VPS infra: Compose, Nginx, TLS, backups, monitoring | 5 | yes |
| 11 | Cutover rehearsal + production cutover | 4 | — |
| 12 | Post-cutover: delete Supabase deps, port RPCs to Prisma | ongoing | no |

**~63 engineering-days to cutover.** Phases 3–8 parallelize well across two developers (API vs. clients); phases 0–2 are strictly sequential.

### Locked decisions

| Area | Choice | Rationale |
|---|---|---|
| Framework | **Fastify + zod** | `packages/api` is ~110 plain async modules returning `ServerActionResult<T>`; Fastify wraps them via a thin adapter. NestJS would force a restructure into controllers/providers for no functional gain. |
| Auth | **Better Auth** (self-hosted, Prisma adapter) | Covers email/password, Google OAuth, phone/email OTP, sessions, reset. Can verify bcrypt hashes exported from `auth.users`, so **users keep their existing passwords**. Least security-critical code written by hand. |
| Storage | **Finish the Cloudflare R2 migration** | Already in flight (`docs/r2-migration-runbook.md`, `packages/api/src/storage/r2.ts`, `resolveMediaUrl` flips on one env var). Keeps CDN + keeps video bandwidth off the VPS. |
| Hosting | **Docker Compose + Nginx** | One reproducible compose file: `postgres`, `api`, `portal`, `nginx`, `redis`, `scheduler`. |
| Realtime | **SSE from the Fastify API** | Only 6 subscriptions exist, all of the shape "something changed, refetch". SSE needs no extra broker and survives Nginx cleanly. |
| Mobile apps | **In scope** | They talk to Supabase directly; they break the moment the project is deleted. |
| Portal runtime | **Node standalone container on the VPS** | Cloudflare Workers cannot reach VPS Postgres without Hyperdrive; keeping Workers would preserve a Cloudflare dependency for the database path. |

### Assumptions to confirm before starting

1. **Downtime window.** Plan assumes a ~2-hour maintenance window is acceptable for the final cutover. If zero-downtime is required, Phase 11 changes substantially (logical replication + dual-write), adding ~8 days.
2. **Mobile release lag.** Mobile clients cannot be force-updated instantly. The plan therefore **keeps the Supabase project alive read-only for 30 days** post-cutover and ships the mobile REST swap as a forced-update release. Confirm you can require an app update.
3. ~~**`db/`, `marketplace-app/db/`, `partner-app/db/` are the true source of SQL.**~~ **Disproved by Phase 0.** There are *six* hand-run SQL locations, and between them they still do not describe production: 18 live tables have no `CREATE TABLE` anywhere in the repository, and `prisma migrate deploy` cannot replay the history at all. **The live database is the only complete source of truth** — see [`phase-0-findings.md`](./phase-0-findings.md) §1. Phase 1 migrates from a dump.
4. **Single VPS to start.** Sizing below assumes one box. Postgres + portal + API + Nginx on one host means one blast radius; a second box for Postgres is a later, easy split.

---

## 1. Current-state inventory

Everything below was verified against the working tree on 2026-09-28 (branch `portal-audit-fixes`).

### 1.1 Portal (`apps/portal` + `packages/api`) — 46 source files touch Supabase

| Concern | Files | What it uses |
|---|---|---|
| Server session | `packages/api/src/auth.ts` | `@supabase/ssr` `createServerClient`, cookie get/set, `auth.getUser()`, `signOut()` |
| Service-role client | `packages/api/src/supabase-admin.ts` | `createClient(url, SERVICE_ROLE_KEY)` — the single admin client, imported widely |
| Route RBAC | `apps/portal/src/middleware.ts` | Decodes `sb-<ref>-auth-token` cookie (incl. chunked `.0/.1`), then one REST `fetch` for `profiles.role`/`assignment_status`. 30+ `ROUTE_RULES` prefixes. |
| Storage writes | `packages/api/src/agreements.ts`, `verifications.ts` (×2), `documents.ts`, `public/submit-media.ts`, `storage/mirror.ts` | `storage.from('media').upload(...)` |
| Storage reads/deletes | `storage.ts`, `media.ts`, `public/owner-media.ts`, `cron/media-reconcile.ts` | `.remove()`, `.list()`, `.createSignedUrl()`, `.download()` |
| Public URL construction | `packages/api/src/media-url.ts`, `apps/portal/components/listings/MediaUploader.tsx` | `NEXT_PUBLIC_SUPABASE_URL` + `/storage/v1/object/public/media/` fallback |
| Admin user management | `packages/api/src/brokers.ts` | `auth.admin.createUser`, `.inviteUserByEmail`, `.getUserById`, `.listUsers`, `.deleteUser` |
| Password change | `packages/api/src/account.ts`, `public/auth.ts` | `auth.updateUser({ password })` |
| Staff login + 2FA | `src/app/api/auth/login/route.ts`, `api/auth/verify-2fa/route.ts`, `[locale]/auth/verify-2fa/page.tsx` | `signInWithPassword`, `signInWithOtp`, `verifyOtp({ type: 'email' })` |
| OAuth + reset | `components/marketplace/auth-modal-host.tsx`, `[locale]/auth/callback/route.ts`, `forgot-password/page.tsx`, `reset-password/page.tsx` | `signInWithOAuth`, `exchangeCodeForSession`, `resetPasswordForEmail`, `updateUser` |
| Client session sync | `components/auth-sync-listener.tsx`, `components/layout/IdleTimeout.tsx`, `TopBar.tsx`, `Sidebar.tsx`, `marketplace/sign-out-button.tsx`, `profile-form.tsx` | `getSession()`, `onAuthStateChange()` |
| Realtime | `components/notifications/NotificationBell.tsx`, `components/leads/LeadsTable.tsx`, `components/finance/VerificationsTable.tsx` | `.channel().on('postgres_changes')` |
| Edge Function call | `packages/api/src/public/offers.ts` | `functions.invoke('notify-offer')` |

### 1.2 Mobile apps — 55 source files, entirely Supabase-native

Both apps have a **service/repo layer** already isolating Supabase (`marketplace-app/src/services/supabase/*.ts` — 13 repos; `partner-app/src/services/*.ts` — 14 services with a central `rpc.ts` wrapper). **This is the seam that makes Phase 8 tractable**: swap the implementations, keep every call site.

- **51 RPCs** (full list in Appendix A), e.g. `owner_create_listing`, `submit_offer`, `respond_offer_on_behalf`, `request_showing`, `confirm_showing`, `get_offer_thread`, `register_push_token`, `become_owner`.
- **5 direct table/view reads** relying on RLS: `mobile_listings`, `mobile_listing_media`, `mobile_sub_cities`, `user_favorites`, `saved_searches`.
- **Storage:** `partner-app/src/services/storage.ts` uploads via `storage.from(BUCKET).upload()` + `getPublicUrl()`; `marketplace-app/src/services/supabase/listings-repo.ts:115` uses `getPublicUrl`.
- **Realtime:** `marketplace-app/src/providers/notifications-provider.tsx:220`, `partner-app/src/app/notifications.tsx:46`, `partner-app/src/app/offer/[id].tsx:162`.
- **Edge Functions:** `presign-video-upload` (6 call sites), `notify-offer` (2).
- **Auth:** `marketplace-app/src/services/auth-service.ts` uses `signUp`, `signInWithPassword`, `signInWithOtp`, `verifyOtp`, `signInWithOAuth`, `exchangeCodeForSession`, `setSession`, `updateUser`; session persisted to `AsyncStorage` with foreground-gated `startAutoRefresh()`.

`partner-app/src/services/rpc.ts` maps ~50 server `RAISE` codes to user-facing copy. **The REST API must preserve those exact codes** or every mobile error message breaks. This is the single most easily-missed regression in the migration.

### 1.3 Supabase-platform infrastructure

| Artifact | Purpose | Replacement |
|---|---|---|
| `supabase/functions/send-sms-hook` | Auth "Send SMS" hook → Africa's Talking / SMS Ethiopia gateway for OTP | Better Auth `sendOTP` callback reusing the SMS providers already in `packages/api/src/notifications.ts` |
| `supabase/functions/presign-video-upload` | Signs video uploads | `POST /v1/media/video/presign` on Fastify (R2 presigner already exists in `storage/r2.ts`) |
| `supabase/functions/notify-offer` | Fan-out on new offer | Internal API call / job — logic already largely in `packages/api/src/notifications.ts` |
| `supabase/functions/index-listing-search` | DB webhook → search index on `listings` INSERT/UPDATE | Prisma middleware or an outbox table drained by the scheduler |
| `supabase/functions/mirror-listing-media` | Mirrors media to R2 | Already superseded by `packages/api/src/cron/mirror-to-r2.ts` — **delete** |
| `pg_net` (`net.http_post`) | Fires the watermark Edge Function on `listing_media` INSERT (`20260613000003_media_pipeline`) | Outbox table + scheduler poll (drops the extension) |
| `pg_cron` (**1 job**, not 5) | Only `showing-reminder-15min` exists in `cron.job`. It `POST`s to `geza-link-portal.vercel.app` — a **stale Vercel URL**; the portal is on Cloudflare Workers, so this has been firing into the void. The plan's other four jobs do not exist. | Fold into the Node scheduler. Retiring this one job also retires `pg_net` *and* `supabase_vault` — it is the only consumer of both. |
| ~~`pgcrypto`, `pg_trgm`~~ | **Neither is needed.** `pg_trgm` is not installed and no trigram index exists. `pgcrypto` and `uuid-ossp` are installed but unused — no live function calls `uuid_generate_v*`, `crypt`, `gen_salt`, `digest` or `hmac`, and the 50 columns defaulting to `gen_random_uuid()` are served by core PostgreSQL (built in since 13). | Drop all three. Created in the dev replica only for extension-list parity. |
| Cloudflare Cron Triggers | 10 schedules → 12 cron routes via `apps/portal/cron-entry.ts` | Node scheduler container hitting the API |

### 1.4 What already helps us

- **Prisma owns the portal's reads/writes** — 59 models, `packages/database/prisma/schema.prisma`. No data-layer rewrite for the portal.
- **`resolveMediaUrl` is host-portable** by design (`packages/api/src/media-url.ts`) — storage cutover is an env change.
- **`storage/r2.ts` is written and feature-complete** (S3 client + presigner, `isR2Enabled()` config flag).
- **`@aws-sdk/client-s3` is already a dependency** of both `packages/api` and `apps/portal`.
- **No FK from `public.profiles` to `auth.users`** — it was deliberately moved out to `supabase_only.sql`. Identity can be re-pointed without touching 59 models.
- **Mobile repo/service layers already abstract Supabase.**

---

## 2. Target architecture

```
                         Internet
                            │
                   ┌────────▼────────┐
                   │  Nginx (TLS)    │  certbot; HTTP/2; rate-limit zones
                   └───┬─────────┬───┘
            gezalink.com│         │api.gezalink.com
                   ┌────▼────┐ ┌──▼──────────────┐
                   │ portal  │ │  api (Fastify)  │
                   │ Next 16 │ │  :4000          │
                   │ node    │ │  ├ /v1/auth/*   │ Better Auth
                   │ :3000   │ │  ├ /v1/*        │ REST (mobile + portal)
                   └────┬────┘ │  ├ /v1/events   │ SSE
                        │      │  └ /internal/*  │ cron/scheduler only
                        │      └──┬──────────────┘
                        │         │
              Prisma ───┴────┬────┘─── Prisma (+ $queryRaw RPC bridge)
                             │
                      ┌──────▼──────┐   ┌──────────┐   ┌───────────────┐
                      │ postgres 17 │   │  redis   │   │ scheduler     │
                      │ auth schema │   │ ratelimit│   │ node-cron →   │
                      │ shim + RLS  │   │ sessions │   │ /internal/*   │
                      └─────────────┘   └──────────┘   └───────────────┘
                             │
                  ┌──────────▼──────────┐          ┌──────────────────┐
                  │ Cloudflare R2        │◄─────────│ Expo apps        │
                  │ + CDN custom domain  │ presigned│ marketplace /    │
                  └─────────────────────┘  PUT     │ partner          │
                                                    └──────────────────┘
```

Two HTTP surfaces, one database:

- **`portal`** keeps calling `packages/api` **in-process** via Server Actions. It does *not* go over HTTP to the API. This preserves the existing architecture, avoids doubling latency, and means Phase 3 touches only the code the mobile apps need.
- **`api`** is the REST surface for the two Expo apps, plus SSE for everyone, plus `/internal/*` for the scheduler.
- Both import `@Gezalink/api` and `@Gezalink/database` from the pnpm workspace, so business logic stays in exactly one place.

> **Consequence worth stating plainly:** the portal and the API share a process-local Prisma client but not a process. Any invariant enforced only in a Server Action (not in `packages/api` or the DB) is invisible to the mobile REST path. Phase 3 audits for this; the `auth` shim mitigates it because the SQL functions carry their own checks.

### 2.1 New workspace layout

As built by Phase 3. Three deviations from the original sketch are marked; each is
explained where it appears.

```
apps/
  portal/              — unchanged surface; loses @supabase/* and Cloudflare adapter
  api/                 — Fastify service (@Gezalink/api-server)
    openapi.json               — GENERATED from the registry (95 operations)
    scripts/
      generate-signatures.ts   — live catalog  → src/rpc/signatures.generated.ts
      generate-client.ts       — registry      → packages/api-client/src/generated.ts
      generate-openapi.ts      — registry      → openapi.json
    src/
      index.ts                 — listen + graceful shutdown (drains on SIGTERM)
      server.ts                — bootstrap, plugins, the identity hook
      context.ts               — per-request identity from bearer or cookie
      env.ts                   — boot-time validation; fatal in production
      errors.ts                — RAISE codes → HTTP, passed through verbatim
      rpc/
        http-map.ts            — HAND-AUTHORED: method, path, auth, app  (84 entries)
        signatures.generated.ts— GENERATED: arg names, types, defaults, returns
        registry.ts            — the two halves merged, validated at module load
        bind.ts                — request → NAMED args + Postgres casts
      routes/
        v1/
          rpc-routes.ts        — all 84 routes from one handler + the registry
          direct-reads.ts      — the 5 table/view reads (11 routes)
        internal/index.ts      — 13 cron jobs + the job_outbox drain
      __tests__/               — registry parity · error contract · claim isolation
                                 · direct-read scoping · binding · route surface
                                 · generated-file freshness       (248 tests)
  scheduler/           — Phase 9 ✅: node-cron → POST /internal/{cron/*,jobs/drain}
    src/
      schedule.ts             — the job → cron-expression table (source of truth;
                                 tested against apps/api's CRON_JOBS for parity)
      dispatch.ts             — one fetch, per target, with a timeout
      env.ts                  — SCHEDULER_API_BASE_URL + CRON_SECRET, fatal if unset
      index.ts                — wires node-cron to dispatch(); no DB/Next deps
packages/
  api/                — unchanged public surface; + rpc-core.ts, redis.ts
  auth/               — the Better Auth factory (Phase 2)
  database/           — + auth-shim migration, + Better Auth models
  core-sdk/           — + shared REST DTOs (see Phase 8)
  api-client/         — typed client for both Expo apps; src/generated.ts is
                        GENERATED, src/index.ts is hand-written
infra/
  docker-compose.selfhost.yml  scripts/verify-phase{1,2,3}.sh
  nginx/  postgres/  backup/
```

**Deviation 1 — no `apps/api/src/auth/`.** The Better Auth instance lives in
`packages/api/src/auth-server.ts` and is *mounted* here, not constructed. Phase 2 had
to move it there (phase-2-findings §2) so the portal could reach identity in-process;
a second instance would mean two JWKS caches, two rate-limit counters and two copies
of the `session.create` hook writing to one sessions table.

**Deviation 2 — one route file, not thirteen.** The sketch lists a module per domain.
Every RPC route differs *only* in its registry entry, so `rpc-routes.ts` generates all
84 from a single handler. Thirteen hand-written files would be 84 chances to forget
the identity check, the casts, or the error envelope; a loop cannot forget any of them,
and adding an RPC is one entry in `http-map.ts`.

**Deviation 3 — no zod return schemas, and no `openapi.ts`.** §3.7's first exit
criterion is byte-identical payloads, and these functions build their own JSON in
`jsonb_build_object`. Validating responses through a schema is not byte-identical, and
a schema one nullable field out of date deletes fields from a working response. So
arguments are fully validated (they are untrusted input) and payloads are passed
through untouched. The OpenAPI document is therefore generated from the *registry*
rather than from response schemas, and it says plainly which parts are not
schematised.

`packages/api-client` is the load-bearing piece for Phase 8: both Expo apps import one
generated, typed client instead of hand-writing fetch calls. It must be
dependency-free (no Next.js, no Node built-ins) so React Native can consume it — the
same constraint `core-sdk` already respects, verified by a `tsconfig.rn.json` that
drops `@types/node` and uses React Native's resolution mode.

Its `call()` returns **exactly** `supabase.rpc()`'s shape —
`{ data, error: { message } }` with the bare RAISE code in `message` — so Phase 8 is a
swap of implementations rather than a rewrite of 27 files' worth of
`MESSAGES[error.message]` lookups. That is what the plan means by the service layer
being "the seam that makes Phase 8 tractable".

---

## 3. Phase 0 — Preparation (3 days) — ✅ **DONE (2026-09-28)**

> **Findings: [`phase-0-findings.md`](./phase-0-findings.md).** Read it before
> starting Phase 1 — Phase 0 invalidated one of this plan's load-bearing
> assumptions, and several of the inventory numbers in §0 above.
>
> **The headline:** the repository cannot rebuild the production database. 18
> live tables have no `CREATE TABLE` in any file here, the migration history is
> order-broken (`prisma migrate deploy` dies 9 migrations into 54), and 102 of
> the 114 live functions were applied by hand and never entered Prisma's
> history. **The live database is the only complete source of truth**, so
> Phase 1 migrates from a dump rather than by replaying migrations.
>
> **Gate status: OPEN.** One pre-existing defect blocked it — a user-facing
> production bug where `recently_viewed` is queried by three Server Actions and
> did not exist — and it was fixed against the live database on 2026-09-28
> (findings §6).

**Goal:** know exactly what we are migrating, and have a local replica to build against.

**What was built**

| Artifact | Purpose |
|---|---|
| `infra/scripts/extract-live-sql.sh` | Live database → `infra/postgres/extracted/`. Re-runnable and deterministic; commit the diff. |
| `infra/postgres/extracted/` | The extracted SQL surface, committed. See [its README](../../infra/postgres/extracted/README.md). |
| `infra/docker-compose.dev.yml` | PostgreSQL 17 + Redis local stack |
| `infra/postgres/Dockerfile` | `postgres:17` + `pg_cron` + the `pg_net` shim |
| `infra/postgres/init/` | Roles (`00-roles.sql`) and extension parity (`01-extensions.sql`) |
| `infra/scripts/build-dev-replica.sh` | Extracted schema → local replica |
| `infra/scripts/verify-schema-drift.sh` | The gate. Exit 0 = open. |
| `infra/scripts/export-auth-users.sh` | Identity rows for the Phase 2 import — writes **outside** the repo |

```bash
set -a && . apps/portal/.env && set +a
infra/scripts/extract-live-sql.sh
docker compose -f infra/docker-compose.dev.yml up -d
infra/scripts/build-dev-replica.sh
infra/scripts/verify-schema-drift.sh
```

### 0.1 Freeze and verify the schema — done, with a changed conclusion

The original step — dump live, rebuild from migration files, diff the two —
**cannot be completed, and the attempt is what produced the finding.** Rebuild
from files fails at `20260613000004_notification_retry_fields`, which `ALTER`s
a table nothing before it creates. See findings §1.

What replaces it: `verify-schema-drift.sh` asks three separable questions —
does the replica match live (object for object), does live match
`prisma/schema.prisma`, and is the recorded migration history consistent.

Two corrections to the commands as written above in earlier drafts:

- **Prisma 7 removed `--from-url`.** Use `--from-config-datasource` with
  `--to-schema` (the datasource comes from `prisma.config.ts`, which reads
  `DIRECT_URL`), plus `--exit-code` so a diff is detectable in a script.
- **A PostgreSQL 16 client cannot dump the live server**, which runs 17.6.
  Run `pg_dump` from a `postgres:17` container, or use catalog queries via
  `psql`, which is version-tolerant.

**Result: 35 statements of drift**, every one itemised in findings §2. One is a
genuine missing table; the rest are foreign-key naming, four missing
`ON UPDATE CASCADE`s, two column defaults, and one index sort order.

### 0.2 Extract the complete SQL surface — done

`infra/postgres/extracted/` is committed: full schema dump, 114 function
definitions, policies, 73 table + 342 routine grants, views, triggers, 227
indexes, extensions, cron jobs, storage inventory, per-table row counts.

Two changes from the sketch in earlier drafts. The `awk` range over `pg_dump`
output mangles function bodies (it terminates on the first `$$;`, which appears
inside quoted bodies) — `pg_get_functiondef()` round-trips exactly instead. And
the extraction is ordered deterministically so re-running it produces a
byte-identical file unless the database actually changed.

### 0.3 Inventory the auth users — done, minus the part that leaks

**Gate PASSED: all 22 password hashes are bcrypt `$2a$` cost 10.** No Argon2,
no scrypt, no MFA factors. Better Auth verifies these directly, so users keep
their existing passwords and Phase 2 does not grow.

Also: 23 users, 20 email identities, 1 Google, 2 phone, no user with more than
one identity, and **zero orphans in both directions** between `auth.users` and
`public.profiles`.

> **The row-level export does not go in `infra/postgres/extracted/`.** The
> original step committed 22 bcrypt hashes plus every user's email and phone
> number to git, where a hash cannot be recalled from the clones, forks and CI
> caches that have seen it — and these hashes stay valid after the migration
> precisely because Better Auth reuses them. `export-auth-users.sh` writes
> outside the repository, `0600`, and refuses any path under it.
> `auth-inventory.txt` carries the aggregates, which is all the gate needs.

Run the row export at **cutover**, not now: a Phase 0 copy is stale by Phase 11,
and any password changed in between would silently revert.

### 0.4 Local development replica — done, built from the dump

Three corrections to the compose sketch, each found by the thing failing:

- **`postgres:17`, not 16.** Live is 17.6; 17 → 16 is a major-version
  downgrade that `pg_dump`/`pg_restore` does not support.
- **`shared_preload_libraries=pg_cron` on a stock image stops Postgres from
  booting** — the image does not ship `pg_cron`. It is needed regardless
  (`20260613000002` runs `CREATE EXTENSION pg_cron`), so `infra/postgres/Dockerfile`
  installs it. `pg_net` is Supabase's own C extension and is not packaged at
  all; `infra/postgres/pg_net_shim/` stands in for it, recording requests to a
  queue table instead of sending them. **Development only** — it is a preview
  of the Phase 6 outbox, and swallowing HTTP silently is correct in a replica
  and wrong anywhere else.
- **Host port 55432**, leaving a local Postgres or the Supabase CLI stack alone.

The replica is built by restoring `extracted/live-schema.sql`, applying the
extracted grants, and baselining the migration history — verified at 59 tables,
3 views, 114 functions, 107 `SECURITY DEFINER`, 55 RLS tables, 5 policies,
matching live exactly.

On the pgBouncer note: `packages/database` throws if `DATABASE_URL` uses port
5432 in production. That guard encodes the Supabase-specific convention
"6543 = pooler" and must be revisited in Phase 1, since it will become our own
convention — the dev replica already violates it harmlessly by being dev.

### 0.5 Exit criteria

- [x] `prisma migrate diff` against live is **explained line by line** (findings §2)
- [x] `infra/postgres/extracted/` committed, with README and extraction date
- [x] Password-hash algorithm confirmed bcrypt (22/22 `$2a$` cost 10)
- [x] Local Compose stack boots
- [x] ~~`prisma migrate deploy` succeeds against it~~ → **replaced**: impossible
      (findings §1). The replica is built from the live dump and verified
      object-for-object instead.
- [x] Storage object count + total bytes recorded — 35 objects, 5,292,954 bytes,
      one bucket (`media`, public, 5 MB limit)
- [x] **Blocking fix applied 2026-09-28:** `recently_viewed` created on live
      (findings §2.1/§6), taking drift from 35 statements to 29. The second
      item originally listed here — a "duplicate" `_prisma_migrations` row —
      turned out to be Prisma's normal failure-recovery pattern and was
      correctly left alone (findings §3). `verify-schema-drift.sh` sections A
      and C are clean; B reports the 29 accepted statements.

### 0.6 What Phase 1 inherits

The correction that matters most is not in the schema — it is in where
authorization lives. **55 tables have RLS enabled and only 5 policies exist**,
so the other 50 are default-deny. Access works through 107 `SECURITY DEFINER`
functions running as their owner, `service_role`'s `BYPASSRLS`, and three
`mobile_*` views that are not `security_invoker` and so read their base tables
with the owner's privileges.

Break any one of those four and the database **returns empty results instead of
errors**. Nothing raises; anonymous listing search just goes blank. That, not
"the SQL does not run", is this migration's real failure mode.
`verify-schema-drift.sh` asserts all four. See findings §5.

---

## 4. Phase 1 — Database independence (5 days) — ✅ **DONE (2026-09-28)**

> **Findings: [`phase-1-findings.md`](./phase-1-findings.md).**
>
> **The headline:** the plan below was missing a role. It creates `anon`,
> `authenticated`, `service_role` and `gezalink_app`, and never says who *owns*
> the 114 functions and 61 tables. On Supabase the owner is `postgres`, a
> **superuser**, and superusers bypass row security unconditionally — which
> `contact_attempts` (`FORCE ROW LEVEL SECURITY`, zero policies) and the three
> non-`security_invoker` `mobile_*` views quietly depend on. Measured: an owner
> without that exemption reads **0 rows and raises nothing**. A fifth role,
> `gezalink_owner` (`NOLOGIN NOSUPERUSER BYPASSRLS`), owns everything.
>
> Three steps below describe work that does not exist: there is no `pg_net`
> trigger to rewrite (§1.4), there are no sequences to `setval` (§1.6), and
> `prisma migrate deploy` from zero was already known impossible (§1.8). See
> findings §2.
>
> **Gate status: OPEN.** A stock `postgres:17` with **one extension**
> (`plpgsql`) carries the live SQL surface and serves both the anonymous and
> authenticated request paths.

**Goal:** a self-hosted PostgreSQL that the *existing* SQL runs on unchanged.

**What was built**

| Artifact | Purpose |
|---|---|
| `infra/docker-compose.selfhost.yml` | Stock `postgres:17`, port 55433 — the target, and the assertion that no Supabase extension is needed |
| `infra/postgres/selfhost/00-roles.sql` | Five roles, including `gezalink_owner` |
| `infra/postgres/selfhost/10-transform.sql` | **The entire delta from production** — four deletions, two additions |
| `infra/postgres/selfhost/20-grants.sql` | Grants for what the transform created |
| `infra/postgres/selfhost/90-phase2-auth-users-view.sql` | The Phase 2 `auth.users` swap; written now, applied then |
| `infra/scripts/provision-selfhost-db.sh` | restore → transform → grants |
| `infra/scripts/migrate-data.sh` | The Phase 11 cutover data load |
| `infra/scripts/verify-phase1.sh` | The gate. Exit 0 = open |

```bash
docker compose -f infra/docker-compose.selfhost.yml up -d
infra/scripts/provision-selfhost-db.sh
infra/scripts/verify-phase1.sh
```

### 1.0 How it is built — dump, transform, grants

The steps below were written expecting to *assemble* the self-hosted schema by
replaying `extracted/functions.sql`, `policies.sql` and `grants.sql` as one new
Prisma migration (§1.5). Phase 0 ruled that out: the repository cannot rebuild
this database, so the only trustworthy starting point is the live dump and the
only trustworthy edit is a small, enumerated diff against it.

```
extracted/live-schema.sql   restored verbatim, under SET ROLE gezalink_owner
        ↓
selfhost/10-transform.sql   the whole delta, and the review surface
        ↓
extracted/grants-*.sql      417 grants, + selfhost/20-grants.sql for the new objects
```

No generated copy of the schema is committed. `provision-selfhost-db.sh` counts
public objects before and after the transform and aborts unless the only change
is `+1 table` — because `DROP SCHEMA storage CASCADE` is the kind of statement
that is safe until it isn't.

### 1.1 Roles — and the one the plan was missing

Four roles were planned. Five exist. `infra/postgres/selfhost/00-roles.sql`:

| Role | | Why |
|---|---|---|
| `anon`, `authenticated` | `NOLOGIN NOINHERIT` | 417 extracted grants and all 6 policies name them |
| `service_role` | `+ BYPASSRLS` | the portal's admin client reads all 57 RLS-enabled tables |
| **`gezalink_owner`** | `NOLOGIN NOSUPERUSER BYPASSRLS` | **owns every object.** See below |
| `gezalink_app` | `LOGIN NOINHERIT`, member of the first three | the application's only login identity — Supabase's `authenticator` |

`gezalink_owner` is the correction. `BYPASSRLS` rather than `SUPERUSER` because
that is the single property that is load-bearing: `SUPERUSER` would also hand
all 107 `SECURITY DEFINER` functions the ability to read `pg_authid`, write
files and disable triggers, on a database reachable from two public mobile
apps. The migration is an opportunity to drop that.

> **Inherited by Phases 3 and 7.** `gezalink_app` is `NOINHERIT`, so a fresh
> connection can read nothing. Phase 3's request context must issue
> `SET LOCAL ROLE anon|authenticated|service_role` in the same transaction as
> `SET LOCAL request.jwt.claims` — claims without the role give you a matching
> `auth.uid()` and a `current_user` that cannot read the table. Phase 7's
> in-process Prisma client must `SET ROLE service_role`; that is what replaces
> the Supabase service key.

The `auth` schema needs no authoring at all. `auth.uid()`, `auth.jwt()`,
`auth.role()` and `auth.email()` arrive through the dump untouched, which is
the point: the paraphrase in earlier drafts of this plan dropped the legacy
`request.jwt.claim.sub` GUC that the real `auth.uid()` reads *first*, and
returned `'{}'::jsonb` from `auth.jwt()` where the real one returns `NULL`.
Section D of the gate asserts both, so a future simplification fails loudly.

### 1.2 `auth.users` — projection now, view in Phase 2

Three `SECURITY DEFINER` functions read `auth.users` on paths the mobile apps
depend on: `adopt_guest_activity()` (phone, email), `become_owner()`
(`raw_user_meta_data ->> 'full_name' | 'name' | 'phone'`, email) and
`get_broker_context()` (email). So it has to resolve at every point between
here and cutover — and `public.ba_user` does not exist until Better Auth's
models land.

Phase 1 lands the column list as a **table**;
`selfhost/90-phase2-auth-users-view.sql` is the `DROP TABLE` + `CREATE VIEW`
swap, written and reviewed now so the two column lists cannot drift. Two fixes
to the view as originally drafted:

- `u."emailVerified"` is a **boolean** in Better Auth and was mapped straight
  onto `email_confirmed_at`, a `timestamptz`.
- `become_owner()` reads `raw_user_meta_data ->> 'phone'`, not
  `'phone_number'`. All four keys are emitted.

And the thing to check before running it: Better Auth's default id is a text
cuid. Every `profile_id`/`tenant_id`/`owner_id` in 59 Prisma models is a uuid
that must keep matching what `auth.uid()` returns, so Phase 2 must configure
uuid generation and import the 23 existing users under their existing ids. If
`ba_user.id` is not a uuid string, the view's cast throws inside a
`SECURITY DEFINER` function.

**The `on_auth_user_created` trigger is dropped.** It cannot exist on a view,
and profile creation belongs in the signup transaction (§2.4). `handle_new_user()`
itself is kept, orphaned — dropping it would take the function count to 113 and
break parity for nothing. Phase 12 cleanup.

### 1.3 Extensions — one

```
plpgsql
```

That is the whole list. Not installed, and verified absent by the gate:
`pg_net`, `pg_cron`, `supabase_vault`, `pgcrypto`, `uuid-ossp`, `pg_trgm`,
`pg_stat_statements`. The 59 columns defaulting to `gen_random_uuid()` are
served by core PostgreSQL, which has had that function built in since 13.

The development replica (`docker-compose.dev.yml`) keeps `pg_cron` and the
`pg_net` shim because it mirrors *live*. The two compose files are both wanted:
dev is what Phases 2–8 develop against, selfhost is the target.

### 1.4 `job_outbox` — and the trigger that was never there

The `net.http_post()` trigger on `listing_media` this step set out to rewrite
**does not exist on the live database.** Neither does the `watermark_retry_15m`
cron job. Both come from `20260613000003_media_pipeline`, recorded as applied
but never run — the same defect class as the `recently_viewed` bug, and one of
Phase 0 §1's four proofs that replaying migration files would *create* objects
production does not have.

`pg_net`'s only real consumer is the single live cron job,
`showing-reminder-15min`, which POSTs to `geza-link-portal.vercel.app` — an
address the portal left when it moved to Cloudflare Workers. Phase 9
reimplements it in the Node scheduler, and retiring it retires `pg_net`,
`pg_cron` and `supabase_vault` together.

`public.job_outbox` is created anyway, because Phase 6 (`index-listing-search`)
and Phase 9 need somewhere durable to put work. RLS on, no policy,
`service_role` only. It is not a rewrite of anything that exists today.

### 1.5 ~~Replay the SQL surface~~ → see 1.0

Superseded. The self-hosted schema is not assembled from the extracted slices;
it is the live dump plus `selfhost/10-transform.sql`. The slices are still what
the gate measures against, and `grants-*.sql` is still applied from them —
`live-schema.sql` is dumped `--no-acl`, so every privilege any role has comes
from those files.

### 1.6 Data migration

`infra/scripts/migrate-data.sh` — this is the Phase 11 cutover script, so
rehearse it at least twice.

```bash
set -a && . apps/portal/.env && set +a
DATA_DUMP_DIR=~/gezalink-rehearsal infra/scripts/migrate-data.sh
```

It dumps `--data-only --schema=public` from `DIRECT_URL` (never the pooler —
`pg_dump` needs a real session), restores with `--disable-triggers
--exit-on-error`, and verifies **every table against live**, not against the
Phase 0 snapshot. Four things it does that the snippet in earlier drafts did
not:

- **Writes outside the repository**, and refuses any path under it. A dump of
  this database is every lead, phone number and offer in the business.
- **Refuses a target that already has rows** — a half-loaded database makes the
  row-count check compare against rows the script itself duplicated.
- **`--exit-on-error` on the restore.** The default is best-effort: skip 400
  rows, exit 0.
- **`--disable-triggers` only on `pg_restore`.** On `pg_dump` it is inert for a
  custom-format archive; it only affects plain-text output.

There are **no sequences to advance**. Every primary key in all 60 tables is a
uuid; `job_outbox_id_seq` is the only sequence in the database and it is new.
Both scripts assert this rather than assume it.

### 1.7 The pooler guard — kept, message rewritten

Done, in `packages/database/src/client.ts`. "6543 = pooler, 5432 = direct"
started as Supabase's convention and the VPS keeps it deliberately, so that a
connection string carried over from the old stack cannot silently change which
side of the pooler it lands on. What must survive the migration is
`?pgbouncer=true`: Prisma uses named prepared statements, and under
transaction-mode pooling a later statement can arrive on a backend that never
saw the prepare — which surfaces as intermittent
`prepared statement "s0" does not exist` under load, not at startup.

### 1.8 Exit criteria

- [x] New PG boots; no `pg_net`, no `supabase_vault`, no `pg_cron` — **one extension, `plpgsql`**
- [x] `anon`/`authenticated`/`service_role` exist; all grants replayed — 462 table privileges, 342 routine grants
- [x] All functions and policies created without error — 114 functions **signature for signature**, 107 `SECURITY DEFINER`, 6 policies, 57 RLS tables, 3 views
- [x] `SET request.jwt.claims='{"sub":"<uuid>",…}'; SELECT auth.uid();` returns that uuid — and the legacy `request.jwt.claim.sub` path too
- [x] **Smoke test against a real RPC** — widened: `get_my_listings()` for two different users, anonymous `mobile_listings` reads, and `create_contact_attempt()` writing into a `FORCE RLS` table
- [x] **Every object owned by a `BYPASSRLS`, non-superuser role** *(added — findings §1)*
- [x] **Breaking one leg of authorization closes the gate** *(added)* — removing `BYPASSRLS` fails 4 checks in sections B and E
- [ ] Row counts match; ~~sequences advanced~~ — tooling done, load not run; there are no sequences (§1.6)
- [x] ~~`prisma migrate deploy` clean from zero on an empty DB~~ → **replaced**: impossible (Phase 0 §1). Object-for-object parity against `infra/postgres/extracted/` plus the functional probes stand in its place.

### 1.9 What Phase 2 inherits

**`auth.users` is a table and must become a view.**
`selfhost/90-phase2-auth-users-view.sql` is written; apply it in the same
migration that creates `ba_user`, and configure Better Auth to generate uuids
first (§1.2).

**`gezalink_app` grants nothing on connect.** `SET LOCAL ROLE` per request,
`SET ROLE service_role` for the portal (§1.1).

**`schema.prisma` is still not aligned to production.** Phase 0 §6 proposed
doing it here; it is a datamodel change with no bearing on whether the database
works, and the 29 accepted statements stay baselined and gated. Until it
happens, **do not run `prisma migrate dev` against this database** — it would
silently drop six foreign keys production has and Prisma does not model.

---

## 5. Phase 2 — Identity: Better Auth (8 days) — ✅ **DONE (2026-09-28)**

> **Findings: [`phase-2-findings.md`](./phase-2-findings.md).**
>
> **The headline:** §2.5's audit instruction is wrong about its own subject. It
> says every `createClient()` caller "wants either `getServerSession()` or prisma
> directly". Ten of the fourteen want neither — they are `supabase.rpc()` calls
> into `SECURITY DEFINER` functions that authorize via `auth.uid()`, and the only
> reason a session-bound client was used is that it forwarded the JWT. The moment
> Supabase stops issuing cookies, `auth.uid()` returns NULL and all ten start
> refusing writes or returning empty reads. **Phase 3.2's RPC bridge therefore
> ships here**, as `packages/api/src/rpc.ts`, or Phase 2 cannot be deployed at all.
>
> Three more things the plan below is missing. **The instance cannot live in
> `apps/api`** (Phase 3's deliverable, and §2 needs the portal to reach identity
> in-process) — `packages/auth` exports a factory, `packages/api/src/auth-server.ts`
> constructs it. **`sendAuthEmail` does not exist and neither does anything like
> it**: GoTrue sent every auth email, `notifications.ts` has no email channel, and
> nothing in this repository had ever sent one — so `packages/api/src/email.ts` is
> new, and a missing `EMAIL_FROM` in production means nobody can complete staff 2FA.
> And **`authErrorCode()` would have reported every failed sign-in as
> "your password is too weak"**, because Better Auth's wording for a bad credential
> is "Invalid email or password" and the existing matcher fell through to a
> `includes('password')` catch-all.
>
> **Gate status: OPEN.** `auth.users` is a view over `ba_user`, and the three
> `SECURITY DEFINER` functions the mobile apps depend on read it without being
> able to tell the difference — measured, not assumed.

**Goal:** Supabase Auth is gone; every user keeps their password, their phone, and their Google link.

**What was built**

| Artifact | Purpose |
|---|---|
| `packages/auth/` | **NEW.** Better Auth factory, browser client, bcrypt→scrypt verifier, admin ops, Edge-safe session-cookie reader, revocation deny-list. No dependency on `@Gezalink/api` — transports are injected, which is what keeps the two acyclic |
| `packages/api/src/auth-server.ts` | The one constructed instance; Phase 3 mounts `auth.handler` from it |
| `packages/api/src/auth.ts` | Rewritten; **identical exported surface**, so 97 call sites did not change |
| `packages/api/src/rpc.ts` | Phase 3.2's bridge, landed early — see the headline above |
| `packages/api/src/sms.ts` · `email.ts` | §6.1 pulled forward; and the four auth emails GoTrue used to own |
| `…/migrations/20260928120000_better_auth_identity/` | 5 tables + ownership/RLS/grants + the `auth.users` table→view swap, with in-migration assertions and a triple guard around `DROP TABLE auth.users` |
| `apps/portal/lib/route-rules.ts` | `ROUTE_RULES` extracted so §2.8's per-role test is possible — 43 tests |
| `scripts/migrate-auth-users.ts` | The cutover import. Dry-run by default, idempotent, gated on reconciliation |
| `infra/scripts/verify-phase2.sh` | The gate. Exit 0 = open |

```bash
psql "$SELFHOST_URL" -f packages/database/prisma/migrations/20260928120000_better_auth_identity/migration.sql
infra/scripts/verify-phase2.sh
```

### 2.1 What must be preserved

| Flow | Used by | Supabase API today |
|---|---|---|
| Email/phone + password | staff portal, marketplace-app | `signInWithPassword` |
| Phone OTP (Ethiopian SMS) | marketplace-app signup/login, staff | `signInWithOtp({ phone })` + `send-sms-hook` |
| Email OTP as staff **2FA** | portal `api/auth/verify-2fa` | `signInWithOtp({ email })` → `verifyOtp({ type:'email' })` |
| Google OAuth | portal `auth-modal-host`, marketplace-app | `signInWithOAuth` + `exchangeCodeForSession` |
| Password reset | portal forgot/reset pages | `resetPasswordForEmail` + `updateUser` |
| Admin-created users | `packages/api/src/brokers.ts` | `auth.admin.createUser` / `inviteUserByEmail` / `listUsers` / `deleteUser` |
| Session in RN | marketplace-app | `AsyncStorage` + foreground `startAutoRefresh` |

`Profile.id` **is** the `auth.users` UUID and 59 models hang off it. **Non-negotiable: Better Auth user IDs must equal the existing UUIDs.** Configure Better Auth to use UUID ids and import with explicit ids — do not let it generate new ones.

### 2.2 Better Auth setup

`apps/api/src/auth/index.ts`:

```ts
import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { phoneNumber, emailOTP, bearer, jwt } from 'better-auth/plugins';
import { prisma } from '@Gezalink/database';
// The Ethiopian SMS providers already exist in packages/api/src/notifications.ts,
// but as PRIVATE helpers (_smsViaAfricasTalking, _smsViaSmsEthiopia) reachable only
// through dispatchNotification(). Phase 6 must extract them into an exported
// sendSms(phone, text) — see 6.1 — before this import is valid.
import { sendSms } from '@Gezalink/api/notifications';

export const auth = betterAuth({
  database: prismaAdapter(prisma, { provider: 'postgresql' }),
  // Model names prefixed so Better Auth's tables never collide with the 59
  // domain models. Mirror these in schema.prisma.
  user:    { modelName: 'ba_user',    additionalFields: { phoneNumber: { type: 'string', required: false } } },
  session: { modelName: 'ba_session' },
  account: { modelName: 'ba_account' },
  advanced: { database: { generateId: () => crypto.randomUUID() } },

  emailAndPassword: {
    enabled: true,
    // Supabase stored bcrypt. Verify legacy hashes on first login and
    // transparently rehash — no forced reset for any existing user.
    password: {
      verify: async ({ hash, password }) => verifyLegacyOrCurrent(hash, password),
      hash:   async (password) => hashCurrent(password),
    },
  },

  socialProviders: {
    google: {
      clientId:     process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
    },
  },

  plugins: [
    // Phone OTP via the Ethiopian gateways already implemented in
    // packages/api/src/notifications.ts (Africa's Talking / SMS Ethiopia).
    // This is what replaces supabase/functions/send-sms-hook entirely.
    phoneNumber({
      sendOTP: async ({ phoneNumber, code }) => {
        await sendSms(phoneNumber, `Your Gezalink code is ${code}`);
      },
    }),
    // Staff 2FA second factor (portal api/auth/verify-2fa).
    emailOTP({ sendVerificationOTP: async ({ email, otp }) => sendAuthEmail(email, otp) }),
    bearer(),   // mobile: Authorization: Bearer <token>
    jwt({       // signed JWT whose `sub` feeds request.jwt.claims → auth.uid()
      jwt: { definePayload: ({ user }) => ({ sub: user.id, role: 'authenticated', email: user.email }) },
    }),
  ],

  trustedOrigins: [process.env.PORTAL_ORIGIN!, 'gezalink://'],
});
```

Two session transports, deliberately:

- **Portal (browser):** `HttpOnly; Secure; SameSite=Lax` session cookie. Same-site with Nginx routing both origins under one apex domain.
- **Mobile:** bearer access token (short TTL) + refresh token in `expo-secure-store` — **an upgrade over today**, where the Supabase session sits in plain `AsyncStorage`.

> **Flag:** Better Auth is a younger dependency than GoTrue. Pin an exact version, vendor the schema into our own Prisma migration (do not rely on its CLI push in production), and keep the `verifyLegacyOrCurrent` seam — it is also the escape hatch if we ever need to move off Better Auth.

> **Four corrections to the snippet above** (findings §2, §4). Pinned to `1.7.6`.
>
> - **It is a factory, not an instance, and it is not in `apps/api`.** That app is
>   Phase 3's deliverable, and §2 requires the portal to reach identity in-process.
>   `packages/auth` exports `createGezalinkAuth(transports)`;
>   `packages/api/src/auth-server.ts` constructs the singleton. Injecting the
>   transports is also what keeps `packages/auth` and `packages/api` acyclic.
> - **Drop `user.additionalFields.phoneNumber`.** The `phoneNumber` plugin already
>   owns `phoneNumber` *and* `phoneNumberVerified` on the user model; declaring it
>   again collides. Add `lastSignInAt` instead — three orphan-reuse checks in
>   `users.ts`/`brokers.ts` depend on Supabase's `last_sign_in_at`.
> - **`generateId: 'uuid'`**, the adapter's own mode, rather than a custom
>   `crypto.randomUUID`. Same effect, but the column type and the generator cannot
>   drift — and this is the line the `auth.users` view's `u.id::uuid` cast depends on.
> - **`sendAuthEmail` does not exist.** GoTrue sent every auth email and
>   `notifications.ts` has no email channel, so `packages/api/src/email.ts` is new
>   (findings §4). Also add `session.cookieCache` + `session.additionalFields`
>   (`portalRole`, `assignmentStatus`) — they are what makes §2.6's zero-network
>   middleware possible — and `emailOTP({ storeOTP: 'hashed' })`.
>
> The generated field set is authoritative: run `@better-auth/cli generate` against
> the configured instance and transcribe, rather than hand-writing the models.

### 2.3 User import

`scripts/migrate-auth-users.ts`:

```ts
// For each auth.users row (the CSV from `infra/scripts/export-auth-users.sh`,
// which writes OUTSIDE the repo — never commit hashes; re-export at cutover,
// since a Phase 0 copy is stale by Phase 11):
//   1. INSERT ba_user { id: <SAME UUID>, email, phoneNumber, name, emailVerified, createdAt }
//   2. INSERT ba_account { userId, providerId: 'credential', password: <bcrypt hash verbatim> }
//   3. For each auth.identities row with provider='google':
//      INSERT ba_account { userId, providerId: 'google', accountId: provider_id }
// Idempotent: upsert on id. Dry-run mode prints a diff and writes nothing.
```

Then reconcile — this is where silent breakage hides:

```sql
-- Every profile must have an identity, or that user can never log in again.
SELECT p.id, p.email, p.phone_number, p.role
FROM public.profiles p LEFT JOIN public.ba_user u ON u.id = p.id
WHERE u.id IS NULL AND p.deleted_at IS NULL;

-- Every imported user should have a profile (the reverse orphan).
SELECT u.id, u.email FROM public.ba_user u
LEFT JOIN public.profiles p ON p.id = u.id WHERE p.id IS NULL;

-- Password-less users (OAuth-only / invited-never-set) — expected, but count them
-- so the number is known rather than discovered from a support ticket.
SELECT count(*) FROM public.ba_user u
WHERE NOT EXISTS (SELECT 1 FROM public.ba_account a
                  WHERE a."userId" = u.id AND a."providerId"='credential');
```

**Gate:** zero rows from the first query. A `super_admin` who cannot log in after cutover is an outage.

> **Built as `scripts/migrate-auth-users.ts`** — dry-run by default, `--apply` to
> commit, idempotent, and it exits non-zero on that gate. Four things the sketch
> above does not account for (findings §11):
>
> - **Two of the 23 users have no email at all.** `ba_user.email` is NOT NULL and
>   UNIQUE, so the import must synthesise one — through the *same*
>   `phoneTempEmail()` the `phoneNumber` plugin's `signUpOnVerification` uses, or
>   that user's next phone login creates a duplicate it can never merge back.
> - **The CSV needs a real parser.** `raw_user_meta_data` is JSON, so a `split(',')`
>   silently mangles any row whose metadata contains a comma.
> - **It cannot use `@Gezalink/database`.** That client is generated for Cloudflare
>   Workers and its wasm query compiler will not load under Node. Build a standard
>   `PrismaClient` — and set `options: '-c role=service_role'` on the pool, because
>   `gezalink_app` is `NOINHERIT` and reads nothing without it.
> - **Refuse a non-bcrypt hash up front.** A user whose hash the verifier cannot
>   check is a user who cannot log in, and cutover is the wrong time to find out.

### 2.4 Replace profile creation

The `on_auth_user_created` trigger is gone (1.2). Add a Better Auth `databaseHooks.user.create.after` that creates the `Profile` row in the same transaction — reusing the `role`/`is_owner` defaults from `handle_new_user()`. The self-healing paths in `become_owner` remain as a safety net; they now read the `auth.users` view.

### 2.5 Rewrite `packages/api/src/auth.ts`

Keep the **exported surface identical** so ~40 call sites don't change:

```ts
// packages/api/src/auth.ts — same exports, no Supabase
export async function getServerSession(): Promise<{ data: { user: AuthUser | null }, error: Error | null }>
export async function signOut(): Promise<void>
// `createClient()` is removed — it leaked the Supabase client type. Audit its
// callers first; each one wants either getServerSession() or prisma directly.
```

Preserve the existing `DYNAMIC_SERVER_USAGE` rethrow and the graceful "missing env → unauthenticated" fallback. Both are load-bearing for Next's static analysis.

> **The audit instruction above is wrong, and this is Phase 2's headline finding**
> (findings §1). Of `createClient()`'s 14 call sites, **ten** are `supabase.rpc()`
> calls into `SECURITY DEFINER` functions that authorize internally via
> `auth.uid()` — `submit_offer`, `respond_offer`, `withdraw_offer`,
> `report_fall_through`, `get_my_offers`, `get_offer_thread`, `get_offer_contact`,
> `get_public_offer_counts`, and the two `*_on_behalf` variants. They want neither
> `getServerSession()` nor "prisma directly"; they want **Phase 3.2's RPC bridge**,
> and they cannot wait for it — without a JWT, `auth.uid()` is NULL and all ten
> silently refuse or return empty. `packages/api/src/rpc.ts` therefore ships in
> Phase 2. The eleventh caller is a `functions.invoke()` (Phase 6) and moves to the
> service-role client, which is all it ever needed.

### 2.6 Rewrite the portal middleware

`apps/portal/src/middleware.ts` keeps its structure — `next-intl` composition, `splitLocale`, all 30+ `ROUTE_RULES`, `PORTAL_ROLES`, the `revoked` hard block — and changes only how identity is read:

- **Delete** `readSupabaseCookie` / `extractUserIdFromCookie` (chunked `sb-<ref>-auth-token` handling).
- **Add** verification of the Better Auth session cookie. Critically: **verify the JWT signature in middleware**, don't just decode it. The current code decodes without verification and relies on the follow-up service-role lookup for truth; a signed-token check is strictly stronger and still zero-network (Ed25519/HS256 verify against a secret from env).
- **Replace** the service-role REST `fetch` for `profiles.role` with a call to the API's `GET /internal/session/context`, **or** better: put `role` and `assignment_status` in the JWT payload and drop the network hop entirely. Roles change rarely; a 5-minute token TTL bounds staleness, and role-changing actions (`role-assignment.ts`, block/revoke) already exist as a natural place to force session invalidation.

> **Decide explicitly:** claims-in-JWT removes a per-request round trip from every `/admin/*` view but makes a demotion take up to one token TTL to bite. Given `assignment_status='revoked'` is a *security* block, recommend: claims in JWT for `role`, plus a Redis `revoked:<userId>` deny-list checked in middleware (one Redis GET, ~0.2ms) so revocation is immediate. `assertActiveAssignment()` at the action layer stays as defence in depth.

> **Done as recommended** (findings §6), via Better Auth's **cookie cache** rather
> than a JWT: a signed (HMAC-SHA256) copy of `{ session, user }` carrying
> `portalRole`/`assignmentStatus`, verified from the shared secret with no JWKS
> fetch. Two fail-closed paths are the part worth reviewing, because both would
> otherwise fail *open*:
>
> - **cookie present, cache expired** is neither "signed out" (that bounces a working
>   admin to login every 5 minutes) nor "allowed". It escalates to
>   `GET /api/auth/session-context` — which authenticates the *visitor*, so unlike
>   the Supabase lookup it replaces there is no service key on this path at all.
> - **Redis unreachable** returns `'unknown'`, never `'allowed'`, and escalates to
>   the same lookup. A Redis outage must not become a revocation bypass.
>
> `syncSessionClaims()` is called by `updateUserRole()` and block/unblock so a
> demotion's window starts at the change rather than at the user's next sign-in
> (which would have been up to 7 days, not 5 minutes — the session, not the token,
> is what carries the role).

### 2.7 Rewrite the auth UI routes

| File | Change |
|---|---|
| `src/app/api/auth/login/route.ts` | `signInWithPassword`/`signInWithOtp` → `auth.api.signInEmail` / `sendPhoneOTP` |
| `src/app/api/auth/verify-2fa/route.ts` | `verifyOtp({type:'email'})` → `auth.api.verifyEmailOTP` |
| `src/app/[locale]/auth/callback/route.ts` | `exchangeCodeForSession` → Better Auth OAuth callback handler |
| `src/app/[locale]/auth/forgot-password/page.tsx` | `resetPasswordForEmail` → `auth.api.forgetPassword` |
| `src/app/[locale]/auth/reset-password/page.tsx` | `updateUser({password})` → `auth.api.resetPassword`; drop `onAuthStateChange` |
| `src/app/[locale]/auth/setup/page.tsx`, `verify-2fa/page.tsx` | `getSession()` → `authClient.useSession()` |
| `components/auth-sync-listener.tsx` | `onAuthStateChange` → Better Auth client session subscription |
| `components/layout/IdleTimeout.tsx`, `TopBar.tsx`, `Sidebar.tsx` | session reads → `authClient.useSession()` |
| `components/marketplace/auth-modal-host.tsx` | `signInWithOAuth` → `authClient.signIn.social({provider:'google'})` |
| `components/marketplace/sign-out-button.tsx`, `profile-form.tsx` | `signOut` / `updateUser` → Better Auth client |
| `packages/api/src/account.ts`, `public/auth.ts` | `auth.updateUser({password})` → `auth.api.changePassword` |
| `packages/api/src/brokers.ts` | `auth.admin.*` (5 calls) → `auth.api.createUser` + our own invite email via `notifications.ts` |

`packages/api/src/public/auth.ts` has 6 distinct Supabase auth calls including `shouldCreateUser:false` guards — preserve that semantic (OTP to a non-existent account must *not* create one) or the login form becomes a silent signup form.

> **`shouldCreateUser: false` has no per-call equivalent** (findings §8). Better
> Auth's `emailOTP`/`phoneNumber` plugins take one instance-wide `disableSignUp`,
> and it must stay `false` because registration legitimately creates accounts
> through the same plugins. The guard moves to the four call sites that need it, as
> an explicit existence check before any OTP is sent: `startPasswordReset()`,
> `verifyResetOtp()`, `/api/auth/verify-2fa`, and a **new** `/api/auth/resend-2fa`
> route — the verify-2fa page's Resend button cannot call the auth client directly,
> because in the browser that would expose an endpoint that creates an account for
> any address typed into it.
>
> **The table above is missing four files**, all of which do the same work:
> `packages/api/src/users.ts` (**9** `auth.admin.*` calls, more than `brokers.ts`),
> `public/broker.ts` (creates the only user in the codebase with no email at all),
> `session-security.ts`, and `broker-applications.ts` (a dead
> `createServiceClient()` with zero call sites — deleted). All 16 admin calls now go
> through `@Gezalink/auth/admin`, which also fixes a latent bug: `listUsers()` is
> paginated at 50, so three duplicate-email checks were searching page one.
>
> **Two client-side traps** (findings §1, §8). `authErrorCode()` in
> `public/auth-core.ts` matched Supabase's "Invalid login credentials" and then fell
> through to a `includes('password')` catch-all — Better Auth says "Invalid email or
> password", so **every failed sign-in would have been reported as "your password is
> too weak"**. And installing `emailOTP` registers `/forget-password/email-otp`,
> which turns the client's `forgetPassword` into a namespace object rather than a
> callable; the link-based flow is `requestPasswordReset`.
>
> **`reset-password/page.tsx` changes mechanism, not just API.** Supabase put a live
> *session* in the URL fragment and this page polled `getSession()` behind a 1.5s
> `setTimeout` waiting for it to be parsed. Better Auth puts a single-use *token* in
> the query string, so the race, the timeout and the `onAuthStateChange` listener all
> go away — and a leaked recovery link now hands over one password reset rather than
> a live session.
>
> **One file the table does not list breaks silently:**
> `components/notifications/NotificationBell.tsx`. Its Supabase Realtime subscription
> is authorized by the user's JWT, so removing that JWT leaves it subscribed and
> delivering nothing, with no error. Phase 5 replaces it; Phase 2 adds an interim
> 60-second poll so the bell does not quietly freeze (findings §9).

### 2.8 Exit criteria

- [x] Every non-deleted `profiles` row has a `ba_user` row with the **same UUID** — structurally verified both directions, and the gate *closes* on a missing identity; the real data load has not run
- [x] An existing user logs in with their **pre-migration password** (bcrypt verified, then rehashed) — 8 tests, incl. the rehash scoped to the exact legacy hash and a failed rehash still returning `true`
- [~] Google sign-in resolves to the **existing** account, not a duplicate — implemented and import-verified (`ba_account { providerId:'google', accountId:<provider uid> }`); **not exercised against Google**
- [~] Phone OTP delivers through SMS Ethiopia / Africa's Talking — wired; **no credentials in this environment**
- [~] Staff email-OTP 2FA works end to end — wired; **no credentials**. Dev no-op logs the code
- [x] Password reset works end to end — and the mechanism changed (fragment session → query token)
- [x] `assignment_status='revoked'` blocks `/admin/*` **immediately** (Redis deny-list)
- [x] All 30+ `ROUTE_RULES` verified per role — **43 tests**, plus 8 ordering cases and a no-non-staff-role sweep
- [x] `brokers.ts` can still create and invite a broker — with a real invite flow, so an unaccepted invite leaves an account that cannot be signed into
- [x] *(added)* `auth.users` is a VIEW and the three `SECURITY DEFINER` readers still work **through** it — gate section D
- [x] *(added)* the Better Auth tables are default-deny and owned by a `BYPASSRLS`, non-superuser role — gate section B, the Phase 1 finding applied to five new tables

**The three `[~]` rows are the only exit criteria a gate script cannot assert.**
Run each once against real credentials before cutover.

### 2.9 What Phase 3 inherits

**The RPC bridge already exists, for one process.** `packages/api/src/rpc.ts` is
§3.2's portal-side half. Reuse it rather than writing a second one, and extend it
with §3.3's typed registry. It already knows three things a fresh implementation
would have to rediscover: the per-argument casts PostgREST used to infer, the
set-returning case (`SELECT * FROM fn(...)`), and that Prisma's `P2010` puts the
`RAISE` text inside the *message* rather than in `meta` (§3.4's regression, found
early — see findings §1).

**`SET ROLE` bites scripts too, not just services.** phase-1-findings §1 warned
Phases 3 and 7. `scripts/migrate-auth-users.ts` failed its first run with
"permission denied for schema public". Set it as a **connection startup
parameter** (`options: '-c role=service_role'`), not on the `connect` event, so
nothing can race a query ahead of it.

**The edge Prisma client cannot run under Node at all** — its wasm query compiler
will not load, which also means `prisma/seed.ts` is currently broken outside a
bundler. CLI scripts must build a standard `PrismaClient`. Phase 7 is the natural
place to revisit whether the edge client is still the right default.

> **Phase 3 could not wait for Phase 7 on this.** `apps/api` is a Node process that
> imports the singleton, so the service booted, answered `/health`, and failed every
> database request with `Unknown file extension ".wasm"`. `packages/database/src/client.ts`
> now picks the client at runtime: the edge import stays static (the Workers bundler
> has to see it), and the Node client loads through `createRequire`. Findings §7.
>
> The same file also turned out to hide a second problem: `gezalink_app` is
> `NOINHERIT` with **zero** direct grants, so ordinary Prisma model access — every
> Server Action, every cron runner — could not read a single table. §2.9's own advice
> about `SET ROLE` as a *startup parameter* is the fix, applied to the pool rather
> than just to scripts. Findings §2, risk 14.

**Any new code path that changes `profiles.role` or `assignment_status` must call
`syncSessionClaims()` or `markRevoked()`**, or the middleware will not see it until
the session is recreated. `profiles` stays the source of truth.

**`auth.users` is read-only now.** Nothing inserts into it — but Phase 6 rewrites
Edge Functions, and `send-sms-hook` is the one most likely to try.

---

## 6. Phase 3 — The Fastify REST API (10 days) — ✅ **DONE (2026-09-28)**

**Goal:** one HTTP surface the Expo apps can use, with the ~~51~~ **84** RPCs reachable from day one.

> **Read [`phase-3-findings.md`](./phase-3-findings.md) before relying on anything
> below.** Six things came out differently, and three of them change what a later
> phase has to do:
>
> - **§1 — it is 84 RPCs, not 51.** Appendix A missed the entire `partner-app`
>   broker workflow. Phase 8's scope was sized against the wrong number.
> - **§2 — `gezalink_app` could not read a single table.** `NOINHERIT` plus zero
>   direct grants means every connection must switch role; only the RPC bridge did.
>   Fixed with a connection startup parameter, and it constrains Phase 7.
> - **§4 — two cron jobs shared advisory lock 2009** and fired on the same trigger,
>   so one silently skipped every run. A live bug, fixed in the portal too.
> - **§5 — arguments must be bound by name, not position.** The plan's §3.2 snippet
>   was right and the first implementation here was not; positional binding cannot
>   express an omitted argument, which broke the most common guest request.
> - **§3 — three client error codes are raised by no live function**, so §3.7's
>   "every `MESSAGES` key is producible" is unsatisfiable as written.
> - **§6 — what this phase deliberately did not close**, including the revocation
>   deny-list, which has no self-hosted replacement and is now Phase 7's problem.

### 3.1 Bootstrap

`apps/api/src/server.ts`:

```ts
import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { auth } from './auth';
import { registerV1 } from './routes/v1';

export function build() {
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? 'info' },   // pino, matches packages/api/src/logger.ts
    trustProxy: true,                                      // behind Nginx
    bodyLimit: 2 * 1024 * 1024,
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.register(helmet);
  app.register(cors, { origin: [process.env.PORTAL_ORIGIN!, 'gezalink://'], credentials: true });
  app.register(rateLimit, { redis, max: 300, timeWindow: '1 minute' });

  // Better Auth owns /v1/auth/*
  app.route({ method: ['GET','POST'], url: '/v1/auth/*', handler: async (req, reply) => {
    const res = await auth.handler(toWebRequest(req));
    reply.code(res.status); res.headers.forEach((v,k)=>reply.header(k,v));
    return reply.send(res.body ? await res.text() : null);
  }});

  app.register(registerV1, { prefix: '/v1' });
  app.get('/health', () => ({ ok: true }));
  return app;
}
```

### 3.2 Request context and the RPC bridge

> **Half of this exists already.** Phase 2 had to build the portal-side bridge —
> ten `supabase.rpc()` calls would otherwise have started returning empty results
> the moment Supabase stopped issuing cookies. See `packages/api/src/rpc.ts` and
> [`phase-2-findings.md`](./phase-2-findings.md) §1 before writing this; it already
> handles the per-argument type casts PostgREST used to infer from the catalog, the
> set-returning-function case, and §3.4's error-message unwrapping.


**The single most important file in the migration.** It is what lets 51 authorization-critical SQL functions keep working.

`apps/api/src/rpc/bridge.ts`:

```ts
import { prisma } from '@Gezalink/database';
import { Prisma } from '@prisma/client';

/**
 * Executes `fn` inside a transaction that impersonates the caller exactly the
 * way PostgREST did: `request.jwt.claims` is set so auth.uid() resolves, and the
 * session role is switched to `authenticated` (or `anon`) so every RLS policy
 * and every GRANT applies unchanged.
 *
 * SET LOCAL is transaction-scoped, so nothing leaks to the next request even
 * though the connection is pooled. Do NOT replace SET LOCAL with SET.
 */
export async function withUser<T>(
  userId: string | null,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const claims = JSON.stringify(
      userId ? { sub: userId, role: 'authenticated' } : { role: 'anon' },
    );
    // Parameterised: never interpolate claims into SQL text.
    await tx.$executeRaw`SELECT set_config('request.jwt.claims', ${claims}, true)`;
    await tx.$executeRawUnsafe(`SET LOCAL ROLE ${userId ? 'authenticated' : 'anon'}`);
    return fn(tx);
  });
}

/** Calls a SECURITY DEFINER RPC by name with named args, as the caller. */
export async function callRpc<T>(
  userId: string | null,
  fn: string,           // MUST come from the registry allow-list, never from user input
  args: Record<string, unknown> = {},
): Promise<T> {
  assertRegistered(fn);
  const keys = Object.keys(args);
  const placeholders = keys.map((k, i) => `${quoteIdent(k)} => $${i + 1}`).join(', ');
  const sql = `SELECT public.${quoteIdent(fn)}(${placeholders}) AS result`;
  return withUser(userId, async (tx) => {
    const rows = await tx.$queryRawUnsafe<{ result: T }[]>(sql, ...keys.map((k) => args[k]));
    return rows[0]?.result as T;
  });
}
```

> **Security note, stated plainly:** `callRpc` builds SQL text from `fn` and arg *names*. Both must come from the static registry (`rpc/registry.ts`) — never from the request body. Arg *values* are always bound parameters. A lint rule should forbid calling `callRpc` with a non-literal `fn`.

`SET LOCAL ROLE` interacts with pgBouncer: **transaction pooling mode is required and correct** (each transaction gets a clean session), but `SET` without `LOCAL` would poison the pool. Phase 10 must also set `server_reset_query_always = 0` with transaction mode, and Phase 3's test suite must include a concurrency test proving no claim bleed between simultaneous requests for different users.

### 3.3 The RPC registry

`apps/api/src/rpc/registry.ts` declares each of the 51 RPCs once — name, zod arg schema, zod return schema, HTTP method + path, auth requirement:

```ts
export const RPCS = {
  owner_create_listing: {
    method: 'POST', path: '/v1/owner/listings', auth: 'required',
    args: z.object({ p_title: z.string().min(3), p_price: z.number().positive(), /* … */ }),
    returns: z.object({ id: z.string().uuid() }),
  },
  get_my_listings: { method: 'GET', path: '/v1/owner/listings', auth: 'required',
    args: z.object({}), returns: z.array(ListingSummary) },
  // … 49 more
} as const;
```

Routes are then generated from the registry, and `packages/api-client` + the OpenAPI doc are generated from the same source. **One declaration, three consumers** — this is what keeps the mobile client in sync as RPCs are later ported to Prisma.

### 3.4 Error contract — the easily-missed regression

`partner-app/src/services/rpc.ts` maps ~50 `RAISE` codes (`not_broker`, `slot_taken`, `code_mismatch`, `counter_limit_reached`, `offer_too_low`, `code_already_consumed`, …) to user-facing copy. **Preserve the codes verbatim.**

```ts
// apps/api/src/errors.ts
// Postgres RAISE with a bare code lands in err.message. Pass it through
// untouched in `code` so both Expo apps' existing message maps keep matching.
export function toHttpError(err: unknown) {
  if (isPgRaise(err)) {
    return { status: statusForCode(err.code) /* 403/404/409/422 */,
             body: { error: err.code, message: err.code } };
  }
  if (err instanceof AppError) {                      // packages/api/src/errors.ts
    return { status: statusForAppError(err), body: { error: err.code, message: err.message } };
  }
  return { status: 500, body: { error: 'internal_error', message: 'Something went wrong.' } };
}
```

Response envelope mirrors `ServerActionResult<T>` so `packages/api` functions adapt with no reshaping, and `partner-app`'s `Result<T>` type is unchanged:

```
200 → { "data": <T>, "error": null }
4xx → { "data": null, "error": "<code>" }
```

**Write a contract test that asserts every key in `partner-app`'s `MESSAGES` map is still producible by the API.** Without it, a silently renamed code turns a helpful message into a raw string in production.

### 3.5 Route surface

Grouped by the existing repo/service boundaries (Appendix A maps each RPC to its route):

```
/v1/auth/*             Better Auth
/v1/listings           search, detail, media          (public + authed)
/v1/geography          list_cities, mobile_sub_cities
/v1/favorites          user_favorites CRUD
/v1/saved-searches     saved_searches CRUD
/v1/owner/*            19 owner_* RPCs + become_owner
/v1/broker/*           get_broker_context/status, broker_* video RPCs
/v1/offers/*           submit/respond/withdraw (+ _on_behalf), threads, counts
/v1/showings/*         request/confirm/cancel, appointments
/v1/boost/*            options, request, my requests
/v1/notifications/*    list, read, read-all, delete, push token
/v1/profile/*          avatar, partner profile, preferences
/v1/media/*            presign (image + video), delete, order, primary
/v1/reports/*          report_listing, report_fall_through
/v1/events             SSE (Phase 5)
/internal/cron/*       scheduler only, x-cron-secret
/internal/jobs/drain   job_outbox drain
```

### 3.6 Rate limiting

`enforceRatelimit()` (`packages/api/src/ratelimit.ts`) uses Upstash REST and no-ops without env vars. Swap to the **self-hosted Redis** in Compose via `ioredis` + `@fastify/rate-limit`, keeping the same exported signature and the same silent-no-op-in-dev behaviour. Drop `@upstash/*` from `packages/api`.

### 3.7 Exit criteria

Asserted by `infra/scripts/verify-phase3.sh`. Unlike Phases 1 and 2, most of these
live in the test suite — the gate's job is to run it **with a database attached** and
then check what a test cannot. That distinction matters: turbo strips env vars it is
not told about, so without `DATABASE_URL` in `turbo.json`'s test task the integration
suites skip themselves and 19 tests that never ran look like a pass. The gate asserts
the skip count is zero.

- [x] All ~~51~~ **84** RPCs reachable over REST — gate section E, counted from the
      mobile apps' source rather than a list, which is what made Appendix A wrong.
      Payloads are byte-identical **by construction**: there is no response schema
      and no re-serialisation, so what Postgres built is what goes out. *Recorded
      PostgREST fixtures were not diffed* — the Supabase project's PostgREST is
      still up, so that comparison is possible and is the one thing here better done
      as part of the Phase 11 rehearsal against production data than against an
      empty replica.
- [x] The 5 direct table/view reads have REST equivalents, still RLS-scoped — 11
      routes; `direct-reads.test.ts` proves the scoping with two users' fixtures
      rather than inferring it from an empty result
- [x] **Concurrency test:** 200 parallel requests for 50 different users show zero
      `auth.uid()` cross-talk — `claim-isolation.test.ts`, against a real pooled
      connection. Also asserts a guest never gets a fabricated `sub`, that
      interleaved `anon`/`authenticated` calls do not contaminate each other, and
      that nothing is left on the connection afterwards.
- [~] Every `partner-app` `MESSAGES` key is producible; contract test green — **53 of
      56 are.** Three (`blocked_by_admin`, `profile_not_found`, `slot_not_available`)
      are raised by no live function and were not producible through PostgREST
      either. The test pins them as dead rather than faking a path. Findings §3.
      *(The criterion also undercounts: `marketplace-app` has five more maps, so it
      is 56 codes across six files, not ~50 in one.)*
- [x] `anon` paths work unauthenticated and see only what RLS allows — gate section D
      (guest reads 200, user-scoped reads 401) plus the grant and policy assertions
      in section B
- [x] OpenAPI doc generated; `packages/api-client` builds and type-checks under
      React Native's TS config — `apps/api/openapi.json` (95 operations),
      `tsconfig.rn.json` with no `@types/node` and React Native's resolution mode.
      A `generated-freshness` test re-runs every generator and fails if the
      committed output differs.
- [ ] p95 latency for `get_my_listings` within 20% of the Supabase baseline — **not
      done, and not doable yet.** The baseline has to be measured against production
      data, and the local replica has no data load (Phase 1's §1.6 has not been run
      against it). Carried to Phase 11, where it belongs: Appendix B already lists
      "Load — p95 within 20% of the pre-cutover Supabase baseline" as a Phase 11 row.

**Two criteria the plan did not ask for**, both added because the phase's own
failures suggested them:

- [x] An unregistered function is not reachable by naming it — 30 internal and
      admin-only functions live in the same schema and Supabase granted `EXECUTE` on
      all of them to `anon`. `registry.test.ts` asserts a sample is refused.
- [x] `/internal/*` is fail-closed — refuses everything when `CRON_SECRET` is unset,
      compares in constant time, and rejects `GET` on a mutating route.

### 3.8 What Phase 4 inherits

**The video-presign RPCs are routed but the storage behind them is not finished.**
`owner_request_video_upload` and `broker_request_video_upload` are live at
`/v1/{owner,broker}/listings/:id/video/presign` and return whatever the SQL function
returns today. Phase 4 replaces `supabase/functions/presign-video-upload`; the routes
do not change, only what the function hands back.

**The direct reads are where a storage change shows first.** `GET /v1/listings` and
`GET /v1/listings/media` return `storage_url` straight from the view, and
`mobile_listing_media`'s column list is transcribed in
`apps/api/src/routes/v1/direct-reads.ts`.

**Do not add a response schema to make a payload "cleaner."** Byte-identical
payloads are an exit criterion, and a schema that drifts by one nullable field
deletes fields silently. Findings §5.

**`withUser` is the only way to touch the database from a request path.** Not a
convention — a bare `prisma.*` call now runs as `service_role`, which is `BYPASSRLS`,
so it will happily return every user's rows with no error at all. Any new route that
reads user-scoped data goes through `withUser` or it is a data leak that tests pass.
Findings §2.

---

## 7. Phase 4 — Storage: finish the R2 migration (5 days) — ✅ **DONE (2026-09-29)**

**Goal:** Supabase Storage holds nothing we read.

> **Read [`phase-4-findings.md`](./phase-4-findings.md) before relying on anything
> below.** §4.2's one-bucket instruction would have published every ownership and
> identity document, and three other things came out differently:
>
> - **§1 — one bucket was not safe.** `gezalink-media` is attached to a *public CDN
>   custom domain*, so moving the Supabase `media` bucket's contents across as-is
>   would have made title deeds, national IDs, signed agreements and deal paperwork
>   world-readable by key. There are now **two** buckets and a prefix router whose
>   default is private. The runbook already provisioned `gezalink-docs`; §4.2 did not
>   connect it.
> - **§2 — the existing bulk-copy script could not see 4 objects.** It iterates
>   `listing_media`; two avatars (keyed off `profiles.avatar_url`) and two orphaned
>   listing photos were invisible to it, so "✅ Parity confirmed" in the runbook was
>   true of the table and not of the bucket. The replacement enumerates the bucket
>   and compares byte sizes.
> - **§3 — the Edge Function is five actions across eleven call sites**, not one and
>   six. Shipping only the video presign would have left photo and avatar uploads
>   with no REST equivalent.
> - **§4 — §4.4 asks for two things that cannot both be true**: keep the resolver's
>   Supabase fallback *and* drop the Supabase host from `next.config.ts`. Doing both
>   leaves a fallback that `/_next/image` refuses. Both stay until Phase 12.
> - **§6 — the reconcile cron would have deleted every video poster.** The runbook
>   warned about this; the rewrite honours it and counts what it protects.

`docs/r2-migration-runbook.md` is the live document — read it for current phase status first, and note `CLAUDE.md`'s warning that some of its file references (e.g. `apps/public-web/next.config.ts`) predate the public-web merge and are stale.

### 4.1 Copy remaining objects

`packages/api/src/cron/mirror-to-r2.ts` already dual-writes. Finish the backfill with `rclone` (far faster than a Node loop for a large bucket):

```bash
rclone copy supabase:media r2:gezalink-media \
  --transfers 32 --checkers 64 --s3-no-check-bucket --progress
# Reconcile against the Phase 0.2 inventory
# (infra/postgres/extracted/storage-objects.tsv — 35 objects, 5,292,954 bytes)
rclone check supabase:media r2:gezalink-media --one-way --missing-on-dst /tmp/missing.txt
```

**Gate:** `/tmp/missing.txt` empty. Then compare object count and total bytes against `infra/postgres/extracted/storage-objects.tsv`.

### 4.2 Replace the storage module

Rewrite `packages/api/src/storage.ts` against `storage/r2.ts`, **keeping the exported surface**:

| Export | Current | New |
|---|---|---|
| `MEDIA_BUCKET` | `'media'` | `R2_MEDIA_BUCKET` |
| `splitStoragePath` | pure | unchanged |
| `storageObjectExists` | `.list()` + exact-name match | `HeadObjectCommand` — **cheaper and more correct**; keep fail-closed semantics |
| `deleteStorageObjectsForMedia` | `.remove()` | `DeleteObjectsCommand`; keep best-effort swallow |

`storageObjectExists` gets strictly better: the current implementation exists only because "Supabase Storage has no cheap HEAD/exists primitive". S3 does. **Keep the fail-closed contract** — the comment notes a broken `storage_url` on an ownership document is a legal-integrity issue (§6.4), so any error must still return `false`.

Then convert the 8 upload/download sites: `agreements.ts:326`, `verifications.ts:97,289`, `documents.ts:170`, `public/submit-media.ts:56`, `public/owner-media.ts:132,176`, `media.ts:207`, `cron/media-reconcile.ts:161`, `storage/mirror.ts:35,65`.

**`public/owner-media.ts:176` needs attention**: it uses `createSignedUrl(..., 3600)`. R2 has no per-request auth engine (noted in `storage/r2.ts`'s own header), so signed reads must go through the S3 presigner, not the CDN domain. Owner media is private-ish — presign it.

### 4.3 Replace `presign-video-upload`

`POST /v1/media/video/presign` → `getSignedUrl(PutObjectCommand)` from `storage/r2.ts`. 6 mobile call sites (`marketplace-app/src/services/supabase/{media-upload,video-upload}.ts`, `partner-app/src/services/{storage,video-upload}.ts`). Preserve the current response shape so the upload code above it barely changes, and preserve the error mapping both apps already do for failed invokes.

### 4.4 Flip the resolver

Set `NEXT_PUBLIC_MEDIA_CDN_BASE` / `EXPO_PUBLIC_MEDIA_CDN_BASE` to the R2 custom domain. `resolveMediaUrl` then resolves bare keys to the CDN and the Supabase branch becomes dead code — **delete it in Phase 12, not now**: keeping it means a bad CDN env var degrades rather than breaks. Also drop the Supabase hostname from `apps/portal/next.config.ts` `remotePatterns` (and `SUPABASE_PROJECT_REF` with it).

### 4.5 Exit criteria

Asserted by `infra/scripts/verify-phase4.sh` (run it with `apps/portal/.env` sourced).

- [x] ~~`rclone check` clean~~; object count + bytes match the Phase 0 inventory
      (35 objects / 5,292,954 bytes, bucket `media`) — **verified**, after copying the
      4 objects the previous row-driven script could not see (findings §2). Done with
      `scripts/reconcile-media-to-r2.ts` rather than `rclone`: the bucket is 35
      objects, so requiring an `rclone.conf` with two remotes to verify a gate is a
      worse trade than a script that runs from the env vars already in `.env` — and
      the script also compares **byte sizes**, which `rclone check --one-way` by name
      does not.
- [~] Image upload works from portal, marketplace-app, partner-app — **server side
      done and gated**; the in-app pass is manual and tracked in
      `docs/r2-migration-runbook.md`'s Phase 4 list. A script cannot assert that a
      `<Image>` component rendered.
- [~] Video presign + upload works from both apps — same: all five presign actions
      are implemented, route-tested and 401-gated at `/v1/media/*`, but the mobile
      apps still call the Edge Function until Phase 8 swaps their transport. Both
      paths work; only one is exercised by a test.
- [ ] Private document presigned reads work and expire — **OPEN, one step.** The code
      is implemented and unit-tested and the two integration tests skip themselves,
      because `gezalink-docs` does not exist yet and the current R2 token is scoped to
      `gezalink-media` (measured: `ListBuckets` → `AccessDenied`). Create the bucket
      in the Cloudflare dashboard and set `R2_DOCS_BUCKET`; findings §5 has the three
      steps. **Until then every document write fails closed** — nothing is exposed,
      and document uploads were already non-functional before this phase (findings §3).
- [x] `storageObjectExists` returns `false` on error (fail-closed) — tested, including
      with the endpoint deliberately blanked. This is what
      `approveOwnershipVerification` depends on, so an error returning `true` would
      let an unverifiable ownership document through.
- [x] Legacy rows holding full Supabase URLs still render (`resolveMediaUrl`
      absolute-URL branch) — unchanged and now also covered from the *delete* side by
      `normaliseLegacyMediaRef`, which extracts the key from a legacy Supabase URL and
      correctly yields nothing for the 97 absolute Unsplash seeds.

**Four criteria the plan did not ask for**, each because this phase's own findings
suggested them:

- [x] **No document prefix is fetchable through the CDN** — checked against the real
      CDN for all five document prefixes, because a bucket setting or cache rule can
      make this true or false independently of our code.
- [x] **An unrecognised key prefix defaults to private** — the prefix router's bias,
      asserted, so a future prefix cannot become public by omission.
- [x] **No write path still calls Supabase Storage** outside the one deliberate
      exception (`storage/mirror.ts`, the pre-Phase-8 mobile backstop), and the
      dual-write helpers are gone.
- [x] **A presigned PUT is signed for exactly one key**, not a prefix — otherwise
      minting keys server-side buys nothing, because the client could retarget them.

### 4.6 What Phase 5 inherits

**Nothing in Realtime touches storage**, so Phase 5 starts clean.

**The private bucket is a boundary, not a convention.** A new key prefix is private
until it is added to `PUBLIC_PREFIXES` in `packages/api/src/storage.ts`, and
`storage-routing.test.ts` makes adding it a stated decision.

**Do not reintroduce a dual write.** `putDualWrite` is deleted. A write that also
went to Supabase would target a store nothing reads.

**`storage/mirror.ts` + `cron/mirror-to-r2.ts` are on a clock** — they exist only for
mobile builds predating Phase 8's forced update, and retire in Phase 12 together with
`media-url.ts`'s Supabase branch and the Supabase host in `next.config.ts`. Those
three are one decision (findings §4), not three.

---

## 8. Phase 5 — Realtime → SSE (3 days) — ✅ **DONE (2026-09-29)**

> **Three corrections to what follows, found while building it.**
>
> - **§8's table says `LeadsTable.tsx` subscribes to 2 tables. It subscribes to
>   one.** The live component (`apps/portal/components/leads/LeadsTable.tsx`)
>   only ever registered a `postgres_changes` listener on `leads` —
>   INSERT and UPDATE, filtered by `assigned_subcity_admin_id`. There is no
>   second table in the source, and inventing one to match the count would mean
>   a trigger notifying a topic nothing produces. The migration below only
>   covers `leads`.
> - **Only the portal's three subscriptions are in scope.** The other three
>   rows (`marketplace notifications-provider.tsx`, `partner notifications.tsx`,
>   `partner offer/[id].tsx`) are mobile, and the mobile apps still talk to
>   Supabase directly until Phase 8 moves their transport — wiring them to
>   `GET /v1/events` now would point a working subscription at an endpoint
>   they have no way to reach yet (no bearer token flow, no
>   `EXPO_PUBLIC_API_BASE_URL` client). This phase's own exit criteria (below)
>   are all portal-side, which is the tell.
> - **The snippet's `GET /v1/events?topics=notifications,offer:<id>` is missing
>   the piece that makes it reachable at all: apps/api is a different origin
>   from the portal.** A browser `EventSource` there is genuinely cross-origin
>   (`api.gezalink.com` vs. `gezalink.com` in production), and the Better Auth
>   session cookie the portal issues has no `Domain` attribute by default — so
>   without `advanced.crossSubDomainCookies` (`packages/auth/src/index.ts`,
>   gated on a new `AUTH_COOKIE_DOMAIN` env var) the cookie is simply never
>   sent to the API origin, and every authenticated browser request there
>   401s. `NEXT_PUBLIC_API_BASE_URL` (portal) is the other half — the browser
>   has to be told where `apps/api` lives. Both are documented in §17 and the
>   two `.env.example` files.

**What was built**

| Artifact | Purpose |
|---|---|
| `packages/database/prisma/migrations/20260929120000_realtime_notify_triggers/` | Three `pg_notify` triggers — `in_app_notifications` INSERT, `leads` INSERT/UPDATE, `listing_transactions` INSERT/UPDATE/DELETE — all onto one fixed channel, `gezalink_realtime`, with the topic in the JSON payload |
| `apps/api/src/realtime/bus.ts` | The LISTEN connection: one dedicated `pg.Client` on `DIRECT_URL` (never the pooled `DATABASE_URL` — LISTEN is a session construct and cannot survive transaction-mode pgBouncer), reconnect with backoff, topic → subscriber fan-out |
| `apps/api/src/realtime/authorize.ts` | `authorizeTopics` — deny-by-default; a caller may only ever hold `notifications:<own id>`, `leads:<own id>`, or `verifications:all` (gated on `profiles.role ∈ {super_admin, city_finance}`, mirroring `apps/portal/lib/route-rules.ts`'s `/admin/finance/verifications` rule) |
| `apps/api/src/routes/v1/events.ts` | `GET /v1/events?topics=…` — 401 with no session, 403 if every requested topic is refused, 503 if the LISTEN connection cannot be established (loud, not an SSE stream that silently never emits), otherwise hijacks the response and streams `event: <topic>\ndata: {}\n\n` |
| `apps/portal/hooks/use-realtime-topics.ts` | The browser side: a plain `EventSource` with `withCredentials: true`; no-ops silently if `NEXT_PUBLIC_API_BASE_URL` is unset (the same convention as an unconfigured Redis); reconnection is the browser's own, deliberately not reimplemented here |
| `packages/auth/src/index.ts` `advanced.crossSubDomainCookies` | Opt-in via `AUTH_COOKIE_DOMAIN`, unset (and therefore a no-op) on localhost, where the portal and API are already same-site |
| `apps/api/src/__tests__/realtime-authorize.test.ts` | §16 risk 6's "test cross-user subscription attempts" — the self-topic cases need no database and assert deny-by-default directly; `verifications:all`'s role check is gated on `DATABASE_URL` like the rest of the suite |

`NotificationBell.tsx`, `LeadsTable.tsx` and `VerificationsTable.tsx` are rewired onto `useRealtimeTopics`; each component's own comment records what it replaces and why the old subscription had been silently inert (RLS enabled with no policy, or no grant to `anon`/`authenticated`) since Phase 2.

Six subscriptions, all "something changed → refetch". None needs the payload.

| Subscription | Table(s) | Scope |
|---|---|---|
| `NotificationBell.tsx:65` | `in_app_notifications` | per recipient |
| `LeadsTable.tsx:77` | 2 tables | per sub-city |
| `VerificationsTable.tsx:81` | `listing_transactions` | all (finance) |
| `marketplace notifications-provider.tsx:220` | notifications | per user |
| `partner notifications.tsx:46` | notifications | per user |
| `partner offer/[id].tsx:162` | 2 tables | per offer |

`GET /v1/events?topics=notifications,offer:<id>`:

```ts
// Fan-out via Postgres LISTEN/NOTIFY: one dedicated (non-pooled) pg connection
// per API instance LISTENs; triggers NOTIFY on insert/update. No extra broker,
// and it keeps working if we later run 2+ API replicas.
app.get('/v1/events', async (req, reply) => {
  const { userId } = req.ctx;
  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',        // required: Nginx buffers SSE otherwise
  });
  const topics = authorizeTopics(userId, req.query.topics);  // never trust the query
  const off = bus.subscribe(topics, (t) => reply.raw.write(`event: ${t}\ndata: {}\n\n`));
  const hb = setInterval(() => reply.raw.write(': ping\n\n'), 25_000);
  req.raw.on('close', () => { clearInterval(hb); off(); });
});
```

Three things that are easy to get wrong and will look like "realtime is flaky":

1. **`X-Accel-Buffering: no` plus `proxy_buffering off`** in the Nginx location, or events arrive in batches.
2. **Heartbeats under the proxy read timeout** (25s heartbeat vs. 60s `proxy_read_timeout`).
3. **`authorizeTopics` must be server-side.** Today RLS decides what a realtime subscriber sees; with SSE *we* decide. A client asking for `offer:<someone-else's-id>` must be refused. **This is a new authorization surface that did not exist before** — it is the highest-risk item in this phase.

React Native has no `EventSource`: use `react-native-sse` or poll. Given mobile only needs notification badges and one offer screen, **polling on focus is a legitimate simplification for the apps** — recommend SSE for the portal, focus-triggered refetch for mobile. Phase 8 decides which, when it moves the mobile transport.

**Exit:** bell badge updates live; leads table refreshes on new lead; verifications refresh; reconnect after a 60s network drop; no event reaches a user not entitled to it — all four asserted for the portal. The bell and verifications badge/table wire onto a topic scoped to the caller's own id or role, so "no event reaches a user not entitled to it" is `authorizeTopics` plus its test, not an inference from the UI.

### 8.1 What Phase 6 inherits

**The realtime bus is portal-only infrastructure, and stays that way until Phase 8.** `notify-offer`'s counterparty push (next section) is Expo push, not this bus — mobile has no SSE subscriber yet, and adding one now would be effort spent on a code path nothing reads until the mobile transport moves.

> **Correction (Phase 6):** the plan when this section was written expected
> `notify-offer` to route through `job_outbox`. It doesn't — see
> [`phase-6-findings.md`](./phase-6-findings.md) §7 for why (no SMS on this
> path, and no `job_outbox` drain consumer exists until Phase 9).

**`DIRECT_URL` is now a second production dependency for `apps/api`**, alongside `DATABASE_URL`. It was already required for migrations; Phase 5 is the first time the running service itself opens it, and the service is explicitly designed to keep working (everything except `GET /v1/events`) if that connection is ever unavailable — see `realtime/bus.ts`'s `ready()` gate.

---

## 9. Phase 6 — Edge Functions → API (4 days) — ✅ **DONE (2026-09-29)**

> **Findings: [`phase-6-findings.md`](./phase-6-findings.md).**
>
> **The headline: it is six Edge Functions, not five.** `notify-showing-started`
> (`partner-app`-only, missed by the same call-site-counting gap that undercounted
> RPCs by 35 in Phase 3) is ported ahead of Phase 8, matching how Phase 4 ported
> `presign-video-upload` before any mobile client used it.
>
> The plan's disposition for `index-listing-search` targets infrastructure that
> never existed: no trigger fires it on the live database, and the column it
> writes (`search_vector_tokens`) is not in the live schema at all — the fourth
> instance of Phase 0/1's recurring failure mode (a migration file or function
> describing something never actually wired into production). **Deleted, not
> ported** — there is nothing to drain.
>
> **`send-sms-hook`, `presign-video-upload` and `notify-offer` cannot be deleted
> yet.** All three are still called directly by `marketplace-app`/`partner-app`
> (phone sign-in, video presign, offer push) — that only stops in Phase 8. What
> moves now is every *portal-side or dead* caller: `notify-offer`'s one portal
> call site (ported in-process, no `job_outbox` — no drain consumer exists until
> Phase 9, so enqueueing now would mean the push never fires) and the two fully
> dead functions (`index-listing-search`, `mirror-listing-media`).
>
> Two real bugs found and fixed in the Phase 2 `sms.ts` port: the SMS Ethiopia
> success check was narrower than the Edge Function's and would misreport a
> delivered message as failed, and the `notification_logs` audit write for every
> phone OTP had been silently dropped since Phase 2.
>
> **Gate status:** no dedicated script (as with Phase 5); verified via
> `pnpm test` / `pnpm type-check` and by tracing every call site by hand.

| Function | Plan's disposition | What Phase 6 actually did |
|---|---|---|
| `send-sms-hook` | Delete | Kept live (mobile still depends on it). `normalizeMsisdn`/`isSmsEthiopiaDelivered` ported to `@Gezalink/core-sdk` with tests; the audit-write and success-check bugs above fixed in `sms.ts`/`auth-server.ts`. |
| `presign-video-upload` | → `POST /v1/media/video/presign` | Already done in Phase 4; kept live for mobile. |
| `notify-offer` | → internal call via `job_outbox` | Portal's caller ported to an in-process Prisma call (`notify-offer.ts`), no `job_outbox`. Mobile's direct calls untouched. |
| `index-listing-search` | → trigger enqueues `job_outbox` | **Deleted.** No trigger, no column, no reader — see the headline above. |
| `mirror-listing-media` | Delete | Deleted. Confirmed zero call sites. |
| `notify-showing-started` *(not in this table originally)* | — | **Added.** Ported to `packages/api/src/notify-showing.ts` + `POST /v1/showings/:id/notify-started`, ready for Phase 8. |

### 6.1 Extract `sendSms` first (prerequisite for Phase 2.2) — ✅ **DONE in Phase 2**

`packages/api/src/notifications.ts` holds both Ethiopian gateways — `_smsViaAfricasTalking` (line ~242) and `_smsViaSmsEthiopia` (line ~266) — plus `_smsUnconfigured`, which no-ops with a warning in dev and throws in production. All three are **private**, reachable only through `dispatchNotification()`, which also writes a `notification_logs` row and handles retries.

Better Auth's `phoneNumber.sendOTP` needs a direct sender, so extract one:

```ts
// packages/api/src/notifications.ts — new export, same provider selection logic
export async function sendSms(phone: string, text: string): Promise<{ messageId: string }>
```

Keep the existing behaviour intact: Ethiopian MSISDN normalization, provider selection by env, the dev no-op, and the `notification_logs` audit row (template `auth_otp`, **never the OTP body** — the current Edge Function is explicit about this and it must stay true). `dispatchNotification` then calls `sendSms` instead of the private helpers, so there is one sender, not two.

> **Correction (Phase 6):** the audit row above did not actually ship with the
> Phase 2 extraction — `auth-server.ts` wired the bare `sendSms` transport into
> Better Auth directly, with no `notification_logs` write on that path. Phase 6
> added `sendAuthOtpSms` (audited) and pointed `auth-server.ts` at it instead —
> see [`phase-6-findings.md`](./phase-6-findings.md) §6.

~~Also delete the `supabase/` directory, `supabase/.temp/`, and the Supabase CLI link.~~
**Not yet.** Four of the six functions are still called directly by mobile and
must stay deployed until Phase 8's client swap; deleting `supabase/` now would
delete their only remaining source. Phase 6 removed only the two dead functions'
source directories (`mirror-listing-media`, `index-listing-search`) — the rest
of `supabase/`, including `.temp/` and the CLI link, is Phase 8/cutover work.

---

## 10. Phase 7 — Portal off Cloudflare Workers (4 days) — ✅ **DONE (2026-10-01)**

> **Findings: [`phase-7-findings.md`](./phase-7-findings.md).** All five
> deliverables below are done and verified in the working tree; the Dockerfile
> actually built differs from the snippet below (fixed during Phase 10's
> implementation — see that doc's §7–§8). **Gate status:** closed except for
> one exit criterion — `next start` memory under sustained load has never
> been tested — deferred to Phase 11's rehearsal rather than blocking it.

Workers cannot reach VPS Postgres without Hyperdrive; keeping them means keeping a Cloudflare dependency on the database path. Move to a Node standalone container.

1. `next.config.ts`: `output: 'standalone'`; drop the Supabase hostname from `images.remotePatterns` (add the R2 CDN host).
2. Delete `apps/portal/cron-entry.ts`, `wrangler.jsonc`, `cloudflare-env.d.ts`, the `cf:*` scripts, `@opennextjs/cloudflare`, `wrangler`.
3. **Retire `vercel.json`** — its cron schedules were already inert on Workers (`CLAUDE.md`). Delete it so there is exactly one scheduler.
4. `@cf-wasm/photon` is a Workers-targeted WASM image library. On Node, `sharp` is faster and simpler — **verify what uses it first** (watermarking, most likely) and port deliberately; output must stay visually identical or existing watermarked derivatives won't match new ones.
5. Multi-stage Dockerfile:

```dockerfile
FROM node:22-alpine AS deps
RUN corepack enable && apk add --no-cache libc6-compat openssl
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/portal/package.json apps/portal/
COPY packages/*/package.json packages/
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
RUN pnpm db:generate && pnpm --filter @Gezalink/portal build

FROM node:22-alpine AS run
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/apps/portal/.next/standalone ./
COPY --from=build /app/apps/portal/.next/static ./apps/portal/.next/static
COPY --from=build /app/apps/portal/public ./apps/portal/public
EXPOSE 3000
CMD ["node", "apps/portal/server.js"]
```

> Node 22, not 20: `portal-cf-deploy-gotchas` already records that the CF deploy needed Node 22, and `prisma` isn't symlinked into `node_modules/.bin` in this workspace — so call Prisma via `pnpm exec`/`pnpm --filter`, not a bare `prisma`.

> **Corrected during Phase 10 implementation — the snippet above does not build as
> written** (see [`phase-10-findings.md`](./phase-10-findings.md) §7 for the full
> account; `apps/portal/Dockerfile`, `apps/api/Dockerfile` and
> `apps/scheduler/Dockerfile` all carry the fix). Three defects, found by actually
> building the image rather than by reading it:
> 1. `COPY packages/*/package.json packages/` does not do what it looks like it
>    does. Docker's glob `COPY` flattens every match to the same destination
>    basename when the destination is a directory — six distinct `package.json`
>    files silently collapse into one (`find /app/packages` showed exactly one
>    file, not six), and `pnpm install` only ever sees whichever one was copied
>    last. Every workspace package needs its own explicit `COPY` line (except
>    `apps/scheduler`'s — it has zero `@Gezalink/*` dependencies, so the fix
>    there is to copy none of them, not to copy all six "correctly").
> 2. The root `package.json`'s `postinstall` (`turbo run db:generate`) needs
>    `turbo.json`, which this stage never copies — `pnpm install --frozen-lockfile`
>    fails outright with "Could not find turbo.json or turbo.jsonc." Add
>    `turbo.json` to the first `COPY` line alongside `pnpm-lock.yaml`.
> 3. Fixing #1 then exposes a third: that same `postinstall` finds
>    `packages/database`'s `db:generate` script as soon as its `package.json`
>    exists, and runs `prisma generate` — which needs `prisma.config.ts` and
>    `prisma/schema.prisma`, neither copied into this minimal stage either.
>
> Getting past all three then reached two more bugs, in `apps/portal`'s actual
> application code rather than its Dockerfile — `ioredis` leaking into a
> client bundle through the `@Gezalink/api` barrel, and a missing `Suspense`
> boundary on `/auth/reset-password` — both found and fixed the same way, by
> running the build rather than reading it. See
> [`phase-10-findings.md`](./phase-10-findings.md) §8 for both.

**Exit:** portal builds standalone; all `[locale]` routes render; i18n + RBAC pass; images load from R2; Prisma connects through pgBouncer; `next start` memory is stable under load.

---

## 11. Phase 8 — Mobile clients (10 days) — ✅ **Service layer done (2026-10-01)**

> **Findings: [`phase-8-findings.md`](./phase-8-findings.md).**
>
> **The headline:** `partner-app`'s legacy-session migration (§8.2/§8.3) forged
> a `Set-Cookie` string for `@better-auth/expo`'s cookie jar instead of sending
> the migrated token as a `Authorization: Bearer` header. Better Auth signs its
> session cookie with an HMAC keyed on `BETTER_AUTH_SECRET`
> (`setSignedCookie`/`getSignedCookie`), which the client does not and must not
> have — so the forged cookie failed verification silently and resolved to "no
> session", the exact silent-sign-out this feature exists to prevent.
> `marketplace-app` already had the correct answer (a bearer token tracked in
> `expo-secure-store`, sent on every `authClient` request, which Better Auth's
> `bearer()` plugin signs into a cookie server-side); `partner-app` now uses the
> same mechanism. Fixed in `partner-app/src/lib/{auth-client,api,session-migration}.ts`
> and `src/providers/auth-provider.tsx`.
>
> **Gate status: service-layer criteria met, runtime criteria open.** Both apps
> type-check, lint and pass their test suites with zero `@supabase/supabase-js`
> imports remaining; `apps/api`'s Phase 8 routes
> (`/v1/config/min-version`, `/v1/auth/migrate-session`) are covered by
> `apps/api/src/__tests__/phase8-routes.test.ts`. **Not yet done:** a full
> manual device pass (signup/login/browse/favorite/offer/showing/upload/
> notifications) and confirming an existing install keeps its session across
> the update — both need a live `apps/api` and a device/simulator, which this
> review did not have. Do both before the forced-update release ships.

The repo/service layer is the seam. **Do not touch screens.**

### 8.1 Shared client

`packages/api-client` generated from `apps/api/src/openapi.ts`: typed methods, bearer-token injection, refresh-on-401, the 15s timeout the apps already implement (`marketplace-app/src/lib/supabase.ts` `fetchWithTimeout`), and the network-error classification from `partner-app/src/services/rpc.ts` (`isNetworkError`). Must be RN-safe: no Node built-ins, no Next.js.

### 8.2 marketplace-app

- `src/lib/supabase.ts` → `src/lib/api.ts` (api-client instance; keep `AppState` foreground refresh, now for the bearer token).
- `src/services/auth-service.ts` — 9 Supabase auth calls → Better Auth REST. Session moves `AsyncStorage` → `expo-secure-store`.
- 13 repos in `src/services/supabase/` → `src/services/api/`. Each repo's exported functions keep their signatures.
- `src/providers/notifications-provider.tsx:220` realtime → focus-triggered refetch.
- `src/services/supabase/listings-repo.ts:115` `getPublicUrl` → `resolveMediaUrl` (mirror the portal helper; **do not** import `packages/api` — mobile can't).
- `media-upload.ts`, `video-upload.ts` → `/v1/media/video/presign`.
- **Migrate stored sessions on upgrade:** on first launch of the new build, if an old Supabase session exists in `AsyncStorage`, exchange it for a Better Auth session via a one-time `POST /v1/auth/migrate-session` (validates the old Supabase JWT against the retained JWT secret) — otherwise every user is silently logged out on update. Remove that endpoint after the 30-day window.

### 8.3 partner-app

- `src/lib/supabase.ts` → `src/lib/api.ts`.
- **`src/services/rpc.ts` is the highest-leverage file in this phase:** keep the `Result<T>` type, keep the `MESSAGES` map **verbatim**, keep `isNetworkError`, and swap only the transport (`supabase.rpc` → `apiClient.rpc`). ~50 error messages across 14 services keep working from one small change.
- 14 services swap their transport; signatures unchanged.
- 3 realtime subscriptions → focus refetch (including `offer/[id].tsx:162`, where a comment already notes `get_offer_thread` is the source of truth and realtime is only a "something changed" nudge — exactly the polling case).
- `src/services/storage.ts` → presign + direct R2 PUT.

### 8.4 Rollout

Both apps ship as a **forced-update** release (min-version gate against `GET /v1/config/min-version`). Sequence: API live and serving both Supabase-era and new clients → submit to stores → wait for review → 30-day grace with Supabase read-only → delete the project.

**Exit:** both apps pass `npx tsc --noEmit`, `npx eslint .`, and their test suites (`npm test`) — ✅ done 2026-10-01; no `@supabase/supabase-js` import remains — ✅ done; a full manual pass of signup, login, browse, favorite, offer, showing, upload, notifications on each app — ⬜ not done, needs a live `apps/api` + device/simulator; existing installs keep their session across the update — 🟡 server-side mechanism verified live end to end 2026-10-01; device-side half still ⬜ not done, needs a device with a real pre-migration session (see [`phase-8-findings.md`](./phase-8-findings.md) §4).

---

## 12. Phase 9 — Scheduler (2 days) ✅ Done (2026-09-30)

Today: 10 Cloudflare Cron Triggers → 12 routes (`cron-entry.ts`), **plus** 5 `pg_cron` jobs, **plus** an inert `vercel.json`. Three schedulers, one of which does nothing. Consolidate to one.

> **Corrected during implementation (see [`phase-9-findings.md`](./phase-9-findings.md) §1):** the live database has exactly **one** `pg_cron` job, not five — the other four only ever existed in migration files, never applied to the live project. And `notifications` is a thirteenth route, not folded into the twelve above; it needed the same `'use server'`/`next/cache` extraction `sms.ts` got in Phase 2.

`apps/scheduler` — a small `node-cron` process calling `/internal/cron/*` with `x-cron-secret`, schedules copied verbatim from `cron-entry.ts`'s `CRON_ROUTES` plus `notifications` and `jobs/drain` (`apps/scheduler/src/schedule.ts` is the source of truth; a test asserts it matches `apps/api`'s `CRON_JOBS` exactly):

```
*/5  → contact-attempt-expiry, mirror-to-r2, jobs/drain
*/15 → showing-reminder, sla-breach, notifications
0 *  → boost-expiry, offer-expiry
15 * → fomo-closeout
30 * → notify-saved-searches
45 * → reserve-expiry
0 2  → listing-lifecycle
0 3  → lease-renewal
0 5  → media-reconcile
```

`apps/scheduler` has no `@Gezalink/api`/`@Gezalink/database` dependency — it only needs `fetch` and a clock, since the cron *logic* already runs behind `apps/api`'s `POST /internal/cron/:job`. That sidesteps the `'use server'`/`next/*` import problem entirely for this process.

~~Move the 5 `pg_cron` jobs into the same table~~ — moot; the one live job (`showing-reminder-15min`) duplicates `showing-reminder`, which the table above already covers. `cron.unschedule('showing-reminder-15min')` is the whole migration. See findings §1 for the live-database check that found this.

~~Add overlap guards (a Redis lock per job)~~ — redundant. `apps/api`'s `POST /internal/cron/:job` already takes a Postgres advisory lock per job (built in Phase 3, specifically for this) and returns 429 on contention; a second, Redis-backed lock in the scheduler would protect against nothing a restart or a double-fire doesn't already hit safely. See findings §2.

**Exit:** all 13 cron routes fire on schedule — verified live, which is what caught and fixed the finding in `phase-9-findings.md` §0.1: every one of Phase 3's twelve routes actually 500'd through `apps/api` before this phase, because `import 'server-only'` cannot resolve outside Next's bundler (`apps/scheduler/src/__tests__/schedule.test.ts` separately asserts static parity with `apps/api`'s job registry); `cron.job` empty on the live database (done — `cron.unschedule('showing-reminder-15min')` run against production 2026-09-30, `cron.job` verified empty, findings §1); `vercel.json` and `cron-entry.ts` deleted (done, see the portal's Phase 7 working tree); `job_outbox` drains (`/jobs/drain` on the `*/5` tick, verified live); each job is idempotent under a duplicate fire — Phase 3's advisory lock, but pinned to one Postgres session for its lock/run/unlock cycle after testing found the unpinned original risked a permanently stuck lock rather than a double-run (findings §0.2), and verified deterministically rather than assumed.

---

## 13. Phase 10 — VPS infrastructure (5 days) — ✅ **Scaffolding done (2026-10-01)**

> Everything below now exists as committable code — `infra/docker-compose.prod.yml`,
> `infra/pgbouncer/`, `infra/nginx/conf.d/`, `infra/backup/`, `infra/env/`,
> `infra/secrets/`, `apps/api/Dockerfile`, `apps/scheduler/Dockerfile` — and
> `infra/scripts/verify-phase10.sh` is its local gate (passing). **Not yet
> exercised against a real VPS, domain, or R2 bucket** — that's §13's own
> runbook and Phase 11's rehearsal, neither of which a sandbox can do.
>
> `apps/api`, `apps/scheduler` and `apps/portal`'s Docker images all now
> **actually build and boot**, and the full stack was stood up live in this
> sandbox — not assumed: a provisioned database, an authenticated pgBouncer,
> nginx proxying both vhosts, and the real scheduler dispatching all 13 cron
> jobs successfully against it. That took three build-breaking
> infra/Dockerfile bugs, two pre-existing `apps/portal` application bugs,
> and — once the full stack was actually running under load — five more
> runtime bugs, one of them severe: `packages/database/src/client.ts`'s
> production connection pool was sized `max: 1` for a serverless deployment
> Phase 7 already replaced with long-running containers, so every one of the
> scheduler's concurrently-dispatched jobs failed, every single time, until
> that was found and fixed. See
> [`phase-10-findings.md`](./phase-10-findings.md) for the full account —
> §7 ("nothing in this stack built at all until these three were fixed"),
> §8 (the two portal bugs), and §9 (the five runtime bugs, including §9.5).

### 13.1 Sizing

| Component | Minimum | Recommended |
|---|---|---|
| vCPU | 4 | 8 |
| RAM | 8 GB | 16 GB |
| Disk | 80 GB NVMe | 160 GB NVMe |
| Postgres `shared_buffers` | 2 GB | 4 GB |

Media lives in R2, so disk is DB + logs + backups only. 16 GB gives Postgres real cache alongside two Node processes.

### 13.2 Compose

`infra/docker-compose.prod.yml` (abridged):

```yaml
services:
  postgres:
    build: ./postgres
    restart: unless-stopped
    environment:
      POSTGRES_DB: gezalink
      POSTGRES_PASSWORD_FILE: /run/secrets/pg_password
    volumes:
      - pgdata:/var/lib/postgresql/data
      - ./postgres/postgresql.conf:/etc/postgresql/postgresql.conf:ro
    command: postgres -c config_file=/etc/postgresql/postgresql.conf
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U postgres -d gezalink"]
      interval: 10s
    secrets: [pg_password]

  pgbouncer:
    image: edoburu/pgbouncer:latest
    restart: unless-stopped
    environment:
      POOL_MODE: transaction        # required: SET LOCAL ROLE in the RPC bridge
      MAX_CLIENT_CONN: 500
      DEFAULT_POOL_SIZE: 25
    depends_on: { postgres: { condition: service_healthy } }

  redis:
    image: redis:7-alpine
    restart: unless-stopped
    command: redis-server --appendonly yes --maxmemory 512mb --maxmemory-policy allkeys-lru
    volumes: [redisdata:/data]

  api:
    build: { context: ../, dockerfile: apps/api/Dockerfile }
    restart: unless-stopped
    env_file: [./env/api.env]
    depends_on: { pgbouncer: { condition: service_started }, redis: { condition: service_started } }
    healthcheck: { test: ["CMD","wget","-qO-","http://localhost:4000/health"], interval: 15s }

  portal:
    build: { context: ../, dockerfile: apps/portal/Dockerfile }
    restart: unless-stopped
    env_file: [./env/portal.env]

  scheduler:
    build: { context: ../, dockerfile: apps/scheduler/Dockerfile }
    restart: unless-stopped
    env_file: [./env/scheduler.env]

  nginx:
    image: nginx:alpine
    restart: unless-stopped
    ports: ["80:80", "443:443"]
    volumes:
      - ./nginx/conf.d:/etc/nginx/conf.d:ro
      - certbot-conf:/etc/letsencrypt:ro
      - certbot-www:/var/www/certbot:ro
    depends_on: [portal, api]

  certbot:
    image: certbot/certbot
    volumes: [certbot-conf:/etc/letsencrypt, certbot-www:/var/www/certbot]
    entrypoint: sh -c 'trap exit TERM; while :; do certbot renew --webroot -w /var/www/certbot; sleep 12h & wait $${!}; done'

  backup:
    build: ./backup
    restart: unless-stopped
    env_file: [./env/backup.env]     # R2 credentials for offsite

volumes: { pgdata:, redisdata:, certbot-conf:, certbot-www: }
secrets: { pg_password: { file: ./secrets/pg_password } }
```

**Postgres is not port-published.** Only Compose-internal traffic reaches it; admin access goes over SSH tunnel.

### 13.3 Nginx

```nginx
limit_req_zone $binary_remote_addr zone=api:10m rate=30r/s;

server {
  listen 443 ssl http2;
  server_name api.gezalink.com;
  ssl_certificate     /etc/letsencrypt/live/gezalink.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/gezalink.com/privkey.pem;

  location /v1/events {                 # SSE — buffering off, long read timeout
    proxy_pass http://api:4000;
    proxy_http_version 1.1;
    proxy_set_header Connection '';
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 1h;
  }

  location /internal/ { deny all; }     # scheduler reaches it over the Compose network

  location / {
    limit_req zone=api burst=60 nodelay;
    proxy_pass http://api:4000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 10m;
  }
}

server {
  listen 443 ssl http2;
  server_name gezalink.com www.gezalink.com;
  # …same TLS…
  location /_next/static/ { proxy_pass http://portal:3000; expires 1y; add_header Cache-Control "public, immutable"; }
  location / { proxy_pass http://portal:3000; /* same proxy headers */ }
}
```

### 13.4 Backups — the part that actually matters now

Supabase did this for us. It is now our job, and an untested backup is not a backup.

```bash
# infra/backup/backup.sh — nightly full + 5-minute WAL archiving
pg_dump -Fc "$DATABASE_URL_DIRECT" -f "/tmp/gezalink-$(date +%F).dump"
rclone copy "/tmp/gezalink-$(date +%F).dump" "r2:gezalink-backups/daily/"
# Retention: 7 daily, 4 weekly, 12 monthly. Offsite = R2 (separate failure domain
# from the VPS disk — a dump sitting only on the same box is not a backup).
```

Enable `archive_mode = on` with WAL shipped to R2 for point-in-time recovery, and **schedule a quarterly restore drill**: restore last night's dump into a scratch DB and run the Phase 1.6 row-count check. Write down the measured RTO.

### 13.5 Monitoring

- `/health` on api + portal; Uptime Kuma or an external checker.
- Sentry is already wired (`@sentry/nextjs` in both packages) — point the DSN at both services.
- `pino` logs → Docker `json-file` with rotation, or Loki if you want search.
- Alert on: Postgres connections >80% of `max_connections`, disk >75%, backup job failure, API 5xx rate, cron job not seen in 2× its interval.

### 13.6 Hardening

SSH keys only, root login off, `ufw` allowing 22/80/443 only, `fail2ban`, unattended security upgrades, Docker socket not exposed, secrets via Compose secrets or a `.env` with `600` perms owned by a deploy user (**not** committed — and `cookies.txt` in the repo root suggests a cleanup pass is overdue).

---

## 14. Phase 11 — Cutover (4 days)

### 14.1 Rehearsal (do this at least twice)

Full dry run against a **copy** of production. Time each step; the second rehearsal should produce a runbook with real durations, not estimates. Do not schedule the production window until a rehearsal has succeeded end to end.

`infra/scripts/rehearse-cutover.sh` runs this: re-provisions the selfhost
target clean, then runs `migrate-data.sh`, `export-auth-users.sh` and
`migrate-auth-users.ts` (dry run), timing each against this section's T-0
budget and flagging any step that overran it. It does not run
`migrate-auth-users.ts --apply` — that would make a rehearsal indistinguishable
from a real import once run twice. See [`phase-11-findings.md`](./phase-11-findings.md).

### 14.2 Production runbook

**T-7 days**
- [ ] VPS provisioned, hardened, Compose stack up with a production-sized restore
- [ ] Backups running and a restore drill passed
- [ ] DNS TTL lowered to 60s
- [ ] Mobile builds submitted and **approved** (not just submitted) — approval is the long pole
- [ ] Rollback rehearsed

**T-1 day**
- [ ] Final `prisma migrate diff` against live: clean
- [ ] R2 `rclone check`: clean
- [ ] Maintenance-mode page ready
- [ ] Go/no-go with a named decision-maker

> **Correction (Phase 11):** step 1's "Cloudflare Cron Triggers disabled" no
> longer names anything that exists — that dispatch table was removed in
> Phase 7 along with the rest of the Cloudflare Workers deploy, and the one
> live `pg_cron` job was unscheduled in Phase 9 (`cron.job` is empty). The
> equivalent thing to stop at T-0 is `apps/scheduler`, the node-cron process
> that has dispatched all 13 jobs since Phase 9.
> `infra/scripts/cutover-runbook.sh` encodes this correction directly and
> `infra/scripts/rollback-cutover.sh --before-dns` encodes its reverse. See
> [`phase-11-findings.md`](./phase-11-findings.md) §1.

**T-0 (~2 hours)** — run with `infra/scripts/cutover-runbook.sh --confirm-production`,
which sequences all 11 steps below, automates the three that are this repo's
own scripts (3+4, 5, 6), and timestamps every step to one log file:
1. Maintenance mode on; stop `apps/scheduler` (00:00)
2. Supabase project → read-only: revoke write grants from `anon`/`authenticated` (00:05)
3. Final `pg_dump` of `public` + `auth.users` + `auth.identities` (00:10)
4. Restore into the VPS; verify row counts on all 59 tables; advance sequences (00:35)
5. Run `migrate-auth-users.ts`; verify **zero** profiles without an identity (00:50)
6. Bring up api + portal + scheduler; `/health` green (01:00)
7. Smoke test: staff login, admin dashboard, public search, listing detail, image load (01:10)
8. Smoke test mobile against production API using a TestFlight/internal build (01:25)
9. DNS cutover: `gezalink.com` → VPS, `api.gezalink.com` → VPS (01:35)
10. Maintenance mode off; watch logs, Sentry, and Postgres connections for 30 min (01:45)
11. Release the mobile forced update (02:00)

**T+1 → T+30**
- [ ] Daily: error rate, p95 latency, connection count, backup success, cron completion
- [ ] Watch mobile adoption of the forced update
- [ ] Day 30: delete the Supabase project — **after** confirming a restorable local copy of its final dump exists

### 14.3 Rollback

Reversible up to step 9 (DNS): restore Supabase write grants, re-enable crons, revert DNS. **After step 9, writes have landed on the new DB** and rollback means replaying them back — so treat step 9 as the point of no return and do not cross it with a failing smoke test. Keep a `PGDUMP` of the new DB taken immediately after step 4 so the delta is bounded.

`infra/scripts/rollback-cutover.sh --before-dns|--after-dns --log <runbook log>`
decides which situation applies from `cutover-runbook.sh`'s own log rather than
trusting the operator's flag — a confirmed step 9 in the log overrides a
mistaken `--before-dns`. Before step 9 it walks the three reversal actions
(note: "re-enable crons" means `apps/scheduler`, not Cloudflare — see §14.2's
correction). After step 9 it deliberately does not attempt an automated
reversal; it dumps the new DB's current state for diffing against the
post-step-4 `PGDUMP` and hands the forward-fix-vs-replay decision to a human.

---

## 15. Phase 12 — Post-cutover (ongoing)

### 15.1 Remove Supabase — ✅ **DONE in code (2026-10-04)**; Supabase *project* deletion still pending

> Executed per [`phase-12-findings.md`](./phase-12-findings.md). R2 parity was
> verified first (35/35 objects, same sizes, after copying 20 that were missing).
> Deliberately **kept**: `auth-migrate.ts` + `SUPABASE_JWT_SECRET` and each mobile
> app's `lib/session-migration.ts` (needed until the forced update is adopted).
> Day-30 deletion of the Supabase project is a separate, manual step. Gate:
> `infra/scripts/verify-phase12.sh`.

```bash
pnpm --filter @Gezalink/api  remove @supabase/supabase-js @supabase/ssr @upstash/ratelimit @upstash/redis
pnpm --filter @Gezalink/portal remove @supabase/supabase-js @supabase/ssr @opennextjs/cloudflare wrangler
cd marketplace-app && npm uninstall @supabase/supabase-js
cd ../partner-app   && npm uninstall @supabase/supabase-js
git rm -r supabase/
git rm apps/portal/wrangler.jsonc apps/portal/cron-entry.ts apps/portal/cloudflare-env.d.ts vercel.json
# Delete packages/api/src/supabase-admin.ts and the Supabase branch of media-url.ts
```

**Gate:** `grep -rn "supabase" --include="*.ts" --include="*.tsx" apps packages marketplace-app/src partner-app/src` returns only historical comments. Also update `CLAUDE.md` and `AGENTS.md` — they currently describe Supabase as load-bearing, and a stale CLAUDE.md actively misleads future work.

### 15.2 Port RPCs to Prisma, incrementally

The shim is a bridge, not a destination. Per domain: implement the Prisma handler, run both paths against the same input and diff, flip a feature flag, delete the SQL function, drop its grants. Suggested order — lowest risk first:

1. Read-only, no authorization logic: `list_cities`, `get_boost_options`, `get_public_offer_counts`
2. Per-user reads: `get_my_listings`, `get_my_offers`, `get_my_appointments`, `get_my_notifications`
3. Simple writes: notification read/delete, `register_push_token`, `update_partner_profile`
4. Media: `owner_*_media`, `owner_set_primary_media`, `owner_set_media_order`
5. **Last, and only with a full test suite:** offers (`submit_offer`, `respond_offer`, `*_on_behalf`), showings (`confirm_showing`, `cancel_showing`), `owner_create_listing`/`submit_listing`

Each port must preserve the `RAISE` codes in `partner-app`'s `MESSAGES` map. When the last RPC is ported, the `auth` shim, the RLS policies and the 494 grants can go — at which point authorization lives in one language instead of two, which is the real prize.

### 15.3 Also worth doing once settled

- Delete the `direct_owner` enum value (already retired in favour of `Profile.is_owner`)
- Reconcile `marketplace-app/db/` + `partner-app/db/` + `db/` into the Prisma migration history and update each `db/README.md`
- Clean the repo root: `cookies.txt`, `scratch*.py`, `scratch.sql`, `fix-db.js`, `*_tsc_errors*.txt`, `*.log`, and the 10 `PHASE*_HANDOFF.md` files

---

## 16. Risk register

| # | Risk | Impact | Likelihood | Mitigation |
|---|---|---|---|---|
| 1 | **Claim bleed in the RPC bridge** — `request.jwt.claims` leaks across pooled connections | **Critical** — cross-tenant data exposure | Low | ✅ **Mitigated and measured (Phase 3).** `SET LOCAL` only, inside `$transaction`; pgBouncer transaction mode; `claim-isolation.test.ts` runs 200 parallel requests over 50 users against a real pooled connection with zero cross-talk, and asserts nothing is left on the connection afterwards |
| 2 | Users can't log in post-cutover (hash mismatch, missed identity) | Critical | Medium | Phase 0.3 algorithm check; zero-orphan gate; legacy bcrypt verifier; rehearsal with a full user import |
| 3 | Mobile users can't update in time | High | Medium | 30-day Supabase read-only window; forced-update gate; store approval **before** T-0 |
| 4 | Silent schema drift migrates wrong | High | Medium | `infra/scripts/verify-schema-drift.sh`; row-count verification on all 59 tables against `extracted/table-rowcounts.txt` |
| 4b | **RLS/ownership regression returns empty results instead of errors** | Critical | Medium | The four legs in findings §5 — GUC, `service_role` `BYPASSRLS`, function ownership, non-`security_invoker` views — all asserted by `verify-schema-drift.sh`. This is the failure mode that reaches production unnoticed. |
| 5 | Error-code drift breaks ~~~50~~ **56** mobile messages across **six** maps | Medium | **High** | ✅ **Mitigated (Phase 3).** `error-contract.test.ts` reads all six maps out of the apps' own source and asserts every code the database raises passes through verbatim in both envelope fields. 3 of the 56 are raised by no live function and are pinned as dead — findings §3 |
| 6 | **SSE topic authorization** — a new surface replacing RLS-filtered realtime | High | Medium | ✅ **Mitigated (Phase 5).** `apps/api/src/realtime/authorize.ts` — deny-by-default, self-id or role-checked per topic; `realtime-authorize.test.ts` asserts a cross-user attempt is refused without ever reaching the database |
| 7 | Single VPS = single point of failure | High | Medium | Tested backups + PITR; documented restore RTO; plan a second box for Postgres |
| 8 | Backup/restore untested until needed | Critical | Medium | Quarterly restore drill with the row-count check; measured RTO written down |
| 9 | Self-hosted Postgres underperforms Supabase's tuned instance | Medium | Medium | Baseline p95 *before* cutover; tune `shared_buffers`/`work_mem`/`effective_cache_size`; `pg_stat_statements` |
| 10 | Better Auth is a younger dependency than GoTrue | Medium | Low | Exact version pin; schema vendored into our own migration; `verifyLegacyOrCurrent` seam kept as the exit |
| 11 | `@cf-wasm/photon` → `sharp` changes watermark output | Medium | Medium | Visual diff old vs. new derivatives before switching; keep existing derivatives untouched |
| 16 | **A document reaches the CDN-served bucket** — R2 has no per-request auth, so anything in `gezalink-media` is world-readable by key | **Critical** — title deeds, national IDs, signed agreements and deal paperwork readable with no signature, no expiry and no access log | Was **certain** under §4.2's one-bucket instruction | ✅ **Designed out (Phase 4).** Two buckets; `bucketForKey()` routes by prefix and **defaults to private**; a missing `R2_DOCS_BUCKET` makes document writes throw rather than fall back. `storage-routing.test.ts` asserts every prefix the codebase writes, and the gate checks all five document prefixes against the real CDN. Findings §1 |
| 17 | **A reconcile driven by application rows reports false parity** | High — objects silently absent from the new store; two avatars and two photos were, and the runbook recorded "✅ Parity confirmed" | Was **certain** | ✅ **Fixed (Phase 4).** `scripts/reconcile-media-to-r2.ts` enumerates the *bucket*, compares byte sizes, re-lists after copying, and diffs against the committed Phase 0 inventory. Findings §2 |
| 18 | **The media reconcile cron deletes video posters** — they have no `listing_media` row by design | High — every listing with a video loses its thumbnail a day after upload, silently | Was **certain** once the cron ran against R2 | ✅ **Fixed (Phase 4).** Poster keys are derived from the video rows and skipped, counted as `postersProtected`. The runbook had warned about exactly this. Findings §6 |
| 12 | `pg_cron`/Node cron double-execution (e.g. `listing_boost_expiry` + `cron/boost-expiry.ts`) | Medium | Medium | ✅ **Resolved (Phase 9), and smaller than scoped:** the live database has exactly one `pg_cron` job (`showing-reminder-15min`), not five — the rest only ever existed in migration files. It duplicates the Node `showing-reminder` job on the same schedule; `cron.unschedule` removes it rather than needing an overlap audit. Every job stays idempotent via the Postgres advisory lock built in Phase 3, not a new Redis lock (findings §2) — though Phase 9 found and fixed a real defect in that lock's original form: the lock and its unlock were two independent pool checkouts with nothing pinning them to the same Postgres session, which risked a stuck lock (not a double-run) if unlock ever landed on a different connection than lock did. Now pinned via `$transaction` (findings §0.2). **Phase 3 also found the inverse already happening:** two portal jobs shared advisory lock 2009 on one trigger, so one silently *skipped* every run (findings §4). `route-surface.test.ts` now asserts all thirteen ids are distinct |
| 13 | **The revocation deny-list has no self-hosted replacement** — it speaks HTTP to Upstash because it runs in Edge middleware, and the self-hosted Redis has no REST interface | **Critical** — `markRevoked()` throws in production, so revoking an admin's access starts failing outright. `checkRevoked()` degrades safely (falls back to an authoritative database read) | **High** — certain, once the Upstash account goes away | **Open. Phase 7's to close**, because the choice depends on the portal's runtime: middleware under Node with `ioredis`, or an `/internal/revocation/:userId` route on the API. Recorded in findings §6, in `revocation.ts`'s header, and in `apps/portal/.env.example` |
| 14 | **Every connection must `SET ROLE`** — `gezalink_app` is `NOINHERIT` with zero direct grants, so a fresh connection can read nothing | **Critical** — every Prisma model call, Server Action and cron runner fails with `42501`; it was invisible until a real service ran | Was **certain**, now mitigated | ✅ **Fixed (Phase 3).** The pool sets `options: '-c role=service_role'` at connection startup, as phase-2-findings §2.9 prescribed. **Hyperdrive does not forward startup options**, so the portal's Workers deploy cannot use it — a hard constraint on Phase 7. `DATABASE_SESSION_ROLE` is the override. Findings §2 |
| 15 | **A new route reads user-scoped data without `withUser`** | **Critical** — a bare `prisma.*` call runs as `service_role` (`BYPASSRLS`), so it returns *every* user's rows with no error | Medium — it is the easy thing to write | `direct-reads.test.ts` proves scoping with two users' fixtures rather than inferring it from an empty result. Stated in §3.8 and in the findings' "what Phase 4 inherits". There is no lint rule for this yet; there should be |

---

## 17. Environment variables

### Removed
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_PROJECT_REF`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, ~~`UPSTASH_REDIS_REST_URL`~~, ~~`UPSTASH_REDIS_REST_TOKEN`~~

> **Correction (Phase 3):** the two Upstash variables are **not** removed. §3.6's
> "drop `@upstash/*` from `packages/api`" is done — rate limiting is `ioredis`
> against the self-hosted server — but the *revocation deny-list* in
> `packages/auth/src/revocation.ts` is a third consumer that never used those
> packages. It speaks HTTP to Upstash's REST endpoint because it runs in Edge
> middleware, where a TCP client will not load, and the self-hosted Redis has no
> REST interface. It stays until Phase 7 decides the portal's runtime. Risk 13,
> findings §6.

### Added / changed

| Variable | Service | Notes |
|---|---|---|
| `DATABASE_URL` | api, portal, scheduler | `postgres://gezalink_app@pgbouncer:6543/gezalink?pgbouncer=true&connection_limit=1` |
| `DIRECT_URL` | migrations, backups, **api (Phase 5)** | `postgres://…@postgres:5432/gezalink`. As of Phase 5, also the connection `GET /v1/events` LISTENs on (`apps/api/src/realtime/bus.ts`) — it must be the direct, non-pooled URL, because a transaction-mode pgBouncer connection cannot hold a `LISTEN` session. Unset in production ⇒ every SSE request 503s; every other route is unaffected |
| `BETTER_AUTH_SECRET` | api, portal | 32+ bytes; rotating invalidates all sessions |
| `BETTER_AUTH_URL` | api, portal | `https://api.gezalink.com` |
| `AUTH_JWT_SECRET` | api, portal | Verifies the session JWT in middleware |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | api | OAuth; **redirect URI must be re-registered** in Google Cloud Console |
| `REDIS_URL` | api, portal (Phase 7) | `redis://redis:6379`. Rate limiting only — `ioredis`, TCP. Unset → every limit is a silent no-op, which is the dev default and also what Cloudflare Workers gets until Phase 7, since Workers cannot open a raw socket. **Does not** back the revocation deny-list; see below |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` | portal | **Not removed after all.** Still the revocation deny-list's store, because it runs in Edge middleware where a TCP client will not load. The self-hosted Redis has no REST interface, so this has no replacement until Phase 7 picks the portal's runtime — risk 13, findings §6 |
| `DATABASE_SESSION_ROLE` | api, portal, scheduler | Optional; defaults to `service_role`. The role each pooled connection starts as, set as a startup parameter because `gezalink_app` is `NOINHERIT` with zero direct grants and can otherwise read nothing (risk 14, findings §2). `withUser` still switches to `authenticated`/`anon` per transaction |
| `R2_ENDPOINT`, `R2_MEDIA_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | api, portal | **Required since Phase 4** — R2 is the store, not a mirror, so absence is a hard failure rather than a no-op. The media bucket is CDN-served and therefore world-readable by key |
| `R2_DOCS_BUCKET` | api, portal | The **private** bucket: ownership proofs, identity documents, signed agreements, deal and submission documents. No custom domain, read only through expiring presigned URLs. **Unset ⇒ every document write fails closed**, never redirected to the public bucket. `R2_DOCS_ACCESS_KEY_ID`/`_SECRET_ACCESS_KEY` only if the media token is not account-scoped. Findings §1, §5 |
| `NEXT_PUBLIC_MEDIA_CDN_BASE` / `EXPO_PUBLIC_MEDIA_CDN_BASE` | portal / mobile | R2 custom domain — now **required**, not optional |
| `EXPO_PUBLIC_API_BASE_URL` | mobile | `https://api.gezalink.com` |
| `NEXT_PUBLIC_API_BASE_URL` | portal | **Added, Phase 5.** Missing from the original plan — the browser needs to know apps/api's own origin to open `GET /v1/events` (`apps/portal/hooks/use-realtime-topics.ts`). Unset ⇒ the three live-update subscriptions no-op silently, same convention as an unconfigured Redis |
| `AUTH_COOKIE_DOMAIN` | api, portal | **Added, Phase 5.** Also missing from the original plan: the portal and apps/api are different origins, and a session cookie with no `Domain` attribute is host-only, so the browser never sends it cross-origin. Enables `advanced.crossSubDomainCookies` in `packages/auth/src/index.ts`. Required the moment portal and api are on different subdomains of one apex (production); leave unset on localhost, where they are already same-site |
| `CRON_SECRET` | api, scheduler | Unchanged semantics |
| `AFRICASTALKING_API_KEY`/`_USERNAME`, `SMS_ETHIOPIA_API_URL`/`_API_KEY` | api | Already read by `notifications.ts`; now also power auth OTP |
| `PORTAL_ORIGIN` | api | CORS + trusted origins |
| `SENTRY_DSN` | api, portal | Existing |

### Provisioning-only (Phase 1)

Read by `infra/scripts/*`, never by the applications.

| Variable | Default | Notes |
|---|---|---|
| `SELFHOST_SUPERUSER_URL` | `postgres://postgres:devpassword@localhost:55433/gezalink` | The bootstrap superuser. Creates roles, restores under `SET ROLE gezalink_owner`, and is the only connection with `--disable-triggers` rights for the data restore. The applications never use it. |
| `SELFHOST_APP_PASSWORD` | `devpassword` | Becomes `gezalink_app`'s password. `provision-selfhost-db.sh` refuses the default against a non-local target. |
| `DATA_DUMP_DIR` | a timestamped dir under `$TMPDIR` | Where `migrate-data.sh` writes the production dump. Refuses any path under the repository. |
| `AUTH_EXPORT_DIR` | a timestamped dir under `$TMPDIR` | Same, for `export-auth-users.sh` (Phase 2). |

---

## Appendix A — The 84 RPCs → REST routes

> **Corrected by Phase 3.** This appendix said 51 and Phase 0 said 49. The real
> number is **84**, and the table below is *generated from*
> `apps/api/src/rpc/registry.ts` rather than written, so it cannot drift from the
> routes that exist. `apps/api/src/__tests__/registry.test.ts` re-derives the same
> 84 from the mobile apps' source and fails if either side moves.
>
> The 35 the old list omitted are the whole of `partner-app`'s broker workflow —
> deals and payouts, agreements, the calendar, the showing lifecycle, listings CRUD,
> notification preferences, the broker application. The undercount happened because
> the list was built by grepping for `supabase.rpc('name')`, which finds every
> `marketplace-app` call and misses `partner-app`'s, since that app routes almost
> everything through its own `rpc<T>('name', args)` wrapper. See
> [`phase-3-findings.md`](./phase-3-findings.md) §1.
>
> **Two functions the old list contained are deliberately NOT here.**
> `submit_offer_on_behalf` and `respond_offer_on_behalf` are called by neither mobile
> app — they are portal-side call-center actions reached in-process through
> `packages/api/src/rpc.ts`. Routing them would expose "act as another user" on a
> surface two consumer apps can reach. Their absence is asserted by the gate.
>
> **Auth is read from each function's body, never from its GRANT.** Supabase granted
> `EXECUTE … TO anon` on all 84 (and on `_require_broker` too — a blanket default,
> not a decision), so the grants say nothing. `session` means a 401 without one;
> **guest** marks the five verified anonymous flows.

**Geography** (2)

| RPC | Route | App | Auth |
|---|---|---|---|
| `list_cities` | `GET /v1/geography/cities` | both | **guest** |
| `list_sub_cities` | `GET /v1/geography/sub-cities/active` | both | **guest** |

**Listings (public)** (2)

| RPC | Route | App | Auth |
|---|---|---|---|
| `create_contact_attempt` | `POST /v1/listings/:id/contact-attempt` | marketplace | **guest** |
| `get_public_offer_counts` | `GET /v1/listings/offer-counts` | marketplace | **guest** |

**Owner self-listing** (18)

| RPC | Route | App | Auth |
|---|---|---|---|
| `become_owner` | `POST /v1/owner/activate` | marketplace | session |
| `get_my_listings` | `GET /v1/owner/listings` | marketplace | session |
| `owner_add_listing_media` | `POST /v1/owner/listings/:id/media` | marketplace | session |
| `owner_clear_deal` | `POST /v1/owner/listings/:id/clear-deal` | marketplace | session |
| `owner_create_listing` | `POST /v1/owner/listings` | marketplace | session |
| `owner_delete_listing` | `DELETE /v1/owner/listings/:id` | marketplace | session |
| `owner_delete_listing_media` | `DELETE /v1/owner/media/:mediaId` | marketplace | session |
| `owner_delete_listing_video` | `DELETE /v1/owner/video/:mediaId` | marketplace | session |
| `owner_get_listing` | `GET /v1/owner/listings/:id` | marketplace | session |
| `owner_get_listing_video` | `GET /v1/owner/listings/:id/video` | marketplace | session |
| `owner_list_listing_media` | `GET /v1/owner/listings/:id/media` | marketplace | session |
| `owner_list_offers` | `GET /v1/owner/offers` | both | session |
| `owner_renew_listing` | `POST /v1/owner/listings/:id/renew` | marketplace | session |
| `owner_request_video_upload` | `POST /v1/owner/listings/:id/video/presign` | marketplace | session |
| `owner_set_media_order` | `PUT /v1/owner/listings/:id/media/order` | marketplace | session |
| `owner_set_primary_media` | `PUT /v1/owner/media/:mediaId/primary` | marketplace | session |
| `owner_submit_listing` | `POST /v1/owner/listings/:id/submit` | marketplace | session |
| `owner_update_listing` | `PATCH /v1/owner/listings/:id` | marketplace | session |

**Profile** (5)

| RPC | Route | App | Auth |
|---|---|---|---|
| `get_my_avatar_url` | `GET /v1/profile/avatar` | both | session |
| `get_notification_prefs` | `GET /v1/profile/notification-prefs` | partner | session |
| `update_my_avatar` | `PUT /v1/profile/avatar` | both | session |
| `update_notification_prefs` | `PUT /v1/profile/notification-prefs` | partner | session |
| `update_partner_profile` | `PATCH /v1/profile/partner` | partner | session |

**Broker** (36)

| RPC | Route | App | Auth |
|---|---|---|---|
| `block_broker_slot` | `POST /v1/broker/slots/block` | partner | session |
| `broker_delete_listing_video` | `DELETE /v1/broker/video/:mediaId` | partner | session |
| `broker_request_video_upload` | `POST /v1/broker/listings/:id/video/presign` | partner | session |
| `clear_broker_deal` | `POST /v1/broker/listings/:id/clear-deal` | partner | session |
| `close_broker_deal` | `POST /v1/broker/leads/:id/close` | partner | session |
| `complete_broker_showing` | `POST /v1/broker/showings/:showingId/complete` | partner | session |
| `delete_broker_listing` | `DELETE /v1/broker/listings/:id` | partner | session |
| `get_broker_context` | `GET /v1/broker/context` | partner | session |
| `get_broker_dashboard` | `GET /v1/broker/dashboard` | partner | session |
| `get_broker_deal` | `GET /v1/broker/deals/:id` | partner | session |
| `get_broker_listing` | `GET /v1/broker/listings/:id` | partner | session |
| `get_broker_notifications` | `GET /v1/broker/notifications` | partner | session |
| `get_broker_showing` | `GET /v1/broker/showings/:showingId` | partner | session |
| `get_broker_status` | `GET /v1/broker/status` | both | session |
| `get_deal_commission_preview` | `POST /v1/broker/leads/:id/commission-preview` | partner | session |
| `get_my_last_broker_application` | `GET /v1/broker/applications/last` | partner | session |
| `list_broker_deals` | `GET /v1/broker/deals` | partner | session |
| `list_broker_listings` | `GET /v1/broker/listings` | partner | session |
| `list_broker_slots` | `GET /v1/broker/slots` | partner | session |
| `list_deal_payment_accounts` | `GET /v1/broker/leads/:id/payment-accounts` | partner | session |
| `mark_agreement_owner_signed` | `POST /v1/broker/agreements/:id/owner-signed` | partner | session |
| `mark_agreement_tenant_signed` | `POST /v1/broker/agreements/:id/tenant-signed` | partner | session |
| `mark_all_broker_notifications_read` | `POST /v1/broker/notifications/read-all` | partner | session |
| `mark_broker_notification_read` | `POST /v1/broker/notifications/:id/read` | partner | session |
| `notify_overdue_showings` | `POST /v1/broker/showings/notify-overdue` | partner | session |
| `register_agreement_photo` | `POST /v1/broker/agreements/:id/photo` | partner | session |
| `renew_broker_listing` | `POST /v1/broker/listings/:id/renew` | partner | session |
| `request_broker_boost` | `POST /v1/broker/boost/requests` | partner | session |
| `reschedule_broker_showing` | `POST /v1/broker/showings/:showingId/reschedule` | partner | session |
| `save_agreement_draft` | `POST /v1/broker/agreements/draft` | partner | session |
| `set_broker_listing_status` | `PUT /v1/broker/listings/:id/status` | partner | session |
| `start_broker_showing` | `POST /v1/broker/showings/:showingId/start` | partner | session |
| `submit_broker_application` | `POST /v1/broker/applications` | partner | session |
| `unblock_broker_slot` | `POST /v1/broker/slots/:slotId/unblock` | partner | session |
| `upsert_broker_listing` | `POST /v1/broker/listings` | partner | session |
| `verify_broker_showing_code` | `POST /v1/broker/showings/:showingId/verify-code` | partner | session |

**Offers** (7)

| RPC | Route | App | Auth |
|---|---|---|---|
| `get_my_offers` | `GET /v1/offers` | both | session |
| `get_offer_contact` | `GET /v1/offers/:id/contact` | both | session |
| `get_offer_thread` | `GET /v1/offers/:id/thread` | both | session |
| `report_fall_through` | `POST /v1/offers/:id/fall-through` | both | session |
| `respond_offer` | `POST /v1/offers/:id/respond` | both | session |
| `submit_offer` | `POST /v1/offers` | marketplace | session |
| `withdraw_offer` | `POST /v1/offers/:id/withdraw` | marketplace | session |

**Showings** (4)

| RPC | Route | App | Auth |
|---|---|---|---|
| `cancel_showing` | `POST /v1/showings/:id/cancel` | both | session |
| `confirm_showing` | `POST /v1/showings/:id/confirm` | partner | session |
| `get_my_appointments` | `GET /v1/showings` | both | session |
| `request_showing` | `POST /v1/showings` | marketplace | session |

**Boost** (3)

| RPC | Route | App | Auth |
|---|---|---|---|
| `get_boost_options` | `GET /v1/boost/options` | both | session |
| `get_my_boost_requests` | `GET /v1/boost/requests` | both | session |
| `request_boost` | `POST /v1/boost/requests` | marketplace | session |

**Notifications** (5)

| RPC | Route | App | Auth |
|---|---|---|---|
| `delete_notification` | `DELETE /v1/notifications/:id` | both | session |
| `get_my_notifications` | `GET /v1/notifications` | both | session |
| `mark_all_notifications_read` | `POST /v1/notifications/read-all` | both | session |
| `mark_notification_read` | `POST /v1/notifications/:id/read` | both | session |
| `register_push_token` | `POST /v1/notifications/push-token` | both | session |

**Reports & lead capture** (2)

| RPC | Route | App | Auth |
|---|---|---|---|
| `create_find_me_request` | `POST /v1/find-me` | marketplace | **guest** |
| `report_listing` | `POST /v1/reports/listing` | marketplace | session |

Plus **11 routes for the 5 direct table/view reads**, which are not functions and so
have no catalog entry to generate from:

| Relation | Routes |
|---|---|
| `mobile_listings` | `GET /v1/listings` (the feed) · `GET /v1/listings/:id` (detail, with media) |
| `mobile_listing_media` | `GET /v1/listings/media?ids=a,b,c` — batched on purpose; fetching globally hit PostgREST's 1000-row cap and silently dropped photos |
| `mobile_sub_cities` | `GET /v1/geography/sub-cities` |
| `user_favorites` | `GET /v1/favorites` · `PUT`/`DELETE /v1/favorites/:listingId` |
| `saved_searches` | `GET`/`POST /v1/saved-searches` · `PATCH`/`DELETE /v1/saved-searches/:id` |

All eleven run inside the same `SET LOCAL ROLE` + `request.jwt.claims` transaction the
RPCs use, so RLS applies unchanged — `profile_id` comes from `auth.uid()` and never
from a request body.

---

## Appendix B — Verification matrix

| Area | Test | Phase |
|---|---|---|
| Schema parity | `prisma migrate diff` empty | 0 |
| Data parity | Row counts match on 59 tables; sequences advanced | 1 |
| `auth.uid()` shim | Claims set → correct uuid; RPC returns only caller's rows | 1 |
| Claim isolation | 200 parallel requests, 50 users, zero cross-talk | 3 ✅ |
| Identity parity | Zero profiles without `ba_user`; no duplicate Google accounts | 2 |
| Password continuity | Pre-migration password logs in, then rehashes | 2 |
| RBAC | Every `ROUTE_RULES` prefix × every role | 2 |
| Revocation | `revoked` blocks `/admin/*` immediately | 2 |
| RPC parity | ~~51~~ **84** routes; registry re-derived from the live catalog and from both apps' call sites | 3 ✅ |
| RPC payload parity | Recorded PostgREST fixtures diffed against REST | 3 → **11** (needs production data; the local replica has no data load) |
| Error codes | Every client error code producible — 53 of 56; 3 are dead keys | 3 ✅ |
| Direct-read scoping | Two users' fixtures; each sees only their own rows | 3 ✅ |
| Allow-list | Internal/admin functions are not reachable by naming them | 3 ✅ |
| Generated artefacts | Every generator re-run; committed output matches | 3 ✅ |
| Storage parity | Bucket-driven reconcile clean; count **and byte sizes** match the Phase 0 inventory | 4 ✅ |
| Storage visibility | Every document prefix routes to the private bucket; unknown prefixes default private; no document prefix fetchable through the CDN | 4 ✅ |
| Fail-closed storage | `storageObjectExists` returns false on error | 4 ✅ |
| Fail-closed documents | A missing `R2_DOCS_BUCKET` makes a document write throw, never fall back to the public bucket | 4 ✅ |
| Presign scope | A presigned PUT is valid for exactly one key, not a prefix | 4 ✅ |
| Private reads | Presigned document GET works and expires | 4 — **open**, needs `gezalink-docs` (findings §5) |
| SSE | Events arrive unbuffered; reconnect after 60s drop | 5 |
| SSE authz | Cross-user topic subscription refused | 5 |
| Cron | All 13 routes fire; `cron.job` empty; idempotent on double-fire | 9 ✅ all three, see phase-9-findings §1 (`cron.job` empty) and §0.2 (idempotency) |
| Backups | Restore drill + row-count check; RTO recorded | 10 |
| Mobile | `tsc --noEmit`, `eslint`, `npm test`, full manual pass per app | 8 |
| Session continuity | Existing mobile install stays logged in across the update | 8 |
| Load | p95 within 20% of the pre-cutover Supabase baseline — including `get_my_listings`, carried from Phase 3 | 11 |
