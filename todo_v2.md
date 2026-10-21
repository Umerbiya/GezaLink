# TODO — v2

## Mandatory 2FA: deploy-time items still open

Mandatory 2FA for `super_admin`, `city_admin` and `city_finance` shipped in Phase 4 (P4.1) and is live in production code: see `packages/auth/src/two-factor-policy.ts`, the `session.create.before` hook, `login-lockout.ts` and `boot-env.ts`. Only operations remain:

- [ ] Email delivery works on the portal host (`RESEND_API_KEY`, `EMAIL_FROM`). Otherwise the three privileged roles cannot sign in at all (logins fail with 502).
- [ ] `REDIS_URL` is set on the portal host. The portal refuses to start in production without it.
- [ ] Revoke existing sessions of the three privileged roles at deploy (`revokeAllSessions(profileId)` from `@Gezalink/auth/admin`). Sessions minted before the change stay valid up to 7 days otherwise.

Privileged accounts can no longer sign in to the mobile apps by password; accepted in `docs/oct_19/phase4_status.md`, decision 4.
