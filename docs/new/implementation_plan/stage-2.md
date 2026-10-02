# Stage 2: Backend (Domain Operations, RPC Rewrite, API Registry)

**Status:** NOT STARTED
**Goal:** Every **write** path, portal Server Actions and SQL RPCs alike, uses the new model. Stage 2 ships as **one coordinated deploy**: migration, portal build, `apps/api` build.

After this stage:
- no code writes `leads`, `contact_attempts`, `property_requests`, `callbacks` or `offer_advisor_actions`;
- old portal screens may still render legacy reads until Stage 3 replaces them. That is acceptable only because Stage 3 follows immediately. Do not release Stage 2 to production without Stage 3 if that cannot be scheduled.

**Recommended rollout.** Develop Stages 2 and 3 on one branch. Deploy them together. Rehearse first on the self-hosted stack.

## Architecture rules for this stage

1. **Module layout.** New code lives in `packages/api/src/domain/`:
   - `permissions.ts`, `customers.ts`, `inquiries.ts`, `requirements.ts`, `assignment.ts`, `shortlist.ts`, `activities.ts`, `follow-ups.ts`, `showings.ts`, `offers.ts`, `deals.ts`, `intake-queues.ts`, `advisor-queues.ts`;
   - one `index.ts` re-export.
   - Server Actions (`'use server'`) are thin wrappers in `packages/api/src/actions/*.ts`. Each one:
     1. resolves the actor (`getMyProfile`, `assertActiveAssignment`);
     2. calls `can()`;
     3. calls the domain function;
     4. revalidates;
     5. returns `ServerActionResult<T>`.
2. **Where writes happen.**
   - Workflow-state writes call the Phase 1.7 SQL core functions **inside one Prisma transaction**. The portal's Prisma connection runs as `service_role`, and the actor id is passed explicitly as `p_actor`.
   - `EXECUTE` on `_*` functions is granted to `service_role` only. Revoke it from `anon`/`authenticated`.
   - Consumer and broker RPCs (`SECURITY DEFINER`, reached via `apps/api`) call the same `_*` functions internally.
3. **No direct status writes.** Phase 1.6 guards enforce this. A code review rejects any `prisma.<model>.update({ data: { status… } })` on requirements, offers or showings.
4. **Error codes are API.** New codes are bare snake_case. Mobile copy maps add them in Stage 4. Existing codes on rewritten RPCs keep their text: `offer_exists`, `not_your_turn`, `offer_closed`, `offer_too_low`, `counter_limit_reached`, `listing_not_found`, `showing_not_found`, `code_required`, `reason_required`, `not_started`, `invalid_input`, `rate_limited`.
5. **`apps/api` request paths keep using `withUser()`.** Never a bare `prisma.*`.
6. **Advisory-locked crons** pin lock + job + unlock to one session via `prisma.$transaction` (CLAUDE.md, phase-9-findings §0.2).

---

## Phase 2.1: Permissions matrix

### Objective
One server-side authorization source. Route rules and the sidebar become UX only.

### Backend (CREATE)
`packages/api/src/domain/permissions.ts`:

```ts
export type Action = /* union of every row below */;
export function can(actor: Actor, action: Action, resource: ResourceScope): boolean;
export function assertCan(...): void; // throws appError('FORBIDDEN', …)
```

`ResourceScope` carries:
- `cityId`, `subCityId`;
- `currentAdvisorId`;
- `requirementStatus`;
- `listingResponderId` (`coalesce(local_broker_id, owner_id)`);
- `customerProfileId`;
- `executorId`.

The matrix is exported as data so `permissions.test.ts` can iterate it.

### RBAC matrix (authoritative; "scope" = intake by `intake_city_assignments`, subcity_admin by sub-city, city_admin by city, advisor by `current_advisor_id`)

| Action | intake_agent | advisor | subcity_admin | city_admin | super_admin | customer (self) | property side | executor | city_finance |
|---|---|---|---|---|---|---|---|---|---|
| customer.read (360) | scope | customers with a requirement they currently own | scope | scope | ✓ | own (limited) | – | – | – |
| customer.create / find | scope | ✓ (for a requirement they own) | – | – | ✓ | via entry RPCs | – | – | – |
| customer.update (name, contacts, prefs) | scope | own customers | – | – | ✓ | own profile only | – | – | – |
| customer.set_status | – | – | – | scope | ✓ | – | – | – | – |
| customer.merge | – | – | – | scope | ✓ | – | – | – | – |
| inquiry.handle (link / unreachable / spam) | scope | – | – | – | ✓ | – | – | – | – |
| requirement.create | scope | ✓ (own customer; becomes theirs) | – | – | ✓ | via entry RPCs | – | – | – |
| requirement.update_criteria | scope while `new/qualifying` | owner while `active/paused` | – | – | ✓ | – | – | – | – |
| requirement.qualify / activate | scope | – | – | – | ✓ | – | – | – | – |
| requirement.assign (initial) | scope | – | – | – | ✓ | system | – | – | – |
| requirement.reassign | only if current advisor blocked/revoked | – (no self-reassign) | advisors of own sub-city | scope | ✓ | – | – | – | – |
| requirement.pause / resume | – | owner | – | – | ✓ | – | – | – | – |
| requirement.cancel | scope while `new/qualifying` | owner | scope | scope | ✓ | own (`customer_cancelled`) | – | – | – |
| requirement.fulfill | system only (deal verified) | | | | | | | | |
| requirement.expire | system only (cron) | | | | | | | | |
| requirement.merge / move_listing | scope while `new/qualifying` | owner (both sides) | – | – | ✓ | – | – | – | – |
| shortlist.write | scope while `new/qualifying` | owner | – | – | ✓ | mark interest/reject on own | – | – | – |
| activity.log | scope | owner | – | – | ✓ | – | – | – | – |
| follow_up.schedule | scope | owner | – | – | ✓ | – | – | – | – |
| follow_up.complete | assignee | assignee | – | – | ✓ | – | – | – | – |
| showing.book | scope | owner | – | – | ✓ | – (D2) | – | – | – |
| showing.assign_executor (before start) | scope | owner | scope | scope | ✓ | – | – | – | – |
| showing.reschedule | scope | owner | – | – | ✓ | – | – | ✓ (any role) | – |
| showing.cancel | scope | owner | scope | scope | ✓ | own, before `in_progress` | – | `owner_cancelled` only | – |
| showing.start / verify_otp / complete / no_show / outcome | – | when executor | when executor | when executor | **no** | – | premium broker when executor | ✓ (authorization = being the assigned executor; D6) | – |
| calendar.manage_own | – | ✓ | ✓ | ✓ | – | – | broker (partner-app) | – | – |
| showing.flag_bypass | – | – | scope | scope | ✓ | – | – | – | – |
| offer.draft | – | owner | – | – | – | – | – | – | – |
| offer.confirm_draft | – | – | – | – | – | own | – | – | – |
| offer.submit | – | owner (on behalf, consent) | – | – | – | own | – | – | – |
| offer.customer_side_respond (counter/accept/reject/withdraw) | – | owner (on behalf, consent) | – | – | – | own | – | – | – |
| offer.property_side_respond | on behalf (consent) | **never** | scope, on behalf | – | ✓ on behalf | – | ✓ | – | – |
| offer.report_fall_through | – | owner | scope | – | ✓ | own | ✓ | – | – |
| offer.outreach_log / nudge | – | owner | – | – | ✓ | – | – | – | – |
| offer.ghost_call / resolve_off_platform | scope | owner (customer-side ghosts) | – | – | ✓ | – | – | – | – |
| lister_task.resolve | scope | owner (own requirement's tasks) | – | – | ✓ | – | – | – | – |
| reservation.extend | scope | – | scope | – | ✓ | – | – | – | – |
| agreement.create / fill / tenant_signed (D10) | – | **when capturer** (owner of the offer's requirement, or executor of the completed showing) | when capturer | when capturer | **no** | – | premium broker when capturer | ✓ when executor of the completed showing | – |
| agreement.edit (after create) | – | `filled_by` only | `filled_by` only | `filled_by` only | no | – | `filled_by` only | – | – |
| agreement.owner_signed / photo + bind code | – | `filled_by` | `filled_by` or designated closer | `filled_by` or designated closer | no | – | `filled_by` or designated closer | – | – |
| agreement_code.hold (custody; be allocated) | – | ✓ | ✓ | ✓ | – | – | premium broker | – | – |
| agreement_code.issue / allocate / void | – | – | – | ✓ (own city) | ✓ | – | – | – | – |
| reservation_conflict.resolve | – | – | scope | scope | ✓ | – | – | – | – |
| deal.close (confirms the bound code) | – | **never** (D10, D4) | designated closer | designated closer | ✓ (support) | – | premium broker when designated closer | – | – |
| deal.verify / reject / finance | – | – | – | – | ✓ (manual override) | – | – | – | ✓ |
| offers / showings / requirements read (oversight) | scope (read) | owner | scope | scope | ✓ | own | own listing | own showings | deal-linked only |

**Previous owner after reassignment.** Advisor A has **no** access to the requirement after a move to B. A's past actions stay visible in history to B and to admins.

### Tests
`packages/api/src/__tests__/permissions.test.ts`:
- every row × every role: allow vs deny, including scope mismatches (other city, other advisor, terminal status);
- table-driven from the exported matrix.

### Removal
Per-module role constants, replaced by `can()`:
- `ADVISOR_QUEUE_ROLES`, `ADVISOR_ACTION_ROLES` (`offers.ts`);
- `SHOWINGS_ROLES`, `SHOWING_WRITE_ROLES` (`showings.ts`), `CALENDAR_ROLES` / `requirePortalActor` (`subcity-field.ts`), SQL `_can_reschedule`;
- `ensureCallCenter` (`scheduling.ts`);
- `ensureCaseAccess` (`advisor-ownership.ts`);
- `ensureTaskOwnership` (`lister-verification.ts`);
- `requireAgreementActor` (`agreements.ts`), `requireCodeAdmin`'s role list (moves into the matrix), SQL `_require_scheduler` (no callers left after 2.6 and 2.8).

### Acceptance criteria
- 100% of matrix rows are covered.
- No Server Action in `packages/api/src/actions/` lacks an `assertCan` call. Enforced by a lint-style test that scans the folder.

---

## Phase 2.2: Customer operations

### Backend (CREATE) — `domain/customers.ts` + `actions/customers.ts`

| Function | Notes |
|---|---|
| `findOrCreateCustomer(tx, input, actor)` | Wraps `_find_or_create_customer`. |
| `updateCustomer(id, {fullName, preferredLanguage, preferredChannel}, actor)` | Writes `audit_logs` `customer_updated`. |
| `addCustomerContact(id, {kind, value, isWhatsapp}, actor)` | Normalizes. A unique violation → `contact_belongs_to_other_customer`, returning the other customer's id **only** to roles allowed `customer.merge`. |
| `removeCustomerContact(contactId, actor)` | Refuses to remove the last contact, or a `verified_at` contact. |
| `setCustomerStatus(id, status, reason, actor)` | Through the transition guard. |
| `mergeCustomers(sourceId, targetId, actor, note)` | One transaction. Moves contacts (skips duplicates), requirements, inquiries, offers, showings, activities, follow-ups, and `profile_id` if the target has none. Source → `inactive` + `merged_into_id`. `audit_logs` `customer_merged`. Refuses if both have a `profile_id`. |
| `linkCustomerToProfile(profileId)` | Wraps `_link_customer_profile`. |
| `getCustomer360(id, actor)` | Read model, see Stage 3.4: customer, contacts, requirements (live + history) with advisor, shortlist per requirement, showings, offers (latest amounts), activity timeline, follow-ups. Scoped by `can('customer.read')`. |
| `searchCustomers(query, actor)` | By normalized phone/email/telegram or name prefix; city-scoped. |

**Sign-in hook.** After Better Auth sign-in/sign-up and after phone-OTP verification:
- `packages/api/src/auth-server.ts` hooks call `linkCustomerToProfile` (best-effort, logged);
- this replaces `apps/portal/lib/sync/orchestrator.ts → runHistoricalAdoptionSync`;
- `apps/api` gets the same hook in its Better Auth instance.

### Removal (code deleted in this phase)
- `customer-identity.ts`, `customer-identity-keys.ts` (normalizers re-homed in `domain/customers.ts` using `core-sdk`);
- `customer-cases.ts`;
- `public/adoption-sync.ts` and its call in `apps/portal/lib/sync/orchestrator.ts`;
- `contact-attempts.ts#captureCustomerContact/updateCustomerPreferences/matchContactAttempt`.

Old tests: `customer-identity.test.ts` and `customer-identity-keys.test.ts` are rewritten as `customers.test.ts` (normalization + merge rules).

### Acceptance criteria
- `customers.test.ts` and `sql-core.db.test.ts` green.
- A merge test proves no orphaned child rows.

---

## Phase 2.3: Inquiry ingestion (all entry points converge)

### Objective
Contact Property, Send Offer, Find Me, phone, WhatsApp and walk-in all produce: Inquiry → Customer (when identifiable) → Requirement.

### SQL (CREATE / REWRITE), mirrored in `marketplace-app/db/`

| RPC | Change |
|---|---|
| `create_inquiry(p_listing_id uuid, p_device_id text DEFAULT NULL)` → `jsonb` (channels) | **New.** Managed listings only: `not_high_value` keeps today's `NOT_HIGH_VALUE` meaning. Velocity guards on `inquiries` (device 10/h, contact 5/h, IP 30/h), replacing `lead_submission_log`. If `auth.uid()` is set: `_link_customer_profile` → customer → `_find_or_create_requirement` → inquiry `outcome='linked'` (auto-handled, `handled_by_id` null) and `requirement_listings` upsert. If guest: an open inquiry with `expires_at = now() + contact_attempt_ttl_hours`. Returns the same channel payload `create_contact_attempt` returns today (phone/WhatsApp/Telegram routing). |
| `create_contact_attempt(...)` | **Compat wrapper.** Its body becomes `return create_inquiry(p_listing_id, p_device_id)`; `p_contact` is ignored. It exists **only** for installed marketplace builds. Removed in Stage 5.3 after the forced-update floor (Stage 4.3). |
| `create_find_me_request(...)` (same 18-arg signature) | **Rewrite.** Contact required (`contact_required`). `_find_or_create_customer` (name, contact, profile). **Always creates a new requirement** in `new`: a find-me is an explicit new brief, not an attach. Criteria come from the args; `city_id` from the sub-city or `p_sub_city_name` lookup. Inquiry `find_me` linked to it. Returns `{ request_id: <requirement id> }`; the key name is kept for old builds. |
| `submit_lead` | **Delete** (no caller; verified in `registry.test.ts` and both apps). |

### Portal (REWRITE) — `packages/api/src/public/inquiries.ts`
- `recordContactInquiry(listingId)` replaces `public/contact-attempt.ts#createContactAttempt`.
- `getContactChannels(listingId)` moves in from `public/contact-attempt.ts`.
- `submitFindMe(input)` replaces `public/find-me.ts#submitFindMeRequest`.

Both call the RPCs via `callRpc` so web and mobile share one implementation.

### Staff entry (CREATE) — `domain/inquiries.ts`

| Function | Notes |
|---|---|
| `logInboundInquiry({channel: 'phone_call'\|'whatsapp'\|'telegram'\|'walk_in', contact, name, listingId?, note}, actor)` | Intake receiving a call. Creates customer + inquiry (open). Optional activity `call` (inbound). |
| `linkInquiry(inquiryId, {customerId \| contact…}, {requirementId \| 'new' + criteria}, actor)` | Sets the customer/requirement; `outcome='linked'`. Upserts the shortlist when the inquiry has a listing. |
| `markInquiryUnreachable(inquiryId, note, actor)` | Note required. Replaces `markContactAttemptUnreachable`. |
| `markInquirySpam(inquiryId, note, actor)` | |
| `expireInquiries()` | Cron body (Phase 2.9). |

### Removal
- `public/contact-attempt.ts`, `public/find-me.ts`, `public/leads.ts` (`reUnlockContactLinks` → `public/inquiries.ts#getContactChannels`);
- `contact-attempts.ts#getPendingContactAttempts/getContactAttemptStats/getContactAttemptDetail/convertContactAttemptToLead/markContactAttemptUnreachable`;
- `property-requests.ts` (entire), `find-me-requirement.ts` → renamed `domain/requirement-criteria.ts` (the search-filter → criteria extraction is kept; it is genuinely needed).

### Acceptance criteria
- Scenario tests:
  - a signed-in user contacting 5 listings → 1 customer, 1 requirement (same purpose), 5 shortlist rows, 5 inquiries;
  - contact + find-me within seconds → 1 customer, 2 requirements (find-me is explicit);
  - guest dial tap → open inquiry, no customer.
- The old `create_contact_attempt` call shape still returns channels.

---

## Phase 2.4: Intake operations

### Backend (CREATE) — `domain/requirements.ts`, `domain/intake-queues.ts`

| Function | Notes |
|---|---|
| `createRequirement(customerId, criteria, actor)` | Status `new`. An advisor creating one → assigned to them, still `new` until qualified. |
| `updateRequirementCriteria(id, patch, actor)` | Permission depends on status. Diff written to `audit_logs` `requirement_updated`. Replaces `amendLeadQualification` + the qualify-field overwrite split. |
| `startQualifying(id, actor)` | `new` → `qualifying`. Optional; marks "I'm on it" so two agents don't both call. |
| `qualifyRequirement(id, {criteria, advisorId?}, actor)` | One transaction: update criteria; set `qualified_at/by`; `_assign_requirement_advisor` (explicit `advisorId`, or `resolve_requirement_advisor`); `_transition_requirement(→active)`. No advisor available → raises `no_advisor_available`. The requirement stays `qualifying` and is flagged in the inbox. |
| `cancelRequirement(id, reason, note, actor)` | Calls `_transition_requirement(→cancelled)` (cascade in Phase 2.9). |
| `mergeRequirements(sourceId, targetId, actor)` | Same customer only (`requirement_customer_mismatch`). Moves inquiries, shortlist (dedupe on `(requirement, listing)`, keep the most advanced status), showings, offers, activities, follow-ups. Source → `cancelled` reason `merged` + `merged_into_id`. |
| `moveListingToRequirement(requirementListingId, targetRequirementId, actor)` | Moves the shortlist row plus any showings/offers on that listing for that customer. |

**Intake queues** (`domain/intake-queues.ts`) replace five call-center sources:

| Queue | Contents |
|---|---|
| `getIntakeInbox(actor, filters)` | Open inquiries (`handled_at IS NULL`, unexpired) **plus** requirements in `new`/`qualifying`. City-scoped. Ordered by derived SLA: inquiry expiry first, then requirement age vs `system_configuration` intake SLA minutes. Filters: channel, sub-city, property type. Each row: channel, customer name/phone (masked per role), listing (if any), age, SLA state, "returning customer" badge (customer has prior requirements). |
| `getIntakeDashboard(actor)` | Counts (open inquiries, new, qualifying, overdue, no-advisor-available, follow-ups due), plus my active intake. |
| `getIntakeSlaState(row)` | Pure. Replaces `call-center-sla.ts`; keeps its constants and deletes the Lead SLA mechanism. |

Keep `call-center` working hours: `system_configuration` columns plus the settings form, re-homed (Stage 3.2).

### Removal
- `contact-attempts.ts` (remaining functions: `getLeadForQualification`, `qualifyLead`, `amendLeadQualification`, `getCandidateAdvisorsForLead`, `reassignLeadAdvisor`);
- `leads.ts#getLeads/getLeadDetail` (`getSystemConfig`/`updateSystemConfig` move to `system-config.ts`);
- `lead-closure.ts` (reasons re-homed as `RequirementCloseReason` labels in `domain/requirements.ts`);
- `availability.ts` (entire; see 2.5 for what replaces each function);
- `call-center-hub.ts`, `call-center-inbox.ts`, `call-center-dashboard.ts`, `call-center-sla.ts`, `call-center-tasks.ts`;
- `customer-identity.ts#resolveCarriedQualification` (carry-forward is obsolete).

Tests deleted: `lead-close-paths.test.ts`, `lead-closure.test.ts`, `property-requests.test.ts`, `find-me-requirement.test.ts` (→ `requirement-criteria.test.ts`), `call-center-sla.test.ts` (→ `intake-sla.test.ts`), `advisor-case-access.test.ts` (→ permissions).

### Acceptance criteria
- Two agents qualifying the same requirement concurrently: one succeeds; the other gets `assignment_conflict` or `illegal_transition`.
- `qualifyRequirement` without a customer name → `customer_name_required`.

---

## Phase 2.5: Advisor operations (assignment, shortlist, activities, follow-ups)

### Backend (CREATE)

**`domain/assignment.ts`**

| Function | Notes |
|---|---|
| `reassignRequirement(id, toAdvisorId, note, actor)` | Reason `manual_reassignment`; `expected_current` = the current value read by the UI (stale → `assignment_conflict`). |
| `listCandidateAdvisors(requirementId, actor)` | Same tiers as the resolver, **including** the platform tier. Fixes the empty-picker defect in `docs/crm/03` §4. |
| `handleAdvisorAssignmentChange(advisorId, newStatus)` | Called from `role-assignment.ts#setAssignment`. `revoked` → for each live requirement, `resolve_requirement_advisor` + `_assign_requirement_advisor(reason='advisor_revoked')`; none available → requirement `paused` + appears in the admin "Needs reassignment" list. `blocked` → no automatic move (blocked = no **new** work, existing continues; `AssignmentStatus` semantics); new assignments skip blocked advisors (already in the resolver). |

**`domain/shortlist.ts`** — replaces `availability.ts#swapLeadProperty/getSimilarListings`:

| Function | Notes |
|---|---|
| `getMatchingListings(requirementId, actor)` | Active, managed, public listings matching the criteria (purpose, type, area set, budget band, bedrooms). Excludes listings already on the shortlist. Reuses `public/search.ts` filters. |
| `suggestListing(requirementId, listingId, note, actor)` | Upsert, source `advisor_match`, status `suggested`. |
| `setShortlistStatus(requirementListingId, status, note, actor)` | `interested` / `rejected` / `unavailable`. **Never touches requirement status.** |

**Listing availability** (replaces `availability.ts#markAvailabilityConfirmed/markAvailabilityUnavailable/logListerCall`):
- `domain/listing-availability.ts`: `confirmListingAvailable(listingId, actor)` stamps `listings.last_verified_at`; `reportListingUnavailable(listingId, reason, actor)` → listing lifecycle (Phase 2.9 cascade).
- `logListerCall(listingId, requirementId?, disposition, note)` writes an `activities` `call` row (outbound, `listing_id`) and opens/updates a `ListerVerificationTask` (`trigger='availability_check'`, `requirement_id`). Same rules as today.

**`domain/activities.ts`**
- `logActivity({customerId, requirementId?, inquiryId?, listingId?, offerId?, showingId?, type, direction?, disposition?, body}, actor)`. Call rules come from `call-disposition.ts#validateCallLog`, which is kept.
- `getActivityTimeline(scope, actor)`, where scope is customer | requirement | actor-self.

**`domain/follow-ups.ts`** — from `callbacks.ts`, re-keyed:
- `scheduleFollowUp`, `completeFollowUp`, `rescheduleFollowUp`, `markFollowUpMissed`, `cancelFollowUp`, `getFollowUpQueue(actor, bucket: due_now|overdue|today|upcoming)`.
- Context is a requirement or an inquiry.
- Default assignee: the requirement's current advisor; for an inquiry, the scheduling agent.
- On reassignment, open follow-ups assigned to the old advisor move to the new one (inside `_assign_requirement_advisor`).

**`domain/advisor-queues.ts`** — replaces `advisor-dashboard.ts`, `advisor-availability.ts`, the advisor half of `offers.ts#getAdvisorOfferQueue`:
- `getAdvisorDashboard(actor)`: my live requirements by "next action" (needs first contact, needs matching, showing upcoming, offer awaiting customer, offer awaiting property side / ghost, follow-up due); today's showings; offers needing action.
- `getMyRequirements(actor, filters)`.

### Removal
- `advisor-ownership.ts`, `advisor-availability.ts`, `advisor-dashboard.ts` (rewritten), `availability.ts`;
- `callbacks.ts` → `domain/follow-ups.ts`; `callback-reason.ts` → labels in `follow-ups.ts`;
- `call-center-interactions.ts` → `getActivityTimeline`;
- `offers.ts#getOfferAdvisorActions/recordAdvisorAction` → `logActivity(type='owner_outreach'|'note')` + `nudgePropertySide(offerId)` (in-app notification to the responder, as today).

Tests: `advisor-workload.test.ts` → `resolver.db.test.ts`; `callback-reason.test.ts` → `follow-ups.test.ts`.

### Acceptance criteria
- **Reassignment test (Scenario E):** A → B. Afterwards:
  - `current_advisor_id = B`;
  - one event row;
  - open follow-ups moved;
  - A gets FORBIDDEN on the requirement;
  - the offer advisor read model shows B.
- **Revoke test:** auto-reassigns, or pauses when there is no candidate.

---

## Phase 2.6: Showings

### Objective
- One booking path and one completion path.
- **Execution is an assignment, not a role** (`workflow_diagnosis.md` D6). The advisor can book **and** execute. Brokers and SubCity/City Admins execute as today.
- **Requirement ownership never moves** because of a showing.
- Showing outcomes never change requirement status.

### Execution authorization (applies to every path below)
- **Rule:** a physical-workflow action (start, OTP verify, complete, no-show, outcome) is allowed **iff** `actor = showing.executor` (`_require_showing_executor`).
- The actor's role only decides **eligibility to be assigned** (`_executor_candidates`). It never grants execution on its own.
- `super_admin` is no longer an implicit executor. It may cancel or reassign the executor, which closes the `loadOwnedShowing` remote-execution loophole.

### SQL (REWRITE), mirrored in `partner-app/db/` and `marketplace-app/db/`

| RPC | Change |
|---|---|
| `start_broker_showing` | `_require_showing_executor(p_showing_id)` replaces `_require_scheduler()` + the `assigned_rep_id/assigned_broker_id = b` predicate. Stamps `executed_by_id = auth.uid()`, `started_at`, GPS and the geofence flag (logic unchanged). `_transition_showing(→in_progress)`. Works for advisor, broker, SubCity Admin and City Admin executors alike. |
| `verify_broker_showing_code` | `_require_showing_executor`. OTP logic unchanged. |
| `complete_broker_showing(p_showing_id, p_outcome, p_note)` | `_require_showing_executor`. Signature unchanged. Accepts the old outcome strings: `tenant_did_not_attend` → `no_show` (note required); `owner_cancelled` → `cancelled(owner_cancelled)` + slot delete + `listings.last_verified_at = null` (as today). `interested` / `not_interested` / `needs_follow_up` → `completed` + `outcome_v2` + shortlist status (`interested` / `rejected` / unchanged). Writes **no** requirement status. Notifies the **requirement's current advisor** when the executor is someone else; an advisor executing their own showing gets no self-notification. This replaces today's broadcast to every call-center agent in the city. If outcome is `needs_follow_up`, creates a follow-up for the advisor (due in 24h). |
| `reschedule_broker_showing` | `_require_showing_executor` replaces `_can_reschedule` (which is deleted). The assigned executor, whatever their role, may move the showing within their own calendar. |
| `get_broker_showing` | Readable by the executor (`_require_showing_executor`). Returns `customer_first_name`, advisor name + phone (for coordination; omitted when the executor **is** the advisor) and requirement summary (occupants, move-in). No customer phone before OTP; anti-leakage unchanged. |
| `list_broker_slots`, `block_broker_slot`, `unblock_broker_slot` | Partner-app (broker) only, gated by `_require_broker`. Advisors and admins manage their calendars through the portal's `calendar-slots` actions (below). Brokers keep `_require_scheduler`-equivalent access to their own calendar. |
| `notify_overdue_showings` | Executor field; notifies the executor of any role. |
| `cancel_showing(p_showing_id)` (customer) | Authorizes via `_actor_customer()` and the showing's `customer_id`. Only before `in_progress`. `cancel_reason='customer_cancelled'`. |
| `confirm_showing(p_showing_id)` (customer) | Same authorization change. |
| `get_my_appointments()` | Keyed by `_actor_customer()`. Adds `advisor` (name, phone) and `executor_name` per row. |
| `request_showing` | **Delete** (D2). |
| `_require_scheduler` | **Deleted** at the end of Stage 2. Showing RPCs move to `_require_showing_executor` (here) and agreement RPCs to `_require_agreement_capturer` (Phase 2.8, D10). Nothing still calls it. |

### Portal (REWRITE) — `domain/showings.ts`

| Function | Notes |
|---|---|
| `getExecutorCandidates(requirementId, listingId, actor)` | Wraps `_executor_candidates`: current advisor ("I'll attend"), the cascade default delegate (with `fallbackReason` chips as today), other eligible delegates, cover advisors. |
| `getBookingContext(requirementId, listingId, executorId, actor)` | From `scheduling.ts#getSchedulingContext`. Synthesized slots on the **chosen executor's** calendar; the four fixed daily slots, blocks and bookings are unchanged. |
| `bookShowing(requirementId, listingId, executorId, slotKey, actor)` | From `scheduling.ts#createShowing`. `can('showing.book')`: the current advisor or an in-scope intake agent (super_admin). Preconditions: requirement `active`/`paused` (`requirement_not_active`); listing active + managed; `executorId` ∈ candidates (`executor_not_eligible`). The executor is re-validated at confirm time, like today's double resolution, to catch a block applied mid-booking. Creates the showing with `customer_id`, `requirement_id`, `requested_by_id = actor`, `executor_id`, `status_v2='confirmed'`, OTP minted, calendar slot on the executor's calendar (race guard `uq_calendar_slot_owner_start` unchanged). Upserts shortlist (source `showing`, status `interested`). Notifies customer, executor (if not the actor) and advisor (if not the actor). |
| `reassignShowingExecutor(showingId, executorId, slotKey?, actor)` | `can('showing.assign_executor')`. Calls `_assign_showing_executor`. Allowed only before `in_progress`. Never touches the requirement. |
| `rescheduleShowing(showingId, slotKey, actor)` | Booker roles (advisor owner, intake) via the portal, or the executor. Same executor, new slot. |
| `cancelShowing(showingId, reason, note, actor)` | |
| `startShowing / verifyShowingCode / completeShowing / markNoShow` | Portal-side executor actions for **any executor using the portal**: advisors, SubCity Admins, City Admins (from `subcity-field.ts`). Each calls the **same SQL functions** as partner-app (`start_broker_showing`, `verify_broker_showing_code`, `complete_broker_showing`) via `callRpcAs(actor)`. **One** completion implementation; authorization is `_require_showing_executor` in SQL. |
| `flagBypass(showingId, note, actor)` | Kept (dispute creation unchanged). |
| `getShowings(actor, filters)`, `getShowingDetail(id, actor)` | Oversight, scoped by `can`. Plus `getMyShowingsToConduct(actor)`: showings where `executor = actor`, for advisors and admins alike. |

**`calendar-slots` / field calendar** (from `subcity-field.ts`):
- `getMyCalendar`, `blockMySlot`, `unblockMySlot` become available to **`advisor`**, `subcity_admin` and `city_admin` for their **own** calendar. `CALENDAR_ROLES` adds `advisor`; `requirePortalActor` is replaced by `can()`.
- Oversight of others' calendars is unchanged (`city_admin`/`super_admin` via `canOversee`). `subcity_admin` additionally sees advisors of their own sub-city, the people they provision.
- `getScheduleReps` (City Admin rep list) adds advisors of the city.

**`assignment.ts`:**
- `resolveAssignmentChain` is kept as the **default-delegate** resolver used inside `_executor_candidates`, so its TS and SQL behaviour stay identical. A parity test asserts it.
- `resolveShowingAssignee` is removed (replaced by candidates + explicit choice).
- `resolveDealCloser` becomes a thin wrapper over SQL `_designated_closer` (Stage 1.7), so the portal and partner-app share one closer authority. Its cascade semantics are unchanged.

### RBAC (updates to the Phase 2.1 matrix)

| Action | intake_agent | advisor | subcity_admin | city_admin | super_admin | executor |
|---|---|---|---|---|---|---|
| showing.book | scope | owner | – | – | ✓ | – |
| showing.assign_executor (before start) | scope | owner | scope | scope | ✓ | – |
| be assigned as executor (eligibility) | – | ✓ (own requirement, or cover advisor in the listing's city) | ✓ (listing's sub-city) | ✓ (listing's city) | – | – |
| showing.start / verify_otp / complete / no_show / outcome | – | **when executor** | **when executor** | **when executor** | **no** (cancel/reassign only) | ✓ |
| calendar.manage_own | – | ✓ | ✓ | ✓ | – | – |

(Premium `local_broker` remains eligible and executes from partner-app.)

### Removal
- `scheduling.ts` (merged into `domain/showings.ts`), including `ensureCallCenter`;
- `showings.ts#dispatchShowing/confirmShowing/scheduleShowing/assignShowingToAdmin/getSubcityAdminsForCity/verifyShowingCode/completeShowing` (old pipeline + duplicate completion), plus `SHOWINGS_ROLES` / `SHOWING_WRITE_ROLES` and the comment forbidding advisor OTP;
- `subcity-field.ts#startFieldShowing/verifyFieldShowingCode/completeFieldShowing` (rerouted to the SQL functions), `loadOwnedShowing`'s super_admin branch, `CALENDAR_ROLES`, `requirePortalActor`;
- `assignment.ts#resolveShowingAssignee`;
- SQL `_can_reschedule`;
- `public/showings.ts#requestShowing/getShowingEligibility` (D2); `getTenantShowings` kept, rewritten to the customer.

### Acceptance criteria

**Scenario F1 (advisor executes):** the advisor books with themselves as executor, starts (GPS), verifies OTP and completes `interested`. Then:
- `executed_by_id = advisor`;
- `current_advisor_id` unchanged;
- requirement status unchanged;
- shortlist `interested`.

**Scenario F2 (delegated):** the advisor books with the SubCity Admin as executor; the SubCity Admin executes from the portal **or** a Premium Broker executes from partner-app. Then:
- `executed_by_id = executor`;
- `current_advisor_id` unchanged;
- the advisor is notified of the outcome.

**Executor reassignment:**
- advisor → SubCity Admin before start: the slot moves, an audit row is written, the requirement is untouched;
- an attempted reassignment after start → `executor_frozen`.

**Negative cases:**
- a non-executor advisor calling `verify_broker_showing_code` → `not_executor`;
- `super_admin` calling `start_broker_showing` on someone else's showing → `not_executor`;
- an ineligible executor at booking → `executor_not_eligible`.

**No-show and owner-cancel:** the requirement stays `active`.

---

## Phase 2.7: Offers and negotiation

### SQL (REWRITE), mirrored in `marketplace-app/db/` and `partner-app/db/`

| RPC | Change |
|---|---|
| `submit_offer(...)` (signature unchanged) | `_actor_customer()`. `_find_or_create_requirement(customer, listing, 'send_offer')`. If the requirement has no advisor → `resolve_requirement_advisor` + `_assign_requirement_advisor('initial_assignment')`. If the requirement is `new`/`qualifying` → `_transition_requirement(→active)`; the customer name comes from the profile. Send Offer skips intake, as in target §4B. If **no advisor exists at all** → the offer is still submitted; the requirement stays `new` and appears in the intake inbox as "no advisor". Insert the offer (`customer_id`, `requirement_id`, `status_v2='submitted'`). Inquiry row `send_offer` (linked). Shortlist upsert (source `offer`, `interested`). Notifications: responder + current advisor. `offer_exists` via the partial unique index. |
| `draft_offer(...)` (new, portal-only, not in `http-map`) | The advisor drafts for their requirement. `status_v2='draft'`; visible only to the customer + advisor. Notifies the customer ("Your advisor prepared an offer; confirm it"). |
| `confirm_offer_draft(p_offer_id)` (new, consumer) | `_actor_customer()` owns it → `draft` → `submitted`; notifies the responder. |
| `submit_offer_on_behalf(p_requirement_id, p_listing_id, p_amount, ..., p_verbal_consent, p_call_reference)` | **Signature changes** (`p_lead_id` → `p_requirement_id, p_listing_id`). Portal-only. Actor must be the requirement's **current advisor** (or `super_admin`). Writes `on_behalf_actions(action_type='offer_submit', on_behalf_of='tenant')`. **No `tenant_not_registered`**: offers are keyed by customer. |
| `respond_offer(p_offer_id, p_action, p_counter_amount)` (signature unchanged) | Roles resolved as: customer = `_actor_customer()` matches `offers.customer_id`; property = `coalesce(local_broker_id, owner_id)`. Turn check from `status_v2` (`submitted` → property's turn; `countered` → customer's turn; ghost uses `last_actor_role` as today). `decline` → `rejected` + close_reason by side. Accept keeps the **Tier-1 parallel acceptance** and the `under_offer` move unchanged; `_attach_or_create_offer_lead` is **removed** (the requirement already exists). Counter limit, 0.5×/5× bounds and notification text are unchanged; notifications also go to the current advisor. |
| `respond_offer_on_behalf(p_offer_id, p_on_behalf_of, ...)` | `p_on_behalf_of='tenant'`: actor must be the **current advisor** of the offer's requirement (or `super_admin`). `p_on_behalf_of='owner'`: actor must be `intake_agent` (city scope), `subcity_admin` (scope) or `super_admin`. **Never the advisor** (D4) → raises `advisor_cannot_act_for_property_side`. Consent + call-outcome requirements unchanged. |
| `withdraw_offer`, `report_fall_through` | `_actor_customer()` / responder authorization. Statuses via `_transition_offer`. Fall-through reopen logic unchanged. |
| `get_my_offers`, `get_offer_thread`, `owner_list_offers`, `get_public_offer_counts` | Read new columns. `advisor` = the requirement's current advisor (name, phone). **Compat window:** each row returns `status` (legacy string, derived from `status_v2` + `ghost_at` per the Phase 1.5 mapping, reversed) **and** `state` (v2) + `close_reason`. Stage 5.3 drops `status`. `actor_role` stays `'tenant'\|'owner'` in output until Stage 5.3. |

### Portal (REWRITE) — `domain/offers.ts`
- `getOfferDetail(offerId, actor)`: thread + on-behalf records + activities on the offer + ghost state.
- `getOffersQueue(actor, filters)`: advisor = mine by requirement; intake = property-side ghosts in scope; admins = scope. This one queue with filters (`awaiting_customer`, `awaiting_property`, `ghost`, `accepted`, `closed`) replaces `getAdvisorOfferQueue` + `getGhostOfferQueue`.
- `respondOnBehalf(...)`, `submitOnBehalf(...)`, `draftOffer(...)` call the RPCs via `callRpcAs`.
- `nudgePropertySide`, `logGhostCallAttempt`, `resolveGhostOffPlatform`, `findGhostIdentityMatches` (rewritten against customers).

### Cron (REWRITE) — `packages/api/src/cron/offer-expiry.ts`
- Same SLA ladder.
- Sets `ghost_at` (no status change).
- Terminal exit → `_transition_offer(→expired, 'ghost_exit')`; idle TTL → `expired('ttl_elapsed')`.
- `reminder_sent_at` behaviour unchanged.
- **Requirement status is never touched.**

### Removal
- `_attach_or_create_offer_lead`, `resolve_offer_advisor` (SQL, dropped in 5.3; uncalled after this phase);
- `offers.ts` (rewritten into `domain/offers.ts`), `ghost-offers.ts`;
- legacy `call_center_agent` admission in every offer path;
- `OfferAdvisorAction` writes.

### Acceptance criteria
- **Scenario G** passes, including an advisor on-behalf counter and a property-side ghost resolved by an intake agent.
- An advisor attempting property-side on-behalf → `advisor_cannot_act_for_property_side`.
- The offer's advisor shown equals `current_advisor_id` after a reassignment.

---

## Phase 2.8: Deals and the finance boundary

### Schema (MODIFY)
```sql
ALTER TABLE listing_transactions DROP CONSTRAINT listing_transactions_listing_id_key;  -- verify exact name in live-schema.sql
CREATE INDEX ix_listing_transactions_listing ON listing_transactions(listing_id);
-- offer_id NOT NULL for new rows; tightened fully in 5.3 after legacy check:
ALTER TABLE listing_transactions ADD CONSTRAINT ck_deal_offer_required
  CHECK (offer_id IS NOT NULL OR closed_at < '<STAGE_2_DEPLOY_TS>') NOT VALID;
-- listing_transactions has no created_at column; closed_at is the deal's timestamp.
```

### SQL (REWRITE)

| RPC | Change |
|---|---|
| `close_broker_deal_v2(p_offer_id uuid, p_payload jsonb)` (new; mobile partner) | The offer must be `accepted`, `backup_queued_at IS NULL`, on a listing whose `_designated_closer` is the caller (premium `local_broker`; otherwise `forbidden`). Replaces the "count accepted offers" resolution: the offer is explicit now. Duplicate detection: `offer_id` unique (`deal_exists`), not `listing_id`. **Agreement (D10):** the agreement is the one with `offer_id = p_offer_id` at `photo_uploaded` (`agreement_not_ready`). `p_payload.agreement_code` must equal its **bound** code (`code_mismatch`; `code_not_bound` if none is bound). The code moves `bound_to_agreement` → `consumed_on_deal` (event `code_consumed`). The agreement's `filled_by_id` **no longer has to be the closer**. Commission rule, documents, notifications and audit are unchanged. Tenant-confirmation recipient = `customers.profile_id` of the offer's customer. Does **not** fulfill the requirement (finance verification does). |
| `close_broker_deal(p_lead_id, p_payload)` | **Compat wrapper** for installed partner builds: maps lead → offer through `legacy_record_map` / the requirement's single accepted offer on that listing; raises `ambiguous_accepted_offers` otherwise. Removed in 5.3. |
| `save_agreement_draft(p_client_draft_id, p_payload)` | Signature unchanged. Payload requires `offer_id` (`invalid_input` if absent once the window closes; during the window a legacy `lead_id` is mapped via `legacy_record_map` to the requirement's accepted offer on that listing). Create: `_require_agreement_capturer(…, 'create')`, and the caller becomes `filled_by_id`. An existing `client_draft_id` owned by someone else → `not_agreement_capturer` (closes the hijack). Edit: `filled_by_id` only. `listing_id` is derived from the offer and no longer trusted from the payload. |
| `mark_agreement_tenant_signed` / `mark_agreement_owner_signed` → `_mark_agreement_signed` | `_require_agreement_capturer(p_agreement_id, 'tenant_signed' / 'owner_signed')` replaces `_require_scheduler`. Winner offer = `agreements.offer_id` (exact). **The tenant-phone guess is deleted.** The two-tier reserve, tie-break conflict and backup queueing are unchanged. |
| `register_agreement_photo(p_agreement_id, p_storage_path, p_file_hash, p_code_serial text)` | **Signature change** (new arg; the old 3-arg form stays as a compat overload during the window and leaves the code unbound, so the closer binds it at close). `_require_agreement_capturer(…, 'photo')`. Inserts the `legal_documents` row as today, then `_bind_agreement_code(p_agreement_id, p_code_serial, actor)`. |
| `confirm_closing_amount` | Authorize via the offer's customer `profile_id`. |

### Portal (REWRITE)
- `transactions.ts#closeListingDeal(offerId, payload)`:
  - takes an **offer id**;
  - same cascade (`resolveDealCloser` → `_designated_closer`), same validations;
  - lead logic removed;
  - no lead status write;
  - `validateAndConsumeAgreementCode` is rewritten with the same D10 rule as `close_broker_deal_v2`: agreement by `offer_id`, entered serial = bound code, no `filled_by_id = closer` requirement. During the window, an agreement whose code was never bound (old 3-arg photo call) is bound and consumed in one step at close, if the code is allocated to the agreement's `filled_by_id`.
- `agreements.ts` (portal capture: `saveAgreementDraft`, `markTenantSigned`, `markOwnerSigned`, `uploadAgreementPhoto`): each becomes a thin action that calls the SQL RPC via `callRpcAs(actor)`. The duplicate TS implementation of the signature/reserve logic (`applyTierTwoReserveOnTenantSigned`) is **deleted**. One implementation, in SQL. `uploadAgreementPhoto` takes the code serial.
- `agreement-codes.ts#allocateCode` / `searchAllocatees`: eligible custodians = `advisor`, `subcity_admin`, `city_admin`, premium `local_broker` (D10 rule 5). The inventory report adds the `bound_to_agreement` count ("issued N, allocated, bound, consumed, voided, unaccounted").
- `/admin/listings/[id]/close` becomes an "accepted offers on this listing" picker (Stage 3.5).
- `finance.ts#verifyDeal` / `verifyDealManualOverride`: after `materializeVerifiedTransaction` succeeds, in the **same** transaction, call `_transition_requirement(requirement_of(offer), 'fulfilled', p_deal => txn.id)`. The cascade (2.9) withdraws the requirement's other open offers and cancels open showings.
- `finance.ts#rejectDeal`: no requirement change (it stays live; no reopen needed).
- `advisor-deals.ts`: re-scoped to requirements whose `current_advisor_id = me` (admin scope via requirement `city_id`). Fixes the "legacy agent rows vanish from oversight" defect.

**Finance boundary (documented in code, header of `finance.ts`):**
- GezaLink finance is unchanged.
- The **ERPNext sync point** is `materializeVerifiedTransaction`. When ERPNext lands, it enqueues to `job_outbox` there (separate project).

### Removal
- `listing_id` uniqueness;
- `listing_transactions.lead_id` writes;
- `close_broker_deal(p_lead_id)` and the 3-arg `register_agreement_photo` overload (5.3);
- `agreements.ts#applyTierTwoReserveOnTenantSigned` and the TS copy of signature logic (SQL is the single implementation);
- the `filled_by_id = closer` coupling in `close_broker_deal` / `validateAndConsumeAgreementCode`;
- the tenant-phone winner guess in `_mark_agreement_signed`;
- error `no_agreement_for_actor` from v2 paths (replaced by `agreement_not_ready`; kept in the compat wrapper).

### Acceptance criteria
- **Deal test:** close → verify. Afterwards:
  - requirement `fulfilled` with `fulfilled_deal_id`;
  - customer `active`;
  - other open offers `withdrawn(requirement_closed)`;
  - a second deal on the same listing a year later succeeds.
- **Agreement authority (D10):**
  - **AG1:** an advisor executes the showing (F1); the customer signs on the spot. The advisor fills the agreement, records the tenant signature (the listing becomes `reserved`) and photographs the form, binding a code allocated to them. The Premium Broker (designated closer) records the owner signature the next day, enters the same serial at close, and closes. Afterwards: code `consumed_on_deal`, `agreements.filled_by_id = advisor`, `listing_transactions.executed_by_id = broker`, tenant confirmation `pending` (premium closer), `current_advisor_id` unchanged.
  - **AG2:** the SubCity Admin captures on a Premium Broker's listing; the broker closes. This succeeds (today it deadlocks).
  - **AG3:** a City Admin fallback closer closes an advisor-captured agreement. This succeeds (today it fails `wrong_owner`).
  - **Negatives:** the advisor calling `close_broker_deal_v2` / `closeListingDeal` → `forbidden`; the closer entering a different serial → `code_mismatch`; an unrelated broker calling `mark_agreement_tenant_signed` → `not_agreement_capturer`; reusing a consumed code → `code_already_consumed`.

---

## Phase 2.9: Lifecycle cascades and crons

### Requirement terminal cascade (inside `_transition_requirement`, one transaction)

| Child | On `fulfilled` | On `cancelled` / `expired` |
|---|---|---|
| Offers `draft/submitted/countered` | → `withdrawn` (`requirement_closed`); notify responder | same |
| Offers `accepted` (not the deal's) | → `fell_through` via the `report_fall_through` internals (reopens listing reserve per existing rules) | If any accepted offer has an agreement at `tenant_signed` or later → **raise** `requirement_has_signed_agreement` (a human resolves it via deal close or fall-through first); else → `fell_through` |
| Showings `requested/confirmed` | → `cancelled` (`requirement_closed`); release slot; notify executor + customer | same |
| Showings `in_progress` | **raise** `showing_in_progress` (cannot close mid-visit) | same |
| Follow-ups `scheduled` | → `cancelled` | same |
| Lister tasks (`requirement_id`) open | left open (they are about the listing, not the requirement) | same |
| Customer | **never changed** | **never changed** |

### Listing-unavailable cascade
In `listings.ts` lifecycle transitions to `unavailable|closed|temporarily_closed|*_outside_platform|expired` and `cron/listing-lifecycle.ts`:
- shortlist rows → `unavailable`;
- open offers → `rejected('listing_unavailable')`;
- `requested/confirmed` showings → `cancelled('listing_unavailable')`;
- notify each affected requirement's advisor.

Requirements stay live: the edge case "property disappears" from the request.

### Crons
`packages/api/src/cron/*`, `apps/api/src/routes/internal/index.ts`, `apps/scheduler` job table:

| Job | Change |
|---|---|
| `contact-attempt-expiry` | **Rename** → `inquiry-expiry` (advisory lock 2009 kept). Body: open dial-tap inquiries past `expires_at` → `outcome='expired'`. |
| `sla-breach` | **Delete** (Lead SLA flag). The intake SLA is derived at read time (2.4). |
| `requirement-expiry` | **New** (new lock id, recorded in the lock registry comment in `routes/internal/index.ts`). `active/paused` requirements with `last_activity_at < now() - requirement_expiry_days` (new `system_configuration` column, default 60) **and** no open offer/showing → `expired`. `new/qualifying` older than `intake_abandon_days` (default 14) → `expired`. Notifies the advisor/intake. |
| `offer-expiry` | Rewritten (2.7). |
| `reserve-expiry` | Offer statuses via v2. |
| `showing-reminder` | Executor field. |

The portal's legacy `/api/cron/*` copies of renamed/deleted jobs are deleted in this phase. Phase 7/9 already moved scheduling to `apps/scheduler`; `apps/portal/src/app/api/cron/sla-breach/route.ts` and `…/contact-attempt-expiry` go.

### Notifications
`notifications.ts` templates:
- lead templates → requirement templates: `requirement_assigned`, `requirement_reassigned_from`, `requirement_reassigned_to`, `showing_outcome_recorded`, `offer_draft_ready`, `requirement_expiring`;
- deep links in `apps/portal/lib/notification-link.ts`;
- realtime topic `leads:<profileId>` → `requirements:<profileId>`: update the trigger from migration `20260929120000_realtime_notify_triggers` (fire on `property_requirements` insert/update of `current_advisor_id`/`status`), plus `apps/api/src/realtime/authorize.ts` and its test.

### Acceptance criteria
- **Cascade tests** for each row of both tables.
- Cancelling a requirement with an in-progress showing raises.
- The cron job list in `apps/scheduler` matches `routes/internal`; `route-surface.test.ts` updated.

---

## Phase 2.10: API registry and client regeneration

### Tasks
1. `apps/api/src/rpc/http-map.ts`:
   - **Add:** `create_inquiry`, `confirm_offer_draft`, `get_my_requirements` (consumer: `_actor_customer()`'s requirements with status, criteria summary, advisor card, counts), `cancel_my_requirement(p_requirement_id)` (consumer: ownership via `_actor_customer()`, calls `_transition_requirement(→cancelled,'customer_cancelled')`), `close_broker_deal_v2`.
   - **Update:** `register_agreement_photo` (new `p_code_serial` arg; the generated signature picks up both overloads).
   - **Keep:** `create_contact_attempt`, `close_broker_deal` and the 3-arg `register_agreement_photo`, until 5.3.
   - **Remove:** anything for deleted functions.
   - **Never add** `_*`, `submit_offer_on_behalf`, `respond_offer_on_behalf` or `draft_offer` (portal-only; same reasoning as phase-3-findings).
2. `infra/scripts/extract-live-sql.sh` after the migration, then `pnpm generate:api`. Commit `signatures.generated.ts`, `packages/api-client/src/generated.ts`, `openapi.json`.
3. `pnpm --filter @Gezalink/api-client type-check:rn`.
4. Update `apps/api/src/__tests__/registry.test.ts`: remove `adopt_guest_activity` from its excluded list once dropped.
5. Update `bind.test.ts` and `route-surface.test.ts`.
6. Enable `trg_audit_legacy_actions` (Stage 1.6) in the same deploy. From here on, nothing may write a legacy `AuditAction` value.
7. New error codes introduced by this stage, to be added to the mobile copy maps in Stage 4: `contact_required`, `customer_name_required`, `requirement_not_active`, `deal_exists`, `ambiguous_accepted_offers`, `not_a_customer`, `offer_draft_not_found`, `not_executor`, `executor_frozen`, `executor_not_eligible`, `not_agreement_capturer`, `offer_not_accepted`, `agreement_not_ready`, `code_mismatch`, `code_not_bound`, `agreement_frozen_field`.

### Acceptance criteria
`infra/scripts/verify-phase3.sh` green; the generated-artefact staleness test green.

---

## Stage 2 summary

| | |
|---|---|
| **CREATE** | `domain/*` (13 modules), `actions/*`, `public/inquiries.ts`, `system-config.ts`; SQL `create_inquiry`, `draft_offer`, `confirm_offer_draft`, `get_my_requirements`, `close_broker_deal_v2`; crons `requirement-expiry`, `inquiry-expiry` |
| **MODIFY** | SQL: `create_find_me_request`, `submit_offer`, `submit_offer_on_behalf` (signature), `respond_offer`, `respond_offer_on_behalf`, `withdraw_offer`, `report_fall_through`, `get_my_offers`, `get_offer_thread`, `owner_list_offers`, `get_public_offer_counts`, `get_my_appointments`, `cancel_showing`, `confirm_showing`, `start/verify/complete/reschedule_broker_showing` + `get_broker_showing` (now gated by `_require_showing_executor`, so advisors can execute), `notify_overdue_showings`, `save_agreement_draft`, `_mark_agreement_signed`, `register_agreement_photo` (+ code serial), `confirm_closing_amount` (agreement RPCs gated by `_require_agreement_capturer`, D10). TS: `agreements.ts` (thin actions over the SQL), `agreement-codes.ts` (custodian eligibility). TS: `transactions.ts`, `finance.ts`, `role-assignment.ts`, `listings.ts`, `notifications.ts`, `auth-server.ts`, cron files, `http-map.ts`, generated artefacts. |
| **MIGRATE** | First production backfill run (Phase 1.8 script) immediately after deploy |
| **REMOVE** | Code: `contact-attempts.ts`, `property-requests.ts`, `customer-cases.ts`, `customer-identity*.ts`, `lead-closure.ts`, `availability.ts`, `advisor-ownership.ts`, `advisor-availability.ts`, `callbacks.ts`, `callback-reason.ts`, `call-center-{hub,inbox,dashboard,sla,tasks,interactions}.ts`, `ghost-offers.ts`, `offers.ts` (rewritten), `scheduling.ts` (merged), old-pipeline parts of `showings.ts`, field completion in `subcity-field.ts`, `leads.ts` (except config), `public/{contact-attempt,find-me,leads,adoption-sync}.ts`, `public/showings.ts#requestShowing`, `cron/sla-breach.ts`, portal `/api/cron/{sla-breach,contact-attempt-expiry}`. SQL: `submit_lead`, `request_showing`, `_can_reschedule`, `_require_scheduler` (dropped now: no callers); others uncalled, dropped in 5.3. TS: `agreements.ts#applyTierTwoReserveOnTenantSigned` and the `filled_by_id = closer` coupling. Advisor showing restrictions (`ensureCallCenter`, `SHOWING_WRITE_ROLES`, `CALENDAR_ROLES`, `requirePortalActor`, `loadOwnedShowing` super_admin branch, `resolveShowingAssignee`) removed. |
