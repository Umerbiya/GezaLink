# Stage 3: Portal (Intake, Advisor, Customer 360, Oversight, Public Site)

**Status:** COMPLETE 2026-10-08 — Phases 3.1–3.7 done in code; the manual browser walk was waived by the owner on 2026-10-08 (development environment); scenario coverage is in `e2e-audit-report.md`
**Goal:** The portal shows only the real business objects: **Customers, Requirements, Inquiries, Activity, Follow-ups, Showings, Offers, Deals.** Every legacy CRM route and component is deleted, not renamed.

**Deploys together with Stage 2.**

**Before writing any page:**
- Read `AGENTS.md`. This Next.js version differs from training data; check `node_modules/next/dist/docs/` for the APIs used.
- Every page server-checks access through the Stage 2 actions. `route-rules.ts` and `Sidebar.tsx` are UX, not security.

---

## Phase 3.1: Shell, navigation, route rules, vocabulary

**Status: DONE.** Route table, sidebar (now data in `lib/sidebar-nav.ts`), user/audit vocabulary, legacy redirects + `/admin/legacy/[table]/[id]`, staff notification links and the `workflow` i18n namespace are in. Gaps worth knowing: `get_legacy_record()` does not exist yet (Stage 5.1), so the "archived record" page shows the ids rather than linking to it; the retired `call-center`/`leads` pages remain on disk until 3.2/3.4/3.6 delete them and now fall under the `/admin` catch-all rule.

### Objective
One vocabulary and one route per concept.

### Route map (final)

| Route | Purpose | Roles (route rule) |
|---|---|---|
| `/admin/intake` | Intake dashboard + inbox (open inquiries + new/qualifying requirements) | `intake_agent`, `super_admin` |
| `/admin/intake/inquiries/[id]` | Handle one inquiry: identify/link customer, attach/create requirement, mark unreachable/spam | `intake_agent`, `super_admin` |
| `/admin/intake/settings` | Working hours / intake SLA minutes (from `/admin/call-center/settings`) | `super_admin` |
| `/admin/customers` | Search/directory | `intake_agent`, `advisor`, `subcity_admin`, `city_admin`, `super_admin` |
| `/admin/customers/[id]` | **Customer 360** | same |
| `/admin/requirements` | List. Intake: new/qualifying in scope. Advisor: "My Requirements". Admins: oversight with an advisor filter. | `intake_agent`, `advisor`, `subcity_admin`, `city_admin`, `super_admin` |
| `/admin/requirements/[id]` | **Requirement workspace** (tabs below) | same |
| `/admin/offers` | Offers queue (filters: awaiting customer / awaiting property / ghost / accepted / closed) | `intake_agent`, `advisor`, `subcity_admin`, `city_admin`, `super_admin` |
| `/admin/offers/[id]` | Offer detail: thread, on-behalf panel (side rules per D4), outreach log | same |
| `/admin/follow-ups` | My follow-ups (due now / overdue / today / upcoming) | `intake_agent`, `advisor`, `super_admin` |
| `/admin/activity` | My activity, or a team's (admins) | `intake_agent`, `advisor`, `subcity_admin`, `city_admin`, `super_admin` |
| `/admin/advisor` | Advisor dashboard ("who needs help, what's next") | `advisor` (admins read-only: `city_admin`, `subcity_admin`, `super_admin`) |
| `/admin/advisor/deals` | Advisor's fulfilled/closing deals (read-only, re-scoped) | as today |
| `/admin/advisor/reports` | Advisor performance (requirements handled, time-to-first-contact, showings, offers, fulfilled) | as today |
| `/admin/showings`, `/admin/showings/[id]` | Showing oversight + executor actions (shown only to the assigned executor) | `subcity_admin`, `city_admin`, `advisor`, `super_admin` |
| `/admin/schedule/**` | Field calendar: **my** calendar (block/unblock time), my showings to conduct, and the field showing screen (start with GPS, OTP, complete, outcome). City Admin oversight of reps is unchanged. | `advisor`, `subcity_admin`, `city_admin`, `super_admin` (oversight only) |
| `/admin/listings/[id]/close` | Close deal: **pick the accepted offer**, confirm the bound Agreement code | closer cascade roles (server checks `_designated_closer`) |
| `/admin/agreements/[id]` | Agreement capture (D10): fill → tenant signature → owner signature → photo + code. Reached from an accepted offer or a completed showing. Steps are shown only to an agreement capturer, or to the designated closer for owner signature and photo. | `advisor`, `subcity_admin`, `city_admin` (server-side capturer check), `super_admin` read-only |
| `/admin/agreement-codes` | Code inventory (issue / allocate / void), now also allocating to advisors and City Admins; counts include `bound` | `city_admin`, `super_admin` (as today) |
| `/admin/lister-verification` | Property-side chase queue (moved out of call-center) | `intake_agent`, `advisor` (own), `super_admin` |
| `/admin/reports/requirements` | Requirement funnel (replaces leads-funnel) | `super_admin`, `city_admin` |
| `/admin/reports/intake` | Intake performance (replaces call-center report) | `super_admin`, `city_admin`, `intake_agent` (self) |

### Tasks
- **Legacy URL redirect** (diagnosis §8.2): `next.config.ts` redirects `/:locale/admin/leads/:id` and `/:locale/admin/call-center/:kind/:id` to `/:locale/admin/legacy/:table/:id`. That page resolves the id through `legacy_record_map` and redirects to the mapped requirement or inquiry, or shows "archived record" with a super_admin link to `get_legacy_record`. Old notification deep links and bookmarks keep working, and no `leads` route code remains.
1. `apps/portal/lib/route-rules.ts`:
   - rewrite `ROUTE_RULES` to the table above (most specific prefixes first);
   - replace `call_center_agent` with `intake_agent` in `PORTAL_ROLES`;
   - add the explicit `/admin/lease-contracts` rule (city/subcity/super) that `docs/crm/04` §1 flagged as missing;
   - update `route-rules.test.ts` with one assertion per row plus a "which rule matched" assertion.
2. `apps/portal/components/layout/Sidebar.tsx`: rebuild the sections.

   | Section | Items | Who sees it |
   |---|---|---|
   | Intake | Dashboard, Customers, Follow-ups, Activity, Lister Verification | intake |
   | Advisor | Dashboard, My Requirements, Customers, Offers, Showings, **My Calendar** (`/admin/schedule`), Follow-ups, Activity, Deals, Performance | advisor |
   | Marketplace | Requirements, Offers, Showings, Schedule, Listings, Brokers, Transactions | management |
   | Finance | unchanged | |

   - Remove every duplicated route-under-two-names: "Leads"×2, "My Cases", "Advisor Queue"/"Offer Queue", "Advisors' Deals"/"Deals".
   - Give `super_admin` explicit entries for Showings/Schedule (fixes the "reachable but hidden" gap in `docs/crm/04` §1).
   - Add `advisor` to the `/admin/schedule` route rule and Sidebar item. Today both exclude advisors, which conflicts with D6. Update `route-rules.test.ts` so `advisor` is **allowed** on `/admin/schedule/**` and `/admin/showings/**`.
3. `apps/portal/components/users/user-meta.tsx`, `UserManager.tsx`, `AuditLogTable.tsx`:
   - `intake_agent` → "Intake Agent";
   - remove `direct_owner` from the create-user picker (`users.ts#CREATABLE_ROLES`). "Property owner" is created as `tenant` + `is_owner`, which already happens server-side;
   - the audit log renders role labels, not raw enum strings.
4. `apps/portal/src/middleware.ts`: role literal updates only. The Better Auth cookie-cache authorization is unchanged.
5. `apps/portal/lib/notification-link.ts`: map the new templates to the routes above. Old template ids map to `/admin/requirements` (for historical notifications).
6. **i18n:** add `requirement`, `inquiry`, `follow-up` strings to the portal's `en`/`am` message files. Delete lead/call-request strings in Stage 5.4.

### Removal
Sidebar entries:
- "Call Requests"
- "CC Dashboard"
- "Interactions"
- "My Tasks"
- "Leads" (both)
- "My Cases"
- "Availability"
- "Follow-ups" (advisor variant)
- "Advisor Queue"/"Offer Queue"
- "CC Settings"

### Acceptance criteria
- `route-rules.test.ts` green.
- No sidebar item shares an href with another item under a different name.

---

## Phase 3.2: Intake workspace

**Status: DONE 2026-10-03** (code; the Scenario A Playwright script is not written — see below).
Built: `/admin/intake` (tiles + inbox, `?view=` filters incl. "No advisor available"), `/admin/intake/inquiries/[id]`, `/admin/intake/settings` (now carries `intake_sla_minutes`), `/admin/lister-verification`, and a thin `/admin/requirements/[id]` hosting `QualifyPanel` (3.4 builds the rest of the workspace). New reads: `getInquiryDetail`, `getRequirementDetail`, `getAssignmentCandidates` (intake cannot use `getCandidateAdvisors`: its `requirement.reassign` cell needs a blocked advisor), `getIntakeSubCities`. Deleted: the listed call-center components and pages, plus `admin/advisor/cases/[leadId]` (its `LeadWorkflow` is gone; 3.3 replaces the cases list), six unused backend modules and the dead `contact-attempts.ts` intake functions. Moved files keep their legacy action calls until 3.3–3.5 rewire them. Gaps: no Playwright (not installed; record a manual run in Stage 6); intake cannot attach a listing to an advisor-owned requirement (matrix), so the UI disables that option.

### Objective
An intake agent can run the whole intake loop from three screens:
1. receive;
2. identify;
3. understand;
4. verify;
5. qualify;
6. assign;
7. finish.

### Pages and components (CREATE under `apps/portal/components/intake/`)

| Component | Content |
|---|---|
| `IntakeDashboard.tsx` | Count tiles from `getIntakeDashboard`, my active intake, follow-ups due. Reuses the existing tile components from `CallCenterOverview.tsx` before that file is deleted. |
| `IntakeInbox.tsx` | Unified, SLA-ordered list from `getIntakeInbox`. Filters: channel, sub-city, type. "Returning customer" badge. "No advisor available" badge. Rewritten from `UnifiedInboxQueue.tsx` + `QueueScopeFilter.tsx`. |
| `InquiryHandler.tsx` (`/admin/intake/inquiries/[id]`) | Left: inquiry facts (channel, listing card, device/profile, age/expiry). Right: (1) **Identify:** search/create customer by phone/name, showing matches with their live requirements. (2) **Requirement:** attach to a live requirement or create one, prefilled from the listing. (3) Outcome bar: Linked / Unreachable (note) / Spam. Call logging via `CallOutcomeBar` (kept, re-targeted to `logActivity`). |
| `QualifyPanel.tsx` (embedded in the requirement workspace for `new`/`qualifying`) | Criteria form (purpose, types, areas, budget, beds, move-in, occupants, notes), customer name + contacts + preferences, advisor picker (defaults to the resolver's suggestion; override needs a note). "Qualify & assign" → `qualifyRequirement`. Rewritten from `LeadQualification.tsx`. |
| `LogInboundInquiryDialog.tsx` | "New call / walk-in" from the dashboard → `logInboundInquiry`. |

Intake settings: `CallCenterSettingsForm.tsx` → `IntakeSettingsForm.tsx` (same fields, moved route).

### Behaviour rules
- Once a requirement is `active`, intake sees it read-only and can log an inbound-call activity. Logging notifies the advisor. Intake cannot edit criteria, book showings or touch offers on it (Phase 2.1 matrix).
- City scoping comes from `intake_city_assignments` (server-side).

### Removal (delete files)

**`apps/portal/components/call-center/`:**
- `ContactAttemptQueue.tsx`, `ContactAttemptDetail.tsx`
- `PropertyRequestQueue.tsx`, `PropertyRequestDetail.tsx`
- `FindMeBriefPanel.tsx`, `FindMeBridgePanel.tsx`
- `LeadQualification.tsx`, `LeadWorkflow.tsx`, `PipelineProgress.tsx`
- `AvailabilityStep.tsx`, `CloseCasePanel.tsx`
- `CallCenterHub.tsx`, `CallCenterOverview.tsx`
- `UnifiedInboxQueue.tsx`, `QueueScopeFilter.tsx`
- `MyTasksPanel.tsx`, `InteractionsPanel.tsx`
- `CustomerDirectory.tsx`, `CustomerCaseView.tsx`, `CustomerHistoryPanel.tsx`
- `CallCenterSettingsForm.tsx`
- `GhostQueuePanel.tsx` (→ offers queue filter)

**Moved, not deleted** (then the folder is removed):
- `CallOutcomeBar.tsx` → `components/activity/`
- `ScheduleCallbackPanel.tsx` + `CallbackQueuePanel.tsx` → `components/follow-ups/`
- `ScheduleStep.tsx` + `SchedulingView.tsx` → `components/showings/BookShowing*.tsx`
- `ListerVerificationPanel.tsx` → `components/lister-verification/`
- `OfferAdvisorActions.tsx` + `OfferOnBehalfPanel.tsx` → `components/offers/`
- `AdvisorReassignPanel.tsx` → `components/requirements/`

**Pages:** all of `src/app/[locale]/admin/call-center/**`.

### Acceptance criteria
- **Scenario A, intake half:**
  1. a guest taps Contact;
  2. intake opens the inquiry;
  3. finds no customer;
  4. creates one from the phone;
  5. creates a requirement prefilled from the listing;
  6. qualifies it;
  7. the advisor is assigned.

  Done in under 3 screens, verified by a Playwright script under `apps/portal/e2e/` (create the folder if absent; otherwise a manual run recorded in Stage 6).

---

## Phase 3.3: Advisor workspace

**Status: DONE 2026-10-03.**
Built: `AdvisorDashboard` (eight buckets in plan order, every row a link into the screen that clears it; `advisor-meta.ts` holds the bucket → tab map and `advisor-meta.test.ts` asserts that every `NextAction` the domain can derive lands in a bucket, which is the per-bucket acceptance check), `MyRequirementsTable` at `/admin/requirements` (advisor view; realtime `requirements:<me>`; `?bucket=` is the dashboard's "see all"), `AdvisorReportView` over a new requirements-based `getAdvisorReport` (`domain/advisor-report.ts`), and `AdvisorDealsView` re-linked to the requirement (the `leadId` field is gone from `AdvisorDealRow`). `getAdvisorDashboard` gained `showingsConducting` (executor = me, any requirement, today or in progress) and `showingsDelegated` (on my requirements, someone else runs it, today on) in place of the single `showingsToday`; `MyRequirementRow` gained `criteria` for the one-line summary. Deleted: `AdvisorCasesTable`, `AdvisorAvailabilityQueue`, the `advisor/{cases,availability,follow-ups,offers}` pages, and the lead-era `advisor-dashboard.ts`, `advisor-availability.ts`, `advisor-reports.ts`. `OfferEventTimeline` and `OfferOutreachPanel` moved to `components/offers/` and were rewired to `OfferDetail` and the Stage 2 `logActivity` / `nudgePropertySide` actions.

Two things the plan implies but never assigns were built here because their old pages are deleted in this phase: `/admin/offers/[id]` (the only consumer of the moved offer components) and `/admin/follow-ups` (`FollowUpQueuePanel`, replacing `CallbackQueuePanel`, on the Stage 2 follow-up actions).

Gaps: (1) Dashboard rows link to `/admin/requirements/[id]?tab=<tab>`; until 3.4 builds the workspace tabs the page ignores `tab` and shows the 3.2 body. The route contract is `WORKSPACE_TABS` in `advisor-meta.ts`, and 3.4 must treat an unknown or missing `tab` as `overview`. (2) `/admin/requirements` redirects non-advisors to `/admin` until 3.6 builds the oversight list; `/admin/offers` (the list) is likewise 3.6. (3) The Showings tile links to `/admin/showings`, which 3.5 reworks. (4) The follow-up "Log a call" has no dial button: `FollowUpRow` carries no phone number, and a phone is a customer-360 read (3.4). (5) `ScheduleCallbackPanel`, `OfferAdvisorActions` and `OfferOnBehalfPanel` are still wired to legacy actions; 3.4 rewires them in the workspace tabs. (6) No component-render tests (the portal's vitest runs in a node environment); the dashboard's logic is tested as pure functions and the new domain reads by two replica-backed cases in `advisor-ops.db.test.ts`.

### Objective
The advisor sees immediately:
- who needs help;
- what they want;
- what matches;
- what's next;
- which showings are scheduled;
- which offers need action.

### Components (CREATE under `apps/portal/components/advisor/`)

| Component | Content |
|---|---|
| `AdvisorDashboard.tsx` (rewrite) | "Next action" buckets from `getAdvisorDashboard`: Needs first contact · Needs matching · **Showings I'm conducting today** (executor = me; opens the field showing screen) · Showings delegated, upcoming · Offer awaiting customer · Offer awaiting property side / ghost · Follow-ups due. Each row links to the requirement workspace tab that resolves it. |
| `MyRequirementsTable.tsx` | Replaces `AdvisorCasesTable.tsx`. Columns: customer, requirement summary ("2BR rent · Bole/Saris · ≤25k"), status, last activity, next action, live offer/showing indicators. Realtime topic `requirements:<me>`. |
| `AdvisorReportView.tsx` (rewrite) | Against requirements. |
| `AdvisorDealsView.tsx` | Re-scoped data source only. |

### Removal
- `components/advisor/AdvisorCasesTable.tsx`, `AdvisorAvailabilityQueue.tsx`
- `OfferEventTimeline.tsx` and `OfferOutreachPanel.tsx` → moved to `components/offers/`
- pages `admin/advisor/cases/**`, `admin/advisor/availability`, `admin/advisor/follow-ups`, `admin/advisor/offers/**`

### Acceptance criteria
Every dashboard bucket links to an action that clears it, verified per bucket in a component test or manual script.

---

## Phase 3.4: Customer 360 and requirement workspace

**Status: DONE 2026-10-04** (code; Scenarios C/D/E/H were not walked in a browser — see gaps).
Built: `/admin/customers` (search only: `searchCustomers` is scoped and masked, and there is deliberately no list-everyone), `/admin/customers/[id]` (`Customer360`, `MergeCustomerDialog`, edit / add contact / set status), and the requirement workspace at `/admin/requirements/[id]` with six tabs. Only the active tab's data is read; `?tab=` is parsed by `parseTab` (unknown or missing ⇒ `overview`). Buttons are rendered from `RequirementDetail.can`, which now carries 15 more matrix answers (`pause`, `resume`, `reassign`, `shortlist`, `bookShowing`, `assignExecutor`, `rescheduleShowing`, `cancelShowing`, `draftOffer`, `submitOffer`, `respondForCustomer`, `scheduleFollowUp`, `merge`, `moveListing`, `resolveListerTask`).
Backend additions (the workspace needed reads and writes Stage 2 did not have): `pauseRequirement` / `resumeRequirement` (the matrix had the cells, nothing implemented them), `getRequirementFollowUps`, `getAdvisorHistory` (`requirement_advisor_events`, for the history drawer), a `requirementId` filter on `getOffersQueue`, and `lister: { name, phone }` + `subCity` on `getShortlist` rows so "Log lister call" can dial. `workspace-reads.db.test.ts` covers them against the replica. `actions/customers.ts`, `actions/offers.ts` and `actions/advisor.ts` now revalidate the new routes, not the retired ones.
Rewired off the legacy actions: `AdvisorReassignPanel` (→ `reassignRequirement`, with `expectedCurrent`), `BookShowingStep` / `BookShowingView` (two steps: executor from `getExecutorCandidates`, then a slot on **that executor's** calendar; the same view does book, reschedule and change-executor), `OfferOnBehalfPanel` (→ `RespondOnBehalfPanel`, one dialog for both parties; D4 enforced in the UI too: the advisor is never shown the property-side button), plus a new `NewOfferPanel` (draft, or submit on behalf with consent). `ScheduleCallbackPanel` and `OfferAdvisorActions` were deleted rather than rewired: the Follow-ups tab has `ScheduleFollowUpForm` and the offer page has `OfferOutreachPanel`. `components/leads/`, `admin/leads/**` and the `call-center/` folder are gone; the bare `/admin/leads` redirects to `/admin`.
Gaps: (1) The Showings tab's "Conduct showing" links to `/admin/schedule/showings/[id]`, which 3.5 reworks. (2) Reschedule and change-executor do not highlight the showing's current slot (`currentSlotKey` is not on `ShowingRow`). (3) `ListerVerificationPanel` and the `/admin/lister-verification` queue are still on the legacy lister functions; the workspace's lister call uses the new `logListerCall`. (4) The follow-up card's "Log a call" still has no dial button (`FollowUpRow` carries no phone); the number is on the requirement header and the 360. (5) Row-level showing buttons use the requirement-scope answer (`can.rescheduleShowing` etc.) or "I am the executor"; the domain re-checks against the real showing, so a stale button fails with a code, never succeeds. (6) The sub-city picker in the criteria editor comes from `getIntakeSubCities`, which is scoped to intake cities; an advisor with no city scope sees an empty list. (7) No component-render tests (node-env vitest); the pure parts (`buildTimeline`, `splitRequirements`, `parseTab`, `sortExecutors`) are tested, and Scenarios C, D, E and H still need a manual run in Stage 6.

### Customer 360 (`/admin/customers/[id]`, `components/customers/Customer360.tsx`)

Matches target §19 exactly; nothing more.

| Section | Content |
|---|---|
| Header | Name, status badge, contacts (masked per role: full for intake/advisor-owner/admins; phone click-to-call), preferred language/channel. Actions (permission-gated): edit, add contact, set status, merge. |
| Active requirements | Cards: summary, advisor, status, last activity → link to workspace. |
| Requirement history | Fulfilled/cancelled/expired with reason and deal link. |
| Property interactions | Shortlist rows across requirements (listing, status, source). |
| Showings | Status/outcome timeline. |
| Offers | Latest amounts and status. |
| Activity | `getActivityTimeline(customer)`: calls, messages, notes, outreach, plus inquiries and follow-ups interleaved. |

`MergeCustomerDialog.tsx`: `city_admin`/`super_admin`. Shows both 360 summaries side by side and lists what moves.

### Requirement workspace (`/admin/requirements/[id]`, `components/requirements/`)

| Tab / area | Content | Who acts |
|---|---|---|
| Header | Customer (link to 360), summary, status + transition buttons (Qualify / Pause / Resume / Cancel with reason), current advisor + "Reassign" (admins / intake-on-unavailable), history drawer (`requirement_advisor_events`) | per matrix |
| Overview | Criteria (editable per status rules) + `QualifyPanel` while `new/qualifying` | intake / owner |
| Matching | `getMatchingListings` results + shortlist with status chips (suggested / interested / rejected / unavailable); "Suggest", "Mark interested / rejected"; listing availability actions ("Confirm available" / "Report unavailable" / "Log lister call") | owner (intake before active) |
| Showings | Showings for this requirement with **executor** and **executed by** columns. "Book showing" (shortlist row → `BookShowing`): step 1, choose the executor from `getExecutorCandidates` ("I'll attend" = current advisor, the cascade default delegate with fallback chips, other eligible delegates, cover advisors); step 2, pick a slot on **that executor's** calendar. "Change executor" (before start), reschedule, cancel. When the viewer is the executor: "Conduct showing" opens the field showing screen. | owner, intake (book/reassign); executor (conduct) |
| Offers | Offers by listing; "Draft offer", "Submit on behalf" (consent), "Respond for customer" (consent); links to `/admin/offers/[id]` | owner |
| Activity | Log call/message/note; timeline | owner, intake (log only) |
| Follow-ups | Schedule / complete / reschedule | owner, intake |

Merging and moving listings: "Merge into…" (same customer's requirements) and "Move to requirement…" on a shortlist row.

### Removal
- `components/leads/LeadDetail.tsx`, `lead-meta.tsx`, `LeadsTable.tsx`
- pages `admin/leads/**`, `admin/call-center/lead/**`, `admin/call-center/customers/**`

### Acceptance criteria
- **Scenarios C, D, E, H** are walkable entirely in these two screens.
- The 360 never shows another city's customer to a scoped role (server test).

---

## Phase 3.5: Showing operations

**Status: DONE 2026-10-04** (code; Scenarios F1, F2 and AG1 were not walked in a browser — see gaps).
Built: `/admin/showings` (oversight list: customer, listing, when, **executor**, **executed by**, status + outcome / cancel reason; status tabs; the viewer's own "showings to conduct" above it) and `/admin/showings/[id]` (read-only detail; the executor's controls are embedded **only** when `isExecutor`; a Manage panel offers change executor / reschedule / cancel / flag bypass per `workspace.can`). The field screen `/admin/schedule/showings/[id]` is rewritten on the Stage 2 actions (`startShowing` / `verifyShowingCode` / `completeShowing` / `markNoShow`): phone-width, GPS soft geofence, OTP, outcome, no-show with reason, and — after a completed `interested` showing with an accepted offer — "Customer ready to sign → Fill Agreement". `/admin/schedule` is "My Calendar" for any executor (block / unblock, the showings I conduct, My Agreement Forms). Agreement capture: `/admin/agreements/new?offerId=` and `/admin/agreements/[id]` (`AgreementCapture`, the five stages, details locked from the tenant signature, camera photo + typed serial); the entry also sits on `/admin/offers/[id]` for the owning advisor. `/admin/listings/[id]/close` is a picker (`CloseDealPicker`: customer, amount, advisor, agreement status, captured by, bound code, photo thumbnail) in front of the existing `DealClosedForm`; a non-closer is told so, and an offer whose form is not photographed links to its agreement instead of the close.
Backend additions (the screens needed reads Stage 2 did not have): `domain/agreement-capture.ts` (`getAgreementWorkspace`, `getMyAgreementForms`, `getCloseCandidates`, `findAgreementEntry`; each capture step's access is the matrix judged against `_agreement_capturers` / `filled_by_id` / `_designated_closer`, offered only when the status makes it next), `domain/agreement-steps.ts` (the step order as client-safe data, shared with the screen), `getShowingWorkspace` (the oversight row + executor-only `get_broker_showing` details + `can` flags + agreement entry), `actions/agreements.ts` (presigns the private photo; the domain returns the key). `agreement-capture.db.test.ts` pins the screens' gates to the SQL's on a real offer; `agreement-meta.test.ts` covers the pure rules.
Removed: legacy `packages/api/src/showings.ts` (read list, detail, `getCompletedShowings`, `getSubcityAdminsForCity`), `transactions.ts#getAcceptedOffersForListing`, the field wrappers in `subcity-field.ts` (`startFieldShowing`, `verifyFieldShowingCode`, `completeFieldShowing`, `rescheduleFieldShowing`, `blockScheduleSlot`, `unblockScheduleSlot`, `getFieldShowing`), `ShowingsManager`, the old `ShowingDetail`. `getFieldSchedule` / `getScheduleReport` now read customer + `status_v2` and the report includes advisors and an **executed by** column.
Decisions worth knowing: (1) `/admin/agreements/[id]` is the **agreement** id; `/admin/agreements/new?offerId=` is the entry and redirects to the offer's existing agreement, so one live agreement per offer is assumed by every entry point. (2) `components/subcity/` is now `components/schedule/`. (3) `Server Actions` had the default 1 MB body limit, which rejected any real phone photo (and the 10 MB deal documents); `next.config.ts` now sets `bodySizeLimit: '11mb'`. (4) The executor sees a first name and no phone on calendar rows; the customer's number appears on the showing itself after the OTP, exactly as in partner-app. (5) "Close Deal" on the listing screens is shown to subcity_admin / city_admin / super_admin for active, under-offer and reserved listings; the page itself decides whether the viewer is the designated closer. An advisor never sees it.
Gaps: (1) F1, F2 and AG1 are covered by the matrix, the SQL tests and the read tests but not walked in a browser (no Playwright — record a manual run in Stage 6). (2) `getShowingWorkspace.field` calls `get_broker_showing` on its own connection, which cannot see a rolled-back fixture, so `field` is not asserted in `agreement-capture.db.test.ts`. (3) A wrong serial at the photo step leaves an orphaned object in the private bucket (the upload precedes the authorizing RPC, as before); no row is written. (4) The day view's reschedule dialog lists every slot for 14 days without checking the executor's blocks — the server refuses a taken one with `slot_taken`. (5) A showing with no `requirement_id` (a pre-backfill row) cannot be moved or re-assigned from its page. (6) `/admin/showings` shows at most 100 rows and has no executor or sub-city filter yet.

### Tasks
- `/admin/showings` (oversight list) and `/admin/showings/[id]`:
  - columns: requirement/customer, listing, executor, status, outcome;
  - columns add **executed by**;
  - executor actions (start/OTP/complete/no-show/outcome) appear **only** when `actor = executor`, for advisors and admins alike, and call the shared SQL functions;
  - for everyone else the page is read-only, plus "Change executor" / cancel per the matrix.
- `/admin/schedule/**` (field calendar), opened to `advisor`:
  - `apps/portal/components/subcity/*` field-calendar components are generalized from "SubCity rep" to "my calendar" (any executor role): 4 daily slots, block/unblock personal/company time;
  - the field showing screen: start with browser geolocation (soft geofence as today), OTP entry, complete with outcome, no-show with reason;
  - all actions go through the unified `domain/showings.ts` executor actions; remove `completeFieldShowing` usage;
  - the page works at phone width, because advisors and admins execute in the field from a mobile browser. partner-app stays broker-only.
- Advisor settings: no working-hours screen is needed. Availability *is* the calendar (blocks), the same model reps use.
- **Agreement capture (D10)**, `components/agreements/AgreementCapture.tsx`:
  - after an executor completes a showing with outcome `interested` **and** the offer is accepted, the field showing screen offers "Customer ready to sign → Fill Agreement". The same entry exists on `/admin/offers/[id]` for the requirement's advisor;
  - phone-width, the same stage order as partner-app (`draft → filled → tenant_signed → owner_signed → photo_uploaded`), fields locked after the tenant signature;
  - the photo step takes the camera image **and** the serial typed from the form; the server binds it (`wrong_owner` shown as "This form's code is not allocated to the person who started the agreement");
  - an advisor's own "My Agreement Forms" panel lists codes allocated to them (allocated / bound / consumed) so custody is visible to the custodian;
  - the advisor never sees a "Close deal" action.
- `/admin/listings/[id]/close`:
  - lists the listing's **accepted, non-backup offers** (customer, amount, advisor, agreement status, captured by, bound code, photo thumbnail);
  - the closer picks one and re-enters the serial from the form → `closeListingDeal(offerId, payload)`;
  - with no accepted offer the page explains that one must be accepted first;
  - removes `?leadId=` handling.
- Dispute / bypass flows: unchanged, re-pointed to `cancel_reason='bypassed'`.

### Removal
- Old dispatch UI on `/admin/showings` (dispatch / assign-to-admin / schedule buttons)
- Role-based hiding of executor actions (replaced by `actor = executor`)
- `components/showings/*` parts calling the deleted actions
- `components/marketplace/schedule-viewing-sheet.tsx` (D2, Phase 3.7)

### Acceptance criteria
- **Scenario F1 on the UI:** an advisor books with "I'll attend", sees it under "Showings I'm conducting today", runs start → OTP → complete from a phone-width browser, and the requirement workspace shows executed by = the advisor, still owned by the advisor.
- **Scenario F2 on the UI:** delegate to the SubCity Admin, who executes from `/admin/schedule`; the advisor sees the outcome.
- A close without an accepted offer is impossible from the UI and rejected server-side.
- **Scenario AG1 on the UI:** the advisor runs the showing, fills the agreement at phone width, records the tenant signature (the listing shows "Reserved") and photographs the form with its code. The SubCity Admin or Premium Broker (designated closer) records the owner signature and closes by re-entering the serial. The advisor sees the deal in `/admin/advisor/deals`, read-only.
- A second deal on a re-let listing works end to end.

---

## Phase 3.6: Management oversight and reports

**Status: DONE 2026-10-07** (code; not walked in a browser — see gaps).
Built: `/admin/requirements` is now one route for three audiences — the advisor's "My Requirements" (3.3, unchanged), intake's `new`/`qualifying` list, and the management oversight list (`RequirementsOversight`: status, city, sub-city, advisor, age, "needs reassignment", bulk reassign). Filters live in the URL (`oversight-meta.ts`), and the server page re-runs the scoped read for them. `/admin/offers` is the one offers queue (`OffersQueue`): the five plan filters plus an "Open" default, and for management a city / sub-city / advisor narrowing. Reports: `/admin/reports/requirements` (cohort funnel) and `/admin/reports/intake` replace `leads-funnel` and `call-center`, which are deleted along with `CallCenterView` / `LeadsFunnelView` and redirected in `next.config.ts`. The dashboard (`getDashboardMetrics`, `CityAdminSection`) counts requirements; listing detail shows "Requirements interested" (`ListingRequirements`) and the delete guard counts shortlists, inquiries and offers; the advisor user page has "Live requirements" + "Reassign all" (`AdvisorRequirementsCard`).
Backend: `domain/oversight.ts` (list, `listScopeAdvisors`, `bulkReassignRequirements`, `getAdvisorLiveRequirements`, `getRequirementsForListing`), `domain/oversight-filters.ts` (the Prisma-free half, importable by client components), `domain/requirement-reports.ts` (`getRequirementsFunnel`, `getIntakeReport`), `actions/oversight.ts`. Small changes elsewhere: `requirementScopeWhere` / `inquiryScopeWhere` / `intakeSlaMinutes` are exported from `intake-queues.ts`; the "advisor is not active" predicate is now `ADVISOR_INACTIVE_WHERE` in `assignment.ts`, shared by the stand-alone Needs-reassignment list and the oversight filter so the two cannot disagree; `getOffersQueue` takes `cityId` / `subCityId` / `advisorId` (ANDed onto `offerScopeWhere`, so they only narrow).
Decisions worth knowing: (1) **Bulk reassign is N single reassigns**, each in its own transaction through `reassignRequirement`, with one mandatory note and each row's own `expectedAdvisorId`; partial success returns per-row outcomes (`assignment_conflict`, `advisor_not_eligible`, `requirement_closed`, `FORBIDDEN`) rather than an error, and at most 100 rows per call. (2) **The funnel is a cohort** (requirements created in the range); each step is cumulative with the one before, so it cannot exceed it. "Active" means reached an advisor (`current_advisor_id` or an advisor event); exits (`cancelled` / `expired`, by reason) sit beside it, not in it. (3) "Needs reassignment" covers the plan's "paused-without-candidate" for free: `ck_req_owner_when_live` keeps the inactive advisor on a paused row. (4) The stored `sla_breached` tile became **Intake Past SLA**, derived from `created_at` and `intake_sla_minutes`; a **Needs Reassignment** tile was added. (5) `fallback` needed no re-pointing — `domain/showings.ts` writes the same `showing_scheduled` audit row the legacy scheduler did, and the report joins the showing, never a lead. `leakage` now also fires on a live/accepted offer or an `interested` shortlist row, not only a completed showing, and shows counts for each. (6) The intake report: an `intake_agent` gets only their own row and no backlog; qualification rate is per opener (requirements the agent created that have since been qualified), so it is bounded by 1.
Tests: `oversight.test.ts` (scope composition, guards, funnel arithmetic), `oversight.db.test.ts` (12 replica-backed cases, all passing), and the portal's `oversight-meta`, `offers-queue-meta` and `report-meta` tests.
Gaps: (1) The report numbers are checked by the replica tests above, not yet reconciled against direct SQL counts on the backfilled replica — that is Stage 6.3's scripted check. (2) No browser walk of the new screens, and no component-render tests (node-env vitest). (3) `revokeStaff` still calls the lead-era `reassignAdvisorWorkload` after the new `handleAdvisorAssignmentChange` has already re-homed the requirements; it now only touches legacy `leads` / `offers.assigned_advisor_id`. The UI button for it is gone; the function and `advisor-workload.test.ts` are left for Stage 5. (4) The oversight list is capped at 300 rows, stalest first, with a "narrow the filters" note; there is no cursor yet. (5) `getRequirementsForListing` shows names only and is scoped by the listing's place; a broker gets no card. (6) `city_finance` can open `/admin/reports` per the route rule but the index page still redirects them, as before.

### Tasks
- **`/admin/requirements` for admins:**
  - filters: city/sub-city scope, advisor, status, age, "needs reassignment" (advisor blocked/revoked, or paused-without-candidate);
  - bulk "Reassign" with a note.
- **`/admin/offers` for admins:** scope filter.
- **Reports (`packages/api/src/reports.ts` + `components/reports/*`):**
  - `leads-funnel` → `requirements` funnel: created → qualified → active → showing → offer → accepted → fulfilled, plus cancel/expiry reasons;
  - `call-center` → `intake`: inquiries handled, time-to-handle, qualification rate, unreachable rate per agent;
  - `fallback` and `leakage` re-pointed from leads to requirements/offers;
  - `deals` / `commissions` unchanged.
- **Dashboard (`packages/api/src/dashboard.ts`, `components/dashboard/CityAdminSection.tsx`):** lead counts → requirement counts.
- **Listing detail (`components/listings/ListingDetail.tsx`, `ListingsTable.tsx`):** "leads on this listing" → "requirements interested" (from `requirement_listings`) + offers.
- **User detail (`components/users/UserDetail.tsx`):** for advisors, "live requirements" + "Reassign all" (admin).

### Removal
- `admin/reports/leads-funnel`, `admin/reports/call-center` pages
- `components/reports/CallCenterView.tsx`

### Acceptance criteria
- Report numbers reconcile with direct SQL counts on the backfilled replica (scripted check in Stage 6.3).

---

## Phase 3.7: Public marketplace and account

**Status: DONE 2026-10-07** (code; not walked in a browser — see gaps).
Already in place from Stages 1–2 and only verified here: `listing-contact.tsx` (managed → `recordContactInquiry`, then reveal channels, plus "Send Offer"; no schedule button), the find-me form on `submitFindMe`, `/appointments` reading by customer, and the removal of `schedule-viewing-sheet.tsx`, `requestShowing` and `runHistoricalAdoptionSync`. Built here:
- **`/account/requests`** replaces `/account/leads`: `public/requirements.ts` (`getMyRequirements`, `cancelMyRequirement`, both thin `callRpc` wrappers — the access rule is `_actor_customer()` in SQL), `public/requirements-core.ts` (row mapping, open/closed, ordering, the summary parts), `MyRequestsList`. Each card shows status, a one-line summary, the advisor card (with call), showing/offer/shortlist counts, and "Cancel request" while the requirement is open (`customer_cancelled`; the server cascades to its offers, showings and follow-ups). `getTenantLeads` is deleted, `/account/leads` redirects (`next.config.ts`), `account-nav`, the account overview card and `notification-link.ts` point at the new route, and the public `resolveNotificationHref` maps an old `/account/leads` deep link forward. A profile with no customer row (`not_a_customer`) reads as an empty list, not an error.
- **Offers** read `state` + `close_reason` + `ghost` (`offers-core.ts`: `OfferState`, `OfferCloseReason`, `isOfferDraft`, `offerTurn`; `'ghost'` added to `OfferStatus`, where it was already a real legacy value the types omitted). A draft is told apart from an owner counter by `state` — the derived legacy `status` is `awaiting_tenant` for both, so reading `status` would have shown the customer Accept / Decline / Counter on their own advisor's draft. A draft shows "Your advisor prepared this offer: Confirm / Decline" → `confirmOfferDraft` (`confirm_offer_draft`) / `declineOfferDraft` (`withdraw_offer`, which accepts a draft). The advisor card now shows whenever the customer has an advisor (with a call link), not only on a live high-value negotiation. An offer closed by circumstance (`competing_offer_won`, `listing_unavailable`, `requirement_closed`) says so instead of reading "Declined". `lib/offer-status.ts` pills take the offer, not the status.
- **`/appointments`** list rows and the detail screen show the advisor (with a call button) and, when someone else runs the visit, "Viewing led by".
- `requests` namespace and the new `offers` / `appointments` strings in `en` and `am`.
Tests: `offers-core.test.ts` (draft vs counter, turn, ghost), `requirements-core.test.ts`, `lib/offer-status.test.ts`.
Gaps: (1) Not walked in a browser, and no component-render tests (node-env vitest) — the Scenario A customer half (guest contact → OTP → request + advisor under Account → showing → offer → acceptance) is a Stage 6 manual run. (2) The scenario's closing "deal confirmation prompt" has no screen of its own: the Phase 3.7 tasks do not define one, and today it reaches the customer as a notification. (3) `getMyRequirements` is covered by the existing `my-requirements.db.test.ts` at the SQL level but not through `callRpc`; the replica suite was not run here. (4) The old `account.enquiries*` / `navEnquiries` / `cardEnquiriesBody` strings are left for Stage 5.4, as the plan says. (5) After a cancel the card is updated locally rather than refetched; the next navigation re-reads the truth. (6) Closed requests stay listed beneath the open ones, with no pagination (a customer's own requirements are few).

### Tasks
- **`components/marketplace/listing-contact.tsx`:**
  - managed listing: "Talk to GezaLink" → `recordContactInquiry` (`create_inquiry`), then reveal channels (same UX), plus "Send Offer";
  - direct listing: unchanged (owner channels);
  - remove the "Schedule viewing" button and sheet (D2).
- **Find-me form** → `submitFindMe`.
- **Offer sheet / `/offers`, `/offers/[id]`:**
  - read `state` + `close_reason`;
  - show the **advisor card** (requirement's advisor);
  - drafts show "Your advisor prepared this offer: Confirm / Decline" → `confirm_offer_draft` / `withdraw_offer`.
- **`/appointments`:** read via the customer; show the advisor.
- **`/(public)/account/leads` → `/(public)/account/requests`:**
  - "My property requests": the requirement list from `get_my_requirements`, each with status, summary, advisor card, and counts of showings/offers;
  - the customer may cancel their own requirement (`customer_cancelled`).
- **`account-nav.tsx`:** link rename.
- **`public/tenant-account.ts#getTenantLeads`** → `getMyRequirements`.
- **Auth:** `components/marketplace/auth-modal-host.tsx` / `lib/sync/orchestrator.ts`: remove `runHistoricalAdoptionSync`. Linking happens server-side in the auth hook (Phase 2.2).

### Removal
- `/(public)/account/leads/page.tsx`
- `schedule-viewing-sheet.tsx`
- `public/showings.ts#requestShowing` usage
- lead strings in the public i18n catalogs (Stage 5.4)

### Acceptance criteria
- **Scenario A, customer half,** on web:
  - a guest contacts → signs in with OTP → sees their request and their advisor under Account → receives a showing → offer → acceptance → deal confirmation prompt.

---

## Stage 3 summary

| | |
|---|---|
| **CREATE** | Routes: `/admin/intake/**`, `/admin/customers/**`, `/admin/requirements/**`, `/admin/offers/**`, `/admin/follow-ups`, `/admin/activity`, `/admin/lister-verification`, `/admin/reports/{requirements,intake}`, `/(public)/account/requests`. Component folders: `intake/`, `customers/`, `requirements/`, `offers/`, `follow-ups/`, `activity/`, `lister-verification/`. |
| **MODIFY** | `route-rules.ts`, `Sidebar.tsx`, `middleware.ts`, `user-meta.tsx`, `UserManager.tsx`, `AuditLogTable.tsx`, `notification-link.ts`, advisor dashboard/report/deals, showings/schedule pages, listing close page, reports, dashboard, listing/user detail, public listing-contact/offers/appointments/account |
| **MIGRATE** | none (data already backfilled in Stage 2) |
| **REMOVE** | 19 routes (`/admin/leads/**`, `/admin/call-center/**`, `/admin/advisor/{cases,availability,follow-ups,offers}/**`, two reports, `/account/leads`); `components/leads/`, `components/call-center/` (folder deleted after moves), `AdvisorCasesTable.tsx`, `AdvisorAvailabilityQueue.tsx`, `CallCenterView.tsx`, `schedule-viewing-sheet.tsx` |
