# Phase 6 Handoff — Offer→Lead Bridge + Dedup (§3), and the Path-1 close unblock

Five commits, each independently type-checked (`@Gezalink/api` + `@Gezalink/portal`,
only the pre-existing `cache-revalidation.ts` error). Migrations written, **not
applied** (you deploy out of band); mobile `db/*.sql` hand-applied per convention.
The pre-existing working-tree changes (`deal_price` schema hunk, marketplace/
saved-searches files, etc.) were kept out of every commit via targeted patches.

| Commit | Scope |
|---|---|
| `31ff4d4` (a) | Schema bridge (`Lead.source`, `Offer.lead_id`) + auto-Lead-on-accept + **exact** winner resolution |
| `409fa76` (b) | Active `(tenant, listing)` lead dedup, both directions |
| `42d55c0` (c) | Path-A mandatory-offer prompt + `submit_offer_on_behalf` |
| `89a0f32` (d) | Lister Verification Task entity + queue |
| `7c5e73d` (e) | Portal close-guard unblock (`active | under_offer | reserved`) |

## The two approved reads, as built

- **Dedup is application-level, not a DB constraint** — enforced in three write
  paths (mobile accept helper, portal `convertContactAttemptToLead`, and — by
  attaching to the lead — `submit_offer_on_behalf`), backed by a **non-unique**
  `leads(listing_id, authenticated_prospect_id)` index. Merge, not reject.
- **Lister Verification is a new table**, not a ghost-queue filter — the ghost
  queue is offer-anchored and the Path-A availability case has no offer.

## Architecture notes for whoever picks this up

- **Acceptance happens in SQL, not the portal.** The auto-Lead-on-accept lives in
  the mobile `respond_offer` / `respond_offer_on_behalf` accept branches, both
  calling one helper `_attach_or_create_offer_lead` (high-value only; §5a exits
  below threshold). That helper is the single dedup choke point (commit b made it
  merge-aware). The Path-B lead enters at `availability_confirmed` (skips
  qualification + availability, both implied by acceptance) and outranks cold
  `contact` leads in `getLeads` via a source bucket-rank sort.
- **The bridge is one FK: `Offer.lead_id`.** Agreement→winner is now
  `Agreement.lead_id → Offer(lead_id, accepted)` in both `agreements.ts` (Tier-2
  reserve) and `transactions.ts` (close); the Phase-3 tenant-phone match survives
  only as a legacy fallback for pre-bridge agreements.
- **`submit_offer_on_behalf` reuses the §11 path** (session-bound agent →
  `_require_call_center_agent` → a `call_center_on_behalf_actions` call record the
  `offer_events` row references), with a new `offer_submit` action type. It is
  **not** a second on-behalf mechanism. A guest lead with no registered profile is
  refused (`tenant_not_registered`) — offers need a real `tenant_id`.

## Deliverable question: is the reserved-blocks-portal-close blocker resolved?

**Yes — end to end, for the portal path.** Commit (e) relaxes
`closeListingDeal`'s `status === 'active'` guard to `active | under_offer |
reserved`. Audited: no reserved-specific check was needed — the agreement-code
consumption in the close tx (`validateAndConsumeAgreementCode`) ties the close to
the actual signed Agreement, and winner resolution excludes backup-queued rivals +
uses the exact lead↔offer link, so the reserve holder is precisely what closes.

**Nothing else discovered stands between an accepted offer and a closeable
transaction on the portal path.** The remaining close-tx gates are legitimate
business rules, not the blocker: an attached showing must be `completed`; a valid
allocated Agreement Code must consume; the closer must pass `resolveDealCloser`.
The **mobile** `close_broker_deal` was never blocked — it gates on the
`photo_uploaded` agreement + code, not listing status — so no mobile change was
needed. (I did **not** flip Phase 1's require-if-present to hard-require offer_id;
that's a deliberate future step once the legacy `offer_id = NULL` backfill worklist
is cleared — see below.)

## Running status of every Phase 1–6 flag

**Resolved this phase**
- ✅ *Winner-offer identification best-effort via tenant phone* (Phase 3) → now
  exact via `Offer.lead_id`.
- ✅ *`reserved`/`active` close-gating contradiction* (Phase 1) → close guard
  relaxed (commit e).
- ✅ *Ghost/availability lister-chase folded into the wrong abstraction* (§3 Obj 4)
  → own `ListerVerificationTask` entity + queue.

**Still open — flagged, out of this phase's scope**
- ⚠️ **`submitOfferOnBehalf` has an action but no button.** The portal action +
  RPC exist; no UI calls them yet. The natural home is the lead/showing detail
  ("tenant didn't submit — create on their behalf"). *Same class as the Phase 5
  ghost-queue-had-no-nav gap — wire a caller before considering §3 fully done.*
- ⚠️ **`markListerUnreachable` and `getContactAttemptDetail.live_offer` have no
  UI.** The availability step needs an "unreachable" button; the contact-attempt
  detail should render the surfaced live offer so the agent works it instead of
  qualifying afresh. Both are thin follow-ups.
- ⚠️ **Lister Verification has no SLA-expiry cron.** `sla_due_at` is set and the
  queue flags `overdue`, but nothing auto-escalates/auto-flags at expiry (contrast
  the ghost ladder's 3-attempt/5-day terminal exit). Optional follow-up cron.
- ⚠️ **`extendReservation` still has no portal caller** (Phase 4) — unchanged.
- ⚠️ **Mobile `confirm_closing_amount` still has no marketplace-app screen**
  (Phase 5) — unchanged; unconfirmed premium close still safely holds → variance
  approval.
- ⚠️ **Commission materialization still hangs off `verifyDeal`** (Phase 1/2 note)
  — when Phase 2's real agreement-`verified` gate lands, move the block there.
- ⚠️ **Legacy `offer_id = NULL` transactions** (Phase 1) — the
  `deal_offer_backfill_required` audit worklist is untouched; still needs manual
  backfill before `offer_id` can become `NOT NULL` / hard-required.
- ⚠️ **`resolved_overridden` reservation conflicts** (Phase 3) — a recorded
  decision, not an automatic reserve transfer; unchanged.
- ⚠️ **Migration backlog** is now larger: Phase 6 adds 3 Prisma migrations
  (`20260818120000_offer_lead_bridge`, `..130000_offer_submit_on_behalf`,
  `..140000_lister_verification_task`) and 3 mobile `db/*.sql`
  (`2026-08-18-offer-lead-bridge`, `2026-08-19-offer-lead-dedup`,
  `2026-08-20-submit-offer-on-behalf`). **Apply order:** the Prisma bridge
  migration (adds `offers.lead_id`, `leads.source`) must land before all three
  mobile files, and before `..140000` (which FKs `lister_verification_tasks` to
  offers/leads). `..130000` (the `offer_submit` enum value) must precede the mobile
  `submit-offer-on-behalf.sql`.

## Dedup residual race (accepted, by design)

App-level dedup can, in principle, still create two leads if two writes for the
same pair interleave (no DB unique constraint — the identity key is fuzzy and the
rule is merge). The non-unique index + per-path checks make it unlikely, not
impossible; this was the explicit trade accepted when choosing app-level over a
constraint. If it ever bites, the resolution is a background merge job, not a
unique index (which still can't express the guest/phone cases).
