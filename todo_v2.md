# TODO — v2

## Mandatory 2FA for privileged staff

**Status:** deferred to v2 (decided 2026-10-20). A working implementation was built on 2026-10-19 and removed again so it can ship in v2. Today, 2FA is off unless `REQUIRE_2FA=true`, as committed in `3ddd570`.
**Audit reference:** `docs/oct_19/audit.md` H2 (and F5). Plan task `docs/oct_19/implementation_plan.md` P4.1.

### Why it matters

With `REQUIRE_2FA` unset, a password alone signs in `super_admin` and `city_finance`, who can verify deals and confirm payouts. Two further holes make even `REQUIRE_2FA=true` weaker than it looks:

1. **Better Auth's own endpoints bypass the portal login.** `/api/auth/*` is mounted publicly (`apps/portal/src/app/api/auth/[...all]/route.ts`). `POST /api/auth/sign-in/email`, Google, or phone OTP mints a session from one factor, whatever `/api/auth/login` decides.
2. **Factor 2 never checks factor 1.** `/api/auth/verify-2fa` accepts email + OTP on their own. `/api/auth/resend-2fa` sends an OTP to any staff address. So the emailed code alone signs you in. Without a password check it is not a second factor.

Fixing only the login route does not close either hole.

### Design (built and tested 2026-10-19)

1. **Enforce where every session is created.** In `packages/auth/src/index.ts`, `databaseHooks.session.create.before`: if the profile's role is in `MFA_REQUIRED_ROLES` (`super_admin`, `city_finance`; consider `city_admin`) and the call is not running inside an in-process MFA grant, `return false`. Better Auth then aborts the sign-in with no session. This covers password, email OTP, phone OTP, Google and sign-up alike.
2. **In-process grant.** A new `packages/auth/src/mfa.ts`:
   - `withMfaGrant(userId, fn)` / `hasMfaGrant(userId)` on an `AsyncLocalStorage`, pinned to `globalThis` via `Symbol.for(...)`. No HTTP caller can forge it.
   - Only `/api/auth/verify-2fa` calls `auth.api.signInEmailOTP` inside the grant, after checking both factors.
3. **Bind factor 1 to factor 2.**
   - `/api/auth/login`: after the password verifies, set a short-lived HMAC-signed cookie `gezalink.factor_one` = `<userId>.<expEpoch>.<hmac>`.
     - Key: `BETTER_AUTH_SECRET`, domain-separated (`gezalink:factor-one:v1:`).
     - Cookie: `httpOnly`, `sameSite: 'strict'`, `path: '/api/auth'`, 10 min (matches the OTP lifetime).
   - `/api/auth/verify-2fa`: refuse without a valid, unexpired proof for the same user. Clear the cookie on success.
   - `/api/auth/resend-2fa`: only send while the proof is valid.
4. **Login route.** `needs2fa = REQUIRE_2FA === 'true' || requiresMfa(profile.role)`. Keep the `REQUIRE_2FA` flag for other staff roles.
5. **Shared secret helper.** Move `requireSecret()` into `packages/auth/src/secret.ts` so `mfa.ts` and the auth instance share it. Make the dev-fallback warning print once.

The removed code is in the session scratchpad (`2fa-removed/`) only temporarily. Rebuild it from this description. It is about 150 lines plus tests.

### Tests to include

- Unit (`packages/auth/src/__tests__/mfa.test.ts`): `requiresMfa` role set; proof verifies for the same user before expiry; rejects another user, expiry, tampered signature, garbage; the grant exists only inside `withMfaGrant` and survives `await`.
- Integration (needs a DB): `POST /api/auth/sign-in/email` as a super_admin returns no session; `verify-2fa` without the factor-one cookie → 401; the full login → OTP → verify flow succeeds.

### Rollout checklist

- [ ] Email delivery works in production (`RESEND_API_KEY`, `EMAIL_FROM`). Otherwise privileged logins fail with 502.
- [ ] Revoke existing sessions of `super_admin` and `city_finance` at deploy (`revokeAllSessions(profileId)` from `@Gezalink/auth/admin`). Sessions minted before the change stay valid up to 7 days otherwise.
- [ ] Privileged accounts can no longer sign in to the mobile apps (the hook refuses those sessions too). Confirm that is intended.
- [ ] Per-account login lockout (5 failures → 15 min) in addition to the per-IP limiter, and fail fast at portal boot in production when `REDIS_URL` is missing. Today rate limiting silently turns off. (Audit H2; plan P4.1 steps 2–3.)
- [ ] Update `temporary-development-bypass.md` and CLAUDE.md.
