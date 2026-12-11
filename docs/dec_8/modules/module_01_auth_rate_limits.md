# Module 1: Auth rate limits that match the real endpoints

You are fixing a security gap in the rate limits that sit in front of Better Auth. Resolves BUG-001, BUG-002, GAP-004, COMP-002 of the audit.

## Context and goal

Better Auth 1.7.30 is mounted twice: on `apps/api` at `/v1/auth/*` (`apps/api/src/server.ts:129-134`, which calls `authRequestAllowed`) and on the portal at `/api/auth/*` (`apps/portal/src/app/api/auth/[...all]/route.ts:24-25`, a bare `auth.handler(request)`). Goal: one rate-limit table, applied by both, whose keys are real Better Auth paths, with deny-by-default and fail-closed behaviour on the paths that cost money (SMS, email).

Evidence you must re-check before editing:
- `apps/api/src/auth-limits.ts:59-63` and `packages/auth/src/index.ts:470-475` key `/forget-password`. In `node_modules/.pnpm/better-auth@1.7.30*/node_modules/better-auth/dist/api/routes/*.mjs` the route is `/request-password-reset`; there is no `/forget-password` (only the email-OTP plugin's `/forget-password/email-otp`).
- Not covered by `AUTH_LIMITS` (`auth-limits.ts:29-69`): `/phone-number/request-password-reset` (sends an SMS through `sendPasswordResetOTP`, `packages/auth/src/index.ts:279`), `/phone-number/reset-password`, `/sign-in/phone-number`, `/email-otp/request-password-reset`, `/forget-password/email-otp`, `/email-otp/request-email-change`, `/email-otp/check-verification-otp`, `/email-otp/verify-email`, `/email-otp/reset-password`, `/sign-in/email-otp`, `/send-verification-email`. Confirm each against `dist/plugins/{phone-number,email-otp}/*.mjs`.
- The path is matched exactly (`AUTH_LIMITS[path]`, `auth-limits.ts:87-88`); only Better Auth's `skipTrailingSlashes: false` default keeps `/phone-number/send-otp/` from bypassing it.
- `apps/api/src/env.ts:85-91` only warns when `REDIS_URL` is unset in production; `packages/api/src/redis.ts:119-137` fails open on a missing client, an `eval` error, and (`enableOfflineQueue: false`, line 90) before the first connection is ready.
- The same keys are defined a second time with different numbers in `packages/api/src/public/rate-limit.ts:66-72` (`account-create` is 2 per hour there and 3 per hour in `auth-limits.ts:50`, on the same Redis key).

## Target files

- Create `packages/api/src/auth-limits.ts`: `AUTH_LIMITS`, `normalizeAuthPath`, `authRequestAllowed(path, body, ip, allow?)`. Add `"./auth-limits": "./src/auth-limits.ts"` to `packages/api/package.json` `exports`.
- Modify `apps/api/src/auth-limits.ts` (re-export from `@Gezalink/api/auth-limits`, or delete and fix the import in `server.ts`), `apps/api/src/server.ts:129-134`, `apps/api/src/env.ts:85-91`.
- Modify `apps/portal/src/app/api/auth/[...all]/route.ts`.
- Modify `packages/auth/src/index.ts:463-476` (`customRules` keys only).
- Modify `packages/api/src/redis.ts` (`slidingWindowAllow` gains an optional `{ failClosed?: boolean }`; default stays fail-open) and `packages/api/src/public/rate-limit.ts:66-72` (read the shared windows instead of redefining them).
- Tests: extend `apps/api/src/__tests__/auth-limits.test.ts`; create `packages/api/src/__tests__/auth-limits-coverage.test.ts`; add a test next to the portal route (see `apps/portal/src/app/api/auth/login/route.test.ts` for how it mocks `@Gezalink/api/ratelimit`, which needs `clientIpFrom`).

## Steps

1. Move the table to `packages/api`. Correct `/forget-password` to `/request-password-reset`. Add a rule (per-identifier windows plus a per-IP window, numbers modelled on the existing `send-otp` / `send-verification-otp` / `sign-in/email` rows) for every path listed above.
2. Add `failClosed: true` to rules whose request sends an SMS or an email (`/phone-number/send-otp`, `/phone-number/request-password-reset`, `/email-otp/send-verification-otp`, `/email-otp/request-password-reset`, `/forget-password/email-otp`, `/email-otp/request-email-change`, `/request-password-reset`, `/send-verification-email`). With Redis absent or erroring, `authRequestAllowed` answers `false` for those rules only.
3. Deny-by-default: a `POST` under the auth base path with no rule gets a generic per-IP window (suggest 120 per hour). Normalize before matching: strip trailing slashes, collapse repeated slashes, lower-case. `GET` requests and `/callback/*`, `/jwks`, `/token`, `/get-session` are never limited.
4. Portal route: `POST` clones the request (`request.clone()`), parses the JSON body defensively, calls `authRequestAllowed(path, body, clientIpFrom(x-forwarded-for))`, and answers `429 { data: null, error: 'rate_limited', message: 'rate_limited' }` (the shape `apps/api` uses). The path is the part after `/api/auth`.
5. `apps/api/src/env.ts`: in production a missing `REDIS_URL` throws with a clear message; keep the warning elsewhere. Update the comment block above it.
6. Update `customRules` to the corrected paths.
7. `public/rate-limit.ts`: make `getOtpRequestLimit`, `getOtpVerifyLimit`, `getAccountCreateLimit`, `getPasswordSignInLimit`, `getPasswordResetLimit` derive their numbers from the shared table so a key has one definition.

## Constraints

- Only the files above. Do not change Better Auth plugin configuration, session handling, 2FA, or the portal's `login`, `verify-2fa` and `resend-2fa` routes.
- Keep `apps/api`'s per-IP key on `req.ip` (one trusted proxy hop) and the portal's on `clientIpFrom`; never key on the first `x-forwarded-for` entry.
- No change to user-facing copy beyond reusing the existing `rate_limited` mapping.

## Acceptance criteria

- A test builds the real auth instance, enumerates its endpoint paths, and fails when a path whose name contains `otp`, `password`, `verify`, `sign-in`, `sign-up` or `email` is neither in `AUTH_LIMITS` nor covered by the deny-by-default rule.
- Tests: trailing slash, double slash and upper-case variants of `/phone-number/send-otp` are limited; a stubbed `allow` returning `false` for the per-phone window yields 429 on `/phone-number/request-password-reset` through both the API handler and the portal handler; a Redis outage yields 429 for a `failClosed` rule and "allowed" for `/sign-in/email`.
- `pnpm --filter @Gezalink/api test -- auth-limits`, `pnpm --filter @Gezalink/api-server test -- auth-limits route-surface`, `pnpm --filter @Gezalink/portal test`, then the baseline commands, all pass.
- Manual (scratch API + Redis): four calls to `/v1/auth/phone-number/request-password-reset` for one number, the fourth is 429; the same on `/api/auth/...` of a running portal. Say which of these you could not run.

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
