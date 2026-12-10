# TODO — v2

## Staff 2FA: deploy-time items still open

Mandatory 2FA for the staff roles (`admin`, `moderator`, `finance`) is live in code: see `packages/auth/src/two-factor-policy.ts`, the `session.create.before` hook, `login-lockout.ts` and `boot-env.ts`. Only operations remain:

- [ ] Email delivery works on the portal host (`RESEND_API_KEY`, `EMAIL_FROM`). Otherwise the staff roles cannot sign in at all (logins fail with 502).
- [ ] `REDIS_URL` is set on the portal host. The portal refuses to start in production without it.
- [ ] Revoke existing sessions of the staff roles at deploy (`revokeAllSessions(profileId)` from `@Gezalink/auth/admin`). Sessions minted before the change stay valid up to 7 days otherwise.
