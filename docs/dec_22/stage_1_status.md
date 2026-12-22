# Stage 1 status (2026-12-22)

Built and tested locally. **Not committed, not deployed: SEC-01 is still open in production until the release.**

| Phase | State | What |
|---|---|---|
| 1.1 | Done | `20261231100000_v2_close_v1_writes`: nine stubs, one signature each. Tests `v1-writes-closed.db.test.ts`, a 410 test in `idor-sweep.test.ts`. |
| 1.2 | **Not run: needs the owner's go-ahead** | `sec01_production_check.sql` (read only), verified on a scratch database against the old functions. |
| 1.3 | Done | `apps/api/src/__tests__/client-writers.db.test.ts`; checked that an unlisted writer, direct or indirect, fails it. |
| 1.4 | Done | `20261231110000_v2_avatar_key`, `avatar-key.db.test.ts`. Only `update_my_avatar` writes `avatar_url` in SQL, so Google sign-in is unaffected. |

## Verification
Throwaway Postgres 17, `ci/roles.sql` + `migrate deploy`: `packages/api` 4280 passed (9 skipped), `apps/api` 677 passed, `core-sdk` 416, `api-client` 285, `pnpm type-check` clean, `pnpm generate:api` no change.
`verify-legacy-sweep.sh` still fails with the hits it had before this stage (CI-01, phase 2.2).

## Deviations
- **`infra/postgres/extracted/` not re-extracted.** It records production; a scratch extraction would replace that record. Re-extract after the release. `error-contract.test.ts` was run against a simulated post-release extraction and passes.
- `service.db.test.ts`: the test of `owner_update_listing` writing one price-history row was removed (the function no longer writes).
- Before stubbing: portal, API and app source have no caller of the nine. The **production usage log was not checked** (part of 1.2).

## Release (its own window)
1. Run 1.2 first, so the evidence is read before anything changes.
2. Apply the two migrations (`prisma migrate deploy` with `DIRECT_URL` inline). No image change is required: the deployed `apps/api` already maps `gone_upgrade_required` to 410. `invalid_avatar_key` answers 422.
3. Check one retired route returns 410, then re-extract the SQL surface.

## 1.2 commands (production, read only)
    docker exec -i gezalink-prod-postgres-1 psql -U postgres -d gezalink -v ON_ERROR_STOP=1 < docs/dec_22/sec01_production_check.sql
    infra/scripts/v1-endpoint-usage.sh --days 20 --route-like /owner --docker api     # on the server; sampled, so no lines is not proof

**Result:** not yet run.
