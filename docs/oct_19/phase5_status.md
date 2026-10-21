# Phase 5 status (2026-10-21)

Committed on `chore/phase-5-owner-authz-validation-leftovers`. Applied to the **self-hosted replica (port 55433) only**; the three Phase 5 migrations are **not yet on production**. Plan: `docs/oct_19/implementation_plan.md` §Phase 5 and §P6.1.

| Task | State | Where |
|---|---|---|
| P5.1 ship Phases 2–4 | Phases 2–4 committed and in production (2026-10-20). Open: portal host env, mobile builds, guard-mode flips (see below). | `phase4_status.md` §Production rollout |
| P5.2 `public/*` and cron under the authorization scan | Done. `public-actions-permissions.test.ts` scans the 19 `'use server'` modules in `public/` (every export reaches the matrix or carries `// permissions: n/a — <reason>`; a stale opt-out fails) and the 13 cron modules. Rows `owner_listing.create\|edit\|media\|verify\|read`; owner actions go through `public/owner-authz.ts`. A blocked or revoked owner or broker can no longer write (denial is `UNAUTHORIZED`, as before). `uploadPublicSubmissionFile` (anonymous R2 write, no caller in the repo) now takes the 10/h per-IP upload limit; deleting it is the better fix if `/submit` is gone. | `public-actions-permissions.test.ts`, `owner-authorization.test.ts`, `permission-matrix.md` |
| P5.3 guest-offer finish | Done. `guestOffer` namespace in `en.json`/`am.json`; `cancelGuestOfferDraft` (row `offer.guest_cancel`); `resendGuestOfferLink` behind a per-offer limiter (`link_rate_limited`); link expiry, Resend and Cancel on the Offers tab. **The Amharic was written by the assistant, not a speaker: it needs review before the mobile/web release.** | `20261024100000`, `20261024110000`, `domain/guest-offers.ts` |
| P5.4 money input at the boundary | Done. `core-sdk/validators/finance-input.ts` (`moneyAmount`, `fractionField`), `validateInput` after authorization and before SQL, `AppError.fields`. Six mutating actions that wrote no `audit_logs` row now do (`updateListing`, `clearListingDeal`, `toggleBrokerStatus`, `rejectBrokerApplication`, `uploadOwnershipDocument`, `uploadIdentityDocument`); `audit-coverage.test.ts` keeps it so. `approveBoostRequest` takes only an id, so only the id is validated. | `validate-input.ts`, `finance-input.test.ts`, `money-input-boundary.test.ts` |
| P5.5 stale docs | Done. `todo_v2.md` 2FA section removed; `phase2_status.md` decisions 1–4 resolved. **`data.md` is still in history (`50ed930`, `d68a916`) with a shared test password for six seeded `*@Gezalink.test` accounts. Not rewritten (branches are on `origin`); rotate if any exists on a reachable environment.** | |
| P5.6 leftovers | Done. B2: `contact_attempt_ttl_hours` default raised to 24 (new config version only if the newest row is still 2). B3: `call_center_*` names are permanent (released builds read them). `is_active` is a documented product flag (`settled-decisions.test.ts`). Web owner offer response not built. A3: SQL `listing_is_discoverable` / `listing_accepts_offers` mirrored by `listing-visibility.ts`, pinned by `listing-visibility.db.test.ts`. | `20261025100000` |
| P5.7 `any` ratchet | Ratchet done (95 `as any`, 176 `catch (e: any)`; the test also fails when the count falls without the constant being lowered). Fixing is incremental by design (P6.5). | `any-ratchet.test.ts` |

## Verification (2026-10-21, P6.1)
- `pnpm type-check`: clean (9 tasks).
- `pnpm test`: all green. `packages/api` 5983 passed, 452 skipped (the database suites); `apps/api` 282; portal 177; core-sdk 114; auth 22; api-client 67; scheduler 4.
- Database suites against the replica on 55433 with a **superuser** `DATABASE_URL` (the P2.1/P2.4 suites `SET ROLE postgres`): 31 files, **443 passed, 0 failed**. That includes the P5.3 cancel case in `guest-offers.db.test.ts`, which had never run before, and the SQL-vs-TypeScript pin in `listing-visibility.db.test.ts`.
- With the app role (what `infra/scripts/verify-phase3.sh` uses) 21 of those fail with `permission denied to set role "postgres"`. That is the gate's connection role, not the code: the test files are unchanged since Phase 2. Fixing the gate (or the tests) is open.
- The dev replica on 55432 is stale (last migration 2026-09-25) and was not used.
- Fixed on the way (P6.3): `api-client` "covers 87 routes" hard-coded a count that had drifted to 91; it now checks the table is non-empty and every name is a snake_case RPC name.

## Production actions still open, in order
1. `migrate deploy` `20261024100000`, `20261024110000`, `20261025100000` (inline `DIRECT_URL`; the first commits before the second). Confirm `migrate status` and `infra/scripts/verify-schema-drift.sh` are clean.
2. Re-extract `infra/postgres/extracted/` (still has the old predicates, the 2 h fallback, and no `cancel_guest_offer_draft`), `pnpm generate:api`, commit.
3. Portal host: `REDIS_URL`, `EMAIL_FROM`, `RESEND_API_KEY` before it restarts.
4. Ship both mobile builds; have the Amharic guest-offer copy reviewed.
5. After 7 clean days of `infra/scripts/check-transition-violations.sh`, flip `workflow_guard_mode` to `enforce`: listing, then deal and payout, then agreement and code.

## P6.4 sign-off record (human steps)

| Item | State |
|---|---|
| Amharic `guestOffer.*` review | **Pending.** Sheet: `amharic_review_guestoffer.md`. Reviewer: ______ Date: ______ |
| Test-account password rotation | **Pending.** Repo no longer hard-codes it (`scripts/sync-auth-users.ts` takes `SEED_ACCOUNT_PASSWORD`). Rotate or delete the `*@Gezalink.test` accounts per environment: ______ |
