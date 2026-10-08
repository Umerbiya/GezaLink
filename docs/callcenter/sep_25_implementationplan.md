> **SUPERSEDED (2026-10-08).** This document describes the system *before* the brokerage workflow rewrite (leads, contact attempts, call-center roles, per-listing ownership). It is kept as history and is no longer accurate.
> The current model is in [`docs/architecture/workflow.md`](../architecture/workflow.md); how the rewrite was carried out is in `docs/new/implementation_plan/`.

# Call Center / Intake Agent — Audit of the Sep-25 Proposal + Implementation Plan

**Date:** 2026-09-25
**Branch at time of writing:** `portal-audit-fixes`
**Inputs:** the Sep-25 call-center proposal (14 sections + sidebar), the shipped code, `doc/call_center_audit_sep_22.md`, `doc/crm_domain_architecture_third_order_review_sep23.md`, `docs/advisor-role-implementation-plan.md`.
**Method:** every "already exists" and "does not exist" claim below was checked this pass by reading the named file or running a repo-wide grep. Nothing is carried over on trust from the earlier audits.

---

## 0. Verdict in one paragraph

**The proposal's operating model is correct** — receive → identify → deduplicate → qualify → create/update Lead → assign Advisor → monitor handoff is exactly the pipeline the codebase already implements, and the proposal's three self-imposed architectural constraints (no `PropertyInterest` table, no generic CRM `Activity` table, no arbitrary Lead-status buttons) match the decisions already taken and already shipped. **Where it is wrong is in believing most of it is missing.** Roughly 60% of what the proposal describes is built, working, and reachable today — Find-Me, Customer-360, offer-on-behalf advisor resolution, the Lead state-machine guard, call-outcome logging, and a unified hub banner all shipped in the Phase 0–6 work on this branch. The proposal, written without that visibility, would re-create several of them at *new URLs*, which is the single most expensive mistake available here: it would leave two lead lists, two lead details, and two find-me queues live at once — the exact dual-surface class of bug the Sep-22 and Sep-23 audits spent their whole length eliminating. Separately, the proposal **silently drops two live queues** (Ghost Offers, Lister Verification) that are real call-center work, and it **misses the sharpest actual gap in the product**: there is no way for an agent to look a customer up. The genuinely-new, genuinely-correct asks are Callbacks, the unified inbox, interaction history, My Tasks, SLA configuration, and a customer search entry point.

---

## 1. What already exists (do not rebuild)

Verified in the working tree this pass.

| Proposal section | Status | Where it lives today |
|---|---|---|
| §1 Dashboard — "Today's Activity" + SLA counters | **Shipped (partial)** | `getCallCenterWorkstation` (`packages/api/src/call-center-hub.ts`) + `CallCenterHub.tsx` banner: `handledToday` split into conversions/briefs/calls, `waitingOnCall`, and a 4-part SLA total (`attemptsExpiring`, `requestsAging`, `offersBreached`, `chasesOverdue`). One server action, all `count()` — deliberately not five fan-out queries. |
| §2 Intake Queue — tabs + counts + SLA badges | **Shipped (as a 5-tab strip, not one merged table)** | `CallCenterHub.tsx` renders the same banner + tab strip on all five queue pages, each tab carrying a live count and an `urgent` red badge driven by its own SLA predicate. |
| §2 Queue filters — sub-city, property type | **Shipped** | `QueueScopeFilter.tsx`, used by `ContactAttemptQueue.tsx` and `PropertyRequestQueue.tsx`; backed by `getCallCenterSubCities()` scoped to the agent's assigned cities. |
| §3 Intake Workspace — "Existing customer detected" | **Shipped** | `CustomerIdentity` + `CustomerContactPoint` models; `resolveCustomerIdentity()` and `resolveCarriedQualification()` (`packages/api/src/customer-identity.ts`); `captureCustomerContact()` writes the contact point from the intake screen (`ContactAttemptDetail.tsx`). Qualification carries forward across listings and is flagged `qualification_carried_over` so the screen says *confirm, don't re-collect*. |
| §3 Same-listing dedup | **Shipped** | `convertContactAttemptToLead` matches an existing non-terminal Lead on `(listing_id, dedupIdentity)` and converts *onto* it. `getContactAttemptDetail` surfaces a `live_offer` for the same `(listing, identity)`. |
| §3 Workflow strip Interaction → Qualification → Lead → Advisor | **Shipped** | `PipelineProgress.tsx` + `LeadWorkflow.tsx` (tabs Qualify / Availability / Schedule, plus `OfferOnBehalfPanel` and `CloseCasePanel`). |
| §4 Customer Profile (`/customers/[id]`) | **Shipped, as a query not a table** | `getCustomerCaseSummary()` (`packages/api/src/customer-cases.ts`) + `CustomerCaseView.tsx` at `/admin/call-center/customers/[identityId]`. Aggregates leads, offers, attempts and find-me briefs — exactly the "do not introduce a PropertyInterest table" rule the proposal itself states. |
| §5 Lead Queue + the "no arbitrary status buttons" rule | **Shipped** | `/admin/leads` (`getLeads`) is role-scoped: `call_center_agent` → assigned cities, `advisor` → `owning_advisor_id`, `city_admin` → city, `subcity_admin` → `assigned_subcity_admin_id` (stamped at scheduling time, `scheduling.ts`). Leads are ranked `offer > find_me > contact`. The dangerous buttons were gated in Phase 0a: `LeadDetail.tsx:80` computes `isManagedPipeline` and disables Contacted/Convert/Archive past `qualified`, and `updateLeadStatus` now validates the transition server-side independently. |
| §7/§8 Find-Me Requests + Find-Me Intake | **Shipped** | `PropertyRequest` model (structured columns, `city_id` denormalized for scoping, no TTL by design), `LeadSource.find_me`, `/admin/call-center/requests` + `/requests/[requestId]`, `matchPropertyRequestToLead()`, `closePropertyRequest()`, `describeRequirement()`. Exactly the mechanism the third-order review §10 prescribed. |
| §9 Offers Queue + "on-behalf must resolve the advisor" | **Shipped, and the bug named in the proposal is already fixed** | `/admin/call-center/offers`, `getAdvisorOfferQueue`, `OfferAdvisorActions.tsx`, `OfferOnBehalfPanel.tsx`. `submit_offer_on_behalf` now calls `resolve_offer_advisor` and sets `assigned_advisor_id` — `marketplace-app/db/2026-09-23-offer-advisor-assignment.sql`, applied live to Supabase project `axsprpztosatvolqnyvm`. |
| §11 Call outcome vocabulary | **Shipped** | `CallOutcomeBar.tsx` + `packages/api/src/call-disposition.ts` — `connected / no_answer / busy / voicemail`, note required only for `connected`, mapped onto the existing `CallCenterActionOutcome` enum and recorded verbatim in the audit row's `new_value` JSON. |
| §13 Reports | **Shipped (thin)** | `/admin/reports/call-center` → `getCallCenterReport()`: received / converted / expired, avg time-to-convert, per-agent breakdown. `super_admin` + `city_admin` only. |
| "Assign Advisor" | **Shipped, automatic** | `resolve_offer_advisor` (subcity → city → platform tiers) for offers; `Lead.owning_advisor_id` stamped at qualification (Path A) or copied from the accepted offer (Path B) via `resolveOwningAdvisorId()`. `advisor` is a distinct subcity-scoped `UserRole` with its own `AdvisorProfile`. |

Two closures worth recording, because the proposal implicitly assumes they are still open: the standalone `/lead/[leadId]/schedule` and `/reschedule` routes flagged by the Sep-22 audit **no longer exist** (scheduling is inline in `ScheduleStep.tsx`), and the 99 stale `revalidatePath('/dashboard/…')` calls **are all fixed** (zero `/dashboard` references remain in `packages/api/src`).

---

## 2. What the proposal gets wrong

### 2.1 It would fork four surfaces that already exist, by renaming them

The proposal assigns new URLs to shipped screens. Adopting them as written leaves two of each live.

| Proposal URL | Already exists as | Correct action |
|---|---|---|
| `/admin/call-center/inbox` | `/admin/call-center` (attempts) + `/requests` + `/offers` + `/ghost` + `/lister-verification`, unified by the hub tab strip | Add an **All** tab *at the existing root*, don't mint `/inbox` |
| `/admin/call-center/intake/[id]` | `/admin/call-center/[attemptId]` | Keep the path; deepen the screen |
| `/admin/call-center/find-me` + `/find-me/[id]` | `/admin/call-center/requests` + `/requests/[requestId]` | Keep; relabel the **tab** to "Find Me" if the word is preferred — the URL is not the operator-facing surface |
| `/admin/call-center/leads` + `/leads/[id]` | `/admin/leads` + `/admin/leads/[leadId]`, **plus** `/admin/call-center/lead/[leadId]` (the workflow cockpit) | **Do not build a third.** See 2.2 |

A route rename is not free: it invalidates every `revalidatePath` target, every `<Link>`, every bookmark, and the `ROUTE_RULES` prefix-matching in `apps/portal/src/middleware.ts` — for zero operator-visible benefit, since operators navigate by tab label, not by URL.

### 2.2 A call-center Lead Detail would be the third lead-detail surface

There are already two, and the split is deliberate:

- `/admin/leads/[leadId]` → `LeadDetail.tsx` — the **oversight** view. Read-heavy, its write actions gated to pre-`qualified` leads only.
- `/admin/call-center/lead/[leadId]` → `LeadWorkflow.tsx` — the **operational cockpit**. Qualify → Availability → Schedule, plus offer-on-behalf and case closure.

Everything the proposal's §6 asks for (customer block, property block, qualification block, advisor block, SLA, activity timeline, limited actions) is a description of what these two should *show*, not an argument for a third route. The proposal's own constraint — "call center should view, ownership moves to the advisor once assigned" — is already how `getLeads` scopes for `advisor`. **Enrich the two; add no third.**

### 2.3 It drops two live queues entirely

The proposed sidebar has no place for:

- **Ghost Queue** (`/admin/call-center/ghost`) — offers idle ≥48h awaiting a party, worked via a 3-attempt ladder counted from `CallCenterOnBehalfAction(ghost_call_attempt)` rows.
- **Lister Verification** (`/admin/call-center/lister-verification`) — `ListerVerificationTask`, chasing an unresponsive **lister** (not the customer), fed by two triggers (`ghost_ladder`, `availability_check`), with its own `sla_due_at` and `attempt_count`.

Both are call-center work today and both are counted in the hub banner. The lister chase in particular is *the* thing that unblocks a stalled Path-A lead at the availability step. Shipping the proposed sidebar as written would orphan two working queues. They must appear in the final IA.

> Note: §B.1 of the Sep-22 audit proposed collapsing `ListerVerificationTask` into a boolean. The Sep-23 third-order review **rejected** that after re-reading the schema — `attempt_count`, `sla_due_at` and `outcome` cannot live on a timestamp. That rejection stands; do not revisit it.

### 2.4 The intake workspace field list imports requirement fields onto a listing-scoped Lead

§3 asks the agent to collect, on a contact-request intake: *customer intent (rent/buy), property type, preferred location, budget, bedrooms*.

For a **find-me** brief those are correct, and they already exist as typed columns on `PropertyRequest`. For a **contact attempt**, the listing already supplies property type, location and price — writing them again onto the Lead creates a second, divergable copy of facts the `Listing` row owns. This is precisely the "second place qualification data can live and drift" failure the third-order review §8 rejected.

**Correct split:** the intake workspace collects only the *customer-level* facts — `desired_move_in_date`, `occupant_count`, `budget_confirmed`, `qualification_notes` — which is exactly what `qualifyLead` already collects, and which is exactly the set that carries forward across listings. If the customer's stated requirement *diverges* from the listing they rang about, the right action is not to overwrite the Lead's fields; it is **"this isn't it — find me something else"**, which converts the interaction into a `PropertyRequest`. That conversion path does not exist yet and is the most valuable single item in this whole plan (Phase 3).

### 2.5 Two proposed fields belong to the customer, not the Lead

*Preferred communication method* and *language* are stable facts about a person, not about one enquiry. Putting them on `Lead` means re-asking on every listing. They belong on `CustomerIdentity` (which already owns the multi-channel `CustomerContactPoint` set and already knows whether a channel is phone / WhatsApp / Telegram).

### 2.6 "Configurable call outcomes" would undo a deliberate decision

§14 proposes making call outcomes and callback reasons admin-configurable. `packages/api/src/call-disposition.ts` documents at length why the four dispositions are a **closed, client-safe constant** rather than a table: the dial button's options and the server's validation come from one list so they cannot drift, and adding a table would have meant a migration plus a mobile SQL mirror for the lowest-priority phase in the roadmap. The same reasoning applies to callback reasons — ship them as a Prisma enum.

*Working hours* and *notification preferences* are legitimately configurable. *Intake templates* have no evidence of need — defer.

### 2.7 "SLA timer" per row presumes an SLA system that does not exist

There is no SLA entity, and the situation is worse than one module's constants. **Five separate mechanisms are live today:**

| # | Mechanism | Where | Persisted? | Counted in the hub banner? |
|---|---|---|---|---|
| 1 | `OFFER_BREACH_HOURS = 48` | `call-center-hub.ts`, mirroring `offers.ts` | No — computed | Yes (`offersBreached`) |
| 2 | `ATTEMPT_EXPIRY_WARNING_MINUTES = 30` | `call-center-hub.ts` | No — computed off `expires_at` | Yes (`attemptsExpiring`) |
| 3 | `REQUEST_AGING_HOURS = 24` | `call-center-hub.ts`, mirroring `property-requests.ts` `AGING_HOURS` | No — computed | Yes (`requestsAging`) |
| 4 | `ListerVerificationTask.sla_due_at` | schema column | **Yes**, per row | Yes (`chasesOverdue`) |
| 5 | `Lead.sla_due_at` / `sla_breached` / `escalated_at` | schema columns, swept every 5 min by `runSlaBreachCron` (`packages/api/src/cron/sla-breach.ts`) | **Yes**, per row, cron-driven | **No — invisible to the call center entirely** |

Mechanism 5 is the one to be careful with. It is a *different kind of thing* from the other four: it writes state rather than computing a view, it escalates, and it is already surfaced to SubCity Admin and City Admin dashboards (`LeadsTable.tsx`'s `isBreached`). A unified SLA module must **read** it, not replace it, and must not start writing `sla_breached` from a second place.

A unified inbox showing one comparable timer per row, and a §1.3 Normal/Warning/Breached matrix, both require these five to speak one vocabulary first. That is real work and gets its own phase.

### 2.8 Smaller corrections

- **"Awaiting Qualification" / "Unprocessed Interactions" are not queues.** They are `Lead.status IN (new, unlocked, contacted)` — a filter on the lead list, not a fifth table to fan out to.
- **"Mark unreachable" has no state to write to.** `ContactAttemptStatus` is `pending | converted | expired` only. An attempt the agent rang three times and abandoned is indistinguishable from one the cron swept. Needs a real value (Phase 2).
- **"Assign Advisor" as a free agent action conflicts with the resolver.** Advisor assignment is deterministic today (`resolve_offer_advisor`, subcity → city → platform). Allowing an agent to pick freely would silently defeat the load-balancing. Correct shape: resolver by default, **override with a mandatory reason**, which the proposal's own "Assignment reason" field already implies.
- **"Interactions history" must be a read, not a table.** Both prior audits rejected a generic CRM `Activity` table and that rejection stands. Build it as a `UNION`-shaped read across the four existing activity sources — the same technique `getCustomerCaseSummary` already uses successfully.
- **Scoping vocabulary.** `call_center_agent` is scoped by **city** (`CallCenterAssignment`); `advisor` is scoped by **sub-city** (`AdvisorProfile.assigned_sub_city_id`). The proposal's "filter by Subcity" is a *filter*, not a scope — don't let it become one.

---

## 3. What the proposal misses

### 3.1 There is no way to look a customer up — the biggest gap in the product

`/admin/call-center/customers/[identityId]` exists. **`/admin/call-center/customers` does not.** There is no index, no search, and no `searchCustomers`-shaped server action anywhere in `packages/api/src` (grepped). A customer profile is reachable only by following a link from a lead or an attempt that already knows the identity id.

This breaks step 2 of the proposal's own core responsibility — *identify*. When a person rings in cold, the agent's first move is to type the number they are calling from, and today there is nowhere to type it. Everything else in the "existing customer detected" story is built and working behind a door with no handle. **This is Phase 1.**

### 3.2 Callbacks do not exist at all

No entity, no enum, no queue, no field. A grep for `callback` across the API, schema and portal returns only OAuth-callback routes. "Schedule a callback" is one of the two most common outcomes of an intake call and there is nowhere to record it. **Phase 4.**

### 3.3 Other genuine gaps

| Gap | Today | Proposal ref |
|---|---|---|
| Unified **All** view across the five queues | Five separate tables behind five tabs | §2 |
| Interaction history / searchable audit | Four activity sources, none jointly queryable; `getCustomerCaseSummary` does it per-customer only | §11 |
| My Tasks / per-agent follow-up list | Nothing. The banner's `handledToday` is a tally, not a worklist | §12 |
| Dashboard "Recent Activity" timeline | Nothing | §1.5 |
| Lead → Find-Me conversion ("this isn't it, find me another") | Nothing — the two intake channels never meet | implied by §7 |
| Reports depth | received/converted/expired + avg convert time + per-agent. Missing: qualification rate, SLA performance, unreachable rate, closure-reason mix (`LeadClosureReason` is populated and unread by any report) | §13 |
| Call-center settings | Nothing | §14 |

---

## 4. Corrected target IA

Routes marked **new**; everything else exists and keeps its path.

```
CALL CENTER                       /admin/call-center
──────────────────────────────────────────────────────────
Dashboard                         /admin/call-center/overview        [new]

INTAKE
  All                             /admin/call-center?tab=all         [new tab]
  Call Requests                   /admin/call-center
  Find Me                         /admin/call-center/requests
  Offers                          /admin/call-center/offers
  Ghost Offers                    /admin/call-center/ghost
  Lister Chase                    /admin/call-center/lister-verification
  Callbacks                       /admin/call-center/callbacks       [new]

CUSTOMERS
  Customers                       /admin/call-center/customers       [new index + search]
  └ profile                       /admin/call-center/customers/[identityId]
  Interactions                    /admin/call-center/interactions    [new]

LEADS
  Leads                           /admin/leads                       (shared, role-scoped)
  └ oversight detail              /admin/leads/[leadId]
  └ workflow cockpit              /admin/call-center/lead/[leadId]

MY WORK
  My Tasks                        /admin/call-center/tasks           [new]

REPORTS
  Reports                         /admin/reports/call-center         (extend)
  Settings                        /admin/call-center/settings        [new]
```

Two IA notes. The hub banner currently lives on `/admin/call-center` (the Call Requests queue); giving the dashboard its own `/overview` route frees the root to be the inbox proper, and is the one new route worth minting. And `Leads` stays at `/admin/leads` — one lead list, role-scoped, as it is today.

---

## 5. Implementation plan

Phases are ordered by *operator pain per unit of work*, not by section number. Each is independently shippable. Phases 1–4 are the ones that change an agent's day.

---

### Phase 1 — Customer lookup (the missing front door)

**Why first:** everything in §3.1. The identify step has no entry point, and every downstream feature already built (identity, carry-forward, 360) is gated behind it.

**Scope**
1. `searchCustomers(query, opts)` in `packages/api/src/customer-cases.ts`.
   - Match on normalized phone / WhatsApp / Telegram via `CustomerContactPoint.value` (the `@@index([value])` is already there), plus `Profile.full_name` ILIKE and `Profile.phone_number`.
   - Normalize the operator's input through the **existing** helpers in `packages/api/src/customer-identity-keys.ts` — `buildContactKeys(signals)`, `normalizeTelegramIdentifier()`, `splitKeySpaces()` — before matching. An unnormalized lookup silently misses, which is worse than no lookup, and these are the exact functions `resolveCustomerIdentity` writes with, so search and write cannot drift.
   - ⚠️ The `CustomerContactPoint` schema comment says these live in `@Gezalink/core-sdk`. **That comment is stale** — they are in `packages/api/src/customer-identity-keys.ts` (client-safe, no `'use server'`, with `__tests__/customer-identity-keys.test.ts` alongside). Fix the comment while you are here.
   - City-scope rows for `call_center_agent` exactly as `getCustomerCaseSummary` already does; `advisor` and `super_admin` unscoped.
   - Return a lean row: identity id, display name or masked tag, channels, live lead count, last interaction at.
2. `/admin/call-center/customers/page.tsx` — search box + results, each row linking to the existing profile.
3. A global lookup affordance in the hub chrome (`CallCenterHub.tsx`), so an agent mid-call on any queue can type a number without leaving the screen.
4. Handle the "no match" outcome deliberately: offer **create a find-me brief** and **log an interaction** rather than a dead end.

**Non-goals:** no merge/split UI (still deferred, per third-order review §14). No new table.

**Acceptance:** an agent types a phone number in any format the public site accepts, lands on that customer's 360, and sees their prior leads across listings. A number belonging to another city returns nothing for a scoped agent and the full record for `super_admin`.

---

### Phase 2 — Unified inbox + honest intake outcomes

**Why second:** it is the proposal's centrepiece (§2) and the cheapest big win, because all five queue reads already exist and are already scoped.

**Scope**
1. **`All` tab** at `/admin/call-center`. A normalized row projection over the five sources — `{kind, id, customer, subject, received_at, priority, status, assigned_to, sla_state, href}` — assembled as a read model in `call-center-hub.ts`, alongside the counts it already computes. Not a table; not a new entity.
   - Paginate by `received_at`; reuse `QueueScopeFilter` for sub-city / type.
   - Each row deep-links to its existing detail screen. The five per-queue tabs stay exactly as they are — `All` is an addition, never a replacement.
2. **Row actions** on the unified queue: Open, Call (reuse `CallOutcomeBar`), Assign, Schedule callback (lands in Phase 4), Mark unreachable.
3. **`ContactAttemptStatus.unreachable`** — new enum value + Prisma migration. Set by an explicit agent action with a required note; keeps "we rang three times and gave up" distinct from "the 2-hour cron swept it".
   - **The mobile mirror is required here, not optional.** The enum is declared in `marketplace-app/db/2026-07-09-contact-attempts.sql:29` (`create type public."ContactAttemptStatus" …`), so the live type must be altered in that tree too: a new dated SQL file with `alter type public."ContactAttemptStatus" add value 'unreachable';` as a **standalone leading statement** (Postgres refuses `ALTER TYPE … ADD VALUE` inside a transaction block with subsequent use), plus an index entry in `marketplace-app/db/README.md`.
   - **The expiry cron is already safe.** `runContactAttemptExpiryCron` filters `where: { status: 'pending', … }`, so an `unreachable` row is never swept to `expired`. No cron change needed — verify this still holds if you touch that file.
   - Audit the queue/stat/report predicates that currently assume three values: `getPendingContactAttempts`, `getContactAttemptStats`, `getCallCenterWorkstation`'s `attempts` count, and `getCallCenterReport`'s `received/converted/expired` totals. `unreachable` must leave the pending count and gain its own line in the report, not silently vanish.
4. **Priority** as a derived value, not a column: source rank (`offer > find_me > contact`, the `SOURCE_RANK` map already in `getLeads`) × SLA state. Deriving it keeps one definition; a stored column would need a writer at five sites.

**Acceptance:** an agent works a full shift from `/admin/call-center` without changing tabs; a row marked unreachable leaves the pending count and is distinguishable from an expired one in the report.

---

### Phase 3 — Intake workspace depth + Lead ⇄ Find-Me bridge

**Why third:** this is where §2.4's correction becomes a feature rather than a restriction.

**Scope**
1. **"This isn't it — find me something else."** One action on the attempt-detail and lead-workflow screens that creates a `PropertyRequest` from the current interaction: carries the resolved `customer_identity_id`, seeds the requirement from the listing they rang about (type, sub-city, price band as the starting point the agent then edits), and closes or links the originating attempt/lead with `LeadClosureReason.requirements_changed`.
   - This is the correct home for the proposal's intent/type/location/budget/bedrooms field set — on `PropertyRequest`, where those columns already exist and are already typed.
2. **Customer-level preferences** on `CustomerIdentity`: `preferred_channel` (reuse `CustomerContactChannel`) and `preferred_language` (`en | am`, matching the portal's `next-intl` locales). Captured once in the intake workspace, read everywhere.
3. **Intake screen layout** to the proposal's three-column shape, using data that already exists: left = identity + prior leads/offers/attempts (`getCustomerCaseSummary`, already written, currently only rendered on the 360 page); centre = qualification (`qualifyLead`'s existing field set, with the carried-over banner); right = `PipelineProgress` + gated actions.
4. **Advisor assignment override** — surface the resolver's choice with an explicit "reassign" that requires a reason, written to the audit log. Default stays the resolver.

**Acceptance:** a customer who rings about Listing A and doesn't want it leaves the call as a find-me brief carrying their identity and qualification, with no re-interview; the brief appears in the Find Me queue within the agent's city scope.

---

### Phase 4 — Callbacks

**Why fourth:** genuinely new, self-contained, and unblocks the "Awaiting Callback" card and the "Schedule callback" action stubbed in Phase 2.

**Scope**
1. `Callback` model — `customer_identity_id`, optional `lead_id` / `listing_id` / `contact_attempt_id` / `property_request_id` (exactly one context, mirroring `CallCenterOnBehalfAction`'s pattern), `reason` (new `CallbackReason` enum — **enum, not a config table**, per §2.6), `due_at`, `assigned_to_id`, `status` (`scheduled | completed | missed | cancelled`), `notes`, `created_by_id`, `completed_at`.
2. Prisma migration + the mirrored dated SQL in `marketplace-app/db/` **only if** mobile needs to read it — otherwise portal-only, no mirror. Decide explicitly rather than mirroring by reflex.
3. `/admin/call-center/callbacks` — sections Due now / Overdue / Today / Upcoming / Completed. Actions: Call (`CallOutcomeBar`), Reschedule, Complete, Mark unreachable.
4. Wire into the hub: sixth tab, a `callbacksDue` count, and `callbacksOverdue` into the SLA total.

**Acceptance:** a callback scheduled from any intake screen appears in the agent's Due-now section at its due time and in the hub's SLA count once overdue.

---

### Phase 5 — SLA unification + dashboard

**Why fifth:** prerequisite for the proposal's §1.3 matrix and for any honest SLA reporting; §2.7 explains why it cannot be skipped.

**Scope**
1. **One SLA module** — `packages/api/src/call-center-sla.ts`, client-safe and constant-based (no `'use server'`; same posture as `call-disposition.ts`, `lead-closure.ts` and `find-me-requirement.ts`), with `__tests__/call-center-sla.test.ts` alongside it per the repo's convention for pure modules. Per queue kind: warning threshold, breach threshold, and `slaState(kind, timestamps) → 'normal' | 'warning' | 'breached'`.
2. **Fold in the five mechanisms from §2.7, each in its own way:**
   - Mechanisms **1–3** (`OFFER_BREACH_HOURS`, `ATTEMPT_EXPIRY_WARNING_MINUTES`, `REQUEST_AGING_HOURS`): delete the literals from `call-center-hub.ts` and the mirrored ones in `offers.ts`, `contact-attempts.ts` and `property-requests.ts`; import from the module instead.
   - Mechanism **4** (`ListerVerificationTask.sla_due_at`): keep the column as the persisted per-row truth; the module reads it rather than recomputing.
   - Mechanism **5** (`Lead.sla_due_at` / `sla_breached` / `escalated_at`): **read-only from this module.** `runSlaBreachCron` stays the sole writer of `sla_breached`/`escalated_at` — do not add a second write path. Surface the flag in the call-center inbox and matrix so an escalated lead stops being invisible to the agents working it, and confirm the SubCity/City Admin `LeadsTable.tsx` `isBreached` rendering is unchanged.
3. **Dashboard** at `/admin/call-center/overview`: the existing banner, plus the §1.3 Normal/Warning/Breached matrix (one grouped query per kind), Today's Activity (extend `getCallCenterWorkstation`'s `handled` block), My Active Intake, and a Recent Activity timeline.
4. **Recent Activity** is a read over existing rows — attempt conversions, qualifications, advisor assignments, on-behalf actions, closures — not a new log table.

**Acceptance:** every SLA number on every call-center screen resolves through one module; changing a threshold is a one-line edit with no screen left behind; `grep -rn "BREACH_HOURS\|AGING_HOURS\|EXPIRY_WARNING" packages/api/src` returns only `call-center-sla.ts`; `runSlaBreachCron` is still the only writer of `Lead.sla_breached`.

---

### Phase 6 — Interactions history + My Tasks

**Scope**
1. `/admin/call-center/interactions` — a `UNION`-shaped read across `ContactAttempt`, `CallCenterOnBehalfAction`, `OfferAdvisorAction`, `ListerVerificationTask` attempts and (post-Phase-4) `Callback`. Filters: customer, agent, date range, type, outcome, lead, property. **Read model only** — no generic `Activity` table, per §2.8 and both prior audits.
2. `/admin/call-center/tasks` — the actor's own open work, assembled from existing predicates: qualification pending (`Lead.status IN (new, unlocked, contacted)` where they converted it), callbacks due, unreachable follow-ups, missing contact details (attempt with no resolved identity), advisor assignment pending, offer verification, escalations.

**Acceptance:** an agent can answer "have we ever spoken to this person, and what happened" from one screen, and "what is on my plate" from another, without opening five queues.

---

### Phase 7 — Reports + settings

**Scope**
1. **`getCallCenterReport()` (`packages/api/src/reports.ts:370`) currently measures `ContactAttempt` and nothing else** — received / converted / expired, avg time-to-convert, per-agent. Find-me briefs, offers, ghost chases, lister chases and (post-Phase-4) callbacks contribute zero to it, so an agent who spent a shift on find-me work reads as idle. Extend it to cover all channels, and add: qualification rate, SLA performance by queue (from Phase 5's module), unreachable rate, find-me match rate, callback completion rate, advisor handoff counts.
2. **Closure-reason mix.** `LeadClosureReason` is written today and read by the customer-360 (`CustomerCaseView.tsx`), the close panel and `LeadDetail.tsx` — but **by no report**. Aggregating it is the single highest-value addition here: it is the only data that separates "we lost them on price" from "we never reached them."
3. Report access currently excludes `call_center_agent` (`/admin/reports/call-center` redirects anyone who is not `super_admin` or `city_admin`). Decide deliberately: give agents their **own** numbers (self-scoped) while leaving team comparisons to `city_admin`+.
4. `/admin/call-center/settings` — working hours, notification preferences. **Not** call outcomes, **not** callback reasons (enums, §2.6). Intake templates: defer until asked for twice.
5. `ROUTE_RULES` + `Sidebar.tsx` entries for every new route, matching the Phase-4 IA. Note the existing precedence rule: `/admin/call-center/offers` and `/customers` must keep preceding the generic `/admin/call-center` rule — first match wins.

---

### Phase 8 — Removal and cleanup

Everything here is a deletion or a consolidation. It runs **last** because several items only become removable once their replacement has shipped above.

**8.1 — Remove the duplicated audit document.** `doc/call_center_audit_sep_22.md` and `docs/call_center_audit_sep_22.md` are byte-identical. The repo has both a `doc/` and a `docs/` tree; `docs/` is the one the third-order review and the advisor plan cite. Delete the `doc/` copy, move this plan's siblings under `docs/callcenter/`, and leave a one-line pointer if any link would break.

**8.2 — Retire the legacy Lead write path.** Phase 0a *gated* `LeadDetail.tsx`'s Unlock / Contacted / Convert / Archive buttons behind `isManagedPipeline` and added a server-side transition guard — but the third-order review §13 filed the write path itself as **REMOVE**, replaced by "read-only view + links into the real workflow." Once Phase 3's cockpit is complete, finish the job: delete the buttons, keep `updateLeadStatus` only for the paths that still legitimately call it, and link out to `/admin/call-center/lead/[leadId]`. Verify no remaining caller before deleting the action.
- *Do not do this before Phase 3* — the cockpit must be able to do everything the buttons could, first.

**8.3 — Collapse the four hardcoded SLA constants.** Superseded by Phase 5's module; delete `OFFER_BREACH_HOURS`, `ATTEMPT_EXPIRY_WARNING_MINUTES` and `REQUEST_AGING_HOURS` from `call-center-hub.ts` and the mirrored literals in `offers.ts`, `contact-attempts.ts`, `property-requests.ts`.

**8.4 — 🛑 RETRACTED. Do not delete anything in `commission.ts`.**

An earlier draft of this plan carried forward the third-order review's "delete `computeCommissionSplit` — zero callers" item. Re-verified this pass:

- **`computeCommissionSplit` does not exist** anywhere in the repo. The name is stale.
- The function that *does* exist, `computeCommissionFromRule` (`packages/api/src/commission.ts:45`), is **live and load-bearing**: called by `transactions.ts:233` (the deal-close flow) and `finance.ts:520`, with its own test suite at `__tests__/commission.test.ts`.

Deleting on the strength of the old note would have broken deal closing. The lesson generalizes: **re-grep every "dead code" claim inherited from the Sep-22/Sep-23 audits against the current tree before acting on it** — the codebase has moved since they were written.

The larger `CommissionSetting` / `/admin/commission` question (third-order review Phase 1: delete+redirect vs. relabel-as-legacy) is a **product decision, still open**, and stays out of scope here.

**8.5 — Sweep the stale worktree.** `.kilo/worktrees/chartreuse-naranja/` holds a full pre-migration copy of the repo, including older `call-center/` components and an obsolete `listing-contact.tsx`. It has already caused one false "live caller" reading during the third-order review's dead-code grep. Remove it, or add it to the search-exclusion config so it stops polluting audits.

**8.6 — Explicitly do NOT remove**, despite appearing on earlier lists:
- `ListerVerificationTask` and its API/panel — §2.3. The boolean-flag proposal is rejected and stays rejected.
- The four separate activity tables — merging them into a generic CRM `Activity` table is rejected by all three audits. Phase 6 gives the unified *read* without the unified table.
- `/admin/call-center/ghost` and `/lister-verification` as routes — they are tabs on the hub and must stay in the IA.
- `SchedulingView.tsx` — looks orphaned but is used by `ScheduleStep.tsx`. All 19 call-center components were checked this pass; **none are dead**.

**Acceptance:** `grep -rn "/dashboard" packages/api/src` stays empty; no component in `apps/portal/components/call-center/` is unreferenced; one copy of each audit document; `pnpm type-check` and `pnpm build` clean.

---

## 6. Sequencing and dependencies

```
Phase 1 (customer lookup)   ─┐
Phase 2 (unified inbox)     ─┼─► independent, ship in any order
Phase 4 (callbacks)         ─┘   (Phase 2's "schedule callback" action stubs until 4 lands)
                                  │
Phase 3 (intake depth)  ────────► depends on Phase 1 (identity resolution in the workspace)
                                  │
Phase 5 (SLA + dashboard) ──────► depends on Phase 2 (row-level sla_state) and Phase 4 (callback SLA)
                                  │
Phase 6 (history + tasks) ──────► depends on Phase 4 (callbacks are a task source)
                                  │
Phase 7 (reports + settings) ───► depends on Phase 5 (SLA numbers)
                                  │
Phase 8 (removal)         ──────► 8.2 depends on Phase 3; 8.3 on Phase 5; rest independent
```

**Schema changes, total:** three. `ContactAttemptStatus.unreachable` (Phase 2), `CustomerIdentity.preferred_channel` + `preferred_language` (Phase 3), and the `Callback` model + `CallbackReason` enum (Phase 4). Everything else is read models, component work, and deletions.

**Standing constraints for every phase** — carried from the shipped architecture, not re-litigated here:
- No `PropertyInterest` table. No generic CRM `Activity` table. No second "current requirement" object on `CustomerIdentity`.
- `Lead` stays listing-scoped.
- Server Actions return `ServerActionResult<T>` and never throw to the client.
- Any schema change gets a Prisma migration **and** a decision (recorded, not skipped) about whether `marketplace-app/db/` needs a mirrored dated SQL file plus a `README.md` index entry.
- Every new route needs both a `ROUTE_RULES` entry in `apps/portal/src/middleware.ts` and a `Sidebar.tsx` entry, with the existing first-match-wins prefix ordering respected.

---

## 7. Repo conventions this work must follow

Verified against the tree this pass. These are the things most likely to be got wrong by someone implementing from the phase list alone.

### 7.1 The admin surface is English-only — do not add i18n to it

`grep -rln "useTranslations\|getTranslations"` returns **zero** files under `apps/portal/src/app/[locale]/admin` and zero under `apps/portal/components/call-center`. Every admin string is a hardcoded English literal. `next-intl` is used only on the `(public)` marketplace and `auth` route groups.

New call-center screens follow the admin convention: **plain English literals, no `t()` calls, no message-catalog entries.** The `[locale]` segment stays in the URL because the middleware requires it, but it does not imply translation here. Adding `useTranslations` to one new admin screen would make it the only translated admin screen in the app — worse than consistent English.

### 7.2 Read the Next.js docs before writing route or Server Action code

Per `AGENTS.md`: this Next.js version has breaking changes from what you may expect. Read the relevant guide under `node_modules/next/dist/docs/` before adding routes, `page.tsx` signatures, or Server Actions, and heed deprecation notices. This applies to every new route in Phases 1–7.

### 7.3 Pure modules get a colocated vitest file

The codebase has a strong, consistent pattern: client-safe logic modules with **no** `'use server'` live in `packages/api/src/*.ts` and get a test in `packages/api/src/__tests__/*.test.ts`. Existing examples — `call-disposition.ts`, `lead-closure.ts`, `find-me-requirement.ts`, `customer-identity-keys.ts`, `commission.ts` — all have one.

New modules this plan introduces that must follow it: `call-center-sla.ts` (Phase 5), and the callback-reason vocabulary if it grows any logic beyond a bare enum (Phase 4).

```bash
pnpm --filter @Gezalink/api test -- call-center-sla.test.ts
```

### 7.4 If any phase adds a cron, register it in two places

Phase 4 may want an overdue-callback sweep. `vercel.json`'s schedules are **inert** — the portal deploys to Cloudflare Workers. A new cron needs all three of:

1. `packages/api/src/cron/<name>.ts` — the logic, exported as a plain async function.
2. `apps/portal/src/app/api/cron/<name>/route.ts` — the handler, authenticating via the `x-cron-secret` header (these routes are excluded from the middleware matcher).
3. **Both** `apps/portal/wrangler.jsonc`'s `triggers.crons` **and** `apps/portal/cron-entry.ts`'s `CRON_ROUTES` map — registering in only one means the job never fires in production.

Prefer *not* adding one: a callback queue that computes "overdue" as `due_at < now()` at read time needs no cron at all. Only add one if callbacks must trigger notifications.

### 7.5 `revalidatePath` targets `/admin/...`, never `/dashboard/...`

Phase 0c fixed 99 stale calls across 25 files; `grep -rn "/dashboard" packages/api/src` is currently clean. Every new mutating Server Action must revalidate the real route. Keep that grep empty — it is the acceptance check in Phase 8.

### 7.6 Decide the role list for every new route explicitly

`HUB_ROLES` in `call-center-hub.ts` is `['super_admin', 'call_center_agent']` — advisors and admins reaching `/admin/call-center/offers` directly get `null` back and render no hub chrome (deliberate: a tab strip whose other tabs all 403 is worse than none). Each new route in the Phase-4 IA needs a stated answer for six roles — `super_admin`, `city_admin`, `subcity_admin`, `city_finance`, `call_center_agent`, `advisor` — in three places that must agree:

| Layer | File | What it does |
|---|---|---|
| Route gate | `apps/portal/src/middleware.ts` `ROUTE_RULES` | First match wins; the `/admin` catch-all is broad by design |
| Nav visibility | `apps/portal/components/layout/Sidebar.tsx` `allowedRoles` | Cosmetic only — not a security boundary |
| Real enforcement | the Server Action itself | **This is the actual access control.** Middleware is a convenience gate |

Suggested starting point, to be confirmed rather than assumed: `/customers` and `/interactions` match the existing `/customers/[identityId]` rule (`super_admin`, `call_center_agent`, `advisor`); `/callbacks`, `/tasks`, `/overview` and `/settings` are agent-and-super-admin like the rest of the hub.

### 7.7 Verification loop for every phase

```bash
pnpm type-check
pnpm --filter @Gezalink/api test
pnpm lint
pnpm --filter @Gezalink/portal build     # catches broken routes and missing props
```

And after any schema change: `pnpm db:generate` before anything else compiles.

### 7.8 Re-grep inherited claims before acting on them

Phase 8.4 is the cautionary tale: a "zero callers, safe to delete" item inherited from the Sep-23 review named a function that no longer exists, while the function that replaced it is called from the deal-close path. The Sep-22 and Sep-23 audits are excellent on architecture and stale on specifics — the tree has moved. **Any inherited claim of the form "X is dead" or "Y does not exist" gets re-grepped before it becomes a deletion.**

---

## 8. Build order — the ordered execution plan

§5 defines *what* each phase contains and §6 states the dependency graph. This
section linearizes them into the order the work is actually done, adds the
**Phase 0** foundation the graph assumes but never names, and gives every step an
entry condition and an exit gate so a phase cannot be declared done on a feeling.

Read §5 for scope. Read this for sequence.

### 8.1 The order

| # | Phase | Entry condition | Why it sits here |
|---|---|---|---|
| **0** | **Foundation** | none | Repairs the verification loop every later phase is graded by, and clears the two sources of false grep results (duplicated docs, stale worktree) before anyone greps for real. Zero behaviour change. |
| 1 | Customer lookup | Phase 0 | No dependency, highest operator pain. Every identity feature already built is unreachable without it (§3.1). |
| 2 | Unified inbox + `unreachable` | Phase 0 | No dependency. First of the three schema changes. Its "Schedule callback" action ships **disabled** with a Phase-4 marker rather than absent, so the row-action set does not change shape twice. |
| 3 | Intake depth + Lead ⇄ Find-Me bridge | **Phase 1** | Needs identity resolution live in the workspace. Second schema change. Highest single-item value in the plan (§2.4). |
| 4 | Callbacks | Phase 0 | Independent of 1–3, but scheduled after them because it is the *stub-filler*: it lights up Phase 2's disabled action and Phase 3's intake screen in one pass. Third and final schema change. |
| 5 | SLA unification + dashboard | **Phases 2 and 4** | Needs the inbox's row-level `sla_state` (2) and the callback SLA (4) to exist before one vocabulary can cover all six queues. |
| 6 | Interactions history + My Tasks | **Phase 4** | Callbacks are both an interaction source and a task source; building either read before 4 means building it twice. |
| 7 | Reports + settings | **Phase 5** | Every number it adds — SLA performance by queue — resolves through Phase 5's module. |
| 8 | Removal and cleanup | **8.2 → Phase 3; 8.3 → Phase 5** | Deletions only become safe once their replacement ships. The independent items (8.1, 8.5) have been **pulled forward into Phase 0**; what remains here is 8.2, 8.3 and the final sweep. |

Two deviations from §5's numbering, both deliberate:

- **Phase 4 moves behind Phase 3.** §6 marks 1, 2 and 4 as freely orderable. Doing
  4 last of the three collapses two stubs (Phase 2's row action, Phase 3's intake
  screen) into one wiring pass instead of two.
- **Phase 8.1 and 8.5 move to Phase 0.** They are housekeeping with no dependency
  on anything, and leaving them until last means every phase in between greps a
  tree containing a duplicated audit document and a 19 MB pre-migration copy of
  the repo — the exact condition that produced the §8.4 false positive.

### 8.2 Phase 0 — Foundation

**Goal:** make the verification loop real and the repo honest to grep. No new
route, no new component, no schema change, no behaviour change.

**0.1 — Record the baseline.** Run the §7.7 loop and record the result, so a later
"this was already broken" claim is checkable rather than remembered. Captured this
pass:

| Command | Baseline |
|---|---|
| `pnpm type-check` | ✅ 5/5 tasks pass |
| `pnpm test` | ✅ 18 files, 192 tests pass |
| `pnpm lint` | ❌ **`@Gezalink/portal` exits 2 — config error, no files linted** |
| `pnpm --filter @Gezalink/portal build` | ✅ green |

**0.2 — Repair `pnpm lint` for the portal.** It has not been running. §7.7 lists
`pnpm lint` as a gate for every phase, and on this app that gate was passing by
not executing. Two independent faults, both fixed in
`apps/portal/eslint.config.mjs`:

**Fault 1 — the config was rejected outright.** ESLint aborted with
`A configuration object specifies rule "react-hooks/set-state-in-effect", but could
not find plugin "react-hooks"` (exit 2, zero files linted). In flat config a plugin
is visible only to config objects the plugin's own object covers.
`eslint-config-next/core-web-vitals` declares `react-hooks` inside an object scoped
`files: ["**/*.{js,jsx,mjs,ts,tsx,mts,cts}"]`, while the local rule-override object
carried **no `files` key** and so applied universally — including to files that
plugin object does not cover. Fix: give the override object the same `files` scope.

**Fault 2 — with the config repaired, ESLint OOMed.** `FatalProcessOutOfMemory`
after 3m49s against the default 2 GB heap. Cause: `globalIgnores` lists only the
stock Next outputs (`.next`, `out`, `build`) and predates this app's move to
`@opennextjs/cloudflare`. `.open-next/` (~182 MB of bundled worker JS), `.wrangler/`
and `.turbo/` were all being linted. All three are gitignored build artefacts.
Fix: add them to `globalIgnores`. Runtime drops from an OOM crash to **36s**.

**What repairing it revealed — 5 pre-existing errors, all outside this plan's
scope.** They are in `apps/portal/components/marketplace/` (the public marketplace,
not the call-center surface) and are React Compiler rules from the newer
`react-hooks` plugin firing on deliberate idioms:

| File | Line | Rule class |
|---|---|---|
| `next-viewing-banner.tsx` | 78 | impure call during render (`Date.now()` in JSX) |
| `notifications-list.tsx` | 45 | latest-ref write during render |
| `notifications-list.tsx` | 118, 129 | self-recursive `useCallback` (session-recovery replay) |
| `schedule-viewing-sheet.tsx` | 58 | latest-ref write during render |

**Deliberately not fixed here, and deliberately not downgraded to warnings.**
Fixing them means changing session-recovery and notification behaviour on a
different surface from this plan; downgrading them would recreate the exact
invisibility Phase 0 exists to remove. They are recorded as a standing known
failure and belong to the marketplace workstream, not to the call-center phases.

**0.3 — Consolidate the documentation tree** (was §5 Phase 8.1). `doc/` and `docs/`
both exist; `doc/call_center_audit_sep_22.md` and `docs/call_center_audit_sep_22.md`
are byte-identical (`md5 0696892e…`). `docs/` is the tree the third-order review and
the advisor plan cite. Delete the `doc/` duplicate, `git mv` the remaining `doc/`
contents into `docs/`, and retire the `doc/` tree so there is exactly one home.

**0.4 — Stop `.kilo/worktrees/` polluting searches** (was §5 Phase 8.5). It holds a
19 MB pre-migration copy of the repo, is untracked, and is **not** in `.gitignore` —
so it is invisible to `git status` but fully visible to `grep -rn`. It has already
produced one false "live caller" reading (§8.4). Add it to `.gitignore` so
ripgrep-class tools skip it by default. **Do not delete it** — it is the user's
worktree, not a build artefact; removal is their call, and ignoring it is
sufficient to fix the audit problem.

**0.5 — Fix the stale schema comment.** `packages/database/prisma/schema.prisma:1668`
points `normalizeTelegramIdentifier` at `@Gezalink/core-sdk`. It lives in
`packages/api/src/customer-identity-keys.ts`. Phase 1 depends on an implementer
finding those helpers; a comment sending them to the wrong package is how an
unnormalized lookup gets written.

**0.6 — Settle the route→role matrix before any route exists** (§7.6). Recording it
now means Phases 1–7 add routes against a decision rather than inventing one each
time. First match wins in `ROUTE_RULES`, so placement matters as much as content:

| Route | Phase | Roles | `ROUTE_RULES` action |
|---|---|---|---|
| `/admin/call-center?tab=all` | 2 | — | **None.** Same route; a query param is not a rule. |
| `/admin/call-center/customers` (index) | 1 | `super_admin`, `call_center_agent`, `advisor` | **None.** The existing `/admin/call-center/customers` prefix rule already covers the index. |
| `/admin/call-center/callbacks` | 4 | `super_admin`, `call_center_agent` | **None** — identical to the generic `/admin/call-center` rule. |
| `/admin/call-center/overview` | 5 | `super_admin`, `call_center_agent` | **None** — identical to the generic rule. |
| `/admin/call-center/tasks` | 6 | `super_admin`, `call_center_agent` | **None** — identical to the generic rule. Advisors are deliberately excluded: an advisor worklist belongs on the advisor surface, not inside call-center hub chrome they cannot render (`HUB_ROLES`). |
| `/admin/call-center/interactions` | 6 | `super_admin`, `call_center_agent`, `advisor` | **New rule, placed before** the generic `/admin/call-center` rule — same reasoning as the existing `/customers` carve-out. |
| `/admin/call-center/settings` | 7 | `super_admin` | **New rule, placed before** the generic rule. Working hours are a team-level config; an agent editing the team's SLA-adjacent settings is not the intent. Agents keep per-user notification prefs on the existing `/admin/settings`. |
| `/admin/reports/call-center` | 7 | add `call_center_agent`, self-scoped | **New rule, placed before** `/admin/reports` (which is `super_admin`, `city_admin`, `city_finance`). Self-scoping is enforced in `getCallCenterReport`, not the middleware. |

Useful consequence: **four of the seven new routes need no middleware change at
all.** Only `/interactions`, `/settings` and the reports grant do, and all three are
insertions *above* an existing rule. Sidebar entries (`allowedRoles`) must mirror
this table exactly; the Server Action remains the real enforcement in every case.

**0.7 — Re-grep the inherited claims** (§7.8). Before Phase 8 acts on any of them.
Verified this pass: `computeCommissionSplit` — **does not exist**, name is stale;
`computeCommissionFromRule` (`packages/api/src/commission.ts`) — **live**, called
from `transactions.ts` and `finance.ts`, tested. §8.4's retraction stands. No
further deletions inherited from Sep-22/Sep-23 are actioned without a fresh grep
recorded in the phase that acts on them.

**Phase 0 exit gate — result**

| Check | Expected | Result |
|---|---|---|
| `pnpm type-check` | green | ✅ 5/5 tasks |
| `pnpm test` | green | ✅ 20 files, 213 tests (`api` 192, `core-sdk` 21) |
| `pnpm --filter @Gezalink/portal build` | green | ✅ |
| `pnpm lint` | **executes** on the portal | ✅ 36s, 188 problems — **5 errors, 183 warnings** |
| `git ls-files doc/ \| wc -l` | `0` — one documentation tree | ✅ `0` |
| `grep -c '^\.kilo/' .gitignore` | ≥1 | ✅ |
| `grep -c core-sdk packages/database/prisma/schema.prisma` | `0` | ✅ `0` |

**`pnpm lint` exits 1 and that is the honest baseline**, not a green one. The gate
for Phases 1–8 is therefore *"no new lint error beyond the 5 itemized in 0.2"*, not
*"lint green"* — a green gate here would only be obtainable by suppressing findings.
Re-state the count when a phase closes; if it is not 5, the phase added one.

### 8.3 Per-phase ritual

Applies identically to Phases 1–8; not restated in each.

1. **Before writing route or Server Action code** — read the relevant guide under
   `node_modules/next/dist/docs/` (§7.2, `AGENTS.md`). This Next.js version has
   breaking changes from what you may assume.
2. **Admin surface is English-only** — hardcoded literals, no `useTranslations`,
   no catalog entries (§7.1).
3. **Schema change?** — Prisma migration, then `pnpm db:generate` before anything
   compiles, then a **recorded decision** (not a skipped one) on whether
   `marketplace-app/db/` needs a mirrored dated SQL file plus a `README.md` index
   entry. Three phases have one: 2, 3, 4. No other phase may add a fourth without
   amending this plan.
4. **New pure module?** — colocated `packages/api/src/__tests__/<name>.test.ts`
   (§7.3).
5. **New mutating action?** — `revalidatePath('/admin/…')`. `grep -rn "/dashboard"
   packages/api/src` stays empty (§7.5).
6. **New route?** — `ROUTE_RULES` + `Sidebar.tsx` per the 0.6 table, with Server
   Action enforcement as the real gate (§7.6).
7. **Exit gate** — `type-check`, `test` and `build` green; `lint` still at exactly
   the 5 pre-existing errors from 0.2 and no more; plus the phase's own acceptance
   criterion from §5 demonstrated, not asserted.
8. **Standing constraints** (§6) hold in every phase: no `PropertyInterest` table,
   no generic CRM `Activity` table, no second requirement object on
   `CustomerIdentity`, `Lead` stays listing-scoped, Server Actions return
   `ServerActionResult<T>` and never throw to the client.

### 8.4 Running totals

- **Schema changes: 4**, not 3 — Phase 7 adds one more than this section
  originally projected: `SystemConfiguration.call_center_working_hours`
  (nullable `Json`, display-only, no mobile mirror — see Phase 7 note below).
  The other three stand as planned, all in Phases 2–4 —
  `ContactAttemptStatus.unreachable`, `CustomerIdentity.preferred_channel` +
  `preferred_language`, and `Callback` + `CallbackReason`. Phases 0, 1, 5, 6, 8
  add none.
- **New routes: 7** (§4), of which **3** need a `ROUTE_RULES` insertion (0.6).
- **New cron jobs: 0 preferred.** Phase 4 computes overdue as `due_at < now()` at
  read time. If one becomes unavoidable it needs all three registrations in §7.4 —
  `vercel.json` is inert on this deploy target.

### 8.5 Phase 7 — done

Implemented on `portal-audit-fixes`, re-verified against the tree this pass:

- **`getCallCenterReport()`** (`packages/api/src/reports.ts`) now covers every
  channel, not just `ContactAttempt`: `findMe` (received/matched/closed),
  `callbacks` (scheduled/completed/missed/cancelled), `leads`
  (total/qualified — the qualification rate), `closureReasons` (the
  `LeadClosureReason` mix the column's own schema comment says is "the only
  reason this column exists"), `advisorHandoffs` (leads grouped by
  `owning_advisor_id`), and `slaSnapshot` — current backlog per queue through
  the Phase 5 vocabulary (`call-center-sla.ts`), covering attempts, find-me,
  offers, lister chases and callbacks. Unreachable rate and every other rate
  are computed client-side from raw counts, same convention `convRate`
  already used.
- **Agents get their own numbers.** `call_center_agent` is now admitted by a
  call-center-report-specific scope resolver (`resolveCallCenterReportScope`,
  separate from `resolveScope()` above, which stays admin-only for every other
  report on this page): team-wide totals scoped to the agent's own assigned
  cities (same city-scoping a `city_admin` gets), but `perAgent` filtered down
  to their own row only (`selfScoped: true`) — never a teammate comparison.
  `/admin/reports/call-center` gained a `ROUTE_RULES` insertion ahead of the
  generic `/admin/reports` rule; the sidebar's `Reports` entry stays
  admin-only, agents reach it via a new `My Performance` entry that links
  straight past the (still admin-gated) `/admin/reports` catalog.
- **`/admin/call-center/settings`** — new route, `super_admin` only (0.6).
  Working hours only, per the plan: `{timezone, start, end, days}` on
  `SystemConfiguration` (reusing its existing append-only-versioned
  `updateSystemConfig` action from `leads.ts`, alongside `call_center_phone`
  et al.), edited via a new `CallCenterSettingsForm`. **Call outcomes and
  callback reasons stay enums, untouched** (§2.6). **Notification
  preferences are NOT a second store** — the settings page links to the
  existing per-user `/admin/settings/account` (`Profile.notification_prefs`)
  instead, per 0.6's explicit call. Intake templates: still deferred, no
  demand recorded twice yet. The field is display-only today — nothing reads
  it to gate intake or SLA math — and is deliberately not mirrored to
  `marketplace-app/db/`: no mobile surface has a call-center concept to read
  it for.
- **Hub chrome + sidebar**: `CallCenterHub` takes an optional `role` prop
  (every call-center page now passes `actor.role`) and renders a `Settings`
  link only for `super_admin`, alongside a `settings` entry in
  `NON_QUEUE_SECTIONS` so it doesn't light up the `Call Requests` tab.
  Sidebar gained `CC Settings` (`super_admin`) and `My Performance`
  (`call_center_agent`).
- **Exit gate**: `pnpm type-check`, `pnpm test` (212 `api` tests, unchanged
  count — no new test file for this phase's read-model additions, see below)
  and `pnpm --filter @Gezalink/portal build` all green; `pnpm lint` holds at
  exactly the 5 pre-existing errors from 0.2 (one new warning, an
  `any` in a `catch` block — the same pattern `SystemConfigForm.tsx` already
  carries, not a new class of problem).
- **Not done, deliberately deferred**: no colocated test file for the report
  extension (it is 'use server' glue over existing, already-tested queries —
  `call-center-sla.ts`'s own state functions are the pure logic and already
  have coverage — rather than a new pure module per §7.3's rule). CSV export
  stayed scoped to `perAgent`, unchanged; the new sections (find-me,
  callbacks, closure reasons, advisor handoffs, SLA snapshot) are
  screen-only. Revisit if an operator asks for the export to cover them.
