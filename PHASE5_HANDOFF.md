# Phase 5 Handoff — SLA Ghost Ladder (§4) + Premium Variance Gate (§10)

Split across two independently-revertable commits at the natural seam (per the
decision): **`b9512aa` Phase 5 (1/2) ghost ladder** (offer-lifecycle timing) and
**`e201773` Phase 5 (2/2) variance gate** (commission integrity).

Pre-step (approved): the §11 on-behalf path was **widened** so below-threshold
(no-advisor) offers are resolvable by any active `call_center_agent` — confirmed the
role gate `_require_call_center_agent()` never assumed high-value (the assumption was
only the RPC-body `offer_not_managed` block, now removed).

---

## Commit 1 — SLA ghost ladder (§4)

### The three timers → one ladder
`cron/offer-expiry.ts` was rewritten into `runOfferSlaCron` (route + module path
kept; **now hourly**, moved off the daily `0 4` slot so 12h/48h/5d fire promptly):
- **12h** idle → auto-SMS the awaiting party (`dispatchNotification` sms channel;
  new `offer_sla_sms` template — the SMS provider infra already existed in
  `notifications.ts`). The old 3d reminder is gone.
- **48h** idle → `OfferStatus.ghost`; the **waiting** party (the last actor) gets a
  "we're following up with the other party" in-app message — never silence.
- **Terminal exit** (≥3 call attempts OR ≥5 days in ghost) → `expired`; tenant gets
  the §5b decline-recovery deep-link, listing gets `reverification_flagged_at`.
- Old 3d/7d idle-expiry windows retired entirely.

### What happened to the advisor-queue buckets (you asked before deciding)
**Repointed, not removed.** `getAdvisorOfferQueue`'s `breached/overdue/fresh/buyer_turn`
priority buckets are a *within-queue work-ordering* device, distinct from the
*lifecycle* ladder, so they were kept and just re-thresholded `8h/24h → 12h/48h`
(`SLA_OVERDUE_HOURS`/`SLA_BREACHED_HOURS`). Because a ≥48h offer now flips to `ghost`
and leaves the (awaiting-only) advisor queue for the ghost queue, `breached` here
only ever covers the sub-hour gap before the next sweep — the bucket still exists,
it just rarely fills. `buyer_turn` unchanged.

### Ghost resolution
- `getGhostOfferQueue` (role-gated, **not** advisor-scoped — ghost is platform-wide)
  + `/admin/call-center/ghost` page + `GhostQueuePanel`.
- **Outcomes 2 & 3** (decline / accept / counter on-behalf) reuse
  `respondToOfferOnBehalf` (§11), now widened **and ghost-aware**: a `ghost` offer
  froze its awaiting direction, so the RPC derives the awaited party from
  `last_actor_role` (waiting party = last actor ⇒ awaited = opposite), accepts
  `ghost` in the status-write, and clears `ghost_at` on resolution. This was a
  required change — without it the RPC's `offer_closed` guard would have rejected
  every ghost.
- **Outcome 1** (off-platform close): `resolveGhostOffPlatform(organic | matched)` —
  `matched` writes the distinct leakage-review audit action + takes the listing to
  `sold/rented_outside_platform`; `organic` is neutral (soft signal). Plus
  `findGhostIdentityMatches` (name/phone lookup against offers + leads on the same
  listing) to *help the agent decide* — no algorithm, no auto-decision.

### Terminal exit / attempt tracking (COUNT-derived, per decision)
Attempts are `CallCenterOnBehalfAction` rows with the new `ghost_call_attempt`
action type (logged via `logGhostCallAttempt`); the count is `COUNT(...)` — **no
denormalized counter**. Exit is enforced in two places: `logGhostCallAttempt`
(immediate at the 3rd attempt) and the cron (5-day backstop). Both notify the tenant
+ flag the listing idempotently.

---

## Commit 2 — premium-broker variance gate (§10)

### Tenant confirmation — and the reserve-lock redundancy (you asked to confirm)
**The §10 "tenant-confirmation message also triggers the `reserved` hard-lock" is
redundant with Phase 3 — so it stays confirmation-only, NOT re-wired.** Phase 3's
`applyTierTwoReserveOnTenantSigned` (agreements.ts) already takes `reserved` at
tenant-signature, which per §6 is the deliberate lock point and precedes close
(closing-amount entry). By the time the confirmation SMS goes out the listing is
already reserved. Re-wiring it would double-fire.

Mechanics:
- Premium-broker closes set `tenant_confirmation_status='pending'` and prompt the
  tenant ("Confirm the agreed monthly rent is X ETB"): portal `closeListingDeal`
  (SMS + in-app, best-effort, outside the close txn) and mobile `close_broker_deal`.
  **Discovery:** `close_broker_deal` is **premium-only** (it raises `not_premium`),
  so *every* mobile broker close is a premium close and always sets `pending` — the
  exact unmonitored population §10 targets. Sub-city-admin-attended / non-premium
  portal closes stay `not_required` (witnessed).
- Tenant answers via the `confirm_closing_amount` RPC (marketplace-app) →
  `confirmed | mismatch`, gated to the offer's tenant or the lead's prospect.

### Variance gate — one choke point in verifyDeal
Before `materializeVerifiedTransaction`, `verifyDeal` computes an integrity hold:
(a) `closing_price` >10% below `accepted_offer_amount`, or (b) an unresolved
premium confirmation (`pending`/`mismatch`). If held and no supervisor approval
(`variance_approved_at`) → blocks with a "routes to City Admin" conflict (doesn't
block outright). NULL accepted amount = no basis, never blocks (matches
`computeVariancePct`). The gate keys on `tenant_confirmation_status` itself (only
ever `pending` for premium closes), so it needs no broker-tier re-derivation.
`approveVarianceException(txnId, reason)` records the clearance — **city_admin /
super_admin only**, per your override (a level above the sub-city admin, since these
are the no-witness deals). Modeled on Objective 0's `verified_via` pattern.

### Metrics (queryable, no revocation)
`getBrokerIntegrityMetrics(brokerId)` — variance rate, tenant-confirmation mismatch
rate, dispute rate, from existing rows (manual-override verifications excluded from
variance so an override can't distort it). Oversight roles only. Read-only.

### Premium-revocation policy — FLAGGED, not built (open decision)
Per instruction, no automatic premium-status revocation was built. **The open
product decision:** is revocation automatic at a threshold (needs an alerting rule
on the metrics above) or always human review (dashboard only)? The metrics are ready
to feed either. Decide before building revocation.

---

## UI gaps deliberately deferred (flagged — thin follow-ups)
The backends are complete and type-clean; these are the remaining view wirings:
1. **Variance-approval control** for city_admin — `approveVarianceException` has no
   button yet (the finance `VerificationDetailView` is city_finance's screen; a
   city_admin affordance mirroring Objective 0's manual-override control is the
   natural home). Until then a held deal is cleared only by calling the action.
   This is the most important follow-up — a held deal has no in-product unblock yet.
2. **Broker-metrics panel** — `getBrokerIntegrityMetrics` has no page yet.
3. **Re-verification badge/filter** on the admin listings view for
   `reverification_flagged_at` (the flag is set + audited; just unsurfaced).

## Migration backlog / apply order (you deploy out of band)
Now **8 Prisma migrations** deep. New this phase, apply in order:
- `20260817120000_offer_sla_ghost_ladder` → then mobile
  `marketplace-app/db/2026-08-17-on-behalf-widen-ghost.sql`.
- `20260817140000_premium_variance_gate` → then mobile
  `marketplace-app/db/2026-08-17-confirm-closing-amount.sql` and
  `partner-app/db/2026-08-17-close-broker-deal-tenant-confirm.sql`.
Mobile SQL must land AFTER its Prisma migration (references the new enums/columns).

## Discoveries affecting later phases
- **Two SQL copies of the offer state machine** (`respond_offer` +
  `respond_offer_on_behalf`) — the §12 §5a auto-decline decision, if built, must
  touch both; the on-behalf copy is annotated to say so.
- **Ghost direction relies on `last_actor_role`** as the lossless encoder of the
  frozen awaiting direction — anything that mutates a ghost offer must preserve it.
- **Phase 8 offer→lead bridge** would let both close paths reach the real tenant for
  the confirmation prompt reliably (today the mobile close falls back to the lead's
  prospect; unresolvable cases hold → City Admin approval).

## Verification
`pnpm db:generate` clean; `@Gezalink/api` + `@Gezalink/portal` `tsc --noEmit` both
pass (only the pre-existing, unrelated `cache-revalidation.ts` error remains).
Migrations + mobile SQL written, **not applied**. Pre-existing unrelated working-tree
changes (incl. the `deal_price` schema hunk) kept out of both commits.
