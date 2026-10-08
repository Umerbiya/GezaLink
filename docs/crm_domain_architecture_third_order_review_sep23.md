> **SUPERSEDED (2026-10-08).** This document describes the system *before* the brokerage workflow rewrite (leads, contact attempts, call-center roles, per-listing ownership). It is kept as history and is no longer accurate.
> The current model is in [`docs/architecture/workflow.md`](architecture/workflow.md); how the rewrite was carried out is in `docs/new/implementation_plan/`.

# GezaLink Third-Order Architecture Review

**Date:** 2026-09-23 (same day as the first and second audits)
**Subject:** independently re-verify the Second-Order Audit (`doc/crm_domain_architecture_second_order_audit_sep23.md`) against the actual repository — not re-assert it, not reject it on vibes.
**Method:** every claim below was checked this pass by reading the named file or running a repo-wide grep, not by re-citing the second-order audit's prose. New evidence is marked **[NEW]**; re-confirmed evidence is marked **[CONFIRMED]**; a corrected claim is marked **[CORRECTED]**. No schema, migration, API, or frontend code was changed to produce this document.

---

## 0. Addendum (2026-09-23, later same day) — Advisor Becomes a Separate Role

**Decision:** in a follow-up conversation after this review, Advisor was decided to become a **new, distinct `UserRole`** (`advisor`) — not a permanent capability of `call_center_agent` as §9 of this document originally described — **subcity-scoped** (one `SubCity` per advisor, mirroring `SubCityAdminProfile.assigned_sub_city_id`), **created and managed by both `city_admin` (city-wide) and `subcity_admin` (own subcity only)**. The full implementation plan — schema, RBAC, resolver rewrite, admin UI, sequencing, and open decisions — lives in `docs/advisor-role-implementation-plan.md`. This addendum records what that decision changes in this document, and just as importantly, what it does **not** change.

**Unaffected — already-shipped Phase 0/1 work stays correct as-is:**
- **Phase 0b** (`submit_offer_on_behalf` calling `resolve_offer_advisor`, §3 Finding #2, shipped in `963a1f4`) required **no rework**. The bug fixed was "the call site never calls the resolver at all" — that call site is unchanged by the role split; only the resolver's *internal candidate-pool query* changes (from `role = 'call_center_agent'` + `CallCenterAssignment` city-match to `role = 'advisor'` + `AdvisorProfile.assigned_sub_city_id`, per the plan's §4). `submit_offer` and `submit_offer_on_behalf` keep calling `resolve_offer_advisor(p_listing_id)` exactly as before.
- **Phase 1** (`CommissionSetting` delete+redirect, shipped) is unrelated to the Advisor concept entirely — no impact.
- **Phase 0a** (Lead state-machine guard) and **Phase 0c** (`revalidatePath` sweep) are unrelated to Advisor — no impact.

**Changed going forward:**
- §9's "Advisor (offer-negotiation owner) = ... `call_center_agent` in the listing's city" characterization is the **pre-decision baseline** — verified accurate against the code at review time, but now **superseded** by the plan doc for anything prescriptive.
- Original **Phase 3** ("Advisor ownership continuity" — `Lead.owning_advisor_id` + advisor-name notification, §17) now has a **prerequisite phase**: the role split itself must land first (schema → staff management → admin UI → resolver cutover, per the plan doc's §9) before `Lead.owning_advisor_id` is added, since that field's FK target is now unambiguously an `advisor`-role `Profile`, not "whichever `call_center_agent` happened to be assigned." §17 below is amended to split Phase 3 into 3a/3b accordingly.
- §12 (Features to MODIFY), §16 (Migration Plan), §18 (diagram), §20 (Final Decision), and §21 (Implementation Status) are amended below to carry this forward.

This document is not rewritten wholesale — per its own footer, it doesn't supersede prior audits either; this addendum is the same kind of layered correction applied to itself, one revision later.

---

## 1. Executive Verdict

**Is the Second-Order Audit correct overall? Yes, on every claim it made.** Every specific, checkable assertion in it — the dual Lead state-machine bug, the CommissionSetting mischaracterization in the first audit, the showing-cascade re-verification, the SavedSearch JSON-blob shape, the `resolve_offer_advisor` RPC location, the dead `submitLead` — reproduced exactly under independent re-reading this pass. It did not fabricate or overstate anything found.

**What it got right:** the headline finding (two live, conflicting Lead state machines) is real, current, and unpatched as of this review. The central architecture call (`Lead` stays listing-scoped; reject a stored `PropertyInterest` table; fix qualification-reuse additively) is the correct answer and for the right reasons. The `CommissionSetting` correction (live UI, not dead code) is accurate.

**What it got wrong:** nothing factually wrong was found. Its only weakness is *incompleteness*, not error — it stopped investigating in a few places right where the evidence was about to become decisive, and it didn't widen the aperture on two systemic issues (see below) that are much bigger than it scoped them.

**What remains uncertain:** whether `CommissionSetting` should be deleted outright or relabeled — this review resolves the *investigation* the second-order audit asked for (see §9), but the final product decision (delete vs. keep-as-legacy-with-a-warning-label) is still a call for a human, not code archaeology.

**What this pass adds that neither prior document has:**
1. The stale-`revalidatePath('/dashboard/...')` bug both prior audits treated as a two-file, low-priority cosmetic issue is actually **99 occurrences across 25 files in `packages/api/src`**, and `/dashboard` does not exist anywhere in the current portal route tree (confirmed — only `/admin/*` exists). This is not cosmetic; it's a systemic cache-staleness bug touching nearly every admin mutation in the system. **[NEW — promoted to Critical, §3]**
2. A second, previously unflagged instance of the dual-Lead-system bug's blast radius: `leads.ts`'s own `updateLeadStatus` has **no valid-transition check at all**, while the managed pipeline's `qualifyLead` **does** enforce a whitelist of valid current-statuses before transitioning — direct, comparable code evidence that one write path is disciplined and the other isn't, strengthening the case that this is a real asymmetry bug, not a hypothetical one. **[NEW, §2]**
3. A concrete, previously undiscovered advisor-assignment gap: `submit_offer_on_behalf` (the RPC the call center uses to create an offer for a tenant who can't/won't submit one in-app after a showing) never calls `resolve_offer_advisor` and never sets `assigned_advisor_id` — so a call-center-created offer is **permanently invisible to the advisor queue for every role**, including `super_admin`. **[NEW — Critical, §3, §9]**
4. Same-listing and cross-workflow dedup (Contact ↔ Contact, Contact ↔ Offer) is **already correctly implemented** in `convertContactAttemptToLead` and `getContactAttemptDetail`'s `live_offer` check — something neither prior audit credited explicitly. This sharpens exactly what `CustomerIdentity` is *for*: cross-*listing* continuity only, since same-listing dedup is a solved problem. **[NEW, §7]**
5. `CommissionSetting`'s "investigate" task (Second-Order Audit Phase 1) is **resolved, not just scoped**, by this pass: the one function that consumes `CommissionSetting`-shaped data (`computeCommissionSplit`) has zero callers anywhere in the repo. The close flow (`transactions.ts`) exclusively uses `getEffectiveCommissionRule`. **[NEW, §9]**

**Final architectural direction:** unchanged from the second-order audit's conclusion — `Lead` stays listing-scoped, no `PropertyInterest` table, `CustomerIdentity` as an additive matching layer, qualification carry-forward as the fix for repeat-customer cost. This review adds two new Phase-0-tier bug fixes (systemic revalidatePath, on-behalf-offer advisor gap) ahead of everything else, and turns one "investigate" into a "decide."

---

## 2. Audit-of-the-Audit Decision Matrix

| # | Second-Order Audit claim | Code evidence this pass | Decision | Why | Better alternative | Priority |
|---|---|---|---|---|---|---|
| 1 | Two live, conflicting Lead state machines exist and are dangerous | Read `leads.ts`, `LeadDetail.tsx`, `lead-meta.tsx`, `Sidebar.tsx`, `contact-attempts.ts`, `scheduling.ts`, `availability.ts` in full. Confirmed exactly as described: `updateLeadStatus`'s 5-value union excludes the 4 managed-marketplace statuses; `LeadDetail.tsx`'s Convert/Archive/Contacted buttons are enabled at `qualified`/`showing_scheduled`/`negotiating`; `subcity_admin` has no sidebar route to `/admin/call-center`. **New evidence found:** `qualifyLead` (the managed pipeline's own write) enforces `['new','unlocked','contacted','qualified'].includes(lead.status)` before transitioning — `updateLeadStatus` performs **no** such check against `lead.status` at all before writing any of its 5 values. | **KEEP** | Confirmed correct and, if anything, understated — the legacy path isn't just "missing a few status values," it's the only Lead-mutating function in the codebase with zero transition validation. | — | **Critical** |
| 2 | `subcity_admin` is structurally funneled into the broken legacy screen | `Sidebar.tsx`: `/admin/call-center*` routes are `allowedRoles: ['super_admin','call_center_agent']` only; `/admin/leads` includes `subcity_admin`. `middleware.ts` `ROUTE_RULES`: `/admin/call-center` is `[super_admin, call_center_agent]`; `/admin/leads` has no specific rule and falls to the catch-all `{prefix:'/admin', allowed: ALL_STAFF}`. | **KEEP, with a correction** | The RBAC gate is *even looser* than the second-order audit implied — the middleware-level catch-all technically lets `city_finance` load `/admin/leads` too, not just the four roles the sidebar shows. In practice this is defused: `getLeads`'s own role switch returns `UNAUTHORIZED` for any role not in `{subcity_admin, city_admin, call_center_agent, super_admin}`, so `city_finance` sees an empty/error state, not real data. Not a live leak, but worth noting the middleware's admin catch-all is broad by design (documented in its own header comment) and the real access control for this screen lives entirely in the server action, not the route. | None needed — server-action-level gating is doing the real work correctly here. | Low (informational) |
| 3 | Recommended fix: gate `LeadDetail.tsx`'s buttons at `qualified`+, delete dead `submitLead`, decide `/admin/leads`'s fate | Re-read the proposed fix against the actual button code. Sound: `isNew`/`isConverted`/`isArchived` are the only gates today; adding a `pipelineIndex(lead.status) >= PIPELINE_INDEX.qualified` check (already computed in `lead-meta.tsx` for the stepper!) is a one-line-per-button fix, not a redesign. | **KEEP** | The exact helper needed (`pipelineIndex`) already exists in `lead-meta.tsx` and is already imported into `LeadDetail.tsx` — the fix is smaller than the second-order audit even implied. | — | Critical |
| 4 | `CommissionSetting`: correct to reject "delete, pending confirmation," reframe as "investigate" | Traced every remaining reference. `commission.ts`'s `computeCommissionSplit` (the only function shaped to consume `CommissionSetting` fields) — **grep confirms zero callers anywhere in the repo.** `transactions.ts` (the real close flow) imports and calls only `getEffectiveCommissionRule` from `commission-rules.ts`. The `CommissionSetting` references in `commission.ts`/`commission-rules.ts`/`transactions.ts` are now **all in comments**, not code. | **MODIFY — upgrade from INVESTIGATE to DECIDE** | The second-order audit correctly refused to guess, but the investigation it asked for (§9, Phase 1) is now complete and decisive: `CommissionSetting` reads/writes are 100% confined to its own settings screen, with zero downstream calculation effect. This is no longer "unclear as of this audit" (as its own Entity Responsibility Table said) — it's confirmed functionally inert outside its own UI. | See §9 for the two remaining options (delete+redirect vs. relabel) — this is now a product decision, not an engineering unknown. | High |
| 5 | Showing-rep cascade re-verified via full `scheduling.ts` read — KEEP, exceeds spec | Independently re-read `scheduling.ts` and `assignment.ts` in full this pass. `resolveAssignmentChain`'s skip-tracking, `isFallback`/`fallbackReason` chip data, the dual re-resolution (schedule-context time + booking time), and the `unique(owner_id, start_at)` race guard all check out exactly as described. | **KEEP** | Fully reproduced, no gaps found. | — | — |
| 6 | Advisor visibility gap: `createShowing`'s notification never mentions the advisor | Confirmed: `createShowing`'s tenant/rep notifications (`showing_scheduled_rep`, `showing_scheduled_tenant`) reference `listing_title`/`when`/`code`/`tenant_name` only — no advisor name or ID anywhere in the `vars` object or template selection. | **KEEP** | Correct as stated. | — | Low |
| 7 | Dual-implementation-surface risk: `resolve_offer_advisor` lives only in SQL, so a portal-side equivalent risks diverging | Read `offers.ts`'s `submitOfferOnBehalf`/`respondToOfferOnBehalf` in full. **Both call into Supabase RPCs** (`submit_offer_on_behalf`, `respond_offer_on_behalf`), not a parallel Prisma/TypeScript implementation. Portal does **not** duplicate the assignment algorithm. | **REJECT the framing, ADD the real finding** | The second-order audit's risk ("mobile and portal might implement different assignment algorithms") doesn't materialize — portal correctly defers to the same Postgres layer for every offer-mutating action. But tracing what `submit_offer_on_behalf` actually *does* (§9 in the SQL file) surfaced a different, more concrete bug: it never calls `resolve_offer_advisor` at all, so an on-behalf-created offer gets no advisor, ever. | See §9 below — this needs a one-line SQL fix (call `resolve_offer_advisor` and set `assigned_advisor_id` in `submit_offer_on_behalf`, same as `submit_offer` already does), not an architecture change. | **Critical** |
| 8 | `ListerVerificationTask`: keep, no new evidence against it | Schema re-read this pass (`trigger`, `status`, `offer_id`/`lead_id` provenance, `sla_due_at`, `attempt_count`, `outcome`, `resolution_note`, `resolved_by_id`/`resolved_at`). This is a materially richer lifecycle than a boolean flag could hold — SLA math and attempt counting need dedicated columns, not a single timestamp. | **KEEP** | Confirmed independently from the schema; the Sep-22 audit's "replace with a boolean" suggestion could not represent `attempt_count`/`sla_due_at`/`outcome` without becoming a second ad-hoc table anyway. | — | — |
| 9 | Find-Me-Property: `SavedSearch.filters` is untyped JSON; extract structured fields at write time, don't overload the JSON | Schema re-read: `SavedSearch { filters Json, last_notified_at, ... }` — confirmed no structured columns exist. `ContactAttempt` and `Lead` both already carry a typed `LeadSource` enum discriminator (`contact` | `offer`) for the "which entry channel produced this" question — the exact `source`/`channel` pattern principle #3/#28 of this brief asks for already exists in the codebase for the two channels that exist today. | **KEEP, with a concrete mechanism** | The second-order audit's refined recommendation (write a `ContactAttempt`-shaped row with structured fields extracted at submission time) is the right shape, and it now has a precedent to follow: extend `LeadSource` with a third value (e.g. `find_me`) rather than inventing a parallel discriminator, keeping one enum as the single source-of-truth for "how did this Lead originate." | — | Medium (Phase 4, unchanged sequencing) |
| 10 | Qualification-reuse cost is real; carry qualification forward instead of re-interviewing | Confirmed the qualification fields (`desired_move_in_date`, `occupant_count`, `budget_confirmed`, `qualification_notes`) are customer-level facts written once by `qualifyLead`, with no forward-carry mechanism found anywhere. Also confirmed (new, §7): same-listing re-contact is *already* deduplicated by `convertContactAttemptToLead`, so the re-qualification cost specifically only bites on a **second, different listing** — narrower than "any repeat interaction," which sharpens the business case slightly but doesn't change the conclusion. | **KEEP, scope corrected** | The fix targets a real but narrower problem than "returning customer" broadly — it's specifically "returning customer, new listing." Worth stating precisely so Phase 2's acceptance criteria are testable. | — | Medium (Phase 2, unchanged sequencing) |
| 11 | `CustomerIdentity`, migration guidance (opt-in/reviewed backfill, never auto-merge-by-phone) | Re-confirmed `Profile.phone_number` is unique-nullable, `ContactAttempt.prospect_contact`/`Lead.prospect_contact` are raw non-unique strings, no normalization function exists anywhere in `contact-attempts.ts`. | **KEEP** | Nothing found this pass contradicts this; the caution against auto-merge-by-phone is well-supported by the total absence of any existing normalization/dedup-by-phone code to build on top of. | — | — |
| 12 | `PropertyInterest` as a stored table — REJECT | Confirmed `ShowingRequest` and `Offer` both carry `lead_id` + `listing_id` directly; `ListerVerificationTask` carries `listing_id` + optional `lead_id`. A `PropertyInterest` row would need a write at every one of these existing write sites to stay in sync. | **KEEP** | Directly re-derivable from the schema; no new evidence changes this. | Build the "what is this customer looking at" view as a `UNION`-style read query if/when needed (as proposed), not a table. | — |
| 13 | Route cleanup / call-center hub consolidation — low priority, resequenced behind Phase 0 | Not re-derived from scratch; the Sep-22 audit's characterization of 4 fragmented routes was not re-verified line-by-line this pass, but `Sidebar.tsx` confirms all 4 routes (`call-center`, `offers`, `ghost`, `lister-verification`) still exist as separate top-level nav entries today. | **KEEP** | Still valid, still not urgent relative to the bug-class findings above. | — | Low |
| 14 | Consolidating 4 activity tables into one — rejected, first audit's rejection stands | Not re-derived this pass. | **KEEP REJECTED** | No new evidence surfaced that changes this. | — | — |

---

## 3. Critical Bugs (confirmed from code this pass, ranked)

### Critical

1. **Dual Lead state machine — `updateLeadStatus` can corrupt a managed-marketplace Lead.** `packages/api/src/leads.ts:202` performs zero validation of `lead.status` before writing any of `unlocked|contacted|converted|archived`. Confirmed reachable today by `subcity_admin` (and any staff role that opens `/admin/leads/[id]` directly, since the middleware-level gate is the broad `/admin` catch-all — see Matrix row 2) via `LeadDetail.tsx`'s always-enabled-past-`isNew` buttons. Contrast: `qualifyLead` (`contact-attempts.ts:390`) enforces `['new','unlocked','contacted','qualified'].includes(lead.status)` before writing — proving the codebase already knows how to guard a transition, just not here.
2. **On-behalf-created offers get no advisor, ever.** `submit_offer_on_behalf` (`marketplace-app/db/2026-08-20-submit-offer-on-behalf.sql`) — called by portal's `submitOfferOnBehalf` (`offers.ts:662`) — never calls `resolve_offer_advisor` and never writes `assigned_advisor_id`. `getAdvisorOfferQueue` (`offers.ts:244`) filters strictly on `assigned_advisor_id` (`{not: null}` for `super_admin`, `= actor.id` for `call_center_agent`); no cron or trigger backfills the column. Result: an offer created via the exact path `offers.ts`'s own comment describes as "the fallback when a showing completes with no offer and the tenant can't/won't submit one in-app" — i.e. a live, first-class, intended workflow — never appears in the advisor SLA/priority queue for anyone. It can still be responded to via `respondToOfferOnBehalf`, but nothing surfaces it as needing attention.
3. **Systemic stale `revalidatePath('/dashboard/...')` calls — 99 occurrences, 25 files, repo-wide.** Confirmed no `/dashboard` route exists anywhere under `apps/portal/src/app` (the entire admin surface is `/admin/*`). Every one of these calls is a silent no-op in current Next.js — the mutation succeeds, but the cached page the operator is looking at doesn't refresh until a hard reload or natural expiry. Both prior audits scoped this as "fix the 2 files the Sep-22 audit found in call-center." The actual footprint: `account.ts`, `availability.ts`, `brokers.ts`, `boost.ts`, `company-payment-accounts.ts`, `commission-rules.ts`, `disputes.ts`, `commission-settings.ts`, `contact-attempts.ts`, `geography.ts`, `finance.ts`, `leases.ts`, `leads.ts`, `broker-applications.ts`, `listings.ts`, `notifications.ts`, `role-assignment.ts`, `subcity-profile.ts`, `scheduling.ts`, `payouts.ts`, `subcity-field.ts`, `showings.ts`, `users.ts`, `transactions.ts`, `verifications.ts`. This affects nearly every admin write path in the system, not just call-center.

### High

4. **`CommissionSetting`'s settings screen may be editing a control with zero downstream effect.** Now confirmed (not just suspected): `computeCommissionSplit`, the only function shaped to consume `CommissionSetting` data, has no callers anywhere in the repo. `/admin/commission` lets a `super_admin` edit `CommissionSetting` rows believing they're changing the platform commission split; the actual close-time math (`transactions.ts`) exclusively resolves through `getEffectiveCommissionRule` → `CommissionRule`. This is a live, misleading admin financial control.

### Medium

5. **`LeadDetail.tsx`'s "Convert" action has no linkage requirement.** Independent of the state-machine bug above: even restricting `Convert`/`Archive` to pre-`qualified` Leads (the proposed Phase 0 fix) doesn't address that `updateLeadStatus('converted')` writes a terminal "won" status with no requirement that a `ListingTransaction`/`Agreement` exists. For a pre-qualified Lead this is lower-stakes (nothing else is riding on it yet), but worth naming as residual risk after Phase 0 ships.

### Low

6. Route fragmentation (4 separate call-center top-level routes) — unchanged from both prior audits, still real, still low-urgency.

---

## 4. Domain Model Decision

- **Should `Lead` remain listing-scoped?** Yes — confirmed independently. `Offer.listing_id`, `ShowingRequest.listing_id`, and `ListerVerificationTask.listing_id` are all direct required FKs feeding off `Lead.listing_id`; every consumer of "which listing is this Lead about" (the scheduling cascade, the qualification screen, the funnel/report layer) assumes exactly one. The migration surface to promote `Lead` to case-level would touch dozens of call sites for no Deal-side benefit — the reserve/ghost-ladder machinery is entirely `Offer`/`Listing`-scoped already and doesn't care whether `Lead` is case- or listing-scoped.
- **Should `CustomerIdentity` exist?** Yes, as an additive matching layer — confirmed no existing mechanism links a guest's `ContactAttempt`/`Lead` rows to their later authenticated `Profile`, and confirmed same-listing dedup is already solved elsewhere (`convertContactAttemptToLead`), which means `CustomerIdentity`'s actual job is narrower and clearer than either prior audit stated: **cross-listing continuity for a known identity, not general dedup.**
- **Should `PropertyInterest` exist?** No — confirmed every field it would hold is already live on `Offer`/`ShowingRequest`/`ListerVerificationTask`, each already carrying both `lead_id` and `listing_id`. A stored table would be a synchronized mirror, not a new fact.
- **Should a Case/Requirement entity exist?** Not now — deferred, as the second-order audit concluded, pending product evidence that qualification-carry-forward isn't enough. Nothing in this pass's code reading surfaces new evidence either way; this remains a product-data question, not a code question.
- **Where should qualification live?** On `Lead`, as today, with the *carry-forward* behavior implemented at Lead-creation time (read the identity's most recent qualified Lead, copy `desired_move_in_date`/`occupant_count`/`budget_confirmed` forward, timestamp/attribute the copy so it's visibly "confirm, don't re-collect" rather than a silent guess) — not a separate reusable "current requirement" object on `CustomerIdentity` itself, which would create a second place qualification data can live and drift from the Lead it's supposedly informing.

---

## 5. State Machines

### Lead (authoritative — as it exists today, not aspirational)

| State | Reachable from | Actor / trigger | Enforced server-side? |
|---|---|---|---|
| `new` | (creation) | `convertContactAttemptToLead` | — |
| `unlocked` | `new` | `updateLeadStatus` (legacy) | **No** — no prior-state check |
| `contacted` | `new`, `unlocked` | `updateLeadStatus` (legacy) | **No** |
| `qualified` | `new`, `unlocked`, `contacted`, `qualified` (re-qualify) | `qualifyLead` | **Yes** — whitelist check |
| `availability_confirmed` | `qualified`, `availability_confirmed` | `markAvailabilityConfirmed` | Yes (`status !== 'qualified' && status !== 'availability_confirmed'` guard) |
| `showing_scheduled` | `availability_confirmed` | `createShowing` | Yes (`status !== 'availability_confirmed'` guard) |
| `negotiating` | *(not found this pass — likely set alongside/after an Offer reaching a negotiating state; not traced further, out of scope for this review's file list)* | — | Not verified this pass |
| `converted` | **any state** via legacy path; presumably `negotiating` via the real close flow | `updateLeadStatus` (legacy, unguarded) **or** the deal-close flow | **No** via legacy path — this is the bug |
| `archived` | **any state** via legacy path; `markAvailabilityUnavailable` for the real "property unavailable" path | `updateLeadStatus` (legacy, unguarded) **or** `markAvailabilityUnavailable` | **No** via legacy path |

**This table itself is the clearest evidence for Finding #1 in §3**: every managed-pipeline write function enforces a specific prior-state whitelist; the legacy `updateLeadStatus` enforces none, for exactly the two terminal, hardest-to-undo transitions (`converted`, `archived`).

### Showing (`ShowingRequest`) — confirmed via `scheduling.ts`

`scheduled` → (rep starts) → `in_progress` → `completed`, or `scheduled` → `cancelled` (via `swapLeadProperty`'s property-swap path). Reschedule (`rescheduleShowing`) is explicitly gated to `status === 'scheduled' && !code_verified_at` — once a rep starts a showing, the call center can no longer move it. Race-guarded via `unique(owner_id, start_at)` on `CalendarSlot`.

### Offer — not re-derived from scratch this pass (second-order audit's characterization taken as read: `awaiting_owner`/`awaiting_tenant` ⇄ negotiation, `accepted`, `ghost` at 48h idle, `expired` after 3 attempts/5 days, `backup_queued_at` suspension). New evidence added: an offer created via `submit_offer_on_behalf` starts with `assigned_advisor_id = NULL` and stays that way — a state the advisor queue's own query cannot represent as "needs attention."

### Deal / Agreement — not re-derived this pass; no evidence found that contradicts either prior audit's KEEP verdict.

---

## 6. Source-of-Truth Matrix

| Concept | Authoritative Entity | Why |
|---|---|---|
| Customer identity (authenticated) | `Profile.id` | Stable UUID; `phone_number`/`email` unique-nullable, correctly never a hard identity constraint |
| Customer identity (guest, cross-listing) | **None today** — proposed: `CustomerIdentity` (additive) | No existing mechanism links a guest's pre-signup activity to their later `Profile` |
| Phone (as a signal, not identity) | `Profile.phone_number` (authenticated) / raw `prospect_contact` string (guest) | Correctly never unique-constrained on `Lead`/`ContactAttempt` — used only as a match signal in `OR` lookups |
| Qualification | `Lead.desired_move_in_date` / `occupant_count` / `budget_confirmed` / `qualification_notes`, written by `qualifyLead` | One Lead, one qualification snapshot — correct, but currently not reused across a customer's other Leads |
| Lead lifecycle | `Lead.status`, written by **two independent, unequally-enforced paths** (`leads.ts` legacy, `contact-attempts.ts`/`availability.ts`/`scheduling.ts` managed) | **This is the core defect** — should be one enforced state machine, not two |
| Listing availability | `Listing.status` | Confirmed set by `markAvailabilityUnavailable`/`availability.ts`, single writer for this purpose |
| Showing | `ShowingRequest.status` + `CalendarSlot` (race guard) | Confirmed transactionally consistent, single writer (`scheduling.ts`) |
| Offer | `Offer.status` + `OfferEvent` history | Not re-derived this pass; second-order audit's KEEP taken as read |
| Deal | `ListingTransaction` | Not re-derived this pass |
| Agreement | `Agreement` / `AgreementCode` | Not re-derived this pass |
| Commission (actually used) | `CommissionRule`, resolved via `getEffectiveCommissionRule` | Confirmed: exclusive source for `transactions.ts`'s close-time freeze |
| Commission (legacy, disconnected) | `CommissionSetting` | Confirmed: live read/write via its own settings screen only; zero downstream calculation callers |
| Advisor ownership | `Offer.assigned_advisor_id`, resolved via `resolve_offer_advisor` (SQL RPC) — **but only for the tenant-initiated `submit_offer` path** | On-behalf-created offers bypass this entirely (§3, Finding #2) |
| Showing Rep | `ShowingRequest.assigned_rep_id`, resolved via `resolveAssignmentChain` (`assignment.ts`) | Confirmed uniform across Premium Broker / SubCity / City fallback |
| Lister-unresponsive chase | `ListerVerificationTask` | Confirmed distinct SLA/attempt-count lifecycle, correctly separate from Lead funnel metrics |

---

## 7. Identity & Deduplication Model

Re-confirmed and sharpened from the second-order audit:

- **Guest → authenticated:** no back-link exists; a guest's prior `ContactAttempt`/`Lead` rows stay orphaned from a `Profile` created later with the same phone. Real gap, correctly flagged by both prior audits.
- **Phone as signal, not identity:** confirmed correct throughout — every dedup query (`convertContactAttemptToLead`'s `dedupIdentity`, `getContactAttemptDetail`'s `live_offer` lookup) uses `OR`-matched signals (`authenticated_prospect_id` OR `prospect_contact`), never a hard uniqueness constraint that could silently merge a shared family phone.
- **Same-listing duplicate interaction — already solved.** `convertContactAttemptToLead` (`contact-attempts.ts:442`) looks for an existing non-terminal Lead on `(listing_id, dedupIdentity)` before creating a new one; if found, the new `ContactAttempt` converts *onto* the existing Lead instead of forking. This directly and correctly handles "customer clicks Call five times" and "customer contacts Listing A twice" (Scenarios 1–2, §13 below) — a fact neither prior audit stated explicitly, even though the second-order audit read this exact file.
- **Same-tenant, cross-workflow (Contact + Offer on the same listing) — also already solved.** `getContactAttemptDetail`'s `live_offer` field surfaces an existing non-terminal Offer for the same `(listing, identity)` pair, explicitly so "the agent should work the existing offer/lead rather than open a fresh qualification" (comment in the code itself). Handles Scenario 5.
- **What's actually still missing** is narrower than either prior audit implied: **cross-listing** continuity only — a customer who contacts Listing A, then later Listing B, gets two fully independent Leads with no shared identity, no shared qualification, and no shared advisor. That is `CustomerIdentity`'s real and only unaddressed job.
- **Split:** not evaluated this pass (no code path for splitting an over-merged identity exists yet, consistent with `CustomerIdentity` not existing yet either).

---

## 8. Qualification Model

Confirmed: `desired_move_in_date`, `occupant_count`, `budget_confirmed`, `qualification_notes` are customer-level facts (a person's move-in date doesn't change because they're now looking at a different unit), written once per Lead by `qualifyLead`, with `qualified_by_id`/`qualified_at` provenance already captured (good — no need to add these, they exist).

**Recommended reuse mechanism (unchanged from second-order audit, now scoped precisely by §7):** when a new Lead is created for a `CustomerIdentity` that already has a qualified, non-terminal-or-recent Lead on a *different* listing, copy the four fields forward at creation time, and mark them visibly as carried-over (e.g. `qualification_notes` prefixed, or a `qualification_source_lead_id` pointer) so the call-center screen can render "confirm, don't re-collect" rather than presenting stale data as freshly verified. **Do not** build a separate mutable "current requirement" object on `CustomerIdentity` — that creates a second place budget/move-in data can live and go stale relative to the Lead that's actually being worked. The `Lead` row stays the single writable copy at all times; only the *initial values* are seeded from history.

**Contradiction handling (Rule 8 of the brief):** if a returning customer states a different budget on the new Lead, the *new Lead's* `qualification_notes`/`budget_confirmed` simply reflect the new statement — there is no reconciliation problem because there is no shared mutable state, only a one-time copy-on-create. This is the main reason snapshot-copy is simpler and safer than a shared reusable object.

---

## 9. Advisor Model

Confirmed via full reads of `assignment.ts`, `scheduling.ts`, `offers.ts`, and the relevant SQL files:

- **Call Center Agent (intake/qualification)** = `qualifyLead`, `convertContactAttemptToLead` — role `call_center_agent`, city-scoped via `CallCenterAssignment`.
- **Advisor (offer-negotiation owner)** = `Offer.assigned_advisor_id`, resolved by `resolve_offer_advisor` (least-loaded active `call_center_agent` in the listing's city) — **but only when the offer is created via the tenant-initiated `submit_offer` RPC.** `submit_offer_on_behalf` (the call-center's own on-behalf creation path) does not call this resolver — confirmed by grep, no second write site, no cron backfill. **This is the concrete fix the second-order audit's "dual-implementation-surface" framing should have been**: not two competing algorithms, but one code path that skips the only algorithm entirely.
- **Showing Rep (physical conductor)** = `ShowingRequest.assigned_rep_id`, resolved by `resolveAssignmentChain` (Premium Broker → SubCity Admin → City Admin → escalate) — confirmed structurally independent of the Advisor concept; no code path merges them, correctly.
- **Broker / Listing Rep** = `Listing.local_broker` — represents the lister side, not the customer side; not touched by either assignment chain above except as the first link in the showing cascade.
- **Continuity across listings:** none today for the Advisor role specifically — `Lead.assigned_subcity_admin_id` is set only at scheduling time (confirmed, `scheduling.ts:184`), and `Offer.assigned_advisor_id` has no bridge back to `Lead` at all. `Lead.owning_advisor_id` (proposed, unchanged from first/second audit) is the correct additive fix.
- **Reassignment / inactivity:** not traced this pass (out of the file set read); flagged as unverified, not confirmed either way — **INVESTIGATE** if this becomes load-bearing for the roadmap.

**Fix priority correction:** the second-order audit filed the advisor-notification gap (§8 there) as a "small addition." This pass's finding — on-behalf offers never entering the queue at all — is a materially more serious gap than a missing name in an SMS, and belongs in Critical (§3), not folded into Phase 3's cleanup list.

**[Superseded 2026-09-23, later — see §0 addendum]** The "Advisor (offer-negotiation owner)" and "Continuity across listings" bullets above describe the `call_center_agent`-sourced baseline as it existed at review time — accurate then, not the target state now. The follow-up decision makes Advisor a separate, subcity-scoped `UserRole`; `resolve_offer_advisor`'s candidate pool and `Lead.owning_advisor_id`'s eventual FK target both change accordingly. Full spec: `docs/advisor-role-implementation-plan.md`.

---

## 10. Find-Me-Property

Confirmed `SavedSearch.filters` is untyped `Json` with no structured companion fields, and confirmed the codebase already has a working precedent for exactly this kind of discriminator: `Lead.source: LeadSource` (`contact` | `offer`), used to prioritize the queue (`SOURCE_RANK` in `getLeads`, confirmed present in the current code — see §11 below) and to bridge `Offer.lead_id` back to its originating Lead.

**Simplest correct implementation:** add a third `LeadSource` value (e.g. `find_me`), write a `ContactAttempt`-shaped (or directly a `Lead`-shaped) row at the moment a tenant opts into "find this for me," with the structured fields the call center needs (property type, bedrooms, location, budget band, move-in window) extracted from the `SavedSearch.filters` JSON at that moment and written into the same typed columns `qualifyLead` already populates — not a new entity, not a new table, and not a runtime read of the opaque JSON blob by the call-center queue.

---

## 11. Features to KEEP

Re-confirmed this pass, not just re-asserted:
- Showing-rep cascade (`resolveAssignmentChain`) — full code read, no gaps.
- `ListerVerificationTask` — schema-confirmed distinct lifecycle.
- Offer ghost ladder / backup-offer queue / `OfferEvent` history — not re-derived from scratch, no contradicting evidence found.
- Agreement / `AgreementCode` chain of custody — not re-derived, no contradicting evidence found.
- The four separate activity tables (not merged into a generic Activity table) — no new evidence against.
- `Lead` remaining listing-scoped — independently re-confirmed (§4).
- `CommissionRule` as the sole authoritative, versioned commission source at close time — confirmed via direct trace, stronger evidence than either prior audit had (zero-caller confirmation on the alternative).
- Same-listing / cross-workflow dedup logic in `contact-attempts.ts` — newly confirmed working, should NOT be touched or "improved into" a `CustomerIdentity`-based mechanism; it already correctly operates without needing cross-listing identity.

## 12. Features to MODIFY

| Item | Current | Problem | Change | Migration risk |
|---|---|---|---|---|
| `leads.ts` legacy Lead actions | `updateLeadStatus` unguarded, `getLeads` sorts by source but doesn't filter/route by it | Can corrupt a mid-pipeline Lead | Gate buttons by `pipelineIndex`, remove/redirect legacy write path | None — UI + one server-action guard, no schema change |
| `submit_offer_on_behalf` SQL RPC | Never resolves/sets an advisor | On-behalf offers invisible to the advisor queue | Call `resolve_offer_advisor` and set `assigned_advisor_id`, mirroring `submit_offer` | Low — additive SQL function edit, no new columns |
| `revalidatePath` calls | 99 calls across 25 files target a `/dashboard` prefix that doesn't exist | Every admin mutation potentially serves stale cached pages | Repo-wide find/replace `/dashboard` → `/admin` in `revalidatePath` arguments | Low-mechanical, but touches 25 files — needs careful review per call site (a few may have been intentionally left pointing at a genuinely different, still-existing path; verify each) |
| `CustomerIdentity` (proposed) | Doesn't exist | No cross-listing continuity or qualification reuse | Add as additive model + `resolveCustomerIdentity` helper + qualification-carry-forward at Lead-creation time | Additive only; historical backfill must stay reviewed/opt-in, never auto-merge-by-phone |
| Find-Me-Property | `SavedSearch.filters` opaque JSON only | Call-center can't reliably read structured intake from it | Add `find_me` to `LeadSource`, extract structured fields at submission time into existing typed columns | Additive enum value; no breaking change |
| Advisor pool source (`resolve_offer_advisor`) **[NEW, §0 addendum]** | `role='call_center_agent'`, city-scoped via `CallCenterAssignment`, falls back to any active agent platform-wide | Conflates intake/qualification and offer-negotiation-ownership on one role; can't express subcity scoping or `subcity_admin`-level management | Split into new `advisor` `UserRole` + `AdvisorProfile` (subcity-scoped); rewrite the resolver's candidate-pool query to subcity → city → platform tiers | Additive enum value + new table; `submit_offer`/`submit_offer_on_behalf` call sites unchanged — see `docs/advisor-role-implementation-plan.md` §3–§4 |

## 13. Features to REMOVE

| Item | Why unused | Where searched | External exposure | Replacement | Migration | Safe now? |
|---|---|---|---|---|---|---|
| `leads.ts`'s `submitLead` | Zero callers anywhere in `apps`, `packages`, `marketplace-app`, `partner-app` | Repo-wide grep, main tree only (a detached `.kilo/worktrees/chartreuse-naranja` git worktree found in-repo shows an *older*, pre-migration caller pattern — not evidence of a live caller today, since that worktree's own `listing-contact.tsx` predates the switch to `createContactAttempt`) | None | Nothing — real intake path (`createContactAttempt` → `convertContactAttemptToLead`) already exists | No | **Yes** |
| `public/leads.ts`'s `submitLead` | Zero callers anywhere in the main tree — **confirmed this pass, resolving the second-order audit's hedge** ("flagged as likely dead but confirm with full grep before deleting") | Repo-wide grep, main tree only; confirmed `listing-contact.tsx` (the component that historically called it, per the stale worktree copy) now imports `createContactAttempt` from `@Gezalink/api/public/contact-attempt` instead | None found | Nothing — `createContactAttempt` is the live path | No | **Yes** |
| `leads.ts`'s `updateLeadStatus` write path as exposed through `LeadDetail.tsx` | Structurally cannot represent 4 of 9 real statuses; unguarded, actively corrupts managed Leads | Confirmed via direct read | Live, reachable, RBAC-permitted today | Read-only view + links into the real workflow (`/admin/call-center/lead/[id]`), or a corrected/removed action set | UI + one server-action gating change, no schema change | **Yes, urgent** |
| `computeCommissionSplit` (`commission.ts`) | Zero callers repo-wide, confirmed this pass | Repo-wide grep | None | Nothing — `getEffectiveCommissionRule` fully replaces its purpose | No | Yes, low priority (dead but harmless) |
| `CommissionSetting` model + `/admin/commission` settings screen | **Not confirmed removable outright** — its data model still exists and its screen still functions; the finding is that nothing *reads* it downstream, not that it's inert as a UI. Deleting the model requires confirming no other read paths (reports, exports, mobile) touch it — not fully swept this pass. | `commission-settings.ts`, `commission.ts`, `commission-rules.ts`, `transactions.ts`, `/admin/commission/page.tsx`, `CommissionSettingsForm.tsx` all searched | Live, sidebar-reachable, super-admin-only screen | `CommissionRule` (`/admin/commission/rules`, confirmed to exist as a page) | A product decision (§9's Phase 1 outcome: delete+redirect, or keep+relabel) | **No — do not delete without that decision; but the investigation itself is now complete, not open** |

## 14. Features to DEFER

- Full case-level `Lead` + derived `PropertyInterest` read-model — unchanged from second-order audit, contingent on future product data about repeat-customer frequency across 3+ listings.
- `CustomerIdentity` merge/split UI — unchanged, no code exists to build on yet.
- Operator ergonomics / call-center hub consolidation — unchanged, genuinely low priority relative to the Critical findings above.
- Advisor reassignment-on-inactivity — flagged as unverified (§9), not confirmed missing or present; investigate before deciding to build or defer.

## 15. Unnecessary Complexity to Avoid

Confirmed, none of the following are justified by anything found in this pass:
- A stored `PropertyInterest` table (§4, §12 of the brief already covers why).
- A generic CRM `Case`/`Activity` abstraction — the four separate activity tables and typed `Lead`/`Offer`/`ShowingRequest` models already do this correctly per-concept.
- A reusable, independently-mutable "current requirement" object on `CustomerIdentity` — would create a second source of truth for qualification data that the Lead-level snapshot-copy approach avoids entirely (§8).
- A second Prisma/TypeScript implementation of advisor assignment "for portal parity" — confirmed unnecessary; portal already correctly calls the same SQL RPC layer mobile does (§2, row 7). The actual fix needed is inside the existing SQL, not a new API-side algorithm.
- AI/ML-based advisor or rep assignment — nothing in the current deterministic cascade logic shows any need for this; the existing rule-based chains (least-loaded, ordered fallback) are simple, debuggable, and already handle the stated requirements.

---

## 16. Migration Plan

Only where migration is actually necessary — most fixes here are code-only:

1. **`CustomerIdentity` (Phase 2):** additive nullable FK on `Lead`/`ContactAttempt`; new writes only, historical rows stay `NULL` unless a reviewed, opt-in backfill is explicitly run per §6 of the second-order audit (unchanged guidance, re-confirmed correct this pass).
2. **`Lead.owning_advisor_id` (Phase 3b):** additive nullable FK; no backfill needed, populated going forward only. **[Amended, §0 addendum]** FK target is now the new `advisor`-role `Profile` (via `AdvisorProfile`), not `call_center_agent` — this field cannot be added until the advisor role-split migration (item 2a below) has landed.
2a. **`advisor` `UserRole` + `AdvisorProfile` (Phase 3a, role-split prerequisite) [NEW, §0 addendum]:** additive enum value (`alter type "UserRole" add value 'advisor'`, standalone leading statement per Postgres enum rules) + new `advisor_profiles` table (`assigned_sub_city_id` required FK to `SubCity`, block/revoke fields mirroring `SubCityAdminProfile`). Zero risk to existing rows; must land **before** item 2 and before `resolve_offer_advisor`'s candidate-pool rewrite. Full detail: `docs/advisor-role-implementation-plan.md` §3, §9 step 1.
3. **`LeadSource` enum extension for Find-Me-Property (Phase 4):** additive enum value; zero risk to existing rows.
4. **Nothing else in this review requires a schema migration** — the Critical/High findings in §3 (dual state machine, on-behalf advisor gap, stale revalidatePath, CommissionSetting) are all code-only fixes (guard conditions, one SQL function edit, a find/replace, and a product decision respectively).

---

## 17. Corrected Implementation Roadmap

Resequenced from the second-order audit's Phase 0–6 to fold in this pass's new Critical findings. Phase numbers below are this document's own (not identical to the second-order audit's, since two new Critical items now precede everything).

### Phase 0a — Fix the live Lead state-machine collision (unchanged from second-order audit §11, still Critical)
- Gate `LeadDetail.tsx`'s action buttons using the already-existing `pipelineIndex` helper.
- Delete dead `submitLead` from both `leads.ts` and `public/leads.ts` (both now confirmed dead, not just one).
- Decide `/admin/leads`'s long-term shape (read-only-plus-links vs. subcity-scoped real workflow).
- **Acceptance:** a `subcity_admin` opening a `showing_scheduled`+ Lead via `/admin/leads/[id]` cannot flip its status from that screen; grep confirms zero `submitLead` references remaining.

### Phase 0b — Fix the on-behalf advisor-assignment gap **[NEW, Critical]**
- Edit `submit_offer_on_behalf` to call `resolve_offer_advisor(p_listing_id)` and set `assigned_advisor_id`, mirroring `submit_offer`'s existing logic exactly.
- **Dependencies:** none — self-contained SQL edit.
- **Risk:** low — additive to an existing, already-tested function; the only behavior change is a previously-NULL column getting populated.
- **Acceptance:** an offer created via `submitOfferOnBehalf` appears in `getAdvisorOfferQueue` for the assigned agent (and for `super_admin`) immediately after creation.

### Phase 0c — Fix the systemic stale-`revalidatePath` bug **[NEW, Critical, wider scope than prior audits scoped]**
- Repo-wide review of all 99 `revalidatePath('/dashboard/...')` call sites across the 25 files listed in §3, Finding #3; update each to its correct `/admin/...` equivalent.
- **Risk:** mechanical but not zero — a few call sites may reference paths that were deliberately left stale for a reason not visible from this pass's read depth (unlikely, but each file should get a one-line sanity check against its actual route, not a blind sed).
- **Acceptance:** grep confirms zero remaining `/dashboard` references in `packages/api/src/*.ts`; spot-check that the corresponding `/admin/...` pages actually revalidate after a mutation.

### Phase 1 — Commission system decision **[Upgraded from "investigate" to "decide" — the investigation is done]**
- Present the finding from §9/§13 (zero live callers of `computeCommissionSplit`, `CommissionSetting` fully disconnected from close-time math) to a human decision-maker.
- Options: (a) delete `CommissionSetting` + its model + `/admin/commission` screen, redirect admins to `/admin/commission/rules`; (b) keep `CommissionSetting` but relabel the screen to make clear it no longer drives real commission math (e.g. "Legacy — not used in calculations").
- **Acceptance:** a written decision, then the corresponding one-PR change.

### Phase 2 — Customer identity + qualification carry-forward (unchanged from second-order audit's Phase 2, scope sharpened by §7/§8 of this document)
- `CustomerIdentity` model, `resolveCustomerIdentity` helper wired into `convertContactAttemptToLead` and the on-behalf offer path (and the new Find-Me-Property intake).
- Qualification carry-forward specifically for the **cross-listing** case (same-listing dedup is already solved — don't rebuild it).
- Customer-360 read-model view (query, not table).
- **Acceptance:** a customer with a qualified Lead on Listing A who then contacts Listing B gets qualification fields pre-populated (visibly marked as carried-over) on the new Lead, without a fresh full interview.

### Phase 3 — Advisor role split + ownership continuity **[Amended 2026-09-23, later — §0 addendum]**

Split into two sub-phases; 3a must land before 3b (3b's FK target depends on 3a's role existing).

#### Phase 3a — Advisor role split **[NEW]**
- New `advisor` `UserRole` + `AdvisorProfile` model (subcity-scoped); `CREATABLE_ROLES`/`createUser`/`role-assignment.ts` extended so `city_admin` (city-wide) and `subcity_admin` (own subcity — `subcity_admin`'s first-ever creatable role) can provision/block/revoke advisors; `resolve_offer_advisor`'s candidate pool rewritten to subcity → city → platform fallback tiers; `getAdvisorOfferQueue` role check swapped to `advisor`; admin UI + Sidebar + `ROUTE_RULES` for advisor management. Full spec, sequencing, and open decisions: `docs/advisor-role-implementation-plan.md`.
- **Sequencing requirement (plan doc §8):** at least one active `advisor` per subcity must be provisioned before the resolver cutover ships, or new offers fall through to zero candidates.
- **Acceptance:** a `city_admin`/`subcity_admin` can create and block an `advisor` scoped to a subcity; a new high-value offer's `assigned_advisor_id` resolves to a `role='advisor'` profile, subcity-first.

#### Phase 3b — Advisor ownership continuity (unchanged in substance from second-order audit's Phase 3, minus the now-resolved "dual-implementation-surface" concern; FK target updated)
- `Lead.owning_advisor_id` — now an FK toward the `advisor`-role `Profile` established in 3a, not `call_center_agent`.
- Advisor name in the showing-scheduled tenant notification.
- (The "SQL RPC dual-surface" acceptance criterion from the second-order audit's Phase 3.5 is no longer needed as written — replaced by Phase 0b above, which is the actual gap; unaffected by 3a.)
- **Dependency:** Phase 3a complete.

### Phase 4 — Find-Me-Property (unchanged conclusion, mechanism now concretely tied to `LeadSource` extension per §10)

### Phase 5 — Closure reasons (unchanged)

### Phase 6 — Operator ergonomics + route cleanup (unchanged, lowest priority)

**Sequencing rationale:** 0a/0b/0c are independent of each other and of everything downstream — all three are pure bug fixes with no design dependencies, and should ship as three small PRs before any Customer-identity feature work begins, exactly as the second-order audit argued for its own Phase 0, now extended to the two additional Critical items this pass found. Phase 1 is a decision, not an implementation — cheap, should resolve before more is built on an already-confusing commission-config surface. Phases 2–6 are unchanged in relative order from the second-order audit.

---

## 18. Final Architecture Diagram

```text
Customer
  │
  ├─ authenticated ──────────────► Profile (id, phone_number?, email?)
  │                                    │
  └─ guest ──────────────────────► (no identity row yet)
                                       │
                    ┌──────────────────┴───────────────────┐
                    │         CustomerIdentity (NEW)         │
                    │  best-effort match signal, admin-      │
                    │  adjudicated merge only — never auto    │
                    └──────────────────┬───────────────────┘
                                       │ resolveCustomerIdentity()
        ┌──────────────────────────────┼───────────────────────────────┐
        │                              │                                │
   ContactAttempt                    Offer                    (find_me intake →
   (2h window, Path A)          (Path B, direct)                LeadSource=find_me)
        │  convertContactAttemptToLead                              │
        │  — dedups onto an existing Lead                           │
        │    for (listing, identity) —                              │
        ▼  ALREADY WORKING                                          ▼
      Lead  ◄───────────────────────────────────────────────  (same intake path)
   (ONE listing, ONE customer, ONE status —
    must become the ONLY writer of .status;
    today leads.ts's legacy path is a second,
    unguarded writer — Phase 0a fixes this)
        │
        │ qualifyLead (enforced transition)
        ▼
   qualified ── [carry-forward seeds these fields for a returning
                 identity's NEW Lead, Phase 2] ──► desired_move_in_date,
                                                     occupant_count,
                                                     budget_confirmed
        │
        │ markAvailabilityConfirmed / markAvailabilityUnavailable
        ▼
   availability_confirmed
        │
        │ createShowing — resolveAssignmentChain (Premium Broker →
        │                  SubCity Admin → City Admin → escalate)
        ▼
   showing_scheduled ──► ShowingRequest (assigned_rep_id = conductor,
                          race-guarded via CalendarSlot unique constraint)
        │
        │ (manual negotiation, off-platform, by phone)
        ▼
   negotiating ──► Close Deal ──► ListingTransaction
                                       │
                                       │ getEffectiveCommissionRule (the
                                       │  ONLY live commission source —
                                       │  CommissionSetting is disconnected)
                                       ▼
                                  Agreement / AgreementCode
                                       │
                                       ▼
                                  Invoice / Payment / Payout

   Offer (parallel, independent lifecycle):
     submit_offer (tenant, in-app) ──► resolve_offer_advisor() ──► assigned_advisor_id SET
     submit_offer_on_behalf (call center) ──► assigned_advisor_id NEVER SET  [Phase 0b fixes this]
        │
        ▼
   awaiting_owner/awaiting_tenant ⇄ negotiation ⇄ ghost (48h) ⇄ expired (3 attempts/5d)
        │
        ▼
   accepted ──► (auto-creates a Path-B Lead if none exists, via Offer.lead_id bridge)

   Lister-unresponsive chase (separate lifecycle, correctly NOT part of the Lead funnel):
     ListerVerificationTask { trigger, status, sla_due_at, attempt_count, outcome }
```

**[Note, §0 addendum]** The diagram's `resolve_offer_advisor()` step now draws its candidate pool from the new subcity-scoped `advisor` role rather than `call_center_agent` — see `docs/advisor-role-implementation-plan.md` §4. The diagram's shape (advisor assignment as a parallel, Offer-scoped lifecycle) is unchanged.

---

## 19. Scenario Validation

| # | Scenario | Current behavior (confirmed from code) | Gap? |
|---|---|---|---|
| 1 | Same customer clicks "Call" 5× | Each tap creates a `ContactAttempt`; conversion dedups onto one active Lead via `convertContactAttemptToLead` | **No gap — already correct** |
| 2 | Same customer contacts Listing A twice | Same mechanism as #1, scoped by `listing_id` in the dedup query | **No gap — already correct** |
| 3 | Same customer contacts Listing A and Listing B | Two independent Leads, no shared identity, full re-qualification on B | **Gap — this is exactly what `CustomerIdentity` + qualification carry-forward (Phase 2) fixes** |
| 4 | Same customer, apartment rental vs. commercial purchase | Same as #3 — two Leads, no linkage, no attempt to force them together | Correct default behavior (these ARE different requirements) — `CustomerIdentity` should link the *person*, not merge the *requirements* |
| 5 | Customer submits contact + offer for same listing | `getContactAttemptDetail`'s `live_offer` check surfaces the existing Offer to the agent | **No gap — already correct** |
| 6 | Find-Me-Property submitted with an active Lead already open | Not implemented yet (Find-Me-Property itself doesn't exist as a structured intake) — deferred to Phase 4 | Gap, but correctly scoped as future work, not urgent |
| 7 | Customer changes budget | New Lead's fields simply reflect the new statement; no reconciliation needed since qualification is a per-Lead snapshot, not shared mutable state | **No gap by design (§8)** |
| 8 | Customer shares a phone number with another person | `prospect_contact` is never a hard uniqueness constraint; any future `CustomerIdentity` merge must stay admin-adjudicated, never automatic — confirmed no code path violates this today | **No gap — correctly guarded by absence of auto-merge code** |
| 9 | Guest later creates an authenticated account | No back-link from prior `ContactAttempt`/`Lead` rows to the new `Profile` | **Real gap**, correctly flagged by prior audits, addressed by `CustomerIdentity`'s opt-in backfill path |
| 10 | Advisor becomes inactive while owning active offers | Not traced this pass — **unverified**, flag as INVESTIGATE before Phase 3 ships | Unknown |
| 11 | Showing Rep unavailable | `resolveAssignmentChain` re-resolves at both schedule-context and booking-confirm time; a newly-blocked rep is caught by the confirm-time re-check | **No gap — already correct** |
| 12 | Subcity admin opens a Lead already at `qualified`/`showing_scheduled`/`negotiating` | Today: full unrestricted write access via `/admin/leads` — **this is Finding #1, Critical** | **Gap — Phase 0a** |
| 13 | Someone bypasses the frontend, calls the Lead mutation API directly | `updateLeadStatus` has role/ownership checks but zero status-transition checks — bypassing the UI doesn't even need bypassing, since the server action itself has the gap | **Gap — same as #12, confirms this is a server-side bug, not a UI-only one** |
| 14 | Two staff members schedule the same showing slot simultaneously | `unique(owner_id, start_at)` constraint on `CalendarSlot` → `P2002` → clean `CONFLICT` response, confirmed | **No gap — already correct** |
| 15 | Offer submitted, lister doesn't respond | Ghost ladder (48h idle → `ghost`) — not re-derived this pass, second-order audit's characterization taken as read | Not re-verified, no contradicting evidence |
| 16 | Offer accepted, Deal not yet completed | `Offer.status = 'accepted'` vs. `ListingTransaction` existing are confirmed separate — acceptance is necessary, not sufficient, matching the Entity Responsibility Table | **No gap — already correct by design** |
| 17 | `CommissionSetting` changed by an admin | **Confirmed: does NOT affect commission calculation.** `transactions.ts` never reads it; `computeCommissionSplit` has zero callers | **Gap — Finding #4, Phase 1 decision needed** |

---

## 20. Final Decision

### KEEP
Showing-rep cascade (`resolveAssignmentChain`); `ListerVerificationTask`; offer ghost ladder/backup queue; Agreement/AgreementCode chain; the four separate activity tables; `CommissionRule` as authoritative; `Lead` as listing-scoped; same-listing/cross-workflow dedup logic in `contact-attempts.ts` (do not touch — it already works).

### MODIFY
`leads.ts`/`LeadDetail.tsx` (gate the legacy write path); `submit_offer_on_behalf` SQL RPC (add advisor resolution); the 99-site `revalidatePath` prefix; `CustomerIdentity`'s scope (cross-listing continuity specifically, not general dedup — that part's solved); Find-Me-Property mechanism (extend `LeadSource`, extract structured fields at write time); `resolve_offer_advisor`'s candidate-pool query (subcity-first, `advisor`-role-sourced — **[NEW, §0 addendum]**, see `docs/advisor-role-implementation-plan.md` §4).

### ADD
New `advisor` `UserRole` + `AdvisorProfile` model (subcity-scoped, `city_admin`/`subcity_admin`-managed — **[decided 2026-09-23, later, §0 addendum]**, see `docs/advisor-role-implementation-plan.md`); `Lead.owning_advisor_id` (FK target: the new `advisor` role, not `call_center_agent`); advisor-name in showing notifications; `CustomerIdentity` model + `resolveCustomerIdentity` helper; qualification carry-forward at Lead-creation time for a known cross-listing identity.

### REMOVE
`leads.ts`'s and `public/leads.ts`'s dead `submitLead` (both confirmed dead this pass); `LeadDetail.tsx`'s unrestricted legacy action buttons; `commission.ts`'s dead `computeCommissionSplit`.

### DEFER
Full case-level `Lead` + derived `PropertyInterest` view; `CustomerIdentity` merge/split UI; operator ergonomics / route consolidation (Phase 6).

### INVESTIGATE
Advisor reassignment-on-inactivity behavior (Scenario 10, §19) — not traced this pass, unknown whether any handling exists; should be checked before Phase 3 ships, not assumed either way.

---

*This document does not supersede either prior audit — it independently re-verifies the second-order audit and adds three findings neither prior document surfaced: the true scope of the stale-`revalidatePath` bug (99 sites, not 2), the on-behalf-offer advisor-assignment gap, and the resolution (not just scoping) of the `CommissionSetting` investigation. Where this document is silent on a second-order-audit recommendation, that recommendation's verdict stands. No code was changed to produce this document.*

---

## 21. Implementation Status

Tracked against §17's phase order. Updated 2026-09-23, same day as the review, after a
follow-up session implemented and verified Phase 0a/0b/0c end-to-end (code + a live
Supabase migration apply — see commit `963a1f4` on `portal-audit-fixes`). A second
follow-up, later the same day, decided Advisor should be a separate role (§0 addendum)
and added Phase 3a to this table; no code was changed by that follow-up — see
`docs/advisor-role-implementation-plan.md` for the resulting plan.

| Order | Phase | Scope | Status |
|---|---|---|---|
| 1 | **0a** | Gate `LeadDetail.tsx`'s legacy buttons via `pipelineIndex`; add a status-transition guard to `updateLeadStatus`; delete dead `submitLead` from `leads.ts` + `public/leads.ts` | ✅ **DONE** — guard + button gating + dead-code removal all confirmed in code, committed `963a1f4` |
| 2 | **0b** | `submit_offer_on_behalf` never resolves/sets `assigned_advisor_id` — add the same `resolve_offer_advisor()` call `submit_offer` uses | ✅ **DONE** — `marketplace-app/db/2026-09-23-offer-advisor-assignment.sql` written, indexed in `db/README.md`, committed, **and applied to the live Supabase project** (`axsprpztosatvolqnyvm`); verified via `pg_get_functiondef` that both `submit_offer` and `submit_offer_on_behalf` now call it. **[Unaffected by the later advisor role-split decision, §0 addendum — the call site is unchanged; only the resolver's internal candidate-pool logic changes under Phase 3a.]** |
| 3 | **0c** | Rewrite the 99 stale `revalidatePath('/dashboard/...')` calls across 25 files to `/admin/...` | ✅ **DONE** — repo-wide grep confirms zero `/dashboard` references remain in `packages/api/src`; committed `963a1f4` |
| — | *(unscoped, found during 0a/0b/0c verification)* | `markAvailabilityUnavailable` force-archives a Lead with no prior-status guard — same bug class as 0a's Finding #1 | ✅ **DONE** — added a `converted`/`archived` terminal-state guard, committed alongside 0a/0b/0c |
| 4 | **1** | `CommissionSetting`: present the zero-caller finding to a human; decide delete+redirect vs. keep+relabel | ✅ **DONE** — decided delete+redirect. Final sweep before deleting found one thing this review's grep missed (scoped to the `CommissionSetting` model name, not the `commission_settings` table name): `partner-app`'s `close_broker_deal` RPC read the table directly, but its live definition (`partner-app/db/2026-08-25-close-broker-deal-payment-account.sql`, the latest `CREATE OR REPLACE FUNCTION`) had already been migrated onto `commission_rules` — the reference in the superseded 2026-07-09 file was dead. Deleted `CommissionSetting` model, `commission-settings.ts`, `CommissionSettingsForm.tsx`, dead `computeCommissionSplit`; `/admin/commission` now redirects to `/admin/commission/rules`; migration `20260923120000_drop_commission_settings` applied to the live Supabase project (table was empty, 0 rows). `pnpm type-check` and `pnpm test` pass. |
| 5 | **2** | `CustomerIdentity` model + `resolveCustomerIdentity` helper; qualification carry-forward for cross-listing repeat customers; customer-360 read-model view | ✅ **DONE — applied to the live project 2026-09-24**, alongside Phase 4 (see row 8 for the deploy record and for the one mirror correction made before applying). Six deliberate deviations from this document's own §8/§16/§17 text, each recorded below. **(1) Channel-keyed, not phone-keyed.** The audits specify `CustomerIdentity { normalized_phone unique }`; a customer reaches the call center by phone **or WhatsApp or Telegram** (all three come from `getContactChannels`), so the identity is a pure hub plus a `CustomerContactPoint { channel, value }` child table, unique on the pair. `phone`/`whatsapp` share ONE normalized key space — a WhatsApp number IS a phone number, so the same digits resolve to the same customer — while `channel` keeps the provenance; `telegram` holds handles only, and a Telegram account given as a phone is re-channelled into the phone space rather than stranded. **(2) `profile_id` on the identity** (nullable-unique) is the guest→authenticated bridge: setting that ONE field links every row already pointing at the identity, no per-row backfill. This is why `normalized_phone` could not stay a required key (a Google sign-in has no phone). **(3) The normalizer is `normalizePhone` from `public/auth-core.ts`, NOT core-sdk's `ethiopianPhoneSchema`.** Identity keys must be byte-identical to `profiles.phone_number` — the bridge and the resolver's SQL join both compare against it — and `normalizePhone` is what writes that column. `ethiopianPhoneSchema` differs (it rejects landlines and non-Ethiopian numbers), so using it would have created two phone normalizers disagreeing on exactly the values that matter; §15's "no second implementation" applied to normalization. **(4) `budget_confirmed` is NOT carried forward**, against §8's "copy the four fields": the other three are customer-level facts, but budget-confirmed is an assertion against ONE listing's price, and carrying it true would let a lead reach `qualified` with nobody confirming affordability against the new price. `qualified_at`/`qualified_by_id` also stay null, so `qualification_source_lead_id != null && qualified_at == null` means precisely "carried over, unconfirmed" (what the UI renders) and status stays `new`, leaving funnel reporting untouched. Reuse is bounded to 90 days so nothing ancient is shown as current. **(5) §5's "don't restart the SLA clock for a returning customer" was DROPPED as inert** — `Lead.sla_due_at` is written by exactly one thing, the legacy `submit_lead` RPC whose TS caller Phase 0a deleted; neither `convertContactAttemptToLead` nor `_attach_or_create_offer_lead` sets it, so no managed-marketplace lead has a clock to suppress. **(6) Two identities matching the same signals are NEVER merged** — the strongest signal (`profile_id` > phone > telegram) wins and a `customer_identity_merge_review` `AuditLog` row is filed for a human, making the audits' "admin-adjudicated, never automatic" operational; the unique index on `(channel, value)` means the database itself refuses a second claimant rather than letting the resolver guess. **Also found and fixed en route:** the web `createContactAttempt` never captured a phone (only a `device_id`) and `matchContactAttemptByPhone` used the operator's typed number for the lookup then discarded it — so a guest had nothing to key an identity on and cross-listing continuity could never fire for them. That match action now also CAPTURES (phone/WhatsApp/Telegram, fill-if-null), and a new `captureCustomerContact` action backs an "Identify the customer" form placed deliberately ABOVE "Convert to Lead", because conversion is when carry-forward runs. **Shipped:** Prisma migration `20260923150000_customer_identity` + mirror `marketplace-app/db/2026-09-23-customer-identity.sql` (both indexed in `db/README.md`); `marketplace-app/db/2026-09-23-customer-identity-continuity.sql` widens `resolve_offer_advisor`'s tier-0 `incumbent` CTE **without changing its signature** (so both `submit_offer` RPCs are untouched) and stamps the identity in `_attach_or_create_offer_lead`, lookup-only; `packages/api/src/customer-identity.ts` (resolver + carry-forward), `customer-identity-keys.ts` (client-safe normalization), `customer-cases.ts` (`getCustomerCaseSummary` — a query, never a table, since a stored row would be the synchronised mirror §4 rejects); write paths wired in `contact-attempts.ts`, `public/contact-attempt.ts` and `offers.ts` (the represented tenant, never the acting agent), all fail-soft; reads in `leads.ts` carry a returning-customer count from ONE grouped query, not one per row. UI: a customer-360 page at `/admin/call-center/customers/[identityId]` (own `ROUTE_RULES` entry ahead of the agents-only `/admin/call-center`, admitting `advisor`; row-level city scoping for agents lives in the action and the page says so when the view is partial), a Customer History card on `/admin/leads/[id]`, a returning-customer badge in `LeadsTable`, and a carried-over banner on the qualification card. **No backfill** — historical rows stay NULL and every reader treats NULL as "not linked", never "new customer"; `packages/api/scripts/backfill-customer-identity.ts` is opt-in and dry-run by default, skipping unparseable phones, any number shared by more than one account, and any key already claimed by two identities. **Verification:** `pnpm type-check` and `pnpm test` pass (142 tests, 28 new). The migration was proven on a throwaway Postgres 16 to take the pre-Phase-2 schema exactly to the datamodel (`prisma migrate diff` → "No difference detected."), the SQL mirror shown to produce the identical schema and to be idempotent, and both SQL functions executed against real rows: the guest-era identity resolves to the incumbent advisor while an unknown tenant still load-balances across advisors (the control that proves it is continuity and not a constant), the original `profiles.id` arm still resolves (no regression), and `_attach_or_create_offer_lead` stamps on create while never displacing on dedup. The backfill script was run against seeded data covering all five guards. One real drift was caught this way and fixed: `updated_at` needed `@default(now())` alongside `@updatedAt` so the column matches what the migration creates and a raw insert cannot fail. |
| 6 | **3a** | Advisor role split — new `advisor` `UserRole` + `AdvisorProfile`, subcity-scoped staff management (`city_admin` + `subcity_admin`), `resolve_offer_advisor` cutover **[NEW, §0 addendum]** | ✅ **DONE (code)** — all four steps of `docs/advisor-role-implementation-plan.md` §9 are in the repo (schema + migration, staff management, admin UI folded into `/admin/users/administrative`, resolver cutover). **Applied to the live project 2026-09-23**, together with the C2.3 file that supersedes its resolver (see row 7); plan §8's "provision an advisor first" requirement is no longer a blocker, because that file's tier 4 falls back to the pre-split `call_center_agent` pool instead of to NULL. See that plan's §9 status block for the per-step detail. |
| 7 | **3b** | `Lead.owning_advisor_id` + continuity logic (FK target: the new `advisor` role); advisor name in the showing-scheduled tenant notification — depends on 3a | ✅ **DONE (code)** — `Lead.owning_advisor_id` (nullable, `SetNull`, `[owning_advisor_id, status]`, FK to `profiles` so a pre-split agent can still own an in-flight case); Prisma migration `20260923140000_lead_owning_advisor` + mirror `marketplace-app/db/2026-09-23-lead-owning-advisor.sql`. **No backfill** — `NULL` reads as unowned. Path A stamps at qualification via new `packages/api/src/advisor-ownership.ts` (**not** the qualifying agent — since 3a that is a different role; `qualified_by_id` stays the historical fact); continuity reuses the advisor already working that customer on another live lead, cross-listing, gated on `assignment_status = 'active'`, else falls through to the `resolve_offer_advisor()` RPC rather than a second TS implementation (§15). Path B copies `Offer.assigned_advisor_id` in `_attach_or_create_offer_lead`, `coalesce`-guarded so an incumbent is never displaced and the offer is never re-pointed (no mid-negotiation reassignment). `showing_scheduled_tenant` names the advisor when set. Reads/UI: `getLeads`/`getLeadDetail` + a "Case Owner" card on `/admin/leads/[id]`, kept visually distinct from the showing rep; `owning_advisor_name` on the call-center qualification card. `pnpm type-check` and `pnpm test` pass. **C2.3 also done** — `marketplace-app/db/2026-09-23-advisor-continuity-resolver.sql` gives `resolve_offer_advisor` a tier-0 incumbent (an advisor already owning a non-terminal Lead of this tenant, or assigned to another of their open Offers) ahead of load-balancing, so §13 Scenario 8 holds for offers too; signature becomes `(p_listing_id, p_tenant_id default null)` and both `submit_offer`/`submit_offer_on_behalf` pass the buyer. Keyed on the tenant's `profiles.id` rather than `CustomerIdentity` (row 5, not built) — the `incumbent` CTE is the single place that widens when it lands. Same file adds a transitional tier 4 (fall back to an active `call_center_agent` when no advisor exists anywhere), which removes plan §8's "provision advisors first" blocker. **All SQL applied** to the shared Supabase project on 2026-09-23 and verified post-apply (objects present, two-arg resolver live, both submit RPCs passing the buyer, a live resolve returning an active agent via tier 4 rather than NULL). Prisma migrations `20260923130000_advisor_role` + `20260923140000_lead_owning_advisor` recorded via `migrate resolve --applied`. |
| 8 | **4** | Find-Me-Property: extend `LeadSource` with `find_me`, extract structured fields from `SavedSearch.filters` at submission time | ✅ **DONE — code and applied to the live project 2026-09-24.** **One deliberate deviation from §10's "not a new entity, not a new table", recorded here the way row 5 records Phase 2's six.** §10 never reconciled its own instruction with the schema: a find-me brief has NO listing, and both rows it proposed reusing require one — `ContactAttempt.listing_id` and `Lead.listing_id` are each NOT NULL, and §4 of this same document independently re-confirms that `Lead` must STAY listing-scoped. Widening `ContactAttempt.listing_id` to nullable was evaluated and rejected on concrete grounds: `cityScopeClause()` scopes an agent's queue THROUGH the listing relation, so a listing-less row would be invisible to every city-scoped agent; `ContactAttemptRow.listing` is required and rendered; the 2-hour TTL sweep (`cron/contact-attempt-expiry.ts`) is semantically wrong for a standing brief nobody has rung about; and ~10 requirement columns would sit NULL on every ordinary attempt row. So intake is a new `PropertyRequest` table — pre-Lead and listing-less, exactly what `ContactAttempt` is for Path A. This is **not** the `PropertyInterest` table §4/§12/§15 reject: that would have been a stored MIRROR of facts already live on `Offer`/`ShowingRequest`, needing a write at each of their write sites; this holds a requirement stored nowhere else and stops existing the moment an agent matches it. Everything downstream of the match is unchanged — the brief becomes an ordinary listing-scoped `Lead` with `source = find_me` and the existing qualify → availability → showing → close pipeline runs untouched. **Four further judgement calls worth recording:** (1) **no `expires_at` and no expiry cron** — a `ContactAttempt` is a 2-hour window around a call already in progress, a brief is an open commitment, so it leaves `pending` only when an agent matches it or closes it **with a required reason**; the queue's starvation signal is therefore "waiting over 24h", not a countdown, and it sorts oldest-first where the attempts queue sorts newest-first. (2) **The brief's own answers beat carry-forward.** `resolveCarriedQualification` fills only what the brief left null, and `qualification_source_lead_id` is stamped ONLY when it actually contributed — otherwise the `source != null && qualified_at == null` predicate the call-center UI renders as "carried over, unconfirmed" would be asserting something untrue. `budget_confirmed` is still never seeded: a brief carries a budget BAND, not an assertion against one listing's price (row 5's deviation 4, applied consistently). (3) **The requirement mapper is per-app, not shared** — the two clients genuinely write different shapes into the same `saved_searches.filters` jsonb (portal `q`/`property_type`/`min_price`/`sub_city_id`, mobile `text`/`types`/`priceMin`/`subcity`), which is exactly the fragility §10 warns about; each maps its own shape at write time and only the typed-column contract is shared. Mobile also holds the sub-city as a NAME, so the RPC resolves either id or name. (4) **Move-in window, occupant count and the contact detail come from the form, not the filters** — they appear in no filter shape, which is the substantive reason this is a form rather than a "follow up on this saved search" checkbox; a reachable contact is the one required field, since a brief nobody can be rung back about is unworkable. **Shipped:** Prisma migration `20260924120000_property_request` + mirror `marketplace-app/db/2026-09-24-find-me-property.sql` (indexed in `db/README.md`), adding `PropertyRequest`, `PropertyRequestStatus`, `LeadSource.find_me` and the `property_request_matched`/`property_request_closed` audit actions; `packages/api/src/find-me-requirement.ts` (client-safe pure mapper, the sibling-to-`'use server'` pattern `customer-identity-keys.ts` set), `public/find-me.ts` (guest-capable submission, resolving a `CustomerIdentity` immediately — the one public entry point that can, because it collects a contact detail, where a "Call GezaLink" tap never does), and `property-requests.ts` (queue, detail with `buildWhere`-driven suggested listings — the direct payoff of extracting at write time — match-to-lead, and close-with-reason). `leads.ts`'s `SOURCE_RANK` becomes `{offer:0, find_me:1, contact:2}` with unknown sources sorting last; `customer-cases.ts` gains a `property_requests` section scoped on the request's own `city_id`, since it has no listing to reach a city through. UI: a `CallCenterTabs` strip on `/admin/call-center` (a tab, **not** a fifth top-level route — Phase 6 is about reducing that fragmentation), the queue and detail screens, a section on the customer-360 view, and a tenant-facing `FindMeDialog` on `/listings` (including its no-results state, the moment the customer has just proved they cannot find it themselves) and per-search on `/saved-searches`, with `findMe` keys in both `en.json` and `am.json`. Mobile extends the existing `save-search-sheet.tsx` rather than adding a screen (first audit C3.3), and adds the same per-search entry to `saved-searches.tsx`; both draw their fields from one shared `find-me-sheet.tsx` so the required-contact rule cannot drift between them, with `findMe.*` keys in both mobile locales. Wired through `services/find-me.ts` and the `create_find_me_request` RPC, which looks identity up but **never creates one** — creation, normalization and the never-auto-merge rule stay in the TypeScript resolver, the same posture `2026-09-23-customer-identity-continuity.sql` took. **Verification:** `pnpm type-check` and `pnpm test` pass (179 tests, 37 new); `npx tsc --noEmit`, `npx eslint` and `npm test` pass in `marketplace-app`. The migration was proven on a throwaway Postgres to take the pre-Phase-4 schema exactly to the datamodel (`prisma migrate diff` → "No difference detected."), the SQL mirror shown to produce the identical schema and to be idempotent, and the RPC executed against real rows covering all seven of its behaviours (phone normalization, lookup-only identity match, merge-not-fork, Telegram handles, the missing-contact and velocity refusals, and sub-city resolution by name). **Two real drifts were caught this way and fixed:** the mirror's FKs omitted `ON UPDATE CASCADE` that Prisma emits, and `property_types` carried a `default '{}'` the datamodel does not — either would have left permanent schema drift. **The same FK omission was found in Phase 2's own still-unapplied mirror (`2026-09-23-customer-identity.sql`, all five FKs) and corrected there before it was run**, so the Phase 2 deploy did not bake into production the drift it otherwise would have. **Deploy:** the whole sequence was rehearsed against a database built to the exact pre-Phase-2 live state before touching production. |
| 9 | **5** | Closure reasons (unchanged from second-order audit, not detailed further in this document) | ✅ **DONE (code + verified against a throwaway Postgres); NOT yet applied to the live project.** **Two deliberate deviations from first audit C4.1/C4.2, recorded the way rows 5 and 8 record theirs.** **(1) The enum carries nine values, not C4.1's seven.** C4.1 lists only customer-side reasons, but an operator is not the only thing that archives a lead: `markAvailabilityUnavailable` (Stage 5) and a `not_interested` showing outcome (`completeFieldShowing` in the portal, `complete_broker_showing` in partner-app) each already did it, and each threw its reason away. Mapping those to `other` would have made the biggest bucket the least informative, so `property_unavailable` and `not_interested` are SYSTEM-stamped values in the same enum — one column answers “why did this case die”, and a report that had to union two columns would answer it wrong the first time someone forgot the second. They are refused by `validateClosure` when hand-picked, because an operator reaching for them is skipping the half of the outcome that matters (the listing's status; the showing's outcome). **(2) C4.2's “existing archive-lead UI path” is not sufficient on its own, so a second close path was added.** That path is `updateLeadStatus`, which Phase 0a's guard correctly restricts to pre-qualification leads — so a QUALIFIED customer ringing to say “thanks, I found a place” could only be closed by pretending the PROPERTY was unavailable (which rewrites the listing's status) or by leaving the case open forever. `closeLead` (call-center only, `availability.ts`) fixes that: it cancels an unvisited showing and frees its slot exactly as `swapLeadProperty` does, refuses once the tenant is code-verified on site (that visit is a fact — record its outcome), never touches a `converted` case, and guards its flip on the status it read so two operators cannot both close one. **Three further judgement calls worth recording:** (a) **No backfill, and NULL is rendered out loud.** Every pre-Phase-5 archived lead keeps `closure_reason` NULL and every reader says “no reason on file” rather than showing nothing — a guessed reason is indistinguishable from a recorded one once written, and “closed before we asked” must stay separable from `other`. (b) **`other` requires a note**, enforced in `validateClosure` (shared by both close paths) and mirrored in both forms; without it `other` is the one-click default and the column degrades back into the bare `archived` it replaced. (c) **A swap CLEARS the closure.** `swapLeadProperty` resurrects an archived lead onto another listing, so it nulls all four columns — otherwise a live case permanently carries a reason for a death it survived, and the closed-reason report double-counts it. **Shipped:** Prisma migration `20260924160000_lead_closure_reason` (enum `LeadClosureReason`, `leads.closure_reason/closure_note/closed_at/closed_by_id`, `fk_lead_closed_by` as a REAL Prisma relation rather than a SQL-only FK, `(closure_reason, closed_at)` index, `AuditAction.lead_closed`) + mirror `partner-app/db/2026-09-24-lead-closure-reason.sql` (indexed in that folder's README, including its current-version map, since it supersedes `complete_broker_showing` from `2026-07-16-showing-geofence-noshow.sql`); `packages/api/src/lead-closure.ts` (client-safe contract — the sibling-to-`'use server'` pattern `customer-identity-keys.ts` set — so the operator's options and the server's validation cannot drift); write paths in `leads.ts` (`updateLeadStatus`), `availability.ts` (`closeLead` + the Stage 5 stamp + the swap clear) and `subcity-field.ts` (`completeFieldShowing`), each filing a `lead_closed` audit row IN ADDITION to its own action row; reads in `contact-attempts.ts` (`LeadForQualification`), `leads.ts` (`getLeadDetail`) and `customer-cases.ts`. UI: a reason+note dialog behind the Archive button on `/admin/leads/[id]` with a “Case closed” card, a `CloseCasePanel` on the call-center lead workflow (below the tabs, not a fourth tab — closing is not a pipeline step but the admission that the pipeline stopped), a reason-aware closed badge on the availability step, and the reason on each closed case in the customer-360 view. **Verification:** `pnpm type-check` and `pnpm test` pass (181 tests, 23 new). The migration was proven on a throwaway Supabase Postgres to take the pre-Phase-5 schema exactly to the datamodel (`prisma migrate diff` → “No difference detected.”), the SQL mirror shown to produce a byte-identical schema (columns, FK — `ON UPDATE CASCADE` included, per Phase 4's drift lesson — index and enum labels compared across both databases) and to be idempotent on re-run, and the rewritten RPC executed against real rows across all four outcome branches: `not_interested` archives AND stamps the reason with the rep's note trimmed, a blank note stores NULL rather than an empty string, `interested` moves to `negotiating` with no closure, and `needs_follow_up` leaves the lead untouched. |
| 10 | **6** | Operator ergonomics + call-center route consolidation (lowest priority) | ✅ **DONE (code + type-check + tests); NO schema change, so nothing to apply.** **The one deliberate deviation, recorded the way rows 5, 8 and 9 record theirs: C5.2's call-outcome logging adds NO enum and NO table.** C5.2 itself asked to “confirm reuse before adding anything new”, and the reuse is real: every screen this touches already persisted a dial — the ghost ladder COUNTs `CallCenterOnBehalfAction(ghost_call_attempt)` rows, the lister chase increments `ListerVerificationTask.attempt_count`, and both already write an `AuditLog`. So the four dispositions (`connected`/`no_answer`/`busy`/`voicemail`) map onto the EXISTING `CallCenterActionOutcome` for the ladder's own accounting and ride structured in the audit row's `new_value` for reporting; adding four labels to a Postgres enum would have meant a migration, a mobile SQL mirror and a production apply for the roadmap's explicitly lowest-priority phase. **Four further judgement calls worth recording:** (a) **a note is required only for `connected`.** The other three describe themselves completely, and the old forms' mandatory sentence per attempt is exactly what made agents skip logging — so an unanswered dial is now ONE tap. `describeCall` still returns a non-empty string either way, because the columns it feeds (`verbal_consent_note`, the audit note) are NOT NULL. (b) **Two buttons were deleted rather than kept beside the new bar.** Stage 5's “Couldn't reach lister” became the unreachable half of the outcome bar — it did on its first press exactly what the bar does on every press, and could not count a second attempt — and `markListerUnreachable` went with it rather than surviving as an unused export (Phase 0a's dead-`submitLead` precedent). AvailabilityStep's own Reschedule link became “Manage showing”, so a showing has ONE way to move, not three. (c) **The banner's three tiles deliberately do not click**, though they sit directly above StatTiles that do: a StatTile promises clicking it filters the table to exactly the number shown, and these three span five tables. (d) **The scope filter is not cleared by the stat tiles.** Sub-city is who an agent is covering this shift, not which slice of their own queue they are reading, so switching tiles inside it keeps it. **Shipped:** `packages/api/src/call-disposition.ts` (client-safe contract — the sibling-to-`'use server'` pattern `lead-closure.ts` set) and `call-center-hub.ts` (`getCallCenterWorkstation`, one action of pure `count`s behind the banner AND all five tab counts, so no page fans out to five queue actions that would load rows to count them; `getCallCenterSubCities`, scoped so the dropdown can never offer a filter that returns nothing). Route consolidation: `CallCenterHub` replaces the Phase 4 two-tab strip with all five queues and renders on every one of them; the sidebar's four call-center entries collapse to one, with the offer queue keeping a sidebar entry ONLY for the three roles that cannot open the hub (advisor, city/subcity admin — the hub action returns nothing for them and the chrome doesn't render); `/lead/[leadId]/schedule` and `/reschedule` are deleted and folded into the workflow's Schedule tab, which now books AND rebooks. Ergonomics: `CallOutcomeBar` (dial + four outcomes) on the availability step, the ghost queue and the lister-verification queue — the latter two of which had been telling the agent to “dial the party” while showing no number at all, now fixed by adding the awaited party's/lister's contact to their row types; `logListerCall` replaces `markListerUnreachable`; `logGhostCallAttempt` and `logListerVerificationAttempt` take a disposition. Filtering: `QueueScopeFilter` (multi-select sub-city + property type) on both intake queues, with matching server clauses — `ContactAttemptFilters` through the listing relation, `PropertyRequestFilters` via `hasSome` against the brief's list of acceptable types — and an empty selection meaning NO narrowing rather than “match nothing”, so clearing a filter can never silently empty a queue. A brief with no stated sub-city or type stays visible under any scope, the same rule `cityScopeClause` already applied to it. Both stat-tile sets re-count under the scope. **Verification:** `pnpm type-check` and `pnpm test` pass (192 tests, 11 new); `pnpm build` passes with the two deleted routes gone from the route manifest. `pnpm lint` fails identically before and after these changes (a pre-existing `react-hooks` plugin-resolution error in the portal's ESLint config, reproduced on a clean stash) — not introduced here, and its own task. |

**Net effect:** every Critical-severity finding from this review (§3) is now fixed and, for
the SQL fix, actually deployed — not just committed to source. Phase 1's decision has also
been executed (delete+redirect), and Phases 3a (advisor role split) and 3b (advisor
ownership continuity, C2.3 included) are implemented **and deployed** — all four SQL files
listed in `docs/advisor-role-implementation-plan.md` §9's status block were applied to the
live project on 2026-09-23 and verified.

Phase 2's outstanding deploy has now been executed, together with Phase 4's, on
2026-09-24 (see row 8). There is no longer any phase implemented-but-unapplied.

**Observed while verifying that deploy, and left alone deliberately:** a post-apply
`prisma migrate diff` against the live project reports drift on `offers`, `profiles`,
`advisor_profiles`, `listings`, `listing_reports`, `offer_events`,
`offer_advisor_actions`, `lister_verification_tasks` and `recently_viewed` — mostly
missing FKs/indexes and a nullable `profiles.phone_number`. This is the pre-existing
baseline drift CLAUDE.md already warns about ("the live schema and the migration files
are assumed, not guaranteed, to match"), not anything these two phases introduced:
none of `property_requests`, `customer_identities`, `customer_contact_points`, `leads`
or `contact_attempts` appears in that diff. Reconciling it is its own task and carries
its own risk, so it was not attempted here — but it is now measured rather than assumed.

Phase 5 (closure reasons) is implemented and verified but **not yet applied to the live
project** — its Prisma migration and the `partner-app/db/2026-09-24-lead-closure-reason.sql`
mirror both still need running, the mirror after the migration or standalone (it is
idempotent and creates the same objects either way). Until the mirror is applied, the
partner app's `complete_broker_showing` is still the pre-Phase-5 body and will archive a
lead with no reason on file.

Phase 6 (operator ergonomics + route consolidation) is now implemented as well, and is
the one phase with **nothing to deploy**: it adds no table, no column and no enum value,
deliberately (see row 10). Every phase in §17 has therefore been implemented; the only
outstanding deployment in this document is Phase 5's.
