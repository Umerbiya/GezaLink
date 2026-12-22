# 10. Tests and verification (2026-12-22)

Database suites ran against a throwaway `postgres:17` container built with `ci/roles.sql` + `prisma migrate deploy`, stopped afterwards. Redis was unset.

| Check | Result |
|---|---|
| `packages/api` | 4,274 passed, 9 skipped (1 file skipped) |
| `apps/api` | 673 passed |
| `apps/portal` | 881 passed |
| `core-sdk` / `api-client` / `auth` / `scheduler` | 416 / 285 / 37 / 15 passed |
| `packages/database` | 23 passed, 1 skipped (PR-only check) |
| `marketplace-app` jest, tsc, eslint | 596 passed; clean; clean |
| `pnpm type-check` | pass |
| `pnpm lint` | **not verified for portal**: broken `eslint-plugin-import` link in local `node_modules` (environment, not code). Other packages pass. |
| `verify-legacy-sweep.sh` | **fails** (CI-01): new hit in `marketplace-app/src/lib/roles.test.ts`; stale pins for three files |
| `pnpm audit --prod` | 105 advisories (DEP-01) |

**Not run:** `pnpm build`, Docker images, `expo export`, Maestro, Lighthouse, load tests, any production or external-service check.

## Coverage gaps

- **TEST-01:** no test says a retired write path must be closed. `registry.test.ts` expects the `owner_*` routes and `idor-sweep.test.ts` only checks a stranger is refused, so SEC-01 passes everything.
- No automated browser or device end-to-end of publish → moderate → discover → contact across clients.
- Offers and viewings have database tests but no member-session run.
