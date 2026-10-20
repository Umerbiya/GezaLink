# GezaLink: Modular Correction Plan (2026-10-19)

**Input:** `docs/oct_19/audit.md`, the audit. Finding IDs (A1, E3, H1, …) refer to it.
**Shape:** five sequential phases. Each task stands on its own and ends in a verifiable state, so it can be its own PR. The order is chosen so that nothing gets fixed that a later task deletes.
**Ground rules that apply to every task** (from CLAUDE.md, restated because they decide *how* each change is made):
- State-changing logic goes in SQL (`SECURITY DEFINER`) once. TS authorizes and orchestrates.
- Database changes are hand-authored SQL migrations. Verify against `infra/postgres/extracted/live-schema.sql` (the repo cannot rebuild prod). Re-extract with `infra/scripts/extract-live-sql.sh`, then `pnpm db:generate` and `pnpm generate:api`. Mirror any mobile-facing RPC change as a dated file in `marketplace-app/db/` or `partner-app/db/` and its README.
- Error codes are API: add new snake_case codes, never rename existing ones, and add copy to the mobile maps.
- New Server Actions need a `PERMISSION_MATRIX` row plus an allow test and a deny test.
- The working tree has uncommitted work. Branch per task, and never `git checkout`/`restore`/`reset` over it.

Effort key: **XS** < ½ day · **S** ≈ 1 day · **M** 2–3 days · **L** ≈ 1 week.

---

## Phase 1: Simplification & de-bloating

*Goal: delete or merge every duplicate path, so Phases 2–4 fix one implementation instead of two. No behaviour change, except removing paths that were already dead.*

### P1.1 Delete the legacy portal cron routes
- **Objective:** `apps/scheduler` → `apps/api /internal/cron/:job` is the only live dispatcher. The 10 portal routes have no caller, miss 2 jobs, and use the advisory-lock pattern CLAUDE.md warns about. Deleting them removes a trap and the portal's main reason to import `@Gezalink/database` directly.
- **Affected:** `apps/portal/src/app/api/cron/*` (10 dirs), `apps/portal/lib/cron-auth.ts`, the `/api/cron/*` exclusion in `apps/portal/src/middleware.ts` matcher, `CRON_SECRET` from the portal env docs (keep it for `apps/api`), and the CLAUDE.md `@Gezalink/api` section.
- **Steps:**
  1. `grep -rn "api/cron" apps infra .github` to confirm there are no callers (deploy configs, Traefik).
  2. Delete the route folders and `cron-auth.ts`. Remove the matcher exclusion.
  3. Update CLAUDE.md: "two callers" → one.
- **Verify:** `pnpm --filter @Gezalink/portal build` and `type-check` pass. `pnpm dev:api` + `pnpm dev:scheduler` still log successful runs for all 12 jobs. `curl :3000/api/cron/offer-expiry` → 404.
- **Effort:** XS

### P1.2 Remove dead and pretend-success code
- **Objective:** remove code that either cannot work or misleads operators (audit §2.2).
- **Affected:** `packages/api/src/payments.ts` (nonexistent `paymentIntent` model); `packages/api/src/disputes.ts#createDispute` (no caller, but keep `resolveDispute`); `apps/portal/src/app/[locale]/admin/commission/page.tsx` (redirect stub, so make `/admin/commission` a `next.config.ts` redirect); `apps/portal/components/marketplace/newsletter-signup.tsx` (remove it, or hide it until there is a backend); `PushSubscription` model (leave the table, mark it deprecated in `schema.prisma`, no code); `packages/api/src/index.ts` exports of removed functions.
- **Steps:** delete; `pnpm type-check`; grep both mobile apps for any reference by name; update the `index.ts` barrel.
- **Verify:** `pnpm type-check && pnpm test && pnpm build` are green. The `/admin/commission` redirect works in both locales.
- **Effort:** XS

### P1.3 Collapse the deal-close implementation to SQL
- **Objective:** E1. One deal-close implementation (`close_broker_deal_v2`) and one closer cascade (`_designated_closer`). The portal calls the SQL function as the signed-in user through the existing `packages/api/src/rpc.ts` bridge (`SET LOCAL ROLE` + claims), exactly as `public/offers.ts` does for offers.
- **Affected:** `packages/api/src/transactions.ts` (`closeListingDeal`, `resolveDealCloser`), `packages/api/src/assignment.ts` (`resolveAssignmentChain`, if only used by close), `apps/portal/components/transactions/DealClosedForm.tsx`, `apps/portal/src/app/[locale]/admin/listings/[listingId]/close/page.tsx`, `packages/api/src/__tests__/*close*`, and `close_broker_deal_v2` (SQL, a migration if fields are missing).
- **Steps:**
  1. Diff the inputs: list every field `closeListingDeal` accepts (`leaseStart/End`, `documents[]`, `contractType`, buyer and seller details, payment account and reference, remarks) against `close_broker_deal_v2`'s `p_payload` keys. Add any missing keys to the SQL function in a migration. **Lease creation moves into SQL here** (it fixes G1 and is finished in P3.4).
  2. Rewrite `closeListingDeal` as a thin action: `assertCan('deal.close')` pre-check for UX, then `callRpcAs('close_broker_deal_v2', {...})`, mapping the raised codes through `domainAppError`.
  3. Delete the TS closer cascade. If the portal needs to *display* the closer, add a read RPC `get_designated_closer(listing_id)` that wraps `_designated_closer`.
  4. Keep `super_admin` support access (accepted F2). Confirm `close_broker_deal_v2`'s gate admits super_admin when called from the portal path, or add an explicit `p_support boolean` that only the service-side bridge sets. *Decide which and record it in the migration header.*
  5. `pnpm generate:api`.
- **Verify:** the existing close tests are re-pointed at the new action. A manual run closes a rental and a sale from the portal as (a) the SubCity Admin closer, (b) City Admin as the cascade fallback, (c) super_admin support, and (d) a non-closer advisor, which must fail `FORBIDDEN`/`not_designated_closer`. The resulting `listing_transactions` row is field-for-field equivalent to a partner-app close. `grep -n resolveDealCloser packages/` → nothing.
- **Effort:** M

### P1.4 Remove client-triggered notification endpoints
- **Objective:** D2/C1/H3. Notifications are emitted by the state change, not by a client asking afterwards. This closes the push-spam hole and covers portal-originated actions.
- **Affected:** `apps/api/src/routes/v1/offers.ts`, `apps/api/src/routes/v1/showings.ts`, `packages/api/src/notify-offer.ts`, `packages/api/src/notify-showing.ts`, `packages/api/src/public/offers.ts`, `packages/api/src/domain/offers.ts`, `packages/api/src/domain/showings.ts`, `marketplace-app/src/services/api/offers-repo.ts:70`, `partner-app/src/services/offers.ts:41`, `partner-app/src/services/showings.ts:62`, plus a new `job_outbox` kind or a Postgres `NOTIFY` consumer.
- **Steps:**
  1. Preferred: have the offer and showing SQL functions insert a `job_outbox` row (`kind = 'push.offer'` / `'push.showing_started'`, payload `{id}`) in the same transaction. Register those two handlers in the drain loop (this also gives P3.6 its first real handlers). Alternative: call `notifyOfferParties` from `apps/api`'s RPC route *after* a successful `withUser` commit for the known RPC names. That is simpler but only covers mobile.
  2. Make the two REST routes return `200` no-ops for one release (old app builds still call them), then delete them once the version floor is raised.
  3. Remove the client calls in both apps.
- **Verify:** a test where user A calls `POST /v1/offers/<B's offer>/notify` → no push sent (no-op). An advisor counter-offer from the portal produces an Expo push to the customer's device token (staging device, or assert the `sendExpoPush` mock is called from the drain handler). An offer submitted from marketplace-app still pushes exactly once.
- **Effort:** M

### P1.5 Finish or abandon the half-migrations
- **Objective:** audit §2.1. Every pair below should end the phase with one side.
- **Affected / steps:**
  - **Prisma RPC ports** (`packages/api/src/rpc-ported.ts`, `apps/api/src/routes/v1/rpc-routes.ts` `isRpcPorted`, `apps/api/src/__tests__/rpc-prisma-ports.test.ts`): recommended **abandon**. Delete the module and the flag, and keep the SQL path. If there is a measured latency reason, record it in an ADR instead.
  - **Legacy session bridge** (due **2026-10-30**): `apps/api/src/routes/v1/auth-migrate.ts`, `marketplace-app/src/lib/session-migration.ts`, `partner-app/src/lib/session-migration.ts`, `SUPABASE_JWT_SECRET`, `EXPO_PUBLIC_SUPABASE_URL`. Before deleting, check the auth-migrate hit count in `apps/api` logs for the last 7 days.
  - **1.1.0 compatibility** (`_offer_actor_label`, `status_v2`/`outcome_v2` keys, `_resolve_lead_offer` and the `lead_id` branch in `save_agreement_draft`): raise `GET /v1/config/min-version` past 1.1.0 once store adoption allows, then drop them in one migration.
  - **`/dashboard/*` deep links**: change the 7 writers (`transactions.ts:423`, `ledger.ts:357`, `finance.ts:726,780,913,979`, `domain/showings.ts:540`) to `/admin/...`. Keep the translator in `apps/portal/lib/notification-link.ts` for historical rows only, with a comment saying so.
- **Verify:** `grep -rn "isRpcPorted\|auth-migrate\|_offer_actor_label\|'/dashboard/" apps packages marketplace-app/src partner-app/src` → only the documented historical translator. Both apps pass `npx tsc --noEmit` and their test suites. `pnpm generate:api` leaves no diff after the commit.
- **Effort:** S per item (the 1.1.0 item is gated on store adoption)

### P1.6 Consolidate duplicated client helpers
- **Objective:** audit §2.5. One implementation each of phone normalization, media URL resolution, renewal math, video validation and status labels. The mobile copies have already drifted.
- **Affected:** `marketplace-app/src/lib/{phone,media-url,renewal,video-validation,format}.ts`, `partner-app/src/lib/{phone,media-url,renewal,video-validation,format}.ts`, `packages/api/src/media-url.ts`, `packages/core-sdk/src/*phone*`, and a new `packages/api-client/src/shared/*` (zero-dependency, already linked by `file:` in both apps).
- **Steps:**
  1. Diff each pair and pick the correct behaviour (write down each difference you resolve in the PR description).
  2. Move the code into `packages/api-client/src/shared/` and export it via a subpath. Keep zero dependencies and pass `pnpm --filter @Gezalink/api-client type-check:rn`.
  3. Point both apps and `core-sdk` at it. Run the shared MSISDN fixture (`packages/core-sdk/src/__fixtures__/msisdn.json`) against the shared phone module too.
- **Verify:** both mobile test suites and `pnpm test` pass. The fixture test runs against the shared module. `find marketplace-app/src partner-app/src -name 'phone.ts' -o -name 'media-url.ts'` → only thin re-exports, or nothing.
- **Effort:** M

### P1.7 Repository and doc hygiene
- **Objective:** stop stale documents from misleading the next reader (audit §5.5).
- **Affected:** root `CLOUDFLARE_DEPLOY_AUDIT.md`, `scratchpad_err.txt`, `test-*.sh`, `audit.sh`, `schema-changes.md`, `db/*.sql` (move to `docs/archive/` if they still have historical value), `public/*.svg`; `apps/portal/{PORTAL_TODO,TO_BE_IMPLEMENTED,WEB_MARKETPLACE_PLAN,WEB_MARKETPLACE_TODO}.md`; `CLAUDE.md`; `docs/architecture/workflow.md` (deleted in the working tree).
- **Steps:**
  1. **Decide on `workflow.md` first.** Restore it (`git show HEAD:docs/architecture/workflow.md > docs/architecture/workflow.md`; a plain file write, not a checkout) or move its content to a new canonical location. Code comments and CLAUDE.md cite it as canonical.
  2. Archive or delete the stale files.
  3. Fix CLAUDE.md: the `route-rules.ts` path (`apps/portal/lib/`), the rate-limit env var (`REDIS_URL`), the owner self-listing wording, and the cron "two callers" wording (after P1.1).
- **Verify:** `grep -rn "docs/architecture/workflow.md\|docs/api/" apps packages CLAUDE.md` → every reference resolves to an existing file.
- **Effort:** XS

---

## Phase 2: Core data model & architecture flexibility

*Goal: put the guardrails the workflow core already has around the rest of the system, and make authorization uniform.*

### P2.1 Transition guards for listing, agreement, deal verification, payout and agreement code
- **Objective:** A2/F1/F2/audit §3.2. Reuse `workflow_transitions` and the `gezalink.transition` session-variable guard so that no writer (TS, SQL, psql) can make an illegal status jump. This is the foundation for P3.1 and P3.2.
- **Affected:** a new migration adding `workflow_transitions` rows for entities `listing`, `agreement`, `deal` (`listing_transactions.verification_status`), `payout`, `agreement_code`; new `_transition_listing`, `_transition_agreement`, `_transition_deal`, `_transition_payout`, `_transition_agreement_code`; guard triggers; then every writer: `packages/api/src/{listings,transactions,reservations,boost,verifications,lister-verification,finance,payouts,agreement-codes}.ts`, `domain/{offers,listing-availability}.ts`, `public/{broker,owner-lifecycle,owner-listings,owner-verification}.ts`, `cron/{listing-lifecycle,boost-expiry,fomo-closeout,reserve-expiry}.ts`, and the SQL functions that `UPDATE listings SET status` (`grep` in `functions.sql`).
- **Steps:**
  1. Extract the *observed* transitions from production before writing the table: `SELECT old_value->>'status', new_value->>'status', count(*) FROM audit_logs WHERE entity_type='listing' GROUP BY 1,2`, plus a read of every writer. **Start permissive** (every observed pair) and tighten later.
  2. Ship the guard in **log-only mode** first: the trigger `RAISE WARNING` and inserts into a `workflow_transition_violations` table instead of raising. Run it for one week.
  3. Route every writer through `_transition_*` (TS writers call it via `$executeRaw` inside their existing `$transaction`).
  4. Switch the trigger to `RAISE EXCEPTION 'illegal_transition'`.
- **Verify:** a new vitest suite `__tests__/listing-transition-guard.test.ts` that (a) attempts a raw `prisma.listing.update({status:'active'})` on a `rented` listing and expects `illegal_transition`, (b) checks that each sanctioned path still works. The `workflow_transition_violations` table is empty for 7 days before enforcement. `infra/scripts/verify-schema-drift.sh` is clean.
- **Effort:** L (the biggest task in the plan; split it per entity: listing first, then deal + payout, then agreement + code)

### P2.2 One agreement per offer, keyed by the offer only
- **Objective:** E2/E4. Prevent two live agreements for one offer, and stop storing facts that can be derived from the offer.
- **Affected:** migration on `public.agreements`; `save_agreement_draft`; `packages/api/src/domain/agreement-capture.ts`; `apps/portal/src/app/[locale]/admin/agreements/*`; `partner-app/src/services/agreements.ts`.
- **Steps:**
  1. Check for existing duplicates: `SELECT offer_id, count(*) FROM agreements GROUP BY 1 HAVING count(*)>1`. Resolve them by hand (keep the most advanced, void the others, and record the decision in `audit_logs`).
  2. `CREATE UNIQUE INDEX uq_agreements_offer_live ON agreements(offer_id) WHERE status <> 'voided'` (or an unconditional unique index if there is no voided state; check `AgreementStatus`).
  3. In `save_agreement_draft`, when creating, look up an existing live agreement for the offer and raise the new error code `agreement_exists`, returning its id, so the second capturer is pointed at it.
  4. Add a composite FK `(offer_id, listing_id) → offers(id, listing_id)`, mirroring `fk_deal_offer_listing`. Deprecate `showing_request_id` (stop writing it, keep the column for history).
- **Verify:** a SQL test where two capturers create a draft for the same offer → the second gets `agreement_exists`. Add `agreement_exists` copy to the partner-app error map. The existing agreement-capture tests pass.
- **Effort:** S

### P2.3 Single authorization path for every Server Action
- **Objective:** H1/F5/audit §2.4. Every mutating Server Action, legacy or not, goes through `assertCan`, which also enforces `assignment_status = active`. "Blocked = read-only" then becomes true everywhere.
- **Affected:** `packages/api/src/domain/permissions.ts` (new rows: `listing.approve`, `listing.reject`, `listing.close`, `user.provision`, `user.block`, `broker.manage`, `geography.manage`, `boost.approve`, `commission_rule.manage`, `agreement_code.issue`, `finance.verify`, `finance.reject`, `finance.settle`, `finance.adjust`, `variance.approve`, `dispute.resolve`, `system_config.manage`, …); `domain/actor.ts`; every root-level module listed in audit §2.4; `public/*` (owner-side actions); `packages/api/src/__tests__/actions-permissions.test.ts` (widen the scan); `permissions-doc-parity.test.ts`.
- **Steps:**
  1. **Quick fix first (ship it alone, about ½ day):** add `assertActiveAssignment()` to every *mutating* export in `finance.ts`, `payouts.ts`, `ledger.ts#escalateCommission`, `listings.ts`, `users.ts`, `brokers.ts`, `geography.ts`, `boost.ts`, `agreement-codes.ts`, `commission-rules.ts`, `disputes.ts`, `verifications.ts`, `media.ts`, `documents.ts`, `system-config.ts`, `reservations.ts`, `company-payment-accounts.ts`. This closes H1 immediately.
  2. Then move each module's inline `['super_admin', 'city_admin'].includes(actor.role)` checks into matrix rows with scopes, one module per PR. Order by risk: finance → payouts → users → agreement-codes → listings → the rest.
  3. Widen `actions-permissions.test.ts` to scan root-level and `public/*` `'use server'` files, with an explicit allowlist for read-only or public exports.
- **Verify:** after step 1, a test with a `blocked` city_finance → `verifyDeal` returns `ASSIGNMENT_BLOCKED`. Repeat for one mutating action per module. After step 2, the widened scan test passes with an empty allowlist for mutating actions. Each new matrix row has an allow test and a deny test.
- **Effort:** step 1 XS; step 2 L (spread across PRs)

### P2.4 One source for staff assignment status (prepare for multi-role)
- **Objective:** audit §3.1. Remove the 6 copies of `assignment_status` and the legacy `is_active` flags, and make room for one person holding more than one staff role without a second account.
- **Affected:** `schema.prisma` (`Profile`, `CityAdminProfile`, `CityFinanceProfile`, `SubCityAdminProfile`, `AdvisorProfile`, `LocalBrokerProfile`, `IntakeCityAssignment`); `packages/api/src/role-assignment.ts`; `packages/auth` (session-claims hook, `syncSessionClaims`); `apps/portal/src/middleware.ts`; SQL `_executor_candidates`, `_designated_closer`, `_agreement_capturers`, `resolve_requirement_advisor` (they read the per-role status).
- **Steps:**
  1. Create `staff_assignments(id, profile_id, role, city_id NULL, sub_city_id NULL, status, blocked_by_id, blocked_at, block_reason, created_at)` with a unique `(profile_id, role)`. Backfill it from the per-role tables and `IntakeCityAssignment`.
  2. Make `role-assignment.ts#setAssignment` write only `staff_assignments`. Have a trigger keep the legacy columns in sync for one release (read compatibility).
  3. Point the SQL resolver functions and `domain/actor.ts` at `staff_assignments`.
  4. Drop the legacy columns and `is_active` flags in a follow-up migration.
  5. *Out of scope here:* actually letting one profile hold two roles in the UI. This task only removes the blocker.
- **Verify:** `verify-workflow-backfill.sh`-style counts: rows in `staff_assignments` = the sum of the per-role tables + intake assignments. The block/revoke tests pass. A revoked advisor's requirements are still handed over (`role-assignment.ts:185`). The middleware deny-list still blocks immediately.
- **Effort:** L

### P2.5 Split reservation and promotion state out of `Listing`
- **Objective:** audit §3.3. Make the reserve lifecycle and the promotions their own rows with history, so `Listing` stops being where every feature adds columns.
- **Affected:** `schema.prisma` `Listing` (`reserved_at`, `reserved_deadline_at`, `reservation_extension_used`, `deal_price`, `deal_expires_at`, `deal_started_at`, `fomo_expires_at`); `packages/api/src/reservations.ts`, `cron/reserve-expiry.ts`, `cron/fomo-closeout.ts`, `public/listing-detail.ts`, `public/search.ts`, the partner-app `clear_broker_deal`, the marketplace `owner_clear_deal`, and the SQL reserve logic in `mark_agreement_tenant_signed`.
- **Steps:** add `listing_reservations(listing_id, agreement_id, reserved_at, deadline_at, extended_by_id, released_at, release_reason)` and `listing_promotions(listing_id, kind, price, starts_at, ends_at)`. Dual-write for one release, switch readers, then drop the columns. Keep `is_boosted` denormalized for search.
- **Verify:** the reserve-expiry and fomo-closeout cron tests pass against the new tables. A tenant signature creates exactly one active reservation row. The extension sets `extended_by_id` and is refused on a second attempt (`reservation_extension_used` semantics preserved).
- **Effort:** M. **Optional:** do it only if P4 adds another reserve or promotion feature. Otherwise defer it, and keep only this task's design notes.

### P2.6 A reproducible database baseline and an honest CI
- **Objective:** audit §5.4. CI's fresh-database job cannot pass, and nothing can rebuild prod from the repo. Replace the replay with a baseline that matches the real database.
- **Affected:** `packages/database/prisma/migrations/` (archive the 83 dirs to `migrations_archive/`), a new `00000000000000_baseline/migration.sql`, `.github/workflows/portal-ci.yml`, a new `.github/workflows/api-ci.yml`, `infra/scripts/extract-live-sql.sh`.
- **Steps:**
  1. Generate `baseline/migration.sql` from `infra/postgres/extracted/live-schema.sql` (schema `public` + the required extensions and roles: `service_role`, `authenticated`, `anon`, `gezalink_app`). Strip `OWNER TO` and environment-specific grants into a separate `roles.sql`.
  2. In prod: `prisma migrate resolve --applied 00000000000000_baseline` (with `DIRECT_URL` set inline; the root `.env` targets prod).
  3. CI: `postgres:17` image, apply `roles.sql` + the baseline, run `migrate deploy` for anything newer, then `migrate status`.
  4. Fix the `portal-ci.yml` path filters: add `apps/api/**`, `apps/scheduler/**`, `infra/postgres/**`; remove `apps/public-web/**` and `prisma/**`. Or add `api-ci.yml` running `infra/scripts/verify-phase3.sh`, which runs the API suite against a real database.
- **Verify:** the CI fresh-database job is green on a PR that touches only `apps/api/src/server.ts` (proves the trigger fires). A local `docker compose -f infra/docker-compose.selfhost.yml up -d` + baseline yields `verify-schema-drift.sh` = clean against the latest extraction.
- **Effort:** M

---

## Phase 3: Closing end-to-end workflow gaps

*Goal: every business flow has a forward path and a recovery path, with no database edits needed.*

### P3.1 Deal correction after finance rejection
- **Objective:** F1/F2. A rejected deal goes back to the closer for correction and resubmission, or is formally abandoned, which reopens the listing and releases the offer. Today it is a dead end.
- **Affected:** `DealVerificationStatus` enum (+ `correction_requested`, + `abandoned`); the `deal` transitions from P2.1; `packages/api/src/finance.ts#rejectDeal`; a new SQL `resubmit_broker_deal(p_deal_id, p_payload)` and `abandon_deal(p_deal_id, p_reason)`; `apps/api/src/rpc/http-map.ts`; partner-app `close-deal/[offerId].tsx` and `deal/[id].tsx`; portal `admin/transactions/[transactionId]`; the finance verification queue.
- **Steps:**
  1. Transitions: `pending_financial_verification → verified | correction_requested`; `correction_requested → pending_financial_verification` (resubmit) or `→ abandoned`.
  2. `rejectDeal` → becomes `requestDealCorrection(reason)` (the notification body already says "needs correction"). It stays in the same row because `offer_id UNIQUE` is preserved.
  3. `resubmit_broker_deal`: only the designated closer; it updates the correctable fields (closing price, payment channel and reference, documents, lease dates), re-runs the tenant-confirmation rule, and writes an audit row with old and new values.
  4. `abandon_deal` (closer or City Admin): offer `accepted → fell_through` via `_transition_offer` (which already reopens the listing and revives the backup queue); listing → `active`/`under_offer`; code `consumed_on_deal → voided` with reason; requirement left live.
  5. Decide with the business whether the listing should become `rented`/`sold` only at `verified` (F2). Recommendation: at close, move to a `closing` hold, which is still undiscoverable, and reach `rented`/`sold` at verification. That makes abandonment a clean reversal.
  6. `pnpm generate:api`; add the new error codes to the partner-app map.
- **Verify:** an E2E test (vitest with a database, in `verify-phase3.sh`): close → finance requests correction → the closer resubmits with a new price → finance verifies → requirement `fulfilled`. A second path: close → correction → abandon → offer `fell_through`, listing discoverable again, backup-queued rival promoted, code `voided`. `deal_exists` is never raised for the resubmit.
- **Effort:** L

### P3.2 Listing withdrawal closes the demand side
- **Objective:** A1. Withdrawing or deleting a listing must close its open offers, cancel unstarted showings, mark shortlist rows `unavailable` and notify the advisors, or be refused when it cannot be done safely.
- **Affected:** SQL `owner_delete_listing`, `delete_broker_listing`, `packages/api/src/listings.ts` (admin delete/close at `:1232`, `:1354`), `fn_listing_unavailable_cascade` / `trg_listing_unavailable_cascade`, `domain/listing-availability.ts`.
- **Steps:**
  1. Refuse deletion while the listing is `reserved` or has a deal in `pending_financial_verification`/`correction_requested` (new code `listing_has_live_deal`).
  2. Otherwise route deletion through `_transition_listing(→ closed, reason 'withdrawn')` (P2.1) **before** setting `deleted_at`, so the existing cascade fires: open offers → `withdrawn(listing_unavailable)`, accepted offers → `fell_through`, unstarted showings → `cancelled(listing_unavailable)`, shortlist → `unavailable`.
  3. Change `offers_listing_id_fkey` to `ON DELETE RESTRICT` (H5).
- **Verify:** SQL tests: (a) a listing with a submitted offer and a confirmed showing → owner deletes → the offer is `withdrawn` with reason, the showing is `cancelled`, the slot is released, the advisor gets an in-app notification; (b) a `reserved` listing → delete raises `listing_has_live_deal`. Add the error copy to the marketplace and partner maps.
- **Effort:** M (after P2.1)

### P3.3 Offers for phone-only customers
- **Objective:** D1. Let an advisor run a negotiation for a customer who has no app account, while keeping the anti-leakage and tenant-confirmation guarantees.
- **Affected:** SQL `draft_offer`, `submit_offer_on_behalf`, `confirm_offer_draft`, `get_offer_contact`; `packages/api/src/domain/offers.ts`; `customer_contacts` (verified flag); `on_behalf_actions`; the SMS templates in `packages/api/src/sms.ts`.
- **Steps (design-first; get a business decision before coding):**
  1. Replace `customer_not_registered` with a **verified phone** requirement: the customer must have a `customer_contacts` phone verified by an OTP the advisor triggers (`send_customer_verification_otp` → the customer reads the code back on the call). That gives the same proof of consent as the in-app confirm.
  2. Draft confirmation by SMS link (a one-time token page in the portal `(public)` group: "Confirm offer of X ETB for listing Y") as the guest's equivalent of `confirm_offer_draft`.
  3. Every guest action is still written to `on_behalf_actions` with the recorded consent.
  4. Contact exchange (`get_offer_contact`) stays gated on the agreement being `filled`, unchanged.
- **Verify:** a test where an advisor drafts for a guest with a verified phone → an SMS token is issued → token confirm → the offer becomes `submitted` with an `on_behalf_actions` row. A guest without a verified phone → `customer_phone_unverified`. The existing `customer_not_registered` tests are updated to the new code (add the new code; do not rename the old one, since mobile maps index it).
- **Effort:** L

### P3.4 Leases created by every close and linked to the deal
- **Objective:** G1/G2/E3. Every rental deal gets a lease linked to the deal and the customer, so renewal reminders reach the tenant.
- **Affected:** `LeaseContract` (+ `transaction_id UNIQUE`, + `customer_id`; `closing_subcity_admin_id` → `closed_by_id` referencing `profiles`); `close_broker_deal_v2` (lease insert, already moved in P1.3); `cron/lease-renewal.ts`; `leases.ts`; `apps/portal/components/leases/*`.
- **Steps:** migration adding the columns and backfilling `transaction_id` from the listing's latest deal before the lease start, `customer_id` from `deal → offer → customer`. Replace the FK to `SubCityAdminProfile` with one to `profiles` (fixes E3 at the schema level). Rewrite the tenant lookup in `lease-renewal` as `lease.customer.profile_id`, falling back to an SMS to the customer's primary phone when there is no profile.
- **Verify:** close a rental from partner-app → a `lease_contracts` row exists with `transaction_id` and `customer_id`. Close one from the portal as City Admin → succeeds (no FK error). Set `renewal_due_at` to the past and run `POST /internal/cron/lease-renewal` → the tenant gets in-app + SMS, and the SubCity Admin gets in-app.
- **Effort:** M

### P3.5 Requirements awaiting an advisor are picked up automatically
- **Objective:** B1. When an advisor is provisioned or unblocked, waiting requirements in their scope are assigned without a manual re-qualify.
- **Affected:** `packages/api/src/role-assignment.ts` (unblock), `users.ts` (provision advisor), `domain/requirements.ts`, `_assign_requirement_advisor`, `resolve_requirement_advisor`; optionally a new cron `advisor-backfill` in `apps/scheduler` + `apps/api/src/routes/internal/index.ts`.
- **Steps:** add SQL `_assign_waiting_requirements(p_sub_city_id)`: for qualified requirements in `new` with no advisor in that scope (oldest first), call the resolver and `_transition_requirement(→ active)`. Call it after provisioning or unblocking an advisor, and hourly as a safety net.
- **Verify:** a test where a requirement is qualified with no advisor → it stays `new` → an advisor is provisioned in the sub-city → the requirement is `active` with that advisor and a `requirement_advisor_events` row `initial_assignment`. The intake dashboard's `noAdvisorAvailable` drops to 0.
- **Effort:** S

### P3.6 Make the ERPNext outbox honest
- **Objective:** F3. Either process `job_outbox` or stop filling it.
- **Affected:** `apps/api/src/routes/internal/index.ts:276-320`, the SQL that inserts into `job_outbox`, and a new `apps/api/src/jobs/handlers.ts`.
- **Steps:** add a handler registry (`kind → handler`). Register the push handlers from P1.4. For ERPNext kinds with no integration yet, add a `deferred` status: the drain marks them `deferred_at` once and stops re-claiming them, so they are kept for later replay instead of churning every 5 minutes. Add an `/internal/jobs/stats` endpoint for monitoring.
- **Verify:** after a drain, rows of kind `erpnext.*` have `deferred_at` set and are not re-claimed. Push rows are `done_at`. A unit test covers the claim → handle → done and claim → no handler → deferred paths.
- **Effort:** S

### P3.7 Wire the web listing report
- **Objective:** audit §2.2. The web "Report listing" button currently does nothing while claiming it worked.
- **Affected:** `apps/portal/components/marketplace/report-listing.tsx`, a new `packages/api/src/public/report-listing.ts` (a Server Action calling the existing `report_listing` RPC through `rpc.ts`, or writing `ListingReport` via domain code with a rate limit), `admin/listing-reports`.
- **Verify:** reporting a listing on the web creates a `listing_reports` row visible at `/admin/listing-reports`. A guest is asked to sign in, or is rate-limited by IP. Repeating the report in the same session is idempotent.
- **Effort:** XS

---

## Phase 4: Completing partial features & polish

### P4.1 Staff security hardening
- **Objective:** H2/H4. Credential theft alone must not reach money or user administration.
- **Affected:** `apps/portal/src/app/api/auth/login/route.ts`, `packages/auth`, `packages/api/src/redis.ts`, `apps/portal` boot (an env check like `apps/api/src/env.ts`), `temporary-development-bypass.md`.
- **Steps:**
  1. Require 2FA for `super_admin`, `city_admin` and `city_finance` whatever `REQUIRE_2FA` says. Keep the flag for other roles.
  2. Add a per-account failed-login counter (Redis, 5 failures → 15 min lock) in addition to the per-IP limit.
  3. Make the portal fail fast at boot in production when `REDIS_URL` is missing (today rate limiting silently turns off).
  4. Remove the auth-migrate bridge on schedule (P1.5).
- **Verify:** a super_admin login with the correct password and no code → `needs2fa`. Six wrong passwords for one account from rotating IPs → locked. Starting the portal with `NODE_ENV=production` and no `REDIS_URL` → the process exits with a clear message.
- **Effort:** S

### P4.2 Notification channels that tell the truth
- **Objective:** audit §4.2. Stubs must not record success, and failure alerts must reach a human.
- **Affected:** `packages/api/src/cron/notification-retry.ts:23-60`, `packages/api/src/notifications.ts:300-310,545-555`, `NotificationChannel` usage, `SystemConfiguration.company_telegram`.
- **Steps:** decide per channel: implement it (Telegram Bot API is about one file; WhatsApp needs a BSP contract) or **disable** it, in which case the dispatcher throws `channel_not_configured` and the log row records `failed` with that reason. Route super-admin failure alerts through SMS and email (both real today).
- **Verify:** with Telegram unconfigured, a Telegram notification → `NotificationLog.status = failed`, `error = channel_not_configured`. Forcing 3 SMS failures → the super_admin gets an alert email (Resend test mode / mock asserted).
- **Effort:** S (disable) / M (implement Telegram)

### P4.3 Agreement capture in one sitting, and a shorter close
- **Objective:** audit §2.3 / E5. Cut field steps without losing evidence.
- **Affected:** SQL `register_agreement_photo` (or a new `capture_signed_agreement`), `close_broker_deal_v2`, `partner-app/src/app/agreement/[offerId].tsx`, `close-deal/[offerId].tsx`, portal `admin/agreements/*`.
- **Steps:**
  1. Add `capture_signed_agreement(offer_id, payload, photo_key, code_serial)`, which in one transaction writes the draft fields, then `filled`, `tenant_signed`, `owner_signed` and `photo_uploaded`, each with its `agreement_events` row and the same timestamps, and takes the 72 h reserve. Same capturer gate.
  2. In `close_broker_deal_v2`, skip serial re-entry when `auth.uid() = agreements.filled_by_id = designated closer` (the code is already bound by the same person). Keep it required otherwise.
- **Verify:** partner-app flow: one "Signed paper captured" submit → agreement `photo_uploaded` with 4 events, reserve set. Closing as the same person without a serial succeeds. Closing as a different closer without a serial → `code_not_entered` (new code). The step-wise path still works.
- **Effort:** M

### P4.4 Agreed-amount reconciliation gate
- **Objective:** E6. Large unexplained gaps between the paper amount and the declared closing price should not reach payout unreviewed.
- **Affected:** `packages/api/src/transactions.ts#computeVariancePct` (now in SQL after P1.3), `finance.ts#verifyDeal`, `approveVarianceException`, `SystemConfiguration` (+ `variance_tolerance_pct`, default e.g. 2 %).
- **Steps:** at close, compute the variance between `agreements.agreed_amount` and `closing_price` and store it on the deal. `verifyDeal` refuses when `|variance| > tolerance` and there is no `variance_approved_at` (`variance_approval_required`).
- **Verify:** close with agreed 20,000 and closing 15,000 → verify returns `variance_approval_required` → a City Admin approves with a reason → verify succeeds, and the audit row shows both.
- **Effort:** S

### P4.5 Settings that do something, and constants that are settings
- **Objective:** F4 / audit §3.6.
- **Affected:** `SystemConfiguration` schema, `packages/api/src/system-config.ts`, `system-config-core.ts`, `apps/portal/src/app/[locale]/admin/system-config/*`, `cron/offer-expiry.ts`, the SQL counter cap and reserve TTL, `_find_or_create_requirement` (±20 %), `transactions.ts` renewal lead time.
- **Steps:** remove `company_commission_percentage` from the UI and schema (the commission comes from `CommissionRule`, and the UI should link there). Add `offer_reminder_hours`, `offer_ghost_hours`, `ghost_exit_calls`, `ghost_exit_days`, `offer_counter_cap`, `reserve_ttl_hours`, `lease_renewal_lead_days`, `requirement_budget_band_pct`, each defaulting to today's value. Read them through one cached, typed accessor (`getSystemConfig()`, 60 s cache) in TS and a `_cfg(key)` SQL helper.
- **Verify:** changing `offer_ghost_hours` to 1 in staging makes an idle offer show `ghost_at` on the next `offer-expiry` run. The config page has no commission-percentage field. A snapshot test of `getSystemConfig()` defaults equals today's constants.
- **Effort:** M

### P4.6 Owner surface on the web: fix it or scope it
- **Objective:** A4/A5.
- **Affected:** `apps/portal/src/app/[locale]/(public)/owner/page.tsx`, `apps/portal/messages/{en,am}.json`.
- **Steps:** fix `STATUS_KEY` to the real `ListingStatus` values (show `draft` + `rejection_reason` as "Changes requested"). Then make a product decision: (a) web stays read-only, with an explicit "Manage in the app" call to action and deep links per listing; or (b) add web offer response for owners first (highest value, since the RPCs already exist), and leave creation and media for later.
- **Verify:** owner listings in each status render the correct translated label in `en` and `am`. A component test covers all 13 statuses.
- **Effort:** XS (fix) / M (offer response)

### P4.7 Disputes attached to the right object
- **Objective:** G3. Disputes can cover a deal, a commission or a showing.
- **Affected:** `Dispute` model, `disputes.ts`, `domain/showings.ts:874`, `admin/disputes/*`.
- **Steps:** add `subject_type ∈ {showing, deal, payout}` + `subject_id`. Keep `showing_request_id` for existing rows. Make `frozen_amount` optional (only commission disputes freeze money). Add a "Raise dispute" action on the deal and payout detail pages for City Admin, City Finance and the payee, with a matrix row.
- **Verify:** raising a dispute on a verified deal's broker payout puts the payout on hold (`dispute_hold` ledger entry), and resolution releases it. Showing-bypass auto-disputes still work.
- **Effort:** M

### P4.8 Type and error-handling cleanup in the touched modules
- **Objective:** audit §5.3/§5.6. Stop `as any` and blanket `catch` from hiding real errors.
- **Affected:** every file touched in P1–P3. Target: `prisma as any` → 0 in `packages/api/src` (60 today); `catch {}` that maps to `INTERNAL` without logging → log via `logger.ts` with the original error.
- **Steps:** as each module is touched, regenerate the client and remove the casts. Add an ESLint rule `no-restricted-syntax` for `prisma as any` in `packages/api`.
- **Verify:** `grep -rn "prisma as any" packages/api/src | grep -v __tests__ | wc -l` → 0. Lint passes.
- **Effort:** S (incremental)

---

## Phase 5: Close-out, coverage and the items the first four phases left open

*Goal: get the work shipped and make the guarantees the plan claims actually hold everywhere. Phases 1–4 are implemented on the replica (type-check clean, `packages/api` 5476 passed with the database suites skipped). Nothing below is a new feature. It is what a re-check on 2026-10-24 found unfinished, unenforced or stale.*

### P5.1 Commit and ship Phases 2–4 to production
- **Objective:** none of Phases 2–4 is in production, and ~110 files are uncommitted, so one bad `checkout` loses a month of work. `apps/api`'s `generated-freshness` test fails until the regenerated files are committed.
- **Steps:** (1) commit per phase on separate branches (never `checkout`/`restore`/`reset` over the tree; copy it out first). (2) Production order from `phase2_status.md`, `phase3_status.md` and `phase4_status.md`: resolve duplicate agreements → `prisma migrate resolve --applied 00000000000000_baseline` (inline `DIRECT_URL`) → `migrate deploy` (enum migrations commit before their dependants) → re-extract `infra/postgres/extracted/` → `pnpm generate:api` → commit. (3) Set `REDIS_URL`, `EMAIL_FROM`, `RESEND_API_KEY` before the portal restarts (it refuses to boot without Redis, and three staff roles cannot log in without email). (4) Ship both mobile builds. (5) After 7 clean days of `infra/scripts/check-transition-violations.sh`, flip `workflow_guard_mode` to `enforce` per entity: listing first, then deal and payout, then agreement and code.
- **Verify:** `migrate status` clean on production; `verify-schema-drift.sh` clean; `apps/api` suite 318/318; `workflow_transition_violations` empty for 7 days before each flip.
- **Effort:** M (mostly operations)

### P5.2 Put `public/*` and the cron/outbox entry points under the same scan as `actions/*`
- **Objective:** H6 and the plan's own P2.3 step 3. `actions-permissions.test.ts` scans only `actions/`. Of 24 `'use server'` files in `packages/api/src/public/`, 3 reference the matrix; the rest authorize ad hoc (session presence plus ownership). No known hole, but nothing stops one appearing.
- **Steps:** extend the scan to `public/*`, with an explicit `// permissions: n/a — <why>` opt-out for genuinely public reads. Move the owner-side mutating actions (`owner-listings`, `owner-lifecycle`, `owner-verification`, broker listing actions) onto matrix rows with an allow and a deny test each. Add the rows to `permission-matrix.md`.
- **Verify:** the widened scan passes; deleting an `assertCan` from one `public/` mutation fails it.
- **Effort:** M

### P5.3 Finish what P3.3 left out
- **Objective:** guest offers shipped English-only and without recovery actions (`phase3_status.md` §P3.3 notes). `am.json` has no guest-offer strings, so the confirm page is English for Amharic customers, who are the people this feature serves.
- **Steps:** add `en`/`am` copy for the confirm page and `GuestOfferPanel` (the page is the guest's consent screen, so have the Amharic reviewed by a speaker, not machine-translated). Add `cancelGuestOfferDraft` (matrix row, allow and deny test) and a "Resend link" button wired to the existing `resendGuestOfferLink` (rate-limited). Show token expiry in the panel.
- **Verify:** both locales render; cancelling a draft invalidates its token (`get_guest_offer_for_token` → expired/cancelled); resend issues a new token and voids the old one.
- **Effort:** S

### P5.4 Validate money-moving input at the boundary
- **Objective:** audit §5.2. Only 2 of 72 root-level modules in `packages/api/src` import `zod`; `finance.ts#requestAdjustment` still takes `amount: string` unchecked. SQL CHECKs are the last line, but users then see raw SQL codes.
- **Steps:** schemas (in `core-sdk`, where the validators live) for: `requestAdjustment`, `submitCommissionPayment`, `confirmCommissionPaid`, payout actions, `approveVarianceException`, commission-rule create/propose, boost approval, `resolveDispute`, `raiseDispute`. Money as a decimal string with `money.ts`. Also confirm the audit-coverage gaps the old `TO_BE_IMPLEMENTED.md` listed (verification decisions, broker tier changes, listing edits) each write an `audit_logs` row, and add a test that fails if a mutating action in those modules writes none.
- **Verify:** a negative, non-numeric or over-precision amount returns a field-level `VALIDATION` error before any SQL runs; audit-row test passes.
- **Effort:** M

### P5.5 Reconcile documents that now contradict the code
- **Objective:** the plan's own rule is that stale docs mislead (P1.7). Found stale:
  - `todo_v2.md` still says mandatory 2FA is deferred and "removed"; P4.1 built it. Delete the section and keep only the unchecked rollout items that still apply (revoke existing privileged sessions at deploy).
  - `phase2_status.md` lists open decisions 1–4 (`renewLease`, `uploadDocument`, `uploadDealDocument`, `extendReservation`); the code and `permission-matrix.md` have since settled them (`lease.renew`, `document.upload`, `reservation.extend` with City Admin). Mark them resolved and record who decided.
  - Root `data.md` holds shared test-account passwords. Confirm it is untracked or gitignored; if not, remove it from history's tip and rotate.
  - CLAUDE.md "Pending, not yet applied" paragraph: after P5.1, replace it with the real state.
- **Verify:** `grep -rn "deferred to v2\|Open decisions" docs todo_v2.md` finds nothing that the code contradicts; `git ls-files data.md` is empty.
- **Effort:** XS

### P5.6 Decide and settle the leftovers that were noted but never scheduled
Each is a decision first; do the code only after the answer.
- **Inquiry TTL vs SLA (B2):** `contact_attempt_ttl_hours` defaults to 2 h while the SLA is 24 h, so an untouched dial tap is closed long before it is flagged. Confirm intended, or raise the default (now a one-line change since P4.5 made settings real).
- **`call_center_*` settings (B3):** `call_center_phone` and `call_center_working_hours` still exist in the schema and `system-config.ts`. Rename to `intake_*` in a migration plus an alias for one release (mobile may read them), or document them as the permanent name and add them to the legacy-sweep exceptions.
- **Per-role `is_active` (P2.4 decision 5):** fold into `staff_assignments` or keep as a documented product flag. It is live for the broker Active/Inactive toggle and `get_broker_context`.
- **Web owner offer response (P4.6 option b):** the RPCs exist; decide whether owners without the app need it. If yes, it is an M-sized task of its own.
- **Overlapping unavailable statuses (A3):** four axes answer "can a customer act on this listing". Not worth a schema change now; add a single `listing_is_discoverable()` SQL function and make the four apps' filters call or mirror it, so the next status cannot be forgotten in one place.
- **Effort:** S in total once decided, except option b (M).

### P5.7 Type and catch debt that P4.8 deliberately scoped out
- **Objective:** P4.8's target (`prisma as any` → 0) is met and linted. 91 other `as any` and ~167 `catch (error: any)` remain in non-test `packages/api/src`.
- **Steps:** add `no-explicit-any` as `warn` for `packages/api`, then ratchet: a test that records the current count and fails on any increase. Fix as modules are touched. No dedicated sweep.
- **Verify:** the ratchet test is green and the count only falls.
- **Effort:** XS (ratchet) + incremental

### Explicitly not scheduled (revisit on a trigger, not a date)
| Item | Trigger |
|---|---|
| `commission_rule_shares` (audit §3.4) and the `ListingSource` split (§3.5) | A fifth payee, or a new broker tier, is on the roadmap |
| Split `packages/api` into domain and portal-actions (§3.8) | Another consumer besides the portal and `apps/api` needs the domain layer without Next |
| Regions or woredas above `City → SubCity` (§3.7) | A second geography level is signed off |
| Simplify the two-tier reserve (§2.3) | Production `reservation_conflicts` stays near zero for a quarter |

---

## Sequencing summary

```text
Phase 1 (≈2 weeks)  P1.1 ─ P1.2 ─ P1.7          (trivial deletions, same day)
                    P1.3 deal close → SQL       (unblocks P3.1, P3.4)
                    P1.4 server-side push       (unblocks P3.6)
                    P1.5 half-migrations        (auth bridge by 2026-10-30)
                    P1.6 shared client helpers
Phase 2 (≈3 weeks)  P2.3-step1 assertActiveAssignment quick fix  ◄ do this in week 1, it is a live S1
                    P2.1 transition guards (log-only → enforce)
                    P2.2 one agreement per offer
                    P2.6 baseline + CI
                    P2.3-step2 matrix migration (rolling)
                    P2.4 staff_assignments
                    P2.5 (optional) reservations/promotions
Phase 3 (≈3 weeks)  P3.1 deal correction ◄ P2.1     P3.2 listing withdrawal ◄ P2.1
                    P3.4 leases ◄ P1.3               P3.5 advisor backfill
                    P3.6 outbox ◄ P1.4               P3.7 web report
                    P3.3 guest offers (design sign-off first)
Phase 4 (≈2 weeks)  P4.1 security hardening (pull 2FA-for-finance forward if any finance account is exposed)
                    P4.2 … P4.8
Phase 5 (≈2 weeks)  P5.1 commit + ship ◄ do first, everything else is cheaper on a committed tree
                    P5.5 doc reconcile (same day)   P5.3 guest-offer copy   P5.2 public/* scan
                    P5.4 validation                 P5.6 decisions          P5.7 ratchet
```

**Pull-forward exceptions** (security S1s that should not wait for their phase):
1. P2.3 step 1, `assertActiveAssignment` on legacy mutating actions: ½ day.
2. P1.4 step 2, make `POST /v1/offers/:id/notify` a no-op: 1 hour.
3. P4.1 step 1, mandatory 2FA for super_admin and city_finance: ½ day.

## Definition of done (whole plan)

- No business flow requires a database edit to recover (deal rejection, listing withdrawal, waiting requirements).
- Every status column in the system changes only through a `_transition_*` function.
- Every mutating Server Action passes through `assertCan`, and the scan test covers every `'use server'` file.
- One implementation each of deal close, closer cascade, phone normalization and media URL resolution.
- CI rebuilds the database from the repo on Postgres 17 and runs on changes to every app.
- No stub records success.
- Everything above is committed, deployed to production and covered by CI (Phase 5).
- Every `'use server'` file, in `actions/`, `public/` and the root, is under the authorization scan.
