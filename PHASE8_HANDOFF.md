# Phase 8 — partner-app BLOCKER remediation (A1, A2, B3)

**Date:** 2026-08-25 · **Branch:** `portal-audit-fixes` · **Committed locally, not pushed.**
**Source of findings:** `aug_25_correction_audit.md` (+ `aug_25_workflow.md`).

Scope was the **three BLOCKER items only**. Every HIGH/MEDIUM/LOW finding is untouched and
still undecided. No portal changes. No Prisma migration — every column touched
(`offers.ghost_at`, `offers.backup_queued_at`, `listing_transactions.executed_by_id`,
`listing_transactions.total_commission`) already exists.

---

## A1 — a ghosted offer could not be answered by the broker

**Was:** the SLA cron flips an idle offer to `ghost` at T+48h.
`2026-08-17-on-behalf-widen-ghost.sql` made the *call-center* responder ghost-aware, but the
change was never mirrored onto the *self-serve* `respond_offer`, which still raised
`offer_closed`. partner-app compounded it: `isMyTurn` was `status === 'awaiting_owner'`, so the
whole action bar vanished. A broker who was on-site for two days lost the deal — the only exits
were a call-center agent acting on-behalf, or the 5-day / 3-attempt terminal expiry.

**Now:**

| File | Change |
|---|---|
| `marketplace-app/db/2026-08-25-respond-offer-widen-ghost.sql` **(new)** | `respond_offer` derives the awaited party for a `ghost` offer from `last_actor_role` (waiting party = last actor ⇒ awaited = opposite), accepts `ghost` in all three status-write `WHERE`s, and clears `ghost_at` on resolution — mirrored exactly from the on-behalf copy. Counter and decline also gain the accept branch's `where status in (...)` + `if not found` guard, which they never had. |
| `partner-app/src/app/offer/[id].tsx` | `isMyTurn` is now true for `ghost` **when `lastActorRole === 'tenant'`** — the same derivation the server does, so the bar never appears where the RPC would answer `not_your_turn`. An inline warning-toned note above the bar reads *"This offer went quiet — your response reopens it."* |

**Ghost bookkeeping.** `ghost_at` is the only ghost-specific field cleared. The ghost
call-attempt **count** lives on `call_center_on_behalf_actions`
(`action_type = 'ghost_call_attempt'`, read by `packages/api/src/ghost-offers.ts:47`) and is
audit trail — deliberately never deleted on re-engagement. `reminder_sent_at` re-arms
implicitly (the cron re-sends when `reminder_sent_at < updated_at`), so the `updated_at` bump is
sufficient.

**Parity.** `respond_offer` and `respond_offer_on_behalf` are two parallel copies of one state
machine that must stay in sync. The new file re-emits **both** — the on-behalf body verbatim from
`2026-08-18-offer-lead-bridge.sql`, only its header comment updated — so the parity contract is
stated once, next to both copies. Same approach the 08-18 file itself used. **No behavioral
change to `respond_offer_on_behalf`.**

---

## A2 — freshly-closed deals were invisible in the Deals tab and Dashboard

**Was:** `list_broker_deals`, `get_broker_deal` and `get_broker_dashboard.deals_pending` all
INNER JOINed `payout_requests`. The 2026-08-15 defer-commission rewrite deliberately stopped
creating that row at close (the portal's `verifyDeal` creates it now). So the `pending` bucket —
which filters `verification_status = 'pending_financial_verification'`, *by definition* the
window before any payout exists — could never return a row; `close-deal` redirected the broker
straight to "No deals here."; `deals_pending` was permanently `0`.

**Now:** `partner-app/db/2026-08-25-broker-deals-left-join-payouts.sql` **(new)**

- LEFT JOIN, driven from `listing_transactions`. The payee predicates
  (`pr.payee_id = b and pr.payout_type = 'broker'`) moved **into the join condition** — left in
  the `WHERE` they would silently re-filter the outer join back into an inner one.
- Scoping for pre-payout rows: `where pr.id is not null or t.executed_by_id = b`.
  `close_broker_deal` inserts `executed_by_id = b`, so this adds exactly the broker's own
  unverified closes and leaves the previous payout-based result set unchanged.
- `get_broker_deal`'s key now accepts **either** a payout id **or** a transaction id. The
  parameter keeps the name `p_payout_id` — renaming it is a PostgREST named-argument signature
  change (drop + recreate) for no functional gain.
- `get_broker_dashboard`: only `deals_pending` changed, counting off `listing_transactions`
  directly. Every other counter is payout-inherent and carried forward verbatim.

The bucket expression and the `p_bucket` filter needed **no change** — they were already
null-safe: `pending` keys on `t.verification_status` only (so it now returns rows pre-payout,
which is the fix), while `paid`/`active` key on `pr.status`, which is NULL pre-payout and
therefore correctly excluded.

**Client (data availability only — no new UI state was invented):**

| File | Change |
|---|---|
| `partner-app/src/types/index.ts` | `BrokerDeal.commission_amount` → `number \| null`. (`payout_id` and `commission_status` were already nullable.) |
| `partner-app/src/app/(tabs)/deals.tsx` | Navigates with `payout_id ?? transaction_id` — the old `item.payout_id &&` guard made pending cards inert. "Your Commission" renders *"Pending verification"* rather than `formatEtb(null)` → "ETB 0". The existing clock + **"Pending Financial Verification"** line is untouched; it finally has rows to render. |
| `partner-app/src/app/deal/[id].tsx` | Commission section shows the frozen `total_commission` plus *"Your share is worked out when City Finance verifies this deal"* when there's no payout yet. The `settled`-gated Commission Payment block is unchanged. |
| `partner-app/src/services/deals.ts` | `getBrokerDeal(dealId)` — renamed param + JSDoc noting it takes either id. |

`close-deal/[leadId].tsx` needed **no change** — its `router.replace('/(tabs)/deals?bucket=pending')`
now lands on the deal instead of an empty list.

---

## B3 — reporting a backup-queued offer's fall-through voided a live Tier-2 reserve

**Was:** `report_fall_through`'s only offer-level guard was `status = 'accepted'`; it then
branched on the **listing's** status. A backup-queued offer is still `accepted`, so reporting its
fall-through ran the Tier-2 collapse path — listing back to `active`, `reserved_at` /
`reserved_deadline_at` / `reservation_extension_used` **nulled**, and the whole backup queue
revived and notified — while the winning tenant's Agreement may already sit at `tenant_signed`.

**Now:** `marketplace-app/db/2026-08-25-fall-through-backup-guard.sql` **(new)**

- Fixed at the **state check**, not by hiding the button, since the root cause is in the shared
  RPC both apps call. The whole tier-aware reopen block (both branches, the reserve-field
  nulling, and the backup-revival loop) is now gated on
  `v_single and v_backup_queued is null`.
- The reserve holder is identified with the linkage the codebase already uses everywhere else:
  `backup_queued_at is null` — the same predicate `close_broker_deal` uses to resolve the winning
  offer (`2026-08-17-close-broker-deal-tenant-confirm.sql:111,114`).
- A backup's fall-through **still** transitions that offer to `fell_through` and writes its
  `offer_events` row: the report is recorded, not dropped.
- Counterparty and advisor notification copy branched — the old body asserted *"The listing is
  open again for new offers"*, which is false for a backup.
- Return gains an additive `'backup_queued'` boolean; existing keys unchanged.

**`close_broker_deal` is unaffected**, as required: it reads the same
`accepted AND backup_queued_at is null` predicate, and a backup offer moving to `fell_through`
simply drops out of its accepted-offer count.

**Additive read widening (same file):** `owner_list_offers` and `get_offer_thread` now return
`backup_queued_at`. Signatures unchanged, so both are plain `create or replace` — no DROP,
no PostgREST overload concern.

**Client:**

| File | Change |
|---|---|
| `partner-app/src/services/offers-map.ts`, `src/types/index.ts` | `backup_queued_at` → `backupQueuedAt` on `OwnerOffer` and `OfferThread`. |
| `partner-app/src/app/(tabs)/offers.tsx` | A backup-queued `accepted` offer renders **"Backup — another offer is reserved"** (`info` tone) instead of the green "Accepted". |
| `partner-app/src/app/offer/[id].tsx` | Chip reads **"Backup offer"**; the accepted card gains a line explaining another tenant signed first and this offer reactivates if that reservation lapses; the fall-through confirm dialog no longer promises the listing reopens. **The link itself stays** — a backup tenant's own arrangement genuinely can collapse, and that now correctly closes only their offer. |
| `partner-app/src/services/__tests__/offers.test.ts` | Fixtures + a new assertion that `backup_queued_at` survives the mapper. |

---

## ⚠️ A10 was PARTIALLY, not fully, addressed

Making B3's server fix legible required surfacing `backup_queued_at` in partner-app, which
overlaps audit item **A10 (No backup-queue indicator on offers, HIGH)**. What landed is the
minimum needed for the broker to understand the fix:

- ✅ `backup_queued_at` returned by `owner_list_offers` and `get_offer_thread`.
- ✅ A distinct badge and an explanatory line on the two offer surfaces.

**A10 remains OPEN** for everything else it asks for — queue position, reserve ETA / the 72h
countdown, backup counts per listing, and any notification to the broker when a backup revives.
Do not close A10 on the strength of this phase. Note also that the contact card still offers a
live "Call tenant" button on a backup-queued offer; that was left alone as an A10 decision, not a
B3 one.

---

## Files added (3) — all append-only, per the `db/` chronological-log convention

| New file | Supersedes |
|---|---|
| `marketplace-app/db/2026-08-25-respond-offer-widen-ghost.sql` | `respond_offer` and `respond_offer_on_behalf` from `2026-08-18-offer-lead-bridge.sql` (on-behalf body carried forward verbatim — comment-only change) |
| `marketplace-app/db/2026-08-25-fall-through-backup-guard.sql` | `report_fall_through` from `2026-08-16-two-tier-reserve.sql`; `owner_list_offers` from `2026-08-21-offer-owner-list-bucket-filter.sql`; `get_offer_thread` from `2026-08-09-offer-thread-contact-broker.sql` |
| `partner-app/db/2026-08-25-broker-deals-left-join-payouts.sql` | `list_broker_deals` from `2026-07-19-broker-deals-all-bucket.sql`; `get_broker_deal` from `2026-07-18-close-broker-deal-seller-fields.sql`; `get_broker_dashboard` from `2026-07-09-partner-broker-backend.sql` |

**No existing `db/` file was edited in place.** `marketplace-app/db/README.md` gained index rows
for the two new marketplace files.

### Apply order (NOT yet applied to the shared Supabase project)

All three are idempotent `create or replace`, function bodies only, and require no migration.
RLS was not touched and must stay enabled.

1. `marketplace-app/db/2026-08-25-respond-offer-widen-ghost.sql` — after `2026-08-18-offer-lead-bridge.sql`
2. `marketplace-app/db/2026-08-25-fall-through-backup-guard.sql` — after `2026-08-21-offer-owner-list-bucket-filter.sql`
3. `partner-app/db/2026-08-25-broker-deals-left-join-payouts.sql` — any time after `2026-08-17-close-broker-deal-tenant-confirm.sql`

Files 2 and 3 are additive on the read side; **deploy the SQL before or with the app build**, since
the new client code reads `backup_queued_at` (it degrades safely — the mappers coalesce a missing
field to `null`, which just renders the pre-fix "Accepted" badge).

---

## Verification run

| Check | Result |
|---|---|
| `cd partner-app && npx tsc --noEmit` | Clean for all changed code. 4 pre-existing errors remain, all `TS2591 Cannot find name 'node:test' / 'node:assert/strict'` on lines 1–2 of the two test files (missing `@types/node`) — untouched by this phase. |
| `cd partner-app && npx eslint .` | The changed files are clean (1 pre-existing warning in `services/video-upload.ts`). The repo's 5 other lint errors are all in files this phase did not touch (`listing/new.tsx`, `components/map-picker.tsx`, …). |
| `node --import tsx --test src/services/__tests__/offers.test.ts` | **6/6 pass**, including the new backup-queue mapper test. |
| SQL | Validated by reading against the superseded bodies. **Not executed** — nothing was applied to the shared Supabase project in this phase, and RLS was not disabled. |

### Traces to confirm on first apply (not run against a live DB)

1. **A1** — a `ghost` offer with `last_actor_role = 'tenant'`: broker's accept / counter / decline
   succeeds, `ghost_at` is cleared, `status` leaves `ghost`. The mirror case
   (`last_actor_role = 'owner'`, i.e. the tenant is the awaited party) must still raise
   `not_your_turn` for the broker, and the app must not show the action bar for it.
2. **A2** — a broker with one just-closed transaction and zero payout rows:
   `list_broker_deals('pending')` returns one row with `payout_id: null`, `bucket: 'pending'`,
   `commission_amount: null`, a populated `total_commission`; `get_broker_dashboard.deals_pending`
   is `1`; opening the card with the transaction id resolves in `get_broker_deal`.
3. **B3** — `report_fall_through` on an offer with `backup_queued_at` set: that offer becomes
   `fell_through`, `listings.status` stays `reserved`, `reserved_deadline_at` is unchanged, and
   **zero** `reservation_lapsed` notifications are written. Then the same call on the
   reserve-holding offer (`backup_queued_at is null`) must still collapse the reserve and revive
   the queue exactly as before.

---

## Noted, deliberately not acted on

- `marketplace-app/db/README.md`'s index has **no rows** for `2026-08-18-offer-lead-bridge.sql`,
  `2026-08-19-offer-lead-dedup.sql` or `2026-08-20-submit-offer-on-behalf.sql`. Only the two
  files this phase added were indexed. Worth a follow-up — it is the same missing-index risk
  audit **C5** names as the cause of the B2 regression class.
- Everything else in the audit: **A3–A9, A11–A13, B1, B2, B4–B10, C1–C6, D1–D5** are untouched
  and undecided, per the phase brief. In particular `payment_account_id` (B2), `under_offer`
  labeling (C1) and the `reserved` label drift (C2) were explicitly out of scope.
