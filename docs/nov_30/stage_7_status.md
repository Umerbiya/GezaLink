# Stage 7 status: hardening and launch

Updated as each phase lands. Plan: `implementation_plan/stage-7-launch.md`. Where the plan and the code disagree, the code wins and the deviation is recorded here.

## S7.1 Security review

**Built on the S2.5 baseline plus S3.1 to S6.6, not on production.** The findings, fixes and the accepted list are in `security_review.md`. The migration `20261214100000_v2_security_review` changes grants and one function; it applies cleanly on a database built the way CI builds one (`roles.sql` + `migrate deploy`, 22 migrations, scratch database `gezalink_s71_ci` on port 55432, `gezalink:devpassword`).

### Shipped

| Layer | What |
|---|---|
| DB migration | Revokes UPDATE / DELETE / TRUNCATE on the 14 money tables from `service_role`, `authenticated`, `anon`, `PUBLIC`; grants `service_role` the three invoice PDF columns. `report_listing` enforces `listing.report` (discoverable listing; signed-in caller an active `user` who is not the lister). |
| Service | `submitOffer` / `requestViewing` spend the message window (`rate_limited`). `clientIpFrom` (`packages/api/src/ratelimit.ts`) keys per-IP limits on the trusted hop; `public/rate-limit.ts` and `public/report-listing.ts` use it / map the new refusals. |
| apps/api | `auth-limits.ts`: Redis windows per phone, email and IP in front of Better Auth's OTP, sign-up, sign-in and reset endpoints. `trustProxy` trusts one hop. `invoice_not_found` / `subscription_not_found` are 404. |
| Portal | CSP: presign origin in `img-src` / `connect-src` (build arg `STORAGE_PRESIGN_ORIGIN`), `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`. Staff auth routes use `clientIpFrom`. Copy `offers.errors.rate_limited`, `viewings.errors.rate_limited` (en, am). |
| App | Copy `offerError.rate_limited`, `viewingError.rate_limited` (en, am) and the two error maps. No dependency change (see deviations). |
| Dependencies | `better-auth` / `@better-auth/expo` 1.7.30 (server), `next` / `eslint-config-next` 16.4.6, `@tiptap/*` ^3.30.5, `fastify` ^5.12.6; root `pnpm.overrides` for `next`, `proxy-addr`, `qs`, `body-parser`, `ip-address`. |
| Tests | `apps/api` `idor-sweep.test.ts` (database) and `auth-limits.test.ts`; `packages/api` `security-review.db.test.ts`, `geography-permissions.test.ts`, the v2 prefixes in `storage-routing.test.ts`, the rate-limit cases in `offers.db.test.ts` / `viewings.db.test.ts`. |
| Tooling | `scripts/matrix-coverage.ts` (the coverage report; its output is the appendix of `security_review.md`). |
| Infra | `apps/portal/Dockerfile` build arg, `infra/docker-compose.prod.yml` (required), `infra/.env.example`. |
| Docs | `security_review.md` (new), note 18 of `docs/architecture/permission-matrix.md`, `amharic_review.md`. |

### Deviations

1. **The IDOR sweep authenticates through the test identity hook, not a minted session token.** As every `apps/api` contract suite does, `resolveIdentity` is replaced by one that reads `x-test-user`; everything after it (the route, `withUser`, row security, the service, the SQL doors) is the real stack. Session-token handling itself is Better Auth's and is not what an IDOR test probes.
2. **Money concurrency "against production-like data" was not run**: there is no staging database (the Stage 4 gate's finding). The three concurrency suites pass on the scratch database with the new grants. Owned by S7.2.
3. **The test harness writes fixtures as the connecting superuser** (`module-harness.ts` `asService`, `db-harness.ts`'s guard probe), no longer as `service_role`, because `service_role` lost UPDATE on the money tables. A test about `service_role` itself sets the role explicitly.
4. **Captcha (Turnstile) not added**: the plan makes it conditional on seen OTP abuse; F2's limits bound the cost.
5. **`marketplace-app` dependencies not changed**: its `package.json` and lockfile carry someone else's uncommitted changes in this tree. Bump `better-auth` with the S7.4 release.
6. **`pnpm audit` does not finish** with pnpm 9.15 on this lockfile; the dependency audit used OSV over every `name@version` in `pnpm-lock.yaml` instead.

### Open

- Portal production build with Next 16.4.6 not run on the server; run `docker build -f apps/portal/Dockerfile .` with `STORAGE_PRESIGN_ORIGIN` set before the release.
- The accepted list (A1 to A8 of `security_review.md`); A1 (a SQL check of order amounts) before S7.5 switches billing on.
- Nothing is on production.

### Verification (2026-12-08)

- `pnpm type-check` and `pnpm lint` pass (warnings only, none in S7.1 files).
- `pnpm test` without a database: every package passes after two stale `apps/api` pins from S6.4 were moved (`identity-contracts.test.ts` lists the nine identity endpoints, `error-contract.test.ts` counts 123 client codes; both were failing before S7.1).
- With `DATABASE_URL` on `gezalink_s71_ci`: `packages/api` `*.db.test.ts` 1,066 tests pass (one ledger test now sets `service_role` explicitly); `apps/api` 27 files, all pass, including the IDOR sweep and `claim-isolation`.
- `pnpm generate:api`: no change to the generated files.
- `apps/portal` production build passes on Next 16.4.6 (database unreachable, as in the Docker build).
- `marketplace-app`: `tsc` clean, `jest` 483 pass, `eslint` 0 errors (one warning in the generated `.expo/types/router.d.ts`).
- `infra/scripts/verify-legacy-sweep.sh` reports `marketplace-app/src/i18n/messages.ts` at 68 hits against 67 pinned. That file is untouched here; the drift dates from S6.5 (`953c114`) and is left for its owner.
