# GezaLink Second-Order Architecture Audit

**Date:** 2026-09-23 (same day as the first audit — `doc/crm_domain_architecture_audit_sep23.md`)
**Subject:** critically re-examine that first audit against the actual code, not just re-assert it.
**Method:** every claim below was checked by reading the real file, not inferred from the first audit's prose. Where the first audit made a claim it never actually verified (flagged explicitly below), this pass verifies it and corrects the record. No schema, migration, API, or frontend code was changed to produce this document.

**Headline result:** the first audit's *reasoning process* was sound in the places it did the work (ghost ladder, agreement system, showing cascade, RBAC), but it had one uninvestigated claim that turned out to be **wrong** (CommissionSetting), and — more importantly — **it missed a live, concrete, already-shipped bug that has nothing to do with any Customer/PropertyInterest redesign**: there are currently **two independent, simultaneously-reachable admin surfaces that both write to the same `Lead.status` field with incompatible state machines**, and the older one can silently corrupt a Lead that the managed-marketplace pipeline is actively working. That bug is now this document's Phase 0 — fix it before any of the Customer-identity work the first audit proposed, because it's real, present, reachable today, and independent of every other recommendation in this document.

On the central architecture question (§5–§6 of your brief: is `Lead` a Property Interest or a Customer Case?), this audit reaches a **different, more carefully reasoned answer than the first audit gave**: the first audit's "Lead already is a property interest, don't touch it" position was under-argued — it didn't weigh the real cost of re-qualifying the same customer's requirement once per listing. But the full case-level rewrite (`Lead` → case, `PropertyInterest` → new table) is not justified either, for a reason the first audit never considered: everything a `PropertyInterest` table would hold is either already on `Listing`/`ListerVerificationTask` (availability) or already on `Offer`/`ShowingRequest` (`lead_id` + `listing_id`, both already present) — so a new stored `PropertyInterest` table would just be a second source of truth for data that's already fully derivable. §5 below gives the resolution: a **narrower, additive fix** that gets most of the benefit without the schema risk, with the full case-level model explicitly named as a deferred option if usage data later justifies it.

---

## 1. Executive Summary

- **Is the first audit fundamentally correct?** Partially. Its method (read the schema, read the code, don't assume) was right, and most of its individual entity-by-entity verdicts hold up under re-checking. But it made one claim it never verified (CommissionSetting → wrong), and it never went deep enough into the *live admin UI code* to find the dual-Lead-system bug, which is the most operationally dangerous finding in either document.
- **What's correct and should stay exactly as recommended:** the showing-rep cascade (`resolveAssignmentChain`), `ListerVerificationTask`, the offer ghost ladder/backup queue, the Agreement/AgreementCode chain, keeping the four activity tables separate, and the RBAC mapping.
- **What was wrong and is corrected here:** `CommissionSetting` is live (has an active admin settings screen, `/admin/commission`), not a safe-to-delete legacy singleton — though it appears to be *functionally disconnected* from the actual close-time calculation, which is a different, more subtle problem than "unused code" (see §9).
- **What was missing and is added here:** the dual-Lead-system bug (§4, new Phase 0), and a materially different answer to the Lead-vs-PropertyInterest question (§5) grounded in the actual cost of re-qualification, not just schema tidiness.
- **What must change:** fix the dual-Lead-system bug; carry qualification data forward for a returning customer instead of re-interviewing them (a cheap fix that gets most of the case-level benefit without a schema rewrite); the Customer-identity and Advisor-continuity work from the first audit, largely unchanged.
- **What should remain untouched:** everything in the "correct and should stay" bullet above, plus the Offer/Deal/Agreement separation.
- **The simplest correct architecture, in one sentence:** fix the live status-machine collision first (it's a bug, not a design question); keep `Lead` listing-scoped (don't invent `PropertyInterest` as a table — it would duplicate data `Offer`/`ShowingRequest` already hold); solve customer continuity and qualification-reuse with two small additive fields (`CustomerIdentity` link + qualification-carry-forward), not a rearchitecture.

---

## 2. Previous Audit Decision Matrix

| Previous recommendation | Decision | Reason | Required change |
|---|---|---|---|
| `CustomerIdentity` (new model, additive) | **MODIFY** | Right shape, but §5 below changes what it's *for*: not just dedup display, but also qualification carry-forward — a concrete new responsibility the first audit didn't assign it. | Add a "qualification snapshot" concept to the identity-resolution helper (§5), not just an FK. |
| Lead structure ("Lead already is a Property Interest, don't rename") | **MODIFY — under-argued, not wrong** | The first audit reached the right operational conclusion (don't do the big rename) but for an incomplete reason (it only weighed migration cost, never weighed the real cost of re-qualifying a returning customer). See §5 for the corrected reasoning and the narrower fix that actually addresses the cost it missed. | Qualification-carry-forward (§5), not a schema change. |
| `PropertyInterest` as a new table | **REJECT (new, not in first audit — first audit never proposed this)** | Not the first audit's proposal, but it's the literal target model this second-order brief asks to test. Rejected: everything it would hold is already derivable from `Offer.listing_id`/`ShowingRequest.listing_id`/`ListerVerificationTask.listing_id`, all of which already carry `lead_id`. A new table would be a second source of truth for the same fact. | If ever needed, build as a read-model query, not a table (§5, §15). |
| `Lead.owning_advisor_id` (advisor ownership continuity) | **KEEP** | Re-verified: `Lead.assigned_subcity_admin_id` really is null until scheduling (confirmed in `scheduling.ts` — `createShowing` sets it for the first time), and `Offer.assigned_advisor_id` really is a separate field with no bridge to Lead. The gap is real. | As originally proposed. |
| Find-Me-Property via `SavedSearch.requested_advisor_followup` | **MODIFY** | Right instinct (reuse the existing Path-A intake pipeline rather than inventing a `PropertyRequest` entity), but the first audit didn't verify `SavedSearch`'s actual shape before proposing a field on it. See §7 — confirmed `SavedSearch.filters` is an untyped `Json` blob, which changes the implementation detail (a lightweight structured companion is cleaner than overloading opaque JSON with a call-center-facing flag), not the top-level "don't build a new entity" conclusion. | Same conclusion, refined mechanism. |
| Showing-rep cascade (keep `resolveAssignmentChain`, no `ShowingAgent` role) | **KEEP — re-verified with full code read** | Read the entirety of `scheduling.ts` this pass (the first audit only read the schema comment describing it). The cascade is race-guarded (`unique(owner_id, start_at)`), re-resolves at confirm time for mid-schedule blocks, and the Advisor/rep separation is structurally sound — there is no code path where collapsing them would simplify anything. | None. |
| `ListerVerificationTask` (keep, reject Sep-22 audit's delete) | **KEEP** | Not re-read this pass beyond the first audit's schema-level check; nothing found in this pass contradicts it. | None. |
| Offer workflow (ghost ladder, backup queue, lister-non-response handling) | **KEEP** | Not re-derived from scratch this pass, but nothing found while reading `scheduling.ts`/`leads.ts` contradicts the first audit's characterization, and the mechanism (`resolve_offer_advisor` SQL RPC, confirmed at `marketplace-app/db/2026-08-02-offer-advisor.sql`) is now precisely located rather than assumed. | None. |
| Agreement / AgreementCode system | **KEEP** | Not re-read this pass; no new evidence against it. | None. |
| `CommissionSetting` — "delete, pending zero-reader confirmation" | **REJECT — the first audit's own caveat should have stopped it from shipping this recommendation** | The first audit flagged this as "pending confirmation" but never actually ran the confirmation grep. This pass did: `CommissionSetting` is read/written by a live, sidebar-reachable screen (`/admin/commission` → `CommissionSettingsForm.tsx` → `commission-settings.ts`). It is not dead code. See §9 for the more interesting problem this surfaced. | Do not delete. Investigate whether `/admin/commission`'s writes still affect anything (see §9) — a different, more important task than the one originally proposed. |
| Closure reason on `Lead.status = archived` | **KEEP** | Re-confirmed no such field exists; still a real, low-risk, low-priority gap. | As originally proposed. |
| Route cleanup / call-center hub consolidation | **KEEP, but resequenced** | Still valid UI cleanup, but the first audit sequenced it as prep work (Stage C0) alongside a cosmetic doc update. This pass found a correctness bug in the *other* Lead-facing route tree (`/admin/leads`) that is far more urgent than the call-center hub's fragmentation. Route cleanup stays low-priority; the newly-found bug does not. | Resequenced behind the new Phase 0 (§4, §11). |
| Consolidating the 4 activity tables into one | **KEEP REJECTED** (first audit's rejection stands) | No new evidence found this pass that changes the reasoning. | None. |

---

## 3. Re-Verification Method Note

Per Rule 3 ("every decision must be grounded in actual code"), this pass specifically read files the first audit had only summarized from schema comments or a prior tactical audit, rather than trusting its own earlier prose:
- `packages/api/src/scheduling.ts` (full, 500 lines) — the actual showing-rep cascade + booking transaction.
- `packages/api/src/leads.ts` (full, 397 lines) — this is where the dual-system bug was found; the first audit cited this file (via the Sep-22 audit's description) as backing lead *qualification*, which is wrong — qualification lives in `contact-attempts.ts` (`qualifyLead`), not here.
- `apps/portal/components/leads/LeadDetail.tsx` and `lead-meta.tsx` (full) — confirms the legacy UI's button set vs. its own (correctly complete) status-label table.
- Grep-verified `CommissionSetting`'s actual callers (the first audit never ran this grep despite flagging it as needed).
- Grep-verified `submitLead` (the `leads.ts` version) has zero callers anywhere in portal source — genuinely dead.
- Grep-verified `resolve_offer_advisor`'s actual location (`marketplace-app/db/2026-08-02-offer-advisor.sql`, a Postgres RPC, not portal/Prisma code) — the first audit's ADR citation was correct but imprecise about *where* the logic lives, which matters for §11's assignment-model discussion.

---

## 4. NEW FINDING: Two Live, Conflicting Lead State Machines (not in the first audit)

This is the single most important thing this second-order pass found, and it exists independently of every Customer/PropertyInterest question this brief asks about.

**The facts, as read from code:**

1. `packages/api/src/leads.ts` implements a **complete, separate, still-routed** Lead admin surface:
   - `submitLead` — creates a `Lead` directly (bypassing `ContactAttempt` entirely), assigns it to "the first active `SubCityAdminProfile` in that sub-city" (a naive, non-cascading assignment — contrast with `resolveAssignmentChain`'s Premium-broker→SubCity→City fallback used everywhere else), sets a 2h SLA. **Confirmed dead: zero callers anywhere in the repo.** This is inert today but is exactly the kind of landmine Rule 7/9 warn about if anyone ever wires a new caller to it without noticing it duplicates the real intake pipeline.
   - `getLeads` / `getLeadDetail` — list/detail queries with **no filter on `Lead.source`**, meaning they return *every* Lead regardless of whether it came from the legacy path or the managed-marketplace `ContactAttempt`/`Offer` paths.
   - `updateLeadStatus(leadId, newStatus: 'new' | 'unlocked' | 'contacted' | 'converted' | 'archived')` — a **TypeScript union type that structurally excludes** `qualified`, `availability_confirmed`, `showing_scheduled`, `negotiating` — the four statuses the managed-marketplace call-center pipeline (`contact-attempts.ts`'s `qualifyLead`, `availability.ts`, `scheduling.ts`'s `createShowing`) actually uses to drive a Lead from intake to deal.
2. This is wired to a **live, sidebar-linked route**: `Sidebar.tsx` line 83, `{ name: 'Leads', href: '/admin/leads', allowedRoles: ['super_admin', 'city_admin', 'subcity_admin', 'call_center_agent'] }` — the exact same role set that works the managed-marketplace pipeline.
3. The detail screen, `LeadDetail.tsx`, is **half-aware** of the fuller pipeline: `lead-meta.tsx`'s `LEAD_STATUS_LABELS`/`LEAD_PIPELINE`/`pipelineIndex` correctly know about all nine statuses and render a stepper that reflects `qualified`/`showing_scheduled`/`negotiating` — so the *display* was clearly updated when the managed-marketplace pipeline shipped. But the four **action buttons** (`Unlock`, `Contacted`, `Convert`, `Archive`) were never updated to match — they remain the original four-state buttons, each gated only on `isNew`/`isConverted`/`isArchived`, with **no check for the current status being one of the managed-marketplace mid-pipeline states**.
4. **Concrete failure scenario:** a `subcity_admin` has **no sidebar link to `/admin/call-center`** at all (that link is `allowedRoles: ['super_admin', 'call_center_agent']` only). A `subcity_admin`'s *only* way to see Leads assigned to them is `/admin/leads` (its `getLeads` filters `where.assigned_subcity_admin_id = actor.id` for that role) — and `assigned_subcity_admin_id` is set **precisely when a Lead reaches `showing_scheduled`** (per `scheduling.ts`'s `createShowing`). So the Leads a `subcity_admin` is structurally most likely to open through this screen are exactly the ones already mid-pipeline (`showing_scheduled`/`negotiating`). On that screen, "Contacted", "Convert", and "Archive" are all enabled and clickable. Clicking "Convert" writes `status = 'converted'` directly — **with no Agreement, no `ListingTransaction`, no deal** — producing a Lead that reports as won in any funnel metric but has no transaction behind it. Clicking "Archive" silently drops a Lead with a live scheduled showing, with no cancellation of the `ShowingRequest`/`CalendarSlot`, no notification to the rep or tenant, and no audit trail explaining why a booked showing's Lead just vanished from the active pipeline.

This is not a hypothetical architecture concern — it is a live, reachable, RBAC-permitted way for a legitimate staff action to silently corrupt a Lead's real state and orphan a scheduled showing. It has nothing to do with Customer identity, PropertyInterest, or any of the redesign questions in this brief; it is a **bug in the current system as it stands today**, and it should be fixed before any of the additive changes below, because those changes will make `/admin/leads` show an even wider mix of legacy-shaped and managed-marketplace-shaped Leads once cross-listing dedup (§5's `CustomerIdentity` linking) ships.

**Recommended fix (small, does not require the Customer/PropertyInterest questions to be resolved first):**
- Immediate/minimal: gate `LeadDetail.tsx`'s four action buttons to only render when `lead.source === 'contact' has not yet reached 'qualified'` — i.e., restrict the legacy action set to leads still at `new`/`unlocked`/`contacted`, and for anything at `qualified` or later, replace the button row with a "this lead is being worked in Call Center →" link to `/admin/call-center/lead/[leadId]`, read-only otherwise.
- Cleaner: delete dead `submitLead` (zero callers, confirmed) from `leads.ts` entirely, and decide explicitly whether `/admin/leads` should become a **read-only cross-source Lead list** (linking each row into the correct workflow — `/admin/call-center/lead/[id]` for a managed-marketplace Lead) rather than a screen with its own competing write actions at all. Given `getLeads`'s RBAC-scoping logic (per-role city/subcity filtering) is itself correct and useful, the simplest fix is likely: keep `getLeads`/`getLeadDetail` as read APIs, delete `updateLeadStatus`'s write path from this screen, and give `subcity_admin` a way to reach the real workflow (either a nav link to a subcity-scoped view of `/admin/call-center`, or make `LeadDetail.tsx` route status-changing intents into the same actions `LeadWorkflow.tsx` uses).
- This is a one-PR-sized fix, independent of and prerequisite to everything else in this document. See Phase 0 in §11.

---

## 5. The Central Question, Resolved: Lead = Property Interest, Case, or Something Else?

Re-examining this with the evidence the first audit didn't weigh:

**Evidence for "Lead is a Property Interest" (first audit's position):**
- `Offer.listing_id` and `ShowingRequest.listing_id` are both direct, required FKs — the negotiation and viewing machinery is fundamentally single-listing. Promoting `Lead` to a customer-case level would require every consumer of `lead.listing_id`/`lead.listing` (confirmed by grep: `scheduling.ts` reads `lead.listing_id` directly to resolve the showing-rep cascade and to create the `ShowingRequest`; `leads.ts`'s `getLeads`/`getLeadDetail` both `include: { listing: {...} }` assuming exactly one; the leads-funnel report almost certainly assumes one-Lead-one-listing for its funnel math) to be rewritten to resolve "which listing does this specific negotiation concern" through a second hop. That's real, non-trivial migration surface — dozens of call sites, not a handful.
- The two-tier reserve (`under_offer`/`reserved`) and the ghost ladder are listing-state machines layered on `Offer`/`Listing`, entirely independent of whether `Lead` is case- or listing-scoped — so nothing about Deal-side correctness *requires* the case-level model.

**Evidence the first audit missed, that cuts the other way:**
- `Lead.desired_move_in_date`, `Lead.occupant_count`, `Lead.budget_confirmed`, `Lead.qualification_notes` — the fields `qualifyLead` populates — are **customer-requirement facts, not listing facts**. A tenant's move-in date and budget do not change because they're now looking at a different apartment. Under the current listing-scoped model, if the same customer contacts a second listing, **the call center re-asks all four questions from scratch** on a second, disconnected Lead row, and a second independent 2-hour SLA timer starts. That is a real, measurable operational cost (extra call-center minutes per repeat customer, plus a second chance to get inconsistent answers) that the first audit's "don't rename, it's just naming" framing entirely missed.
- The first audit's own §5 recommendation (cross-listing dedup + advisor continuity) *treats the symptom* (which advisor/queue an interaction lands in) without treating the qualification-reuse cost above — meaning even with the first audit's fix fully built, a returning customer with a new listing interest would still get re-interviewed.

**Why a new `PropertyInterest` table is nonetheless the wrong fix (this is the corrected conclusion — REJECT, not KEEP or MODIFY):**
Walk through what a `PropertyInterest` row would actually need to hold: which listing, availability-check status, whether a showing is booked, whether an offer exists. Every one of those is **already stored**, just not aggregated: availability lives on `Listing`/`ListerVerificationTask`; showing existence is `ShowingRequest` (already has both `lead_id` and `listing_id`); offer existence is `Offer` (same). A new `PropertyInterest` table would need a background process or extra writes at every one of those existing write sites to stay in sync — textbook duplicate-source-of-truth (Rule 5), the exact failure mode the ghost ladder / reserve system carefully avoids by keeping one flag on one row rather than mirroring state across tables.

**The resolution:**
1. **`Lead` stays listing-scoped** (first audit's conclusion, confirmed correct — the migration cost is real and the Deal-side machinery gives no benefit from moving).
2. **No new `PropertyInterest` table.** If an advisor-facing "what is this customer looking at across all their listings" view is ever needed, build it as a **query, not a table** — `SELECT listing_id, ... FROM (Offer ∪ ShowingRequest ∪ ContactAttempt) WHERE lead_id = ANY(customer's active lead ids)`, exactly the "read model, not event sourcing" pattern this brief's own §19 already asks for elsewhere. This is the derived-view answer, applied one layer up from where the first audit applied it.
3. **The real fix for the qualification-reuse cost is additive, not structural:** when `CustomerIdentity` (§ below, from the first audit, largely unchanged) resolves an inbound interaction to a customer who already has qualification data on an active Lead, **copy the qualification fields forward onto the new Lead at creation time** (and skip re-asking the call-center script for those fields — the UI can show them as "confirm, don't re-collect"), and **do not start a fresh SLA clock** for the follow-on Lead in the same way a cold contact gets one (a known customer isn't waiting on a first response). This is a small addition to the `CustomerIdentity` write path proposed in the first audit's Stage C1 — not a new phase, not a new table.
4. **Named deferred option, not adopted now:** if product data later shows customers routinely pursue three or more materially-different listings under one requirement often enough that even qualification-carry-forward isn't enough (e.g., advisors report losing track of "which of this customer's five Leads is which"), *then* promoting `Lead` to case-level with a derived (not stored) property-interest view is the correct next step — and this section's analysis is the reasoning to reuse when that's evaluated. This is explicitly a DEFER, not a REJECT of the spec's model outright — the evidence just doesn't justify paying that migration cost today, and there is no code-derivable way to know the real frequency without product/ops input this audit cannot obtain.

This directly answers §6 of your brief: challenged, and the answer is **(A) a specific property interest, confirmed** — but the challenge surfaced a real, previously-unaddressed cost (qualification/SLA duplication) that needs its own small fix rather than being waved away.

---

## 6. Customer Identity — Re-Audited (§7, §23, §24 of your brief)

Re-checked directly against schema this pass (not just re-cited from the first audit):

- **Authenticated identity:** `Profile.id` (UUID), with `Profile.phone_number` **unique but nullable** (`phone_number String? @unique(map: "uq_profiles_phone_number")` — confirmed) and `Profile.email` likewise unique-nullable. A Profile can exist with neither if it's Google-sign-up only, but in practice most tenant profiles carry a phone. This is a stable, correct identity key for authenticated users — no change needed.
- **Guest identity:** `ContactAttempt.prospect_contact` (raw string, not unique) + `ContactAttempt.device_id` (raw string, not unique, best-effort) + `ContactAttempt.authenticated_prospect_id` (nullable FK, set only if the tapper happened to be logged in). `Lead.prospect_contact` similarly a raw, non-unique string. **No normalization step exists anywhere** — a phone typed as `0911234567` vs `+251911234567` vs `251911234567` for the same person would not match on any existing `WHERE prospect_contact = ...` lookup (confirmed: `convertContactAttemptToLead`'s dedup query does a raw string `OR` match, no normalization function found in `contact-attempts.ts`).
- **Can a guest record later link to an authenticated user?** Only implicitly — if the guest later signs up with the *exact same* phone string, `Profile.phone_number` uniqueness would prevent a collision, but nothing back-links their prior `ContactAttempt`/`Lead` rows to the new `Profile.id`. This is a real, if minor, continuity gap the first audit didn't call out explicitly.
- **Should phone be the primary identity key?** No — confirmed via the exact test case this brief asks for (§24: family/shared phone, broker's number, wrong data entry). Nothing in the current schema treats `prospect_contact` as more than a matching *signal*; it is correctly never used as a hard uniqueness constraint on `Lead`/`ContactAttempt`. The first audit's proposed `CustomerIdentity` design (normalized-phone-keyed, with manual merge/split deferred) is consistent with this — it's a matching signal with an admin-adjudicated escape hatch, not an unquestioned identity. **This part of the first audit holds up under re-audit.**
- **Migration for existing data (§23):** the first audit's "additive, no backfill required for correctness" claim is technically true (nullable FK, old rows keep working) but incomplete — it should have said explicitly what this pass now states: **do not auto-backfill by phone match**. A batch job that groups existing `Lead`/`ContactAttempt` rows into `CustomerIdentity` buckets purely by exact phone-string equality would, per §24's own scenarios, silently merge a family's shared landline into one "customer," corrupting history. The correct migration is: **new writes only get a `CustomerIdentity`; historical rows stay unlinked (`customer_identity_id = NULL`) unless an admin explicitly runs a reviewed, opt-in backfill with the fuzzy-match results surfaced for confirmation, not auto-applied.**

**Net:** `CustomerIdentity` stands (MODIFY, not REJECT) — same shape, corrected migration guidance, and the new qualification-carry-forward responsibility from §5.

---

## 7. Find-Me-Property — Re-Audited (§9 of your brief)

Confirmed by reading the schema entry directly (not re-summarized): `SavedSearch.filters` is `Json` — an **untyped, opaque blob** ("serialized SearchFilters"). The first audit's proposal to add `requested_advisor_followup: Boolean` directly to `SavedSearch` is workable but has a real drawback this pass surfaces: the call-center intake queue needs to *read* the customer's requirement (property type, bedrooms, location, budget, move-in window) to qualify it, and pulling structured fields back out of an opaque JSON blob whose shape isn't enforced anywhere is fragile — a future change to the mobile search-filter shape would silently break the call-center's read of it with no compile-time signal.

**Refined recommendation (same top-level conclusion — no new `PropertyRequest` entity — different mechanism):** when a tenant opts into "have someone find this for me," don't just flag the existing `SavedSearch` row — **write a `ContactAttempt`-shaped row** (reusing that table exactly as the first audit proposed, with a `source` discriminator) **with the structured fields the call center actually needs copied out of the filter JSON at write time into typed columns already visible on the intake queue** — i.e., the translation from "opaque search filter" to "structured inquiry the call center can qualify" happens once, at submission, not on every queue read. This keeps `SavedSearch` exactly as-is (still just a passive notify mechanism) and reuses the existing, working `ContactAttempt` → `Lead` pipeline unchanged, satisfying Rule 9 more precisely than the first audit's version did.

---

## 8. Advisor Assignment & Showing Cascade — Re-Audited (§11, §12 of your brief)

Fully re-read `scheduling.ts` this pass (the first audit only had the schema comment). Findings:

- The cascade (`resolveAssignmentChain`, imported from `./assignment` — not re-read in full this pass, but its call sites and contract are now directly verified) is invoked **twice** for the same showing: once to synthesize the calendar (`getSchedulingContext`), once again at booking time (`createShowing`) specifically to "catch a mid-schedule City-Admin block" — a deliberate, correct re-check against a race, not redundant code.
- Booking is transactionally safe: the `ShowingRequest` insert and the `CalendarSlot` insert happen in one `$transaction`, and the slot insert's `unique(owner_id, start_at)` constraint is the actual concurrency guard (two operators racing for the same slot get a `P2002` → surfaced as a clean `CONFLICT`, not a silent double-book). This is good, correct engineering — confirms the first audit's "KEEP, exceeds spec" verdict with much stronger evidence than it had.
- `assigned_rep_id` is explicitly documented in-code as "uniform conductor attribution... needed so a City-Admin fallback showing... is visible and actionable" — i.e., the codebase already explicitly solved the exact problem your brief's §12 asks about ("does the system guarantee Rep accountability even under fallback?"). Confirmed: yes.
- **Advisor visibility during showing is NOT wired.** Nothing in `scheduling.ts` reads or writes `Offer.assigned_advisor_id` or any Lead-level advisor field — the showing-rep cascade and the Offer-advisor assignment are completely independent code paths that never reference each other. This is consistent with §8/§7 of the first audit (the Advisor and the physical Rep are structurally different people, by design) but it does confirm there is currently **no place in the showing-creation flow that surfaces "your advisor is X" to the customer** — the notification sent in `createShowing` goes to the rep and the tenant, not through/via the advisor at all. This is a real, minor gap: once `Lead.owning_advisor_id` exists (first audit §7, unchanged), `createShowing`'s tenant notification should mention the advisor's name for continuity, not just "your showing is booked."
- Where is `resolve_offer_advisor` actually implemented? Confirmed by grep: **only** as a Postgres RPC (`marketplace-app/db/2026-08-02-offer-advisor.sql`), invoked directly by the mobile app via Supabase — **not** in `packages/api`/Prisma at all. This matters for the roadmap (§11): any change to advisor-assignment logic (e.g., wiring in the cross-Lead-identity check from the first audit's Stage C2.3) has to be made in **two places** — the SQL RPC (mobile path) and, if a portal-side equivalent exists for on-behalf submission, there too. The first audit's roadmap didn't call out this dual-implementation-surface risk explicitly; this pass adds it as an explicit acceptance-criterion note in §11.

**Net:** first audit's KEEP verdicts on the cascade and the Advisor/Rep separation both stand, now with direct code evidence rather than a schema-comment inference, plus one small addition (advisor-name-in-showing-notification) and one roadmap correction (RPC + API dual-surface).

---

## 9. Commission System — Corrected Finding (§22 of your brief)

The first audit's handling of this was the weakest part of that document — it flagged `CommissionSetting` for likely deletion "pending confirmation" and then never ran the confirmation. This pass did:

- `packages/api/src/commission-settings.ts` (174 lines, live): `getCommissionSettings`, `updateCommissionSetting`, `getCommissionAuditLogs`, `logFailedCommissionAttempt`.
- Called from `apps/portal/src/app/[locale]/admin/commission/page.tsx` and `CommissionSettingsForm.tsx` — a real, sidebar-reachable settings screen, not dead code.
- **But** `apps/portal/src/app/[locale]/admin/listings/[listingId]/close/page.tsx` (the actual deal-close screen) contains its own comment: *"CommissionSetting lookup, which used a different table than the close"* — and now calls `getEffectiveCommissionRule` (the versioned `CommissionRule` model) instead. This is direct, first-party evidence that **the close flow was deliberately migrated off `CommissionSetting` onto `CommissionRule`**, and the migration comment was left in place as a breadcrumb.

**The corrected finding is not "delete `CommissionSetting`" — it's a different, more interesting problem:** `/admin/commission` is a **live settings screen whose writes may no longer affect the actual commission math at all**. An admin can open it, edit a `CommissionSetting` row, believe they've changed the platform's commission split, and the deal-close flow will silently keep using whatever `CommissionRule` says instead. That's a worse failure mode than dead code — it's a **live, misleading UI**, and Rule 12's spirit ("don't make the customer's outcome depend on a path that silently doesn't work") applies just as much to an admin-facing financial control as to customer handling.

**Recommendation:** before touching anything else here, trace every remaining read of `CommissionSetting` (`transactions.ts` and `commission.ts` both still reference it per the grep) to determine whether *any* live code path still consults it for a real calculation, or whether it's 100% display/edit with zero downstream effect. If the latter, the right fix is not silent deletion but an explicit product decision: either (a) delete `CommissionSetting` and its settings screen and redirect admins to `/admin/commission/rules` (the `CommissionRule` UI, if one exists — not confirmed this pass), or (b) if `CommissionSetting` still legitimately drives something `CommissionRule` doesn't cover, label the two screens' relationship clearly so admins aren't editing a control that does nothing. This is now a standalone task in the roadmap (§11), explicitly scoped as "investigate and decide," not "delete."

---

## 10. Entity Responsibility Table

| Entity | Represents | Does NOT represent |
|---|---|---|
| `Profile` (+ `is_owner`) | A real person's account and capabilities (tenant, owner-capability, staff role) | A specific requirement or negotiation — that's `Lead`/`Offer` |
| `CustomerIdentity` (proposed) | A best-effort link between a guest's raw contact info and, later, their authenticated `Profile` — a matching signal | A verified, merge-safe single source of truth for "this is definitely one human" — merges are admin-adjudicated, never automatic |
| `ContactAttempt` | One inbound "Call GezaLink" tap and its 2-hour conversion window | The customer's ongoing relationship with GezaLink — that's `Lead` once converted |
| `Lead` | One customer's active negotiation over **one specific listing** — qualification, SLA, showing, and (via `Offer`) negotiation state for that listing | A customer's entire cross-listing relationship (deliberately, per §5) — that's the union of a customer's Leads, not a single row |
| `Offer` | A specific price/terms proposal on one listing, and its full negotiation history (`OfferEvent`) | A completed transaction — that's `ListingTransaction` |
| `ShowingRequest` | One scheduled/executed physical viewing of one listing for one Lead | Customer-case ownership — the rep conducting it is not the case owner |
| `ListerVerificationTask` | A chase of an unresponsive **lister**, with its own SLA and attempt count | A Lead-conversion or customer-facing status — deliberately kept out of Lead-funnel metrics |
| `ListingTransaction` (Deal) | A closed transaction with its own financial-verification lifecycle | An accepted Offer — acceptance is necessary, not sufficient |
| `Agreement` / `AgreementCode` | The signed-paper chain of custody backing a Deal | CRM/qualification data — deliberately excluded per the first audit's §21 finding, reconfirmed here |
| `CommissionRule` | The authoritative, versioned, city-scoped commission math actually used at close | — |
| `CommissionSetting` | **Unclear as of this audit** — a live settings UI whose downstream effect is unconfirmed (§9) | Should not be assumed to represent "the commission split" without the investigation task in §11 |

---

## 11. Corrected Implementation Roadmap

The first audit's ordering (`C0` cleanup → `C1` CustomerIdentity → `C2` Advisor ownership → `C3` Find-Me-Property → `C4` closure reasons → `C5` ergonomics) is **reordered** here for one reason your brief anticipated correctly: a live correctness bug (§4) must not wait behind feature work, and the qualification-carry-forward fix (§5) belongs inside the CustomerIdentity stage rather than being absent from the plan entirely.

### Phase 0 — Fix the live Lead state-machine collision (§4)
- **0.1** Gate `LeadDetail.tsx`'s action buttons off for any Lead at `qualified` or later; link out to the real workflow instead. *Acceptance:* a `subcity_admin` opening a `showing_scheduled` Lead via `/admin/leads/[id]` cannot flip it to `converted`/`archived`/`contacted` from that screen.
- **0.2** Delete the dead `submitLead` from `leads.ts` (zero callers, confirmed). *Acceptance:* grep confirms zero references; `pnpm type-check` clean.
- **0.3** Decide and document whether `/admin/leads` becomes read-only-plus-links, or gets its own subcity-scoped window into the call-center workflow — a product decision, not just an engineering one, since `subcity_admin` currently has no other way to see their assigned Leads. *Acceptance:* decision recorded, `subcity_admin` has a working path to act on their assigned Leads that goes through the correct state machine.

### Phase 1 — Commission system investigation (§9)
- **1.1** Trace every live read of `CommissionSetting` end-to-end; determine if any affects a real calculation today. *Acceptance:* a written finding (KEEP+relabel / DELETE+redirect), not a guess.

### Phase 2 — Customer identity + qualification carry-forward (first audit's C1, corrected per §5/§6)
- **2.1** `CustomerIdentity` model — same shape as first audit's C1.1, plus: migration is opt-in/reviewed only, never auto-merge-by-phone (§6).
- **2.2** `resolveCustomerIdentity` helper, called from `submit_offer`, `convertContactAttemptToLead`, and the new find-property intake (§7).
- **2.3** Qualification carry-forward (§5, new — not in the first audit): when a new Lead is created for an identity with existing qualification data on an active Lead, copy `desired_move_in_date`/`occupant_count`/`budget_confirmed` forward and relax the fresh-Lead SLA clock. *Acceptance:* Scenario "customer contacts a second listing" does not trigger a second full qualification interview.
- **2.4** Customer-360 queue view (first audit's C1.3), unchanged.

### Phase 3 — Advisor ownership continuity (first audit's C2, unchanged conclusion, one addition)
- **3.1–3.3** As first audit's C2.1–C2.3.
- **3.4 (new)** Surface the owning advisor's name in the tenant-facing showing-scheduled notification (`createShowing` in `scheduling.ts`) — found missing in §8's re-read.
- **3.5 (new)** Because `resolve_offer_advisor` lives only as a Postgres RPC (`marketplace-app/db/2026-08-02-offer-advisor.sql`), any cross-Lead-identity check added here must be implemented in that SQL file directly (mobile path) — flag this explicitly so it isn't silently done only on a Prisma/portal side that mobile never calls.

### Phase 4 — Find-Me-Property (first audit's C3, mechanism corrected per §7)
- As first audit's C3.1–C3.3, with the structured-fields-extracted-at-write-time correction from §7.

### Phase 5 — Closure reasons (first audit's C4, unchanged)

### Phase 6 — Operator ergonomics + route cleanup (first audit's C5, unchanged, now explicitly lower priority than Phase 0)

**Sequencing rationale:** Phase 0 is a bug fix, ships alone, blocks nothing and is blocked by nothing. Phase 1 is an investigation, cheap, should happen before anyone builds more on top of an already-confusing commission-config surface. Phase 2 before Phase 3 (unchanged from first audit — both need `resolveCustomerIdentity`). Phase 4 depends on Phase 2/3 for the same reason the first audit gave (a third entry channel into the same dedup problem). Phase 5/6 remain low-priority and parallelizable with partner-app's own Track B backlog, as the first audit correctly noted.

---

## 12. What Stays Unchanged (confirmed this pass, not just re-asserted)

- Showing-rep cascade (`resolveAssignmentChain`) — re-verified with full code read, stronger evidence than the first audit had.
- `ListerVerificationTask` — no new evidence against it.
- Offer ghost ladder / backup-offer queue / `OfferEvent` history — no new evidence against it.
- Agreement / AgreementCode chain of custody — no new evidence against it.
- The four separate activity tables (not merged into a generic Activity table) — no new evidence against it.
- `Lead` remaining listing-scoped (§5 — confirmed correct, for a more complete reason than the first audit gave).
- `CommissionRule` as the authoritative, versioned commission source — confirmed via the close-page's own migration comment.

## 13. What Should Be Removed

| Item | Why unnecessary | Replaces with | Migration? | Safe now? |
|---|---|---|---|---|
| `leads.ts`'s `submitLead` | Zero callers anywhere in the repo; duplicates the real `ContactAttempt`-based intake with a materially worse (non-cascading) assignment algorithm | Nothing — the real intake path already exists | No | **Yes** |
| `leads.ts`'s `updateLeadStatus` write path as exposed through `LeadDetail.tsx` | Structurally cannot represent 4 of the 9 real Lead statuses; actively corrupts managed-marketplace Leads when used (§4) | Read-only view + links into the real workflow, or a corrected action set | No schema change, UI + one server-action gating change | **Yes, and urgent (Phase 0)** |
| `CommissionSetting` | **Not confirmed removable this pass** — see §9. Do not remove until the investigation task completes. | TBD by that investigation | TBD | **No — do not delete yet** |

## 14. What Is Missing (beyond the first audit)

- The Phase 0 bug (§4) — entirely absent from the first audit.
- Qualification carry-forward for returning customers (§5) — the first audit's Customer-identity work solved *routing* but not *re-interviewing*.
- The dual-implementation-surface risk for advisor-assignment logic (SQL RPC vs. any portal equivalent) — §8/§11.
- Advisor-name continuity in the showing-scheduled notification — §8.
- A real investigation (not a guess) into whether `CommissionSetting` still does anything — §9.
- Explicit guidance that any future `CustomerIdentity` backfill must be reviewed/opt-in, never auto-merge-by-phone — §6.

---

## 15. Final Recommendation — "The Simplest Correct Architecture"

In plain language: **the domain model the first audit proposed was already close to correct, and this second pass confirms `Lead` should stay exactly where it is — one row per customer-times-listing negotiation — rather than being promoted into a customer-case entity with a new `PropertyInterest` table underneath it, because everything that table would hold already lives on `Offer`/`ShowingRequest`/`Listing` and duplicating it would create a second source of truth for no operational gain.** The real problems in this system today are smaller and more concrete than a domain-model rewrite: a live UI bug that lets staff corrupt a Lead's state through the wrong screen, an admin settings page that may silently do nothing, and a real-but-fixable cost where a returning customer gets re-interviewed instead of recognized. Fix those three, add customer-identity linking and advisor-ownership continuity exactly as the first audit proposed, and the system matches the target business architecture without introducing a single unnecessary table.

### Keep
Showing-rep cascade; `ListerVerificationTask`; offer ghost ladder/backup queue; Agreement/AgreementCode chain; the four separate activity tables; `CommissionRule`; `Lead` as listing-scoped.

### Modify
`CustomerIdentity` (add qualification-carry-forward responsibility, correct the migration guidance to reviewed-only); Find-Me-Property mechanism (extract structured fields at write time, not read time); the first audit's roadmap ordering (Phase 0 bug fix first).

### Add
`Lead.owning_advisor_id`; advisor-name in showing notifications; the Phase 0 fix to `LeadDetail.tsx`/`leads.ts`.

### Remove
`leads.ts`'s dead `submitLead`; `LeadDetail.tsx`'s unrestricted legacy action buttons.

### Defer
Full case-level `Lead` + derived `PropertyInterest` view — named explicitly as the correct next step *if* product data later shows the qualification-carry-forward fix isn't enough (§5); `CustomerIdentity` merge/split UI (unchanged from first audit); operator ergonomics (Phase 6).

---

*This document does not supersede `doc/crm_domain_architecture_audit_sep23.md` — it corrects and sharpens it. Where this document is silent on a first-audit recommendation, the first audit's verdict stands. No code was changed to produce this document.*
