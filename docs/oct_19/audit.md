# GezaLink: Architecture & Workflow Audit (2026-10-19)

**Scope:** the whole repository on branch `workflow-rewrite` at `3ddd570`, plus the uncommitted working tree. Covered: `apps/portal`, `apps/api`, `apps/scheduler`, `packages/*`, `marketplace-app`, `partner-app`, the extracted live SQL surface (`infra/postgres/extracted/`, extracted 2026-10-08) and CI.
**Method:** read-only. The structure was mapped from the code. Each finding below was checked against the file it cites. When a statement is an inference and not a verified fact, it says so.
**Companion document:** the remediation roadmap is in `docs/oct_19/implementation_plan.md`. Task IDs (e.g. `P3.1`) refer to that file.

> **Read this first.** The core brokerage workflow (customer, requirement, showing, offer, agreement, deal) is the strongest part of the system. It has one SQL implementation, a guarded state machine, composite FKs and a permission matrix with tests. Most of the risk sits **around** that core:
> 1. The pre-rewrite admin modules (finance, listings, users, brokers, boost and others) never adopted the matrix.
> 2. The two ends of the deal lifecycle (rejection, and listing withdrawal) have no recovery path.
> 3. A set of half-migrations was left running side by side: TS and SQL deal close, SQL and Prisma RPC ports, portal and scheduler crons, and legacy compatibility keys.
>
> Most of the planned work is removing and consolidating code. Little new code needs to be written.

---

## 0. System map (what exists)

### 0.1 Topology

```text
                ┌──────────── apps/portal (Next 16, :3000) ────────────┐
                │ /{locale}/admin/*   staff dashboard (~80 pages)        │
                │ /{locale}/(public)/* web marketplace (~20 pages)       │
                │ /api/cron/*  10 LEGACY cron routes (no caller)         │
                └──────────────┬─────────────────────────────────────────┘
                               │ in-process Server Actions
                               ▼
     packages/api  (~40.6k LOC non-test)                        packages/auth (Better Auth)
       ├─ domain/*   workflow: matrix-authorized, SQL-backed    packages/core-sdk (validators)
       ├─ actions/*  thin 'use server' wrappers (assertCan)     packages/ui-web
       ├─ public/*   marketplace actions (ad-hoc auth)
       ├─ *.ts       legacy admin modules (ad-hoc role strings)
       └─ cron/*     12 jobs
                               │ Prisma (service_role) ─────────────┐
                               ▼                                     │
   apps/api (Fastify, :4000) ── withUser() ──► Postgres 17           │
     87 RPC routes + 11 direct reads            107 SECURITY DEFINER │
     /internal/cron/:job, /internal/jobs/drain   fns, guard triggers │
                               ▲                                     │
   apps/scheduler (node-cron) ─┘                                     │
                               ▲                                     │
   marketplace-app (Expo, ~24.6k LOC) ──► @Gezalink/api-client ──────┘
   partner-app     (Expo, ~15.3k LOC) ──► @Gezalink/api-client
```

### 0.2 Data model (68 models, 71 enums in `packages/database/prisma/schema.prisma`, 3,827 lines)

| Cluster | Models |
|---|---|
| Identity & staff | `Profile` (one `role`), `CityAdminProfile`, `CityFinanceProfile`, `SubCityAdminProfile`, `AdvisorProfile`, `LocalBrokerProfile`, `IntakeCityAssignment`, `BrokerApplication`, `Ba_*` (Better Auth) |
| Geography | `City`, `SubCity` |
| Property side | `Listing` (≈45 columns, 13-value status enum), `PropertyMetadata`, `ListingMedia`, `OwnershipVerification`, `IdentityVerification`, `ListingReport`, `ListingBoostRecord`, `BoostPackage`, `BoostBankAccount`, `ListerVerificationTask` |
| Customer workflow | `Customer`, `CustomerContact`, `PropertyRequirement`, `RequirementArea`, `RequirementAdvisorEvent`, `RequirementListing`, `Inquiry`, `Activity`, `FollowUp`, `WorkflowTransition` |
| Negotiation & viewing | `Offer`, `OfferEvent`, `OnBehalfAction`, `ShowingRequest`, `CalendarSlot` |
| Paper & close | `AgreementCodeBatch`, `AgreementCode`, `Agreement`, `AgreementEvent`, `ReservationConflict`, `ListingTransaction` (the deal) |
| Finance | `CommissionRule`, `CommissionRuleProposal`, `Invoice`, `TransactionLedgerEntry`, `Payment`, `LedgerAdjustment`, `PayoutRequest`, `CompanyPaymentAccount`, `Dispute`, `LeaseContract` |
| Platform | `AuditLog`, `NotificationLog`, `InAppNotification`, `PushSubscription`, `DevicePushToken`, `LegalDocument`, `SystemConfiguration`, `SavedSearch`, `UserFavorite`, `RecentlyViewed`, `LegacyRecordMap`, `LegacyCrmArchive` |

State machines guarded in the database: requirement, offer, showing and customer (`workflow_transitions` + `trg_*_transition_guard`). **Not guarded:** listing, agreement, deal verification, payout and agreement code. Their status is written directly from TS and SQL in many places (see §3.2).

### 0.3 Surfaces

- **Portal admin:** intake, customers, requirements, offers, follow-ups, advisor (dashboard, reports, deals), showings and schedule, agreements and agreement codes, reservation conflicts, lister verification, listings (with approval, media, documents, close, boost requests), users and brokers, geography, commission (rules, proposals), finance (verifications, commissions, adjustments, reconciliation, my-ledger), payouts, disputes, lease contracts, reports (8), audit, notifications, system config, legacy redirect.
- **Portal public:** home, listings and detail, map, favorites, saved searches, offers, appointments, account (profile, requests), owner (read-only), notifications, discounts, company pages.
- **marketplace-app:** browse, search, map, favorites, listing detail, inquiries and Find Me, offers, appointments, requests, owner (create, edit, media, offers, boost), notifications, auth (password, OTP, Google).
- **partner-app:** broker application, listings (create, edit, boost), schedule and showings (OTP start, complete), offers, agreement capture, close deal, deals, notifications, profile.

---

## 1. End-to-end business workflow & gap analysis

Each flow is traced through the code as it actually runs, followed by the gaps found in it. Severity: **S1** means money, integrity or security; **S2** means a broken or dead-end business flow; **S3** means friction or inconsistency.

### 1.1 Flow A: Listing supply (owner / broker → live listing)

```text
Owner (marketplace-app) owner_create_listing ─► draft ─► owner_submit_listing ─► pending_verification
Broker (partner-app)    upsert_broker_listing ─┘                                     │
Staff (portal)          listings.ts#createListing ─► draft ─► approve ──────────────►│
                                                                                     ▼
                       admin approve (listings.ts:854/911) ─► active ─► listing-lifecycle cron ─► expired
                       admin reject  (listings.ts:983)     ─► draft + rejection_reason
                       tier_2_premium requires identity verification (owner-listings.ts:155)
```

| # | Gap | Evidence | Sev |
|---|---|---|---|
| A1 | **Withdrawing or deleting a listing does not clean up the demand side.** `owner_delete_listing` sets `deleted_at` with no check for open offers, accepted offers, a `reserved` hold, confirmed showings or a pending deal. The availability cascade trigger `trg_listing_unavailable_cascade` fires only on `UPDATE OF status`, so a `deleted_at` change never fires it. Live offers, booked showings and shortlist rows are left pointing at a listing that has disappeared. `delete_broker_listing` blocks only on pending or verified deals. | `infra/postgres/extracted/functions.sql` (`owner_delete_listing`), `triggers.sql:14` | **S2** |
| A2 | **Listing status has no state machine.** 13 statuses are written directly from at least 16 TS modules (`listings.ts`, `transactions.ts`, `reservations.ts`, `boost.ts`, `verifications.ts`, `lister-verification.ts`, `domain/offers.ts`, `domain/listing-availability.ts`, `public/broker.ts`, `public/owner-*.ts`, 4 crons) and from SQL functions. Nothing prevents, for example, `rented → active` or `reserved → expired`. The guard pattern the workflow tables use was never applied here. | `grep listing.update` across `packages/api/src` | **S1** |
| A3 | **Overlapping "not available" statuses.** `closed`, `expired`, `unavailable`, `temporarily_closed`, `sold_outside_platform`, `rented_outside_platform`, plus `deleted_at` and `archived_at`, plus `is_public=false`. This gives 4 independent axes for one question: "can a customer see and act on this?" | `schema.prisma:51-80`, `Listing` | S3 |
| A4 | **The web owner page shows wrong statuses.** `STATUS_KEY` maps `pending_review` and `rejected`, which are not `ListingStatus` values. Real values (`pending_verification`, `under_offer`, `reserved`, `rented`, `sold`) fall back to the raw key, and a rejected listing (`draft` + `rejection_reason`) shows as "Draft". | `apps/portal/src/app/[locale]/(public)/owner/page.tsx:10-24` | S3 |
| A5 | **The web owner surface is read-only.** Owners must install the mobile app to create or edit listings, or to respond to offers. That is acceptable if it is a deliberate choice, but it is not documented as one. | same file | S3 |

### 1.2 Flow B: Demand intake (contact → customer → requirement → advisor)

```text
Contact/Send Offer/Find Me (web, app) ─┐
Phone/WhatsApp/Telegram/walk-in (staff)┴─► create_inquiry ─► _find_or_create_customer ─► _find_or_create_requirement (new)
     intake inbox (/admin/intake) ─► qualify (name, purpose, criteria) ─► resolve_requirement_advisor ─► active
                                                   └─ no advisor → stays `new`, counted "no advisor available"
```

This flow is solid: one convergence point, advisory-locked dedupe, verified-only profile linking and a derived SLA. Gaps:

| # | Gap | Evidence | Sev |
|---|---|---|---|
| B1 | **"No advisor available" is a manual retry loop.** When intake qualifies a requirement and no advisor exists, it stays `new` until someone qualifies it again (`domain/requirements.ts:738`). Provisioning a new advisor in that sub-city does not pick up the waiting requirements. | `domain/requirements.ts:738`, `intake-queues.ts:568` | S2 |
| B2 | **A guest's dial-tap inquiry with no `customer_id` only expires.** `inquiry-expiry` closes it as `expired` after `contact_attempt_ttl_hours` (default **2 h**). The SLA default is 1440 min (24 h), so an untouched dial tap is closed long before the SLA would flag it. Intake can miss a real lead outside working hours. *(Inference from the two config defaults. Confirm intended behaviour.)* | `SystemConfiguration` defaults, `cron/inquiry-expiry.ts` | S3 |
| B3 | **Two settings still carry the retired "call center" name** (`call_center_phone`, `call_center_working_hours`), and 20 code references remain. `verify-legacy-sweep.sh` exists to catch these. | `schema.prisma` `SystemConfiguration` | S3 |

### 1.3 Flow C: Viewing (shortlist → showing → outcome)

```text
advisor/intake: shortlist ─► book (executor from _executor_candidates, slot on executor calendar)
   ─► customer confirms/cancels ─► executor: start (OTP + soft geofence) ─► complete/no_show ─► outcome
```

The executor and ownership split is clean and well enforced (`_require_showing_executor`). Gaps:

| # | Gap | Evidence | Sev |
|---|---|---|---|
| C1 | **The "started" push depends on the client.** `partner-app` calls `POST /v1/showings/:id/notify-started` fire-and-forget after `start_broker_showing`. If that call drops, the customer never gets the push. The RPC that changed the state should emit the notification. | `partner-app/src/services/showings.ts:62` | S3 |
| C2 | **A showing bypass creates a `Dispute` keyed to the showing, with a `frozen_amount`.** This is the only way a dispute is created (`domain/showings.ts:874`). `createDispute` (`disputes.ts:119`) has no UI caller. The dispute model predates the workflow rewrite and does not attach to a deal, offer or agreement (see F-matrix). | `schema.prisma` `Dispute` | S3 |

### 1.4 Flow D: Negotiation (offer → acceptance → reserve)

```text
customer submit_offer / advisor draft_offer→customer confirm_offer_draft / advisor on-behalf (consent)
   submitted(property's turn) ⇄ countered(customer's turn)  [≤10 rounds]
   ─► accepted ─► listing under_offer (Tier-1 soft reserve), rivals → backup queue
   ghost ladder: 12h SMS → 48h ghost_at → 3 call attempts / 5 days → expired
```

| # | Gap | Evidence | Sev |
|---|---|---|---|
| D1 | **An advisor cannot open an offer for a phone-only customer** (`customer_not_registered`). In a market where many customers phone in and never install the app, the advisor's core job (negotiating for the customer) is blocked until the customer registers. This is documented as a known limit (workflow §6.3/§12), but it is the biggest functional gap in the demand-side flow. | `draft_offer`, `submit_offer_on_behalf` | **S2** |
| D2 | **Push notifications for offers depend on the client and are unauthenticated beyond sign-in.** `POST /v1/offers/:id/notify` lets **any** signed-in user trigger pushes to both parties of **any** offer id. Offer actions taken in the portal (`domain/offers.ts`, advisor and intake on-behalf) never call `notifyOfferParties`, so those parties get an in-app row but no push. | `apps/api/src/routes/v1/offers.ts:22-29`, only `public/offers.ts` calls `notifyOfferParties` | **S1** (abuse) / S2 (missed push) |
| D3 | **Several accepted offers can run in parallel on a single-unit listing.** Under the two-tier reserve, a hard reserve is taken at first tenant signature, and losing agreements go to `reservation_conflicts` for a human to resolve. This is powerful but complex (see §2.4). | workflow §2.7 | S3 |

### 1.5 Flow E: Paper agreement → deal close

```text
capturer: save_agreement_draft(draft) ─► filled (contact_exchanged) ─► tenant_signed (72h hard reserve)
   ─► owner_signed ─► register_agreement_photo + bind code serial ─► photo_uploaded
designated closer: close_broker_deal_v2 (mobile) | transactions.ts#closeListingDeal (portal)
   (re-enter serial; code consumed; listing → rented/sold; deal pending_financial_verification)
```

| # | Gap | Evidence | Sev |
|---|---|---|---|
| E1 | **Deal close is implemented twice.** Mobile uses SQL `close_broker_deal_v2`. The portal uses about 350 lines of TS in `transactions.ts#closeListingDeal`, with its own closer resolution (`resolveDealCloser`, TS) next to SQL `_designated_closer`. This breaks the project's own rule that state-changing writes live once, in SQL. The two paths already differ: only the portal path creates a `LeaseContract` (G1/E3). Both handle tenant confirmation, but each has its own code for it. | `transactions.ts:57-400`, `functions.sql:2672` | **S1** |
| E2 | **More than one agreement can exist per offer.** Agreement creation is de-duplicated only by `client_draft_id`. `agreements.offer_id` has a plain index (`ix_agreements_offer`), not a unique one. Two capturers, for example the advisor and the showing executor, can each start an agreement for the same accepted offer. | `indexes.sql:26`, `save_agreement_draft` | S1 |
| E3 | **A portal rental close by a City Admin or Super Admin fails with an FK violation.** The close form requires lease dates for rentals. `closeListingDeal` then writes `closing_subcity_admin_id: actor.id`, an FK to `SubCityAdminProfile`. Any closer without that profile (city_admin, super_admin, local_broker) hits `fk_lease_closing_subcity_admin`, and the whole close transaction rolls back with a generic `INTERNAL` error. | `transactions.ts:375-386`, `DealClosedForm.tsx:169` | **S2** |
| E4 | **`agreements.listing_id` and `showing_request_id` are second copies** of facts derivable from `offer_id`. No composite FK ties `agreements(offer_id, listing_id)` together the way `fk_deal_offer_listing` does for deals. | `live-schema.sql` FK list | S3 |
| E5 | **The close takes too many steps** (≈9 human steps across 2–3 people before finance even sees the deal; see §2.3). | — | S3 |
| E6 | **`agreed_amount` (paper) vs `closing_price` (deal) is not reconciled**, and variance is informational only (`transactions.ts:40`: "gates nothing today"). | workflow §6.5 | S2 |

### 1.6 Flow F: Finance (verify → ledger → payouts)

```text
City Finance: verifyDeal (evidence gate) ─► materializeVerifiedTransaction: ledger + invoice + payouts
   ─► requirement → fulfilled (cascade) ─► job_outbox (ERPNext)
   rejectDeal ─► verification_status = rejected
   payouts: submit payment (ref) ─► confirm paid (both with password re-entry)
```

| # | Gap | Evidence | Sev |
|---|---|---|---|
| F1 | **A rejected deal cannot be recovered.** `rejectDeal` sets `rejected` and tells the closer the deal "needs correction". There is no correction path. `listing_transactions.offer_id` is `UNIQUE`, so re-closing raises `deal_exists`. The listing stays `rented`/`sold`, the code stays `consumed_on_deal` and the offer stays `accepted`. The requirement stays live but its accepted offer is frozen. The only way out is a database edit. | `finance.ts:745-790`, `close_broker_deal_v2` (`deal_exists`) | **S1** |
| F2 | **The listing is marked `rented`/`sold` at close, before verification.** A later rejection does not reopen it, which makes F1 worse. | `transactions.ts:276,355` | S2 |
| F3 | **The ERPNext outbox fills but is never drained.** `/internal/jobs/drain` claims rows, finds no handler, and releases them with `last_error = 'no handler registered…'`. It does this every 5 minutes, with no end. | `apps/api/src/routes/internal/index.ts:302-312` | S3 |
| F4 | **`SystemConfiguration.company_commission_percentage` can be edited but changes nothing.** Commission math resolves only through `CommissionRule`. Super admins can change a number that has no effect. | `system-config.ts:19,103`; `commission.ts` | S2 |
| F5 | **A blocked city_finance or city_admin can still move money.** `verifyDeal`, `rejectDeal`, `submitCommissionPayment`, `confirmCommissionPaid`, `approveVarianceException` and the adjustment and reversal calls check the role string but never call `assertActiveAssignment()`. "Blocked = read-only" is therefore not enforced on finance, as §5.1 explains in more detail. (`requireRecentReauth` is a separate control.) | `finance.ts` | **S1** |

### 1.7 Flow G: Post-deal (lease, renewal, disputes)

| # | Gap | Evidence | Sev |
|---|---|---|---|
| G1 | **Lease contracts exist only for portal closes.** `close_broker_deal_v2` (the mobile path that partner-app closers use) never inserts `lease_contracts`, so `lease-renewal` never fires for them. | `functions.sql` (no `lease_contracts` in the close fn) | S2 |
| G2 | **The lease is not linked to the deal or the customer.** `lease-renewal` finds the tenant by going lease → listing → the latest transaction → `showingRequests[0]` → customer. Deals are keyed by offer, not showing, so the chain often resolves to `null` and only the SubCity Admin is notified. | `cron/lease-renewal.ts:54-96` | S2 |
| G3 | **Disputes are pre-rewrite.** A dispute is keyed to `showing_request_id`, with a `frozen_amount`. It cannot represent a dispute about a deal, an agreement or a commission. | `schema.prisma` `Dispute` | S3 |

### 1.8 Cross-cutting friction points

1. **Customers who phone in need the app before they can negotiate** (D1).
2. **The closer re-types the serial** that was already bound at photo upload (an anti-fraud control, but it costs a step on every deal).
3. **Agreement codes need three custody steps** (issue batch → allocate to custodian → bind) before any form can be used. A capturer without an allocated code is stuck in the field.
4. **Owners on the web are sent to the mobile app** for every write (A5).
5. **The intake qualify-then-activate sequence** is two touches for the common case. *(The matrix splits qualify and activate. Check in the UI whether this is one click.)*

---

## 2. Unnecessary complexity & simplification targets

### 2.1 Half-finished migrations that run side by side (remove one side)

| Pair | Live side | Dead or duplicate side | Action |
|---|---|---|---|
| Cron dispatch | `apps/scheduler` → `apps/api /internal/cron/:job` | `apps/portal/src/app/api/cron/*` (10 routes, no caller, a known-broken advisory-lock pattern, and missing `inquiry-expiry` and `requirement-expiry`) | delete portal routes and `lib/cron-auth.ts` |
| Deal close | SQL `close_broker_deal_v2` | TS `transactions.ts#closeListingDeal` + `resolveDealCloser` | portal calls the SQL fn via the `rpc.ts` bridge |
| Closer cascade | SQL `_designated_closer` | TS `resolveDealCloser` / `resolveAssignmentChain` | read via SQL |
| RPC implementation | SQL `SECURITY DEFINER` | `rpc-ported.ts` Prisma ports behind `isRpcPorted` | **pick one strategy**. The workflow doc says "writes in SQL". Porting reads to Prisma creates a second authorization surface. Recommend freezing the port and deleting `rpc-ported.ts` unless there is a measured performance reason. |
| Legacy session bridge | Better Auth | `apps/api/src/routes/v1/auth-migrate.ts`, `*/lib/session-migration.ts`, `SUPABASE_JWT_SECRET`, `EXPO_PUBLIC_SUPABASE_URL` | removal is due **2026-10-30** (`TODO`) |
| Mobile 1.1.0 compat | v2 keys | `_offer_actor_label`, `status_v2`/`outcome_v2`, `_resolve_lead_offer` + `lead_id` payload branch in `save_agreement_draft` | remove once the min-version floor is raised |
| Deep links | `/admin/*`, `/listing/*` | `/dashboard/*` links still written by new code (`finance.ts`, `ledger.ts`, `transactions.ts`, `domain/showings.ts:540`), then translated back by `apps/portal/lib/notification-link.ts:117-119` | write correct links and drop the translator branch |

### 2.2 Dead and decorative code

- `packages/api/src/payments.ts`: `createPaymentIntent` writes `(prisma as any).paymentIntent`, but **no `PaymentIntent` model exists**. It would throw at runtime, and nothing calls it.
- `disputes.ts#createDispute`: no caller.
- `PushSubscription` model: no reader or writer (web push was never wired).
- `apps/portal/components/marketplace/report-listing.tsx:31` and `newsletter-signup.tsx:23` **pretend to succeed** (`setSent(true)`) without sending anything. The listing report is a real abuse-reporting channel, and the RPC `report_listing` already exists for mobile.
- `apps/portal/src/app/[locale]/admin/commission/page.tsx`: a redirect-only page for a deleted model.
- `SystemConfiguration.company_commission_percentage` (F4).
- `ListingSource.subcity_admin_sourced` (retired; keep for history, hide in UI).
- Root-level clutter: `CLOUDFLARE_DEPLOY_AUDIT.md` (Workers target removed in Phase 7), `scratchpad_err.txt`, `test-*.sh`, `audit.sh`, `schema-changes.md`, `data.md`, root `db/*.sql` (July, pre-rewrite), `public/*.svg` Next boilerplate. In `apps/portal`: `PORTAL_TODO.md`, `TO_BE_IMPLEMENTED.md` (refers to `(portal)/dashboard`, leads and `vercel.json`, none of which exist), `WEB_MARKETPLACE_*.md`.
- 60 occurrences of `prisma as any` and 140 of `as any` in `packages/api/src` (non-test). Most predate a regenerated client and now hide real type errors (`payments.ts` is one example).

### 2.3 Over-built workflow steps (business value vs. operational load)

| Step | Load | Value | Recommendation |
|---|---|---|---|
| Agreement sub-states `filled → tenant_signed → owner_signed → photo_uploaded` as 4 separate mobile actions | 4 taps/screens per deal, each one a network round trip in the field | `tenant_signed` starts the 72 h hard reserve. The other steps record order of events that the photo already proves. | Keep the events, but offer one **"Signed paper captured"** action that writes `filled + tenant_signed + owner_signed + photo` in one call when everything happens in one sitting. Keep the step-wise path for split signings. |
| Serial re-entry at close | 1 step per deal | anti-fraud (the closer holds the paper) | Keep it when closer ≠ `filled_by_id`. Skip it when the same person captured and closes (the premium-broker case the doc calls "the simple one"). |
| Two-tier reserve + backup queue + `reservation_conflicts` + 72 h TTL + one extension + `reserve-expiry` cron | 5 moving parts, 1 human queue | lets parallel negotiations run on scarce units | Keep it. It is a business rule. But **measure it**: if `reservation_conflicts` rows are rare in production, simplify to "first accepted offer reserves; others queue". |
| Agreement code custody (batch → allocate → bind → consume / void) | city-admin admin work before any field use | fraud control on paper forms | Keep it. Add bulk allocation and an "allocate on first bind" option for premium brokers (§4 P4). |
| Ghost ladder (12 h / 48 h / 3 calls / 5 days) | cron logic + manual call logging | keeps offers moving | Keep it. Move the 4 hard-coded constants into `SystemConfiguration`. |
| FOMO deal price, boosts and boost packages, boost bank accounts, demotion | 3 crons + 2 admin areas + listing columns | monetization | Keep it. Move the boost and FOMO state off `Listing` (see §3.3). |

### 2.4 Authorization done three ways

1. `domain/permissions.ts` `PERMISSION_MATRIX` + `assertCan`, used only in `actions/*` (enforced by `actions-permissions.test.ts`).
2. Inline role-string arrays after `getMyProfile()`, used by **every** legacy admin module (`finance.ts`, `listings.ts` 20 exports, `users.ts`, `brokers.ts`, `geography.ts`, `boost.ts`, `payouts.ts`, `agreement-codes.ts`, `commission-rules.ts`, `disputes.ts`, `verifications.ts`, `media.ts`, and others: about 170 exported root-level actions, plus about 70 in `public/*`). The matrix test does not scan them.
3. SQL gates (correctly authoritative for mobile).

Layer 2 is the problem. It repeats role knowledge in about 100 `getMyProfile()` call sites and skips the "blocked = read-only" rule (§5.1). Fold it into the matrix (roadmap P1.4/P2.3).

### 2.5 Duplicated helpers across the three clients

`phone.ts` (marketplace, partner, core-sdk and SQL `_normalize_phone`), `media-url.ts` (×3 plus `packages/api`), `renewal.ts`, `video-validation.ts`, `device-id.ts`, `format.ts`, offer and showing status mappers. **The mobile copies already differ from each other** (`diff` shows differences in `media-url.ts`, `renewal.ts` and `video-validation.ts`). Both apps already link `@Gezalink/api-client` by `file:`, which is zero-dependency and type-checked under RN. That package (or a sibling `packages/shared-rn`) is the natural home for these helpers.

---

## 3. Flexibility & extensibility assessment

### 3.1 Identity and roles

- **One role per person.** `Profile.role` is a single enum, and the per-role profile tables are 1:1. A real organization will soon need overlaps: an advisor who also does intake on weekends, a city admin who also holds finance for a small city. Today that means a second account. **Recommendation:** keep `Profile.role` as the *primary* role for UX, and add a `staff_assignments(profile_id, role, scope_city_id, scope_sub_city_id, status)` table as the authorization source. Have the matrix's actor resolver read it. This is a contained change because the matrix already reasons in (role, scope) pairs.
- **`assignment_status` is stored 6 times** (`Profile` + 5 role tables), plus a legacy `is_active` boolean on 2–3 of them. The schema comment admits that "given the 1 role : 1 role-profile model the two are always equal". **Recommendation:** make the per-role (or `staff_assignments`) status the only copy, and derive `Profile.assignment_status` in the session-claims hook. Drop the `is_active` flags.
- `intake_agent` has no profile table. Its scope lives in `IntakeCityAssignment` and its status only on `Profile`, so it is already the odd one out.

### 3.2 State machines

The `workflow_transitions` + guard-trigger pattern is the best idea in the codebase. Today it covers only 4 entities. **Extend it to `listing`, `agreement`, `listing_transaction.verification_status`, `payout_request` and `agreement_code`** (roadmap P2.1). This one change turns A2, F1 and F2 from silent corruption risks into loud `illegal_transition` errors, and makes it data-driven to add a new status later (for example `deal → correction_requested`).

### 3.3 `Listing` is a god table

About 45 columns mixing catalogue facts (title, price, type), lifecycle (`status`, `expires_at`, `activated_at`, `archived_at`, `deleted_at`), the reserve (`reserved_at`, `reserved_deadline_at`, `reservation_extension_used`), monetization (`is_boosted`, `boosted_at`, `deal_price`, `deal_expires_at`, `deal_started_at`, `fomo_expires_at`, `is_demoted`), verification (`ownership_verification_status`, `last_verified_at`, `reverification_flagged_at`, `last_owner_contact_at`) and geo. **Recommendation, without over-abstracting:**
- Move reserve state to a `listing_reservations` row (one active at a time, with history for free).
- Move promotion state to the existing `ListingBoostRecord` plus a `listing_promotions` row for FOMO/deal price, and keep only a denormalized `is_boosted` for search.
- Leave everything else in place.

### 3.4 Commission and payees are hard-coded columns

`CommissionRule` has `company_pct`, `city_pct`, `subcity_pct`, `broker_pct`. Adding a payee type (for example a referral partner, or paying advisors, which §6.5 currently rules out) needs a migration and code changes in `commission.ts`, `finance.ts#materializeVerifiedTransaction`, the ledger and the payouts. **Recommendation:** `commission_rule_shares(rule_id, payee_kind, pct)` with a CHECK that the shares sum to 100 (a deferred constraint trigger). Keep the 4 existing kinds as rows. This is a moderate change, so do it only when a fifth payee is actually on the roadmap. Until then, note it as a known pivot cost.

### 3.5 `ListingSource` conflates origin and broker tier

`standard_broker_sourced` / `verified_broker_sourced` / `premium_broker_sourced` snapshot the broker's *tier* into the *source*. It is a reasonable commission snapshot, but a new tier means a new enum value plus a commission-rule row for each contract type. **Recommendation:** split it into `listing_source ∈ {owner, broker, staff}` and `broker_tier_at_listing` (a snapshot column). Do it together with §3.4, or not at all.

### 3.6 Hard-coded business constants

Ghost ladder (12 h / 48 h / 3 / 5 d), counter cap (10), reserve TTL (72 h) and extension count (1), ±20 % budget band in `_find_or_create_requirement`, renewal lead time (60 days in `transactions.ts:375`), and the login rate limit (10/10 s). Several already have a home in `SystemConfiguration`. Move the rest there when you touch them. `SystemConfiguration` itself is an append-only "latest row wins" table (`findFirst orderBy created_at desc`). That is fine, but it should get a typed accessor and a cache.

### 3.7 Geography is fixed at two levels

`City → SubCity` is hard-wired into scoping (matrix scopes, `cityWhere`, `sub_city_id` on listings, advisors and brokers). Expanding to regions or woredas means a schema change. **Do not abstract this now.** Keep scope resolution inside `permissions.ts` and `cityWhere`-style helpers so the change has one place to land. Note: `Listing` has no `city_id` (it is derived via `sub_city`), while `ListingTransaction` stores both, nullable and denormalized by trigger. Keep that pattern consistent.

### 3.8 Component boundaries

- `apps/portal/components` lives outside `src/`, so `src/` holds only routes. That is fine, but CLAUDE.md points at `apps/portal/src/lib/route-rules.ts`, which does not exist (the real file is `apps/portal/lib/route-rules.ts`).
- The portal depends directly on `@Gezalink/database` and `@aws-sdk/*`. The app imports it only in route handlers (auth routes and the legacy cron routes), which is acceptable. Delete the cron routes and the dependency surface shrinks.
- `packages/api` is one package serving three roles: Next Server Actions (`'use server'`, `next/cache`), plain domain logic for `apps/api`, and cron. The `server-only` + `--conditions=react-server` workaround (CLAUDE.md) is a symptom of this. **Recommendation (later, not now):** split `packages/api` into `@Gezalink/domain` (no Next imports) and `@Gezalink/portal-actions` (Next wrappers). Do it after P1 removes the legacy modules' duplication, so there is less code to move.

---

## 4. Feature completion matrix

### 4.1 Complete & solid

| Feature | Where | Notes |
|---|---|---|
| Customer identity, contact dedupe, verified-only profile linking | `_find_or_create_customer`, `_link_customer_profile`, `domain/customers.ts` | advisory-locked; shared MSISDN fixture |
| Inquiry ingestion (all 7 channels) → requirement | `create_inquiry`, `domain/inquiries.ts` | |
| Requirement lifecycle, expiry, terminal cascade | `_transition_requirement`, `_requirement_terminal_cascade`, `requirement-expiry` | guarded |
| Advisor assignment, reassignment, revoke handover | `_assign_requirement_advisor`, `role-assignment.ts:185` | optimistic concurrency (`assignment_conflict`) |
| Shortlist, activities, follow-ups | `domain/shortlist.ts`, `activities.ts`, `follow-ups.ts` | |
| Showings: executor model, calendars, OTP start, outcome | `domain/showings.ts`, broker RPCs | |
| Offer negotiation, counter cap, ghost ladder, on-behalf consent | `domain/offers.ts`, `offer-expiry` cron | |
| Agreement capture authority (capturer / filled_by / closer) | `_agreement_capturers`, `_require_agreement_capturer` | SQL-gated |
| Mobile deal close | `close_broker_deal_v2` | |
| Finance verification → ledger, invoice, payouts; two-step settlement | `finance.ts`, `ledger.ts`, `payouts.ts` | with reauth (but see F5) |
| REST API + generated typed client + OpenAPI | `apps/api`, `packages/api-client` | stale-artifact test |
| Better Auth identity, signed cookie cache, revocation deny-list | `packages/auth`, `middleware.ts` | |
| R2 two-bucket storage with fail-closed private routing | `storage.ts` | |
| Scheduler + 12 cron jobs with session-pinned advisory locks | `apps/scheduler`, `apps/api/src/routes/internal` | |
| Public marketplace browse, search, map, listing detail, favorites (guest local), saved searches | `apps/portal (public)`, `public/search.ts` | |
| Listing approval and ownership verification | `listings.ts`, `verifications.ts` | |
| Legacy provenance and redirects | `legacy_record_map`, `/admin/legacy/*` | |

### 4.2 Partially implemented / stubbed

| Feature | What exists | What is missing to finish |
|---|---|---|
| **Telegram / WhatsApp notifications** | channel enum, dispatcher branches | `sendTelegram`/`sendWhatsApp` are `console.log` stubs that return a fake message id, so `NotificationLog` records **success**. The retry worker's "alert every Super Admin" also goes through the Telegram stub, so **failure alerts are never delivered**. Needed: real adapters, or remove the channels and route alerts through SMS/email. (`cron/notification-retry.ts:26-40`) |
| **Push notifications** | Expo push for mobile (`push.ts`) | Pushes are triggered by client calls (D2, C1), and portal-originated offer and showing actions push nothing. Web push (`PushSubscription`) is unused. |
| **ERPNext hand-off** | `job_outbox` writes, drain endpoint | No handler, and an endless claim/release loop (F3). |
| **Lease contracts and renewal** | model, portal creation, renewal cron, admin pages | Not created by mobile close (G1). Not linked to deal or customer (G2). FK bug (E3). |
| **Disputes** | model, admin list and detail, resolve with ledger release | Only showing-bypass disputes can be created. No deal or commission dispute. `createDispute` has no caller (G3). |
| **Offers for phone-only customers** | explicit `customer_not_registered` | Contact-exchange and tenant-confirmation design for guests (D1). |
| **Agreed-amount reconciliation / variance gate** | `computeVariancePct`, `approveVarianceException` | Variance does not gate verification (E6). |
| **Web owner self-serve** | read-only list | Create, edit, offers response and media on web, or an explicit "mobile only" decision. Status labels are wrong (A4). |
| **Web listing report / newsletter** | UI | Calls to `report_listing` and to a subscribe action (§2.2). |
| **Prisma RPC ports** | 3 read RPCs behind a flag | Finish or abandon (§2.1). |
| **Session migration / 1.1.0 compat** | bridges in place | Removal on 2026-10-30, and when the version floor is raised. |
| **Portal 2FA** | email OTP flow | Off by default (`REQUIRE_2FA`), see §5.2. |
| **Audit coverage on legacy admin modules** | most financial actions | `TO_BE_IMPLEMENTED.md` 1.4 lists verification decisions, broker tier changes and listing edits as gaps (still open by inspection). |

### 4.3 Broken / misaligned

| Item | Why it is broken | Ref |
|---|---|---|
| Rejected deal → no correction path | `deal_exists`, listing stays closed, code consumed | F1, F2 |
| Listing delete leaves live offers and showings | no cascade on `deleted_at` | A1 |
| Portal rental close by non-SubCity-Admin | FK violation on `lease_contracts` | E3 |
| Blocked staff can mutate through legacy modules | no `assertActiveAssignment` | F5, §5.1 |
| `POST /v1/offers/:id/notify` | any user can push-spam any offer's parties | D2 |
| `createPaymentIntent` | references a nonexistent model | §2.2 |
| `company_commission_percentage` | editable, has no effect | F4 |
| Duplicate agreements per offer | no unique index | E2 |
| CI `migrate deploy` on a fresh DB | the repo cannot rebuild the DB (18 tables and 102 functions exist only in prod), and CI uses Postgres **16** against a 17.6 prod | §5.4 |
| CI path filters | `portal-ci.yml` ignores `apps/api/**` and `apps/scheduler/**`, and still lists `apps/public-web/**` and `prisma/**` | §5.4 |
| Web owner status labels | wrong enum keys | A4 |
| Telegram / WhatsApp "sent" | stubs report success | §4.2 |
| Canonical docs deleted in working tree | `docs/architecture/workflow.md` and all `docs/api/*` are deleted (uncommitted), yet CLAUDE.md and code comments cite them as canonical | §5.5 |

---

## 5. Codebase health & architectural issues

### 5.1 Security

| # | Issue | Evidence | Sev |
|---|---|---|---|
| H1 | **"Blocked = read-only" is not enforced outside `actions/*`.** `assertActiveAssignment()` is called in 13 files, all of them workflow wrappers plus `transactions.ts`, `lister-verification.ts` and `role-assignment.ts`. The roughly 170 root-level admin Server Actions (finance, listings, users, brokers, geography, boost, payouts, agreement codes, commission rules, disputes, verifications and others) authorize only by role string. A blocked city admin can still approve listings, provision users, issue agreement codes and approve variance. A blocked city_finance can still verify deals and confirm payouts. | `grep assertActiveAssignment` | **S1** |
| H2 | **Staff 2FA is off by default.** A password alone signs in super_admin and city_finance. With the login limiter at 10 req / 10 s per IP (and **disabled entirely** if the portal's `REDIS_URL` is unset in production: `apps/api/env.ts` warns at boot, the portal does not), credential stuffing against finance accounts is practical. **Recommendation:** require 2FA for `super_admin`, `city_admin` and `city_finance` regardless of the flag, and add a per-account lockout in addition to the per-IP limit. | `app/api/auth/login/route.ts:94-101`, `ratelimit.ts` | **S1** |
| H3 | Unauthenticated-in-effect push trigger | D2 | S1 |
| H4 | **The legacy Supabase JWT bridge** (`auth-migrate.ts`) still accepts tokens signed with `SUPABASE_JWT_SECRET`. That is fine for its window, but it is a second auth path to remove on schedule (2026-10-30). | `apps/api/src/routes/v1/auth-migrate.ts:17` | S2 |
| H5 | `offers_listing_id_fkey ON DELETE CASCADE`: a hard delete of a listing would silently erase negotiation history, while deals are `RESTRICT`. Listings are soft-deleted today, so this is latent. Align it to `RESTRICT`. | `live-schema.sql` | S3 |
| H6 | `public/*` marketplace actions authorize ad hoc (session presence plus ownership checks). There is no matrix row and no test scanning them. *(I found no specific hole in a spot check of `public/offers.ts` and `public/owner-listings.ts`. The gap is coverage, not a known exploit.)* | — | S2 |

### 5.2 Validation

- Zod is used in `listings.ts`. Most other legacy modules take raw objects and validate inline or not at all (for example `finance.ts#requestAdjustment` takes `amount: string` with no schema). The domain layer relies on SQL CHECKs, which is acceptable because SQL is the last line, but the user-facing messages then become raw SQL error codes.
- Phone validation exists in 4 copies (§2.5). The SQL and `core-sdk` copies are held together by a fixture, **the mobile copies are not**.
- `Agreement.agreed_amount` vs `ListingTransaction.closing_price`: no tolerance check (E6).

### 5.3 Error handling

- 40 bare `catch {}` / `catch (error: any)` blocks in `packages/api/src`. Several turn every failure into `INTERNAL` (`payments.ts`, `getMyProfile`), and `getMySubCityName` returns `null` on any error. This hides precisely the FK error in E3.
- Silent-success stubs (Telegram, WhatsApp, report-listing, newsletter) are worse than visible failures, because operations believe messages went out.
- Portal deep links are written in the old `/dashboard` shape and rewritten at read time (§2.1). This works, but it is a trap for any new consumer of `in_app_notifications.deep_link` (the mobile apps resolve them to `null`).

### 5.4 Data integrity & delivery pipeline

- **The database cannot be rebuilt from the repo.** 18 live tables and 102 functions have no `CREATE` in any tracked migration (verified 2026-09-28, still true: the first migration creates neither `cities` nor `listing_transactions`). The CI job "Apply migrations to a fresh database" therefore cannot pass, and runs Postgres 16 against 17.6 prod. The real source of truth is `infra/postgres/extracted/live-schema.sql`. **Recommendation:** squash to a baseline migration generated from `live-schema.sql`, mark it applied in prod, and run CI against that (roadmap P2.6).
- **Unguarded statuses** (§3.2): listing, agreement, deal verification, payout, code.
- **Duplicate agreements per offer** (E2).
- **Second copies:** `agreements.listing_id`/`showing_request_id` (E4), `assignment_status` ×6 (§3.1), `Profile.full_name` vs `Customer.full_name` vs `ListingTransaction.buyer_name` vs `Agreement.tenant_name` (four places for the customer's name at close; acceptable as point-in-time snapshots if labeled as such).
- **CI coverage:** `apps/api` (13 test files) and `apps/scheduler` changes do not trigger any workflow on their own.

### 5.5 Documentation drift

- *(Resolved 2026-10-19.)* The working tree deleted `docs/architecture/workflow.md`, all of `docs/api/*`, `docs/new/implementation_plan/*` and many audits, while CLAUDE.md and code comments still cited them. `workflow.md` has been restored unchanged. CLAUDE.md now has a "Documentation" section that points the remaining citations to their archived copies at commit `3ddd570`.
- CLAUDE.md inaccuracies: the `route-rules.ts` path; "rate limiting no-ops if Upstash env vars are absent" (it is now `REDIS_URL`); "owner self-listing in marketplace-app is closed off" (it is closed to **brokers** only. Tenants with `is_owner` still self-list).
- `apps/portal/TO_BE_IMPLEMENTED.md`, `PORTAL_TODO.md`: July-era, describe routes and models that no longer exist.

### 5.6 Anti-patterns worth naming

1. **Client-triggered side effects** (notify endpoints). Side effects belong in the transaction that changes the state, or in an outbox row written by it.
2. **Two implementations of one rule** (deal close, closer cascade, phone normalization, status labels in 3 clients).
3. **Status writes without a machine** (listing and the finance family).
4. **Stubs that report success.**
5. **Translating at read time instead of fixing at write time** (deep links).
6. **Type escape hatches** (`prisma as any`) hiding schema drift (`payments.ts`).

---

## Appendix: how findings were verified

| Finding | Command / file read |
|---|---|
| F1 | `finance.ts:745-790`; `close_broker_deal_v2` raises `deal_exists`; `DealVerificationStatus` has no correction state |
| A1 | `owner_delete_listing` body; `triggers.sql:14` (`AFTER UPDATE OF status`) |
| E1 | `transactions.ts:57-400` vs `functions.sql:2672`; `resolveDealCloser` in TS |
| E2 | `indexes.sql:19-26` (no unique on `offer_id`); `save_agreement_draft` dedupe on `client_draft_id` only |
| E3 | `transactions.ts:375-386`; `SubCityAdminProfile.id` FK; `DealClosedForm.tsx:169` requires lease dates for rentals |
| H1/F5 | `grep -rln assertActiveAssignment packages/api/src` → 13 files; `profile.ts#getMyProfile` does not check status |
| D2 | `apps/api/src/routes/v1/offers.ts:22-29`; `grep notifyOfferParties` → only `public/offers.ts` |
| F3 | `apps/api/src/routes/internal/index.ts:302-312` |
| F4 | `grep company_commission_percentage` → only `system-config.ts` |
| Telegram stub | `packages/api/src/cron/notification-retry.ts:23-40` |
| CI | `.github/workflows/portal-ci.yml:10-26, 75-118`; first migrations lack `CREATE TABLE cities/listing_transactions` |
| Helper drift | `diff` of `media-url.ts`, `renewal.ts`, `video-validation.ts` between the two apps |
