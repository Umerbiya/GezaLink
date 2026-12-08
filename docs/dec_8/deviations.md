# Dec-8 remediation: deviations from the plan

## M1: Auth rate limits that match the real endpoints

- **`failClosed` with no `REDIS_URL`.** The module says a code-sending rule answers `false` with Redis "absent or erroring". Taken literally, `pnpm dev` with no Redis container could never send an OTP. `slidingWindowAllow(..., { failClosed: true })` answers `false` on an `eval` error everywhere, and when `REDIS_URL` is unset only in production (where `apps/api` now refuses to boot without it and the portal already exits). Unset in dev stays open.
- **Cold-start race.** `getRedis()` built the ioredis client and returned it before the socket was up, and `enableOfflineQueue: false` makes a command sent then throw. With `failClosed` that would 429 the first SMS after every boot. `getRedis()` now waits for `ready` (at most 1.5 s) once, when the client is created. Fail-open callers are unaffected apart from that one wait.
- **Generic POST window is 300 an hour per IP, not the suggested 120.** Many Ethiopian users share one carrier IP (the table's own header says so), and the generic window also counts sign-out and profile updates. Every path that costs money has its own rule, so the generic one only has to stop abuse of an unlisted endpoint.
- **`account-create` is 3 an hour.** `public/rate-limit.ts` said 2 and `auth-limits.ts` said 3 on the same Redis key. The looser one is kept (`AUTH_WINDOWS.accountCreate`), so the Server Action sign-up now allows one more attempt an hour.
- **`REDIS_URL` is in `FATAL_IN_PRODUCTION`** in `apps/api/src/env.ts` rather than a separate throw, so the message lists it with the other required variables.
- **Extra windows.** Rules were added for `/email-otp/change-email` (keyed on `newEmail`) and `/reset-password` (the token is the secret, so only the IP window applies), beyond the list in the module, because both check a code or reset a password.
- **`customRules`** in `packages/auth/src/index.ts` also gained `/phone-number/request-password-reset`, `/email-otp/request-email-change` and `/send-verification-email`, not only the corrected `/request-password-reset` key.
- **Not run:** the manual check (four reset requests for one number, the fourth is 429, on a scratch API and a running portal). No scratch Redis, API or portal was started.
