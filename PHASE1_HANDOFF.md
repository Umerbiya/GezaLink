# Phase 1 Handoff — Commission-at-Verify + Offer-Linked Transactions

Scope implemented: audit top-10 items **#1** (commission timing), **#5** (closing vs.
accepted-offer amount co-location), and **#9** (close linked to an Offer). Nothing from
§4 (ghost ladder), §6 (two-tier reserve), §9 (agreement-code entity), §10 (premium
integrity gate), or §11 (call-center on-behalf) was touched — those are later phases.

One commit, one phase. Ledger entries and PayoutRequest rows remain append-only; this
phase changes **when** they are created (verification, not close) and never rewrites
existing rows.

---

## What changed

### 1. Commission materialization moved from close → verification (§9/§10, gap #1)

- **`packages/api/src/transactions.ts` `closeListingDeal`**: no longer creates
  `TransactionLedgerEntry` / `PayoutRequest` rows, no longer bumps broker
  `performance_rating`, no longer emits the `commission_credit` notification. It still
  **freezes** `commission_rule_id` + `total_commission` on the transaction (the immutable
  basis verification recomputes from). Removed the now-dead payee-resolution lookups,
  `NO_BROKER_SOURCES`, pct labels, and the broker `include`.
- **`packages/api/src/finance.ts` `verifyDeal`**: now the single place commission is
  materialized. It recomputes the split from the frozen rule + `closing_price`, resolves
  payees by the listing's denormalized geography, creates ledger + payout rows
  (broker/subcity → `pending`; city/company → `settled` + compensating `payout_debit`),
  bumps the broker rating, and notifies broker/subcity. `NO_BROKER_SOURCES` moved here.
- **`packages/api/src/finance.ts` `rejectDeal`**: unchanged logic; its payout-voiding
  `updateMany` is now a defensive no-op (a rejected deal never had commission rows). This
  is exactly the "reject ⇒ no rows ever existed" property, and it fell out of the
  reordering as expected.
- **Mobile `partner-app/db/2026-08-15-close-broker-deal-defer-commission.sql`**: rewrites
  `close_broker_deal` to match — freezes the rule, drops all ledger/payout inserts and the
  rating bump. Verification (portal `verifyDeal`) materializes commission for
  mobile-closed deals identically, since it recomputes from `commission_rule_id`.

**Net effect:** commission becomes payable only once City Finance flips
`DealVerificationStatus → verified`. The existing DealVerificationStatus gate is reused
as-is — no new "agreement verified" entity was built (that's Phase 2 / §9, which will
*replace* this gate).

### 2. Transaction ↔ Offer link + amount snapshot (§8/§1, gaps #5, #9)

- Schema (`ListingTransaction`): added `offer_id` (`@unique`, nullable, FK
  `ON DELETE RESTRICT`) and `accepted_offer_amount` (`Decimal(15,2)`). `closing_price`
  is untouched (still the §8 post-showing figure). Reverse relation `transaction` on
  `Offer`. New `AuditAction.deal_offer_backfill_required` enum value.
- Both close paths resolve the **single** accepted Offer for the listing, link it, and
  snapshot `Offer.current_amount → accepted_offer_amount`.
- Reads (`getTransaction` / `getTransactions`) expose `accepted_offer_amount` plus a
  derived, read-only `variance_pct` (`(closing − accepted)/accepted × 100`). It gates
  nothing — Phase 5 will build the supervisor gate on top of it.

### Migrations

- `20260815120000_txn_offer_link` — enum value + columns + FK + unique index.
- `20260815120100_txn_offer_backfill_flag` — flags legacy rows (separate migration because
  Postgres can't *use* a freshly-added enum value in the same transaction that adds it).

---

## Legacy-transaction backfill decision

**No `offer_id` was fabricated for historical rows.** The `offer_id` column is nullable at
the DB level precisely so pre-Phase-1 transactions survive. Migration `..._backfill_flag`
writes one append-only `audit_logs` row per legacy transaction
(`action = 'deal_offer_backfill_required'`, `actor_id = NULL`), giving ops a queryable
manual worklist:

```sql
SELECT entity_id FROM audit_logs WHERE action = 'deal_offer_backfill_required';
```

These need a human to determine the true accepted offer (or confirm the deal was genuinely
off-platform) and backfill `offer_id` / `accepted_offer_amount` by hand. The migration is
idempotent (skips already-flagged rows).

---

## The require-if-present decision (why offer_id is not hard-required yet)

Confirmed with the requester. Making `offer_id` a hard requirement **now** would freeze all
closing, because the offer subsystem and the close paths are structurally disconnected:

- Portal `closeListingDeal` requires `listing.status === 'active'`, but accepting an offer
  on a single-unit listing flips it to `reserved` — so a listing that *has* an on-platform
  accepted offer can't be closed via the portal path at all today.
- Mobile close is lead-based, and there is no Offer↔Lead bridge (gap #8, out of scope).

So Phase 1 uses **require-if-present**: link + snapshot when exactly one accepted offer
resolves; otherwise close still succeeds with `offer_id = NULL` and an audit flag
(`closed_without_offer` + reason `no_accepted_offer` | `ambiguous_accepted_offers`) in the
`listing_closeout_committed` audit row. Query un-offered closes via
`new_value->>'closed_without_offer' = 'true'`.

---

## Notes affecting later phases

- **Phase 2 (§9 agreement code):** the spec says the agreement-`verified` state will
  *replace* `DealVerificationStatus` as the commission gate. This phase deliberately hooks
  commission onto the **existing** `verifyDeal` (City-Finance financial verification). When
  Phase 2 introduces the real agreement-`verified` gate, move the materialization block out
  of `verifyDeal` into that new transition — it's already isolated in one place, so the
  move is mechanical. Don't build a parallel gate; retarget this one.
- **Phase 5 (variance gate):** `accepted_offer_amount` and `closing_price` are now
  co-located on every new transaction, and `variance_pct` is exposed read-only. The gate
  (`>~10% below accepted ⇒ supervisor approval before commission`) should sit **inside
  `verifyDeal`**, before the payout rows are created — that is now the single choke point
  where commission becomes real, which is the correct place to block it. Legacy + unbridged
  rows have `accepted_offer_amount = NULL`; the gate must treat NULL as "no comparison
  basis" (don't block), matching `computeVariancePct`.
- **Phase 8 (Offer→Lead bridge):** once acceptance creates a Lead and the close paths can
  reliably reach the accepted offer, flip require-if-present → hard-require (reject a close
  with no resolvable offer) and consider making `offer_id` `NOT NULL` after the legacy
  backfill worklist is cleared.
- **Status conflict to resolve in §6/§8 work:** the `reserved`-vs-`active` close-gating
  contradiction above is the reason single-unit on-platform accepted offers currently
  can't be closed. Two-tier reserve (§6) needs to reconcile this; flagged here because it
  directly limits how often `offer_id` gets populated in the meantime.

---

## Verification / follow-ups

- `pnpm db:generate` passes; workspace `pnpm type-check` — see final run.
- Migrations are written but **not applied** to the live DB (production history is
  baselined; apply with `prisma migrate deploy` at deploy time). The mobile SQL file must
  be applied by hand to the shared Supabase project per the `db/` convention.
- No unit tests exist for these two actions today; behavior verified by reading the
  reordered flow. Recommend an integration test asserting "reject ⇒ zero ledger/payout
  rows" and "verify ⇒ rows created once" before Phase 5 builds on the choke point.
