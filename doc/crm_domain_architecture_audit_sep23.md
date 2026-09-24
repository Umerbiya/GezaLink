# GezaLink Customer/Lead/Advisor Domain Architecture — Audit & Implementation Plan

**Date:** 2026-09-23
**Scope:** Whole platform (`packages/database/prisma/schema.prisma`, `packages/api/src/**`, `apps/portal/src/app/[locale]/admin/**`, `apps/portal/src/app/[locale]/(public)/**`, `marketplace-app/**`, `partner-app/**`) audited against the target CRM/operations specification supplied by the user (customer → inquiry → qualification → lead → advisor → property interest → availability → showing → offer → negotiation → deal → documentation → payment/commission → completed).
**Method:** Read the full Prisma schema (3110 lines, every model/enum), every Server Action module under `packages/api/src/{public/,cron/,*.ts}` relevant to leads/offers/showings/deals, the admin call-center route tree, and three prior audits already in this repo (`doc/call_center_audit_sep_22.md`, `PARTNER_APP_AUDIT.md`, `aug_25_correction_audit.md`) plus the ADR at `marketplace-app/docs/adr-offer-advisor.md`. No code was changed to produce this document, per the "do not start implementation before completing the audit" instruction.
**Verdict up front:** this is **not** a greenfield CRM that needs the spec built from scratch. It is a mature, Ethiopia-specific managed-marketplace operations system already several build phases deep (the schema/comments show Phases 1–9 already shipped across two tracks). Most of the spec's target architecture already exists, under different names, often *more* sophisticated than the generic spec describes (two-tier reserve, ghost ladder, agreement-code chain of custody, premium-broker integrity checks). The real gaps are narrower and more specific than "rebuild the domain model" — see §5–§8.

---

## 1. Executive Summary

| Spec concept | GezaLink reality | Verdict |
|---|---|---|
| Customer | **Fragmented.** No `Customer` entity. Identity is a phone string / `authenticated_prospect_id` copied onto each `Lead`, `ContactAttempt`, `Offer` independently. | **Real gap** — §5 |
| Interaction/Activity | Exists, but split across 4 purpose-built tables (`ContactAttempt`, `CallCenterOnBehalfAction`, `OfferAdvisorAction`, `ListerVerificationTask`) rather than one. | **Correctly separated, not a gap** — §11 disagrees with the Sep-22 audit's "consolidate into one activity table" recommendation |
| Inquiry | `ContactAttempt` (Path A) and `Offer` (Path B) both function as inquiries; both converge on `Lead`. | **Matches spec**, two entry paths documented in schema itself (§3 comment on `LeadSource`) |
| Find Me Property | **Missing.** `SavedSearch` exists but is a passive "notify me of new matches" feature, never triaged by the call center, never becomes a Lead. | **Real gap** — §6 |
| Lead | `Lead` model matches the spec closely: qualification fields, SLA, `LeadStatus`, `LeadSource`. But it is **1:1 with a single `Listing`**, not 1:many with property interests. | **Partial match, one real gap** — §5 |
| Advisor | Implemented as the existing `call_center_agent` role (ADR: "not a new role"), auto-assigned to high-value offers via `resolve_offer_advisor()` (least-loaded, city-scoped). Deterministic, matches spec §12's "prefer deterministic over AI" instruction. | **Matches spec well**, one continuity gap — §7 |
| Showing Agent | No literal "Showing Agent" role. Showings are conducted by a resolved rep (Premium broker → SubCity Admin → City Admin fallback cascade), which is a **different person from the Advisor** by design. | **Deliberate, justified divergence from the spec's literal model** — §8 |
| Availability Verification | Fully implemented (`AvailabilityStep`, `ListerVerificationTask`, listing status transitions). | **Matches spec, more thorough than spec describes** |
| Showing | `ShowingRequest` + `CalendarSlot` + OTP confirmation handshake + geofenced start + structured `ShowingOutcome`. | **Matches spec, exceeds it** (OTP + geofence are not in the spec at all) |
| Offer/Negotiation | `Offer` + append-only `OfferEvent` + ghost ladder (§4) + backup-offer queue (§6) + call-center on-behalf actions (§11). | **Matches spec, exceeds it substantially** |
| Deal | `ListingTransaction` (Deal) is correctly separate from `Offer` (accepted ≠ closed) and has its own `Agreement` (signed paper) sub-lifecycle with a code-based chain of custody. | **Matches spec, exceeds it** |
| Commission/Payment | `CommissionRule` (versioned, city-scoped), `TransactionLedgerEntry` (append-only), `PayoutRequest`, `Invoice`, dual-approval `LedgerAdjustment`. | **Matches spec, exceeds it** |
| Notification architecture | Centralized: `NotificationLog` (SMS/Telegram/WhatsApp/in-app with retry+alert), `InAppNotification`, `PushSubscription` (web), `DevicePushToken` (mobile) — one `notifyInApp`/`sendExpoPush` call site pattern reused by both mobile apps and the portal. | **Matches spec's "one centralized model, not per-portal" requirement** |
| SLA/Task model | `Lead.sla_due_at`/`sla_breached`, `ListerVerificationTask.sla_due_at`, offer ghost-ladder timers, `sla-breach.ts` cron. | **Matches spec** |

**Bottom line:** three targeted additions (Customer identity linking, a real Find-Me-Property inquiry, and Lead-level advisor-ownership continuity) close essentially all of the architecturally meaningful gaps between this system and the spec. Everything else the spec asks for either already exists or exists in a form that is better suited to this platform's Ethiopia-specific, call-center-driven, anti-leakage-gated reality than the spec's generic description — and per the spec's own instruction ("use engineering judgment... explain contradictions before changing them"), §8 and §11 explain the two places this audit deliberately does **not** follow the spec's literal wording.

---

## 2. Current Architecture Assessment

The platform runs two parallel maturity tracks, both readable directly from schema/code comments:

- **Track A — Managed marketplace backend** (`packages/api/src`, `apps/portal/.../admin/call-center`): built in named Phases 1–7 (Phase 1 offers, Phase 2 agreement codes, Phase 3 two-tier reserve, Phase 5 ghost ladder + premium-broker integrity, Phase 6 dedup + lister-verification + offer↔lead bridge, Phase 7 "wire deferred backend-exists-no-UI surfaces"). This is the layer the user's mega-spec is auditing.
- **Track B — partner-app tactical correctness** (`partner-app/`): a *separate*, already-prioritized backlog (`aug_25_correction_audit.md`, Phases 8–14) fixing mobile-side bugs (money-as-float, silently-dropped `payment_account_id`, missing UI for `under_offer` status, etc.). This audit does not re-litigate that backlog — it is already ordered and partially executed (Phase 8–9 done per that document's own status markers). Where this document's roadmap (§15) touches partner-app, it explicitly sequences *after* Track B's remaining phases to avoid the two backlogs colliding on the same files.

Git history on this branch (`portal-audit-fixes`) confirms Track A is mid-flight: `b46e707 Phase 7: wire deferred "backend exists, no UI" surfaces`, `89a0f32 Phase 6 (d): Lister Verification Task entity + queue (§3 Obj 4)`, `b9512aa Phase 5 (1/2): SLA ghost ladder (§4)`. This matters directly for §11: the Sep-22 call-center audit's recommendation to delete `ListerVerificationTask` would be deleting something that was deliberately built one commit earlier as a named objective (§3 Obj 4) — strong evidence it is not accidental over-engineering.

---

## 3. Current vs Target Architecture

```
SPEC'S GENERIC MODEL                    GEZALINK'S ACTUAL MODEL (this repo)
─────────────────────                   ────────────────────────────────────
Customer ─┐                             (no entity — phone/profile-id copied
          │                              onto each Lead/ContactAttempt/Offer)
Contact ──┼──► Inquiry ──► Qualif. ──►   ContactAttempt ──► Lead (Path A)
Offer ────┤                              Offer ──(on accept)──► Lead (Path B,
Find Prop.┘   (missing channel)          via _attach_or_create_offer_lead)
                    │                            │
                    ▼                            ▼
                  Lead ◄── 1:many ──         Lead ── 1:1 ──► Listing
                  Property Interests          (no property-interest fan-out;
                    │                          one Lead per listing per customer)
                    ▼                            │
                  Advisor (owns Lead             ▼
                  until completion)         call_center_agent = "Advisor" for
                    │                       Offer-track work (assigned_advisor_id,
                    ▼                       resolve_offer_advisor); Lead-track
                  Showing Agent (optional,   ownership is looser — see §7
                  Advisor delegates)              │
                    │                            ▼
                    ▼                       ShowingRequest rep = resolved via
                  Availability Verification  broker→subcity→city cascade
                    │                       (independent of the Advisor — §8)
                    ▼                            │
                  Offer / Negotiation             ▼
                    │                       AvailabilityStep + ListerVerificationTask
                    ▼                            │
                  Deal                            ▼
                    │                       Offer + OfferEvent + ghost ladder +
                    ▼                       backup-offer queue + on-behalf actions
                  Documentation                    │
                    │                              ▼
                    ▼                       ListingTransaction (Deal) ── Agreement
                  Payment/Commission         (signed-paper) ── AgreementCode
                                             (chain of custody)
                                                    │
                                                    ▼
                                             CommissionRule + LedgerEntry + Payout
                                             + Invoice (all versioned/append-only)
```

The right column is deeper and more Ethiopia-specific than the left; the gaps are the pieces of the left column with no right-column counterpart at all (Customer, cross-listing property interests, Find Me Property) plus one continuity seam (Advisor ownership spanning the whole Lead, not just the Offer sub-thread).

---

## 4. Domain Model Audit (entity-by-entity)

| Spec entity | GezaLink model(s) | Decision | Reason |
|---|---|---|---|
| Customer | — (none) | **CREATE** (thin) | §5. Identity is currently fragmented; a thin `CustomerIdentity` linking table (not a rewrite of `Profile`) closes this without touching any existing FK. |
| Inquiry | `ContactAttempt`, `Offer` (as entry event) | **KEEP** | Two well-separated entry paths, already documented as such in the `LeadSource` enum comment. |
| Interaction/Activity | `ContactAttempt`, `CallCenterOnBehalfAction`, `OfferAdvisorAction`, `ListerVerificationTask`, `AgreementEvent`, `OfferEvent`, `AuditLog` | **KEEP, do not consolidate** | Each table represents a genuinely distinct concept (see §11). The spec itself warns against "one status field representing multiple concepts" (§36) — merging these into one table would recreate exactly that anti-pattern in reverse (one table, many unrelated concepts). |
| Lead | `Lead` | **REFACTOR (narrow)** | Add advisor-ownership continuity (§7). Keep the 1:1-with-listing shape — see §5 for why this maps better to "Property Interest" than to "Lead." |
| Lead Property Interest | *(the spec's Lead concept, minus the Customer wrapper)* | **REINTERPRET, not create** | §5: rename the mental model, not the schema. `Lead` already *is* a property interest. What's missing is the Customer layer above it, not a new layer below it. |
| Property / Listing | `Listing` + `PropertyMetadata` | **KEEP** | Rich, well-indexed, no redundant concepts found. |
| Offer / Negotiation | `Offer`, `OfferEvent` | **KEEP** | Matches spec's negotiation-history requirement exactly (append-only events, `current_amount` head). |
| Showing | `ShowingRequest`, `CalendarSlot` | **KEEP** | Exceeds spec (OTP confirmation, geofence, stale-lead 48h flag). |
| Showing Participant/Assignment | `ShowingRequest.assigned_rep_id` (+ role-specific FKs), `Dispute` | **KEEP** | Bypass-fraud detection (`is_suspicious_bypass`) is a spec-unlisted but valuable addition. |
| Communication Attempt | `CallCenterOnBehalfAction` (with mandatory `verbal_consent_note`), `ListerVerificationTask` attempts, `NotificationLog` | **KEEP** | Matches spec §11's "external communication must be trackable" almost verbatim — this was clearly built against that exact requirement. |
| Follow-up Task | `ListerVerificationTask`, `Lead.sla_due_at`, offer ghost timers | **KEEP** | No unified "Task" inbox UI exists yet across all three — see §15 Stage C4 (UI-only gap, not a data-model gap). |
| Deal | `ListingTransaction` | **KEEP** | Correctly distinct from `Offer.status = accepted`; the two-tier reserve (`under_offer` soft-lock → `reserved` hard-lock at tenant signature) is a materially better implementation of "accepted offer ≠ completed deal" than the spec's flat description. |
| Deal Document | `Agreement`, `LegalDocument`, `AgreementCode`/`AgreementCodeBatch` | **KEEP** | The agreement-code chain-of-custody (issued → allocated → consumed, serial-numbered) is a stronger fraud/audit control than the spec's "flexible checklist" ask — do not simplify it away. |
| Payment | `Payment`, `CompanyPaymentAccount` | **KEEP** | Idempotency key on `Payment` already guards the spec's "duplicate webhook credit" risk class. |
| Commission | `CommissionRule` (versioned), `CommissionSetting` (legacy singleton, superseded), `TransactionLedgerEntry`, `LedgerAdjustment`, `PayoutRequest`, `Invoice` | **KEEP `CommissionRule`; confirm `CommissionSetting` is dead** | See §15 Stage C0 — a 30-minute grep-and-delete task, not architectural. |
| Advisor | `call_center_agent` role + `Offer.assigned_advisor_id` + `resolve_offer_advisor()` | **KEEP**, extend to Lead (§7) | Already deterministic/rule-based per spec §12's explicit preference over an AI assignment engine. |
| Showing Agent | Rep-cascade resolver in `scheduling.ts` (`resolveAssignmentChain`) | **KEEP as-is** | §8 — do not force this into "Advisor delegates a Showing Agent"; the existing design fits the operational reality (remote call-center Advisor vs. local physical rep) better. |
| Lister / Owner / Broker | `Profile.is_owner`, `LocalBrokerProfile` | **KEEP** | Matches spec's "ownership is a capability, not a role" note almost exactly (schema comment on `Profile.is_owner` says this verbatim). |
| Assignment | `CallCenterAssignment` (agent→city), `resolveAssignmentChain` (showing rep cascade), `resolve_offer_advisor` (advisor) | **KEEP** | Three assignment engines for three distinct assignment problems (which cities an agent serves / who conducts a showing / who advises an offer) — correctly not unified into one, because the eligibility rules genuinely differ (see §11's general principle). |
| Availability Verification | `AvailabilityStep`, `Listing.ownership_verification_status`/`last_verified_at`, `ListerVerificationTask` | **KEEP** | Matches spec's exact recommended fields (verified_at, verified_by, method, notes) via a mix of `Listing` columns + the task queue. |

---

## 5. The Core Gap: Customer Identity & Cross-Listing Consolidation

**What the spec wants:** one Customer, many Leads (one per underlying requirement), each Lead able to hold many Property Interests, with cross-channel dedup so five contact clicks + an offer + a Find-Me-Property request from the same person become one qualification task, not five.

**What exists today:** `Lead.listing_id` is a required, non-nullable FK — a Lead is *always* exactly one listing. Dedup is real but narrowly scoped: `convertContactAttemptToLead` (`packages/api/src/contact-attempts.ts:479-540`) only checks for an existing **active Lead on the same listing** for the same `authenticated_prospect_id`/`prospect_contact`. A tenant who contacts Property A, then Property B, then submits an offer on Property C gets **three independent Leads**, each separately queued for the call center — exactly the failure mode spec §6/§8 calls out as unacceptable ("four Advisors calling the same customer").

**Why this isn't as big a gap as it first looks:** the spec's own example resolves to "ONE active Lead for the underlying property-search objective" with "Property Interests: P001, P002, P003" nested inside it. Re-reading that against what already exists: `Lead` here *already functions as* a property interest — it's scoped to one listing, has its own status, its own showing(s), its own offer(s). The spec's "Lead" and this codebase's "Lead" are not the same noun. Renaming everything to match the spec's vocabulary (`Lead` → `PropertyInterest`, new `Lead` → wraps many) would touch ~40 files (every FK, every RPC, every admin route) for a purely cosmetic win, and would break the two-tier reserve / ghost-ladder / agreement-code machinery that's built assuming one Lead = one listing negotiation.

**Recommendation — add a thin identity layer above the existing structure, don't rebuild it:**

1. **New model `CustomerIdentity`** (or fold into `Profile` for authenticated users — see below): a normalized-phone-keyed row that many `Lead`/`ContactAttempt`/`Offer` rows can resolve to. Concretely:
   - For **authenticated** tenants, `Profile.id` already *is* the stable customer identity — no new table needed, just consistent use of `authenticated_prospect_id` everywhere (it already exists on `Lead`, `ContactAttempt`; **missing on `Offer`**, which only has `tenant_id` — actually already present, confirm and wire through).
   - For **guest** prospects (no `Profile`), add `CustomerIdentity { id, normalized_phone (unique), created_at }`, and add `customer_identity_id` (nullable) to `Lead` and `ContactAttempt`, populated by a normalize-and-upsert helper at write time. This is additive — no existing column changes meaning, nothing breaks.
2. **Call-center "Customer 360" queue view** (§15 Stage C1): a new read query (`getCustomerCaseSummary(customerKey)`) that fans out across `Lead`/`ContactAttempt`/`Offer` by `customer_identity_id` OR `authenticated_prospect_id` OR normalized phone, and a new admin surface at `/admin/call-center/customers/[key]` showing every interaction across every listing for that person — this is the concrete fix for spec §7/§33's "call-center agent should see one customer with multiple interactions."
3. **Expand dedup at the write path** (`convertContactAttemptToLead`, `submit_offer`, and a new find-property intake — §6) from "same listing" to "same customer identity, any listing, active status" — when found, **do not merge listings into one Lead** (that would break the reserve/ghost-ladder invariants above); instead **attach the new interaction to the existing customer's advisor** (§7) and surface it in that advisor's queue, exactly matching spec §8's "existing Lead should receive new related interactions instead of creating duplicate Leads" *at the advisor-relationship level*, while keeping the listing-level Lead/reserve machinery untouched.

This is the single highest-leverage change in this document: it satisfies the spec's dedup/consolidation requirements (§5–§9) without touching a single line of the reserve, ghost-ladder, or agreement-code state machines.

---

## 6. Find Me Property (missing inquiry channel)

`SavedSearch` (schema line ~3046) exists and is wired to a cron (`notify-saved-searches.ts`) that emails/pushes when new matching listings appear — but it never creates a `ContactAttempt`-equivalent inquiry, never reaches the call center, and never becomes a `Lead`. This is the one spec-listed entry channel (§2.C) with **no operational counterpart** in this codebase at all — Contact and Offer both have full Path A/Path B treatment; Find-Me-Property has none.

**Recommendation:**
- Add `SavedSearch.requested_advisor_followup: Boolean @default(false)` (or a new lightweight `PropertyRequest` model if the UI needs richer structured fields than `SearchFilters` JSON already carries — budget, move-in date, bedroom count are already expressible in `filters`, so extending `SavedSearch` is likely sufficient rather than a new table).
- When a tenant explicitly asks "have someone find this for me" (as opposed to the passive "notify me" default), write a `ContactAttempt`-shaped row (or reuse `ContactAttempt` itself with a new `source: 'find_property'` discriminator) so it enters the exact same call-center intake queue Path A already uses — no new queue UI needed, just a new intake source feeding the existing one.
- This is intentionally the smallest-footprint fix: reuse the entire qualification → Lead → Advisor pipeline that Path A and Path B already built; only the *intake* is new.

---

## 7. Advisor Ownership Continuity

The spec's Rule #4/#11: "Advisor is assigned when an Inquiry is converted into a Lead" and "Advisor owns the Lead until completion." Checking this against the two paths:

- **Path B (Offer → Lead):** `Offer.assigned_advisor_id` is set at submit time via `resolve_offer_advisor()` (least-loaded `call_center_agent` in the listing's city). When the offer is accepted and a Lead is auto-created/attached (`_attach_or_create_offer_lead`), the advisor relationship lives on the **Offer**, not the **Lead**. It works today because Path-B leads are "warm" and skip most of the qualification pipeline, but there's no `Lead.owning_advisor_id` to read once the negotiation is over and the deal moves toward showing/close.
- **Path A (ContactAttempt → Lead):** `Lead.assigned_subcity_admin_id` is documented in schema as "nullable: a Call-Center lead has no assigned rep until scheduling (Stage 6). Assignment is set then." — meaning **there is a real window, from qualification through availability-check, where the Lead has no persisted owner at all.** Whichever call-center agent happens to work the queue item next does so; nothing on the `Lead` row says who is accountable for it. This is the one place the codebase genuinely falls short of spec principle #4 ("every active Lead should have a clearly identifiable Advisor").

**Recommendation:**
- Add `Lead.owning_advisor_id` (nullable FK to `Profile`, `call_center_agent` role), set:
  - At qualification time for Path A (the agent who qualifies the lead becomes its owner — mirrors `Lead.qualified_by_id`, which already exists and could arguably just be reused/renamed rather than adding a new column; recommend **renaming `qualified_by_id`'s role to double as ownership** only if it's never expected to differ from the qualifier, otherwise keep them distinct since a lead can be reassigned after qualification, and `qualified_by_id` should stay a historical fact, not a live pointer).
  - At acceptance time for Path B, copied from `Offer.assigned_advisor_id`.
- This is additive, non-breaking, and directly enables the Customer-360 queue view from §5 to answer "who owns this person's case" with one field read instead of reconstructing it from `assigned_subcity_admin_id` (which is really "who's scheduling the showing," a different question — see §8).
- Keep `assigned_subcity_admin_id` exactly as-is; it correctly answers "who's running the physical showing operation," which is deliberately a different person per §8.

---

## 8. Showing Agent Model — deliberate divergence from the spec, explained

The spec's model: Advisor conducts the showing by default; Advisor may delegate to a Showing Agent but remains accountable. GezaLink's actual model: showings are conducted by a resolved rep from a **Premium broker → SubCity Admin → City Admin** fallback cascade (`resolveAssignmentChain` in `scheduling.ts`), which is **structurally always a different person from the Advisor** (a `call_center_agent`), because the Advisor is a remote phone-based role and the showing rep is a local, physically-present one.

**Why this document recommends keeping GezaLink's model rather than "fixing" it to match the spec literally:** the spec's own text acknowledges the Advisor/Showing-Agent split is there precisely for the case where the case owner can't personally attend — and in this platform, the Advisor (call-center) *structurally never* attends a physical showing (there is no scenario where a phone-based call-center agent drives to a property). Forcing "Advisor conducts by default" would mean the default is a case that never happens in this business, and every real showing would be a delegation. Collapsing that into "the Advisor always delegates to a Showing Agent" is exactly what the cascade resolver already models — it's the same shape as the spec, just with a fixed rather than agent-chosen default. **No schema or workflow change recommended here.** The one real gap is cosmetic/documentation: the spec's vocabulary ("Showing Agent") doesn't appear anywhere in this codebase's UI or docs, which could confuse a new engineer reading both. Recommend a one-line addition to `CLAUDE.md`'s architecture section mapping spec vocabulary → GezaLink vocabulary (Advisor = call_center_agent on the offer/lead; Showing conductor = resolved broker/subcity/city rep) — see §15 Stage C0.

---

## 9. RBAC / Actor Mapping

| Spec actor | GezaLink role(s) | Notes |
|---|---|---|
| Customer/Tenant | `tenant` (Profile, `role: tenant`) | `is_owner` is a capability flag on the same role, not a separate identity (matches spec's own recommended correction) |
| Call Center | `call_center_agent` | Scoped to N cities via `CallCenterAssignment`; queue = `ContactAttempt` + ghost `Offer`s + `ListerVerificationTask` |
| Advisor | `call_center_agent` (same population, different queue: `assigned_advisor_id` on `Offer`, recommended `owning_advisor_id` on `Lead` per §7) | ADR-confirmed: "not a new role" |
| Showing Agent | resolved rep — `LocalBrokerProfile` (Premium tier) → `SubCityAdminProfile` → City Admin fallback | See §8 |
| Subcity Admin | `subcity_admin` | Manages brokers, showing scheduling fallback, lease contracts |
| City Admin | `city_admin` | City-wide; commission rule proposals, broker tier management |
| City Finance | `city_finance` | Lateral to City Admin — deal verification, payout settlement (spec doesn't name this actor explicitly; it's a GezaLink-specific split of "City Admin" financial duties, which is a reasonable specialization, not a gap) |
| Super Admin | `super_admin` | Platform-wide, including the manual deal-verification override path |
| Lister/Broker/Owner | `LocalBrokerProfile` (broker) / `Profile.is_owner` (owner) | Matches spec |

No RBAC gaps found. Route-level enforcement (`ROUTE_RULES` in `apps/portal/src/middleware.ts`) and action-level (`assertActiveAssignment()`) are consistent with this mapping per `CLAUDE.md`.

---

## 10. State Machines (existing, annotated against spec §36)

| Entity | GezaLink enum | Spec's suggested states | Delta |
|---|---|---|---|
| Inquiry | `ContactAttemptStatus`: pending → converted / expired | New/Contacted/Qualified/Closed/Duplicate/Follow-up | GezaLink's `Lead.status` (below) carries the qualification states; `ContactAttemptStatus` itself only tracks the narrow "did this tap become a Lead" question — correctly a separate, smaller state machine. No fix needed. |
| Lead | `LeadStatus`: new → unlocked → contacted → qualified → availability_confirmed → showing_scheduled → negotiating → converted / archived | Similar | Matches closely. One nuance: the spec's Lead-closure reasons (`found_elsewhere`, `budget_too_low`, …) have no dedicated field — `archived` has no structured reason code today. **Minor gap** — add `Lead.closure_reason` enum, see §15 Stage C2. |
| Offer | `OfferStatus`: awaiting_owner/awaiting_tenant → accepted/declined/withdrawn/auto_declined/fell_through/ghost/expired | Pending/Counter/Accepted/Rejected/Withdrawn/Expired | Matches, plus `ghost`/`fell_through`/`backup_queued_at` which the spec doesn't anticipate but which correctly model real Ethiopian-market behavior (unresponsive listers, collapsed post-acceptance arrangements). |
| Showing | `ShowingStatus`: requested → dispatched → scheduled → confirmed → in_progress → completed / cancelled / bypassed | Requested→Scheduled→Confirmed→Today→In Progress→Completed + no-show/reschedule variants | Matches; `bypassed` (client went around the platform) is a GezaLink-specific fraud signal the spec doesn't mention but should keep. |
| Deal | `DealVerificationStatus` (pending_financial_verification/verified/rejected) layered on `Agreement.status` (draft→filled→tenant_signed→owner_signed→photo_uploaded→verified) | Single "Deal" lifecycle | GezaLink correctly splits this into two composed state machines (paper agreement vs. financial verification) rather than one field doing both jobs — exactly what spec §36 asks for ("do not allow one status field to represent multiple concepts"). |
| Property availability | `ListingStatus` (draft/active/.../under_offer/reserved/unavailable/sold_outside_platform/...) | Available/Verified/Verification Required/Unavailable/Rented/Sold/Unknown | Matches, with the two-tier reserve as a materially better implementation of "accepted but not yet closed." |

No consolidation or splitting recommended anywhere in this table — every multi-state-machine composition found here exists *because* a single field would have conflated distinct concepts, which is the exact failure mode spec §36 warns against.

---

## 11. Where This Audit Disagrees With the Sep-22 Call Center Audit

`doc/call_center_audit_sep_22.md` is a good tactical audit but makes two architectural recommendations this document explicitly overturns, plus one it confirms:

1. **"Delete `ListerVerificationTask`, replace with a boolean flag on Lead/Listing."** — **Disagree.** As shown in §2, this entity was purpose-built one commit prior (`89a0f32 Phase 6 (d): Lister Verification Task entity + queue (§3 Obj 4)`) as a named objective, not incidental sprawl. It also correctly satisfies spec §41's own audit question ("Is verification history recorded?") — a boolean flag cannot record attempt count, SLA due date, or terminal outcome, all of which the spec explicitly asks for (§19: "Record: Last verified at, Verified by, Verification source/method, Notes"). **Keep it.**
2. **"Consolidate 4 activity-log tables into one `call_center_activity_logs` table."** — **Disagree**, for the reason given in §4's Interaction/Activity row: `ContactAttempt` (inbound intake), `CallCenterOnBehalfAction` (audited on-behalf writes, with a *mandatory* verbal-consent field the others don't have), `OfferAdvisorAction` (internal-only nudges, deliberately excluded from the tenant↔owner negotiation thread so it never reorders `OfferEvent`), and `ListerVerificationTask` (its own SLA clock, deliberately kept "uncontaminated" from Lead-conversion metrics per its own schema comment) each exist to keep something structurally separate from something else. Merging them would either lose that separation or require the exact discriminator-column complexity the merge was meant to avoid.
3. **Route fragmentation (4 separate top-level call-center routes), stale `revalidatePath` calls, missing operator dashboard, no call-outcome logging on `tel:` links.** — **Agree**, these are real, are pure UI/DX issues with no domain-model risk, and are folded into this document's roadmap as Stage C0/C4 (§15) so they aren't lost.

---

## 12. Data Integrity Invariants (confirmed + new)

Already enforced today (verified in schema/code, not assumed):
- One `Lead` has one current `assigned_subcity_admin_id` (showing owner) — nullable until scheduling, single-valued once set. ✅
- One `Offer` belongs to one `Listing` and (once accepted) at most one `Lead` (`Offer.lead_id`, nullable, `onDelete: SetNull`). ✅
- At most one accepted `Offer` per single-unit `Listing` (partial unique index, referenced in `Offer.is_single_unit` comment). ✅
- A `ListingTransaction` has at most one `Offer` (`offer_id @unique`) and at most one `Agreement` (`Agreement.transaction_id @unique`). ✅
- Lister non-response does not close the Lead — `ListerVerificationTask` is independent of `Lead.status`; an unresolved lister-chase leaves the Lead exactly where it was. ✅
- Accepted Offer ≠ completed Deal — `under_offer`/`reserved` listing states exist precisely to keep these separate, with a 72h TTL and one-time extension before auto-reopening. ✅
- Duplicate raw contact clicks do not create duplicate actionable tasks — the 2-hour `ContactAttempt` TTL + single-conversion-per-attempt model achieves this (the spec's literal "attempt_count on one row" isn't implemented, but the practical effect — the call center works one queue item, not five — is: each tap creates a new `ContactAttempt`, but only one converts to a Lead per listing×customer per §5's dedup). **Minor gap**: no `attempt_count`/`last_attempt_at` rollup exists to show the call center "this person tapped 5 times" at a glance — recommend a lightweight count in the Customer-360 view (§5) rather than a schema change.

New invariants this document recommends adding once §5/§7 land:
- A `CustomerIdentity` (or its `Profile` equivalent) resolves to **at most one `owning_advisor_id`** across all of its active Leads at any time (advisor continuity — prevents two advisors both "owning" the same person).
- A `Lead.closure_reason` is required whenever `status` transitions to `archived` (currently optional/absent — see §10).

---

## 13. Test Scenario Matrix (spec's 30 scenarios, mapped to current behavior)

| # | Scenario | Current DB/API behavior | Gap? |
|---|---|---|---|
| 1 | New customer contacts one property | `ContactAttempt` → agent converts → `Lead` (Path A) | None |
| 2 | Same customer, same property, 5 taps | 5 `ContactAttempt` rows, but only the first that gets converted creates a Lead; a second conversion attempt on an already-`converted` attempt is rejected (`CONFLICT`) | None (per-attempt, not per-Lead, but effect matches) |
| 3 | New customer contacts 3 properties | **3 independent Leads**, 3 independent queue items, no cross-linking today | **Gap — §5** |
| 4 | New customer submits Offer | `Offer` created immediately, advisor auto-assigned if high-value, Lead auto-created on acceptance (Path B) | None |
| 5 | Offer + Contact, same customer | Same-listing dedup exists (`dedupIdentity` check in `convertContactAttemptToLead`); cross-listing does not | Partial — §5 |
| 6 | Offer + Contact + Find Property | Find Property has no intake at all | **Gap — §6** |
| 7 | Existing Lead, new contact on another property | Creates a second Lead today (no cross-listing dedup) | **Gap — §5** |
| 8 | Existing Lead, new Offer | `resolve_offer_advisor` doesn't check for an existing advisor relationship on other Leads for this customer; a new advisor could be assigned | **Gap — §5/§7** |
| 9 | Existing Lead, new Find Property request | N/A — no channel | **Gap — §6** |
| 10–13 | Lister accepts/rejects/counters/never responds | `OfferStatus` transitions + ghost ladder + `ListerVerificationTask` | None — thorough |
| 14 | Property becomes unavailable | `AvailabilityStep` "Not Available" path updates `ListingStatus`, archives lead, suggests alternatives | None |
| 15–20 | Showing outcomes (interested/rejected/alternatives/no-show/reschedule) | `ShowingOutcome` enum + `ShowingStatus` cancelled/bypassed | None |
| 21 | Offer accepted after showing | Path A: agent can submit an offer on behalf post-showing (`submit_offer_on_behalf`, `CallCenterActionType.offer_submit`) | None |
| 22 | Deal completes | `ListingTransaction` → `verification_status = verified` → `Invoice` generated → `ListingStatus` → rented/sold | None |
| 23 | Lead closes without Deal | `LeadStatus.archived`, but no structured `closure_reason` | **Minor gap — §10** |
| 24 | Customer returns months later, new requirement | Works naturally for authenticated tenants (`Profile.id` persists); for guests, only phone-string matching, no formal identity | Partial — §5 |
| 25 | Two customers share contact info | Not specifically guarded; `prospect_contact` is not unique on `Lead`/`ContactAttempt` (correctly, since it's a raw string) — but `CustomerIdentity` (§5) would need a manual-merge/split admin action for this edge case, not auto-collapse | **Gap for §5's design** — flag as an explicit non-goal for v1 (see §15 Stage C1 risk note) |
| 26–27 | Advisor unavailable / overloaded | `resolve_offer_advisor` is load-aware (least-loaded, active-only); no explicit "advisor went offline, reassign in-flight leads" flow | Minor — could add to Stage C4 backlog, not urgent |
| 28 | Subcity Admin manually reassigns Lead | `assigned_subcity_admin_id` is a plain FK, reassignable by any authorized action — no dedicated "reassign with reason" action found; likely a raw update today | Minor — recommend an explicit `reassignLead(leadId, newAdvisorId, reason)` action once §7 lands, for audit-trail parity with `block`/`revoke` actions elsewhere |
| 29 | Showing Agent ≠ Advisor | This is the **normal case**, not an edge case, per §8 | None (by design) |
| 30 | Multiple simultaneous property interests | Same underlying gap as #3/#7 | **Gap — §5** |

---

## 14. Production Readiness Risks

1. **`CustomerIdentity` merge/split is out of scope for v1** (Scenario 25) — normalize-and-upsert-by-phone is good enough for the 95% case, but two people sharing a household landline, or one person changing SIM cards, will misattribute. Recommend an admin-only manual merge/unmerge action deferred to a later stage, with the schema (§5) designed so it's addable without a migration (the FK is already nullable/soft).
2. **Advisor auto-assignment doesn't yet check cross-Lead ownership** (§7/Scenario 8) — until `owning_advisor_id` exists and is consulted by `resolve_offer_advisor`, a returning customer with an active Lead can be assigned a *second* advisor for a new offer. Low blast radius (cosmetic duplicate contact) but worth sequencing §7 before any Find-Me-Property (§6) launch, since FMP will multiply entry points into the same problem.
3. **`CommissionSetting` (legacy singleton) vs. `CommissionRule` (versioned) coexistence** — confirm no live code path still reads `CommissionSetting` before deleting it; if any does, that's a silent-wrong-commission risk, not a cosmetic one. Flagged as Stage C0's first task specifically because of this risk, not just cleanup.
4. **`ListerVerificationTask`/ghost-ladder/reserve-TTL crons must all be registered in both `wrangler.jsonc` and `cron-entry.ts`** per `CLAUDE.md`'s explicit warning — any new cron added while executing this roadmap (e.g., an advisor-reassignment sweep) must follow that two-place registration or it will silently never run on the Cloudflare deploy.

---

## 15. Implementation Roadmap

**Numbering note:** this roadmap uses `Stage C0…C5` rather than continuing the `Phase N` sequence used elsewhere in the codebase (marketplace-backend Phases 1–7, partner-app Phases 8–14 per `aug_25_correction_audit.md`), specifically to avoid colliding with in-flight phase numbers on either track. "C" = the Customer-centric CRM layer this document adds.

### Stage C0 — Cleanup & documentation (no schema change, do first)
- **C0.1** Confirm `CommissionSetting` has zero live readers (grep `packages/api`, `apps/portal`); if confirmed dead, delete the model + its Server Actions in a follow-up PR (separate from this stage to keep the migration atomic and revertable). *Acceptance:* grep returns zero non-test references; `pnpm type-check` passes after removal.
- **C0.2** Fix the four items §11 agreed with from the Sep-22 audit: merge `/admin/call-center`, `/ghost`, `/lister-verification`, `/offers` into one tabbed hub; delete the standalone `/lead/[leadId]/schedule` and `/reschedule` routes (fold into `LeadWorkflow`); fix stale `revalidatePath('/dashboard/call-center')` calls to `/admin/call-center`. *Acceptance:* `pnpm --filter portal build` passes; manual click-through of the Contact→Qualify→Availability→Schedule→Offer flow with no route drop.
- **C0.3** Add a "spec vocabulary → GezaLink vocabulary" table to `CLAUDE.md`'s architecture section (Advisor = call_center_agent; Showing conductor = resolved rep, deliberately not the Advisor — link to this document for the reasoning). *Acceptance:* CLAUDE.md updated, no code change.

### Stage C1 — Customer identity layer (§5)
- **C1.1** Add `CustomerIdentity` model (nullable `customer_identity_id` FK added to `Lead`, `ContactAttempt`; `Offer` already effectively covered via `tenant_id`/`Profile`). Migration: additive only, no backfill required for correctness (existing rows keep working with a null identity; a backfill script can run opportunistically). *DB change:* new table + 2 nullable columns + indexes. *Acceptance:* `pnpm db:generate` clean; new writes populate the identity via a normalize-and-upsert helper; existing reads unaffected.
- **C1.2** Write `resolveCustomerIdentity(phone?, authenticatedProfileId?)` in `packages/api` — single source of truth for identity resolution, called from `submit_offer`, `convertContactAttemptToLead`, and the new find-property intake (§6). *Tests:* unit tests for normalize-and-upsert idempotency (same phone twice → same identity row).
- **C1.3** Build `getCustomerCaseSummary(customerIdentityKey)` Server Action + `/admin/call-center/customers/[key]` page — lists every Lead/ContactAttempt/Offer for that identity, across listings, with the owning advisor (once C2 lands) surfaced per case. *Acceptance:* manually verify Scenario 3/6/7/9/30 from §13 all resolve to one visible case in this view, even though the underlying Leads remain per-listing.
- **C1.4** Expand dedup at write time (§5 point 3): when a new inquiry arrives for a customer identity with an existing *active, different-listing* Lead, do not create a second independent advisor assignment — route the notification to that customer's existing `owning_advisor_id` (depends on C2). *Acceptance:* Scenario 7/8/9 from §13 pass: new interaction shows up in the existing advisor's queue, not a fresh unowned one.

### Stage C2 — Advisor ownership continuity (§7)
- **C2.1** Add `Lead.owning_advisor_id` (nullable FK, `call_center_agent`). Set at qualification (Path A) and copied from `Offer.assigned_advisor_id` at Lead-attach time (Path B). *DB change:* one nullable column + index (`[owning_advisor_id, status]`, mirroring the existing `assigned_advisor_id` index pattern on `Offer`).
- **C2.2** Add `reassignLead(leadId, newAdvisorId, reason)` Server Action (audited via `AuditLog`, mirroring the `block`/`revoke` action pattern already used elsewhere) for Scenario 28's manual-reassignment path — currently likely a raw field update with no reason capture. *Acceptance:* reassignment writes an `AuditLog` row with old/new advisor + reason; Subcity/City Admin RBAC-gated.
- **C2.3** Wire `resolve_offer_advisor()` to check the customer identity's existing `owning_advisor_id` (via C1.2) before falling back to least-loaded assignment — closes Scenario 8's gap. *Acceptance:* a customer with an active Lead who submits a new Offer gets the *same* advisor, verified by test.

### Stage C3 — Find Me Property intake (§6)
- **C3.1** Add `SavedSearch.requested_advisor_followup: Boolean @default(false)` (or equivalent discriminator if a richer structured form is needed beyond existing `SearchFilters` JSON — confirm with product before choosing). *DB change:* one column.
- **C3.2** When a tenant opts into advisor follow-up, write an intake row into the existing Path-A pipeline (new `ContactAttempt.source` discriminator, or a thin wrapper action that creates the equivalent) so it lands in the same call-center queue Path A already serves — reuse `resolveCustomerIdentity` (C1.2) at write time. *Acceptance:* a Find-Me-Property submission appears in `/admin/call-center` queue indistinguishably from a Contact-sourced inquiry, tagged with its structured requirement (property type/bedrooms/location/budget/move-in) for the agent to read.
- **C3.3** Mobile UI (marketplace-app): add the "have someone find this for me" affordance to the existing saved-search flow — do not build a new screen; extend the existing one. *Acceptance:* manual test on a device/simulator; i18n keys added for en/am per the repo's existing pattern.

### Stage C4 — Closure reasons & minor state-machine completeness (§10)
- **C4.1** Add `LeadClosureReason` enum (`found_elsewhere`, `budget_too_low`, `no_longer_looking`, `requirements_changed`, `could_not_contact`, `customer_cancelled`, `other`) + `Lead.closure_reason` (nullable, required-at-the-action-layer when transitioning to `archived`). *DB change:* one enum + one nullable column.
- **C4.2** Surface closure reason in the existing archive-lead UI path (already exists per the Sep-22 audit's Step 3 description — "archives lead" — just needs the new required field wired in). *Acceptance:* archiving a Lead without a reason is rejected server-side.

### Stage C5 — Operator ergonomics (folds in the Sep-22 audit's still-valid "missing features" list, sequenced last since none are architecturally blocking)
- **C5.1** Unified operator dashboard banner (calls handled today, pending callbacks, SLA warnings) — pure read aggregation over existing tables, no schema change.
- **C5.2** Call-outcome logging on `tel:` links (No Answer/Busy/Voicemail/Connected) — likely a thin wrapper around the existing `CallCenterOnBehalfAction`/`call_outcome` pattern rather than a new table; confirm reuse before adding anything new.
- **C5.3** Multi-subcity/property-type queue filtering.

**Sequencing rationale:** C0 first (near-zero risk, unblocks nothing but clears noise). C1 before C2/C3 because both later stages depend on `resolveCustomerIdentity`. C2 before C3 because Find-Me-Property (C3) is a third entry channel into the exact dedup problem C1/C2 solve — launching C3 before C2 would multiply Scenario-8-style duplicate-advisor bugs rather than fix them. C4/C5 are independent and can run in parallel with C1–C3 once resourcing allows, and can also interleave with the partner-app Track B backlog (`aug_25_correction_audit.md` Phases 10–14) since they touch almost entirely disjoint files (portal call-center vs. partner-app mobile screens).

---

## 16. Final Decision Table

| # | Feature/Component | Decision | Priority | Migration required? |
|---|---|---|---|---|
| 1 | `CustomerIdentity` model | **CREATE** | P0 | Yes — additive |
| 2 | `Lead.owning_advisor_id` | **CREATE** | P0 | Yes — additive |
| 3 | Find-Me-Property intake | **CREATE** | P1 | Yes — additive |
| 4 | `Lead.closure_reason` | **CREATE** | P2 | Yes — additive |
| 5 | `ListerVerificationTask` | **KEEP** (reject Sep-22 audit's delete recommendation) | — | No |
| 6 | 4 activity-log tables | **KEEP separate** (reject Sep-22 audit's consolidation recommendation) | — | No |
| 7 | Call-center route fragmentation | **REFACTOR** (agree with Sep-22 audit) | P1 | No |
| 8 | Stale `revalidatePath` paths | **FIX** (bug, agree with Sep-22 audit) | P0 | No |
| 9 | `CommissionSetting` legacy singleton | **DELETE** (pending zero-reader confirmation) | P2 | Yes — drop table |
| 10 | Showing Agent as literal role | **DEFER indefinitely** (§8 — current cascade resolver is the correct design, not a gap) | — | No |
| 11 | Operator dashboard / call-outcome logging / multi-filter queue | **CREATE** (agree with Sep-22 audit's "missing features") | P2 | No |
| 12 | Customer identity merge/split UI | **DEFER** (§14 risk #1 — v2) | P3 | No (design leaves room) |

---

*This document supersedes nothing — `doc/call_center_audit_sep_22.md`, `PARTNER_APP_AUDIT.md`, and `aug_25_correction_audit.md` remain valid for their scopes (tactical call-center UX, partner-app spec compliance, partner-app correctness bugs respectively). This document is the missing layer above all three: whether the underlying domain model matches the target Customer/Inquiry/Lead/Advisor business architecture, and the specific, narrow set of changes needed to close the real gaps without disturbing the substantial, already-correct machinery those other audits are improving.*
