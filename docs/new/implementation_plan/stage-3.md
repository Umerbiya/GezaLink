# Stage 3: Portal (Intake, Advisor, Customer 360, Oversight, Public Site)

**Status:** NOT STARTED
**Goal:** The portal shows only the real business objects: **Customers, Requirements, Inquiries, Activity, Follow-ups, Showings, Offers, Deals.** Every legacy CRM route and component is deleted, not renamed.

**Deploys together with Stage 2.**

**Before writing any page:**
- Read `AGENTS.md`. This Next.js version differs from training data; check `node_modules/next/dist/docs/` for the APIs used.
- Every page server-checks access through the Stage 2 actions. `route-rules.ts` and `Sidebar.tsx` are UX, not security.

---

## Phase 3.1: Shell, navigation, route rules, vocabulary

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
