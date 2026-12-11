# Dec-8 remediation: verification of finished modules

Checked 2026-12-08 on branch `v2/overnight-20261130` at `bd11877`. No code was changed. Only M1 is marked done in `docs/dec_8/STATUS.md` (commits `e57b179`, `0dea2b5`), so only its four findings are re-checked. Each check re-runs the evidence the finding in `AUDIT_REPORT.md` gave, plus the module's tests.

| Finding | Verdict |
|---|---|
| BUG-001: rate-limit tables name a dead path, miss SMS and reset endpoints | **Fixed** |
| BUG-002: portal exposes Better Auth without the Redis limits | **Fixed** |
| GAP-004: auth limits fail open, `REDIS_URL` optional | **Partly fixed** |
| COMP-002: rate-limit windows defined twice | **Fixed** |

## BUG-001: Fixed

The audit's evidence: both tables key `/forget-password`, which Better Auth 1.7.30 does not serve, and `/phone-number/request-password-reset` plus ten other code-sending or code-checking paths have no rule.

```
$ git grep -n "forget-password" -- apps packages ':!*.test.ts' ':!*.md'
packages/api/src/auth-limits.ts:113:  '/forget-password/email-otp': { field: 'email', ... failClosed: true },
packages/auth/src/index.ts:474:        // Better Auth 1.7.30 paths (dec-8 M1): there is no `/forget-password`; ...
(plus comments in forgot-password/page.tsx, client.ts, public/auth.ts)
```

The bare `/forget-password` key is gone. The one remaining match is `/forget-password/email-otp`, the email-OTP plugin's own route. It is in the audit's own list of paths that need a rule, and the live-path test below confirms it is real.

Rules now in `packages/api/src/auth-limits.ts` (`AUTH_LIMITS`): the 11 paths the audit named all have one, plus `/email-otp/change-email` and `/reset-password`. Every path that sends an SMS or an email carries `failClosed: true`.

- `/phone-number/request-password-reset` (line ~99)
- `/phone-number/reset-password`
- `/sign-in/phone-number`
- `/email-otp/request-password-reset`
- `/forget-password/email-otp`
- `/email-otp/request-email-change`
- `/email-otp/check-verification-otp`
- `/email-otp/verify-email`
- `/email-otp/reset-password`
- `/sign-in/email-otp`
- `/send-verification-email`
- `/request-password-reset` (the corrected key)

The in-process Better Auth limiter (`packages/auth/src/index.ts:470-480`) was corrected too. `/request-password-reset`, `/phone-number/request-password-reset`, `/email-otp/request-password-reset`, `/email-otp/request-email-change` and `/send-verification-email` are keyed, and `/forget-password` is removed.

The trailing-slash point is closed. `normalizeAuthPath` percent-decodes, lower-cases and collapses and strips slashes before matching, so the match no longer depends on `skipTrailingSlashes: false`. A POST with no rule meets `GENERIC_POST_LIMIT` (300 an hour per IP), so the table is deny-by-default.

The audit's requested test exists: `packages/api/src/__tests__/auth-limits-coverage.test.ts`. It builds `createGezalinkAuth(...)`, lists `instance.api` paths, and fails on a rule for a dead path, or on a sensitive-looking live path with neither a rule nor a stated reason in `GENERIC_BY_DESIGN`.

```
$ pnpm --filter @Gezalink/api test -- auth-limits
 ✓ src/__tests__/auth-limits-coverage.test.ts (19 tests)
 Test Files  1 passed (1)   Tests  19 passed (19)

$ pnpm --filter @Gezalink/api-server test -- auth-limits
 ✓ src/__tests__/auth-limits.test.ts (8 tests)
 Test Files  1 passed (1)   Tests  8 passed (8)
```

The audit's runtime claim (the route list of the installed `better-auth@1.7.30`) was re-checked indirectly. The coverage test enumerates the paths of the installed instance, and a rule for a path that does not exist fails it. I did not re-read `dist/api/routes/*.mjs` by hand.

## BUG-002: Fixed

The audit's evidence: the portal's `/api/auth/[...all]` handler was `auth.handler(request)` alone, and `authRequestAllowed` was called only from `apps/api/src/server.ts:132`.

```
$ git grep -n "authRequestAllowed" -- apps/portal/src packages/api/src/public ':!*test*'
apps/portal/src/app/api/auth/[...all]/route.ts:23:import { authRequestAllowed } from '@Gezalink/api/auth-limits';
apps/portal/src/app/api/auth/[...all]/route.ts:35:  if (!(await authRequestAllowed(path, body, clientIpFrom(request.headers.get('x-forwarded-for'))))) {
```

`apps/portal/src/app/api/auth/[...all]/route.ts:32-39`: `POST` strips `/api/auth`, reads a clone of the JSON body, calls `authRequestAllowed` and answers 429 `rate_limited` before `auth.handler`. `GET` still goes straight to Better Auth, which is by design (GETs are never limited). The per-IP key is `clientIpFrom(x-forwarded-for)`, as the audit asked, not the first header entry. `apps/api/src/server.ts:132` calls the same function, which is now imported from `@Gezalink/api/auth-limits` (`apps/api/src/auth-limits.ts` is a re-export), so there is one table.

```
$ pnpm --filter @Gezalink/portal test -- route.test
 ✓ src/app/api/auth/[...all]/route.test.ts (6 tests)
 ✓ src/app/api/auth/login/route.test.ts (14 tests)
```

Not verified: the module's manual check (four requests to `/phone-number/request-password-reset` for one number, the fourth is 429, on a scratch API and on a running portal). I did not run it, and the M1 commit says it did not either. The unit tests exercise the real table with a counting limiter, not Redis.

## GAP-004: Partly fixed

The audit gave three fixes (items 1, 2 and 4). Item 3 is an extra change M1 made to keep item 2 from breaking.

1. **`REDIS_URL` fatal in production for `apps/api`: done.** `apps/api/src/env.ts:48-53` lists `REDIS_URL` in `FATAL_IN_PRODUCTION`, so `loadEnv` throws at boot without it.
2. **Fail closed on the OTP-send paths when Redis errors: done.** `packages/api/src/redis.ts` `slidingWindowAllow(key, limit, windowMs, { failClosed })` returns `false` when `eval` throws. It also returns `false` when no client exists in production, and it stays open in dev. The 8 send paths carry `failClosed: true`, and the test asserts that no other rule does.
3. **The cold-start race the audit named (`enableOfflineQueue: false`) is handled.** `getRedis()` now waits up to 1.5 s for `ready` once, when it creates the client (`redis.ts` diff). This is a deviation, recorded in `docs/dec_8/deviations.md`.
4. **Alert through the health route when the limiter has failed open: not done.** `git grep -nE "failing open|failed open|limiter" apps/api/src/routes/internal` returns nothing. The limiter still only logs `console.warn` on failure. This is the part that leaves the finding partly fixed. Operators learn of a Redis outage on the non-SMS windows (sign-in, verify, generic) only from logs.

The audit's other sentence, that the in-memory Better Auth limiter is "the backstop" with no per-phone key, is unchanged. It is now a second layer behind a closed-failing first layer for the paths that cost money.

## COMP-002: Fixed

```
$ git grep -nE "'(otp-request|otp-verify|account-create|password-signin|password-reset)'" -- apps packages ':!*.test.ts'
packages/api/src/auth-limits.ts:36:  otpRequest: { key: 'otp-request', limit: 3, windowMs: 10 * MINUTE },
packages/api/src/auth-limits.ts:39:  otpVerify: { key: 'otp-verify', limit: 5, windowMs: 10 * MINUTE },
packages/api/src/auth-limits.ts:46:  accountCreate: { key: 'account-create', limit: 3, windowMs: HOUR },
packages/api/src/auth-limits.ts:48:  passwordSignIn: { key: 'password-signin', limit: 10, windowMs: 10 * MINUTE },
packages/api/src/auth-limits.ts:50:  passwordReset: { key: 'password-reset', limit: 3, windowMs: 15 * MINUTE },
```

Each key is defined once. `packages/api/src/public/rate-limit.ts` builds `getOtpRequestLimit`, `getOtpVerifyLimit`, `getAccountCreateLimit`, `getPasswordSignInLimit` and `getPasswordResetLimit` from `AUTH_WINDOWS`. The `account-create` disagreement (2 against 3 an hour) is resolved to 3, which the deviations file records. The Server Action sign-up therefore allows one more attempt an hour than before.

## Other modules

M2 to M11 are not started (see STATUS.md), so there is nothing to verify for them.
