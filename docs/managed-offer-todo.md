> **SUPERSEDED (2026-10-08).** This document describes the system *before* the brokerage workflow rewrite (leads, contact attempts, call-center roles, per-listing ownership). It is kept as history and is no longer accurate.
> The current model is in [`docs/architecture/workflow.md`](architecture/workflow.md); how the rewrite was carried out is in `docs/new/implementation_plan/`.

# Managed Offer — Correction To-Do

Actionable fix list derived from [`managed-offer-audit.md`](./managed-offer-audit.md).
Ordered by risk. Check off as landed. Each item notes the layer(s) and the file(s) to touch.

> Reminder: offer **writes** live in Supabase `SECURITY DEFINER` RPCs
> (`marketplace-app/db/*.sql`), mirrored in `packages/database/prisma`. `@Gezalink/api`
> is read-only. Any schema/enum change must land in **both** the Prisma schema *and* a new
> dated SQL file in `marketplace-app/db/`, and update `marketplace-app/db/README.md`.

---

# P0 — Critical (blocker)

Three unrelated code paths — **ship each as its own session / commit / handoff note.**
Same priority ≠ same commit: independent diffs stay reviewable, and a regression in one
rolls back without taking the other two down. Recommended order below (highest risk first).

---

## P0-A — RPC concurrency / race conditions  ·  *session 1*

Scope: `marketplace-app/db/*.sql` (`submit_offer` / `respond_offer`) + matching Prisma
migration. Self-contained; highest risk if left.

### ⚠️ Run BEFORE writing the migration (audit-before-implementation, two quick queries)

- [x] **Check for existing data that violates the new unique index.** The partial unique
  index (≤1 accepted offer per single-unit listing) will **fail to create** if production
  already has a single-unit listing with >1 accepted offer (plausible — the race it fixes
  has been exploitable). Query first:
  ```sql
  select o.listing_id, count(*)
  from offers o join listings l on l.id = o.listing_id
  where o.status = 'accepted' and l.is_single_unit
  group by o.listing_id having count(*) > 1;
  ```
  Resolve any hits before the migration — almost certainly: keep the most recent accepted
  offer, and mark the rest `fell_through` (once P1 lands) or `declined` (if not waiting on P1).
- [x] **Confirm what "unavailable" means for a listing.** The "lock listing on accept" step
  assumes a status to flip to. Check the actual `listings` status enum for an existing
  suitable value (e.g. `under_offer` / `reserved`) vs. needing a new one — **do not invent a
  status value mid-implementation.**

### Fixes

- [x] **Prevent double-accept on single-unit listings.**
  In `respond_offer`, lock the row: `SELECT … FOR UPDATE` on the offer + listing
  (`2026-08-01-offers.sql:192-196`), and add a status guard to the accept `UPDATE`
  (`… WHERE id = p_offer_id AND status IN ('awaiting_owner','awaiting_tenant')`)
  (`223-225`).
- [x] **Add DB constraint: ≤1 accepted offer per single-unit listing.**
  Partial unique index, e.g. `CREATE UNIQUE INDEX … ON offers (listing_id) WHERE status = 'accepted'`
  (only for single-unit listings). New dated SQL + Prisma `@@index`/raw migration.
  *(Depends on the data-violation check above passing / being resolved.)*
- [x] **Lock listing from new offers atomically on accept.**
  Flip the single-unit listing to the confirmed "unavailable" status inside the accept
  transaction, and have `submit_offer` reject offers on non-open listings
  (`submit_offer:109-116`, `respond_offer:221-248`).
- [x] **Close duplicate-offer race.**
  Back the "one active negotiation per tenant × listing" rule with a partial unique index
  instead of the `IF EXISTS` check (`submit_offer:129-135`).

---

## P0-B — Broker responder resolution  ·  *session 2*

Scope: `marketplace-app/db/*.sql` (`respond_offer` / `owner_list_offers`). Independent,
low-risk, ships clean on its own.

- [x] **Fix broker responder resolution (resolution bug, not a design decision).** The RPC
  responder is keyed on `listings.owner_id` only (`respond_offer:200`,
  `owner_list_offers:370`), so brokers are locked out of offers on their own managed
  listings. Fix: resolve the active party as **`listing.local_broker_id` if set, else
  `listing.owner_id`** (`schema.prisma:960`). Apply the same coalesce in both
  `respond_offer` (turn/authorization check + notification recipient) and
  `owner_list_offers` (the `WHERE` filter). No dual-responder, no precedence/lockout logic,
  no owner-visibility feature — a single `coalesce(local_broker_id, owner_id)` resolution.

---

## P0-C — `getListingOffers` PII scoping  ·  *session 3*

Scope: `packages/api/src/offers.ts` only. Independent API-layer fix, no schema change.

- [x] **Geo-scope `getListingOffers`.** Any allowed role (incl. `local_broker`) can pass
  any `listingId` and read every offer + tenant name on it, with no city/assignment check
  (`offers.ts:51-58`). Add the same scoping used elsewhere in the admin layer. Security bug,
  not a design decision.

---

## P1 — Fall-through state (missing, required)  ·  *landed*

Shipped in `marketplace-app/db/2026-08-08-offer-fall-through.sql` +
Prisma migration `20260808130000_offer_fell_through`.

- [x] **Add `fell_through` terminal status + event type.**
  Extended `OfferStatus` and `OfferEventType` (`schema.prisma` + dated SQL).
  Append-only — the accepted row only takes the status transition; a distinct
  `fell_through` `offer_events` entry is logged.
- [x] **Add RPC to report fall-through from `accepted`.** `report_fall_through(offer_id)`
  covers tenant-withdraws-after-showing, owner-reneges, no-show (one lumped outcome).
  NOT recorded as `declined`; reopens the listing clean (`reserved` → `active` for
  single-unit) **without** reviving/notifying previously `auto_declined` tenants; the
  listing takes new offers again. `FOR UPDATE` lock + status guard mirror `respond_offer`.
- [x] **Notify owner/broker with context** distinguishing "not a terms rejection"
  from a normal decline (`offer_fell_through` template copy).
- [x] **High-value fall-through routes through the call center** — the assigned advisor
  gets the actionable `offer_fell_through_advisor` ping; the counterparty is told the
  advisor will follow up rather than being pointed at the other party directly.
- [x] **Confirmed no commission reversal needed** — commission fires at
  `close_broker_deal` (lease signing), never on accept, so a pre-lease fall-through
  requires none. RPC touches no ledger.
- [x] **Surfaced in UIs:** marketplace-app (`offers/[id].tsx` report affordance + terminal
  banner, `owner/offers.tsx` status), portal admin (`ListingOffers.tsx` status + event).
  partner-app has no offer surface yet — deferred with the rest of that build-out.

## P2 — Abuse / lifecycle guards  ·  *landed*

- [x] **Rate-limit / cap counter rounds** in `respond_offer` counter path — hard per-thread
  cap of 10 `counter` rounds (`2026-08-08-offer-counter-cap.sql`, supersedes `respond_offer`).
  Accept/decline/withdraw stay open so a capped thread must resolve; `counter_limit_reached`
  surfaced in `offers-repo.ts`. Function body only, no Prisma migration.
- [x] **Offer expiry / owner-non-response TTL.**
  New daily cron `apps/portal/src/app/api/cron/offer-expiry` (registered in `wrangler.jsonc`
  triggers + `cron-entry.ts` `CRON_ROUTES` + `vercel.json`, `0 4 * * *`); logic in
  `packages/api/src/cron/offer-expiry.ts`. Reminds the awaiting party at ≥3 days idle
  (one-shot via `offers.reminder_sent_at`, re-armed on activity), expires at ≥7 days to the
  new terminal `OfferStatus.expired` (`2026-08-08-offer-expiry.sql` + Prisma migration
  `20260808150000_offer_expiry`). Covers the owner-direct offers the advisor SLA queue never
  touches. Surfaced in marketplace-app offer UIs (`expired` label + terminal notice).

## P3 — Advisor role during high-value negotiation  ·  *landed*

**Decision: "advisor nudges, owner decides."** The advisor stays the buyer's
representative and owner-chaser; the owner remains the **sole decider of terms**
(`respond_offer` untouched — no third party in the terms exchange, no gate/relay).
This is not an anti-leakage breach (the tenant↔owner thread is structured-only and
phone contact stays gated until post-accept), so mediating the terms would add
friction with no leakage gain. What the advisor lacked was *action affordances* —
the portal queue was view-only. That gap is now closed.

Shipped in `marketplace-app/db/2026-08-08-offer-advisor-actions.sql` + Prisma
migration `20260808170000_offer_advisor_actions`.

- [x] **New staff-only append-only audit log `offer_advisor_actions`**
  (`OfferAdvisorActionType` = `owner_outreach_logged` | `owner_nudged` | `note`),
  deliberately **separate from `offer_events`** so advisor activity never enters or
  reorders the tenant↔owner negotiation thread. Being staff-only, a `note` may be
  free text without breaching the structured-only rule. RLS on, no policies — the
  portal writes via the Prisma pooler role; mobile never touches it.
- [x] **Server actions** in `packages/api/src/offers.ts`: `recordAdvisorAction`
  (RBAC: assigned `call_center_agent`, or any `super_admin`; only on advisor-assigned,
  still-active offers) and `getOfferAdvisorActions`. A `owner_nudged` drops an in-app
  notification on `coalesce(local_broker_id, owner_id)` (same responder rule as
  `respond_offer`/expiry), only while it's the owner's turn, rate-limited to one nudge
  per 12h. Nothing here mutates offer status or the thread.
- [x] **Portal affordances** on the advisor queue (`admin/call-center/offers`): per-row
  "Advise" dialog (`components/call-center/OfferAdvisorActions.tsx`) to log outreach,
  nudge the owner, add an internal note, and view the activity log. Resolves the P5
  "advisor action affordances" item below.

## P4 — Money handling (no-float rule)  ·  *landed*

- [x] **Stopped round-tripping offer money through JS `number` in mobile.** JS-only
  change — the RPCs already serialize amounts as `numeric(15,2)::text`, so the read
  contract was string-first by design; mobile was the only float source.
  - **Types** (`types/offer.ts`): every money field is now a decimal `string`
    (`OfferInput.amount`, `MyOffer`/`OwnerOffer.currentAmount`+`listingPrice`,
    `OfferThread.initialAmount`/`currentAmount`/`listingPrice`, `OfferEvent.amount`).
  - **Repo** (`offers-repo.ts`): dropped all `Number(...)` on reads; `submit_offer`
    (`p_amount`) and `respond_offer` (`p_counter_amount`) now receive the raw digit
    string. PostgREST coerces the JSON string to the `numeric` param server-side.
  - **Formatter**: new `formatAmount(value: string)` in `lib/format.ts` groups a
    decimal/`numeric::text` string (drops the always-`.00` cents, strips leading
    zeros) **without** ever parsing to a float; unit-tested incl. a >2^53 case.
  - **UIs** (`offers/index.tsx`, `owner/offers.tsx`, `offers/[id].tsx`,
    `offer-sheet.tsx`): display via `formatAmount`; submitted amount stays the raw
    user-typed digit string. `Number(...)` survives only in the local min-offer
    validation gates (a threshold compare, never a persisted/submitted value; the
    RPC re-validates server-side). `offer-sheet`'s `listingPrice` prop is a
    listing-sourced `number`, out of scope — left on `groupThousands`.
  - **Sibling debt (not fixed — out of P4 scope):** `owner-listings-repo.ts`
    (`p_price`) and partner-app `deals.ts` (`p_closing_price`) have the same
    number→numeric-param pattern; flag if a follow-up sweep is wanted.

## P5 — Pagination / UX  ·  *landed*

- [x] **Cursor pagination** — keyset (never offset) across the three historical lists;
    the advisor queue is bounded + capped instead (see below).
    - **`getListingOffers`** (`packages/api/src/offers.ts`) takes an optional `cursor`,
      pages by `[{ updated_at: 'desc' }, { id: 'desc' }]` (id as unique tiebreak) with
      `take: 20` + Prisma `cursor`/`skip`, and returns `{ data, nextCursor, error }`
      (matching the reports.ts pattern). Portal `ListingOffers` is now a stateful
      client component with a **Load more** button that appends the next page via the
      server action.
    - **mobile `get_my_offers` / `owner_list_offers`** — new dated SQL
      `marketplace-app/db/2026-08-08-offer-pagination.sql` (function bodies only, no
      Prisma migration): both take `(p_limit, p_cursor_updated_at, p_cursor_id)` and
      return one keyset page (`(updated_at, id) < cursor`, ordered `updated_at desc,
      id desc`). Old zero-arg overloads DROPped so PostgREST has one candidate; SELECT
      shape/scoping preserved. `offers-repo.ts` returns `OffersPage<T>` = `{ items,
      nextCursor }`; both mobile screens (`offers/index.tsx`, `owner/offers.tsx`) moved
      to `FlatList` with `onEndReached` infinite scroll (overlap-guarded via a ref).
    - **`getAdvisorOfferQueue`** — *not* keyset-paginated by design: its ranking is a
      time-relative priority score computed in-app over the whole set (a breached offer
      must outrank any fresh one regardless of where a DB cursor would slice), so it
      loads whole. It's a bounded live work queue of high-value **active** negotiations;
      guarded with a hard `ADVISOR_QUEUE_CAP = 500`, ordered `updated_at asc` so if the
      cap is ever hit the most-breached owner-turn offers survive rather than being
      dropped.
- [x] **Advisor action affordances** on the portal offer queue — shipped with the P3
    decision above (`OfferAdvisorActions` dialog: log outreach / nudge owner / note + log).

---

### Verify-only (currently correct — do not regress)

- [ ] Commission fires at lease signing (`close_broker_deal`), never on offer `accept`.
- [ ] `is_high_value` stays frozen/server-set; never client-supplied or client-readable
      as a threshold.
- [ ] Offer submit/negotiation threads remain **structured-only** (no free-text fields).
- [ ] `offer_events` stays append-only (no `UPDATE`/`DELETE`).
