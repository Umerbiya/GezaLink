# ADR: Managed-marketplace advisor on offers

**Status:** implemented (Phase 1 — buyer-facing offer/viewing slice)
**Date:** 2026-08-02

## Context

Buyers submitting an offer on a managed (high-value) listing saw **"Waiting for a
response"** while the owner decided, and — on acceptance — were told to *contact the
owner directly*. Both leak the "you're on your own, wait for the owner" feeling the
managed marketplace is meant to eliminate, and the second also undercuts the
anti-leakage protocol.

## Decision

Every offer on a **high-value listing** is auto-assigned an **advisor** at submit
time. The advisor is **not a new role** — it is the existing `call_center_agent`,
the same population that already owns the `ContactAttempt → Lead → scheduling`
relationship. The buyer therefore sees **one consistent named person** across
contact, offer, and viewing.

Two assignments happen at two moments, which mirrors how leads/showings already work:

| Moment | Who is assigned | Mechanism |
|---|---|---|
| **Offer submitted** | Call-center **advisor** (buyer's representative) | `resolve_offer_advisor()` — least-loaded active `call_center_agent` serving the listing's city (listing → `sub_city` → `city_id`, matched against `call_center_assignments`; falls back to any active agent if the city has none). |
| **Showing scheduled** (Stage 6, unchanged) | **Broker / subcity admin** (conducts the visit) | existing `resolveAssignmentChain` in `packages/api/src/scheduling.ts`. |

The broker/subcity cascade is deliberately **untouched** — it still fires only after
the advisor schedules the physical showing. This PR only inserts the advisor into
the *offer* loop.

Below-threshold listings carry **no advisor** (`assigned_advisor_id` null) and keep
the owner-direct path — "managed above threshold", gated on `listings.is_high_value`,
the same flag `get_offer_contact` already used to withhold direct contact.

**The owner still decides the offer.** The advisor represents the buyer and chases
the owner for a response — they do not drive `respond_offer`.

## Offer priority (advisor work-queue ordering)

When several offers need action, the advisor should work them in priority order.
Priority is an **aging queue** (same shape as the Lead 2h SLA), not a raw score:

- **Layer A — SLA bucket (dominant, lexicographic):** among offers where it is our
  turn (`awaiting_owner`), bucket by time since the offer entered that state
  (`updated_at`): `breached` > `overdue` > `fresh`. A breached offer outranks any
  fresh one regardless of amount — this is the response-rate/trust guarantee.
- **Layer B — within a bucket, a weighted conversion score:**
  `0.35·age + 0.30·offerStrength + 0.15·buyerFit + 0.10·listingStakes + 0.10·momentum`
  where `offerStrength = current_amount / listing_price`.

Rationale: a pure "oldest first" queue lets a lowball block a strong offer; a pure
"best offer first" queue lets weak-but-old offers rot. Bucket-then-score gives an
operational SLA guarantee *and* revenue-sensitive ordering.

*Status:* implemented in `packages/api/src/offers.ts` (`getAdvisorOfferQueue`,
`computeOfferPriority`) and surfaced at the portal route `/admin/call-center/offers`
(`AdvisorOfferQueuePage`). Thresholds: overdue ≥ 8h, breached ≥ 24h on an
owner-turn offer.

## Why each UX change supports the managed marketplace

- **"Your advisor · {name}" replacing "Waiting for a response"** — converts a passive
  void into active, named human representation. Highest-leverage trust change; also
  reframes the wait so buyers don't perceive the owner as ignoring them.
- **Status chip "With owner" (was "Awaiting owner"/"Waiting")** — neutral, avoids
  language implying the buyer is stuck waiting on the owner.
- **Advisor pinged on assignment** — shortens the owner-response window (owner
  response rate is an explicit goal), because a human is now accountable for chasing.
- **Accepted → "your advisor is arranging your viewing"** (was "call the owner
  directly") — coordination runs through GezaLink: advisor confirms owner
  availability, schedules, buyer receives confirmation. Reinforces "Secure
  transaction / Guided purchase" and closes the anti-leakage gap on high-value deals.

## Changed surfaces

- **Schema:** `Offer.assigned_advisor_id` (+ FK `onDelete: SetNull`, index) —
  `packages/database/prisma/schema.prisma`, migration `20260802000000_offer_advisor`.
- **RPCs:** `marketplace-app/db/2026-08-02-offer-advisor.sql` — `resolve_offer_advisor`,
  and `submit_offer` / `get_my_offers` / `get_offer_thread` / `get_offer_contact`
  updated to assign + surface the advisor.
- **App:** `types/offer.ts`, `services/supabase/offers-repo.ts`, new
  `components/advisor-card.tsx`, `app/offers/[id].tsx`, `app/offers/index.tsx`.
- **Trust layer:** new reusable `components/trust-strip.tsx` + `listing.trust*`
  i18n keys (en/am), rendered on the managed listing-detail contact bar
  ("Managed by GezaLink · Professional advisors · Guided purchase").
- **Portal:** `packages/api/src/offers.ts` (`getAdvisorOfferQueue` + priority),
  new page `apps/portal/.../admin/call-center/offers/page.tsx`, sidebar link
  (both gated to `super_admin` / `call_center_agent`, covered by the existing
  `/admin/call-center` RBAC prefix).

## Follow-ups (not in this pass)

- Converge the showing pipeline onto a shared SQL rep-resolver (single source of truth).
- **Remaining trust-copy sweep** — listing detail + reusable widgets (`AdvisorCard`,
  `TrustStrip`) are done; still to do: i18n keys for the offers flow itself (offers
  screens are English-only, unlike appointments) and secondary surfaces.
- Advisor **reassignment / load-rebalance** when an agent goes off-shift.
