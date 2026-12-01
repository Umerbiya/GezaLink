# GezaLink Brokerage Workflow: Architecture Reference

**Status: ARCHIVED (v2, S2.6, 2026-12-01).** This is the v1 brokerage workflow. The code for it was deleted in Stage 1 and its tables were moved to the read-only `archive_v1` schema in S2.2, so nothing below can be built on. The canonical domain doc is now `docs/architecture/marketplace.md`. Kept for history; the text below is unchanged and still says "canonical" where it was written.

**Original status:** canonical. This is the as-built description of how customer work moves through GezaLink. Where an older document in `docs/` disagrees with this one, this one wins.
**Scope:** the customer side (people looking for a property), the negotiation and viewing loop, the paper Agreement, and the hand-off to finance. Listing management, geography, commission rules and the ledger are outside this document except where they touch the workflow.
**Code is the final authority.** Every rule below names the place that enforces it. If the two ever differ, the enforcing code is right and this file is stale.

---

## 1. The model in one page

```text
                ┌──────────────────────── ENTRY POINTS ────────────────────────┐
                │ Contact Property │ Send Offer │ Find Me │ Phone/WhatsApp/Walk-in │
                └────────┬─────────────┬───────────┬──────────────┬────────────┘
                         ▼             ▼           ▼              ▼
                      INQUIRY  (lightweight: channel, listing?, who, when, handled outcome)
                         │
                         ▼
                      CUSTOMER  (one per person · contacts unique by (kind, value) · status active/inactive/blocked)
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

The sentence to remember: **intake finds and qualifies; an advisor owns the requirement; the broker or owner owns the property; showings can be delegated without moving ownership; an accepted offer becomes a deal.**

### 1.1 Vocabulary

| Term | Meaning | Table |
|---|---|---|
| **Customer** | One real person who is looking for a property. May be a guest (no account), may later be linked to a profile. | `customers`, `customer_contacts` |
| **Inquiry** | One thing that triggered contact: a tap on "Contact", a Find Me form, a sent offer, a phone call, a WhatsApp, a walk-in. Lightweight and mostly append-only. | `inquiries` |
| **Requirement** | One demand a customer has (purpose, type, area, budget, dates). A customer may hold several at once. This is the unit of work an advisor owns. | `property_requirements` |
| **Shortlist** | The listings attached to a requirement, with a per-listing interest state. | `requirement_listings` |
| **Advisor** | The one named staff member who represents the customer on a requirement. | `property_requirements.current_advisor_id` |
| **Showing** | A viewing of a listing for a requirement, run by an assigned executor. | `showing_requests` |
| **Offer** | A price negotiation for one listing, by one customer, for one requirement. | `offers`, `offer_events` |
| **Agreement** | The signed paper contract between owner and tenant, captured by GezaLink staff. | `agreements`, `agreement_codes` |
| **Deal** | The closed transaction produced by exactly one accepted offer. Finance runs from here. | `listing_transactions` |
| **Activity** | An append-only staff log entry (call, message, note, owner outreach). | `activities` |
| **Follow-up** | A scheduled task attached to a requirement or an inquiry. | `follow_ups` |

### 1.2 One source of truth per concept

| Concept | Authoritative record | Current owner |
|---|---|---|
| Person | `customers` + `customer_contacts` | none (no operational owner) |
| Demand | `property_requirements` | `current_advisor_id` (the only field) |
| What triggered contact | `inquiries` | the handling intake agent, until handled |
| Property side | `listings` | `owner_id` / `local_broker_id` |
| Viewing | `showing_requests` | `executor_id` = assigned executor; `executed_by_id` = who actually ran it. Execution only, never customer ownership. |
| Negotiation | `offers` + `offer_events` | derived: `requirement.current_advisor_id` on the customer side, the listing's responder on the property side |
| Signed paper | `agreements` (keyed by `offer_id` only) + `agreement_codes` (form custody) | **captured** by an agreement capturer (`filled_by_id`); **finalized** by the designated closer |
| Agreed transaction | `listing_transactions` | the designated closer; finance verifies |
| History | `requirement_advisor_events`, `offer_events`, `activities`, `on_behalf_actions`, `agreement_events`, `audit_logs` | append-only |
| Pre-rewrite provenance | `legacy_record_map`, `legacy_crm_archive` | permanent, read-only (§11) |

Nothing else stores a current advisor, a current executor or a current status. If you find yourself adding a second copy, stop.

---

## 2. Entities

### 2.1 Customer

- One row per person. `full_name` is nullable (a guest is known by phone first) but **required before a requirement can go `active`**.
- `customer_contacts` carries `kind` (`phone`, `email`, `telegram`) and a **normalized** `value`. `UNIQUE (kind, value)` across all customers: one number belongs to exactly one customer. WhatsApp is a flag (`is_whatsapp`) on a phone contact, never a separate kind, so the same number cannot exist twice.
  - phone values match `^\+251[0-9]{9}$`; email values are lowercase; Telegram handles are lowercase without `@`.
  - `_normalize_phone` (SQL) and `normalizeEthiopianPhone` (`core-sdk`) are byte-identical, held together by a shared fixture (`packages/core-sdk/src/__fixtures__/msisdn.json`).
- A household sharing one handset is one customer (the contact person). Requirements separate their needs. This is the only rule the database can enforce.
- **Linking to a profile** (`customers.profile_id`, unique) happens only through `_link_customer_profile`, and only via a contact equal to the profile's **verified** phone or verified email. A typed or partially matched number never links. When `_find_or_create_customer` meets a customer reachable only through a typed contact, it records `customer_merge_review` in `audit_logs` and does not attach.
- `status`: `active`, `inactive`, `blocked`. Only the explicit `set_customer_status` action changes it. A blocked customer cannot self-serve new requirements or offers (`customer_blocked`).
- **Merging** duplicates is admin-only and audited (`customer_merged`, `merged_into_id`). A merged customer is read-only: new requirements, inquiries and offers for it are rejected.
- Concurrency: `_find_or_create_customer` takes `pg_advisory_xact_lock` on every contact key in sorted order, so 20 parallel calls for one phone yield one customer.

### 2.2 Inquiry

- Channels (`InquiryChannel`): `contact_property`, `send_offer`, `find_me`, `phone_call`, `whatsapp`, `telegram`, `walk_in`.
- `customer_id` is null until the person is identified (a guest dial tap). Dial taps carry `expires_at` (`system_configuration.contact_attempt_ttl_hours`, default 24 h, never shorter than `intake_sla_minutes`, so a tap made after hours is still open when intake starts). `contact_value`, `device_id` and `ip` support rate limiting and identification.
- `message` (the customer's own words) and `terms_accepted_at` (consent record) live here.
- Handling outcome (`InquiryOutcome`): `linked` (attached to a requirement), `unreachable`, `spam`, `expired`. `handled_by_id` is null when the system handled it (auto-link, expiry).
- Every entry point converges on `create_inquiry` / `domain/inquiries.ts` → customer find-or-create → requirement find-or-create (§6.1).
- Direct-tier listings (below the anti-leakage threshold) reveal the owner's contact and create **no** inquiry: GezaLink is not a party to that contact. The brokerage workflow applies only to GezaLink-mediated interaction.

### 2.3 Requirement

- Statuses: `new`, `qualifying`, `active`, `paused`, `fulfilled`, `cancelled`, `expired`. Terminal: `fulfilled`, `cancelled`, `expired`. A returning customer gets a **new** requirement, never a reopened one.
- Close reasons (`RequirementCloseReason`): `found_elsewhere`, `budget_mismatch`, `no_longer_looking`, `could_not_contact`, `customer_cancelled`, `merged`, `other` (`other` needs a note).
- **`current_advisor_id` is the only current-owner field.** Database CHECKs (see the schema comment on `PropertyRequirement`):
  - `active`/`paused` ⇒ advisor set and purpose set;
  - `fulfilled` ⇒ `fulfilled_deal_id` set;
  - `closed_at` set ⇔ terminal status;
  - `cancelled` ⇒ close reason; `merged_into_id` ⇒ `cancelled` with reason `merged`;
  - `budget_min <= budget_max`.
- **Advisor history** is `requirement_advisor_events` (`AdvisorChangeReason`: `initial_assignment`, `manual_reassignment`, `advisor_unavailable`, `advisor_revoked`). Reassignment goes through `_assign_requirement_advisor`, which compares against an expected current advisor and raises `assignment_conflict` if two people reassign at once. It validates the new advisor is an active `advisor` (`advisor_not_eligible`), requires a note for a manual move (`reassignment_note_required`), moves the requirement's open follow-ups to the new advisor, and notifies them.
- **Initial advisor** comes from `resolve_requirement_advisor`: (0) continuity, an active advisor already owning another live requirement of this customer; (1) an advisor in `primary_sub_city_id`; (2) the requirement's city; (3) platform-wide. Ties go to the lowest live load, then random. If no active advisor exists the requirement stays `new` and the intake inbox shows it as "no advisor available".
- A previous advisor has **no** access after a reassignment. Their past actions stay visible in history to the new advisor and to admins.
- `last_activity_at` drives expiry. It is maintained only by `trg_requirement_touch` (`greatest(last_activity_at, NEW.created_at)`), never by callers.

### 2.4 Shortlist (`requirement_listings`)

Listings attached to a requirement, each with a `RequirementListingStatus`: `suggested`, `interested`, `rejected`, `unavailable`. Written by `domain/shortlist.ts` (staff) and by customer actions on their own requirement. `listing-availability.ts` keeps `unavailable` honest when a listing leaves the market.

### 2.5 Activity and follow-up

- `activities` is the single append-only staff log. No function updates or deletes a row. `body` is staff-only and never shown to the customer or the property side. `type`: `call`, `message`, `note`, `owner_outreach` (plus `legacy_event`, written only by the one-off migration, §11). A `call` must carry a disposition; an `owner_outreach` must name an offer or a listing.
- `follow_ups` has exactly one context: a requirement, or (before one exists) an inquiry. Status: `scheduled`, `completed`, `missed`, `cancelled`; `status = scheduled` ⇔ `completed_at` is null. Cancelling or fulfilling a requirement cancels its follow-ups.

### 2.6 Showing

- Statuses: `requested`, `confirmed`, `in_progress`, `completed`, `cancelled`, `no_show`. Outcomes (`ShowingOutcome`): `interested`, `not_interested`, `needs_follow_up`. Cancel reasons (`ShowingCancelReason`) include `customer_cancelled`, `owner_cancelled`, `executor_unavailable`, `listing_unavailable`, `requirement_closed`, `bypassed`.
- Keyed by `customer_id` + `requirement_id` through a **composite FK** `(requirement_id, customer_id)`, so a showing can never point at another customer's requirement.
- **Execution is an assignment, not a role.** Two separate facts:

  | Fact | Field | Changed by |
  |---|---|---|
  | Requirement ownership | `property_requirements.current_advisor_id` | `_assign_requirement_advisor` only. No showing operation ever writes it. |
  | Showing execution | `showing_requests.executor_id` (assigned) + `executed_by_id` (who actually ran it) | booking and `_assign_showing_executor` |

- The **executor pool** for a showing (`_executor_candidates`, all with `assignment_status = 'active'`): the requirement's current advisor; the listing's Premium Broker; the listing sub-city's SubCity Admin; the city's City Admin; another active advisor in the city as cover. `is_default` marks the delegate the cascade would choose (Premium Broker → SubCity Admin → City Admin), so the UI can offer "I'll attend" or "Delegate to …".
- Whoever is `executor_id` runs OTP entry, the soft geofence start, completion, no-show and outcome, **and nobody else does, `super_admin` included** (`_require_showing_executor` raises `not_executor`). A super_admin may cancel or reassign instead.
- The executor can change only while `requested`/`confirmed`; once `in_progress` or terminal it is frozen (`executor_frozen`). `executed_by_id` is stamped in the same UPDATE that enters `in_progress` and equals the executor then (`executed_by_mismatch`, `executed_by_frozen`). Every executor change writes `audit_logs` `showing_executor_changed`.
- Slot availability is computed on the **chosen executor's** calendar (`calendar_slots.owner_id` is any profile, so advisors keep calendars). `uq_calendar_slot_owner_start` is the race guard (`slot_taken`).
- CHECKs: a showing in `confirmed`/`in_progress`/`completed`/`no_show` has an executor and a schedule; `cancelled` has a reason; `in_progress`/`completed`/`no_show` has `executed_by_id`.
- **A showing outcome never changes requirement status.** `not_interested` marks the shortlist row, nothing more.
- Booking by the customer on a direct-tier listing does not exist; self-booking is not an entry point.

### 2.7 Offer

- Keyed by `customer_id` + `requirement_id` + `listing_id`; composite FK `(requirement_id, customer_id)`. **There is no advisor column on `offers`.** The offer's advisor is always `requirement.current_advisor_id`, including straight after a reassignment.
- Statuses: `draft`, `submitted`, `countered`, `accepted`, `rejected`, `withdrawn`, `expired`, `fell_through`. Turn semantics: `submitted` = the **property side's** turn; `countered` = the **customer's** turn.
- **Ghosting is not a status.** `ghost_at IS NOT NULL` on a `submitted`/`countered` offer. The offer-expiry cron sends an SMS reminder at 12 h idle, sets `ghost_at` at 48 h idle, and expires a ghost once it has 3 logged call attempts or 5 days in ghost (`_transition_offer(→ expired, 'ghost_exit')`).
- Close reasons are recorded in `close_reason` (`OfferCloseReason`), required for `rejected`/`withdrawn`/`expired`. `fell_through` is a real terminal state with a side effect: the listing reopens.
- Several offers may be `accepted` in parallel on one single-unit listing (Tier-1 soft reserve, listing `under_offer`). Rivals sit in the backup queue (`backup_queued_at`). The 72-hour hard reserve is taken at the **first tenant signature** on the Agreement. A deal is created at close from exactly one accepted offer.
- `offer_events` is the append-only negotiation thread (actor, amount, on-behalf agent, call record, timestamp). The counter cap (10 rounds, `counter_limit_reached`) and `offer_exists` / `not_your_turn` / `offer_closed` / `offer_too_low` are unchanged API error codes.
- `OfferActorRole` stores `customer` / `property`, and every RPC reports those same values (`last_actor_role`, `actor_role`, and `viewer_role` in `get_offer_thread`). The `tenant` / `owner` output labels and `_offer_actor_label` were dropped 2026-10-19 (migration `20261019130000_drop_mobile_1_1_compat`). The on-behalf input `p_party` of `respond_offer_on_behalf` still takes `tenant` / `owner`.

### 2.8 Agreement and codes

`agreements` is keyed by `offer_id` only (NOT NULL). The requirement and customer are derived through the offer, so no second link can disagree. There is no phone-number matching to guess a winning offer.

- Lifecycle: `draft` → `filled` → `tenant_signed` → `owner_signed` → `photo_uploaded` → … → verified. `filled` writes the `contact_exchanged` event: the timestamped moment anti-leakage protection ends. The first `tenant_signed` takes the 72 h hard reserve (one extension). `reservation_conflicts` resolve tie-breaks.
- `filled_by_id` and `offer_id` never change once set (`agreement_frozen_field`).
- `agreement_codes` are pre-issued serials for the numbered paper forms, allocated to a **named custodian**. Statuses: `issued` → `allocated_to_actor` → `bound_to_agreement` → `consumed_on_deal`, or `voided`. A code is a custody instrument, not a grant of authority. Custody is allowed for `advisor`, `subcity_admin`, `city_admin` and premium `local_broker`; issuing, allocating and voiding stay with City Admin (own city) and Super Admin.

### 2.9 Deal

`listing_transactions` is the deal. `offer_id` is `UNIQUE`; composite FK `(offer_id, listing_id)`. **`listing_id` is not unique**: a unit can be let again next year. `ck_deal_offer_required` is validated, so every deal has an offer.

---

## 3. State machines and the guard mechanism

**No module writes a status column directly.** The database refuses.

- `workflow_transitions(entity, from_status, to_status)` is reference data.
- A `BEFORE UPDATE` guard trigger per entity (`trg_requirement_transition_guard`, `trg_offer_transition_guard`, `trg_showing_transition_guard`, `trg_customer_transition_guard`) raises `illegal_transition` unless the pair is in the table **and** the session variable `gezalink.transition` equals the entity name.
- That variable is set with `set_config(..., true)` **only** inside the sanctioned writers `_transition_requirement`, `_transition_offer`, `_transition_showing`, `_transition_customer`. Each resets it to `''` right after its UPDATE, so one sanctioned write never licenses a later raw one in the same transaction.
- Terminal states have no outgoing rows, so they are immutable by construction. A raw `UPDATE ... SET status` from Prisma, psql or a future module fails the same way. A write that leaves the status unchanged is not a transition.

### 3.1 Transition tables

**Requirement**

| from | allowed to |
|---|---|
| `new` | `qualifying`, `active`, `cancelled`, `expired` |
| `qualifying` | `active`, `cancelled`, `expired` |
| `active` | `paused`, `fulfilled`, `cancelled`, `expired` |
| `paused` | `active`, `fulfilled`, `cancelled`, `expired` |
| `fulfilled` / `cancelled` / `expired` | none |

Preconditions inside `_transition_requirement`: `active` needs an advisor, a purpose and a customer name (`advisor_required`, `purpose_required`, `customer_name_required`); `fulfilled` needs the deal (`deal_requirement_mismatch` if the deal's offer belongs to another requirement); `cancelled` needs a reason (`close_note_required` for `other`).

**Offer**

| from | allowed to |
|---|---|
| `draft` | `submitted`, `withdrawn` |
| `submitted` | `countered`, `accepted`, `rejected`, `withdrawn`, `expired` |
| `countered` | `submitted`, `accepted`, `rejected`, `withdrawn`, `expired` |
| `accepted` | `fell_through` |
| `rejected` / `withdrawn` / `expired` / `fell_through` | none |

**Showing**

| from | allowed to |
|---|---|
| `requested` | `confirmed`, `cancelled` |
| `confirmed` | `in_progress`, `cancelled` (rescheduling changes `scheduled_at`, not status) |
| `in_progress` | `completed`, `no_show`, `cancelled` |
| `completed` / `cancelled` / `no_show` | none |

**Customer:** `active` ↔ `inactive`, `active` ↔ `blocked`, `inactive` ↔ `blocked`. `blocked` needs a reason (`block_reason_required`); a merged customer can only be `inactive`.

### 3.2 What closes a requirement, and what does not

- **Closes it:** a verified deal (`fulfilled`, written by finance verification through `_transition_requirement`), an explicit cancel by an authorized actor, the customer's own cancel (`customer_cancelled`), a merge (`merged`), or expiry.
- **Never closes it:** a showing outcome (including `not_interested` and `no_show`), an offer rejection or expiry, or a customer going quiet inside the expiry window.
- **Terminal cascade** (`_requirement_terminal_cascade`, called by `_transition_requirement`): open offers → `withdrawn(requirement_closed)`; other accepted offers → `fell_through` with the listing reopen and backup-queue revival; unstarted showings → `cancelled(requirement_closed)` with slot release; follow-ups → `cancelled`; in-app notifications. The customer stays `active` and may open a new requirement.

---

## 4. Where workflow writes live

```text
Server Action (packages/api/src/actions/*.ts, 'use server')
   resolve actor → can()/assertCan() → domain function → revalidate → ServerActionResult<T>
        │
        ▼
domain/*.ts   authorization context, orchestration, notifications, read models
        │  one Prisma transaction, actor id passed explicitly (p_actor)
        ▼
SQL core      SECURITY DEFINER functions: the single implementation of every state change
        │
        ▼
Guard triggers, CHECKs, composite FKs: the last line, for every writer

Mobile:  apps/api  →  withUser(identity, tx => …)  →  the same SQL functions via RPC routes
```

1. **State-changing writes live in SQL**, implemented once, because both clients need them. The portal reaches them through the domain layer; mobile reaches them through `apps/api` (`withUser()` sets `SET LOCAL ROLE` and `request.jwt.claims`, so `auth.uid()` resolves). A bare `prisma.*` on a request path runs as `service_role` (`BYPASSRLS`) and fails silently, so never do it.
2. **TypeScript (`packages/api/src/domain/*`)** owns authorization, orchestration, notifications and read models. It carries no `'use server'`, so `apps/api` and the vitest suites can import it. Server Actions are thin wrappers in `actions/*.ts`.
3. **No workflow engine, no event bus, no state-machine library.** Tables, triggers and functions are the engine.
4. `EXECUTE` on `_*` functions is granted to `service_role` only. Customer and broker RPCs are `SECURITY DEFINER` and call the same `_*` functions internally.

### 4.1 SQL core

| Function | Contract |
|---|---|
| `_normalize_phone` | `+251…` E.164 or null |
| `_find_or_create_customer` | advisory-locked find/create/attach; never returns null when given a key; ambiguity writes `customer_merge_review` |
| `_link_customer_profile` | link a customer to a profile via **verified** contacts only |
| `_find_or_create_requirement` | the automated-channel rule in §6.1 |
| `_transition_requirement / _offer / _showing / _customer` | the only status writers; set and reset the session variable |
| `_assign_requirement_advisor` | the only writer of `current_advisor_id`; writes history |
| `resolve_requirement_advisor` | tiers in §2.3 |
| `_executor_candidates`, `_require_showing_executor`, `_assign_showing_executor` | the showing executor pool, gate and reassignment |
| `_designated_closer` | Premium Broker → SubCity Admin → City Admin cascade, skipping blocked or revoked |
| `_agreement_capturers`, `_require_agreement_capturer`, `_bind_agreement_code` | agreement authority (§7.4) |
| `_require_staff` | generic role gate; blocked staff pass (blocked is read-only, writes are gated by `assertActiveAssignment`) |
| `_actor_customer` | the caller's customer; raises `not_a_customer` |

### 4.2 Domain modules (`packages/api/src/domain/`)

`permissions.ts` (the one matrix), `actor.ts`, `errors.ts`, `customers.ts`, `inquiries.ts`, `requirements.ts` + `requirement-criteria.ts`, `intake-queues.ts`, `assignment.ts`, `shortlist.ts`, `listing-availability.ts`, `activities.ts`, `follow-ups.ts`, `advisor-queues.ts`, `advisor-report.ts`, `showings.ts`, `offers.ts`, `agreement-capture.ts` + `agreement-steps.ts`, `deals.ts`, `oversight.ts` + `oversight-filters.ts`, `requirement-reports.ts`. Server Actions: `actions/{customers,inquiries,intake,requirements,advisor,showings,offers,agreements,oversight}.ts`. The customer-facing halves are in `public/` (`inquiries.ts`, `requirements.ts`, `offers.ts`, `showings.ts`, `tenant-account.ts`).

Every Server Action calls `assertCan`. `actions-permissions.test.ts` scans the folder and fails if one does not.

---

## 5. Roles and authorization

### 5.1 Roles

| Group | Roles |
|---|---|
| Management | `super_admin`, `city_admin`, `subcity_admin` |
| Customer operations | `intake_agent`, `advisor` |
| Property operations | `local_broker` (partner-app); owner = `tenant` with `Profile.is_owner = true` |
| Finance | `city_finance` |
| Customers | `tenant` (marketplace users); ownership is the `is_owner` capability flag, not a role |

- `intake_agent` is scoped to the cities in `intake_city_assignments` (N cities). It triages inquiries into requirements.
- `advisor` is scoped to exactly one sub-city through `AdvisorProfile`. Provisioned by `city_admin` (city-wide) and `subcity_admin` (own sub-city).
- `assignment_status`: `active`; `blocked` = read-only (enforced at the action layer by `assertActiveAssignment`); `revoked` = hard block (middleware, plus an immediate deny-list).

### 5.2 Three layers, and which wins

1. **The permission matrix** (`domain/permissions.ts`, exported as data `PERMISSION_MATRIX`): who may do a thing by role, scope and relationship. Denial is `FORBIDDEN`. Scope is fail-closed: a missing `cityId` denies a city-scoped role. `super_admin` is the only unscoped role.
2. **Domain preconditions**: whether the thing is possible right now, when the failure has its own API error code (`executor_frozen`, `requirement_not_active`, `executor_not_eligible`, `offer_not_accepted`, `code_mismatch`). These stay in `domain/*.ts`, never in the matrix.
3. **SQL gates**: the enforcement point for anything reachable from mobile (`_require_showing_executor`, `_require_agreement_capturer`, `_designated_closer`, the transition guards). **Where the layers could disagree, SQL wins and the matrix was wrong.**

Route rules (`apps/portal/lib/route-rules.ts`) and the sidebar are UX only: they decide what a role is *shown*, never what it may *do*.

### 5.3 Matrix (summary)

"scope": intake by `intake_city_assignments`, SubCity Admin by sub-city, City Admin by city, advisor by `current_advisor_id`. "owner" = the requirement's current advisor. Relational columns (customer, property side, executor) apply to whoever stands in that relationship, whatever their role. `permissions.ts` is the exact version; `permissions-doc-parity.test.ts` diffs it against the per-cell source table, `docs/architecture/permission-matrix.md`.

| Action | intake_agent | advisor | subcity_admin | city_admin | super_admin | customer (self) | property side | executor | city_finance |
|---|---|---|---|---|---|---|---|---|---|
| customer.read (360) | scope | customers with a requirement they own | scope | scope | ✓ | own (limited) | – | – | – |
| customer.update | scope | own customers | – | – | ✓ | own profile only | – | – | – |
| customer.set_status / merge | – | – | – | scope | ✓ | – | – | – | – |
| inquiry.handle | scope | – | – | – | ✓ | – | – | – | – |
| requirement.create | scope | ✓ (own customer; becomes theirs) | – | – | ✓ | via entry RPCs | – | – | – |
| requirement.update_criteria | scope while `new/qualifying` | owner while `active/paused` | – | – | ✓ | – | – | – | – |
| requirement.qualify / activate / assign (initial) | scope | – | – | – | ✓ | system | – | – | – |
| requirement.reassign | only if the current advisor is blocked/revoked | – (no self-reassign) | advisors of own sub-city | scope | ✓ | – | – | – | – |
| requirement.pause / resume | – | owner | – | – | ✓ | – | – | – | – |
| requirement.cancel | scope while `new/qualifying` | owner | scope | scope | ✓ | own | – | – | – |
| requirement.fulfill / expire | system only | | | | | | | | |
| requirement.merge / move_listing | scope while `new/qualifying` | owner (both sides) | – | – | ✓ | – | – | – | – |
| shortlist.write | scope while `new/qualifying` | owner | – | – | ✓ | mark interest/reject on own | – | – | – |
| activity.log / follow_up.schedule | scope | owner | – | – | ✓ | – | – | – | – |
| follow_up.complete | assignee | assignee | – | – | ✓ | – | – | – | – |
| showing.book | scope | owner | – | – | ✓ | – | – | – | – |
| showing.assign_executor (before start) | scope | owner | scope | scope | ✓ | – | – | – | – |
| showing.reschedule | scope | owner | – | – | ✓ | – | – | ✓ | – |
| showing.cancel | scope | owner | scope | scope | ✓ | own, before `in_progress` | – | `owner_cancelled` only | – |
| showing.start / verify_otp / complete / no_show / outcome | – | when executor | when executor | when executor | **no** | – | premium broker when executor | ✓ (being the assigned executor) | – |
| showing.flag_bypass | – | – | scope | scope | ✓ | – | – | – | – |
| calendar.manage_own | – | ✓ | ✓ | ✓ | – | – | broker (partner-app) | – | – |
| offer.draft | – | owner | – | – | – | – | – | – | – |
| offer.guest_verify / guest_draft (phone-only customer) | scope (own city) | owner | – | scope (own city) | ✓ | – | – | – | – |
| offer.confirm_draft | – | – | – | – | – | own | – | – | – |
| offer.submit / customer_side_respond | – | owner (on behalf, recorded consent) | – | – | – | own | – | – | – |
| offer.property_side_respond | on behalf (consent) | **never** | scope, on behalf | – | ✓ on behalf | – | ✓ | – | – |
| offer.report_fall_through | – | owner | scope | – | ✓ | own | ✓ | – | – |
| offer.outreach_log / nudge | – | owner | – | – | ✓ | – | – | – | – |
| offer.ghost_call / resolve_off_platform | scope | owner (customer-side ghosts) | – | – | ✓ | – | – | – | – |
| lister_task.resolve | scope | owner (own requirement's tasks) | – | – | ✓ | – | – | – | – |
| reservation.extend | scope | – | scope | scope (City Admin added 2026-10-20: the code always allowed it) | ✓ | – | – | – | – |
| reservation_conflict.resolve | – | – | scope | scope | ✓ | – | – | – | – |
| agreement.create | – | when capturer | when capturer | when capturer | **no** | – | premium broker when capturer | ✓ when executor of the completed showing | – |
| agreement.edit / tenant_signed | – | `filled_by` only | `filled_by` only | `filled_by` only | no | – | `filled_by` only | – | – |
| agreement.owner_signed / photo + bind code | – | `filled_by` | `filled_by` or designated closer | `filled_by` or designated closer | no | – | `filled_by` or designated closer | – | – |
| agreement_code.hold | – | ✓ | ✓ | ✓ | – | – | premium broker | – | – |
| agreement_code.issue / allocate / void | – | – | – | ✓ (own city) | ✓ | – | – | – | – |
| deal.close (confirms the bound code; super_admin ✓ is documented support access, accepted 2026-10-08 — Phase 6.2 F2; enforced in SQL by `close_broker_deal_v2` for portal and mobile alike) | – | **never** | designated closer | designated closer | ✓ (support) | – | premium broker when designated closer | – | – |
| deal.resubmit (after finance asks for a correction; SQL also admits whoever closed it) | – | – | designated closer | designated closer | ✓ (support) | – | premium broker when designated closer | – | – |
| deal.abandon (a deal awaiting correction; mandatory reason) | – | – | designated closer | ✓ (own city, or as closer) | ✓ (support) | – | premium broker when designated closer | – | – |
| deal.verify / reject / finance | – | – | – | – | ✓ (manual override) | – | – | – | ✓ |
| requirement / offer / showing read (oversight) | scope (read) | owner | scope | scope | ✓ | own | own listing | own showings | deal-linked only |

Notes that are easy to get wrong:
- The customer 360 is customer-level, not requirement-level. An advisor who currently owns *any* requirement of a customer reads that customer's whole 360 unclipped, including a colleague's requirements, offers, showings and activity notes for the same person, while `requirement.read` on that colleague's requirement stays denied. Accepted by the owner 2026-10-08 (Phase 6.4 F4): advisors in the same team serve one person better with the full history. The matrix cell above is unchanged.
- `agreement.tenant_signed` is `filled_by_id` only, matching the SQL gate. Only `create` takes any capturer.
- "Via entry RPCs" cells are not grants: customer and requirement creation on a customer's behalf happens inside `SECURITY DEFINER` functions that authorize in SQL.
- `VETO` cells ("never", "no") deny outright even for an actor who matches another column. They encode "the advisor never acts for the property side" and "super_admin is not an implicit executor".

---

## 6. Flows

### 6.1 Entry to requirement

Every entry point calls the same chain: `_find_or_create_customer` → `_find_or_create_requirement` → inquiry row.

`_find_or_create_requirement`, serialized per customer with `pg_advisory_xact_lock`:
1. The customer has an open requirement (`new|qualifying|active|paused`) whose purpose matches the listing's purpose, or whose purpose is unset → attach to the most recently updated one.
2. None → create one in `new`, seeded from the listing (purpose, property type, city, sub-city, a ±20 % budget band) and upsert the shortlist row.
3. Intake or the advisor can correct a mis-attach with `move_listing` and `merge` (both audited).

Intake then qualifies (name, purpose, criteria), activates, and the requirement gets its advisor from `resolve_requirement_advisor`. Staff-originated inquiries (phone, WhatsApp, Telegram, walk-in) follow the same chain through `domain/inquiries.ts`.

Guest history becomes a signed-in user's history only through `_link_customer_profile` on a **verified** contact. An unverified matching phone does not link.

### 6.2 Showing delegation

1. The booker (intake agent or the advisor) picks an executor from `_executor_candidates`. The advisor can pick themselves or delegate.
2. A slot is taken on that executor's calendar; the customer is notified and may confirm or cancel.
3. Before the start, the executor can be changed (`showing_executor_changed`); the slot moves with it.
4. At the door only the assigned executor can start (OTP handshake and soft geofence), complete, mark no-show and record the outcome. `executed_by_id` is stamped on start.
5. Ownership of the requirement never moves. Completion notifies the requirement's advisor.

### 6.3 Offers and negotiation

- **Customer side:** the customer acts in the app (`submit_offer`, `respond_offer`, `withdraw_offer`). Their current advisor may act for them, which requires a recorded `on_behalf_actions` row (verbal consent). An advisor may also prepare a `draft`, which becomes `submitted` when the customer confirms it in the app (`confirm_offer_draft`) or when the advisor submits it with recorded consent.
- **Property side:** the owner or broker (`coalesce(local_broker_id, owner_id)`) acts themselves. An intake agent or SubCity Admin may act for them with a recorded consent call (ghost-ladder resolution). **The advisor never acts for the property side.**
- The advisor otherwise nudges and logs owner outreach (`activities`, `owner_outreach`).
- `respond_offer` is ghost-aware. Counter rounds are capped. Accepting on a single-unit listing sets `under_offer` and queues rivals.
- `customer_not_registered` is still raised by `draft_offer` / `submit_offer_on_behalf` for a customer with no profile. **Phone-only customers have their own flow (P3.3, approved 2026-10-21)**, migrations `20261022100000` / `20261022110000`, `domain/guest-offers.ts`:
  1. `offer.guest_verify`: the current advisor, an intake agent or City Admin of the requirement's city, or a super_admin texts a one-time code to the customer's phone (generated in TypeScript, stored only as a salted hash by `_store_customer_phone_otp`, never returned or put in `notification_logs`). The customer reads it back on the call and the staff member types it into `verify_customer_phone_otp`, which marks the phone `verified_at`. A wrong, expired or exhausted code is a *result* (`verified: false`, a reason), 5 attempts per code, 5 codes per customer per hour. Brokers (standard or premium), SubCity Admins and finance are refused, in the matrix and in SQL (`_guest_offer_authority`).
  2. `offer.guest_draft`: `draft_offer_for_guest` needs that verification to be at most 30 minutes old, else `customer_phone_unverified`; the customer must have no profile (`customer_registered` otherwise, use the normal flow) and a mandatory verbal-consent note.
  3. The confirmation link: a 24-hour, single-use token (only its hash is stored; a new link replaces the old one) texted to the verified phone, opening `/offer-confirm/[token]` in the portal `(public)` group. `confirm_guest_offer` moves the draft to `submitted`; the offer event is attributed to the drafting staff member as `on_behalf`. Every bad token reads `guest_token_invalid`.
  4. `on_behalf_actions` records `guest_phone_verify`, `guest_offer_draft` and `guest_offer_confirm`.
  Contact exchange is unchanged: `get_offer_contact` still requires an `accepted` offer (the guest has no profile, so nobody on the customer side can call it either), and the anti-leakage moment remains the agreement reaching `filled` (§2.8).

### 6.4 Agreement: the advisor captures, a designated closer finalizes

The paper Agreement is signed by the owner and tenant themselves. GezaLink staff witness and record it.

**Capturers** for an agreement on offer `O` (`_agreement_capturers`, all `assignment_status = 'active'`): the current advisor of `O`'s requirement; the `executed_by_id` of a `completed` showing for the same requirement and listing (any role); the listing's designated closer. `super_admin` and intake agents are never capturers. The offer must be `accepted` and not backup-queued (`offer_not_accepted`).

| Step | Who | Error when not |
|---|---|---|
| `save_agreement_draft` create | any capturer, who becomes `filled_by_id` | `not_agreement_capturer` |
| `save_agreement_draft` edit | `filled_by_id` only (no hijack by `client_draft_id`) | `not_agreement_capturer` |
| `mark_agreement_tenant_signed` | `filled_by_id` (witnessed in person) | `not_agreement_capturer` |
| `mark_agreement_owner_signed` | `filled_by_id` or the designated closer | `not_agreement_capturer` |
| `register_agreement_photo` + the form's serial | `filled_by_id` or the designated closer; the serial must be allocated to `filled_by_id` | `unknown_code`, `code_voided`, `code_already_consumed`, `wrong_owner`, `agreement_not_ready` |

**Finalize:** only the designated closer closes the deal, by confirming the bound serial. It must equal the bound code (`code_mismatch`, `code_not_bound` when none) and the agreement must be `photo_uploaded` on this offer (`agreement_not_ready`). The code then moves `bound_to_agreement` → `consumed_on_deal`. When capturer and closer are the same person (a premium broker doing everything) the flow is the simple one. An advisor can capture and can never close.

Unchanged integrity controls: tenant confirmation of the closing amount when the **closer** is a premium broker (`confirm_closing_amount`), the reservation tie-break queue, the 72 h TTL and its one extension, the `verifyDeal` evidence gate, `verifyDealManualOverride`, private-bucket photo storage.

### 6.5 Deal and the finance boundary

- `close_broker_deal_v2` is the only deal-close implementation (migration `20261019120000_deal_close_single_sql`): partner-app calls it through `apps/api`, the portal through `transactions.ts#closeListingDeal`, a thin wrapper that calls it as the signed-in user. It admits the designated closer of any role, or a super_admin for support; checks the listing is still closeable (`listing_not_closeable`); records closing price and date, payment channel and reference, seller details, an optional completed showing, and the frozen commission basis; creates the lease for a rental when lease dates are given; and flips the listing to rented or sold with the FOMO expiry. Tenant confirmation is required only when a premium broker closes. It is a commercial, property-side act, so it belongs to the designated closer.
- City Finance verifies (`finance.ts#verifyDeal`). On verification, `materializeVerifiedTransaction` creates the ledger entries, invoice and payouts (payees: broker, SubCity Admin, City Admin, company; **advisors earn no per-deal commission**), and the deal's requirement is moved to `fulfilled` with the cascade in §3.2.
- **That hand-off is the single ERPNext integration point** (`job_outbox`). ERPNext itself is not integrated; finance runs inside GezaLink.
- **A deal finance cannot verify is corrected or abandoned, never stuck** (P3.1, migration `20261021120000_deal_correction`). `requestDealCorrection` moves `pending_financial_verification → correction_requested` in the same row (`offer_id` stays unique) with a reason and the closer is notified. From there: `resubmit_broker_deal` (the designated closer, whoever closed it, or a super_admin for support) updates price, payment channel/account/reference, parties, remarks, documents and lease dates, recomputes the commission from the rule frozen at close, sends the tenant confirmation back to `pending` when the price changed, clears any variance approval, and returns the deal to `pending_financial_verification`; or `abandon_deal` (the same people, plus the City Admin of the listing's city; reason required) ends it: deal `abandoned`, offer `accepted → fell_through`, listing `rented`/`sold` → `active` with the reservation released and backup-queued offers moved up, the agreement code `consumed_on_deal → voided`, the lease deactivated; the requirement stays live. `rejected` keeps its enum value for history but has no transitions; existing rejected deals were moved to `correction_requested`. **Decision (F2):** the listing still becomes `rented`/`sold` at close, not at verification; abandonment is the explicit reversal, and `fomo-closeout` skips a listing whose deal is awaiting verification or correction so the reversal stays possible.
- **A lease belongs to its deal** (P3.4): `lease_contracts.transaction_id` (unique), `customer_id` and `closed_by_id` (any profile). Renewal reminders go to the customer's app account, or by SMS to their primary phone when they have none, and to whoever closed the deal.
- **Withdrawing a listing closes the demand side** (P3.2): `owner_delete_listing`, `delete_broker_listing` and the admin close/delete move the listing to `closed` first, which fires the cascade (open offers `rejected`, accepted offers without a deal `fell_through`, unstarted showings cancelled, shortlist rows `unavailable`, advisors told, reservation released). A `reserved` listing, or one with a deal awaiting verification or correction, refuses with `listing_has_live_deal`.
- **Requirements waiting for an advisor are picked up** (P3.5): SQL `_assign_waiting_requirements` assigns and activates `qualifying` requirements that were qualified with no advisor available. It runs when an advisor is provisioned, reactivated or unblocked, and hourly as the `advisor-backfill` cron.
- Open item: `agreements.agreed_amount` and `listing_transactions.closing_price` are not reconciled. Tenant confirmation is the integrity signal.

---

## 7. Background jobs and derived values

`apps/scheduler` calls `apps/api`'s `POST /internal/cron/:job`; each job takes a Postgres advisory lock pinned to one session.

| Cron | Job |
|---|---|
| every 5 min | `inquiry-expiry` (open dial-tap inquiries past `expires_at` → `expired`), jobs drain |
| every 15 min | `showing-reminder`, `notifications` retry |
| hourly | `offer-expiry` (reminder / ghost / ghost exit), `requirement-expiry`, `boost-expiry`; then `fomo-closeout`, `advisor-backfill`, `notify-saved-searches`, `reserve-expiry` |
| daily | `listing-lifecycle`, `lease-renewal`, `media-reconcile` |

- **`requirement-expiry`** (SQL `_expire_stale_requirements`, through `_transition_requirement`): `active`/`paused` with no activity for `requirement_expiry_days` (default 60) and no open offer or showing → `expired`; `new`/`qualifying` untouched for `intake_abandon_days` (default 14) → `expired`; the advisor gets one `requirement_expiring` warning in the last 7 days.
- **Intake SLA is derived, not stored**: computed from the inquiry or requirement `created_at` plus `system_configuration.intake_sla_minutes` (default 1440) and the working hours. No cron writes an "SLA breached" flag.

---

## 8. Surfaces

### 8.1 Portal (`apps/portal`, `/{locale}/admin/*`)

| Route | Who | Purpose |
|---|---|---|
| `/admin/intake`, `/admin/intake/inquiries/[id]` | intake_agent, super_admin | inbox of open inquiries and new/qualifying requirements, derived SLA |
| `/admin/intake/settings` | super_admin | SLA minutes and working hours |
| `/admin/customers`, `/admin/customers/[id]` | intake, advisor, subcity, city, super | customer 360 |
| `/admin/requirements`, `/admin/requirements/[id]` | same | the requirement workspace: shortlist, activities, follow-ups, showings, offers |
| `/admin/offers`, `/admin/offers/[id]` | same | offers queue and thread |
| `/admin/follow-ups` | intake, advisor, super | task queue |
| `/admin/advisor`, `/admin/advisor/reports`, `/admin/advisor/deals` | advisor, management | advisor dashboard, report, deals |
| `/admin/showings`, `/admin/schedule/**` | management, advisor | showing oversight and calendars |
| `/admin/agreements`, `/admin/agreement-codes`, `/admin/reservation-conflicts` | per `route-rules.ts` | agreement capture, code custody, tie-breaks |
| `/admin/lister-verification` | intake, advisor, super | property-side verification tasks |
| `/admin/reports/requirements`, `/admin/reports/intake` | management / intake | reports |
| `/admin/transactions/**`, `/admin/finance/**` | finance, management | deals and finance |
| `/admin/legacy/[table]/[id]` | all staff | resolves a pre-rewrite record id to its place in the current model (§9) |

Customer-facing routes live under `(public)`: listings, map, favorites, saved searches, offers, appointments, account (my requests), owner self-serve. `route-rules.ts` is the UX gate; the matrix is the real one.

### 8.2 Mobile

`marketplace-app` and `partner-app` reach the workflow only through `apps/api` RPC routes declared in `apps/api/src/rpc/http-map.ts` (87 RPC routes). Customer side: `create_inquiry`, `create_find_me_request`, `submit_offer`, `confirm_offer_draft`, `get_my_offers`, `respond_offer`, `withdraw_offer`, `get_offer_thread`, `get_offer_contact`, `report_fall_through`, `get_my_appointments`, `confirm_showing`, `cancel_showing`, `get_my_requirements`, `cancel_my_requirement`. Broker side: `get_broker_showing`, `start_broker_showing`, `verify_broker_showing_code`, `complete_broker_showing`, `reschedule_broker_showing`, `list_broker_slots`, `get_offer_agreement`, `save_agreement_draft`, `mark_agreement_tenant_signed`, `mark_agreement_owner_signed`, `register_agreement_photo`, `close_broker_deal_v2`, `list_deal_payment_accounts_v2`, `get_deal_commission_preview_v2`, `list_broker_deals`.

Push notifications for offer actions and a started showing are sent by `apps/api` after the RPC commits (`apps/api/src/rpc/after-commit.ts`); the apps make no follow-up notify call.

Rules for changing this surface: add an RPC by adding one entry to `http-map.ts`, then `pnpm generate:api`. Error strings are API: the bare `RAISE EXCEPTION` text is passed through verbatim and six client copy maps index on it. Never rewrite one. A minimum-version floor (`GET /v1/config/min-version`) retires old builds.

### 8.3 Realtime

Exactly three topics are authorized (`apps/api/src/realtime/authorize.ts`): `requirements:<id>` (the requirement's workspace), `notifications:<id>` (only your own), `verifications:all`.

---

## 9. History and provenance

The rewrite replaced structures but kept history.

- `legacy_record_map(source_table, source_id, target_table, target_id, relation, note)` maps each pre-rewrite record to the record(s) that now carry its meaning. `relation` is one of `customer`, `requirement`, `inquiry`, `interaction`, `timeline`, `advisor_history`, `same_row`, `follow_up`, `archived_only` (mandatory note).
- `legacy_crm_archive(source_table, source_id, row_data jsonb, archived_at)` holds a JSON snapshot of every row and column value that was dropped. Append-only.
- Both are permanent, RLS deny-all, `super_admin`-only through `get_legacy_record(source_table, source_id)`, and **never read by workflow code**. They have no foreign keys: their source ids refer to rows that no longer exist, by design.
- `activities` rows with `type = 'legacy_event'` are the migrated timeline entries. Only the one-off migration script writes them.
- Old deep links in notifications and bookmarks are served by one redirect route (`/admin/legacy/[table]/[id]` and the `next.config.ts` redirects), which resolves the id through `legacy_record_map`.
- `audit_logs` is never rewritten. Its deprecated `AuditAction` values stay in the enum (marked deprecated in `schema.prisma`); `trg_audit_legacy_actions` (enabled with the production apply) blocks new writes of them. Their `entity_type`/`entity_id` references resolve through the map.
- `offer_events` and all finance tables were not rewritten.

The migration, backfill and cutover record is in `docs/new/implementation_plan/runbook.md`.

---

## 10. Invariants

Each is enforced by the thing in the right-hand column, and each has a test. If you break one, a test should fail; if one fails, do not weaken the test.

| # | Invariant | Enforced by |
|---|---|---|
| 1 | One customer per person | `UNIQUE (kind, value)`; advisory locks in `_find_or_create_customer` |
| 2 | A customer may hold several requirements, with different advisors | schema; activities carry `requirement_id` |
| 3 | An active or paused requirement has exactly one advisor | `ck_req_owner_when_live`; `_assign_requirement_advisor` |
| 4 | Offer = customer + requirement + listing; the offer's advisor is the requirement's | composite FK; no advisor column on `offers` |
| 5 | A showing, an offer and an activity can never reference another customer's requirement | composite FKs `(requirement_id, customer_id)` |
| 6 | No showing operation changes `current_advisor_id` | only `_assign_requirement_advisor` writes it; tested for advisor-run and delegated showings |
| 7 | Only the assigned executor runs a showing, `super_admin` included | `_require_showing_executor` |
| 8 | Capture ≠ close: an advisor captures, only the designated closer finalizes | `_require_agreement_capturer`, `_designated_closer`, `close_broker_deal_v2` |
| 9 | One deal per accepted offer; a listing can close more than once | `offer_id UNIQUE`, composite FK `(offer_id, listing_id)`, no unique on `listing_id` |
| 10 | No illegal status transition, from any writer | guard triggers + `workflow_transitions` |
| 11 | A showing outcome, an offer rejection or an offer expiry never closes a requirement | cascade only runs from `_transition_requirement`; no outcome path calls it |
| 12 | Nothing changes customer status except the explicit action | `_transition_customer` |
| 13 | Guest history links only through a verified contact | `_link_customer_profile` |
| 14 | Authorization is server-side, independent of routes and the sidebar | `permissions.ts` + SQL gates; `actions-permissions.test.ts` |
| 15 | Audit and finance records are never rewritten | no migration or function updates them |

---

## 11. Rules for changing this system

1. **Never write a status column directly.** Call the `_transition_*` function, or add a transition row and a function.
2. **Never store a second copy** of the current advisor, executor, owner or status.
3. **A new action** needs a row in `PERMISSION_MATRIX`, an allow test and a deny test. A new SQL function needs an explicit actor check.
4. **A new mobile-reachable function** goes into `http-map.ts` and `pnpm generate:api`, and uses `withUser()`.
5. **Error codes are API.** Add new bare snake_case codes; do not rename existing ones. Add copy to the mobile maps.
6. **Database changes** are hand-authored SQL migrations in `packages/database/prisma/migrations/`, never `prisma migrate dev`. Verify against the live schema (`infra/scripts/verify-schema-drift.sh`), re-extract (`infra/scripts/extract-live-sql.sh`), then `pnpm db:generate` and `pnpm generate:api`. Mirror consumer or broker RPC changes as a dated file in `marketplace-app/db/` or `partner-app/db/` and index it in that folder's README.
7. **Use the vocabulary in §1.1** in code, UI and docs. `infra/scripts/verify-legacy-sweep.sh` fails when a retired term reappears outside its documented exceptions.

---

## 12. Known limits

- ERPNext is not integrated (§6.5).
- `agreed_amount` vs `closing_price` is not reconciled (§6.5).
- Opening offers for phone-only customers is not supported (§6.3).
- Offer RPCs still return a legacy `status` string next to the v2 `state`. No current client reads it; drop it in a later migration. (The 1.1.0 actor labels, the `_v2` showing keys and the lead-keyed agreement draft were removed 2026-10-19.)
- The paper Agreement form's witness wording should be confirmed with counsel to not name a specific staff title. This is a form-text check, not a system change.
