# Phase 9 — partner-app: stop writing bad data (B2, B1, C5, D7) + apply the SQL backlog

**Date:** 2026-08-25 · **Branch:** `portal-audit-fixes`
**Source of findings:** `aug_25_correction_audit.md` (+ `aug_25_workflow.md`).
**Supabase project:** `axsprpztosatvolqnyvm` (PropertyLink).

Scope was the audit's Phase 9 — **B2, B1, C5, D7** — plus one thing the plan did not
anticipate: the live database turned out to be ~15 hand-run SQL files behind, so Phase 8's
BLOCKER fixes were not actually in effect. **The whole backlog was applied.** No portal changes.
No Prisma migration — every column touched already exists.

---

## 0 — The backlog (found during Phase 9, not in the audit)

A read-only sweep of the live project found that **all Prisma schema was applied** —
`agreements`, `agreement_codes`, `call_center_on_behalf_actions`, `reservation_conflicts`,
`offers.backup_queued_at` / `.ghost_at` / `.last_actor_role` / `.lead_id`,
`listing_transactions.tenant_confirmation_status` / `.offer_id`, `listings.reserved_deadline_at`
/ `.is_single_unit`, `property_metadata.kitchens`, the `under_offer` enum value — but the
hand-run **function bodies** from 2026-08-07 onward were not.

| Was live | Consequence |
|---|---|
| `close_broker_deal` = the **2026-07-19** body | Still created `transaction_ledger_entries`, `payout_requests` and the `performance_rating` bump — i.e. the 2026-08-15 commission **deferral never took effect**, and neither did the Agreement-Code gate or `tenant_confirmation_status`. |
| `respond_offer` — pre-two-tier | Still **auto-declined rivals** on accept; no `under_offer`, no lead bridge, no ghost handling. Phase 8's A1 fix was inert. |
| `report_fall_through` — pre-two-tier | Phase 8's B3 fix was inert. |
| `submit_offer` | Rejected offers on `under_offer` listings. |
| `list_broker_deals` / `get_broker_deal` / `get_broker_dashboard` | Still INNER JOIN. Phase 8's A2 fix was inert. |
| `upsert_broker_listing` | No `deal_price` / kitchens / nearby fields. |
| `save_agreement_draft`, `_mark_agreement_signed`, `mark_agreement_*_signed`, `register_agreement_photo`, `respond_offer_on_behalf`, `_require_call_center_agent`, `_attach_or_create_offer_lead`, `confirm_closing_amount`, `submit_offer_on_behalf` | **Did not exist.** The entire partner-app Agreement surface would have failed on first call. |

Data volume was negligible (2 offers / 0 accepted, 0 agreements, 1 transaction, 3 payouts,
0 `company_payment_accounts`, 0 `agreement_codes`), so the backlog was applied in dependency
order via `psql` on `DIRECT_URL`. Every file is idempotent (`create or replace function`,
`add column if not exists`, `add value if not exists`, `drop index if exists`), and all applied
clean — the only output was expected "already exists, skipping" notices.

**Apply order used** (this is the replay order if it ever needs redoing):

```
marketplace-app/db/2026-08-16-two-tier-reserve.sql
marketplace-app/db/2026-08-16-call-center-on-behalf.sql
marketplace-app/db/2026-08-17-on-behalf-widen-ghost.sql
marketplace-app/db/2026-08-17-confirm-closing-amount.sql
marketplace-app/db/2026-08-18-offer-lead-bridge.sql
marketplace-app/db/2026-08-19-offer-lead-dedup.sql
marketplace-app/db/2026-08-20-submit-offer-on-behalf.sql
marketplace-app/db/2026-08-21-offer-owner-list-bucket-filter.sql
marketplace-app/db/2026-08-25-respond-offer-widen-ghost.sql        ← Phase 8 / A1
marketplace-app/db/2026-08-25-fall-through-backup-guard.sql        ← Phase 8 / B3
partner-app/db/2026-08-07-broker-listing-parity.sql
partner-app/db/2026-08-15-close-broker-deal-defer-commission.sql
partner-app/db/2026-08-15-agreement-code-system.sql
partner-app/db/2026-08-16-two-tier-reserve-agreement.sql
partner-app/db/2026-08-17-close-broker-deal-tenant-confirm.sql
partner-app/db/2026-08-25-broker-deals-left-join-payouts.sql       ← Phase 8 / A2
partner-app/db/2026-08-25-close-broker-deal-payment-account.sql    ← Phase 9 / B2 + B1
```

Ordering notes: `defer-commission` runs **before** `agreement-code-system` (the latter's
`close_broker_deal` builds on the former's body); `fall-through-backup-guard` runs **after**
`offer-owner-list-bucket-filter` (it re-emits `owner_list_offers` with `backup_queued_at`).

**Verified after applying**, by reading `pg_get_functiondef()` rather than trusting success:
`close_broker_deal` has `payment_account_id` **and** `tenant_confirmation_status` and **no**
`transaction_ledger_entries` / `payout_requests` / `performance_rating` — a combination that was
impossible before this phase; `respond_offer` contains `under_offer`, `ghost` and the lead bridge
but **not** `auto_declined`; `report_fall_through` carries the backup guard; the deal RPCs LEFT
JOIN; and all nine previously-missing functions exist.

---

## B2 — `payment_account_id` was sent by the client and discarded by the server

**Was:** the close screen has a full cascading Bank/Wallet picker and `services/deals.ts` sends
`payment_account_id`, but no `close_broker_deal` version since 2026-08-15 declared, validated or
inserted it. The Phase-1 rewrite was rebuilt from `2026-07-18-close-broker-deal-seller-fields.sql`
— which predates the payment-account work — and dropped the branch. Nobody noticed because an
unread key in a JSONB payload is silently ignored. Every mobile close since then wrote NULL, so
City Finance reconciled a bank reference against an unknown destination account, and the
`is_active` / `city_id` / kind validation was gone with it.

**Now:** `partner-app/db/2026-08-25-close-broker-deal-payment-account.sql` **(new)** — a full
re-emit of the 2026-08-17 body with the three lost pieces grafted back verbatim from
`2026-07-19-company-payment-accounts.sql` (`:60` declare, `:104-113` validate, `:155` insert
column), plus `payment_account_id` in the `listing_closeout_committed` audit payload.

Everything else is carried through unchanged — premium gate, Agreement Code validation +
consumption, the `backup_queued_at is null` offer resolution, the frozen commission basis,
`tenant_confirmation_status`, tenant/finance notifications, audit log. **The commission deferral
still holds: no ledger entries, no payout rows, no rating bump.**

> **Open, not a defect of this phase:** `company_payment_accounts` has **0 rows**, so the picker
> renders empty and `payment_account_id` stays NULL in practice until accounts are seeded per
> city. `agreement_codes` is also empty, which blocks any close (`unknown_code`). Both are
> operational setup, not code.

---

## B1 — no ETB value through a JS float

The offer path was always correct (`services/offers.ts` keeps a counter as a raw decimal string,
with an explicit "no-float rule" comment). The deal and listing paths never followed it: every
ETB value that reached `close_broker_deal` and `upsert_broker_listing` was round-tripped through
a double, and `formatEtb` `Math.round`ed the cents off a `Decimal(15,2)` commission before
display.

**New:** `partner-app/src/lib/money.ts` — money is a decimal **string** on the wire and an
integer number of **cents** in arithmetic. Conversion is done on the digits (no `parseFloat`, no
multiply-by-a-power-of-ten), so a `Decimal(15,2)` value round-trips exactly. `number` is exact
for integers to 2^53 — about 90 trillion ETB in cents — and `parseMoneyCents` returns `null`
rather than a wrong answer past that.

| Surface | Change |
|---|---|
| `services/deals.ts` | `closing_price` sent via `toMoneyPayload` (decimal string). `getDealCommissionPreview` takes a `string`; PostgREST coerces it to the RPC's `numeric` param — same mechanism `respond_offer`'s `p_counter_amount` already relies on. |
| `services/listings.ts` | `price` and `deal_price` sent as decimal strings. Non-money numerics (`bedrooms`, `area_sqm`, `floor`, …) deliberately still use `Number()` — out of B1's scope. |
| `close-deal/[leadId].tsx` | Validity gate is `isPositiveMoney`, not `Number(x) > 0`; the raw string goes to the debounced preview; the input normalizer is `sanitizeMoneyInput` (the old `replace(/[^0-9.]/g,'')` let `"1.2.3"` and `"10.999"` reach the server). |
| `listing/new.tsx` | `priceCents` / `dealPriceCents` from `parseMoneyCents`; the "deal price must be below asking" rule is now an exact integer comparison. |
| `offer/[id].tsx` | The 50% counter floor is derived in cents; the two `groupThousands(Number(...))` calls pass their strings straight through. |
| `lib/format.ts` | `groupThousands` and `formatEtb` are string-first and keep cents. Whole-birr amounts render identically, so the nine existing call sites are visually unchanged; `null`/`undefined` still renders `ETB 0` and only an unparseable value gives `ETB —`. |
| server | `get_deal_commission_preview` returns `total_commission` as `::text`, and `CommissionPreview.total_commission` is typed `string`. `close_broker_deal` extracts money in the body behind a format check instead of casting in the DECLARE block, so a malformed value raises the normal `invalid_input` rather than a raw 22P02 — and **>2 fraction digits is now rejected rather than silently rounded** into the `Decimal(15,2)` column. |

**Tests:** `partner-app/src/lib/__tests__/money.test.ts` — 9 tests covering parse/format/payload
round-trips, rejection of blank and malformed input, the safe-integer refusal, and a comparison
at a magnitude where a double comparison would give the wrong answer. Suite: 25/25 pass.

---

## C5 / D7 — `partner-app/db/README.md`

**New file.** `marketplace-app/db/` has had a maintained per-file index since it was created;
`partner-app/db/` had none, and root `CLAUDE.md` explicitly requires one. Its absence is the
*documented cause* of B2 — with nothing recording what each version added, every rewrite of
`close_broker_deal` (8 of them) was a manual re-derivation from whichever file the author
happened to open.

The README carries: the append-only rule and *why* (B2 told as the cautionary tale); the drift
record above; a chronological index of all 27 files; a **current-version map** for every
multiply-replaced function, which resolves **D7** (the superseded bodies stay — that is the
folder's convention — but re-running one out of order now has a stated consequence); and the list
of RPCs partner-app calls that live in `marketplace-app/db/` instead.

---

## Verification

```bash
cd partner-app && npx tsc --noEmit && npx eslint . && npm test
```

- `tsc`: clean apart from 4 pre-existing `@types/node` errors in the two older test files.
- `eslint`: 8 problems, **all pre-existing** — identical count with these changes stashed.
- `npm test`: 25/25 pass.

Live read-back after the backlog + Phase 9 apply: see §0. The decisive fingerprint is
`close_broker_deal` having `payment_account_id` **and** `tenant_confirmation_status` while having
**no** `transaction_ledger_entries`.

### Not yet done — needs a premium broker and some seed data

The end-to-end path (listing with cents → showing → Agreement → signatures → photo → close)
cannot run until `company_payment_accounts` and `agreement_codes` have rows. When they do, the
assertion is:

```sql
select closing_price, payment_account_id, total_commission,
       tenant_confirmation_status, verification_status, offer_id
from listing_transactions order by closed_at desc limit 1;
```

`payment_account_id` **non-null** (B2), `closing_price` exact to the cent (B1),
`tenant_confirmation_status = 'pending'`, and **no** `payout_requests` /
`transaction_ledger_entries` rows for it (commission still deferred). The deal should also appear
in the Deals tab's **pending** bucket immediately — Phase 8's A2 fix, now verifiable for the
first time.

---

## Deliberately out of scope

Flipping the money columns of `list_broker_deals`, `get_broker_deal`, `get_broker_dashboard`,
`list_broker_listings` and `get_broker_listing` to `::text`. Those return money through
`jsonb_build_object`, i.e. as JSON numbers, which are exact at any ETB magnitude (far under
2^53) — so the display defect B1 names is fully closed by the string-safe formatter alone. Three
of those five were rewritten by Phase 8 hours earlier; re-emitting them for belt-and-braces is
churn this phase does not need. `lib/format.ts` already accepts strings, so a later phase can
flip them with no client change.

**Next:** Phase 10 — A3, B8, A4, A5 (the broker has no route from an accepted offer to Agreement
or Close). Phase 8's and Phase 9's SQL is now live, so Phase 10 can be validated against the real
database.
