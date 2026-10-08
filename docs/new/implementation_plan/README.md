# GezaLink Brokerage Workflow Rewrite: Implementation Plan

**Status: IN PROGRESS** (2026-10-08). Stages 1–5 are implemented on branch `workflow-rewrite` and rehearsed on the self-hosted replica; **nothing is applied to production**. Not yet done: Stage 5.1 (the final backfill against production), the Stage 4.3 forced-update window and its 7-day record, the Stage 3/4 device and browser walks, and Stage 6 (final audit and sign-off). The as-built reference is [`docs/architecture/workflow.md`](../../architecture/workflow.md); the operational record is [`runbook.md`](runbook.md).
**Created:** 2026-10-02
**Inputs:**
- `docs/new/update_workflow.md`: the business target.
- `docs/new/workflow_diagnosis.md`: the current-state map, classification of existing concepts, interpretation decisions D1–D10, the old → new record map (§8) and the consistency check (§9).

**Rule for every implementer:** read `workflow_diagnosis.md` §3 (classification) and §5 (decisions) before starting any phase. A phase must not change a decision recorded there. If a decision is wrong, stop and raise it.

---

## 1. Target architecture

```text
                    ┌──────────────────────── ENTRY POINTS ────────────────────────┐
                    │ Contact Property │ Send Offer │ Find Me │ Phone/WhatsApp/Walk-in │
                    └────────┬─────────────┬───────────┬──────────────┬────────────┘
                             ▼             ▼           ▼              ▼
                          INQUIRY  (lightweight: channel, listing?, who, when, handled outcome)
                             │
                             ▼
                          CUSTOMER  (one per person · contacts unique by (kind,value) · status active/inactive/blocked)
                             │ 1..n
                             ▼
                    PROPERTY REQUIREMENT  (criteria · status · current_advisor_id ← THE owner)
                     │        │            │             │            │
                     │   REQUIREMENT   SHOWING       OFFER        FOLLOW-UP / ACTIVITY
                     │   LISTING       (executor_id) (customer +   (tasks / append-only log)
                     │   (shortlist)                  requirement +
                     │                                listing)
                     │                                   │ accepted, then closed
                     ▼                                   ▼
             requirement_advisor_events            DEAL (ListingTransaction, offer_id UNIQUE)
             (reassignment history)                      │ verified
                                                         ▼
                                              FINANCE (ledger · invoice · payouts) ──► ERPNext (future, separate)

PROPERTY SIDE (unchanged owner): Listing.owner_id / Listing.local_broker_id
```

### 1.1 One source of truth per concept

| Concept | Authoritative record | Current owner |
|---|---|---|
| Person | `customers` + `customer_contacts` | none (no operational owner) |
| Demand | `property_requirements` | `current_advisor_id` (only field) |
| What triggered contact | `inquiries` | the handling intake agent, until handled |
| Property side | `listings` | `owner_id` / `local_broker_id` |
| Viewing | `showing_requests` | `executor_id` = assigned executor (advisor, broker, SubCity/City Admin or a cover advisor); `executed_by_id` = who actually ran it. Execution only, never customer ownership. |
| Negotiation | `offers` + `offer_events` | derived: `requirement.current_advisor_id` + listing's responder |
| Signed paper | `agreements` (keyed by `offer_id` only) + `agreement_codes` (form custody) | **captured** by an agreement capturer (requirement advisor, completed-showing executor, or designated closer; `filled_by_id`). **Finalized** by the designated closer at deal close (D10) |
| Agreed transaction | `listing_transactions` | designated closer (`_designated_closer` cascade; never the advisor); finance verifies |
| History | `requirement_advisor_events`, `offer_events`, `activities` (incl. migrated `legacy_event` timeline), `on_behalf_actions`, `agreement_events`, `audit_logs` | append-only |
| Legacy provenance | `legacy_record_map` (old record → new record(s)), `legacy_crm_archive` (snapshot of dropped rows) | permanent, read-only; no workflow code reads them |

### 1.2 Where workflow writes live

- **State-changing workflow writes live in SQL.** This covers customer find-or-create, requirement find-or-create and transitions, offers and showings. They are implemented once as `SECURITY DEFINER` functions, because both clients need them: the portal calls them through `withUser()` / `callRpc`, and mobile calls them through `apps/api`. The pattern already exists for offers.
- **Status transitions are guarded by DB triggers.** `requirement_status_guard`, `offer_status_guard` and `showing_status_guard` reject illegal transitions and any write to a terminal state, whoever the writer is.
- **TypeScript (`packages/api/src/domain/*`)** owns:
  - authorization (`domain/permissions.ts`, one matrix);
  - orchestration and notifications;
  - read models.
- **No workflow engine, no event bus, no state-machine library.**

### 1.3 Roles after the rewrite

| Group | Roles |
|---|---|
| Management | `super_admin`, `city_admin`, `subcity_admin` |
| Customer operations | `intake_agent` (renamed from `call_center_agent`), `advisor` |
| Property operations | `local_broker` (partner-app), owner = `tenant` + `Profile.is_owner` |
| Finance | `city_finance` |
| Removed | `direct_owner`, `call_center_agent` |

Showing execution is **an assignment, not a role** (D6). The executor pool contains:
- the requirement's current advisor;
- the listing's Premium Broker;
- the SubCity Admin;
- the City Admin;
- a cover advisor in the city.

Whoever is assigned as `executor_id` runs the OTP / geofence / completion / outcome workflow, and nobody else does. The requirement stays owned by its advisor whoever executes. No "Showing Agent" role exists.

**Agreement authority is also relational (D10).** The advisor (or whoever executed the showing) can capture the paper Agreement on the spot: fill, tenant signature (which takes the reserve), photo, and binding the numbered form's code. Only the designated closer finalizes, by confirming the bound code and closing the deal. Agreement Codes are custody instruments for numbered forms and can be held by advisors, SubCity Admins, City Admins and premium brokers.

---

## 2. Stage order and dependencies

| Stage | Name | Depends on | Outcome |
|---|---|---|---|
| [1](stage-1.md) | Foundation: schema, integrity, SQL core, backfill | none | New tables, enums and constraints live alongside the old ones (expand). The SQL core functions, transition guards and backfill script work. No behaviour change for users yet. |
| [2](stage-2.md) | Backend: domain operations, RPC rewrite, API registry | 1 | Every write path (portal actions + SQL RPCs) uses the new model. The old tables are no longer written. |
| [3](stage-3.md) | Portal: intake, advisor, customer 360, oversight, public site | 2 | The portal speaks only Customers / Requirements / Inquiries / Showings / Offers / Deals. Old routes are deleted. |
| [4](stage-4.md) | Mobile: marketplace-app, partner-app | 2 (3 in parallel) | Both apps use the new RPC surface. A forced-update floor closes the compatibility window. |
| [5](stage-5.md) | Cutover, contract and legacy removal | 2, 3, 4 | Final backfill, role rename, old tables/enums/functions/columns dropped, dead code and docs removed. |
| [6](stage-6.md) | Final audit and end-to-end verification | 5 | Security, integrity and E2E scenarios A–H pass. Sign-off. |

Stages 3 and 4 may run in parallel once Stage 2 is deployed. Stage 5 is gated on **both**.

### 2.1 Phase index

- **Stage 1:**
  - 1.0 Preconditions and safety
  - 1.1 Enums and role additions
  - 1.2 Customer
  - 1.3 Requirement, shortlist, advisor history
  - 1.4 Inquiry, activity, follow-up
  - 1.5 Offer / showing / agreement / deal reshape (additive)
  - 1.6 Transition guards and integrity triggers
  - 1.7 SQL core functions
  - 1.8 Backfill script
- **Stage 2:**
  - 2.1 Permissions matrix
  - 2.2 Customer operations
  - 2.3 Inquiry ingestion (all entry points)
  - 2.4 Intake operations
  - 2.5 Advisor operations (assignment, shortlist, activities, follow-ups)
  - 2.6 Showings
  - 2.7 Offers and negotiation
  - 2.8 Deals and the finance boundary
  - 2.9 Lifecycle cascades and crons
  - 2.10 API registry and client regeneration
- **Stage 3:**
  - 3.1 Shell, navigation, route rules, vocabulary
  - 3.2 Intake workspace
  - 3.3 Advisor workspace
  - 3.4 Customer 360 and requirement workspace
  - 3.5 Showing operations
  - 3.6 Management oversight and reports
  - 3.7 Public marketplace and account
- **Stage 4:**
  - 4.1 marketplace-app
  - 4.2 partner-app
  - 4.3 Compatibility window and forced update
- **Stage 5:**
  - 5.1 Final backfill and validation
  - 5.2 Cutover (role rename, deploy)
  - 5.3 Contract migration
  - 5.4 Code deletion sweep
  - 5.5 Documentation cleanup
- **Stage 6:**
  - 6.1 Automated test completion
  - 6.2 Authorization audit
  - 6.3 Data-integrity audit
  - 6.4 End-to-end scenarios A–H
  - 6.5 Sign-off

---

## 3. Migration strategy

**Expand → switch writers → backfill → contract.** There is no long-lived compatibility layer.

1. **Stage 1, expand.** Add the new tables, enums and nullable columns next to the old ones. Nothing reads them yet. Build the backfill script (Phase 1.8). It is idempotent and rehearsed on the self-hosted replica (`infra/docker-compose.selfhost.yml`).
2. **Stage 2, switch writers.** Every write path moves to the new model in one deploy. Old tables become read-only by construction: no code writes them. Run the backfill once right after this deploy so the new UIs see the pilot data.
3. **Stages 3–4.** Readers move to the new model. Mobile releases ship with a raised minimum version.
4. **Stage 5, contract.** Re-run the backfill for any rows written by old mobile builds during the window. Rename the role. Drop the old structures. Delete the dead code.

**Data decisions** (from `workflow_diagnosis.md` §1.2, D9 and §8). Structures are replaced; **history is not discarded**. Every legacy row is carried into the new model and recorded in the permanent `legacy_record_map`, with a JSON snapshot in `legacy_crm_archive`. Zero unexplained orphans is a gate.

| Data | Treatment |
|---|---|
| `leads` (6) | → Customer + Requirement (grouped by customer and purpose) + one shortlist row per lead + originating Inquiry + `legacy_event` timeline (qualification, SLA, escalation, closure reason/note, pipeline stage) + advisor history rebuilt from `lead_advisor_reassigned` audit rows. |
| `contact_attempts` (27) | **All** become `inquiries`: open, `expired`, `unreachable` or `linked` (to the converted lead's requirement). None dropped. |
| `offers` (2), `offer_events` (6), `showing_requests` (3) | Same rows, re-keyed to customer and requirement; offer events untouched; differing original advisor/assignees kept as timeline + archive. |
| `property_requests`, `customer_identities`, `callbacks`, `offer_advisor_actions`, `agreements` | 0 rows. Mapping rules exist; counts asserted. |
| `lead_submission_log` (1) | Linked to the matching lead's inquiry, else `archived_only` with a reason. |
| Finance rows (1 txn, 1 invoice, 5 ledger, 3 payouts), `legal_documents`, `audit_logs`, notifications | **Untouched.** `listing_transactions.lead_id` is mapped and archived before the column is dropped. Legacy `AuditAction` values are kept (deprecated), never rewritten. |

**Mandatory database rules (from CLAUDE.md and memory):**

- Never run `prisma migrate dev` against any database. Author SQL migrations by hand in `packages/database/prisma/migrations/<timestamp>_<name>/`.
- Verify every migration against the live schema (`infra/postgres/extracted/live-schema.sql`) and run `infra/scripts/verify-schema-drift.sh`.
- After applying a migration, regenerate `infra/postgres/extracted/` (`infra/scripts/extract-live-sql.sh`), then run `pnpm db:generate` and `pnpm generate:api`.
- Mirror every SQL change as a dated file in `marketplace-app/db/` (consumer RPCs) or `partner-app/db/` (broker RPCs) and update that folder's `README.md` index.
- Apply to production only with the user's explicit go-ahead, after rehearsal on the self-hosted replica.

---

## 4. Major deletions (end state)

**Tables** (their rows' meaning lives on in the new model; provenance in the permanent `legacy_record_map` / `legacy_crm_archive`):
- `leads`
- `contact_attempts`
- `property_requests`
- `customer_identities`
- `customer_contact_points`
- `callbacks`
- `offer_advisor_actions`
- `lead_submission_log`

**Renamed tables:**
- `call_center_assignments` → `intake_city_assignments`
- `call_center_on_behalf_actions` → `on_behalf_actions`

**Enums:**
- Dropped: `LeadStatus`, `LeadSource`, `LeadClosureReason`, `ContactAttemptStatus`, `PropertyRequestStatus`, `CallbackReason`, `CallbackStatus`, `OfferAdvisorActionType`.
- Replaced by the new value set: old `OfferStatus`, `ShowingStatus`, `ShowingOutcome`.
- Values removed: `UserRole.call_center_agent` and `UserRole.direct_owner`.

**Columns:**
- `offers.tenant_id`, `offers.assigned_advisor_id`, `offers.lead_id`
- `showing_requests.client_id`, `.lead_id`, `.assigned_subcity_admin_id`, `.assigned_broker_id`, `.owner_confirmed`
- `agreements.lead_id`
- `listing_transactions.lead_id` and the `listing_transactions.listing_id` UNIQUE constraint
- `lister_verification_tasks.lead_id`

**SQL functions:**
- Removed: `_attach_or_create_offer_lead`, `submit_lead`, `adopt_guest_activity`, `expire_contact_attempts`, `request_showing`, `resolve_offer_advisor`, `_require_call_center_agent`, `_require_scheduler`, `_can_reschedule`.
- Removed after the compatibility window: `create_contact_attempt`, `close_broker_deal(uuid, jsonb)`, the 3-arg `register_agreement_photo`.

**API modules:**
- `leads.ts` (system-config parts move to `system-config.ts`)
- `contact-attempts.ts`, `property-requests.ts`, `customer-cases.ts`, `customer-identity.ts`
- `lead-closure.ts`, `availability.ts`, `advisor-ownership.ts`, `advisor-availability.ts`
- `callbacks.ts`, `callback-reason.ts`
- `call-center-hub.ts`, `call-center-inbox.ts`, `call-center-dashboard.ts`, `call-center-sla.ts`, `call-center-tasks.ts`, `call-center-interactions.ts`
- `ghost-offers.ts` (folded into `domain/offers`)
- `cron/sla-breach.ts`, `cron/contact-attempt-expiry.ts`
- `public/contact-attempt.ts`, `public/find-me.ts`, `public/leads.ts`, `public/adoption-sync.ts`
- The old dispatch half of `showings.ts`
- `subcity-field.ts#completeFieldShowing`
- `agreements.ts#applyTierTwoReserveOnTenantSigned` (duplicate TS copy of the SQL signature/reserve logic) and `requireAgreementActor`

**Portal routes (19):**
- `/admin/leads/**`
- `/admin/call-center/**`, except settings, which moves to `/admin/intake/settings`
- `/admin/advisor/cases/**`, `/admin/advisor/availability`, `/admin/advisor/offers/**`, `/admin/advisor/follow-ups`
- `/admin/reports/leads-funnel`, `/admin/reports/call-center`
- `/(public)/account/leads`

**Components:**
- `components/leads/*`
- 24 of the 28 files in `components/call-center/*`
- `components/advisor/AdvisorCasesTable.tsx`, `AdvisorAvailabilityQueue.tsx`
- `components/marketplace/schedule-viewing-sheet.tsx`

Exact per-file lists are in each stage's **Removal** sections.

---

## 5. Final acceptance criteria

The rewrite is complete only when **all** of these hold. "It compiles" and "pages load" are not enough.

1. **One customer per person.**
   - `customer_contacts` has a unique `(kind, value)` with normalized values.
   - A concurrency test with 20 parallel `find_or_create_customer` calls for one phone yields exactly one customer.
2. **One or more requirements per customer.** The same customer can hold two simultaneous requirements with different advisors, and their activities stay separate.
3. **Exactly one current advisor per active requirement.**
   - DB CHECK: `status in ('active','paused') ⇒ current_advisor_id is not null`.
   - No other table stores a current advisor.
   - Reassignment writes `requirement_advisor_events`.
4. **Offer = customer + requirement + listing.**
   - Composite FK `(requirement_id, customer_id)`.
   - No `assigned_advisor_id` column exists.
   - The offer's advisor is always `requirement.current_advisor_id`, including straight after a reassignment.
5. **Showing delegation.**
   - An advisor can book a showing, assign themselves or a delegate as `executor_id`, and when assigned run the OTP, geofence, completion and outcome workflow.
   - Brokers and SubCity/City Admins keep executing exactly as today.
   - Only the assigned executor can execute (super_admin included in the denial), and `executed_by_id` records who did.
   - No showing operation ever changes `current_advisor_id` (tested for advisor-executed **and** delegated showings).
6. **Agreement authority (D10).**
   - An advisor who executed the showing can capture the agreement (fill, tenant signature, photo, bind code) and can never close the deal.
   - The designated closer closes by confirming the bound serial; capture by someone other than the closer always succeeds (advisor, SubCity Admin on a broker's listing, City Admin fallback).
   - An actor unrelated to the offer is denied every agreement step (`not_agreement_capturer`).
   - The winner offer comes from `agreements.offer_id`, never from a phone match.
7. **Deal from one accepted offer.**
   - `offer_id NOT NULL UNIQUE` for every post-cutover deal; composite FK `(offer_id, listing_id)`.
   - A listing can close more than once over its life.
8. **Requirement completion.**
   - Deal verified → requirement `fulfilled`; other open offers withdrawn and open showings cancelled with reason `requirement_closed`.
   - The customer stays `active`.
   - A new requirement can be created for the same customer.
9. **No illegal transitions.** The status guard triggers reject every transition not in the tables in Stage 1.6, and every write out of a terminal state, from both Prisma and SQL writers (tested).
10. **No accidental closure.**
   - A showing outcome never changes requirement status.
   - An offer rejection or expiry never changes requirement status.
   - Nothing changes customer status except the explicit `set_customer_status`.
11. **Guest → authenticated.** Inquiries made as a guest by phone link to the customer's profile only after that phone is OTP-verified. A test proves an unverified matching phone does **not** link.
12. **Authorization is server-side.** Every action in the Stage 2.1 matrix has a passing allow test and deny test at the action or RPC layer, independent of route rules and sidebar.
13. **No legacy structure left; no history lost.**
    - Every legacy CRM row has a `legacy_record_map` entry (or a reasoned `archived_only`) and an archive snapshot.
    - The backfill leaves `audit_logs`, `offer_events` and the finance tables with checksums identical to before. The only later change to them is a label rename, `OfferActorRole` `tenant/owner` → `customer/property`, done with `ALTER TYPE … RENAME VALUE`, which rewrites no rows.
    - The Stage 5.4 grep sweep returns zero hits outside `docs/new/` and migration history:
    - `\bLead\b|leads\b|ContactAttempt|contact_attempt|PropertyRequest|property_request|call_center_agent|direct_owner|owning_advisor|assigned_advisor|CustomerIdentity|customer_identit|Callback\b|callbacks\b`
14. **Mobile parity.**
    - Both apps type-check and their test suites pass on the new RPC surface.
    - `create_contact_attempt` is removed after the forced-update floor is live.
15. **Gates green:**
    - `pnpm type-check`, `pnpm lint`, `pnpm test`
    - `infra/scripts/verify-phase3.sh` (api suite against a real DB)
    - `verify-schema-drift.sh`
    - mobile `npx tsc --noEmit` + `npm test` in both apps
    - the Stage 6.4 E2E scenarios (A–E, F1–F3, AG, G, H) on the self-hosted stack

---

## 6. Out of scope (separate tracks)

- **ERPNext integration** (D8). The hand-off point is `materializeVerifiedTransaction`. Nothing in finance is removed.
- **The REST migration's remaining items:** device pass, load test, VPS cutover (`docs/api/migration-to-rest-api.md`). This plan must not regress them: keep `withUser()`, the generated registry, and verbatim error codes.
- **Reconciling `agreements.agreed_amount` with `listing_transactions.closing_price`.** Today there is no reconciliation, and D10 doesn't add one. Tenant confirmation for premium-broker closes remains the integrity signal.
