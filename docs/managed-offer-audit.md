> **SUPERSEDED (2026-10-08).** This document describes the system *before* the brokerage workflow rewrite (leads, contact attempts, call-center roles, per-listing ownership). It is kept as history and is no longer accurate.
> The current model is in [`docs/architecture/workflow.md`](architecture/workflow.md); how the rewrite was carried out is in `docs/new/implementation_plan/`.

# Managed Offer (Send Offer & Negotiation) — Audit

**Status:** Audit only — no code changed. Snapshot as of 2026-08-08 (branch `portal-audit-fixes`).

**Scope reviewed:** `packages/database/prisma` (schema + `20260801000000_offers`,
`20260802000000_offer_advisor`), `marketplace-app/db/2026-08-01-offers.sql` +
`2026-08-02-offer-advisor.sql` (the actual RPC logic — the Prisma migration only
creates empty RLS-locked tables), `packages/api/src/offers.ts`,
`marketplace-app/src/services/supabase/offers-repo.ts` + offer UI, `partner-app/`,
and `apps/portal/src/app/[locale]/admin/`.

**Key architecture note:** all offer *writes* happen in Supabase `SECURITY DEFINER`
RPCs called directly from `marketplace-app`. Prisma/`@Gezalink/api` is **read-only**
for offers. So "run inside Prisma `$transaction`" is N/A by design — atomicity must
come from the plpgsql functions, and cursor pagination / rate-limiting must live in
the RPCs or the mobile client, not the API layer.

---

## Layer 1 — DB schema / migrations / RPCs

### Core Offer Flow

**Implemented**

- Structured-only offer model, no free-text column: `Offer` (`schema.prisma:1275-1316`)
  and `offers` table (`2026-08-01-offers.sql:43-59`). Occupancy is a closed enum
  `OccupantType` (`schema.prisma:417-425`).
- All money is `Decimal(15,2)`: `initial_amount`/`current_amount`
  (`schema.prisma:1293-1294`), `offer_events.amount` (`1329`), RPC columns
  `numeric(15,2)` returned as `::text` (`get_offer_thread` `411-412`,
  `get_my_offers` `334`).
- Server-side minimum-threshold enforcement: `p_amount < v_price * 0.5 → 'offer_too_low'`
  in `submit_offer` (`2026-08-01-offers.sql:116`) and again on counter in
  `respond_offer` (`212`). Plus an upper fat-finger guard (`117`, `213`).
- Unlimited accept/decline/counter rounds: the `awaiting_owner ⇄ awaiting_tenant`
  state machine in `respond_offer` (`204-219`) has no round cap; `offer_events` is
  unbounded append-only history.
- Single-unit-only auto-decline cascade correctly gated: `if v_single then … loop …
  auto_declined` (`230-248`); multi-unit listings leave other offers pending. Branch
  present and correct.
- Post-acceptance contact routing is server-side and never trusts the client:
  `get_offer_contact` reads `l.is_high_value` and returns `mode:'call_center'` for
  high-value, `mode:'direct'` with phone otherwise
  (`2026-08-02-offer-advisor.sql:288-325`). `is_high_value` is a frozen, trigger-set
  column (`schema.prisma:866-873`) — client cannot set or read the threshold.
- Append-only audit trail: every state change inserts an `offer_events` row; no
  `UPDATE`/`DELETE` on events anywhere.
- Atomicity: each RPC is a single plpgsql function → implicit transaction. Accept +
  auto-decline cascade + all event inserts commit atomically (`221-248`). Satisfies
  the intent of the `$transaction` rule.
- Commission is **not** touched on accept — `respond_offer` accept branch (`221-248`)
  contains zero commission/ledger writes. Commission lives entirely in the separate
  `close_broker_deal` flow (`partner-app/db/2026-07-11-close-broker-deal-full-split.sql`),
  i.e. at deal/lease close. ✅ Critical non-negotiable met.

**Missing**

- No offer TTL / expiry / owner-non-response timeout. Cron dir
  (`apps/portal/src/app/api/cron/`) has `sla-breach`, `contact-attempt-expiry`, etc.,
  but nothing expires stale `awaiting_*` offers. Below-threshold (owner-direct) offers
  have no reminder or expiry at all; high-value ones only surface in the advisor queue.

**Incorrect**

- **Double-accept race (single-unit) — critical.** `respond_offer` reads offer/listing
  state with a plain `SELECT … JOIN` (`192-196`) with **no `FOR UPDATE`**, and the
  accept `UPDATE` targets `where id = p_offer_id` with **no status guard in the UPDATE
  itself** (`223-225`). Two concurrent accepts of two *different* offers on the same
  single-unit listing can both commit: each cascade only auto-declines rows still
  `in ('awaiting_*')` at its snapshot, so under READ COMMITTED both end `accepted`.
  There is **no unique constraint / partial index** enforcing "≤1 accepted offer per
  single-unit listing." Same root cause allows the *same* offer to be accepted twice
  (duplicate `accept` events).
- **Listing not locked on acceptance.** Acceptance never flips
  `listings.status`/`is_public`. `submit_offer` only checks `status='active'` (`116`),
  so a *different* tenant can still submit a brand-new offer on a single-unit listing
  after one was accepted — a window with no atomic close.
- **Duplicate-offer race.** The "one active negotiation per tenant×listing" guard is an
  `if exists(...)` check (`129-135`) with no lock and no unique constraint. Two
  concurrent `submit_offer` calls by the same tenant both pass → two active offers.
- **No rate limit on counters.** `respond_offer` counter path has no per-offer round
  cap, no cooldown, no `enforceRatelimit`. "Unlimited rounds" is literally unbounded →
  harassment/spam vector.

### Negotiation Phase

**Implemented** — advisor auto-assigned at submit for high-value listings
(`resolve_offer_advisor`, `submit_offer` `144-146`), least-loaded pick with city
scoping + fallback (`39-78`).

**Incorrect / design gap**

- For high-value listings the **negotiation itself is not mediated or monitored by the
  call center**. Owner and tenant call `respond_offer` directly (`199-206`); the advisor
  is assigned and *displayed* but has no gating role in the thread. This does **not**
  leak contact info (thread carries only structured amounts, and phone stays gated until
  `get_offer_contact` post-accept), so it is *not* a hard anti-leakage breach — but the
  "managed" guarantee during negotiation is cosmetic: the advisor cannot act on the
  offer and the owner transacts directly. Design gap, not a leakage violation.

### Race Conditions & Concurrency

Covered above (double-accept, no listing lock, duplicate offer, no expiry). Additional:
**stale data** — offer amounts are frozen (`initial_amount`/`current_amount`) ✅, but
the 0.5 floor re-check on counter reads *live* `l.price` (`212`), so an owner changing
list price mid-negotiation shifts the validity floor. Minor. `is_high_value` is frozen
at publication so anti-leakage routing stays stable ✅.

### Post-Acceptance Fall-Through

**Missing — entirely absent.** `OfferStatus` has no fall-through terminal value
(`schema.prisma:383-392`; enum = awaiting_owner/awaiting_tenant/accepted/declined/
withdrawn/auto_declined), `OfferEventType` has no corresponding event (`395-404`), and
a repo-wide search for `fell_through`/`fall-through`/`fallthrough` returns **zero**
source hits. There is no path from `accepted` back to an available state, no reopening,
no notification, no distinct audit entry. None of the three cases (tenant withdraws
after showing, owner reneges, no-show) can be recorded. Clean MISSING at the DB layer;
blocks every downstream layer.

---

## Layer 2 — API / Server Actions (`packages/api/src/offers.ts`)

### Core Offer Flow

**Implemented**

- `getListingOffers` (`39-89`) — read-only admin/broker view returning tenant name +
  full event history, money as `.toString()` (`69-79`). Role-gated to
  `super_admin|city_admin|subcity_admin|local_broker` (`37`).
- `getAdvisorOfferQueue` (`185-266`) — advisor/superadmin priority queue with SLA buckets.

**Missing**

- No fall-through anything (blocked by DB).

**Incorrect**

- **No cursor pagination.** `getListingOffers` `findMany` (`51-58`) and
  `getAdvisorOfferQueue` `findMany` (`193-222`) both load the entire set with `orderBy`
  only — violates the cursor-pagination requirement for offer list views.
- `getListingOffers` is **not geo-scoped**: any allowed role (incl. `local_broker`) may
  pass any `listingId` and read every offer + tenant name on it (`51-58`), with no
  city/assignment check. Over-exposure of tenant PII relative to RBAC intent.
- `computeOfferPriority`/`ETB` use JS `Number()` on amounts (`160-161`, admin page `23`).
  These are ranking/display only (not persisted money), so low severity — but they are
  float ops on money values, worth noting against the absolute "no float" rule.

---

## Layer 3 — partner-app (broker/agent)

### All buckets

**Missing — the entire feature.** `partner-app` has **no offer surface whatsoever**: no
`submit_offer`/`respond_offer`/`owner_list_offers`/`get_offer_thread` calls, no
offers-repo, no screens (only an incidental "Buyers can make an offer" caption in
`listing/new.tsx:473`).

**Incorrect (consequence).** Per `CLAUDE.md`, brokers manage listings *exclusively* via
partner-app, yet the offer RPCs resolve the responding party as
`listings.owner_id = auth.uid()` (`respond_offer:200`, `owner_list_offers:370`). For any
broker-managed listing, `owner_id` is the property owner, not the broker — so **the
broker cannot see or respond to offers at all**, and the owner (a `tenant`/`is_owner`
user in marketplace-app) is the only one who can. Structural hole in the owner/broker
"view + respond from listing detail" requirement for broker-managed inventory.
Fall-through reporting for brokers is likewise absent.

---

## Layer 4 — marketplace-app (tenant + owner)

### Core Offer Flow

**Implemented**

- Fully structured submit form, **no free-text field** (`offer-sheet.tsx`): amount
  (numeric-only, `277`), occupant stepper, move-in range calendar, occupant-type chips,
  pets toggle, lease months. Anti-leakage copy at `364`.
- Client mirrors the 0.5 floor for UX (`offer-sheet.tsx:29,189,202`;
  `offers/[id].tsx:27,158-160`) — server remains the enforcer.
- Negotiation screen (`offers/[id].tsx`) supports accept/decline/counter/withdraw with
  turn-gating (`143-146`), full timeline (`293-304`), advisor card during negotiation for
  high-value (`149-157`), and post-accept contact card that respects `mode:'direct'` vs
  `mode:'call_center'` (`256-289`) — direct dials phone, managed routes through
  `createContactAttempt` → call-center number (`183-192`).
- Owner offer inbox (`owner/offers.tsx`) lists offers with tenant name + amount +
  structured summary; thread view shows tenant name & history. Broker sessions are
  redirected away by `useBrokerOwnerGuard` (`owner/offers.tsx:72,98`).

**Incorrect**

- **Money handled as JS `number` on the mobile path.** `offers-repo.ts` parses every
  amount with `Number(...)` (`currentAmount: Number(r.current_amount)` `124-129`,
  `150-166`, `initialAmount`/`currentAmount` `221-222`, event amounts `230`) and submits
  `p_amount` as a number (`submitOffer` `58-67`). The DB keeps Decimal/`::text`, but the
  client round-trips through float. For ETB integer values this is practically lossless
  (within `Number.MAX_SAFE_INTEGER`), but it violates the absolute "no float for money"
  rule and is the one place a precision/format bug could enter.

### Post-Acceptance Fall-Through

**Missing.** No "changed my mind / owner reneged / no-show" affordance anywhere after
acceptance; the accepted state is terminal in the UI (`offers/[id].tsx:256-290` only
shows the contact card). Blocked by DB.

---

## Layer 5 — Portal admin views

### Core Offer Flow

**Implemented**

- `admin/listings/[listingId]/page.tsx` (`27,32`) renders `ListingOffers` with tenant
  name + negotiation history via `getListingOffers` — the admin oversight surface exists.
- `admin/call-center/offers/page.tsx` — advisor/superadmin priority queue with SLA tiles,
  offer strength, rounds; role-gated (`33`). Read-only oversight.

**Missing**

- No admin action to record a fall-through, reopen a listing, or reassign; no
  fall-through metrics. Advisors cannot act on an offer from the portal (queue is
  view-only) — consistent with the "advisor is display-only" gap above.

**Incorrect**

- Inherits **no cursor pagination** (renders full `queue`/`offers` arrays,
  `offers/page.tsx:40,88`). Display amounts via `Number(v)` (`23`, float — display only).

---

## Overall correctness verdict

- **DB / RPC layer:** The happy-path state machine, structured-only design, Decimal
  money, server-side floor, single-vs-multi-unit cascade, append-only events, and correct
  commission timing are all solid and match spec. It is undermined by a cluster of
  concurrency defects (no row locks → double-accept on single-unit listings, no listing
  lock on accept, duplicate-offer race), the total absence of a fall-through state, no
  offer expiry, and no counter rate-limit. Correct in the single-user case; unsafe under
  contention and incomplete on lifecycle.
- **API layer:** Correct and clean as a read-only oversight surface, but missing cursor
  pagination everywhere and leaking tenant PII across geo scope in `getListingOffers`.
- **partner-app:** The feature is entirely absent, and because responders are keyed on
  `owner_id`, brokers structurally cannot participate in offers on inventory they manage —
  a real hole, not just a missing screen.
- **marketplace-app:** The most complete layer; UX is faithful to the anti-leakage
  protocol and structured-only rule. Its one substantive deviation is treating money as
  JS `number`. No fall-through UI.
- **Portal admin:** Adequate oversight/queue; no write actions, no fall-through, no
  pagination.
- **Overall:** The *designed* offer flow is largely implemented and honors the headline
  anti-leakage and commission-timing non-negotiables. It is **not production-safe** as-is:
  it can put a single-unit listing into a double-accepted state, has no post-acceptance
  fall-through handling (a required new state that is completely absent), excludes brokers
  entirely, allows unbounded counters, and never expires stale offers.

---

## Prioritized punch list (by risk)

### A. Anti-leakage

1. *(design, not a breach)* High-value negotiation is not actually mediated by the call
   center — advisor is display-only; owner transacts directly. No contact leaks
   (structured-only thread), but the managed guarantee is cosmetic during negotiation.
   Decide if the advisor should gate/relay counters.
2. `getListingOffers` exposes every offer + tenant name on any listing to any allowed
   role with no geo/assignment scoping (`offers.ts:51-58`).

### B. Money / commission timing

3. Mobile money handled as JS `number` throughout `offers-repo.ts` (`124-166,221-230`)
   and submitted as numeric `p_amount` — bring in string/decimal handling to satisfy the
   no-float rule.
4. *(verify only — currently correct)* Commission fires at `close_broker_deal`, not on
   offer accept. Keep it that way; any future "reserve on accept" would require a reversal
   path that does not exist.

### C. Race conditions / data integrity

5. **Double-accept:** add `SELECT … FOR UPDATE` on the offer+listing in `respond_offer`,
   guard the accept `UPDATE` with `where status in ('awaiting_*')`, and add a DB
   constraint (partial unique index) preventing >1 `accepted` offer per single-unit
   listing (`respond_offer:192-248`).
6. **Lock listing on accept:** atomically mark the single-unit listing unavailable so no
   new offer can land post-acceptance (`submit_offer:109-116`, `respond_offer:221-248`).
7. **Duplicate-offer race:** back the "one active negotiation per tenant×listing" rule
   with a partial unique index, not just an `if exists` check (`submit_offer:129-135`).
8. **No counter rate-limit:** add a per-offer round cap or cooldown / `enforceRatelimit`
   on `respond_offer` counter.
9. **No offer expiry:** add a cron to expire/remind on stale `awaiting_*` offers (esp.
   owner-direct, which the advisor SLA queue never covers).

### D. Missing fall-through handling (new required state)

10. Add a distinct terminal `fell_through` value to `OfferStatus` + `OfferEventType`
    (append-only), reachable from `accepted`, that: reopens the listing clean **without**
    reviving/notifying previously auto-declined tenants, notifies the owner/broker with
    "not a terms rejection" context, and — for high-value listings — routes the
    fall-through report through the call center. Surface it in marketplace-app,
    partner-app, and portal admin. Currently absent at every layer.

### E. UX / notification / pagination gaps

11. partner-app has no offer surface and brokers can't respond to offers on managed
    listings (owner-keyed responder) — build the broker offer surface or re-key responder
    resolution to include the managing broker.
12. Add cursor pagination to `getListingOffers`, `getAdvisorOfferQueue`, the admin queue
    page, and the mobile `get_my_offers`/`owner_list_offers` lists.
13. Advisors have no action affordance on offers from the portal (view-only queue) —
    decide whether that's intended given item 1.

---

*No blocking ambiguities were found — the one place spec-vs-repo could have diverged (a
fall-through state "under a different name") was explicitly checked and confirmed absent,
so it is reported as MISSING rather than guessed.*
