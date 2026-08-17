# Phase 7 Handoff — Consolidation: wire the deferred "backend exists, no UI" surfaces

One commit `b46e707` (portal). Pure view-wiring on already-complete backends —
**no backend, DTO, schema, or migration changes this phase.** Portal `tsc --noEmit`
clean (0 errors). The long-standing pre-existing working-tree changes (the
listings video feature, marketplace files, `deal_price` hunk, etc.) were kept out
of the commit; see "Staging note" below.

## What was wired (four of the five flagged items)

| Item (origin) | Surface | Behaviour |
|---|---|---|
| `extendReservation` (Phase 4) | `ListingDetail.tsx` | "Extend reservation" action on a `reserved` listing (admins only) → dialog with a **mandatory verbal-consent note** + optional call reference → `extendReservation(id, consent, ref?)`. Disabled once `reservation_extension_used`. Shows the current `reserved_deadline_at`. `getListingDetail` already returned both reserve fields via `...listing`, so no backend change. |
| `submitOfferOnBehalf` (Phase 6) | new `OfferOnBehalfPanel.tsx`, in `LeadWorkflow` | Rendered when `showing_status === 'completed'` (Path-A "tenant visited, never offered"). Dialog (amount, occupants, move-in, optional lease months, **verbal consent**, call ref), prefilled from qualification. The RPC self-guards `offer_exists` / `lead_closed` / `tenant_not_registered`, so no offer-presence field was needed on the lead DTO. |
| `markListerUnreachable` (Phase 6) | `AvailabilityStep.tsx` | Third outcome button "Couldn't reach lister" in the verify block → opens a Lister Verification Task, **leaves the lead alive** (distinct from Unavailable, which closes it). |
| `getContactAttemptDetail.live_offer` (Phase 6 dedup) | `ContactAttemptDetail.tsx` | The DTO already carried `live_offer` but nothing rendered it (agent couldn't see it). Now a "Live offer already exists" notice card (status + amount) with an **Open existing lead** link when `lead_id` is set — so the agent works the existing offer instead of re-qualifying. |

## What was FLAGGED, not built (the fifth item — needs a design decision)

**`confirm_closing_amount` (Phase 5) — marketplace-app tenant screen. NOT wired.**
This is not pure wiring:
- The RPC is **write-only**. To show the tenant "Confirm the agreed monthly rent is
  X ETB" the app must first **read** the pending `listing_transactions` row (amount,
  listing). `marketplace-app` has **zero** `listing_transactions` access today — no
  repo method, no view, no RPC. A new mobile read path (SECURITY DEFINER read or
  RLS-scoped select) has to be **designed and authored** as a new dated `db/*.sql`.
- **Placement is a real UX decision**: notification deep-link vs. the existing
  `offers/[id]` screen vs. a new "my closings" screen. `marketplace-app` also carries
  an explicit "don't build feature screens until a phase calls for it" discipline.
- Until it lands, an unconfirmed premium close stays `pending` → holds at `verifyDeal`
  → routes to the City Admin variance-approval control (built in Phase 5 UI). **The
  path is safe, just slower.** Needs a scoped mini-phase, not a wiring pass.

## Staging note (so nothing of yours is lost)

`ListingDetail.tsx` had **pre-existing uncommitted work** (a listings walkthrough-
video feature: `video` prop, deal-price display, extra metadata badges) interleaved
with my reservation additions. The commit contains **only** the reservation hunks
(reapplied onto a clean HEAD copy, then the working tree restored). Your video
feature is **still present in the working tree, unstaged** — `git status` shows
`ListingDetail.tsx` as modified. Nothing was discarded.

---

## Handoff read-through — inconsistencies found across PHASE1–6 (report only, not fixed)

Per the request, I read PHASE1 → PHASE6 (+ PHASE5_UI) back to back. Findings:

1. **"Phase 8" is the old name for what shipped as Phase 6.** The offer→lead bridge
   is referred to as **"Phase 8"** in PHASE1 (§"Notes affecting later phases"),
   PHASE3 (Winner-offer discovery), and PHASE5 (Discoveries). It actually landed in
   **Phase 6** (`Offer.lead_id`, exact winner resolution). Pure numbering drift — the
   work is done, the forward-references just point at a phase number that never
   existed. Worth a find-and-replace if these docs stay canonical.

2. **PHASE3's suggested mechanism was superseded.** PHASE3 says *"Phase 8 should add
   a real `offer_id` onto the Agreement to make this exact."* Phase 6 instead added
   `Offer.lead_id` and resolves the winner via `Agreement.lead_id → Offer(lead_id,
   accepted)` — no `Agreement.offer_id` column was added. The **goal** (exact winner,
   not phone-match) was met; the specific column suggested was not the path taken.

3. **PHASE6 still lists the commission-materialization move as open, but Phase 2
   already landed the gate it's waiting on.** PHASE6's open-flags says *"Commission
   materialization still hangs off `verifyDeal` … when Phase 2's real agreement-
   `verified` gate lands, move the block there."* But **PHASE2 already shipped it** —
   consciously as a **merge** (verifyDeal now requires the Agreement at
   `photo_uploaded` and flips `Agreement.verified` + `verification_status` atomically
   before materializing), explicitly deciding *not* to create a separate transition to
   move the block to. So there is no pending "move" — the agreement-evidence gate and
   commission materialization are already the same choke point. This flag is stale;
   recommend closing it rather than actioning it.

4. **PHASE1's "reserved-vs-active close blocker" forward-note is now resolved.**
   PHASE1 flagged the contradiction as something "§6/§8 work needs to reconcile."
   Phase 6 (e) relaxed `closeListingDeal`'s guard to `active | under_offer |
   reserved`. Not a contradiction — just a predicted-fix note that has since been
   satisfied; PHASE6 records the resolution.

5. **PHASE5_UI's "STILL OPEN" items are partially overtaken by this phase.**
   PHASE5_UI lists `extendReservation` (portal) and `confirm_closing_amount` (mobile)
   as open. Phase 7 **closes `extendReservation`**; `confirm_closing_amount` remains
   open (flagged above). Expected doc-aging, noted for the record.

None of these are behavioural contradictions in the code — they're forward-reference
/ numbering / stale-TODO drift in the prose. I did not touch the docs; scope as you
see fit.

---

## Consolidated migration apply order (Phases 1–6 — verified against disk)

**Standing constraint:** you apply these out of band. Nothing here is applied by me.
Mobile `db/*.sql` are hand-applied to the shared Supabase project **after** their
backing Prisma migration. Order within a phase: Prisma first, then that phase's
mobile SQL. Phase 7 adds **no** migrations.

**Prisma (`prisma migrate deploy`, in this order — 11 migrations):**
1. `20260815120000_txn_offer_link` — (P1) txn↔offer link + columns
2. `20260815120100_txn_offer_backfill_flag` — (P1) legacy-row flag (separate: enum-use-in-same-txn)
3. `20260815130000_agreement_code_system` — (P2) agreement code + agreement entities
4. `20260815140000_verify_manual_override` — (Obj 0) audited manual-verification override
5. `20260815150000_two_tier_reserve` — (P3) under_offer/reserved + conflict
6. `20260816120000_call_center_on_behalf` — (P4) offer_events actor fields + call-record table
7. `20260817120000_offer_sla_ghost_ladder` — (P5) ghost ladder
8. `20260817140000_premium_variance_gate` — (P5) variance gate + tenant confirmation
9. `20260818120000_offer_lead_bridge` — (P6) `Offer.lead_id`, `Lead.source`
10. `20260818130000_offer_submit_on_behalf` — (P6) `offer_submit` enum value
11. `20260818140000_lister_verification_task` — (P6) Lister Verification Task table

**Mobile SQL (hand-apply after the Prisma migration of the same phase — 11 files):**
- **P1** → `partner-app/db/2026-08-15-close-broker-deal-defer-commission.sql`
- **P2** → `partner-app/db/2026-08-15-agreement-code-system.sql`
- **P3** → `marketplace-app/db/2026-08-16-two-tier-reserve.sql`,
  `partner-app/db/2026-08-16-two-tier-reserve-agreement.sql`
- **P4** → `marketplace-app/db/2026-08-16-call-center-on-behalf.sql`
- **P5** → `marketplace-app/db/2026-08-17-on-behalf-widen-ghost.sql`,
  `marketplace-app/db/2026-08-17-confirm-closing-amount.sql`,
  `partner-app/db/2026-08-17-close-broker-deal-tenant-confirm.sql`
- **P6** → `marketplace-app/db/2026-08-18-offer-lead-bridge.sql` (before dedup + before
  the P6 lister-verification Prisma FK), then
  `marketplace-app/db/2026-08-19-offer-lead-dedup.sql`, then
  `marketplace-app/db/2026-08-20-submit-offer-on-behalf.sql` (needs the `offer_submit`
  enum from Prisma #10 first)

**Cross-phase ordering that actually bites:**
- Prisma #9 (`offer_lead_bridge`, adds `offers.lead_id`) must precede **all** P6 mobile
  files **and** Prisma #11 (`lister_verification_task` FKs to offers/leads).
- Prisma #10 (`offer_submit` enum value) must precede the P6 mobile
  `submit-offer-on-behalf.sql`.
- Each phase's mobile SQL references columns/enums from that phase's Prisma migration —
  never apply a `db/*.sql` ahead of its migration.

---

## Running status of every open flag (Phases 1–7)

**Resolved this phase (Phase 7)**
- ✅ `extendReservation` portal caller (was open since Phase 4 / PHASE5_UI).
- ✅ `submitOfferOnBehalf` portal caller (was open since Phase 6).
- ✅ `markListerUnreachable` portal caller (was open since Phase 6).
- ✅ `getContactAttemptDetail.live_offer` now visible to the agent (was open since Phase 6).

**Still open — flagged, out of scope**
- ⚠️ **`confirm_closing_amount` marketplace-app screen** — needs a new mobile read
  path + screen + placement decision (see above). The one item from this pass that is
  design, not wiring.
- ⚠️ **Lister Verification SLA-expiry cron** (Phase 6) — `sla_due_at` is set and the
  queue flags overdue, but nothing auto-escalates at expiry. Optional.
- ⚠️ **Legacy `offer_id = NULL` backfill worklist** (Phase 1) — `deal_offer_backfill_required`
  audit rows still need manual backfill before `offer_id` can go `NOT NULL` /
  hard-required. (Also gated on the migrations actually being deployed — the worklist
  can't even be queried until then; see PHASE2.)
- ⚠️ **Flip require-if-present → hard-require `offer_id`** (Phase 1, "Phase 8" in that
  doc) — deferred until the backfill above is cleared.
- ⚠️ **Premium-revocation policy** (Phase 5) — automatic-at-threshold vs. human-review
  is an open product decision; metrics are ready to feed either.
- ⚠️ **`resolved_overridden` reservation conflicts** (Phase 3) — a recorded decision,
  not an automatic reserve transfer. Unchanged.
- ⚠️ **Stale doc flag** (finding #3 above) — PHASE6's "move commission to the
  agreement-verified gate" is already satisfied by Phase 2's merge; recommend closing
  the flag, no code action.
- ⚠️ **Offline agreement signature capture** (Phase 2) — only the fill/draft step is
  offline-first; signatures/photo are online-only. Follow-up only if low-signal areas
  need it.

## Verification
- Portal `npx tsc --noEmit` — **0 errors**.
- Commit `b46e707` isolates exactly 5 files (4 edited + 1 new `OfferOnBehalfPanel.tsx`);
  verified no pre-existing video/deal/marketplace lines leaked in.
- No migrations, no mobile SQL, no schema this phase.
