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

## P1 — Fall-through state (missing, required)

- [ ] **Add `fell_through` terminal status + event type.**
  Extend `OfferStatus` and `OfferEventType` (`schema.prisma:383-404` + new dated SQL).
  Append-only — no mutation of the existing accepted row beyond the status transition;
  log a distinct `offer_events` entry.
- [ ] **Add RPC to report fall-through from `accepted`.**
  Covers tenant-withdraws-after-showing, owner-reneges, no-show (one lumped outcome).
  Must: NOT record as `declined`; reopen the listing clean (do **not** revive/notify
  previously `auto_declined` tenants); make the listing available for new offers again.
- [ ] **Notify owner/broker with context** that distinguishes "not a terms rejection"
  from a normal decline.
- [ ] **High-value fall-through routes through the call center** (consistent with
  anti-leakage), not a direct tenant/owner channel.
- [ ] **Confirm no commission reversal needed** — since commission fires at
  `close_broker_deal`, not accept, a fall-through before lease requires no reversal.
  Keep it that way.
- [ ] **Surface fall-through in all UIs:** marketplace-app (`offers/[id].tsx`),
  partner-app (once offer surface exists), portal admin queue.

## P2 — Abuse / lifecycle guards

- [ ] **Rate-limit / cap counter rounds** in `respond_offer` counter path (per-offer
  round cap or cooldown) to kill the harassment/spam vector (`2026-08-01-offers.sql:210-219`).
- [ ] **Offer expiry / owner-non-response TTL.**
  New cron under `apps/portal/src/app/api/cron/` (register in `wrangler.jsonc` triggers +
  `cron-entry.ts` `CRON_ROUTES`) to expire/remind stale `awaiting_*` offers — especially
  owner-direct offers the advisor SLA queue never covers.

## P3 — Needs decision (not a bug)

- [ ] **Decide advisor role during high-value negotiation.** Advisor is display-only today;
  owner transacts directly. Either accept as-is (no contact leaks, structured-only) or make
  the advisor gate/relay counters. Open product/design decision — separate owner and
  urgency from the security fixes now in P0. (The PII geo-scope bug moved to P0.)

## P4 — Money handling (no-float rule)

- [ ] **Stop round-tripping offer money through JS `number` in mobile.**
  `offers-repo.ts` uses `Number(...)` on all amounts and submits numeric `p_amount`
  (`124-166`, `221-230`, `58-67`). Move to string/decimal handling. (Practically lossless
  for ETB integers, but violates the absolute rule.)

## P5 — Pagination / UX

- [ ] **Cursor pagination** for `getListingOffers`, `getAdvisorOfferQueue`
    (`offers.ts:51-58`, `193-222`), the admin queue page (`offers/page.tsx:40,88`), and
    mobile `get_my_offers`/`owner_list_offers`. Currently all load full sets.
- [ ] **Advisor action affordances** on the portal offer queue (view-only today) — decide
    alongside the advisor-role question in P3.

---

### Verify-only (currently correct — do not regress)

- [ ] Commission fires at lease signing (`close_broker_deal`), never on offer `accept`.
- [ ] `is_high_value` stays frozen/server-set; never client-supplied or client-readable
      as a threshold.
- [ ] Offer submit/negotiation threads remain **structured-only** (no free-text fields).
- [ ] `offer_events` stays append-only (no `UPDATE`/`DELETE`).
