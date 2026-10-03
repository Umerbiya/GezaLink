# Stage 2: Backend (Domain Operations, RPC Rewrite, API Registry)

**Status:** IN PROGRESS (Phases 2.1–2.10 done 2026-10-02/03; the Stage 2 deploy and first backfill remain)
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

**Status:** DONE 2026-10-02. `packages/api/src/domain/permissions.ts` + `domain/index.ts`;
`__tests__/permissions.test.ts` (2,200 cases), `__tests__/permissions-doc-parity.test.ts`
(633, which diffs the code against this table) and `__tests__/actions-permissions.test.ts`
(the folder scan). Five precisions and the deferred removals are recorded in
`runbook.md` §Phase 2.1 and in the module header.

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
| agreement.create / fill / tenant_signed (D10) [1] | – | **when capturer** (owner of the offer's requirement, or executor of the completed showing) | when capturer | when capturer | **no** | – | premium broker when capturer | ✓ when executor of the completed showing | – |
| agreement.edit (after create) | – | `filled_by` only | `filled_by` only | `filled_by` only | no | – | `filled_by` only | – | – |
| agreement.owner_signed / photo + bind code | – | `filled_by` | `filled_by` or designated closer | `filled_by` or designated closer | no | – | `filled_by` or designated closer | – | – |
| agreement_code.hold (custody; be allocated) | – | ✓ | ✓ | ✓ | – | – | premium broker | – | – |
| agreement_code.issue / allocate / void | – | – | – | ✓ (own city) | ✓ | – | – | – | – |
| reservation_conflict.resolve | – | – | scope | scope | ✓ | – | – | – | – |
| deal.close (confirms the bound code) | – | **never** (D10, D4) | designated closer | designated closer | ✓ (support) | – | premium broker when designated closer | – | – |
| deal.verify / reject / finance | – | – | – | – | ✓ (manual override) | – | – | – | ✓ |
| offers / showings / requirements read (oversight) | scope (read) | owner | scope | scope | ✓ | own | own listing | own showings | deal-linked only |

**Previous owner after reassignment.** Advisor A has **no** access to the requirement after a move to B. A's past actions stay visible in history to B and to admins.

**[1] The grouped agreement row is implemented per step**, as `agreement.create`,
`agreement.edit` and `agreement.tenant_signed`. Only `create` takes any capturer:
D10 rule 3's step table and `_require_agreement_capturer` (Phase 1.7) gate `edit`
and `tenant_signed` on `auth.uid() = filled_by_id`. "fill" is the `draft → filled`
move inside `save_agreement_draft`, authorized as `create` on the first write and
`edit` afterwards; it is not a step of its own. The full list of precisions is in
the module header and `runbook.md` §Phase 2.1.

### Tests
`packages/api/src/__tests__/permissions.test.ts`:
- every row × every role: allow vs deny, including scope mismatches (other city, other advisor, terminal status);
- table-driven from the exported matrix.

### Removal
**Deferred to the phase that rewrites each owning module (2.5–2.8).** Every
constant below still has live call sites in a module this stage has not touched
yet; deleting them in 2.1 would break the build with no replacement caller. The
matrix that replaces each one exists now, so each removal is a line item in its
own phase.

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

**Status:** DONE 2026-10-03. `packages/api/src/domain/customers.ts`, plus `domain/actor.ts`
and `domain/errors.ts` (two infrastructure modules the thirteen assume — see
"Deviations" below); `actions/customers.ts`; the sign-in hook in `auth-server.ts` +
`packages/auth`; migrations `20261002210000_workflow_customer_audit` and
`20261002220000_fix_backfill_guard_type_ref`; `__tests__/customers.test.ts` (18) and
`__tests__/customers.db.test.ts` (14). Deviations, deferred removals and the two
bugs this phase found are in `runbook.md` §Phase 2.2 and in each module header.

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

### Deviations (recorded while implementing 2.2)

1. **Two extra `domain/*` modules**, neither in §2.1's list of thirteen, both
   infrastructure those thirteen assume rather than features:
   - `domain/actor.ts` — loads the `Actor` the pure matrix decides on
     (`cityIds` from `call_center_assignments` / the per-role profile row,
     `subCityIds`, `isPremiumBroker`). It cannot live in `permissions.ts`, which
     must stay Prisma-free so `permissions.test.ts` can iterate the matrix
     without a database, and duplicating it per action module would be six copies
     of a scope lookup.
   - `domain/errors.ts` — `DomainError` (a bare snake_case wire code, Stage 2
     architecture rule 4) and its mapping to `AppError`. `AppError.code` is a
     fixed union of portal-shaped codes and cannot carry `offer_exists` or
     `contact_belongs_to_other_customer`.
2. **`couldAct(actor, action)` added to `permissions.ts`**, with
   `assertCouldAct`. A thin action wrapper does not know the resource yet — a
   customer has no city of its own, its requirements and inquiries do — so
   `can()` with an empty `ResourceScope` would be fail-closed and deny every
   scoped role before the real check ran. `couldAct` is the resource-free
   "is this action in this role's repertoire", and the per-row grant stays with
   `can()` inside the write transaction. `actions-permissions.test.ts`'s scan
   regex accepts it, with a comment stating what that does and does not prove.
3. **Every write takes an optional `db`.** `inTx(db, …)` uses the caller's
   transaction when given. Phase 2.3's inquiry ingestion and Phase 2.4's
   `qualifyRequirement` need the customer, inquiry and requirement to land
   atomically, and the `_*` core functions take **transaction-scoped** advisory
   locks — a second transaction would release the lock between the halves.
4. **Scope for a customer is per place, with "any grants".** `customerPlaces()`
   collects every (city, sub-city) the customer is visible in, from their
   requirements **and** their inquiries' listings, and `can()` is asked once per
   place. `getCustomer360` drops the requirements outside the actor's scope and
   reports `scope_limited`, which is what `getCustomerCaseSummary` did, now
   derived from the one matrix. A customer with **no place at all** (captured
   mid-call, before any requirement) is reachable by a city-scoped role only when
   `created_by_id = actor.id`, and only for an action their own scope would have
   granted.
5. **`searchCustomers` is intake + advisor + super_admin.** §2.1's
   `customer.find` row denies `subcity_admin` and `city_admin`, which
   `customer.read` grants. Transcribed as written, not widened; flagged in the
   runbook.
6. **`customer_updated` covers name, preferences and contacts**; `customer_merged`
   is its own action. One `AuditAction` value for the first three because §2.1
   grants them as one row, with the diff in `new_value`.
7. **The merge's duplicate-contact branch is unreachable** under
   `uq_customer_contact_kind_value` (unique across customers), so it is defensive
   only. What the merge actually has to defuse is the `uq_customer_primary_contact`
   collision, which the test pins.

### Removal

**Done in this phase:** `public/adoption-sync.ts`, its call in
`apps/portal/lib/sync/orchestrator.ts` and its `package.json` export — replaced by
the Better Auth sign-in / phone-verification hook calling `linkCustomerToProfile`.

**Deferred**, for the same reason Phase 2.1 deferred its own list: each still has
live call sites in a module this phase does not touch, so deleting it now breaks
the build with no replacement caller, and Stage 2 ships as one coordinated deploy.

| File / function | Live callers | Removed by |
|---|---|---|
| `customer-identity.ts`, `customer-identity-keys.ts` (normalizers already re-homed) | ~~`public/{contact-attempt,find-me}.ts`~~ (gone in 2.3), `property-requests.ts`, `contact-attempts.ts`, `customer-cases.ts`, `callbacks.ts`, `offers.ts` | 2.4 / 2.5 / 2.7 / Stage 3.4 |
| `customer-cases.ts` | six portal pages + four components, via the `index.ts` barrel | Stage 3.4 |
| `contact-attempts.ts#captureCustomerContact / updateCustomerPreferences / matchContactAttempt` | `ContactAttemptDetail.tsx`, `ContactAttemptQueue.tsx`, `LeadQualification.tsx` | 2.3 / Stage 3.2 |

`customer-identity.test.ts` and `customer-identity-keys.test.ts` therefore stay
until the modules they cover go; `customers.test.ts` is an addition until then,
not a replacement.

### Acceptance criteria
- `customers.test.ts` and `sql-core.db.test.ts` green.
- A merge test proves no orphaned child rows.

---

## Phase 2.3: Inquiry ingestion (all entry points converge)

**Status:** DONE 2026-10-03. Migration `20261002230000_workflow_inquiry_ingestion`
(`create_inquiry`, `_create_requirement`, the `create_contact_attempt` wrapper,
the `create_find_me_request` rewrite, `submit_lead` dropped);
`packages/api/src/public/inquiries.ts`, `domain/inquiries.ts`,
`actions/inquiries.ts`; `find-me-requirement.ts` → `domain/requirement-criteria.ts`;
`marketplace-app/db/2026-10-03-inquiry-ingestion.sql`;
`__tests__/inquiries.test.ts` (34) and `__tests__/inquiries.db.test.ts` (24).
The nine deviations, the two authorization gaps the suite caught and the two bugs
this phase found in the code it replaced are in `runbook.md` §Phase 2.3 and in
each module header.

### Objective
Contact Property, Send Offer, Find Me, phone, WhatsApp and walk-in all produce: Inquiry → Customer (when identifiable) → Requirement.

### SQL (CREATE / REWRITE), mirrored in `marketplace-app/db/`

| RPC | Change |
|---|---|
| `create_inquiry(p_listing_id uuid, p_device_id text DEFAULT NULL, p_ip text DEFAULT NULL)` → `jsonb` (channels) | **New.** (`p_ip` is deviation 1: the IP cap needs it passed, see below.) Managed listings only: `not_high_value` keeps today's `NOT_HIGH_VALUE` meaning. Velocity guards on `inquiries` (device 10/h, contact 5/h, IP 30/h), replacing `lead_submission_log`. If `auth.uid()` is set: `_link_customer_profile` → customer → `_find_or_create_requirement` → inquiry `outcome='linked'` (auto-handled, `handled_by_id` null) and `requirement_listings` upsert. If guest: an open inquiry with `expires_at = now() + contact_attempt_ttl_hours`. Returns the same channel payload `create_contact_attempt` returns today (phone/WhatsApp/Telegram routing). |
| `create_contact_attempt(...)` | **Compat wrapper.** Its body becomes `return create_inquiry(p_listing_id, p_device_id)`; `p_contact` is ignored. It exists **only** for installed marketplace builds. Removed in Stage 5.3 after the forced-update floor (Stage 4.3). |
| `create_find_me_request(...)` (same 18-arg signature) | **Rewrite.** Contact required (`contact_required`). `_find_or_create_customer` (name, contact, profile). **Always creates a new requirement** in `new`: a find-me is an explicit new brief, not an attach. Criteria come from the args; `city_id` from the sub-city or `p_sub_city_name` lookup. Inquiry `find_me` linked to it. Returns `{ request_id, property_request_id, requirement_id, merged: false }` — see deviation 3: the key old builds actually read is `property_request_id`, not `request_id`. |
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

### Deviations (recorded while implementing 2.3)

The full list of nine is in the migration header and `runbook.md` §Phase 2.3.
The five that change what a later phase has to do:

1. **`create_inquiry` takes a third defaulted argument, `p_ip text DEFAULT NULL`.**
   The only in-SQL source of a client IP is `current_setting('request.headers')` —
   a PostgREST GUC, which is how `submit_lead` got its IP, and which is always
   NULL under `rpc-core.ts#callRpcAs` and `apps/api`. The portal passes
   `x-forwarded-for`'s first hop. **Mobile passes nothing until Stage 4**, so the
   IP cap is web-only for now; the device and contact caps carry mobile, and
   Stage 4 should pass it from `apps/api`.
2. **Two compat aliases, both dropped in Stage 5.3 with their wrappers.**
   `create_inquiry` returns `contact_attempt_id` beside `inquiry_id`
   (`marketplace-app/src/services/contact.ts:19` reads it), and
   `create_find_me_request` returns `property_request_id` **and** `merged`
   beside `request_id` (`services/find-me.ts:52` reads both). `request_id`
   appears nowhere in `marketplace-app/src`, so "the key name is kept for old
   builds" was true of the wrong key. `merged` is now always `false`.
3. **A new SQL core function, `_create_requirement(p_customer, p_criteria jsonb, p_actor)`.**
   `_find_or_create_requirement` hard-requires a listing (it reads
   `l.purpose, l.property_type, l.sub_city_id, sc.city_id, l.price` and raises
   `listing_not_found`), so it cannot serve `find_me`, `phone_call`, `whatsapp`,
   `telegram` or `walk_in`. Enum coercion, band swapping and the city rule live
   in it, so `create_find_me_request` and `linkInquiry` cannot drift.
   **Phase 2.4's `createRequirement` should wrap it, not re-implement it.**
4. **A listing-less requirement resolves its city from the single active city,
   and raises `sub_city_required` when two or more are active.**
   `property_requirements.city_id` is NOT NULL ("a requirement nobody can scope
   to a city is invisible to every intake agent", §1.3) where the
   `property_requests` row it replaces tolerated a null city. Production has 1
   city and 6 sub-cities, so this is correct today and fails loudly rather than
   misfiling later. **The day a second city goes active, the find-me form must
   require a sub-city** — a Stage 3.7 line item.
5. **Status-qualified cells need a requirement-shaped `ResourceScope`.**
   `shortlist.write` is "scope while `new`/`qualifying`" for intake, and a
   customer-shaped scope carries no `requirementStatus`, so `can()` is
   fail-closed and denies every intake agent. `requirementScope()` in
   `domain/inquiries.ts` is the shape to reuse — 2.4's
   `requirement.update_criteria` and 2.5's shortlist writes have the same
   problem.

### Removal

**Done in this phase** (every caller migrated):
- `public/contact-attempt.ts`, `public/find-me.ts`, `public/leads.ts`. The last
  had **zero** importers repo-wide, so "`reUnlockContactLinks` →
  `public/inquiries.ts#getContactChannels`" had no call site to migrate: it
  returned a per-lead SubCity Admin WhatsApp link, which the managed-marketplace
  channels replaced long ago;
- `find-me-requirement.ts` → renamed `domain/requirement-criteria.ts` (the
  search-filter → criteria extraction is kept; it is genuinely needed);
- SQL `submit_lead`.

**Deferred**, for the same reason 2.1 and 2.2 deferred their own lists: each
still has live call sites in a module this phase does not touch, so deleting it
now breaks the build with no replacement caller, and Stage 2 ships as one
coordinated deploy with Stage 3.

| §2.3 names | Live callers | Removed by |
|---|---|---|
| `contact-attempts.ts#getPendingContactAttempts / getContactAttemptStats` | `call-center-inbox.ts:7` (relative import, `fromAttempt`), `admin/call-center/page.tsx`, `ContactAttemptQueue.tsx` | 2.4 / Stage 3.2 |
| `…#getContactAttemptDetail / convertContactAttemptToLead` | `admin/call-center/[attemptId]/page.tsx`, `ContactAttemptDetail.tsx` | Stage 3.2 |
| `…#markContactAttemptUnreachable` | `ContactAttemptDetail.tsx` **and** `UnifiedInboxQueue.tsx:131` | Stage 3.2 |
| `property-requests.ts` (entire) | `call-center-inbox.ts:8`, the `index.ts` barrel, 2 pages + 4 components | 2.4 / Stage 3.2 |

**`call-center-inbox.ts` is the blocker** for the first and fourth rows: it
imports both queue functions *relatively*, so neither can go until 2.4 rewrites
it, whatever Stage 3.2 does to the pages.

### Acceptance criteria
- Scenario tests:
  - a signed-in user contacting 5 listings → 1 customer, 1 requirement (same purpose), 5 shortlist rows, 5 inquiries;
  - contact + find-me within seconds → 1 customer, 2 requirements (find-me is explicit);
  - guest dial tap → open inquiry, no customer.
- The old `create_contact_attempt` call shape still returns channels.

As implemented, all four are in `__tests__/inquiries.db.test.ts`, which runs the
RPCs over a raw `pg` session (so `auth.uid()` resolves — through Prisma they
would silently exercise only the guest branch) and the staff functions through
Prisma. 24 cases, green on the replica, and a mutation that reduced
`create_inquiry` to a bare insert turned **6** of them red.

---

## Phase 2.4: Intake operations

**Status:** DONE 2026-10-03. Migration `20261003120000_workflow_intake_ops`
(`_normalize_requirement_criteria` new, `_create_requirement` rewritten onto it,
`_update_requirement_criteria` new, `AuditAction.requirement_updated`,
`system_configuration.intake_sla_minutes`);
`packages/api/src/domain/requirements.ts`, `domain/intake-queues.ts`,
`actions/requirements.ts`, `actions/intake.ts`;
`__tests__/requirements.test.ts` (21), `__tests__/intake-sla.test.ts` (10) and
`__tests__/requirements.db.test.ts` (24). The six deviations and the two matrix
readings this phase had to settle are in `runbook.md` §Phase 2.4 and in each
module header.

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

### Deviations (recorded while implementing 2.4)

The full list of six is in the migration header and `runbook.md` §Phase 2.4.
The three that change what a later phase has to do:

1. **`qualifyRequirement` is TWO transactions, not one.** §2.4 says "no advisor
   available → raises `no_advisor_available`. The requirement stays
   `qualifying` and is flagged in the inbox" — and one transaction cannot do
   that, because a raise rolls its own `new → qualifying` move back and
   `getIntakeDashboard`'s no-advisor count could then never be non-zero. The
   first commit is criteria + `qualifying` + `qualified_at`/`qualified_by_id`;
   the second is the advisor + `→ active`. `status = 'qualifying' AND
   qualified_at IS NOT NULL AND current_advisor_id IS NULL` is the flag
   (`isAwaitingAdvisor`), and it is distinguishable from "someone clicked
   start". **Stage 3.2's inbox should surface it as its own filter.**
2. **`system_configuration.intake_sla_minutes` is new, defaulting to 1440.**
   §2.4 orders the inbox by "requirement age vs `system_configuration` intake
   SLA minutes" and no such column existed. 1440 = 24h = `REQUEST_AGING_HOURS`,
   so nothing an operator sees changes at the default. **Stage 3.2's settings
   form must carry it**, and `updateSystemConfig`'s append-only copy list
   already does (a column left out of that list silently resets on the next
   edit).
3. **Three SQL functions, where §2.4 names none.** Phase 2.3 deviation 3 put
   criteria coercion inside `_create_requirement` so the paths "cannot drift",
   and a patch path had nothing to wrap. The rules are extracted into
   `_normalize_requirement_criteria`; `_create_requirement` is rewritten onto
   it and `_update_requirement_criteria` is new. A patch is normalized as a
   **whole** (merged over the row first), which is the only way the band swap
   can work when only one end of a band is sent.

Two matrix readings this phase had to settle, both recorded because a later
phase will meet them again:

- **An advisor creating a requirement is not `requirement.assign`.** That row
  denies the advisor column outright, while `requirement.create`'s advisor cell
  reads "own customer; **becomes theirs**". The ownership is part of the create
  grant. Asking the assign row denies the one case §2.4 names — observed red
  before the fix.
- **`requirement.cancel`'s customer cell is "own, close reason
  `customer_cancelled`"**, and the restriction is enforced by re-asking the
  matrix with the self cell removed, not by guessing from the role — so a city
  admin who happens to be the customer still closes for any reason. Same
  posture as `showing.cancel`'s executor restriction in 2.6.

### Removal

**Done in this phase**: nothing, and the list below says why for each.
`RequirementCloseReason` labels, hints and `validateClosure` now live in
`domain/requirements.ts`; `getIntakeSlaState` now carries
`call-center-sla.ts`'s mechanisms 2 and 3 and drops mechanism 5 (the Lead SLA)
rather than re-homing it. Both replacements exist; the originals keep their
callers until Stage 3.2 replaces the screens.

**Deferred**, for the reason 2.1–2.3 recorded — each still has live call sites
in a module this phase does not touch, so deleting it now breaks the build with
no replacement caller, and Stage 2 ships as one coordinated deploy with Stage 3.

| §2.4 names | Live callers | Removed by |
|---|---|---|
| `contact-attempts.ts#getLeadForQualification / qualifyLead / amendLeadQualification` | `admin/call-center/lead/[leadId]/page.tsx`, `admin/advisor/cases/[leadId]/page.tsx`, `LeadQualification.tsx` | Stage 3.2 / 3.4 |
| `…#getCandidateAdvisorsForLead / reassignLeadAdvisor` | `AdvisorReassignPanel.tsx` | Stage 3.4 |
| `leads.ts#getLeads / getLeadDetail` | `admin/leads/[leadId]/page.tsx`, `admin/advisor/cases/page.tsx` | Stage 3.3 |
| `leads.ts#getSystemConfig / updateSystemConfig` → `system-config.ts` | the settings screens; moving the file now would be a rename with no behavioural change, and it has to carry `intake_sla_minutes` either way | Stage 3.2 |
| `lead-closure.ts` | 5 portal components (`CloseCasePanel`, `CustomerCaseView`, `CustomerHistoryPanel`, `AvailabilityStep`, `LeadDetail`) + `availability.ts` + `contact-attempts.ts` | Stage 3.2 / 3.4 |
| `availability.ts` | `property-requests.ts#closeLead`, the `index.ts` barrel | 2.5 / Stage 3.4 |
| `call-center-inbox.ts` | the `index.ts` barrel, `admin/call-center/page.tsx`, `UnifiedInboxQueue.tsx`. **`getIntakeInbox` is its replacement and exists now** — §2.3 called this module "the hidden blocker", and it is unblocked in the sense that matters: the two queue functions it imports relatively have a successor | Stage 3.2 |
| `call-center-hub.ts`, `call-center-dashboard.ts`, `call-center-tasks.ts` | the barrel + the hub/dashboard pages | Stage 3.2 |
| `call-center-sla.ts` | `offers.ts`, `reports.ts`, `advisor-dashboard.ts`, `advisor-availability.ts` and the four modules above still use its OTHER four mechanisms | Stage 3.2 |
| `property-requests.ts` (entire) | `call-center-inbox.ts`, the barrel, 2 pages + 4 components | Stage 3.2 |
| `customer-identity.ts#resolveCarriedQualification` | `property-requests.ts` | Stage 3.2 |

Tests deleted: **none yet**, for the same reason — every one of
`lead-close-paths.test.ts`, `lead-closure.test.ts`, `property-requests.test.ts`
and `call-center-sla.test.ts` covers a module that still ships.
`advisor-case-access.test.ts` covers `getLeadForQualification`, which is still
live. `requirement-criteria.test.ts` was already the 2.3 rename. The two new
suites are additions, not replacements, until their subjects go.

### Acceptance criteria
- Two agents qualifying the same requirement concurrently: one succeeds; the other gets `assignment_conflict` or `illegal_transition`.
- `qualifyRequirement` without a customer name → `customer_name_required`.

Both are in `__tests__/requirements.db.test.ts`, named `ACCEPTANCE:`. 24 cases,
green on the replica; a mutation stripping `_normalize_requirement_criteria`
down to a pass-through turned 2 of them red, and one removing the
same-customer check in `mergeRequirements` turned 1 red.

---

## Phase 2.5: Advisor operations (assignment, shortlist, activities, follow-ups)

**Status:** DONE 2026-10-03. Migration `20261003130000_workflow_advisor_ops`
(`_requirement_advisor_candidates` new; `resolve_requirement_advisor` rewritten
onto it);
`packages/api/src/domain/{assignment,activities,follow-ups,shortlist,listing-availability,advisor-queues}.ts`,
`actions/advisor.ts`, and the `role-assignment.ts#setAssignment` hook;
`__tests__/follow-ups.test.ts` (10), `advisor-queues.test.ts` (12),
`shortlist.test.ts` (13) and `advisor-ops.db.test.ts` (32). Deviations and the
deferred removals are at the end of this section and in `runbook.md` §Phase 2.5.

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

### Deviations (recorded while implementing 2.5)

1. **One SQL function, where §2.5 names none.** `listCandidateAdvisors` must offer
   "the same tiers as the resolver, including the platform tier", and the only way
   two queries cannot drift is for there to be one. `_requirement_advisor_candidates`
   is the tier definition; `resolve_requirement_advisor` is rewritten onto it (same
   signature, so Phase 1.7's grants survive) and the picker renders it. Same move
   as 2.4's `_normalize_requirement_criteria`.
2. **`getMatchingListings` does not reuse `public/search.ts#buildWhere`.** It takes
   one sub-city where a brief has a primary plus `requirement_areas`, treats
   `bedrooms` as an exact match below 4 where the criterion is a *minimum*
   (`bedrooms_min`), and imports `server-only` / `next/cache`. `shortlist.ts#buildMatchWhere`
   is pure and pinned by tests; only the visibility triple is shared in spirit.
3. **Availability is authorized as `lister_task.resolve`.** §2.1 has no availability
   row; this is the nearest (intake in scope, the owning advisor on their
   requirement). With no `requirementId` an advisor has no scope, which is the
   intent: an advisor must say which brief the call is for.
4. **`reportListingUnavailable` moves the listing only.** §2.9 owns the
   listing-unavailable cascade (shortlist → `unavailable`, offers rejected, showings
   cancelled, advisors notified), and it must run from the listing lifecycle so every
   closing path cascades identically. Until 2.9 lands the shortlist keeps showing the
   listing; `getShortlist` returns `listingStatus` so the screen can say so.
   `logListerCall` with no requirement writes no activity (`activities.customer_id`
   is NOT NULL) and records the dial on the chase alone.
5. **`lister-verification-core.ts` gains an optional `requirementId`** on
   `createListerVerificationTask`, so a chase can name the requirement it serves
   (`lead_id` is gone at 5.3). Callers that pass `leadId` are unchanged.
6. **`handleAdvisorAssignmentChange` runs inside `setAssignment`'s transaction**
   (timeout raised to 30s: one SQL round trip per live requirement). `new` /
   `qualifying` briefs with nobody to take them are *stranded*: `new → paused` is not
   a legal edge, so they stay with the revoked advisor and appear in
   `listRequirementsNeedingReassignment`.
7. **Two defects found and fixed on the way.** `isFollowUpReason` used `in` and
   accepted `'toString'` / `'__proto__'`; and `logActivity` reported a *malformed*
   disposition as `note_required` instead of `invalid_input`.

### Removal

**Done in this phase**: nothing, for the reason 2.1–2.4 recorded: each module below
still has live call sites that Stage 3 replaces, and Stage 2 ships as one deploy
with Stage 3. Every replacement now exists.

| §2.5 names | Replacement | Live callers | Removed by |
|---|---|---|---|
| `availability.ts` (entire) | `shortlist.ts` + `listing-availability.ts` | `property-requests.ts#closeLead`, the `index.ts` barrel, `AvailabilityStep` | Stage 3.4 |
| `advisor-ownership.ts` (`resolveOwningAdvisorId`, `listCandidateAdvisors`, `ensureCaseAccess`) | `assignment.ts` + the matrix | `contact-attempts.ts`, `property-requests.ts`, `role-assignment.ts#reassignAdvisorWorkload`, `advisor-case-access.test.ts` | Stage 3.4 |
| `advisor-availability.ts`, `advisor-dashboard.ts` | `advisor-queues.ts` | the advisor dashboard and availability pages | Stage 3.3 |
| `callbacks.ts`, `callback-reason.ts` | `follow-ups.ts` | the call-center and advisor follow-up screens, `callback-reason.test.ts` | Stage 3.2 / 3.3 |
| `call-center-interactions.ts` | `getActivityTimeline` | the case timeline | Stage 3.4 |
| `offers.ts#getOfferAdvisorActions / recordAdvisorAction` | `logActivity` + `nudgePropertySide` | the offer thread | 2.7 |

`callback-reason.test.ts` becomes `follow-ups.test.ts` and `advisor-workload.test.ts`
becomes `resolver.db.test.ts` when their subjects go; the new suites are additions
until then. `advisor-queues.ts` does not read offers through `getAdvisorOfferQueue`:
offer state comes from `offers.status_v2` / `ghost_at`, and the offer advisor read
model is the requirement's `current_advisor_id`, which is what 2.7 rewrites onto.

---

## Phase 2.6: Showings

**Status:** DONE 2026-10-03. Migration `20261003140000_workflow_showings`;
`packages/api/src/domain/showings.ts` and `actions/showings.ts`; the execution,
calendar and reschedule actions in `subcity-field.ts` rerouted onto the domain;
dated mirrors `partner-app/db/2026-10-03-showing-executor-assignment.sql` and
`marketplace-app/db/2026-10-03-showings-customer.sql`; `__tests__/showings.test.ts`
(38) and `showings.db.test.ts` (34). Deviations, the removals this phase did and
did not make, and the open items are recorded below and in `runbook.md` §Phase 2.6.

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

### Deviations (recorded while implementing 2.6)

1. **Two SQL core functions, where §2.6 names none.** `_cancel_showing(showing, reason,
   actor, note)` and `_reschedule_showing(showing, start, actor)`, both `service_role`
   only. Cancellation is reached from four places (the customer's `cancel_showing`, a
   staff cancel, the `owner_cancelled` outcome of `complete_broker_showing`, and a
   bypass flag) and a slot move from two (the executor's `reschedule_broker_showing` and
   the booker's portal action). Without one function each, the legacy `status`, the slot,
   the audit row and the notifications would have been written four and two different
   ways. Same move as 2.4's `_normalize_requirement_criteria` and 2.5's
   `_requirement_advisor_candidates`.
2. **`_require_scheduler` is not dropped here.** §2.6's table says "deleted at the end of
   Stage 2" and also that agreement RPCs move off it in 2.8; they still call it, so it
   goes with 2.8 (`showings.db.test.ts` pins that it still exists). `_can_reschedule` and
   `request_showing` **are** dropped. `request_showing` stays in
   `apps/api/src/rpc/http-map.ts` (and `marketplace-app/src/services/api/showings-repo.ts`)
   until Phase 2.10 / Stage 4.1, as 2.3 did for `submit_lead`'s siblings: until then the
   route answers "function does not exist", and no shipped screen offers it for a managed
   listing.
3. **Booking is Prisma, not SQL.** It creates the row (an INSERT, which the transition
   guard does not govern), mints the OTP, and needs the slot, shortlist upsert and
   audit row in one transaction; it is portal-only after D2, so there is no mobile
   caller that needs it as an RPC. Everything that *transitions* a showing is SQL.
4. **The geofence is the version in `partner-app/db/2026-07-16-showing-geofence-noshow.sql`,
   not the one in `infra/postgres/extracted/functions.sql`.** The extracted
   `start_broker_showing` has no geofence at all, while the dated file (and
   `subcity-field.ts`, and `is_suspicious_location`) does. §2.6 says "logic unchanged",
   so the rewrite keeps the ~300 m check **and** the tenant "your representative has
   arrived" notice from the extracted version. **Confirm which one production runs
   before deploying** (`infra/scripts/extract-live-sql.sh` against the live database).
5. **`get_broker_showing` withholds the customer's phone until the OTP is verified** and
   returns the first name as `tenant_name`, as §2.6 asks. The old function always
   returned the phone. `partner-app/src/app/showing/[id].tsx` must tolerate a null
   `tenant_phone` before verification: Stage 4.2.
6. **`list_broker_slots` / `block_broker_slot` / `unblock_broker_slot` change only their
   gate** (`_require_broker`). `list_broker_slots` still derives the tenant's name and
   phone from the legacy lead join; Stage 4.2 / 5.3 own that.
7. **The post-completion "send your offer" prompt is gone**, with
   `showings.ts#completeShowing` and its `promptPostShowingOfferIfMissing` (a managed
   showing that completed with no offer on the lead pushed + SMSed the tenant). It read
   `leads`, and the advisor now drafts the offer (Phase 2.7), so the replacement belongs
   to 2.7's `offer.draft`, not here.
8. **The reschedule SMS is kept; the cancel SMS is not added.** `bookShowing` and
   `rescheduleShowing` return the SMS to send and the action dispatches it post-commit
   (`domain/` cannot import `notifications.ts`). Cancel sends in-app notifications only,
   as it always did. `_reschedule_showing` / `_cancel_showing` write the in-app rows.
9. **`getMyCalendar` is not a new function.** `getFieldSchedule` already answers it for
   self and oversight; its guard now admits advisors, `getScheduleReps` lists advisors
   (a City Admin sees their city's, a SubCity Admin their sub-city's) and `canOversee`
   follows. `/admin/schedule` and its sidebar entry admit `advisor`.
10. **Portal D2 removal went further than §2.6 says.** Deleting
    `public/showings.ts#requestShowing/getShowingEligibility` left
    `schedule-viewing-sheet.tsx` and the two "Schedule viewing" buttons in
    `listing-contact.tsx` importing nothing, so both are gone too (Stage 3.5 listed
    them). `getTenantShowings` is keyed by the customer and gains `status_v2`,
    `cancel_reason`, `advisor` and `executor_name`; its `cancelShowing` calls the SQL RPC.

### Removal — what 2.6 removed and what it left

**Removed in this phase**

| Item | Replacement |
|---|---|
| `showings.ts#dispatchShowing`, `confirmShowing`, `scheduleShowing`, `assignShowingToAdmin`, `verifyShowingCode`, `completeShowing` (+ the offer prompt), `SHOWING_WRITE_ROLES`, the "advisor may not key the OTP" comment | `domain/showings.ts` + the matrix |
| `subcity-field.ts#loadOwnedShowing` (and its `super_admin` branch), the geofence helpers, `CALENDAR_ROLES` | the SQL executor functions; `can('calendar.manage_own')` |
| `startFieldShowing` / `verifyFieldShowingCode` / `completeFieldShowing` / `rescheduleFieldShowing` / `blockScheduleSlot` / `unblockScheduleSlot` **bodies** | same names, thin wrappers over the domain (the screens still call them) |
| `assignment.ts#resolveShowingAssignee` | explicit choice from `getExecutorCandidates` |
| `public/showings.ts#requestShowing`, `getShowingEligibility`; `schedule-viewing-sheet.tsx` | none (D2) |
| SQL `request_showing`, `_can_reschedule` | none |

`resolveDealCloser` is now a wrapper over `_designated_closer`. `resolveAssignmentChain`
**stays**, as §2.6 says, with its parity test.

**Left, with the reason** (each still has a live caller that Stage 3 replaces)

| §2.6 names | Replacement | Live callers | Removed by |
|---|---|---|---|
| `scheduling.ts` (entire, incl. `ensureCallCenter`) | `domain/showings.ts` | `ScheduleStep.tsx`, `SchedulingView.tsx` (the lead-based call-center flow) | Stage 3.2 |
| `showings.ts#getShowings`, `getShowingDetail`, `getCompletedShowings`, `getSubcityAdminsForCity`, `SHOWINGS_ROLES`; `cancelShowing` / `flagBypass` (kept as legacy-signature wrappers) | `getShowings(actor)` etc. | `/admin/showings/*`, `ShowingDetail`, `ShowingsManager`, the deal-close page | Stage 3.4 |
| `subcity-field.ts#requirePortalActor` | — | the application / listing review reads in the same file, which are not showing code and have no matrix row | with those screens |
| `subcity-field.ts#getFieldSchedule`, `getFieldShowing`, `rescheduleFieldShowing` and friends | `getMyShowingsToConduct`, `getShowingDetail` | `/admin/schedule/*` | Stage 3.3 |

### Open items for later phases

- Phase 2.7: the post-showing offer prompt (deviation 7) — **resolved in 2.7, deviation 15:
  there is no customer-facing prompt any more; the advisor drafts.** Phase 2.9: the
  listing-unavailable cascade must cancel showings through `_cancel_showing(…,
  'listing_unavailable', …)`; the requirement-closed cascade through `'requirement_closed'`.
- Stage 4.2 (partner-app): `tenant_phone` is null before the OTP; `not_executor`,
  `already_started`, `showing_not_cancellable` need copy-map entries.
- Stage 4.1 (marketplace-app): remove `request_showing` from `showings-repo.ts`.

---

## Phase 2.7: Offers and negotiation

**Status:** DONE 2026-10-03. Migration `20261003150000_workflow_offers`;
`packages/api/src/domain/offers.ts` and `actions/offers.ts`; the offer-expiry cron
rewritten; `offers.ts` / `ghost-offers.ts` reduced to legacy-shaped reads plus thin
wrappers; dated mirrors `marketplace-app/db/2026-10-03-offers.sql` and
`partner-app/db/2026-10-03-offers.sql`; `__tests__/offers.test.ts` (31) and
`offers.db.test.ts` (23). Deviations, the removals this phase did and did not make,
and the open items are recorded below and in `runbook.md` §Phase 2.7.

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

### Deviations (recorded while implementing 2.7)

1. **Six SQL helpers, where §2.7 names none.** `_apply_offer_response` is the one
   accept / counter / decline implementation: `respond_offer` and
   `respond_offer_on_behalf` were two near-identical 100-line bodies held together by a
   "PARITY CONTRACT" comment, and are now two authorizers over one function (same move
   as 2.4's `_normalize_requirement_criteria`, 2.5's `_requirement_advisor_candidates`
   and 2.6's `_cancel_showing`). The rest are the small pieces that would otherwise be
   copied three times: `_offer_party` (which side of an offer a profile is on),
   `_check_offer_terms` (amount / occupants / dates), `_notify_offer_advisor`,
   `_offer_requirement_ready` (resolve + assign an advisor, `new → active`) and
   `_offer_legacy_status`. All `service_role` only.
2. **The legacy `offers.status` is derived by a trigger, not kept in step by hand.**
   `trg_offer_legacy_status` (BEFORE INSERT OR UPDATE) sets `status` from
   `status_v2 + ghost_at + close_reason` whenever `status_v2` is set: the inverse of
   the Phase 1.5 table, with `draft → awaiting_tenant` (the customer's move) and a
   ghost read as `ghost` for as long as `ghost_at` is set. Skipped while
   `gezalink.backfill = 'on'`. **Consequence to know about:** a writer that sets only
   the legacy column on a row that has a `status_v2` is silently overridden. Every
   such writer in this phase is rewritten (`ghost-offers.ts`, the cron);
   `agreements.ts` and `cron/reserve-expiry.ts` only write `backup_queued_at` and
   *read* the legacy column, so they keep working until 2.8 / 2.9 move them to v2.
3. **Reads and `respond_offer` identify the customer by `_offer_party`, not
   `_actor_customer()`.** `_actor_customer()` is strict and links a profile as a side
   effect, and a read RPC must not create anything. `_offer_party` matches
   `customers.profile_id` (or the legacy `tenant_id`). `submit_offer` is the other
   direction: it uses `_find_or_create_customer`, as `create_inquiry` does, because the
   first offer a person makes may be their first contact with us.
4. **`customer_not_registered` exists, against §2.7's "no `tenant_not_registered`".**
   Offers are keyed by customer, but `offers.tenant_id` is still `NOT NULL` until
   Stage 5.3, so `draft_offer` and `submit_offer_on_behalf` refuse a customer who has
   no account. Relaxing the column now would ripple through ~40 `offer.tenant` reads
   for a case (a phone-only customer with an offer) the old flow refused too.
5. **`draft_offer` takes `(requirement, listing, terms…)`;** §2.7 elides its arguments.
   It is `authenticated`-callable (the portal runs it through `callRpcAs`) and not in
   `http-map.ts`, like `submit_offer_on_behalf`. `confirm_offer_draft` raises the one
   code `offer_draft_not_found` for a missing, foreign or already-confirmed draft, so
   nothing leaks about an offer that is not yours.
6. **`super_admin` may answer for the customer in SQL (as §2.7 says) but not through
   the portal:** the matrix's `offer.customer_side_respond` has `NO` for it, and
   `respondOnBehalf` asks the matrix first. The SQL is the wider of the two on
   purpose; the matrix is the portal's policy.
7. **Owner-direct (below-threshold) offers now get a requirement and an advisor too.**
   §2.7 says so without an exception, and `submit_offer` follows it: the old
   `if v_high_value then resolve_offer_advisor` is gone. **Confirm this is intended
   before deploying**: it is a behaviour change for the listings the old flow kept
   advisor-free.
8. **A requirement attached under D5 can predate the listing's purpose** (`purpose IS
   NULL` until qualified) and `active` needs one, so `submit_offer` sets it from the
   offer's listing first. Without that, a customer with an unqualified brief could not
   send an offer.
9. **The cron's "idle TTL" has a definition §2.7 lacks.** A live `submitted` /
   `countered` offer the ghost ladder never reaches — a *backup-queued* one (§6, SLA
   suspended) — that nothing has touched for `OFFER_TTL_DAYS = 30` becomes
   `expired('ttl_elapsed')`. Everything else goes through ghost and exits as
   `ghost_exit`. The 30 is a constant, not a `system_configuration` column (2.9 adds
   those for requirements).
10. **A ghost exit flags the listing for re-verification only when the *property side*
    was silent.** The old code flagged it regardless, so a customer who stopped
    answering marked a healthy listing as stale. Exit, notification and audit now live
    in `exitGhostOffer`, which the cron's five-day backstop and the third logged dial
    both call, so the two cannot drift.
11. **A ghost call attempt now also lands on the narrative** (`owner_outreach` when
    the property side was rung, `call` when the customer was), in the same transaction.
    The attempt *count* is still derived from the `ghost_call_attempt` rows alone.
12. **`findGhostIdentityMatches` searches inquiries, not leads.** `kind: 'lead'` becomes
    `'inquiry'`, and the name / contact match is against the customer and its
    contacts (last nine digits, because stored contacts are normalized and typed ones
    are not).
13. **`respond_offer_on_behalf` keeps `not_your_offer`** for an advisor who is not the
    requirement's current advisor (the code the clients already map), and adds
    `forbidden` for every other refused actor. The advisor-for-owner refusal is checked
    first and is `advisor_cannot_act_for_property_side` whoever the advisor is.
14. **The offer loader moved.** `offerFacts` / `offerScopeOf` / `assertCanReadOffer`
    and the live / turn predicates sat in `domain/activities.ts` with a note asking
    2.7 to re-home them; they are in `domain/offers.ts` now and `activities.ts`
    imports them.

15. **The post-showing "send your offer" prompt (2.6 deviation 7) is not re-created.** The
    old one pushed and texted the tenant after a managed showing completed with no offer.
    The target model has the *advisor* act: `complete_broker_showing` already tells the
    requirement's current advisor the outcome, `draftOffer` is their next step, and the
    customer is prompted exactly once, when the draft exists (`offer_draft_ready`,
    "review it and confirm"). A second prompt to the customer before any draft would
    invite the self-serve offer the advisor flow exists to guide.

### Removal — what 2.7 removed and what it left

**Removed or rewritten in this phase**

| Item | Replacement |
|---|---|
| `offers.ts#respondToOfferOnBehalf` / `submitOfferOnBehalf` bodies (identity resolution, `_require_call_center_agent`, the lead argument) | `domain/offers.ts#respondOnBehalf` / `submitOnBehalf`; the exports stay as legacy-signature wrappers (the lead is mapped through `legacy_record_map`) |
| `offers.ts#recordAdvisorAction` / `getOfferAdvisorActions` bodies; every `OfferAdvisorAction` write | `logActivity` / `nudgePropertySide` / `getActivityTimeline` (2.5); the exports stay as wrappers |
| `ghost-offers.ts#logGhostCallAttempt` / `resolveGhostOffPlatform` / `findGhostIdentityMatches` bodies (direct `offers.status` writes) | `domain/offers.ts`; wrappers stay |
| `getAdvisorOfferQueue` / `getAdvisorOfferDetail` scoping by `assigned_advisor_id` | scoped by the requirement's current advisor (`assigned_advisor_id` only for a row with no requirement) |
| the offer-expiry cron's status writes | `ghost_at` + `_transition_offer` through `exitGhostOffer` |
| SQL `submit_offer_on_behalf(p_lead_id …)` | the `(p_requirement_id, p_listing_id …)` signature |
| legacy `call_center_agent` admission in every offer RPC | `_require_staff(['advisor','super_admin'])` / the explicit role + scope checks in `respond_offer_on_behalf` |

**Left, with the reason**

| §2.7 names | Replacement | Live callers | Removed by |
|---|---|---|---|
| `offers.ts` (the file), `ghost-offers.ts` | `domain/offers.ts` | `/admin/call-center/offers`, `/admin/call-center/ghost`, `/admin/advisor/offers/[offerId]`, the listing page, `OfferAdvisorActions`, `OfferOutreachPanel`, `OfferOnBehalfPanel`, `GhostQueuePanel`, `UnifiedInboxQueue`, the call-center hub / inbox / dashboard and `advisor-dashboard.ts` | Stage 3.2 / 3.3 / 3.5 |
| `_attach_or_create_offer_lead`, `resolve_offer_advisor` | none | none (uncalled now) | 5.3, as §2.7 says |
| `OfferAdvisorAction` / `offer_advisor_actions` | `activities` | the history merge in `getAdvisorOfferDetail` | 5.3 |
| the direct `listings.status` write in `resolveGhostOffPlatform` | the listing-unavailable cascade | — | 2.9 |

### Open items for later phases

- **Phase 2.8:** `agreements.ts` and `transactions.ts` still read the legacy `offers.status`
  (`'accepted'`) and write `backup_queued_at`. Both keep working because the trigger keeps
  the column honest; move them to `status_v2`.
- **Phase 2.9:** `cron/reserve-expiry.ts` likewise; the listing-unavailable cascade must
  reject open offers through `_transition_offer(→rejected, 'listing_unavailable')`;
  `notification-link.ts` and the realtime topic for the new templates (`offer_draft_ready`,
  `offer_submitted_on_behalf`, `offer_confirmed`, `offer_ghosted_advisor`,
  `offer_ghost_expired_advisor`, `offer_*_advisor`).
- **Phase 2.10:** add `confirm_offer_draft` to `http-map.ts` (it is in §2.10's list);
  never `draft_offer` / `submit_offer_on_behalf` / `respond_offer_on_behalf`. New codes for
  the Stage 4 copy maps: `offer_draft_not_found`, `offer_not_ghost`, `customer_not_registered`,
  `advisor_cannot_act_for_property_side`, `not_your_offer` (plus the existing
  `not_your_turn`, `offer_closed`, `offer_exists`, `consent_required`).
- **Before deploying:** apply the migration, then run the Phase 1.8 backfill immediately — the
  new RPCs act on `status_v2`, and an offer the backfill has not reached has none (it reads
  as `offer_closed`).

---

## Phase 2.8: Deals and the finance boundary

**Status:** DONE 2026-10-03. Migration `20261003160000_workflow_deals`;
`packages/api/src/domain/deals.ts` (the TS half of D10 and `fulfillRequirementForDeal`);
`transactions.ts#closeListingDeal` keyed by offer; `agreements.ts` reduced to thin
`callRpcAs` actions; `agreement-codes.ts` (custodian eligibility, `bound` count);
`finance.ts` (fulfills the requirement inside `verifyDeal`'s transaction);
`advisor-deals.ts` re-scoped through offer → requirement; dated mirrors
`partner-app/db/2026-10-03-deals.sql` and `marketplace-app/db/2026-10-03-deals-customer.sql`;
`__tests__/deals.test.ts` (12) and `deals.db.test.ts` (13). Deviations and the open items are
recorded at the end of this phase and in `runbook.md` §Phase 2.8.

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

### Deviations (recorded while implementing 2.8)

1. **`code_not_bound` is reserved, not raised.** While the 3-arg `register_agreement_photo`
   overload exists an agreement can reach `photo_uploaded` with no bound code, and the spec's
   own compat sentence says the close binds it. So `close_broker_deal_v2` and
   `validateAndConsumeAgreementCode` bind-and-consume in one step for the form's custodian
   (`wrong_owner` otherwise), and Phase 5.3, which removes the overload, turns that branch into
   `code_not_bound`. The code stays in the Stage 4 copy-map list.
2. **The entered serial is validated before it is compared with the bound code.** Reusing a
   consumed code must read `code_already_consumed` (the acceptance criterion), which it could
   not if `code_mismatch` came first: a consumed code is, by construction, not the bound one.
   Order: `unknown_code` → `code_voided` → `code_already_consumed` → `code_mismatch`.
3. **One photo implementation.** `_register_agreement_photo(agreement, path, hash, serial)`
   holds the body; the 4-arg and 3-arg public functions are one-line callers (the 3-arg passes
   a NULL serial). Same move as 2.6's `_cancel_showing` and 2.7's `_apply_offer_response`.
4. **`_resolve_lead_offer(lead, listing)` is the only lead-to-offer bridge**, and it serves both
   `close_broker_deal` and a legacy `lead_id` in a `save_agreement_draft` payload. It reads
   `legacy_record_map`, so a lead the Phase 1.8 backfill has not reached is `not_found`.
5. **`close_broker_deal`'s wrapper translates two codes back** (`deal_exists` →
   `duplicate_application`, `agreement_not_ready` → `no_agreement_for_actor`) because the
   installed partner build's copy map knows the old names. v2 paths raise the new ones.
6. **`confirm_closing_amount` falls back to `offers.tenant_id`** when the offer's customer has
   no `profile_id`, so a deal closed before the backfill linked the customer still confirms.
7. **`ck_deal_offer_required` is `NOT VALID`** with the deploy timestamp literal, as the spec
   says; the literal is `2026-10-03 16:00:00+00` and must be moved to the real deploy time
   before the migration is applied to production.
8. **AG3 is closed through the portal path.** `close_broker_deal_v2` is the Premium Broker's
   mobile entry and is `forbidden` for everyone else (D4), so the City Admin fallback closes
   through `closeListingDeal` → `validateAndConsumeAgreementCode`. `deals.test.ts` proves that
   function accepts any closer for a bound code; `deals.db.test.ts` proves the cascade names the
   City Admin and the code is bound to the advisor's agreement.

### Open items for later phases

- **Phase 2.9:** the requirement terminal cascade is already in `_transition_requirement`
  (Phase 1.7); 2.9 adds its tests per row and the listing-unavailable cascade.
- **Phase 2.10:** add `close_broker_deal_v2` and the 4-arg `register_agreement_photo` to
  `http-map.ts`; `_require_scheduler` is gone from the live catalog, so drop it from the
  registry test's excluded list and from the `http-map.ts` header comment.
- **Stage 3.5:** `/admin/listings/[id]/close` is already an accepted-offers picker
  (`?offerId=`); its final design is Stage 3.5's.
- **Before deploying:** apply the migration, then run the Phase 1.8 backfill; the agreement
  and deal RPCs read `offers.status_v2`.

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

### Deviations (recorded while implementing 2.9)

1. **The listing-unavailable cascade is a trigger, not a call in `listings.ts`.** `listings.status`
   is written by TS actions, two crons, SECURITY DEFINER RPCs and availability reports; an
   `AFTER UPDATE OF status` trigger (`trg_listing_unavailable_cascade` -> `_listing_unavailable_cascade`)
   is the one place true for all of them, including `resolveGhostOffPlatform`'s direct write. It
   fires on the edge into the set only, and is skipped while `gezalink.backfill = 'on'`.
2. **Only open offers are rejected** (draft/submitted/countered). An accepted offer is closed by deal
   close or fall-through; an in-progress showing is left to finish.
3. **`new`/`qualifying` -> `expired` did not exist in Stage 1.6's transition table**, so the
   abandoned-intake rule was unreachable. The migration adds both edges to `workflow_transitions`;
   stage-1.md's table, `transition-guards.db.test.ts` and `sql-core.db.test.ts` were updated.
4. **Intake abandonment needs `created_at` AND `last_activity_at` past `intake_abandon_days`**, so a
   brief someone touched yesterday is not "abandoned" for being opened 15 days ago.
5. **The requirement cascade needed no SQL** (1.7 shipped it); 2.9 adds `lifecycle-cascades.db.test.ts`
   (29 tests: every row for cancelled *and* expired, fulfilled, both blockers, the listing cascade for
   all six statuses, expiry, grants). The one 2.5 assertion that pinned the shortlist row as `suggested`
   "until 2.9" now expects `unavailable`.
6. **`requirement-expiry` is lock 2013** (registry comment in `routes/internal/index.ts`; 2005, the old
   `sla-breach`, is retired, not reused). It runs hourly, through `_expire_stale_requirements`, each row
   in its own sub-transaction. `requirement_expiry_days` / `intake_abandon_days` are carried forward in
   `leads.ts#updateSystemConfig` (the table is append-only; a column left out resets on the next edit).
7. **Realtime:** the `leads:` trigger is dropped, not kept beside the new one; `requirements:<advisor id>`
   fires on insert and on `current_advisor_id`/`status` changes, and tells the previous advisor on
   reassignment. `LeadsTable` listens on the new topic until Stage 3 replaces it.
8. **Notifications:** `lead_assigned`/`sla_breach_alert` removed from the TS registry; the six requirement
   templates added. The SQL writers already insert `requirement_assigned`, `offer_draft_ready` etc. straight
   into `in_app_notifications`; the cascade/cron add `listing_unavailable_advisor` and `requirement_expired`.
   `requirement_expiring` (a pre-expiry warning) was registered with no sender; it is now sent by
   `_warn_expiring_requirements` (migration `20261003190000_workflow_requirement_expiring`, called
   from the `requirement-expiry` cron). The "warned" marker is the notification itself: one notice
   per stretch of inactivity (no `requirement_expiring` row newer than `last_activity_at`), so no
   column was needed. Window: the last 7 days before the cutoff (`REQUIREMENT_EXPIRY_WARN_DAYS`),
   `active`/`paused` with an advisor, not held alive by an offer or showing. Intake is not warned. `notification-link.ts` is unchanged
   (its customer-facing routes already cover offers/appointments; admin deep links resolve to `null`).
9. **`showing-reminder`** now reads `status_v2 = 'confirmed'` and notifies the executor (`assigned_rep_id`).
   `reserve-expiry` was already on v2 from 2.7/2.8.

**Before deploying:** apply `20261003170000_workflow_cascades`; deploy `apps/scheduler` with the new job
table in the same release (the old job names are gone from `apps/api`).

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

### Deviations (recorded while implementing 2.10)

1. **The extraction came from the replica, functions only, not from `extract-live-sql.sh`.** The
   script targets whatever `DIRECT_URL` points at (production by default) and the Stage 2
   migrations are not applied there. Run against the replica it also rewrites `live-schema.sql`,
   `extensions.txt` and the grants (the replica is a restore, not a mirror) and aborts on `cron.job`.
   So only the two function queries were re-run, with the owner normalised to the committed
   `postgres`. Per-function comparison against the committed copy shows exactly the migration set
   (removed: `_can_reschedule`, `_require_scheduler`, `request_showing`, `submit_lead`, the old
   `submit_offer_on_behalf`; plus 29 changed and the new ones). **Re-run the full script against
   production after the Stage 2 apply**; `generate:api` should then produce no diff.
2. **Five routes added, one removed.** `create_inquiry` (`POST /listings/:id/inquiries`, **public**),
   `confirm_offer_draft` (`POST /offers/:id/confirm`), `get_my_requirements` (`GET /requirements`),
   `cancel_my_requirement` (`POST /requirements/:id/cancel`), `close_broker_deal_v2`
   (`POST /broker/offers/:id/close`). `request_showing` is removed: the generator refuses a mapped
   function that is not in the catalog, and the plan says to drop routes for deleted functions.
   88 routes now (84 - 1 + 5); 6 public. `create_contact_attempt`, `close_broker_deal` and the
   3-arg `register_agreement_photo` stay until 5.3.
3. **`p_ip` is server-supplied.** `create_inquiry`'s per-IP velocity guard counts rows by `p_ip`; a
   client that chooses it can dodge the guard or burn another address's quota. The registry gets a
   `serverBound: { p_ip: 'ip' }` field: the argument leaves the input schema (a body naming it is a
   422), `rpc-routes.ts` fills it from `req.ip` (`trustProxy` is on), and the generated client does
   not expose it. Portal callers are unaffected (`public/inquiries.ts` already passes it in-process).
4. **One route, two `register_agreement_photo` overloads.** Binding is by name, so Postgres picks the
   3-arg or 4-arg overload by which arguments arrive. The generator takes the widest overload and
   marks an argument required only if every overload has it, so `p_code_serial` is optional over HTTP.
   Its index cross-check now compares the sorted set of overloads rather than the first match.
   `registry.test.ts` re-derives this independently.
5. **`registry.test.ts` pins two explicit lists** instead of "exactly what the apps call":
   `AHEAD_OF_APPS` (the five new routes; no app calls them until Stage 4) and `DROPPED_STILL_CALLED`
   (`request_showing`; `marketplace-app/src/services/api/showings-repo.ts` still names it until 4.1,
   and the test asserts the function is not live). Both go away in Stage 4. `adopt_guest_activity`
   is still live (Stage 5.3 drops it), so it stays in the "refused although live" sample.
6. **HTTP statuses for the new error codes** (`errors.ts`): 403 `not_a_customer`, `not_executor`,
   `executor_frozen`, `executor_not_eligible`, `not_agreement_capturer`,
   `advisor_cannot_act_for_property_side`; 404 `requirement_not_found`, `offer_draft_not_found`,
   `customer_not_registered`; 409 `requirement_not_active`, `deal_exists`,
   `ambiguous_accepted_offers`, `offer_not_accepted`, `agreement_not_ready`, `code_mismatch`,
   `agreement_frozen_field`. `contact_required` and `customer_name_required` stay the default 422.
   Two codes in the plan's list are raised by no function: `code_not_bound` and (from 2.7's list)
   `offer_not_ghost`; they get no mapping and Stage 4 should not write copy for them.
   The error-contract test's "dead client keys" are now `blocked_by_admin`, `not_premium`,
   `slot_not_available` (`request_showing` was the last raiser of `not_premium`; the new
   requirement functions raise `profile_not_found`).
7. **`trg_audit_legacy_actions` is NOT enabled by a migration.** The legacy modules that write those
   actions are still in the tree (`property-requests.ts`, `contact-attempts.ts`, `callbacks.ts`,
   `availability.ts`), because the portal screens that call them are Stage 3's. Enabling it now
   would turn those into `legacy_audit_action` failures. It is a deploy step, recorded in the
   runbook, to run once the legacy writers are gone or unreachable.
8. **Two old fixtures were fixed, neither is a Stage 2 behaviour change.** `db-harness.ts` inserted
   deals with `closed_at = now()` and no offer, which `ck_deal_offer_required` (deadline literal
   2026-10-03 16:00 UTC) rejects as soon as the clock passes it; they are now dated 2026-09-01. And
   `my-requirements.db.test.ts` (written for this phase) now creates its customer with
   `_find_or_create_customer` (`_actor_customer()` links, it never creates) and gives `active`
   requirements an advisor (`ck_req_owner_when_live`).

---

## Stage 2 summary

| | |
|---|---|
| **CREATE** | `domain/*` (13 modules), `actions/*`, `public/inquiries.ts`, `system-config.ts`; SQL `create_inquiry`, `draft_offer`, `confirm_offer_draft`, `get_my_requirements`, `close_broker_deal_v2`; crons `requirement-expiry`, `inquiry-expiry` |
| **MODIFY** | SQL: `create_find_me_request`, `submit_offer`, `submit_offer_on_behalf` (signature), `respond_offer`, `respond_offer_on_behalf`, `withdraw_offer`, `report_fall_through`, `get_my_offers`, `get_offer_thread`, `owner_list_offers`, `get_public_offer_counts`, `get_my_appointments`, `cancel_showing`, `confirm_showing`, `start/verify/complete/reschedule_broker_showing` + `get_broker_showing` (now gated by `_require_showing_executor`, so advisors can execute), `notify_overdue_showings`, `save_agreement_draft`, `_mark_agreement_signed`, `register_agreement_photo` (+ code serial), `confirm_closing_amount` (agreement RPCs gated by `_require_agreement_capturer`, D10). TS: `agreements.ts` (thin actions over the SQL), `agreement-codes.ts` (custodian eligibility). TS: `transactions.ts`, `finance.ts`, `role-assignment.ts`, `listings.ts`, `notifications.ts`, `auth-server.ts`, cron files, `http-map.ts`, generated artefacts. |
| **MIGRATE** | First production backfill run (Phase 1.8 script) immediately after deploy |
| **REMOVE** | Code: `contact-attempts.ts`, `property-requests.ts`, `customer-cases.ts`, `customer-identity*.ts`, `lead-closure.ts`, `availability.ts`, `advisor-ownership.ts`, `advisor-availability.ts`, `callbacks.ts`, `callback-reason.ts`, `call-center-{hub,inbox,dashboard,sla,tasks,interactions}.ts`, `ghost-offers.ts`, `offers.ts` (rewritten), `scheduling.ts` (merged), old-pipeline parts of `showings.ts`, field completion in `subcity-field.ts`, `leads.ts` (except config), `public/{contact-attempt,find-me,leads,adoption-sync}.ts`, `public/showings.ts#requestShowing`, `cron/sla-breach.ts`, portal `/api/cron/{sla-breach,contact-attempt-expiry}`. SQL: `submit_lead`, `request_showing`, `_can_reschedule`, `_require_scheduler` (dropped now: no callers); others uncalled, dropped in 5.3. TS: `agreements.ts#applyTierTwoReserveOnTenantSigned` and the `filled_by_id = closer` coupling. Advisor showing restrictions (`ensureCallCenter`, `SHOWING_WRITE_ROLES`, `CALENDAR_ROLES`, `requirePortalActor`, `loadOwnedShowing` super_admin branch, `resolveShowingAssignee`) removed. |
