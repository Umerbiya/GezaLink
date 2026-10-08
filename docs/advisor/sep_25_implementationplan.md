> **SUPERSEDED (2026-10-08).** This document describes the system *before* the brokerage workflow rewrite (leads, contact attempts, call-center roles, per-listing ownership). It is kept as history and is no longer accurate.
> The current model is in [`docs/architecture/workflow.md`](../architecture/workflow.md); how the rewrite was carried out is in `docs/new/implementation_plan/`.

# Advisor Module — Review & Phased Implementation Plan

**Date:** 2026-09-25
**Branch at time of writing:** `portal-audit-fixes` (HEAD `58f3726`)
**Input reviewed:** the "ADVISOR" module spec (19 screens, `/advisor/*` route tree, advisor sidebar).
**Predecessor:** `docs/advisor-role-implementation-plan.md` (2026-09-23). That plan built the **role** — enum value, `AdvisorProfile`, subcity scoping, resolver cutover, `Lead.owning_advisor_id`, workload hand-over. It is implemented and deployed. This document is about the **workspace** the role still doesn't have.

No code was changed to produce this document. Every "today" claim below was verified against the working tree at `58f3726`.

---

## 0. Headline verdict

The core premise is **correct and already matches the schema**:

> "The advisor owns the customer relationship; the advisor is not the physical showing representative."

That distinction is not aspirational — it is already load-bearing in the data model. `Lead.owning_advisor_id` (case owner) and `ShowingRequest.assigned_rep_id` / `Lead.assigned_subcity_admin_id` (who physically attends) are deliberately separate columns with a schema comment saying exactly this (`packages/database/prisma/schema.prisma:1834-1847`). The spec's instinct to keep the showing-rep cascade intact is right.

The spec is also right on its three self-imposed architectural restraints, and those are the most valuable sentences in it:
- qualification carry-forward should be a **snapshot, not shared mutable state** → already true (`qualification_source_lead_id`, `schema.prisma:1884`);
- negotiation should be **a filter on Offers, not a new backend concept** → correct, adopt as written;
- customer continuity should come **without a `PropertyInterest` entity** → already true (`packages/api/src/customer-cases.ts` is a query, not a table).

**Where the spec is wrong is scope, not direction.** It proposes 19 routes under a new `/advisor` tree. Of those:

| | Count | |
|---|---|---|
| Already built and already reachable by `advisor` | 3 | Customers, Customer Detail, Activity |
| Already built, blocked only by a role gate | 4 | Offers queue, Showings, Showing Detail, Leads list |
| Genuinely missing and genuinely needed | 4 | Dashboard, **Case workspace**, Offer/Negotiation detail, Follow-ups |
| Needs redesign — the spec models an entity that does not and should not exist | 2 | Availability workspace, Availability Detail |
| Should be **removed** from the plan | 6 | Negotiations page, Agreements page, Availability Detail route, Deals-as-advisor-route, "working hours", "specializations/service areas" |

**The single most important finding:** an advisor can be handed a case at qualification and *cannot work it*. `getLeads`/`getLeadDetail` have advisor branches (`packages/api/src/leads.ts:39,158`) so they can **read** `/admin/leads/[id]`, but that page is explicitly read-only oversight (`leads.ts:189-200`). Every write on a case — qualification, availability verification, scheduling, callbacks, closure — lives behind `ensureCallCenter()` which is `['super_admin','call_center_agent']` only (`packages/api/src/availability.ts:30-34`, `contact-attempts.ts` `getLeadForQualification` at `:571`). The cockpit page itself redirects an advisor away (`apps/portal/src/app/[locale]/admin/call-center/lead/[leadId]/page.tsx:13`). **Phase 2 below is the whole point of this project; everything else is decoration.**

---

## 1. Route architecture — recommendation: `/admin/advisor/*`, not `/advisor/*`

**Do not create a top-level `/advisor` route group.** Reason, concretely:

- `advisor` is already in `PORTAL_STAFF_ROLES` and the proxy's `PORTAL_ROLES` mirror (`packages/api/src/types.ts:17,28,54`), and `/admin` already falls to the `ALL_STAFF` catch-all that admits them (`apps/portal/src/middleware.ts:122`). The admin shell, the blocked-user banner, the locale wrapper, and the RBAC pass all work for an advisor **today**.
- Three screens the advisor needs are *already* at `/admin/call-center/*` and already admit `advisor` (`middleware.ts:96,108,115`). A `/advisor` tree would either duplicate them or bounce the advisor between two shells mid-task — the worst outcome.
- A new top-level prefix costs a second layout, a second sidebar, a second auth shell, and a re-point of every existing cross-link (`/admin/leads/[id]`, `/admin/call-center/customers/[id]`, `/admin/listings/[id]`) for exactly one role.

**Mount the advisor workspace at `/admin/advisor/*`** and give it its own sidebar section. The URL is the only thing lost; the spec's information architecture survives intact. The Sidebar already anticipates this — it carries a comment saying an advisor worklist "belongs on the advisor surface, not inside call-center hub chrome" (`apps/portal/components/layout/Sidebar.tsx:112-113`).

New `ROUTE_RULES` entry, placed above the `/admin` catch-all:
```ts
{ prefix: '/admin/advisor', allowed: ['super_admin', 'advisor', 'city_admin', 'subcity_admin'] },
```
`city_admin`/`subcity_admin` are included **read-only**, matching the oversight posture `getAdvisorOfferQueue` already implements (`packages/api/src/offers.ts:260-296`) — they manage advisors, so they must be able to see what an advisor sees, but never write as one. Every write action keeps the narrower `ADVISOR_ACTION_ROLES` shape (`offers.ts:423`).

---

## 2. Screen-by-screen review of the proposed spec

Legend: **KEEP** = build as specified · **REUSE** = already exists, add a role branch · **EXISTS** = already reachable by `advisor`, build nothing · **FIX** = spec is wrong about the data model · **REMOVE** = drop from the plan.

### 1. `/advisor` Dashboard — **KEEP**, with three corrections

Nothing advisor-specific exists. `getDashboardMetrics` has an advisor branch (`packages/api/src/dashboard.ts:23-28`) but **it is broken**: it resolves the advisor's sub-city, then builds `leadWhere = { assigned_subcity_admin_id: actor.id }` (`dashboard.ts:32`). An advisor is never a sub-city admin, so that predicate matches nothing — **"Open leads" on an advisor's dashboard is structurally always 0 today.** This is a live defect, independent of this project. Fix it to `{ owning_advisor_id: actor.id }`.

Card-by-card against real data:

| Card | Backing | Verdict |
|---|---|---|
| My Active Leads | `Lead.owning_advisor_id = me`, status not in (`converted`,`archived`) | ✅ |
| New Leads | — | ⚠️ **Redefine.** `owning_advisor_id` is stamped **at qualification**, so a lead in status `new` is by definition unowned (`leads.ts:41-43`). "New Leads" for an advisor can only mean *"cases assigned to me I have not yet contacted"*. Spec it as `status in ('qualified')` with no advisor interaction on file. Do **not** show platform `new` leads — those belong to intake. |
| Availability Pending | `status = 'qualified'` | ✅ (see §5) |
| Showings Today | `ShowingRequest` where `lead.owning_advisor_id = me` and `scheduled_at::date = today` | ✅ — `ShowingRequest.lead_id` exists (`schema.prisma:2580`) |
| Offers Awaiting Action | `getAdvisorOfferQueue()` `breached`+`overdue` buckets | ✅ — reuse as-is |
| Follow-ups Due | `Callback` where `assigned_to_id = me` | ✅ **after** the gate fix in §11 |
| SLA Breaches | `Lead.sla_breached` + offer priority bucket `breached` | ✅ — two clocks, label them separately |
| Negotiations | `Offer.status = 'awaiting_tenant'` (owner countered) | ✅ |

**"Today's schedule" — FIX.** The spec's example ("09:30 Showing · 11:00 Call customer · 14:00 Follow-up · 16:30 Offer response") implies a per-advisor appointment calendar. **There is no such model and one must not be added.** `CalendarSlot` exists but belongs to *showing reps* (`schema.prisma:2610-2620`) — putting advisors on it would enrol them in the Stage-6 showing-assignment cascade, which directly contradicts the spec's own premise that the advisor is not the showing rep.

Build "Today's schedule" as a **union read over three timed objects that already exist**, the same "read, don't build" posture `getCustomerCaseSummary` and `getUnifiedInboxRows` already use:
1. `ShowingRequest.scheduled_at` (showings on my cases),
2. `Callback.due_at` (my callbacks),
3. offer SLA deadline, derived from `computeOfferPriority` (no stored field).

"16:30 Offer response" is the only one with no real timestamp — it's a derived SLA edge, so render it as a bucket ("overdue since 14:20"), not a clock time.

**Priority queue** — the spec's nine states map cleanly onto `LeadStatus` + `OfferStatus` + `Callback.status`. No new enum. Build it as an ordered union, reusing `computeOfferPriority`'s bucket-then-score shape (`offers.ts:365-372`) so the advisor's two queues sort by one idea.

### 2. `/advisor/leads` My Leads — **REUSE**

`getLeads` already scopes an advisor to `owning_advisor_id = actor.id` (`leads.ts:39-43`) and the Sidebar already links them to `/admin/leads` (`Sidebar.tsx:143`). Build a new *page* at `/admin/advisor/cases` against the **same action** — no new API. The advisor's list needs different columns (next action, follow-up due, live-offer state), which is a rendering concern.

Spec's filters vs. `LeadStatus` (`schema.prisma:204-218`):

| Spec filter | Real value |
|---|---|
| New | ⚠️ see above — an owned lead is never `new` |
| Qualified | `qualified` |
| Availability Pending | `qualified` (same state — it's the *step after* qualifying, not a status) — render as a sub-state, don't add an enum value |
| Availability Confirmed | `availability_confirmed` |
| Showing Scheduled | `showing_scheduled` |
| Negotiating | `negotiating` |
| Converted | `converted` |
| Archived | `archived` |
| *(missing from spec)* | `unlocked`, `contacted` — legacy pre-qualification states; an advisor won't see them, but the filter must not crash on one |

Property type / location / budget / date filters: all present on `Listing` + `Lead`. **"Priority"** has no stored field — derive it, don't store it.

### 3. `/advisor/leads/[id]` Case workspace — **KEEP. This is the project.**

Build at `/admin/advisor/cases/[leadId]`. Model it on `LeadWorkflow.tsx` (the call-center cockpit), which already has the step structure, but as an advisor-gated sibling — **do not simply admit `advisor` to `/admin/call-center/lead/[leadId]`**: that page is wrapped in call-center hub chrome with four tabs an advisor cannot open, and its data action (`getLeadForQualification`) gates on `ensureCallCenter()`.

Server-action work this requires (the real cost of this phase):

| Action | File | Change |
|---|---|---|
| `getLeadForQualification` | `contact-attempts.ts:570` | Admit `advisor` **scoped to `owning_advisor_id = actor.id`** — not blanket admission |
| `markAvailabilityConfirmed`, `markAvailabilityUnavailable`, `logListerCall`, `swapLeadProperty`, `closeLead`, `reengageLead`, `getSimilarListings` | `availability.ts` | `ensureCallCenter()` → a shared `ensureCaseAccess(leadId)` that admits `call_center_agent` (city-scoped, unchanged) **or** the owning advisor |
| `scheduleCallback` + friends | `callbacks.ts:39` | Add `'advisor'` to `ROLES`, scope the queue read by `assigned_to_id` (already the index shape, `schema.prisma:2545`) |
| `qualifyLead` | `contact-attempts.ts` | See the decision in §7 below |

Every one of these is a **write** path, so each must call `assertActiveAssignment()` (`session-security.ts:139`) — `callbacks.ts` and `contact-attempts.ts` already do; **`availability.ts` calls it nowhere.** A blocked advisor would otherwise keep confirming availability and closing cases. This is the same hole the predecessor plan's step 6 closed for `recordAdvisorAction`; it is still open here.

Header actions review:
- Call / WhatsApp / Add note / Schedule callback — ✅ all backed (`Callback`, `OfferAdvisorAction.note`, `CustomerContactPoint`).
- **"Update qualification" — needs a decision.** `qualified_by_id`/`qualified_at` record *who ran the interview*, and the predecessor plan deliberately made the qualifier the intake agent, not the advisor. **Recommendation:** the advisor may **amend** the qualification fields (budget, bedrooms, move-in, requirements, notes) but `qualified_by_id`/`qualified_at` stay stamped with the original interview, and every amendment writes an `AuditLog` row. Do not let a re-qualification silently rewrite provenance.
- **"Reassign if authorized" — restrict.** Today reassignment is bulk-only, triggered on revoke (`reassignAdvisorWorkload`, `role-assignment.ts:345`). Add a **single-case** reassign, but gate it to `super_admin` / `city_admin` / `subcity_admin` — **not** the advisor themselves. Self-reassign is how hard cases get laundered around a team, and it silently defeats the continuity tier-0 the resolver was built for (`2026-09-23-advisor-continuity-resolver.sql`).

Sections 1 (Customer) and 2 (Qualification) as specified are correct and fully backed. The "Carried from previous qualified Lead" badge already has an exact predicate in the schema comment: `qualification_source_lead_id != null && qualified_at == null` (`schema.prisma:1878-1889`) — use that, don't invent one.

### 4. Property / listing context inside the case — **KEEP**, one correction

Photos, address, type, price, bedrooms, amenities, lister, broker, verification status: all present on `Listing` / `PropertyMetadata` / `OwnershipVerification`.

**"Last availability check" does not exist as a field.** There is no `Listing.last_availability_checked_at` and no `AvailabilityCheck` table. The facts live in three places: `Lead.status`, `AuditLog` rows with `action: 'availability_verified'` (`availability.ts:50-52`), and `ListerVerificationTask` (`schema.prisma:2333`). **Derive it** from the most recent of those for this listing. Do not add a denormalized column — it would need writing from four paths and would go stale exactly like the `PropertyInterest` mirror the audits already rejected twice.

### 5. `/advisor/availability` Availability workspace — **FIX (redesign), then KEEP**

The spec models this as a **property queue** ("Each property: Listing / Lister / Last checked / Checked by / Result"). The system models availability as **a stage of one lead's pipeline** (`markAvailabilityConfirmed(leadId)`, `availability.ts:38`) plus a **listing-scoped lister chase** (`ListerVerificationTask`, one open task per listing). There is no property-level availability record and adding one would create a third parallel system.

**Redesigned queue = a union of two existing sources, scoped to the advisor's own cases:**
1. my cases at `status = 'qualified'` → "pending verification";
2. open `ListerVerificationTask` rows on those cases' listings → "checking" / "unresponsive lister", with `attempt_count` and `sla_due_at` already on the row.

Spec's six states, mapped honestly:

| Spec state | Real backing |
|---|---|
| Pending verification | `Lead.status = 'qualified'`, no open task |
| Checking | open `ListerVerificationTask` |
| Available | `Lead.status = 'availability_confirmed'` |
| Unavailable | `Lead.status = 'archived'`, `closure_reason = 'property_unavailable'` |
| Unresponsive lister | `ListerVerificationTask.attempt_count >= 1`, still `open` |
| **Needs recheck** | ❌ **nothing.** No `recheck_due_at` anywhere. |

**"Needs recheck" and the "Schedule recheck" action: remove from Phase 1.** If the operation genuinely needs it, implement it as a `Callback` with `reason = 'internal_follow_up'` and `listing_id` set — `Callback` already supports a bare listing context for exactly this "lister chase with no per-row route" case (`schema.prisma:2437-2444`). That is one line of config versus a new column and a new cron.

Gate work: `lister-verification.ts:22` is `['call_center_agent','super_admin']` — admit `advisor`, scoped to tasks whose `lead_id`/`listing_id` touches a case they own.

### 6. `/advisor/availability/[id]` Availability Detail — **REMOVE**

A standalone detail route needs an id space. The only candidate ids are `leadId` (→ that's screen 3, the case workspace) or `listerVerificationTaskId` (→ a chase, not an availability record). A third route implies an `AvailabilityCheck` entity that does not exist and should not be created.

**This is a panel on the case workspace, not a route.** Everything the spec lists for it — property, lister, last check, result, price, notes, and the Confirm / Mark unavailable / Request verification actions — is already the shape of `AvailabilityStep.tsx` inside `LeadWorkflow`. Reuse that component.

### 7 & 8. `/advisor/showings` + detail — **REUSE**, outcome list is wrong

`/admin/showings` and `/admin/showings/[showingId]` exist. `SHOWINGS_ROLES` is `['subcity_admin','city_admin','super_admin','call_center_agent']` (`showings.ts:31`) — **advisor is absent.** Add an `advisor` branch scoped through the lead: `where.lead = { owning_advisor_id: actor.id }`.

**Read-only for the advisor** — this is the spec's own premise, and it matters here concretely: `verifyShowingCode`, `completeShowing`, `flagBypass` are the rep's OTP/geofence handshake that anchors the platform's commission claim (`schema.prisma:2537-2543`). An advisor who is not physically present must never be able to key that code. The spec gets this right ("The advisor should see the result even when they did not physically conduct the showing") — hold that line in the gate, not just in the UI.

**The spec's outcome list is wrong.** Actual `ShowingOutcome` (`schema.prisma:122-130`) is exactly five values: `interested`, `not_interested`, `needs_follow_up`, `owner_cancelled`, `tenant_did_not_attend`. Against the spec:

| Spec outcome | Reality |
|---|---|
| Interested | ✅ `interested` |
| Not interested | ✅ `not_interested` |
| Needs follow-up | ✅ `needs_follow_up` |
| No-show | ✅ rename to `tenant_did_not_attend` |
| Cancelled | ⚠️ that's `ShowingStatus.cancelled`, a **status**, not an outcome |
| **Wants another property** | ❌ **remove.** That is not an outcome, it is the `swapLeadProperty` action — which already exists (`availability.ts:262`) and already resurrects the lead onto a new listing. |
| **Wants to negotiate** | ❌ **remove.** That is an Offer being created (`submitOfferOnBehalf`, `offers.ts:745`), i.e. the *next step*, not a property of the visit. |

Do not add enum values for the last two. Both are already actions, and both already write richer records than an enum value would.

### 9 & 10. `/advisor/offers` + `/advisor/offers/[id]` — **REUSE queue, KEEP detail**

The queue exists at `/admin/call-center/offers`, already admits `advisor`, already sorts by SLA bucket, already renders `OfferAdvisorActions` inline (`apps/portal/src/app/[locale]/admin/call-center/offers/page.tsx`). Re-mount it under the advisor sidebar; **do not rebuild it.**

**There is no per-offer detail route anywhere in the portal.** `offer-thread.tsx` renders `OfferEvent` history but only on the public marketplace side (`apps/portal/components/marketplace/`). This is a genuine gap and the spec is right to call for it.

Spec's tabs vs. `OfferStatus` (`schema.prisma:701-728`):

| Spec tab | Real value |
|---|---|
| New / Submitted | both = `awaiting_owner` — **collapse into one tab** |
| Awaiting response | `awaiting_owner` (owner's turn) |
| Counteroffer | `awaiting_tenant` |
| Accepted | `accepted` |
| Rejected | `declined` (+ `auto_declined`) |
| Withdrawn | `withdrawn` |
| **missing** | `ghost`, `expired`, `fell_through` — all three are real, all three are states an advisor must see and act on. `ghost` in particular is the state the whole ghost-ladder + lister-verification machinery exists to resolve. **Add them.** |

The spec's event timeline ("Offer submitted → Advisor reviewed → Sent to lister → Counteroffer received → Customer notified → Customer response") is the right idea but conflates **two deliberately separate logs**: `OfferEvent` is the tenant↔owner terms thread, `OfferAdvisorAction` is the staff audit log, and they are kept apart on purpose so advisor activity never reorders or appears inside the negotiation (`schema.prisma:2374-2382`). **Render them as two interleaved-by-time but visually distinct tracks.** Merging them into one list would breach the anti-leakage rule the separation enforces.

Also surface, since they exist and are invisible today: `backup_queued_at` (SLA suspended — a competing offer won the reserve) and `ghost_at` (the 5-day terminal-exit clock).

### 11. `/advisor/follow-ups` — **KEEP** (thin: a gate change plus a page)

`Callback` is the right model and already has the exact index this screen needs: `[assigned_to_id, status, due_at]` (`schema.prisma:2545`). It is "assigned, not pooled" by design — a promise one person made — which is precisely the advisor semantics.

Blocked only by `callbacks.ts:39` = `['super_admin','call_center_agent']`. Same for `call-center-tasks.ts:34`.

Spec's eight categories vs. `CallbackReason` (`schema.prisma:463-471`), which has six values:

| Spec category | Real reason |
|---|---|
| Call customer | `customer_requested` / `missed_call` |
| Customer requested callback | `customer_requested` |
| Confirm availability | `internal_follow_up` + `listing_id` context |
| Confirm showing | `internal_follow_up` + `lead_id` context |
| Showing follow-up | `internal_follow_up` + `lead_id` |
| Offer follow-up | `internal_follow_up` + `lead_id` |
| Negotiation follow-up | `internal_follow_up` + `lead_id` |
| Lister follow-up | `internal_follow_up` + `listing_id` |

**Do not add eight enum values.** Six of the spec's categories are the same reason with a different *context FK*, and `Callback` already carries exactly-one-of four context FKs for this purpose. Derive the display category from `(reason, which FK is set, lead.status)`. Adding enum values here would make `internal_follow_up` mean nothing and would fork the call-center's own callback vocabulary from the advisor's.

Views (Today / Overdue / Upcoming / Completed) map directly onto `due_at` + `CallbackStatus`. Note `CallbackStatus` has a fourth value the spec omits — `missed` — which is deliberately distinct from `completed` because it still needs another call. Surface it.

### 12 & 13. `/advisor/customers` + `/advisor/customers/[id]` — **EXISTS. Build nothing.**

`/admin/call-center/customers` and `/admin/call-center/customers/[identityId]` are live, admit `advisor` in both the middleware (`middleware.ts:108`) and the action (`customer-cases.ts:103`), and the Sidebar already links them (`Sidebar.tsx:106`).

`getCustomerCaseSummary` already returns leads across listings, offers, contact attempts, and find-me requests for one `CustomerIdentity` — which is the spec's "continuity across multiple properties without a separate `PropertyInterest` entity", already delivered exactly as the spec asks for it.

**Scope for this project: re-label the sidebar entry under the advisor section and add an "assigned to me" filter.** Nothing more.

### 14. `/advisor/negotiations` — **REMOVE**

The spec argues against itself here and is correct: `Offers └── Negotiating` is enough. `awaiting_tenant` already means "the owner countered, the customer must respond". A separate route, a separate count, and a separate mental model for one filter value is pure cost. **Drop it. Make it a tab on the offers queue.**

### 15. `/advisor/deals` — **REUSE, read-only; not an advisor-owned route**

`ListingTransaction` is the deal layer and the spec is right that it should stay that way rather than Lead becoming the deal. But `transactions.ts:103` gates the deal surface to `['subcity_admin','city_admin','local_broker','super_admin']`, and that is **correct as-is**: a deal is closed by whoever is physically present at the close, with the commission and agreement-code machinery behind it. An advisor who never attended should not be able to create or edit one.

**Give the advisor a read-only view** scoped through `transaction.lead.owning_advisor_id = me` (the FK exists — `Lead.listing_transaction`, `schema.prisma:1917`). Spec's tabs (Pending conversion / Agreement pending / Payment pending / Completed / Failed) should be derived from `DealVerificationStatus` + `Agreement.status` + `Invoice`/`Payment` state rather than invented; verify each against `schema.prisma:511-560` before building the tab list.

### 16. `/advisor/agreements` — **REMOVE as a route**

`Agreement` exists with `lead_id`, and `AgreementCode` machinery should stay, as the spec says. But agreement drafting/filling is gated to `['subcity_admin','local_broker']` (`agreements.ts:32`) — the person holding the paper at the signing. Every field the spec lists for "Agreement detail" (customer, property, transaction, code, documents, status, dates) is already on the deal.

**Surface agreement status as a card on the Deal read-only view (§15). Do not create a fifth route for a status string.**

### 17. `/advisor/activity` — **EXISTS. Build nothing.**

`/admin/call-center/interactions` is live, admits `advisor` (`call-center-interactions.ts:42`), and `getInteractionAgentOptions` already narrows an advisor to *themselves only* with a comment saying it is "read for their own case history, not team oversight" (`call-center-interactions.ts:466-474`). That is exactly the spec's screen 17, already built, already correctly scoped.

**Scope: re-label in the advisor sidebar.** Nothing more.

### 18. `/advisor/reports` — **KEEP**, but do not reuse the call-center report

`/admin/reports/call-center` exists but excludes `advisor` (`middleware.ts:79`) — and it should keep excluding them. Its denominators are intake-shaped (attempts answered, conversion-to-lead), not advisor-shaped.

Build a small, self-scoped `/admin/advisor/reports`. Every metric the spec lists is computable from data that exists: leads received/contacted (`Lead` + `AuditLog`), availability checks (`AuditLog` + `ListerVerificationTask`), showings (via `lead_id`), showing conversion, offers/negotiations (`Offer` by `assigned_advisor_id`), deals (`ListingTransaction` via lead), response time (`Lead.created_at` → first advisor interaction), follow-up completion (`Callback`).

The spec's "Avoid exposing financial/admin configuration unless the role needs it" is correct and already the posture — keep commission and payout numbers off this page entirely.

### 19. `/advisor/settings` — **mostly EXISTS; two items REMOVE**

`/admin/settings/profile` and `/admin/settings/account` exist and admit `advisor` (`Sidebar.tsx:175`). Profile, phone, language, and notification preferences are all backed (`Profile.notification_prefs`, `schema.prisma:910`).

- **"Working hours / availability" — REMOVE.** The only calendar model is `CalendarSlot`, which is the *showing rep's* availability and feeds the Stage-6 assignment cascade (`schema.prisma:2610`). Putting an advisor on it would enrol them in showing assignment, contradicting the module's founding premise. If advisors need call-window hours later, that is a new, small, advisor-only concept — not `CalendarSlot`.
- **"Specializations / Service areas / Languages" — REMOVE / defer.** An advisor is bound to **exactly one** `SubCity` by `AdvisorProfile.assigned_sub_city_id`, and the whole resolver tiering (sub-city → city → platform, plus tier-0 continuity) is built on that being singular. A "service areas" list would create a second, conflicting scope definition on the same role. If multi-area advisors are genuinely wanted, that is a schema change to `AdvisorProfile` plus a resolver rewrite — a separate project with real blast radius, not a settings checkbox.

---

## 3. Corrected sidebar

The spec's sidebar is good. Corrected for what actually exists and what is being removed:

```
ADVISOR
────────────────────
  Dashboard              /admin/advisor

MY WORK
  My Cases               /admin/advisor/cases
  Follow-ups             /admin/advisor/follow-ups
  Customers              /admin/call-center/customers     (exists)

PROPERTIES
  Availability           /admin/advisor/availability
  Showings               /admin/showings                   (exists, read-only)

SALES
  Offers                 /admin/call-center/offers         (exists)
  Deals                  /admin/advisor/deals              (read-only)

ACTIVITY
  Activity               /admin/call-center/interactions   (exists)

REPORTS
  Reports                /admin/advisor/reports
```

Removed from the spec's version: **Negotiations** (a tab on Offers), **Agreements** (a card on Deals). "My Leads" is renamed **My Cases** — "lead" is intake's word for an unworked queue item, and the thing an advisor owns is a case; the schema already uses "case" language for this (`schema.prisma:1832`, `customer-cases.ts`).

---

## 4. Phased implementation plan

Independent, low-risk-first, smallest-blast-radius-first — the same shape the predecessor plan and the third-order review both used. **Phases 1–3 are the product; 4–6 are the finish.**

### Phase 0 — Pre-work: fix what is already broken *(½ day, ships alone)*

Independent of everything below. Ship first so the advisor dashboard is not lying before it is rebuilt.

1. `packages/api/src/dashboard.ts:32` — `leadWhere` uses `assigned_subcity_admin_id` for an advisor, which never matches. Change to branch on role: `owning_advisor_id` for `advisor`.
2. `packages/api/src/availability.ts` — add `assertActiveAssignment()` to every write (`markAvailabilityConfirmed`, `markAvailabilityUnavailable`, `logListerCall`, `swapLeadProperty`, `closeLead`, `reengageLead`). It is called nowhere in this file today, so a blocked `call_center_agent` can already close cases — **this is a live security gap for the existing role, not only a future advisor one.**
3. Same sweep for `showings.ts`, `transactions.ts`, `lister-verification.ts`.

**Exit criteria:** an advisor's dashboard "open leads" count is non-zero when they own open cases; a blocked staffer cannot confirm availability or close a lead.

### Phase 1 — Shell, route rules, dashboard *(~2–3 days)*

- `ROUTE_RULES` entry for `/admin/advisor` (§1).
- Sidebar advisor section (§3), gated on `role === 'advisor'` with the two oversight roles admitted read-only.
- `getAdvisorDashboard()` — one new action in a new `packages/api/src/advisor-dashboard.ts`, returning the eight cards + today's schedule union + priority queue (§2.1). Reuses `computeOfferPriority`; adds no tables and no columns.
- `/admin/advisor/page.tsx`.

**Blast radius: zero on existing pipelines.** Every query is a read.
**Exit criteria:** an advisor logs in and lands on a dashboard whose numbers reconcile against `/admin/leads` and `/admin/call-center/offers`.

### Phase 2 — The case workspace *(~1–1.5 weeks — the bulk of the project)*

This is the phase that makes the role usable. Everything else can slip; this cannot.

1. `ensureCaseAccess(leadId)` — one new shared guard in `packages/api/src/advisor-ownership.ts` (the file already exists): admits `super_admin`, a city-scoped `call_center_agent` (today's rule, unchanged), or the lead's own `owning_advisor_id`. Every call site below routes through it, so ownership scoping lives in one place.
2. Re-gate `availability.ts` (7 actions), `getLeadForQualification`, and `callbacks.ts` through it.
3. `/admin/advisor/cases` list — new page, existing `getLeads` action, advisor-shaped columns (§2.2).
4. `/admin/advisor/cases/[leadId]` — the workspace. Reuse `AvailabilityStep`, `ScheduleStep`, `CloseCasePanel`, `CustomerHistoryPanel`, `ScheduleCallbackPanel` from `apps/portal/components/call-center/` — they are already the right components; what changes is the shell around them and the guard beneath them.
5. Qualification **amend** (not re-qualify): preserve `qualified_by_id`/`qualified_at`, write an `AuditLog` row per amendment (§2.3).
6. Single-case reassign, gated to `super_admin`/`city_admin`/`subcity_admin` only — **not** the advisor (§2.3).

**Blast radius: moderate.** Re-gating shared call-center actions is the risk. Mitigate by making `ensureCaseAccess` strictly *additive* — the existing `call_center_agent` city predicate must be byte-for-byte preserved, with advisor access as a new `OR` branch. Unit-test the agent path as a regression before touching it.
**Exit criteria:** an advisor can take a case from `qualified` to `converted` or `archived` without an intake agent touching it, and a blocked advisor can do none of it.

### Phase 3 — Availability + Follow-ups *(~4–5 days)*

- `/admin/advisor/availability` — the two-source union queue (§2.5). Admit `advisor` to `lister-verification.ts`, scoped to their own cases.
- `/admin/advisor/follow-ups` — admit `advisor` to `callbacks.ts` and `call-center-tasks.ts`; derive display categories from `(reason, context FK, lead.status)` rather than new enum values (§2.11).
- **No** availability detail route. **No** `recheck_due_at`. **No** new `CallbackReason` values.

**Exit criteria:** the dashboard's "Availability Pending" and "Follow-ups Due" cards click through to working queues.

### Phase 4 — Offer detail / negotiation workspace *(~4–5 days)*

- `/admin/advisor/offers/[offerId]` — the missing detail route (§2.10).
- Two visually distinct, time-interleaved tracks: `OfferEvent` (terms) and `OfferAdvisorAction` (staff). **Never merged into one list.**
- Surface `ghost`, `expired`, `fell_through`, `backup_queued_at`, `ghost_at`.
- Re-mount the existing queue under the advisor sidebar with `negotiating` as a tab. Build no new queue.

**Exit criteria:** an advisor can open a ghosted offer, see the chase state and the lister-verification task beside it, and log outreach — without leaving the page.

### Phase 5 — Showings + Deals read-only *(~3 days)*

- `showings.ts:31` — add `advisor`, scoped `where.lead = { owning_advisor_id: actor.id }`, **read-only**; OTP/geofence/complete stay rep-only (§2.7).
- `/admin/advisor/deals` — read-only, scoped through `transaction.lead.owning_advisor_id`, with an agreement-status card instead of an agreements route (§2.15–16).
- Correct the outcome vocabulary in the UI to the real five `ShowingOutcome` values; wire "wants another property" to the existing `swapLeadProperty` and "wants to negotiate" to `submitOfferOnBehalf` as **actions**, not outcomes.

### Phase 6 — Reports + settings polish *(~2 days)*

- `/admin/advisor/reports` — self-scoped, no financial data (§2.18).
- Settings: confirm the existing profile/notification screens cover the advisor; **do not build working hours or service areas** (§2.19).

---

## 5. Explicitly removed from the spec, with reasons

Consolidated so nothing gets rebuilt by accident:

| Removed | Why |
|---|---|
| Top-level `/advisor` route group | Duplicates the admin shell for one role and splits the advisor across two shells mid-task. Use `/admin/advisor/*`. |
| `/advisor/negotiations` route | The spec's own conclusion. A filter value does not need a route. |
| `/advisor/availability/[id]` route | Implies an `AvailabilityCheck` entity that does not exist. It is a panel on the case workspace. |
| `/advisor/agreements` route | Agreement status is a card on the deal. Drafting belongs to whoever is at the signing. |
| Advisor-writable Deals / Agreements | Commission and agreement-code integrity depend on the closer being present. Read-only. |
| "Needs recheck" state + "Schedule recheck" action | No backing field. Use a `Callback` with a `listing_id` context. |
| `ShowingOutcome` values "wants another property" / "wants to negotiate" | Both are existing actions (`swapLeadProperty`, `submitOfferOnBehalf`), not properties of a visit. |
| Eight new `CallbackReason` values | Six are the same reason with a different context FK, which `Callback` already models. |
| "Working hours / availability" in settings | `CalendarSlot` is the showing rep's calendar; enrolling advisors in it contradicts the module's premise. |
| "Service areas" / "Specializations" | `AdvisorProfile.assigned_sub_city_id` is singular and the whole resolver tiering depends on that. A separate project if ever wanted. |
| Advisor self-reassign of a case | Defeats continuity tier-0 and lets hard cases be laundered around a team. |
| A new advisor Customers / Activity screen | Both exist, both already admit `advisor`, both already scoped correctly. |

---

## 6. Open decisions for a human

1. **Qualification amend vs. re-qualify (§2.3).** Recommendation: amend, preserving `qualified_by_id`/`qualified_at` and auditing each change. Confirm this matches how the operation actually wants to attribute the interview.
2. **Does an advisor ever run a showing?** Everything here assumes no, per the spec. If there are sub-cities with no rep coverage where the advisor must attend, that is not a UI toggle — it puts advisors into `resolveAssignmentChain` and `CalendarSlot`, and needs its own plan.
3. **Legacy `call_center_agent`-owned cases.** The predecessor plan's decision 2 keeps agents' pre-cutover offers with them until closed. The same question now applies to `Lead.owning_advisor_id` rows pointing at agents. Recommendation: identical treatment — leave them, let the view drain, no backfill.
4. **Route prefix.** `/admin/advisor/*` is recommended (§1). If the business wants a bare `/advisor` URL for how it reads to staff, the cheapest honest version is a rewrite to `/admin/advisor/*`, not a second shell.
