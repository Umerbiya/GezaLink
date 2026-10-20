# Phase 3 status (2026-10-21)

All of it is applied to the **self-hosted replica only**; nothing has touched production. Branch `chore/phase-2-matrix-and-migrations`, uncommitted. Plan: `docs/oct_19/implementation_plan.md` §Phase 3.

| Task | State | Where |
|---|---|---|
| P3.1 deal correction | Done. `correction_requested` and `abandoned` states; `requestDealCorrection` (was `rejectDeal`), SQL `resubmit_broker_deal` and `abandon_deal`; routes `POST /v1/broker/deals/:id/resubmit` and `/abandon`; partner-app "Fix" bucket and correction panel on the deal screen; portal panel on `/admin/transactions/[id]`. | `20261021100000`, `20261021120000`, `20261021130000` |
| P3.2 listing withdrawal | Done. Both SQL deletes close the listing first (cascade fires); the cascade now also ends accepted offers that never became a deal and releases the reservation; `listing_has_live_deal`; `offers_listing_id_fkey` is RESTRICT. Admin close/delete refuse the same way. | `20261021140000` |
| P3.3 guest offers | **Not built. Needs a business decision** (the plan says design sign-off first). See below. | – |
| P3.4 leases | Done. `lease_contracts` gains `transaction_id` (unique), `customer_id`, `closed_by_id` (FK to `profiles`); the old SubCity-Admin FK column is gone (fixes E3). Renewal cron resolves the tenant from `customer_id`, falls back to SMS. Verified against the replica with a real cron run. | `20261021110000` |
| P3.5 waiting requirements | Done. SQL `_assign_waiting_requirements`; called on advisor create / role change / reactivate / unblock; hourly `advisor-backfill` cron (lock 2014). | `20261021150000` |
| P3.6 outbox | Done. Handler registry (`apps/api/src/jobs/handlers.ts`), `drain.ts`, `deferred_at`, `GET /internal/jobs/stats`. `erpnext.*` is parked once; failing handlers retry 5 times then park. No producer writes `job_outbox` yet (P1.4 shipped the after-commit route instead), so the two push handlers are registered for the first producer. | `20261021160000` (conditional: the table comes from `infra/postgres/selfhost/10-transform.sql`) |
| P3.7 web listing report | Done. `public/report-listing.ts` calls the same `report_listing` RPC as mobile; guests allowed, 5/hour by IP or user; idempotent for a signed-in reporter. | – |

## Verification
- `pnpm type-check`: clean.
- `packages/api` vitest against the replica **and** against a throwaway `postgres:17` built from `roles.sql` + `prisma migrate deploy`: 5717 passed. New suites: deals (P3.1, P3.4), `listing-withdrawal.db`, `waiting-requirements.db`, `report-listing`.
- `apps/api`: 313 of 314. The one failure is `generated-freshness` ("no uncommitted change in a generated file"): it compares to git HEAD and passes once the regenerated files are committed.
- `apps/api` `jobs-drain.test.ts` covers claim → handle → done, claim → no handler → deferred, retry then park.
- partner-app and marketplace-app: tsc, eslint (partner), tests green.
- Two real bugs found by the new tests and fixed: `abandon_deal` notified a backup-queued customer with no profile (null recipient), and the P3.6 migration assumed a table that only the self-hosted database has.

## Decisions taken (change them if the business disagrees)
1. **F2:** the listing becomes `rented`/`sold` at close, not at verification. The plan recommended a `closing` hold status; that touches every discoverability filter in four apps. Abandonment reverses the close explicitly, and `fomo-closeout` no longer closes out a listing whose deal is awaiting verification or correction.
2. `rejected` stays in the enum but has no transitions; existing rejected deals were moved to `correction_requested`.
3. Withdrawing a listing **rejects** open offers (`rejected(listing_unavailable)`, the existing cascade behaviour) rather than withdrawing them as the plan's wording says; accepted offers without a deal `fell_through`.
4. A deal can be abandoned only from `correction_requested`, not straight from `pending_financial_verification`.
5. Web guests can report a listing; the plan allowed "sign in or rate-limit".

## P3.3 (guest offers): what is needed to start
The plan wants a business decision first. The open questions: is an OTP read back on a call enough proof of consent; is an SMS-link confirmation page acceptable as the guest's `confirm_offer_draft`; who may trigger the OTP (advisor only?). Once answered: new `send_customer_verification_otp`, a one-time-token page in the portal `(public)` group, `customer_phone_unverified` next to the existing `customer_not_registered` (keep both: the mobile maps index the old one), and `on_behalf_actions` rows for every guest action.

## Production actions, in order
1. Phase 2's list still applies first (baseline resolve, `migrate deploy`).
2. The Phase 3 migrations are in the same `migrate deploy`. `20261021110000` copies `closing_subcity_admin_id` into `closed_by_id` before dropping it; `20261021120000` moves `rejected` deals to `correction_requested`.
3. On the self-hosted production database, `job_outbox` needs `deferred_at` (the migration does it when the table exists).
4. Re-extract `infra/postgres/extracted/` (drops the hand-added Phase 3 block), then `pnpm generate:api` and commit.
5. Ship partner-app and marketplace-app builds with the new copy; old builds show the raw code for `deal_not_correctable` / `listing_has_live_deal` but keep working.
