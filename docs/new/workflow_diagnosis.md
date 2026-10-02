# GezaLink Workflow Diagnosis

**Date:** 2026-10-02
**Target workflow:** `docs/new/update_workflow.md`
**Branch inspected:** `portal-audit-fixes` (working tree, including uncommitted changes)
**Verdict:** **Outcome B: no blocking flaw.** The target workflow holds up as a brokerage model. Implementation planning goes ahead in `docs/new/implementation_plan/`.

**Revisions:**
- 2026-10-02 (1): D6 revised. The advisor books **and** executes showings.
- 2026-10-02 (2): D6b resolved as **D10, option B**: the advisor captures the Agreement, and a designated closer finalizes it. D9 is rewritten so historical meaning is preserved, with a permanent old → new record map (§8). §9 is a full consistency re-read, and the contradictions it found are fixed in the plan.

This document records:

1. the evidence the verdict rests on;
2. a map of how each concept works today;
3. a classification of every existing concept (KEEP / REWRITE / MERGE / RENAME / MIGRATE / DEPRECATE / REMOVE);
4. the places where the target document is ambiguous or silent, and how this plan reads them. Each reading has a recommendation. None of them blocks implementation, because the domain model has the same shape whichever way the business decides. The ones the business may want to confirm are marked **CONFIRM**;
5. defects in the current implementation that the rewrite removes.

---

## 1. Evidence base

### 1.1 What was inspected

- `packages/database/prisma/schema.prisma`, read in full (3,890 lines, 64 models, 60 enums).
- `infra/postgres/extracted/functions.sql`, the live SQL surface (114 functions). All CRM-relevant functions were read: `submit_offer`, `submit_offer_on_behalf`, `respond_offer`, `_attach_or_create_offer_lead`, `resolve_offer_advisor`, `submit_lead`, `close_broker_deal`, `complete_broker_showing`, `request_showing`, `cancel_showing`, `confirm_showing`, `adopt_guest_activity`, `_require_call_center_agent`, `_require_scheduler`, `_mark_agreement_signed`.
- The whole Agreement surface (for D10):
  - SQL: `save_agreement_draft`, `mark_agreement_tenant_signed` / `_owner_signed`, `_mark_agreement_signed`, `register_agreement_photo`, and the code-consumption block of `close_broker_deal`;
  - TypeScript: `agreements.ts` (incl. `validateAndConsumeAgreementCode`), `agreements-core.ts`, `agreement-codes.ts`, `reservations.ts`, `transactions.ts#closeListingDeal` (closer cascade, tenant-confirmation rule), `finance.ts#verifyDeal` (Agreement evidence gate, `verifyDealManualOverride`), `advisor-deals.ts`, `assignment.ts#resolveDealCloser`;
  - partner-app: `services/agreements.ts`, `lib/agreement-draft-store.ts`, `app/agreement/[listingId].tsx`, `app/close-deal/[leadId].tsx`;
  - schema: `Agreement`, `AgreementEvent`, `AgreementCode`, `AgreementCodeBatch`, `ReservationConflict`, and the enum comments that document their purpose.
- `packages/api/src/**`. Exported surfaces were mapped for 36 CRM modules, and the headers and role gates of the critical ones were read.
- `apps/portal`:
  - all 96 admin pages;
  - the 21 public pages;
  - `lib/route-rules.ts`;
  - `components/layout/Sidebar.tsx`;
  - the `call-center/`, `leads/` and `advisor/` component folders.
- `marketplace-app` and `partner-app`: every RPC each app calls (42 and 48 respectively), plus the listing-detail CTA gating.
- `apps/api` (`rpc/http-map.ts`, internal cron routes) and `apps/scheduler`.
- Prior audits: `docs/crm/01–04`, `docs/crm_domain_architecture_third_order_review_sep23.md`, `docs/advisor/sep_25_implementationplan.md`, `docs/callcenter/sep_25_implementationplan.md`, `docs/erpnext/erpnext-integration-audit.md`.
- `infra/postgres/extracted/table-rowcounts.txt`, the production row counts extracted 2026-09-28.

### 1.2 Production data volume (decisive for migration strategy)

| Table | Rows | | Table | Rows |
|---|---|---|---|---|
| profiles | 23 | | offers | 2 |
| agreements / agreement_codes | 0 / 0 | | reservation_conflicts | 0 |
| listings | 54 | | offer_events | 6 |
| leads | 6 | | showing_requests | 3 |
| contact_attempts | 27 | | listing_transactions | 1 |
| property_requests | 0 | | invoices | 1 |
| customer_identities | 0 | | transaction_ledger_entries | 5 |
| customer_contact_points | 0 | | payout_requests | 3 |
| callbacks | 0 | | audit_logs | 71 |

**Conclusion.** The CRM half of production is pilot-scale. There is no reason to keep legacy CRM structures for data reasons.

The only records that must be retained without loss are financial or legal:

- 1 transaction;
- 1 invoice;
- 5 ledger entries;
- 3 payouts;
- the audit log.

The plan therefore uses a **clean schema replacement**, deployed as expand → backfill → contract. It does **not** use long-lived compatibility layers. The one compatibility window it does allow is for **installed mobile app builds**: they call RPCs by name and cannot be updated at the same moment as the server. That window is bounded and documented in Stage 4.

### 1.3 Constraints carried into the plan (from repo evidence, not opinion)

- The live database is the source of truth. It is captured in `infra/postgres/extracted/live-schema.sql`.
  - `prisma migrate dev` must never run. It would drop six FKs that production has and Prisma does not model.
  - Migrations are hand-authored SQL, gated by `infra/scripts/verify-schema-drift.sh`, and followed by `infra/scripts/extract-live-sql.sh` and `pnpm generate:api`.
- Mobile clients reach Postgres through `apps/api`'s RPC registry (`apps/api/src/rpc/http-map.ts`). Argument signatures are generated from the live catalog.
  - RPC error strings are API. Six client copy maps key on them.
- Authorization lives in 107 `SECURITY DEFINER` functions and in TypeScript action gates, not in RLS.
  - Every new SQL function needs an explicit actor check.
  - `apps/api` request paths must use `withUser()`.
- ERPNext is **not integrated**. There is no ERPNext or Frappe code anywhere. Finance runs inside GezaLink today: `finance.ts → materializeVerifiedTransaction`, the ledger, invoices and payouts.

---

## 2. Current-state map

### 2.1 The current funnel, as built

```text
                         ┌─────────────── direct tier (listing.is_high_value = false) ───────────────┐
Listing (low value) ───► owner phone / WhatsApp revealed — GezaLink not a party, nothing recorded
                    └──► web-only "Schedule viewing" → request_showing / requestShowing → ShowingRequest
                         (no Lead, dispatched to a SubCity Admin; mobile has no equivalent)

                         ┌─────────────── managed tier (listing.is_high_value = true) ───────────────┐
Listing ── "Talk to GezaLink" ──► ContactAttempt (2h TTL, often no phone) ──► agent converts ──► Lead (per listing)
Listing ── "Send Offer" ────────► Offer (tenant Profile required, assigned_advisor_id resolved)
                                    └── on ACCEPT ──► _attach_or_create_offer_lead ──► Lead (source=offer)
Find-me form ─────────────────────► PropertyRequest (no listing) ──► agent matches a listing ──► Lead (source=find_me)

Lead (one per customer × listing)
  status: new → unlocked → contacted → qualified → availability_confirmed → showing_scheduled → negotiating → converted | archived
  owning_advisor_id (Lead)  ≠?  assigned_advisor_id (Offer)   ← two ownership fields, can disagree
  assigned_subcity_admin_id (showing rep)  + ShowingRequest.assigned_rep_id/_broker_id/_subcity_admin_id
  ──► ShowingRequest (lead_id) ──► Agreement (lead_id) ──► ListingTransaction (lead_id, offer_id, listing_id UNIQUE)
CustomerIdentity: optional, nullable FK on Lead/ContactAttempt/PropertyRequest/Callback, no name, "fails soft"
```

### 2.2 Concept-by-concept map

| Concept | DB | Backend (TS) | SQL RPCs | Portal | Mobile | Roles / ownership |
|---|---|---|---|---|---|---|
| **Lead** | `leads` (9-value `LeadStatus`, `LeadSource`, `LeadClosureReason`, SLA fields, qualification fields, closure fields, `owning_advisor_id`, `assigned_subcity_admin_id`, `customer_identity_id`, `qualification_source_lead_id`) | `leads.ts`, `contact-attempts.ts` (qualify/amend/reassign), `availability.ts` (availability/swap/close), `lead-closure.ts`, `scheduling.ts`, `advisor-ownership.ts`, `customer-cases.ts`, `cron/sla-breach.ts`, `reports.ts`, `dashboard.ts`, `public/tenant-account.ts#getTenantLeads` | `submit_lead` (dead: no caller), `_attach_or_create_offer_lead`, `complete_broker_showing` (writes status), `close_broker_deal(p_lead_id)`, `submit_offer_on_behalf(p_lead_id)`, `adopt_guest_activity`, `resolve_offer_advisor` | `/admin/leads`, `/admin/leads/[id]`, `/admin/call-center/lead/[id]`, `/admin/advisor/cases`, `/admin/advisor/cases/[id]`, `/(public)/account/leads`, `LeadsTable` realtime topic `leads:<id>` | partner `close-deal/[leadId]` | intake qualifies; advisor owns via `owning_advisor_id`; subcity admin runs showing; status written by 6+ paths |
| **ContactAttempt** ("Call Request") | `contact_attempts` (`ContactAttemptStatus`, 2h `expires_at`, `converted_lead_id`) | `contact-attempts.ts`, `public/contact-attempt.ts`, `cron/contact-attempt-expiry.ts` | `create_contact_attempt`, `expire_contact_attempts` | `/admin/call-center` (queue), `/admin/call-center/[attemptId]` | marketplace `create_contact_attempt` | call_center_agent, city-scoped via listing |
| **PropertyRequest** (find-me) | `property_requests` (typed criteria, `matched_lead_id`) | `property-requests.ts`, `public/find-me.ts`, `find-me-requirement.ts` | `create_find_me_request` | `/admin/call-center/requests(/[id])`, `FindMeBriefPanel`, `FindMeBridgePanel` | marketplace find-me sheet | call_center_agent |
| **CustomerIdentity** | `customer_identities` (no name/email; `profile_id` unique; prefs), `customer_contact_points` (unique `(channel,value)`) | `customer-identity.ts` (fails soft → `null`), `customer-identity-keys.ts`, `customer-cases.ts` (360) | read inside `resolve_offer_advisor`, `_attach_or_create_offer_lead` | `/admin/call-center/customers(/[id])` | none | none |
| **Callback** | `callbacks` (exactly-one-of four context FKs, app-enforced) | `callbacks.ts`, `callback-reason.ts` | none | `/admin/call-center/callbacks`, `/tasks`, `/advisor/follow-ups` | none | assigned agent |
| **Advisor ownership** | `Lead.owning_advisor_id`, `Offer.assigned_advisor_id` (both FK `profiles`, accept legacy agents) | `advisor-ownership.ts`, `contact-attempts.ts#reassignLeadAdvisor`, `offers.ts` | `resolve_offer_advisor` (5 tiers incl. legacy agent fallback) | `AdvisorReassignPanel` | marketplace `advisor-card` | can disagree per `docs/advisor-role-implementation-plan.md:368` |
| **Offer** | `offers` (`tenant_id` NOT NULL Profile, 9-value `OfferStatus`, `assigned_advisor_id`, `lead_id`, ghost/backup fields), `offer_events`, `offer_advisor_actions`, `call_center_on_behalf_actions` | `offers.ts`, `ghost-offers.ts`, `public/offers.ts`, `notify-offer.ts`, `cron/offer-expiry.ts` | `submit_offer`, `submit_offer_on_behalf`, `respond_offer`, `respond_offer_on_behalf`, `withdraw_offer`, `report_fall_through`, `get_my_offers`, `get_offer_thread`, `owner_list_offers`, `get_public_offer_counts` | `/admin/call-center/offers`, `/ghost`, `/admin/advisor/offers/[id]`, public `/offers(/[id])` | marketplace offers, partner offers tab | customer self-serves; owner/broker responds; advisor nudges only; call center acts on behalf |
| **Showing** | `showing_requests` (8-value status, `client_id` NOT NULL Profile, three executor FKs + `assigned_rep_id`, `lead_id`, OTP, geofence) | `showings.ts` (old dispatch pipeline + oversight), `scheduling.ts` (call-center booking), `subcity-field.ts` (field rep), `public/showings.ts`, `assignment.ts`, `calendar-slots.ts`, `cron/showing-reminder.ts` | `request_showing`, `cancel_showing`, `confirm_showing`, `start_broker_showing`, `verify_broker_showing_code`, `complete_broker_showing`, `reschedule_broker_showing`, `get_broker_showing`, `get_my_appointments`, `notify_overdue_showings` | `/admin/showings`, `/admin/schedule/**`, public `/appointments` | marketplace appointments, partner schedule | call_center_agent books; Premium Broker → SubCity Admin → City Admin executes |
| **Lister verification** | `lister_verification_tasks` (`lead_id` SQL-FK) | `lister-verification*.ts`, `availability.ts#logListerCall` | none | `/admin/call-center/lister-verification` | none | call center + advisor (own) |
| **Agreement** | `agreements` (`lead_id`, `showing_request_id`, `filled_by_id`), `agreement_events`, `agreement_codes` (allocated to a named custodian, consumed at close), `reservation_conflicts`. 0 production rows. | `agreements*.ts`, `agreement-codes.ts`, `reservations.ts` | `save_agreement_draft`, `mark_agreement_*_signed`, `register_agreement_photo`, `_mark_agreement_signed` (winner offer by **phone match**; first tenant signature takes the 72h hard reserve) | `/admin/transactions/[id]/agreement`, `/admin/agreement-codes`, `/admin/reservation-conflicts` | partner `agreement/[listingId]`, `close-deal/[leadId]` | `_require_scheduler` (any broker or SubCity Admin, **no ownership check**). Codes allocatable to SubCity Admin / premium broker only. Close requires `filled_by_id = closer` (see D10, §6 items 12–13) |
| **Deal** | `listing_transactions` (`listing_id` **UNIQUE**, `lead_id`, `offer_id` unique nullable) | `transactions.ts#closeListingDeal`, `finance.ts`, `ledger.ts`, `payouts.ts`, `advisor-deals.ts` | `close_broker_deal`, `confirm_closing_amount`, `list_broker_deals`, `get_broker_deal` | `/admin/listings/[id]/close`, `/admin/transactions/**`, `/admin/finance/**` | partner deals | closer cascade; finance verifies |
| **Roles** | `UserRole` incl. `call_center_agent`, dead `direct_owner`; `CallCenterAssignment` (city scope) | `role-assignment.ts`, `users.ts`, `types.ts` | `_require_call_center_agent`, `_require_scheduler`, `_require_broker` | `route-rules.ts`, `Sidebar.tsx`, `user-meta.tsx` ("Intake Agent" label only) | none | none |

---

## 3. Classification of every existing concept

| Existing concept | Target | Action | Rationale (repo evidence) |
|---|---|---|---|
| `Lead` (table, enums, all modules, all pages) | `PropertyRequirement` + `RequirementListing` (shortlist) | **REMOVE / REPLACE** | Listing-scoped, so one customer with five listings means five Leads. That is the exact anti-pattern target §3 rejects. Six status writers, two advisor fields. |
| `LeadStatus` / `LeadSource` / `LeadClosureReason` | `RequirementStatus` / inquiry channel / `RequirementCloseReason` | **REMOVE** | The pipeline stages mix requirement state with listing availability and showing state. |
| `Lead` qualification fields | `PropertyRequirement` criteria + `qualified_at/by` | **MERGE** | These are facts about the customer's demand, not about one listing. |
| Qualification carry-forward (`qualification_source_lead_id`, `resolveCarriedQualification`) | Not needed | **REMOVE** | It exists only because qualification was per listing. One requirement removes the problem. |
| `Lead` SLA fields + `cron/sla-breach.ts` | Derived intake SLA in queries | **REMOVE** | The SLA is computed from `created_at` plus config. A cron writing a boolean is a second source of truth. |
| `ContactAttempt` | `Inquiry` (channel `contact_property`) | **MERGE** | A dial tap is an inquiry. The 2h window becomes `Inquiry.expires_at`. |
| `PropertyRequest` | `PropertyRequirement` created from an `Inquiry` (channel `find_me`) | **MERGE** | The typed criteria columns move onto the requirement as they are. |
| "Call Request" / "Property Request" UI labels | "Inquiries" | **REMOVE** labels | Vocabulary cleanup (target §28). |
| `CustomerIdentity` | `Customer` (gains name, email, status, created_by) | **REWRITE + RENAME** | Has no name today, "fails soft" to `null`, and its contact uniqueness is `(channel, value)`. That lets the same number exist as `phone` on identity A and `whatsapp` on identity B. |
| `CustomerContactPoint` | `CustomerContact` with unique `(kind, value)` | **REWRITE** | The key-space must sit in the unique constraint (`phone`, `telegram`, `email`). WhatsApp becomes a flag on a phone contact. |
| `adopt_guest_activity` (matches on the **last 9 digits**, links on unverified phone) | `linkCustomerToProfile` (verified contact only) | **REWRITE** | The current implementation links a guest's history to anyone whose `auth.users.phone` shares 9 digits. A claimed phone must be OTP-verified. |
| `Callback` | `FollowUp` (context: requirement or inquiry) | **RENAME + REWRITE** | The concept is genuine. The four-way polymorphic context collapses to two. |
| `OfferAdvisorAction` | `Activity` (types `owner_outreach`, `note`) | **MERGE** | The same thing as any other logged staff activity. |
| `call-center-interactions.ts` (a union read over four tables) | `Activity` table | **MERGE** | One activity log instead of a four-way union. |
| `CallCenterOnBehalfAction` | `OnBehalfAction` | **RENAME** (keep shape) | This is a legal consent record and `offer_events.call_record_id` references it. Advisors now write it too. |
| `ListerVerificationTask` | Same, `lead_id → requirement_id` | **KEEP** (re-key) | It has its own lifecycle (SLA, attempts, outcome) and chases the property side. |
| `Lead.owning_advisor_id` + `Offer.assigned_advisor_id` | `PropertyRequirement.current_advisor_id` (sole current owner) + `RequirementAdvisorEvent` (history) | **REWRITE** | One authoritative field. |
| `resolve_offer_advisor` | `resolve_requirement_advisor` | **REWRITE** | Routes on the requirement's area, not a listing. Drops the legacy-agent tier. Continuity tier = the customer's other active requirement. |
| Legacy-agent carve-outs (`ADVISOR_QUEUE_ROLES`/`ADVISOR_ACTION_ROLES` admitting `call_center_agent`) | none | **REMOVE** | Explicitly called "legacy" in code. Zero production offers depend on it. |
| `Offer` | `Offer` keyed by `customer_id` + `requirement_id` + `listing_id` | **REWRITE** | `tenant_id NOT NULL → Profile` means an advisor cannot make an offer for a phone-only customer (`tenant_not_registered`). |
| `OfferStatus` (9 values) | `draft, submitted, countered, accepted, rejected, withdrawn, expired, fell_through` | **REWRITE** | `ghost` becomes a derived SLA flag (`ghost_at`). `auto_declined` becomes `rejected` + `close_reason`. `fell_through` is kept (§5 D3). |
| `OfferEvent` | Same | **KEEP** | Append-only negotiation thread. |
| Ghost ladder, backup queue, two-tier reserve | Same | **KEEP** | Target §12/§30 explicitly preserves them. |
| `ShowingRequest` | `ShowingRequest` keyed by `requirement_id`, single `executor_id` | **REWRITE** | Today there are three executor FKs plus `assigned_rep_id`. `client_id NOT NULL → Profile` blocks guest customers. |
| `ShowingStatus` (8 values) | `requested, confirmed, in_progress, completed, cancelled, no_show` | **REWRITE** | `dispatched`/`scheduled` collapse into `confirmed`. `bypassed` becomes `cancelled` + `cancel_reason`. `tenant_did_not_attend` becomes `no_show`. `in_progress` is kept because the geofence start depends on it. |
| `ShowingOutcome` | `interested, not_interested, needs_follow_up` | **REWRITE** | `owner_cancelled` / `tenant_did_not_attend` are statuses, not outcomes. |
| Old Tier-2 dispatch pipeline (`showings.ts#dispatchShowing/scheduleShowing/assignShowingToAdmin`, `request_showing`, web `schedule-viewing-sheet`) | Unified showing booking | **REMOVE** (§5 D2) | Web-only and absent from mobile. It duplicates `scheduling.ts`. |
| Three showing-completion paths (`showings.ts`, `subcity-field.ts`, SQL `complete_broker_showing`) | One domain transition | **MERGE** | Two of the three write `Lead.status` unguarded. |
| `CalendarSlot`, OTP, geofence | Same; advisors gain calendars | **KEEP** | Working infrastructure (target §30). `owner_id` already accepts any profile. |
| `resolveAssignmentChain` (Premium Broker → SubCity Admin → City Admin) | Default *delegate* suggestion inside a wider executor pool that also contains the current advisor and cover advisors | **KEEP + EXTEND** (D6) | The advisor is currently absent from every executor path. |
| `ShowingRequest.assigned_rep_id` (uniform conductor) | `executor_id` (assigned) + new `executed_by_id` (actual) | **RENAME + EXTEND** (D6) | Explicit assignment plus a record of who actually ran the showing. |
| Role-based showing write gates (`SHOWING_WRITE_ROLES`, `CALENDAR_ROLES`, `_require_scheduler` on showing RPCs, `_can_reschedule`, `ensureCallCenter`) | One executor-based gate (`_require_showing_executor`) + `can('showing.book')` | **REWRITE** (D6) | They exclude advisors; see §6, item 11. |
| `Agreement.lead_id` | `Agreement.offer_id` (the only link; requirement and customer are derived through the offer) | **REWRITE** | Removes the best-effort winner match by tenant phone in `_mark_agreement_signed`. No separate `agreements.requirement_id`: it could disagree with the offer's requirement (§9). |
| Agreement authority (`_require_scheduler`, `requireAgreementActor`, `filled_by_id = closer` at code consumption) | **Capture** by an agreement capturer (current advisor, a completed showing's executor, or the designated closer); **finalize** (code confirmation + deal close) by the designated closer only (D10) | **REWRITE** | Today any broker can sign any agreement, and capture is fused with closing, which deadlocks whenever the capturer is not the cascade closer (§6 items 12–13). |
| `AgreementCode` custody | Same table; custodians now include advisors and City Admins. New status `bound_to_agreement` (form used, awaiting close) | **EXTEND** (D10) | The code is the paper form's serial. Whoever carries forms must be accountable for them. |
| `AgreementEvent`, `ReservationConflict`, two-tier reserve, 72h TTL + one extension, `verifyDeal` Agreement gate, `verifyDealManualOverride` | Same | **KEEP** | Working integrity controls. Unchanged by D10. |
| `ListingTransaction` | Deal (model name kept; UI says "Deal") | **KEEP**, with changes | Finance and the ledger depend on it. |
| `ListingTransaction.listing_id @unique` | Removed (`offer_id` stays unique) | **REWRITE** | A rental unit can only ever be let **once** today. That is a real-world failure (§6.1). |
| `ListingTransaction.lead_id` | none (requirement reached via offer) | **REMOVE** | |
| Finance (ledger, invoices, payouts, commission rules) | Same, behind a defined boundary | **KEEP** | ERPNext does not exist yet (§5 D8). |
| `UserRole.call_center_agent` | `intake_agent` | **RENAME** | The UI already says "Intake Agent" (`user-meta.tsx:23`). |
| `UserRole.direct_owner` | none (`Profile.is_owner`) | **REMOVE** | Dead, but still offered in the create-user UI. |
| `CallCenterAssignment` | `IntakeCityAssignment` | **RENAME** | |
| `call-center-*.ts` (hub, inbox, dashboard, sla, tasks, interactions) | `intake-*.ts` | **REWRITE** | Five inbox sources become two: open inquiries and new/qualifying requirements. |
| `LeadSubmissionLog` | Rate limiting on `inquiries` | **REMOVE** | Only `submit_lead` writes it, and `submit_lead` has no caller. |
| `public/leads.ts#reUnlockContactLinks` | Folded into `public/inquiries.ts` | **MERGE** | |
| `AuditAction` lead/contact-attempt/property-request/callback values | New requirement/inquiry/follow-up values are added. The legacy values are **kept, deprecated, write-blocked** | **DEPRECATE** | `audit_logs` is an audit record and is never rewritten (D9). |
| `SavedSearch` → find-me link | `Inquiry.saved_search_id` | **MIGRATE** | |
| Advisor workspace (`/admin/advisor/cases`, `/availability`, `/offers/[id]`, `/follow-ups`) | `/admin/requirements/*`, `/admin/offers/*`, `/admin/follow-ups` | **REWRITE** | |
| Call-center hub (12 routes) | `/admin/intake` (dashboard + inbox), `/admin/customers`, `/admin/follow-ups`, `/admin/activity` | **MERGE** | |

---

## 4. Is the target workflow sound? (the major-flaw test)

Each item from the quality gate in the request:

| Question | Finding |
|---|---|
| Can a real employee understand it? | Yes. "Intake finds and qualifies. Advisor owns the requirement. Broker/owner owns the property. Showing can be delegated. Accepted offers become deals." This matches how Ethiopian brokerages already split customer side from property side. |
| One customer, many independent requirements? | Yes. Modelled directly. |
| Exactly one current advisor per active requirement? | Yes. Enforceable with a single column and a CHECK. |
| Property-side ownership separated? | Yes. `Listing.owner_id` / `local_broker_id` already exist and stay the only property-side owners. |
| Showing delegable without transferring ownership? | Yes. `executor_id` on the showing; ownership stays on the requirement. |
| Offer belongs to customer + requirement + property? | Yes. Enforced with composite FKs (Stage 1). |
| Accepted offer becomes a transaction? | Yes, with the clarification in D3. |
| Finance separated? | Yes. Boundary defined; ERPNext is a later, separate track. |
| Anything removable without losing capability? | Yes. Lead, ContactAttempt, PropertyRequest, qualification carry-forward, the lead SLA cron, OfferAdvisorAction, LeadSubmissionLog, the old dispatch pipeline, and the legacy-agent fallback. All are removed in the plan. |

No item fails. The issues below are **interpretation gaps**. The target is silent or loose, and a reasonable default exists that does not change the shape of the schema.

---

## 5. Interpretation decisions (non-blocking)

### D1. The brokerage workflow applies to GezaLink-mediated interactions only. **DECIDED 2026-10-02 (default)**

**Evidence.** Listings are frozen into two tiers at publication: `listings.is_high_value`, set by trigger `set_listing_high_value` against `anti_leakage_threshold_etb` (production default 30,000 ETB).

- **Direct-tier listings** reveal the owner's phone, WhatsApp and Telegram. They offer no Send Offer (`marketplace-app/src/app/listing/[id].tsx:828`, `listing-detail.ts:227`). GezaLink is not a party to that contact.
- **Managed-tier listings** offer "Talk to GezaLink" and "Send Offer".

The target never mentions the tiers.

**Reading.** Customer → Requirement → Intake → Advisor applies to every interaction where GezaLink is a party:

- managed-listing contact;
- any offer (offers already exist only on managed listings);
- any find-me request;
- inbound phone, WhatsApp or walk-in;
- any showing GezaLink runs.

A direct-tier phone reveal is not an inquiry and creates no customer. This preserves the anti-leakage business model exactly as it is.

**Why it isn't blocking.** If the business later wants every listing managed, the only change is flipping the tier gate. Customer, requirement and inquiry are unaffected.

### D2. Remove the web-only direct-tier "Schedule viewing" self-booking. **DECIDED 2026-10-02 (default)**

**Evidence.** `apps/portal/components/marketplace/schedule-viewing-sheet.tsx`, `public/showings.ts#requestShowing` and SQL `request_showing` let a signed-in tenant self-book a viewing on a direct-tier listing. The request is dispatched to a SubCity Admin through the old `showings.ts#dispatchShowing` pipeline.

- `marketplace-app` has no equivalent; it never calls `request_showing`.
- Production holds 3 showings in total.

**Recommendation: REMOVE.** On a direct-tier listing the customer already has the owner's phone. A GezaLink-run viewing on that tier is a second, half-managed workflow with no requirement and no advisor. It is also the only thing keeping the old dispatch pipeline alive.

**If the business wants to keep it:** a direct-tier viewing request becomes one more inquiry channel (`showing_request`) feeding the normal intake → requirement → advisor flow. No schema change is needed either way.

### D3. "Accepted → Deal" means a deal requires an accepted offer, not that every accepted offer becomes a deal

**Evidence.**

- `respond_offer` deliberately allows **several accepted offers in parallel** on one single-unit listing (Tier-1 soft reserve, `under_offer`).
- The hard reserve is taken at the first **tenant signature** (`_mark_agreement_signed`). The other offers are backup-queued (`backup_queued_at`).
- A post-acceptance collapse is `fell_through`, which reopens the listing.
- The target says: "Offer accepted while another offer is active → existing marketplace business rules determine what happens. Do not invent new behavior."

**Reading.** A **Deal** (`ListingTransaction`) is created at **close**, from exactly one accepted offer (`offer_id NOT NULL UNIQUE` for new deals). Accepted rivals stay in the existing backup/fall-through mechanics.

`fell_through` is kept as an eighth offer status, beyond the target's seven. It is a real terminal state with a side effect: the listing reopens. Folding it into `withdrawn` or `rejected` would lose that.

### D4. Negotiation authority

**Evidence.** Today:

- the tenant self-serves in the app (`respond_offer`);
- the owner or broker responds as `coalesce(local_broker_id, owner_id)`;
- call-center agents act on behalf of **either** side (`respond_offer_on_behalf`);
- the advisor only nudges (`offers.ts:402-411`).

**Reading, per target §12–13:**

- **Customer side.** The customer may act themselves in the app. Their **current advisor** may act for them, which requires a recorded `OnBehalfAction` with verbal consent. This replaces the call-center agent for the customer side.
- **Property side.** The owner or broker acts themselves. An **intake agent or SubCity Admin** may act for them with a recorded consent call (ghost-ladder resolution).
- **The advisor never acts for the property side.** That would be a conflict of interest.
- **`draft`.** An offer the advisor prepares for the customer. It becomes `submitted` either when the customer confirms it in the app or when the advisor submits it with recorded verbal consent.

### D5. How automated entry points find or create a requirement

**The problem.** The target says "reuse if appropriate, new if genuinely different". A human can judge that during intake. Automated channels (app contact, Send Offer) need a deterministic rule.

**Rule (serialized per customer with a transaction-scoped advisory lock):**

1. The customer has open requirements (`new|qualifying|active|paused`) whose purpose matches the listing's purpose, or whose purpose is unset → attach to the most recently updated one.
2. None exists → create one in `new`, seeded from the listing (purpose, property type, sub-city, budget band).
3. Intake or the advisor can correct a mis-attach with `moveListingToRequirement` and `mergeRequirements`. Both are audited.

### D6. Showing executors: the advisor can book **and** physically execute (revised 2026-10-02 per user decision)

**Model:**

```text
Customer → Requirement → Advisor (owner) → Showing → Showing Executor (assigned, authorized)
```

Two facts, never conflated:

| Fact | Field | Changed by |
|---|---|---|
| **Requirement ownership** | `property_requirements.current_advisor_id` | `_assign_requirement_advisor` only. **No showing operation ever writes it.** |
| **Showing execution** | `showing_requests.executor_id` (assigned) + `showing_requests.executed_by_id` (who actually ran it) | Booking and executor reassignment |

**Who may execute.** The **executor pool** for a showing is:
- the requirement's **current advisor**;
- the listing's **Premium Broker**;
- the listing sub-city's **SubCity Admin**;
- the city's **City Admin** (fallback);
- **another active advisor** in the listing's city, as cover.

Each must be `assignment_status = 'active'` and in scope.

- No separate "Showing Agent" role is created. Being **assigned** as `executor_id` is the authorization to run the physical workflow.
- Executor rights do not depend on role. OTP entry, geofence start, completion, no-show and outcome recording are allowed for **whoever is the assigned executor**, advisor included.
- **Nobody else** may run them, `super_admin` included. Today `subcity-field.ts#loadOwnedShowing` lets `super_admin` run a showing remotely; that is removed. A super_admin may cancel or reassign the executor instead.

**Assignment:**
- At booking, the booker (advisor or intake agent) picks the executor from the pool. Defaults:
  - the advisor picks themselves ("I'll attend"); or
  - the existing cascade (Premium Broker → SubCity Admin → City Admin, `resolveAssignmentChain`) picks a delegate.
- Slot availability is computed on the **chosen executor's** calendar. Advisors therefore get a calendar: `CalendarSlot.owner_id` is already any profile, so no schema change is needed.
- Before the showing starts, the executor can be changed (audited `showing_executor_changed`), which moves the calendar slot.
- `executed_by_id` is stamped at start. It equals `executor_id` at that moment by rule: only the assigned executor can start. It is kept separately so the record of who ran it survives later executor edits and reporting joins.

**Unchanged:** OTP handshake, soft geofence, fixed daily slots, the `uq_calendar_slot_owner_start` race guard, outcome recording, bypass/dispute.

**Reversed from the previous plan:** the advisor plan's "Working hours / availability in settings" removal (`docs/advisor/sep_25_implementationplan.md` §5). Advisors now maintain a showing calendar.

**Agreement capture at the showing** is settled separately, in **D10** (option B): an advisor-executor can capture the paper Agreement on the spot, and the designated closer finalizes it.

### D7. Customer deduplication semantics

**Reading.** One normalized phone number belongs to exactly one customer. This is enforced by a unique constraint on `(kind, value)`.

A household sharing one handset is one customer: the contact person. The requirements still separate their needs. This is how brokerages already work, and it is the only rule the database can enforce.

**Linking guest history to an authenticated profile** requires a **verified** contact: a phone verified by OTP, or a verified email. Never a typed or partially matched number.

**Corrections.** `mergeCustomers` (admin-only, audited) is the escape hatch for duplicates created before a link was possible, for example an email-only guest and a phone-only caller.

### D8. Finance stays in GezaLink until an ERPNext integration exists

**Reading.** The target's ERPNext boundary describes the **destination**. Nothing in the repo implements ERPNext, so removing GezaLink's ledger, invoices or payouts would stop finance from operating.

**This plan:**

- keeps finance unchanged;
- defines the hand-off point: **Deal verified** → `materializeVerifiedTransaction`, which is the future ERPNext sync point via `job_outbox`;
- puts no ERPNext work in scope. That is a separate project (`docs/erpnext/erpnext-integration-audit.md`).

### D9. Migration strategy: clean replacement, history preserved

Production CRM data is pilot-scale (§1.2), so the **structures** are replaced, not kept behind compatibility layers. That does **not** mean history is discarded. **Every** legacy CRM row is carried into the new model by a deterministic, idempotent script, according to the old → new map in §8.

Principles:

1. **Meaning moves, structure goes.** Each fact in a legacy row lands in the target concept that owns that fact today: identity → Customer, demand → Requirement, what caused contact → Inquiry, property interaction → RequirementListing, lifecycle events → the requirement timeline. Nothing keeps the Lead architecture alive.
2. **No row is dropped.** All 27 contact attempts become inquiries, including expired and unreachable ones (outcome `expired` / `unreachable`). The earlier "drop expired attempts" rule is withdrawn.
3. **Every migrated row is traceable.** A permanent `legacy_record_map` (source table + id → target table + id + relation) is never dropped. A permanent, read-only `legacy_crm_archive` holds a JSON snapshot of every dropped row and every dropped column value. These are history, not architecture: no workflow code reads either. They let an auditor answer "what was lead X and where did it go?", and they resolve `audit_logs` and notification references to legacy ids.
4. **Financial and legal rows are untouched.** Transactions, invoices, ledger entries, payouts, legal documents, offer events and `audit_logs` are not rewritten. The one CRM pointer on a financial row (`listing_transactions.lead_id`) is recorded in the map and archive before the column is dropped. The earlier plan to rewrite `audit_logs.action` values is withdrawn: legacy `AuditAction` values stay in the enum, deprecated and blocked for new writes.
5. **Zero unexplained orphans.** A verifier fails the migration if any legacy row lacks a map entry or an explicit, reasoned `archived_only` disposition.

No legacy **table** survives past Stage 5. Its history does, in the new model.

### D10. Agreement authority: the advisor captures, a designated closer finalizes (option B; resolves D6b)

**What the Agreement process actually is (from the code, not from RBAC):**

| Element | Evidence | Real purpose |
|---|---|---|
| Paper Agreement | `Agreement` model: owner/tenant names and phones, `agreed_amount`, lease period, terms, signatures, photo | The **owner–tenant contract**, signed by the parties themselves. GezaLink staff witness and record it; they are not signatories. |
| `filled` + the `contact_exchanged` event | `save_agreement_draft` writes `contact_exchanged` at `filled` | The timestamped moment GezaLink's **anti-leakage protection ends**: the parties now have each other's details. Recording it immediately protects the commission. |
| `tenant_signed` | `_mark_agreement_signed` | Takes the **72h hard reserve** on a single-unit listing. Rivals negotiate in parallel under the Tier-1 soft reserve, and the first signature wins. **Time-critical for the customer.** |
| `owner_signed` | same | Often trails by hours or days. Collected by whoever is with the owner. |
| `photo_uploaded` | `register_agreement_photo`, private R2 bucket | The **evidentiary artifact** for disputes. Required by `verifyDeal` before commission materializes. |
| Agreement Code | `AgreementCodeBatch` / `AgreementCode` comments: pre-issued serial batches, allocated to a **named** custodian, consumed exactly once, voids counted separately | **Paper-form inventory accountability.** Each numbered form is traceable to a person, so "issued 50, closed 31, voided X, unaccounted Y" exposes unreported (leaked) deals. Consumption binds one photographed form to exactly one deal, so a form can't be reused. **It is a custody control, not a grant of authority.** |
| Deal close | `closeListingDeal` / `close_broker_deal` | Records closing price, payment channel and reference, seller details, commission basis; flips the listing to rented/sold. A **commercial, property-side act**, assigned by the closer cascade (Premium Broker → SubCity Admin → City Admin). |
| Verification | `finance.ts#verifyDeal` | City Finance reviews the evidence chain. Premium-broker closes additionally need the **tenant's confirmation** of the amount (self-reported, unwitnessed). A SubCity Admin close counts as "witnessed" because the closer is staff. |
| Who earns commission | `materializeVerifiedTransaction`: payees = broker, SubCity Admin, City Admin, company | **Advisors earn no per-deal commission**, so they have no self-reporting incentive on `agreed_amount`. |

**Defects in the current authority model** (§6 items 12–13):
- No ownership checks. Any broker or SubCity Admin can overwrite, sign or photograph **any** agreement, which also means taking the hard reserve on a listing they have nothing to do with.
- Capture and close are fused (`filled_by_id = closer`). When a SubCity Admin runs the showing and captures, but the listing has a Premium Broker (the cascade closer), **nobody can close**.
- City Admin is a fallback closer but cannot be allocated codes, so every City Admin close fails `wrong_owner`.

**Options weighed:**

| Option | For | Against | Verdict |
|---|---|---|---|
| **A.** Advisor fully captures **and** finalizes | Fastest | Finalizing records payment and seller-side facts and flips the listing: a property-side commercial act. It contradicts D4 (the advisor never acts for the property side), and it would put the customer's representative in sole control of the record that determines commission and listing state. No separation of duties. | Rejected |
| **B.** Advisor captures; a designated closer finalizes | The customer can sign at the advisor-run showing and secure the reserve before a rival does. A GezaLink employee witnesses and records `contact_exchanged` at the moment it happens, which closes the leakage gap. Finalizing stays with the property-side closer, a natural two-person check when the capturer is not the closer. It fixes the capture/close deadlock for every role, not just advisors. | Advisors must be accountable custodians of numbered forms. One new code status. | **Chosen** |
| **C.** Advisor hands the customer to a code holder | No change to code custody | A ready customer waits while a rival's signature at another showing takes the hard reserve: a commercial loss to the very customer the advisor represents. The gap between showing and signature is when parties who have just met each other most easily go off-platform. It keeps the deadlock for any non-closer capturer. Advisors are employees with the same witness standing as SubCity Admins, while external premium brokers already capture alone. | Rejected |

**Rules adopted (B):**

1. **Agreement capturers** for an agreement on offer `O` (computed by `_agreement_capturers`, all `assignment_status='active'`):
   - the current advisor of `O`'s requirement;
   - the executor of a `completed` showing for the same requirement and listing (any role: advisor, premium broker, SubCity Admin, City Admin);
   - the listing's designated closer (`resolveDealCloser` cascade).

   `super_admin` and intake agents are not capturers. Like showing execution, the right comes from the relationship to **this** deal, not from role.
2. **Every agreement is keyed to an accepted, non-backup offer** (`offer_id` required at draft creation, `offer_not_accepted` otherwise). This removes the phone-match winner guess.
3. **Capture steps:**

   | Step | Who | Error when not |
   |---|---|---|
   | `save_agreement_draft` (create/edit, `draft` → `filled`) | Create: any capturer, who becomes `filled_by_id`. Edit: only `filled_by_id`; the draft can no longer be hijacked by `client_draft_id`. | `not_agreement_capturer` |
   | `mark_agreement_tenant_signed` | `filled_by_id` (witnessed in person) | `not_agreement_capturer` |
   | `mark_agreement_owner_signed` | `filled_by_id` or the designated closer (the owner often signs later, with the property side) | `not_agreement_capturer` |
   | `register_agreement_photo` + the code serial on the form | `filled_by_id` or the designated closer. The serial must be allocated to `filled_by_id`, the custodian whose form was used (`wrong_owner`). The code moves `allocated_to_actor` → `bound_to_agreement`. | `not_agreement_capturer`, `unknown_code`, `code_voided`, `code_already_consumed`, `wrong_owner` |
4. **Finalize (deal close):** only the designated closer (the cascade, unchanged; never an advisor). The closer reads the serial off the photographed or physical form and enters it. It must equal the bound code (`code_mismatch`), and the agreement must be `photo_uploaded` on **this** offer (`agreement_not_ready`). The code then moves `bound_to_agreement` → `consumed_on_deal`. When capturer and closer are the same person (a premium broker doing everything), the flow is exactly today's.
5. **Custody:** codes are allocatable to `advisor`, `subcity_admin`, `city_admin` and premium `local_broker`. These are the roles that can be executors or closers. Code administration stays City Admin / Super Admin.
6. **Unchanged:** the tenant-confirmation rule (required when the **closer** is a premium broker), the reservation tie-break queue, the 72h TTL and its one extension, the `verifyDeal` evidence gate, `verifyDealManualOverride`, the private-bucket photo storage.

**Legal note.** The parties sign their own contract. An advisor is a GezaLink employee witnessing and recording it, the same standing a SubCity Admin has today, and more than an external premium broker has. The business should still have counsel confirm that the paper form's witness wording does not name a specific staff title. This is a form-text check, not a system change.

---

## 6. Defects in the current implementation removed by the rewrite

These are reasons the rewrite is justified, not reasons to stop.

1. **A listing can only ever close once.** `listing_transactions.listing_id` is `@unique`, and `close_broker_deal` raises `duplicate_application` if any transaction exists. A rental re-let next year cannot be recorded.
2. **Unguarded status writes.**
   - `complete_broker_showing` and `subcity-field.ts#completeFieldShowing` overwrite `Lead.status` with no terminal-state check.
   - `transactions.ts#closeListingDeal` and `close_broker_deal` set `converted` on a lead in any state.
   - A showing outcome of `not_interested` archives the whole customer case. Target §37 says it must not.
3. **Two advisor fields that can disagree**: `Lead.owning_advisor_id` and `Offer.assigned_advisor_id`.
4. **Guests cannot be represented.**
   - `offers.tenant_id` and `showing_requests.client_id` are `NOT NULL` Profile FKs.
   - An advisor cannot make an offer or book a showing for a phone-only customer: `submit_offer_on_behalf` raises `tenant_not_registered`.
5. **Identity is optional and silent.**
   - `customer_identity_id` is nullable everywhere, and the resolver returns `null` on any error.
   - The contact uniqueness `(channel, value)` allows the same number to exist under `phone` and `whatsapp` on two identities.
6. **`adopt_guest_activity` hijack risk.** It links any `leads` row whose `prospect_contact` matches the **last 9 digits** of the signed-in user's phone, without checking the phone is verified.
7. **Agreement winner resolution by phone match.** `_mark_agreement_signed` guesses the winning offer by comparing `agreements.tenant_phone` to `profiles.phone_number`.
8. **Intake cannot hand over cleanly.** `call_center_agent` keeps write access to advisor negotiations (`offers.ts:441`). The advisor cannot book a showing for their own case (`scheduling.ts:32`).
9. **Three showing-completion implementations**, with inconsistent side effects (slot release, listing re-verification, lead writes).
10. **Twelve call-center routes and three names for one table.** "Leads", "My Cases" and "Call Requests" all point at overlapping data (`docs/crm/04`).
11. **Advisors are locked out of showings at every layer.** All of these conflict with D6 and are removed in Stages 2–3:

    | Layer | Location | Restriction |
    |---|---|---|
    | Booking | `packages/api/src/scheduling.ts:30` `ensureCallCenter` | `super_admin`/`call_center_agent` only |
    | Portal execution | `packages/api/src/showings.ts:48` `SHOWING_WRITE_ROLES` | Explicitly excludes `advisor` (comment cites "an advisor who is not physically present must never key the OTP") |
    | Field calendar / execution | `packages/api/src/subcity-field.ts:29` `CALENDAR_ROLES`, `:34` `requirePortalActor` | `subcity_admin`/`city_admin`(/`super_admin`) only |
    | Remote execution loophole | `subcity-field.ts#loadOwnedShowing` | Lets `super_admin` run any showing without being its conductor |
    | SQL execution | `_require_scheduler` | Only `local_broker`/`subcity_admin`. Gates `start_broker_showing`, `verify_broker_showing_code`, `complete_broker_showing`, `reschedule_broker_showing`, `get_broker_showing`, `list/block/unblock_broker_slots`, `notify_overdue_showings` |
    | SQL rescheduling | `_can_reschedule` | Only `subcity_admin` or premium `local_broker` |
    | Executor resolution | `packages/api/src/assignment.ts#resolveAssignmentChain` | Candidates are Premium Broker → SubCity Admin → City Admin only |
    | Routing | `apps/portal/lib/route-rules.ts` `/admin/schedule` + `Sidebar.tsx` "Schedule" | Exclude `advisor` |
    | Completion side effects | `complete_broker_showing` | Notifies every call-center agent in the city, not the requirement's advisor |
12. **Agreement RPCs have no ownership checks.**
    - `save_agreement_draft` upserts by `client_draft_id` alone. The portal's `saveAgreementDraft` also overwrites `filled_by_id` with whoever saves.
    - `_mark_agreement_signed` and `register_agreement_photo` only check `_require_scheduler`, so any broker (any tier) or SubCity Admin can sign or photograph any agreement. A tenant signature takes the 72h hard reserve, so this lets an unrelated actor lock someone else's listing.
    - The portal's `requireAgreementActor` admits every `local_broker` and every `subcity_admin`, with no scope.
13. **Agreement capture and deal close are fused.**
    - `close_broker_deal` and `validateAndConsumeAgreementCode` require the agreement's `filled_by_id` to be the closer, and the code to be allocated to the closer.
    - The closer is fixed by `resolveDealCloser`. If anyone else captured the agreement (for example a SubCity Admin who ran the showing on a Premium Broker's listing), no one can close (`no_agreement_for_actor` / `wrong_owner`).
    - `allocateCode` excludes `city_admin`, so City Admin fallback closes always fail.

---

## 7. Questions worth confirming (optional; the plan proceeds on the recommendations)

| # | Question | Plan's default |
|---|---|---|
| ~~D1~~ | ~~Brokerage workflow only for managed-tier and GezaLink-mediated interactions?~~ | **Decided 2026-10-02: Yes** (default stands; `implementation_plan/runbook.md`) |
| ~~D2~~ | ~~Remove the web-only direct-tier "Schedule viewing" self-booking?~~ | **Decided 2026-10-02: Remove** (default stands; `implementation_plan/runbook.md`) |
| ~~D6~~ | ~~May an advisor ever physically execute a showing?~~ | **Resolved by user 2026-10-02: Yes.** Advisor can book and execute (see D6) |
| ~~D6b~~ | ~~May an advisor capture the paper Agreement at a showing?~~ | **Resolved 2026-10-02 after a full review of the Agreement process: option B** (D10). The advisor captures (fill, signatures, photo, binding the form's code); the designated closer confirms the code and closes the deal. |
| D10-legal | Does the paper Agreement form's witness wording allow any GezaLink employee to witness? | Assumed yes (form-text check with counsel; no system impact) |

If any open answer differs, the affected phase notes the delta. D1 and D2 don't change Stage 1's schema. D10's schema needs are already in Stage 1: the `bound_to_agreement` code status and the agreement-authority functions.

---

## 8. Historical data preservation and migration traceability

Applies D9. Row counts are from the 2026-09-28 extraction. Phase 1.0 re-extracts them, and the backfill report lists the actual rows.

### 8.1 Traceability mechanism

| Structure | Lifetime | Content | Readers |
|---|---|---|---|
| `legacy_record_map(source_table, source_id, target_table, target_id, relation, note, migrated_at)` | **Permanent** (replaces the earlier `workflow_backfill_map`, which was dropped in 5.3) | One row per old → new relationship. `relation` ∈ `customer`, `requirement`, `inquiry`, `interaction` (shortlist row), `timeline` (history activity), `advisor_history`, `same_row` (table kept, row re-keyed), `follow_up`, `archived_only` (with a mandatory `note` giving the reason) | the backfill (idempotency), the compat wrappers during the window, the legacy-URL redirect, auditors |
| `legacy_crm_archive(source_table, source_id, row_data jsonb, archived_at)` | **Permanent**, append-only | A full JSON snapshot of every row of every dropped table, plus the dropped column values of kept tables (`offers.tenant_id/assigned_advisor_id/lead_id/status`, `showing_requests.client_id/lead_id/assigned_*_id/owner_confirmed/status/outcome`, `agreements.lead_id`, `listing_transactions.lead_id`, `lister_verification_tasks.lead_id`) | super_admin only, through `get_legacy_record(source_table, source_id)`; never read by workflow code |
| Requirement timeline: `activities` with `type = 'legacy_event'` | Permanent | One entry per meaningful legacy lifecycle fact that has no column of its own in the target (unlocked, qualified, SLA breached, escalated, closed with reason, original showing assignee, offer's original advisor). `created_at` = the **original** timestamp; `actor_id` = the original actor where known; `body` = a human sentence | requirement and customer timeline UIs |

Both tables are RLS deny-all. `legacy_event` activities are written only by the backfill (Stage 6 checks this with a grep and a DB assertion).

### 8.2 Old record → new record(s)

| Old record (prod rows) | New record(s) | How the relationship is preserved |
|---|---|---|
| **Lead** (6) | **Customer** + **PropertyRequirement** + **RequirementListing** + originating **Inquiry** + timeline **Activities** + **RequirementAdvisorEvents** | Map rows `leads:id → customers`, `→ property_requirements`, `→ requirement_listings`, `→ inquiries`, `→ activities (timeline)`. Leads of the same customer and listing purpose share one requirement (the target's "one demand, many properties"). Each lead keeps its **own** shortlist row and timeline entries, so per-listing history isn't merged away. |
| **ContactAttempt** (27; **all** migrated) | **Inquiry** (`contact_property`) | `contact_attempts:id → inquiries` (`relation=inquiry`). Converted attempts link to the converted lead's requirement. A pending contact attempt has no customer if it carries no contact (an anonymous dial tap); the inquiry still records listing, device and time. |
| **PropertyRequest** (0) | **PropertyRequirement** + **Inquiry** (`find_me`) | Mapping rule defined. The script asserts the count and maps if it's non-zero. `matched_lead_id` → the matched lead's requirement (same customer) or a shortlist row. |
| **Lead advisor** (`owning_advisor_id`) | `property_requirements.current_advisor_id` + **RequirementAdvisorEvents** | History rebuilt in time order: an `initial_assignment` at lead creation, then one event per `audit_logs` row with action `lead_advisor_reassigned` (old/new advisor, actor, note, timestamp). If the last advisor is no longer an active advisor, the resolver picks one and an `advisor_unavailable` event records why. |
| **Offer advisor** (`offers.assigned_advisor_id`) | timeline Activity (if it differs from the requirement's advisor) + archive | Not ownership in the target model (the offer's advisor is always the requirement's advisor). The fact "this offer was handled by advisor X" survives as history. |
| **Lead showing** (`showing_requests`, 3) | **ShowingRequest**, the same row (`same_row`) | `client_id` → `customer_id`; `lead_id` → `requirement_id`; `assigned_rep_id` → `executor_id`; `executed_by_id` = `assigned_rep_id` when `started_at IS NOT NULL`. A different original `assigned_broker_id` / `assigned_subcity_admin_id` → timeline activity + archive. OTP, geofence, bypass, schedule, timestamps and `calendar_slots` / `disputes` FKs stay on the row untouched. Shortlist row upserted (source `showing`). |
| **Lead offer** (`offers`, 2) + **OfferEvent** (6) | **Offer**, the same row (`same_row`); **OfferEvents** untouched | `tenant_id` → `customer_id`; `lead_id` → `requirement_id`; `status` → `status_v2` + `close_reason` (Stage 1.5 table). Every negotiation event (actor, amount, on-behalf agent, call record, timestamp) stays as it is. `OfferActorRole` value names are renamed, with the meaning kept. |
| **OfferAdvisorAction** (0) | **Activity** (`owner_outreach` / `note`) | Rule defined; count asserted. |
| **Callback** (0) | **FollowUp** | Rule defined; count asserted. |
| **CustomerIdentity / ContactPoint** (0 / 0) | **Customer / CustomerContact** | Rule defined; count asserted. |
| **LeadSubmissionLog** (1) | linked to the matching lead's inquiry if phone + listing match, else `archived_only` | Rate-limit telemetry with no business meaning of its own. The archive keeps it. |
| **Agreement** (0) | the same row; `lead_id` → `offer_id` | Rule defined; count asserted. |
| **ListingTransaction** (1) | the same row; financial columns **untouched** | `lead_id` → map row + archive, then `property_requirements.fulfilled_deal_id` (if verified) links the deal to the requirement. `offer_id` unchanged. If it is null (pre-Phase-1 deal), the `ck_deal_offer_required` legacy exemption by `closed_at` applies. |
| **ListerVerificationTask** (0) | the same row; `lead_id` → `requirement_id` | Rule defined. |
| **CallCenterAssignment** (2), **CallCenterOnBehalfAction** (0) | renamed tables, rows untouched | Table rename only. |
| **audit_logs** (71) | untouched | Legacy `entity_type`/`entity_id` (e.g. `lead`, `contact_attempt`) resolve through `legacy_record_map`. Legacy `AuditAction` values stay valid in the enum (deprecated, write-blocked by a trigger). |
| **in_app_notifications** (102), **notification_logs** (110) | untouched | Legacy deep links (`/admin/leads/[id]`, `/admin/call-center/…/[id]`) are served by one redirect route that resolves the id through `legacy_record_map` to the requirement or inquiry page. |
| **calendar_slots** (11), **saved_searches** (1), finance tables | untouched | Not CRM structures. |

### 8.3 Field-level disposition: Lead

| Lead field | Lands in | Notes |
|---|---|---|
| `prospect_name`, `prospect_contact`, `prospect_email`, `authenticated_prospect_id` | Customer `full_name`, contacts, `profile_id` | A contact is `verified_at` only if it is the profile's verified phone (D7) |
| `listing_id` | RequirementListing | Status: `unavailable` if closure reason `property_unavailable`; `rejected` if `not_interested`; else `interested` (customer-originated, `contact`/`offer`), or `suggested` (agent-matched `find_me`) |
| `source`, `message`, `tc_accepted_at`, `created_at` | originating Inquiry: channel (`contact`→`contact_property`, `offer`→`send_offer`, `find_me`→`find_me`), `message`, `terms_accepted_at`, `created_at` | When a converted ContactAttempt points at the lead, **that** inquiry is the origin; no second one is synthesized |
| `status` | Requirement status (Stage 1.8 mapping) + one timeline entry "Legacy pipeline stage: <status>" | |
| `desired_move_in_date`, `occupant_count` | Requirement `move_in_from` (earliest), `occupant_count` (latest qualified) | Per-lead values also kept in the qualification timeline entry, so nothing is silently overwritten |
| `budget_confirmed`, `qualification_notes`, `qualified_at`, `qualified_by_id` | Requirement `notes` (a paragraph per lead, labelled with the listing title), `qualified_at/by` (earliest) + timeline "Qualified by X" at `qualified_at` | |
| `owning_advisor_id` | §8.2 advisor row | |
| `assigned_subcity_admin_id` | timeline "SubCity Admin X assigned" | Showing assignment, not ownership |
| `unlocked_at`, `sla_due_at`, `sla_breached`, `escalated_at` | timeline entries (unlocked / SLA breached / escalated) | The SLA mechanism is removed; the facts stay |
| `closure_reason`, `closure_note`, `closed_at`, `closed_by_id` | per lead: shortlist status/note + timeline "Closed: <reason> — <note>" at `closed_at` by `closed_by_id`. Per requirement, when every lead in the group is closed: `close_reason` (`found_elsewhere`, `no_longer_looking`, `could_not_contact`, `customer_cancelled` 1:1; `budget_too_low` → `budget_mismatch`; `requirements_changed` / `property_unavailable` / `not_interested` / `other` → `other` with note) | |
| `qualification_source_lead_id` | map row (`relation=requirement`, note "qualification carried from lead Y") | Usually the same requirement (same customer + purpose) |
| `city_id`, `sub_city_id` | Requirement `city_id`, `primary_sub_city_id` | |
| `allow_direct_call` | `archived_only` (archive keeps it) | A consent flag of the removed contact-reveal flow. No target equivalent; recorded in the archive |
| `customer_identity_id` | n/a (0 identities) | |

ContactAttempt fields: `status` → inquiry outcome (`pending` and unexpired → open; `pending` but past `expires_at`, or `expired` → `expired`, with `handled_at = expires_at`; `unreachable` → `unreachable`, with `outcome_note` taken from its `contact_attempt_marked_unreachable` audit row; `converted` → `linked`, with `handled_at/by = converted_at/by`). `prospect_contact`, `device_id`, `authenticated_prospect_id`, `listing_id`, `created_at`, `expires_at` are copied.

### 8.4 Clock and integrity rules for migrated data

- `trg_requirement_touch` sets `last_activity_at = greatest(last_activity_at, NEW.created_at)`, not `now()`. Backfilled history therefore keeps historical recency.
- Requirements migrated into a live status (`new|qualifying|active|paused`) get `last_activity_at = greatest(historical, migration time)` plus a timeline entry "Migrated — expiry clock restarted". Without this, the first expiry run would silently expire pilot customers. This is stated openly in the timeline, not hidden.
- Backfill writes go through the Phase 1.7 functions, except for `legacy_event` activities and `created_at` back-dating, which only the backfill may do.
- **Orphan verifier** (`verify-workflow-backfill.sh`): for every legacy table, `count(rows) = count(distinct source_id in legacy_record_map)` and `= count(archive rows)`. Every `archived_only` row has a note. Any mismatch fails.

---

## 9. Final architecture consistency check (re-read after D10 and §8)

| Concept | Single source / rule | Contradiction found in the plan before this review | Fixed in |
|---|---|---|---|
| Customer | `customers` + `customer_contacts` unique `(kind,value)`; links only via verified contacts | none | n/a |
| Requirement | `property_requirements`; guarded transitions; customer-scoped composite FKs | Migrated history inserts would have bumped `last_activity_at` to the migration date, losing recency | §8.4; Stage 1.6 trigger rule |
| Inquiry | `inquiries`; every channel converges | Legacy lead `message` and `tc_accepted_at` (a consent record) had no home | Stage 1.4 adds `message`, `terms_accepted_at` |
| Advisor ownership | `current_advisor_id` only; history in `requirement_advisor_events` | Backfill seeded the current advisor without history | §8.2 advisor row; Stage 1.8 |
| Showing executor | `executor_id` + `executed_by_id`; gate `_require_showing_executor` | D6 said `_require_scheduler` "keeps gating the agreement RPCs". D10 replaces that too, so `_require_scheduler` is **deleted**, not narrowed | Stages 1.7 and 2.6 |
| Offer ownership | customer + requirement + listing (composite FK); advisor derived | none | n/a |
| Agreement | keyed by `offer_id` only; capture vs finalize (D10) | Stage 1.5 added `agreements.requirement_id` **and** `offer_id`, two links that could disagree. `requirement_id` is removed; the requirement is derived from the offer. Stage 4 sent both; it now sends `offer_id` only | Stages 1.5, 1.8, 2.8, 4.2, 5.1 |
| Deal | `listing_transactions`, `offer_id` UNIQUE, closed by the cascade closer | The close required `filled_by_id = closer`, which contradicted D6's "advisor may execute" (an advisor-run showing could never close). Decoupled by D10 | Stage 2.8 |
| Finance | unchanged; `verifyDeal` gate unchanged | Stage 5.3 planned to rewrite `audit_logs.action` values, a mutation of an audit record | Stage 5.3: values kept, deprecated |
| RBAC | one matrix (Stage 2.1); execution and capture granted by relationship, not role | The matrix had no agreement rows. `deal.close` listed `city_admin` "cascade", but City Admins couldn't hold codes | Stage 2.1 agreement rows; D10 custody |
| D4 vs D10 | The advisor never acts **for** the property side | Recording the owner's own signature on paper is witnessing, not acting for the owner. The advisor never finalizes the deal, never records payment or seller-side commercial terms on the deal, and never responds to offers for the owner | D10 rule 4 |
| Migration | history preserved, map permanent | D9 dropped expired contact attempts. Stage 5.3 dropped the backfill map | D9, §8, Stage 5.3 |

No remaining contradiction was found across Customer, Requirement, Inquiry, Advisor ownership, Showing executor, Offer ownership, Agreement, Deal, Finance and RBAC after these fixes.
