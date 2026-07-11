# Web Portal — Implementation Plan & Progress

Tracks the build-out of `apps/portal` against `pr.web-portal.md`. Ordered by
implementation phase. Checked items are shipped (commit hash in parentheses).
All work lands on branch **`web-portal-buildout`**.

Legend: `[x]` done · `[~]` partially done · `[ ]` not started · 🔒 blocked on another phase

---

## P0 — Foundation prerequisites
- [x] Shared Decimal-safe ETB formatter `formatETB` in `@Gezalink/core-sdk` (§6.6) — shipped with P2a (`164f2ac`)
- [x] Cursor-pagination pattern for new list server actions (used throughout P4)
- [x] Denormalize `city_id` + `sub_city_id` onto Lead / ShowingRequest / ListingTransaction / PayoutRequest — nullable cols + backfill + BEFORE-INSERT/UPDATE triggers (`fn_set_geo_from_listing`/`_transaction`, guarantee population) + FKs + indexes. Filters simplified (`getLeads`/`getTransactions`/`getShowings` use the denorm column instead of sub-city join). Kept nullable (not NOT NULL) for insert-path + Prisma-create safety on the shared DB

## P1 — Foundation & RBAC
- [x] **P1a** — `AssignmentStatus` + block fields on the 4 role-profile tables; `resolveAssignmentChain` fallback resolver + tests (`29f2218`)
- [x] **P1b** — admit `city_finance` + `call_center_agent`; `Profile.assignment_status` gate (revoked=denied, blocked=read-only + banner); step-up password re-entry (`session-security.ts`); 12h idle timeout (`ca2b54f`)
- [x] **P1b(2fa)** — email-OTP two-factor login (`6b4ad11`)

## P2 — Super Admin: City/Sub-city + System Config + Commission Rules
- [x] **P2a** — versioned city-scoped `CommissionRule` (spec model: total% × price, split fractions summing to 1.0) + resolver + spec-model compute + 5% seed (`164f2ac`, `addb3c5`)
- [x] **P2b** — City/Sub-city management: country/timezone/threshold/status, slug/polygon, delete-guards, activate/deactivate (`113cfc1`)
- [x] **P2c** — §1.4 Commission authoring UI (scope selector, live sum-to-100%, version history) (`24e0d8f`)
- [x] **P2d** — append-only versioned `SystemConfiguration` + moved all live reads to "latest" (`66d8908`)

## P3 — Super Admin: City Admin mgmt + Broker tiers + Reclassify
- [x] **P3(1)** — staff block / unblock / revoke wired to `assignment_status` (+ reauth on revoke); Access Control card (`2de582c`)
- [x] Broker tier management (promote/demote/suspend) — already existed in `brokers.ts`
- [x] **P3(2)** — frozen `is_high_value` (publish-time trigger + backfill) + migrated anti-leakage reads + Re-classify-all job (build-only) (`5bf5593`)

## P4 — Super Admin: Reports + Audit Log Explorer
- [x] **P4(1)** — Audit Log Explorer: filters (action/entity/actor/role/city/date) + cursor pagination + before/after diff (`fc1a8fe`)
- [x] **P4(2)** — Reports: Listings, Deals, Commissions, Leakage indicators (`cb656d9`)
- [x] **P4(2b)** — Reports: Leads funnel, Call-center performance (`e7327ad`)
- [x] Blocked-fallback impact report — `getBlockedFallbackReport` aggregates `audit_logs` `showing_scheduled` entries where `new_value.is_fallback` is true (recorded by P10 `createShowing`) by city + parsed fallback reason; `/dashboard/reports/fallback` page + reports-index tile

## P5 — City Admin portal
- [x] **P5(1)** — block-impact preview on the block-confirmation modal (§2.11) (`bd0d3a8`)
- [x] **P5(2)** — City Admin dashboard: KPIs, blocked-user watchlist, commissions payable, city alerts (§2.1) (`519d6c4`)
- [x] Sub-city / SubCity-Admin / Premium-Broker block-unblock — via P3(1) + P2b
- [x] City-scoped reports — via P4 `resolveScope`
- [x] §2.6–2.8 Listings / Leads / Showings / Deals oversight — scoping verified; fixed `getLeads` + `listListings` (were unscoped for city_admin → now city-filtered); `getShowings`/`getTransactions` already scoped
- [x] §2.10 City-level commission-rule override *proposals* → Super Admin approval queue — `commission_rule_proposals` table + `proposeCommissionOverride`/`getCommissionProposals`/`approve`/`reject`; `/dashboard/commission/proposals` page (city_admin proposes, super_admin approves→publishes versioned rule); middleware + sidebar wired

## P6 — SubCity Admin: Availability Calendar
- [x] `CalendarSlot` state machine verified complete: fixed 4-slot/day model, month/daily UI (`schedule-month.tsx`, `daily-detail.tsx`), `blockScheduleSlot`/`unblockScheduleSlot` with live-showing clash guard (no-overlap), City-Admin `blocked_from_showings` banner (`subcity-field.ts`, §9.7)

## P7 — SubCity Admin: Showings + Deal Closure
- [x] Showing state machine verified complete: `startFieldShowing` (GPS stamp) → `verifyFieldShowingCode` (OTP, mis-entry logged) → `completeFieldShowing` (all 5 outcomes; no-show requires unverified code; Interested → lead `negotiating`) (`subcity-field.ts`, `showing-execution.tsx`) — call-center outcome notifications deferred to P14
- [x] Negotiation management + `OfferLog` — `offer_logs` table + `negotiation.ts` (offer/counter/accept/reject → lead status machine) + lead-detail `NegotiationPanel`
- [x] Deal Closure switched to the P2a `getEffectiveCommissionRule` resolver: `closeListingDeal` now freezes `commission_rule_id` + stores `total_commission`, split via `computeCommissionFromRule` (replaces legacy `CommissionSetting`)

## P8 — SubCity Admin: Commission History + Listings browse
- [x] `my-ledger` §3.7: `getMyPendingCommissions` (aging buckets 0-7/8-14/15-30/30+) + `escalateCommission` (idempotent, audit-log marker) → `CommissionAging` card
- [x] Listings-in-my-sub-city browse + quick-share — `subcity/listings` page (reuses auto-scoped `listListings`) + `ShareListingButton` (copies public URL); field-ops hub tile

## P9 — Call Center: Queue + Convert + Qualify  *(net-new portal)*
- [x] Pending ContactAttempts queue + expiration cron (`882f549`) — realtime deferred to P14
- [x] ContactAttempt detail → Convert to Lead (atomic, anti-leakage) (`882f549`)
- [x] Lead qualification (Stage 4) (`1b7c7f4`)
- [x] Per-agent city scoping — `callCenterCityIds`/`cityScopeClause` now wired into the queue (`getPendingContactAttempts`), detail, phone-match, and convert paths (super_admin = all cities; agent = assigned only). Agent↔city assignment table (`call_center_assignments`) managed via `users.ts`

## P10 — Call Center: Availability + Scheduling + Fallback  *(net-new portal)*
- [x] Availability verification (Scenario A/B) (`50d6cc4`)
- [x] Showing scheduling with the full fallback chain (`a9ba1fa`) — records the fallback marker in the audit log
- [x] Similar-listing recommendations (`50d6cc4`)

## P11 — City Finance: Verification Queue + Verify/Reject  *(net-new portal)*
- [x] Pending financial verification queue (cursor; realtime deferred to P14) (`d1b9ecc`)
- [x] Verify Payment (reauth) → Invoice generated; PayoutRequests already exist from close (`d1b9ecc`)
- [x] Reject / request correction (`d1b9ecc`)
- [ ] ⚠️ Run the P3(2) Re-classify-all job only AFTER this phase (§7)
- Note: existing city_admin payout path (confirmDealPayment/settlePayout) overlaps the spec's city_finance flow — reconcile in P12/P13

## P12 — City Finance: Payments + History
- [x] Commission payment initiation (Payment Submitted → Paid two-step, reauth) (`79a2210`)
- [x] Deprecated the city_admin payout path → city_finance; city_admin read-only via reports (`79a2210`)
- [~] Commission history + audit trail — transitions audit-logged (commission_payment_submitted/paid); a dedicated history view can reuse the audit explorer / Commissions report

## P13 — City Finance: Adjustments + Reversals + Reconciliation
- [x] Adjustment + Reversal (dual approval, compensating ledger entries) (`987c6fb`)
- [~] Financial reports — covered by P4 Commissions/Deals reports (city-scoped)
- [x] Bank-statement reconciliation import (CSV) (`efb8fcf`)

## P14 — Cross-cutting: Notifications + Realtime  *(key-events slice)*
- [x] Notification stack exists (`NotificationLog`, `InAppNotification`, push)
- [x] Key events wired: showing outcome (not-interested/follow-up/owner-cancelled/no-show) → Call Center agents in the city (`completeFieldShowing`); commission escalation → City Finance (`escalateCommission`), both via `notifyInApp` using the denorm `city_id`
- [x] Supabase Realtime: finance verification queue subscribes to `listing_transactions` changes (`VerificationQueue`), joining the existing leads + notification-bell channels
- [ ] Full §6.1 fan-out matrix (every pr-broker §12 event; WhatsApp) + continuity tests — remaining

## P15 — Hardening
- [x] RLS audit + enable: verified every RLS-disabled public table has **zero** `anon`/`authenticated` grants (portal = service role BYPASSRLS; mobile = SECURITY DEFINER RPCs) → enabled RLS on all 34 remaining tables (now 43/43 with RLS on) as a safe, reversible deny-all default. Includes `commission_rules`, `offer_logs`, `commission_rule_proposals`, and the denorm tables.
- [x] Immutable-record triggers: `fn_lock_transaction_financials` (closing_price + frozen commission_rule_id) and `fn_lock_invoice_identity` (invoice_number + transaction_id)
- [x] Blocked-user test: `assignment-gate.test.ts` covers active-pass / blocked-deny / revoked-deny / unauth on `assertActiveAssignment` (the write-action gate)
- [~] Remaining advisor findings (pre-existing, not auto-fixed — need per-item review): 3 `security_definer_view`, `function_search_path_mutable`, leaked-password protection
- [ ] i18n en/am — N/A to the portal (English-only); public-web i18n is next-intl JSON, not a DB table

----

## Retrofit debt (running)
- [ ] Portal lint baseline red (~163 pre-existing errors, unrelated files)
- [ ] `TransactionLedger.tsx` uses `Number(decimal)` for money display → fix in P11/P12
- [ ] `seed.ts` doesn't seed `commission_rules` (only the hand-SQL does)
- [x] `commission_rules` RLS — enabled in P15 (deny-all; no client grants exist, Prisma service role bypasses)
- [ ] Remove/guard `NEXT_PUBLIC_BYPASS_OTP` dev login bypass before production
