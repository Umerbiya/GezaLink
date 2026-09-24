# partner-app Correction Audit — 2026-08-25

**Scope:** `partner-app/` only (`src/**`, `db/**`). Read-only — nothing was changed.
**Branch:** `portal-audit-fixes`
**Method:** every finding below was reached by reading the actual file and tracing the
import / RPC call site. Anything not directly confirmed by reading code is prefixed
**[INFERRED]**. Cross-app files (`marketplace-app/db/*`, `packages/api/*`) are cited only
where they define an RPC partner-app calls, or where partner-app is the surface that
reaches them.

> Note on paths: the task named `apps/partner-app`. The app actually lives at repo-root
> `partner-app/` (it is not a pnpm workspace member — see root `CLAUDE.md`). All paths below
> are the real ones.

---

## Fix status (updated 2026-08-25, after Phase 9)

The audit body below is unchanged from the original read-only pass. Status markers and the
implementation order at the end were appended afterwards.

| Marker | Meaning |
|---|---|
| ✅ **FIXED** | Landed and verified. The phase that fixed it is named on the item. |
| ⚠️ **PARTIAL** | Some of it landed as a side effect of another fix. **Do not close it.** |
| *(unmarked)* | Open and undecided. |

**Phase 8 (commit `d6e2b4d`) closed all three BLOCKERs** — A1, A2, B3 — and partially touched A10.
**Phase 9 closed B2, B1, C5 and D7**, and — the part the audit did not anticipate — discovered that
the live Supabase project was ~15 hand-run SQL files behind, so *Phase 8's fixes were inert*. The
whole backlog was applied in dependency order and verified. See `PHASE9_HANDOFF.md` for the drift
inventory, the apply order and the read-backs; `PHASE8_HANDOFF.md` for Phase 8's supersession map.

**All partner-app / marketplace-app SQL in the repo is now applied to the shared project.**

---

## Quick verdict on the two "did it survive?" questions

| Question | Answer |
|---|---|
| Did the **2026-08-15 defer-commission** rewrite survive into the current `close_broker_deal`? | **YES — confirmed.** `partner-app/db/2026-08-17-close-broker-deal-tenant-confirm.sql` writes no `transaction_ledger_entries`, no `payout_requests`, and no `performance_rating` bump. It freezes `total_commission` + `commission_rule_id` only. |
| Did the **Phase-2 agreement-code** logic survive the later rewrites? | **YES — confirmed.** Code lookup → `voided` / `consumed_on_deal` / `wrong_owner` checks → `no_agreement_for_actor` gate → `consumed_on_deal` update + `code_consumed` event are all present in the 2026-08-17 version. |
| Did **everything else** survive? | **NO.** `payment_account_id` validation + persistence, present in `2026-07-19-company-payment-accounts.sql`, was silently dropped by the 2026-08-15 rewrite and never restored. See **B2** — ✅ **restored in Phase 9.** |

---

## A. MISSING

### A1. A ghosted offer cannot be answered from partner-app at all — BLOCKER ✅ FIXED (Phase 8)
**Files:** `partner-app/src/app/offer/[id].tsx:200`; `partner-app/src/services/offers.ts:76-88`;
RPC: `marketplace-app/db/2026-08-18-offer-lead-bridge.sql:132`

Two independent blocks, both confirmed:

1. **UI:** `const isMyTurn = thread.status === 'awaiting_owner' && thread.viewerRole === 'owner'`.
   The whole `StickyFormFooter` action bar (Accept / Counter / Decline) is rendered only when
   `isMyTurn`. Once the SLA cron flips the offer to `ghost` at 48h, `status` is no longer
   `awaiting_owner`, so the broker gets a grey **"Following up"** chip and **zero actions**.
2. **RPC:** `respond_offer` — the *self-serve* path partner-app calls — still guards
   `if v_status not in ('awaiting_owner', 'awaiting_tenant') then raise exception 'offer_closed'`.
   Only `respond_offer_on_behalf` was widened for ghost
   (`marketplace-app/db/2026-08-17-on-behalf-widen-ghost.sql`, which explicitly documents
   *"the status-write WHERE accepts `ghost`"* — a change that was never mirrored onto
   `respond_offer`).

**Why it matters:** spec item 3 requires exactly this — a broker responding to an
already-ghosted offer must not break. Today the ghost ladder *removes* the broker from the
transaction permanently: the only way out of `ghost` is a call-center agent using
`respond_offer_on_behalf`, or the 5-day/3-attempt backstop terminating the offer as
`expired`. A broker who was simply on-site for two days loses the deal.

**Severity: BLOCKER** — ✅ **FIXED in Phase 8.**
`marketplace-app/db/2026-08-25-respond-offer-widen-ghost.sql` widens `respond_offer`: the awaited
party for a `ghost` offer is derived from `last_actor_role`, all three status-write `WHERE`s accept
`ghost`, and resolving clears `ghost_at` — mirrored exactly from the on-behalf copy, whose body is
re-emitted verbatim in the same file so one parity contract covers both. Counter and decline also
gained the accept branch's `if not found` guard. `offer/[id].tsx`'s `isMyTurn` now returns for
`ghost` **when `lastActorRole === 'tenant'`** (same derivation as the server, so the bar never shows
where the RPC would answer `not_your_turn`), with an inline "This offer went quiet" note.

---

### A2. Freshly-closed deals are invisible in the Deals tab and the Dashboard — BLOCKER ✅ FIXED (Phase 8)
**Files:** `partner-app/db/2026-07-19-broker-deals-all-bucket.sql` (`list_broker_deals`),
`partner-app/db/2026-07-11-broker-deals-total-commission.sql` (`get_broker_deal`),
`partner-app/db/2026-07-09-partner-broker-backend.sql:232-249` (`get_broker_dashboard`);
consumer: `partner-app/src/app/(tabs)/deals.tsx`, `partner-app/src/app/close-deal/[leadId].tsx:118`

All three read RPCs are built as **`from public.payout_requests pr join public.listing_transactions t …`** —
an INNER join. Before Phase 1, `close_broker_deal` created the `payout_requests` row itself
(`2026-07-19-company-payment-accounts.sql:580`). The 2026-08-15 defer-commission rewrite
**deliberately removed that insert** — payouts are now created only by the portal's
`verifyDeal` (`packages/api/src/finance.ts`).

Confirmed consequences:
- `list_broker_deals('pending')` filters `t.verification_status = 'pending_financial_verification'`,
  which is *by definition* the window in which no payout row exists → **the `pending` bucket can
  never return a row.**
- `close-deal/[leadId].tsx:118` does `router.replace('/(tabs)/deals?bucket=pending')` immediately
  after a successful close. The broker lands on **"No deals here."**
- `get_broker_dashboard`'s `deals_pending` counter is permanently `0` for the same reason.

**Why it matters:** the read side of the Phase-1 commission-deferral rewrite was never
updated. This is the same class of near-miss the audit brief warned about, and it makes the
entire post-close state unobservable to the broker.

**Severity: BLOCKER** — ✅ **FIXED in Phase 8.**
`partner-app/db/2026-08-25-broker-deals-left-join-payouts.sql` converts all three RPCs to a LEFT
JOIN driven from `listing_transactions`, with the payee predicates moved **into** the join condition
(in the `WHERE` they would re-filter the outer join back to an inner one). Pre-payout rows scope on
`t.executed_by_id = b`. `get_broker_deal` now accepts a payout id **or** a transaction id;
`deals_pending` counts off `listing_transactions` directly. The bucket expression and `p_bucket`
filter needed no change — already null-safe. Client renders the existing "Pending Financial
Verification" copy for the now-nullable commission fields; `close-deal`'s redirect needed no change.

---

### A3. No path from an accepted offer to the Agreement or Deal Closure
**Files:** `partner-app/src/app/offer/[id].tsx` (whole file); the only `/agreement/` link in the
app is `partner-app/src/app/showing/[id].tsx:142`

Confirmed by grep: `grep -rn "/agreement/" partner-app/src` returns exactly one hit — the
"Fill Agreement" button on a **completed showing with outcome `interested`**. `close-deal/` has
two entry points, both also on that same showing screen (`showing/[id].tsx:150`, and the
post-outcome alert at `:88`).

The offer thread screen offers only: contact card, fall-through link, timeline. It has no
lead id (`get_offer_thread` doesn't return one) and no Agreement/Close CTA.

**Why it matters:** Phase 6 (`marketplace-app/db/2026-08-18-offer-lead-bridge.sql`) added
`_attach_or_create_offer_lead` so that accepting an offer *auto-creates a warm Lead* — Path B.
That lead exists in the database and is closeable, but **partner-app has no screen that can
reach it**. A premium broker whose deal came through the offer flow rather than a booked
showing has no route to Fill Agreement or Close Deal.

**Severity: HIGH**

---

### A4. No server-side read of an in-flight Agreement
**Files:** `partner-app/src/services/agreements.ts` (no read function),
`partner-app/src/lib/agreement-draft-store.ts`, `partner-app/db/2026-08-15-agreement-code-system.sql`

The mobile Agreement surface is write-only: `save_agreement_draft`,
`mark_agreement_tenant_signed`, `mark_agreement_owner_signed`, `register_agreement_photo`.
There is **no `get_agreement` / `list_my_agreements` RPC** and no service wrapper for one.

`partner-app/src/app/agreement/[listingId].tsx:96` derives the entire stage machine from
`draft?.serverStatus` — a field that only exists in AsyncStorage and is only written by
`markDraftSynced` on the device that created the draft.

Confirmed consequences: reinstalling the app, switching device, or clearing storage strands
an Agreement that is `filled`/`tenant_signed` server-side — the broker sees a blank form,
creates a *second* `client_draft_id`, and the original agreement (and its Tier-2 reserve) is
unreachable from mobile.

**Severity: HIGH**

---

### A5. Offline drafts only sync while the Agreement screen is mounted
**File:** `partner-app/src/app/agreement/[listingId].tsx:90-96`

`syncAllPendingAgreementDrafts()` and the `AppState` "active" listener are registered inside
that screen's `useEffect`. `partner-app/src/app/_layout.tsx` does **not** call the sync.
Confirmed by grep — the only two call sites of `syncAllPendingAgreementDrafts` are both in
`agreement/[listingId].tsx`.

A broker who fills an agreement offline and closes the app will not sync it until they
re-open **that specific listing's** agreement screen.

**Severity: MEDIUM**

---

### A6. The §10 tenant-confirmation hold is invisible to the broker
**Files:** `partner-app/db/2026-08-17-close-broker-deal-tenant-confirm.sql` (sets
`tenant_confirmation_status = 'pending'`); `partner-app/src/app/close-deal/[leadId].tsx:117`;
`partner-app/src/app/deal/[id].tsx`; `partner-app/src/types/index.ts` (`BrokerDeal`)

The RPC now stamps every premium mobile close as `tenant_confirmation_status = 'pending'`, and
`packages/api/src/finance.ts:38-48` (`integrityHoldReason`) **blocks commission
materialization** while it is `pending` or `mismatch`.

partner-app shows none of it:
- `BrokerDeal` (types/index.ts) has no `tenant_confirmation_status` field, and neither
  `list_broker_deals` nor `get_broker_deal` selects it.
- `close-deal/[leadId].tsx:117` tells the broker *"City Finance will verify and activate your
  commission"* — no mention that the tenant must confirm first.

**Why it matters:** the broker cannot tell a slow finance queue from a tenant who hasn't
tapped confirm, and has no prompt to go nudge the tenant. Directly undercuts the Phase-5 §10
control.

**Severity: HIGH**

---

### A7. No variance warning before submitting a below-offer closing price
**Files:** `partner-app/src/app/close-deal/[leadId].tsx:100-113` (validation);
`packages/api/src/finance.ts:20-22` (`VARIANCE_MIN_RATIO = 0.9`)

The portal holds commission when `closing_price < accepted_offer_amount × 0.9`. The mobile
close form validates only `Number(form.closing_price) > 0` plus field presence; it never
fetches the accepted offer amount, never compares, and never warns.

A broker types a figure 15% under the accepted offer, submits, and learns days later — via a
channel partner-app doesn't surface (see A6) — that a City Admin variance approval is now
required.

**Severity: MEDIUM–HIGH**

---

### A8. The accepted offer amount is never shown at Deal Closure
**File:** `partner-app/src/app/close-deal/[leadId].tsx`

`close_broker_deal` resolves and snapshots `offer_id` / `accepted_offer_amount` server-side
(§1/§8 Phase 1), but the form gives the broker no reference figure — no "accepted offer:
ETB X" line, no prefill. The one number the entire integrity model compares against is the one
number the broker cannot see while typing.

**Severity: MEDIUM**

---

### A9. Zero awareness of the 72h reserve TTL / one-time extension
**Confirmed by grep across all of `partner-app/src`:** no reference to `reserved_deadline_at`,
`reserved_at`, `reservation_extension_used`, or `extendReservation`.

`partner-app/db/2026-08-16-two-tier-reserve-agreement.sql:74` sets
`reserved_deadline_at = p_occurred_at + interval '72 hours'` at the tenant's signature — i.e.
**partner-app itself is the trigger** — yet the agreement screen that fires it says nothing
about a clock starting, and no listing/deal screen shows the remaining time.
`packages/api/src/cron/reserve-expiry.ts` will silently reopen the listing at T+72h and revive
the rival backup queue.

**Severity: HIGH**

---

### A10. No backup-queue indicator on offers ⚠️ PARTIAL (Phase 8) — STILL OPEN
**Files:** `marketplace-app/db/2026-08-21-offer-owner-list-bucket-filter.sql:38-45`
(`owner_list_offers` SELECT list), `marketplace-app/db/2026-08-09-offer-thread-contact-broker.sql`
(`get_offer_thread` SELECT list); consumers `partner-app/src/services/offers-map.ts`,
`partner-app/src/app/(tabs)/offers.tsx:31-49`, `partner-app/src/app/offer/[id].tsx:57-75`

Neither read RPC returns `backup_queued_at`, so `OwnerOfferRow` / `OfferThreadRow` don't carry
it and both status chips render a backup-queued offer as a plain green **"Accepted"** with a
live "Call tenant" button — while its SLA is suspended and a different tenant holds the
reserve. This is precisely the "stale active state" spec item 4 warns about, and it directly
enables **B3** below.

**Severity: HIGH** — ⚠️ **PARTIALLY addressed in Phase 8, as a side effect of B3. Do not close.**

Landed: `owner_list_offers` and `get_offer_thread` now return `backup_queued_at` (additive, in
`marketplace-app/db/2026-08-25-fall-through-backup-guard.sql`), it is mapped through
`offers-map.ts` → `OwnerOffer` / `OfferThread`, and a backup-queued `accepted` offer renders a
distinct badge plus an explanatory line instead of the plain green "Accepted". That is the minimum
needed to make B3's server fix legible.

**Still open:** queue position, the 72h reserve ETA / countdown (overlaps **A9**), backup counts per
listing, any notification to the broker when a backup revives, and the live "Call tenant" button
that a backup-queued offer still offers on its contact card.

---

### A11. No offer-pressure signal, and Offers is hidden for the brokers who need it most
**Files:** `partner-app/src/app/(tabs)/_layout.tsx:76-83`, `partner-app/src/app/(tabs)/index.tsx`

- The tab layout sets `href: null` on the Offers tab for **premium brokers** (to make room for
  Schedule); it is reachable only via `(tabs)/account.tsx:171`.
- The Dashboard (`(tabs)/index.tsx`) has Commission Summary, Deals-by-status and
  Listings-summary tiles — and **no offers tile at all**. `DashboardStats`
  (`types/index.ts`) has no offer counters and `get_broker_dashboard` computes none.

With a 12h SMS / 48h ghost ladder now governing offers (A1), burying the primary offer surface
two taps deep behind an account menu, with no unread/action-needed count anywhere, is a direct
contributor to ghosting.

**Severity: MEDIUM**

---

### A12. In-app notification taps on offer notifications go nowhere
**Files:** `partner-app/src/app/notifications.tsx:63` vs
`partner-app/src/providers/push-provider.tsx:44-56`

Every offer notification writes `deep_link = '/offers/' || offer_id` (27 occurrences across
`marketplace-app/db/*.sql`). partner-app's detail route is the **singular** `/offer/[id]`.

`push-provider.tsx` knows this and normalizes: `raw.replace(/^\/offers\//, '/offer/')`.
`notifications.tsx:63` does **not** — it calls `router.push(n.deep_link as never)` raw. Tapping
an offer row in the in-app notification centre navigates to a non-existent route.

**Severity: MEDIUM**

---

### A13. Agreement codes must be typed blind
**Files:** `partner-app/src/app/close-deal/[leadId].tsx:243-256`;
`packages/api/src/agreement-codes.ts` (`listCodeInventory`, `allocateCode` — both Next.js
Server Actions, uncallable from Expo)

The broker hand-types a serial (`GZ-2026-000123`) into a free-text field. There is no mobile
RPC that answers *"which codes are allocated to me, and which are still unconsumed?"* — the
four failure modes (`unknown_code`, `code_voided`, `code_already_consumed`, `wrong_owner`) are
all discovered only on submit, after the whole 10-field form is filled.

**Severity: MEDIUM**

---

### A14. `confirm_closing_amount` — correctly absent (no action needed)
**Confirmed:** `confirm_closing_amount` is defined in
`marketplace-app/db/2026-08-17-confirm-closing-amount.sql` and is **tenant-facing**. It does
not appear anywhere in `partner-app/src` or `partner-app/db`. That is correct — the broker is
the *reported* party under §10, and giving the broker a confirm surface would defeat the
control. **No missing surface here.** The only related gap is the read-side visibility covered
in **A6**.

**Severity: n/a (verified correct)**

---

## B. UNNECESSARY / WRONG

### B1. ETB money goes through JS floats on every write and every render ✅ FIXED (Phase 9)
**Files:**
- `partner-app/src/services/deals.ts:31` — `closing_price: Number(values.closing_price)`
- `partner-app/src/services/deals.ts:22` — `getDealCommissionPreview(…, closingPrice: number, …)`
- `partner-app/src/services/listings.ts:27,45` — `price: Number(...)`, `deal_price: Number(...)`
- `partner-app/src/lib/format.ts:15,4` — `formatEtb` does `Number(amount)` then
  `Math.abs(Math.round(n))`
- `partner-app/src/app/close-deal/[leadId].tsx:202` — `commissionPreview.total_commission.toLocaleString()`
- `partner-app/src/app/offer/[id].tsx:202` — `Math.round(Number(thread.listingPrice) * 0.5)`

The offer path was built correctly — `respondToOffer` keeps the counter as a raw digit
**string** (`offers.ts:76-88`) and `offers-map.ts` preserves every amount as a string, with an
explicit "no-float rule" comment. **The deal/listing path did not follow it.** Every ETB value
that reaches `close_broker_deal` and `upsert_broker_listing` is round-tripped through a
double, and `formatEtb` silently `Math.round`s away the cents of a `Decimal(15,2)` commission
figure before display.

`toLocaleString()` at close-deal:202 is additionally inconsistent with the rest of the app
(everything else uses the Hermes-safe `groupThousands`) and locale-dependent.

**Why it matters:** violates the locked `Decimal(15,2)` / decimal.js rule on the exact values
that drive commission.

**Severity: HIGH** (write path), MEDIUM (display path) — ✅ **FIXED in Phase 9, both halves.**
New `partner-app/src/lib/money.ts`: money is a decimal **string** on the wire and an integer number
of **cents** in arithmetic, converted on the digits (no `parseFloat`, no multiply-by-a-power-of-ten),
so a `Decimal(15,2)` value round-trips exactly. `services/deals.ts` and `services/listings.ts` send
`closing_price` / `price` / `deal_price` as strings via `toMoneyPayload`; `getDealCommissionPreview`
takes a string (PostgREST coerces it to the `numeric` param — the same mechanism `p_counter_amount`
already used). Form gates and the 50% counter floor are exact integer-cents comparisons.
`groupThousands` / `formatEtb` are string-first and keep cents; whole-birr amounts render
identically, so all nine call sites are visually unchanged. `close-deal:202`'s locale-dependent
`toLocaleString()` is gone. Server half in
`partner-app/db/2026-08-25-close-broker-deal-payment-account.sql`: `get_deal_commission_preview`
returns `total_commission` as `::text`, and `close_broker_deal` extracts money in the body behind a
format check — so a malformed value raises the normal `invalid_input` instead of a raw 22P02, and
**>2 fraction digits is rejected rather than silently rounded** into the column. Covered by
`src/lib/__tests__/money.test.ts` (9 tests).

**Deliberately not done:** flipping the money columns of `list_broker_deals` / `get_broker_deal` /
`get_broker_dashboard` / `list_broker_listings` / `get_broker_listing` to `::text`. They return
money as JSON numbers, exact at any ETB magnitude, so the display defect is closed by the
string-safe formatter alone; `format.ts` already accepts strings if a later phase flips them.

---

### B2. `payment_account_id` is sent by the client and silently discarded by the server — CONFIRMED REGRESSION ✅ FIXED (Phase 9)
**Files:** `partner-app/src/services/deals.ts:38` (client sends it),
`partner-app/src/types/index.ts` (`DealClosureValues.payment_account_id`),
`partner-app/src/app/close-deal/[leadId].tsx:216-241` (full cascading Bank/Wallet picker UI),
`partner-app/db/2026-07-19-company-payment-accounts.sql:60,104-113,155` (the version that
handled it) vs `partner-app/db/2026-08-17-close-broker-deal-tenant-confirm.sql` (current).

Traced across all 8 `close_broker_deal` versions:

| Version | `v_pay_account_id` declared? | Validated? | In the INSERT column list? |
|---|---|---|---|
| `2026-07-19-company-payment-accounts.sql` | yes (`:60`) | yes — active + city match + kind match (`:104-113`) | **yes** (`:155`) |
| `2026-08-15-close-broker-deal-defer-commission.sql` | **no** | **no** | **no** (`:142`) |
| `2026-08-15-agreement-code-system.sql` | no | no | no |
| `2026-08-16-two-tier-reserve-agreement.sql` | no | no | no |
| `2026-08-17-close-broker-deal-tenant-confirm.sql` (live) | **no** | **no** | **no** |

The Phase-1 rewrite rebuilt the function from `2026-07-18-close-broker-deal-seller-fields.sql`
(which predates the payment-account work) and dropped the branch. Nobody noticed because the
client keeps sending the key in the JSONB payload, where an unread key is simply ignored.

**Why it matters:** the broker picks the exact company bank/wallet account they told the
buyer to pay into, and it is thrown away. `listing_transactions.payment_account_id` is NULL on
every mobile close since 2026-08-15, so City Finance reconciles a bank reference against an
unknown destination account. The `is_active` / `city_id` / kind validation is gone too — the
picker is now purely decorative.

**Severity: HIGH** — ✅ **FIXED in Phase 9.**
`partner-app/db/2026-08-25-close-broker-deal-payment-account.sql` re-emits the 2026-08-17 body in
full (append-only, per the folder convention) with the three lost pieces grafted back verbatim from
`2026-07-19-company-payment-accounts.sql` — the `v_pay_account_id` declaration (`:60`), the
active / city-match / kind-match validation (`:104-113`) and the INSERT column (`:155`) — plus
`payment_account_id` in the `listing_closeout_committed` audit payload. Everything else is carried
through unchanged, and the 2026-08-15 commission deferral still holds: no ledger, no payout, no
rating bump.

**Operational follow-up, not a code defect:** `company_payment_accounts` currently has **0 rows**
(and `agreement_codes` 0), so the picker renders empty and a close cannot complete until both are
seeded per city.

---

### B3. "The arrangement fell through" is offered on backup-queued offers — and destroys a live reserve ✅ FIXED (Phase 8)
**Files:** `partner-app/src/app/offer/[id].tsx:288-322` (the link renders for
`thread.status === 'accepted'`, unconditionally); RPC:
`marketplace-app/db/2026-08-16-two-tier-reserve.sql:274-360` (`report_fall_through`)

Trace, all confirmed by reading both files:

1. Tenant **A** signs → `_mark_agreement_signed` takes the Tier-2 reserve (listing → `reserved`,
   72h deadline) and stamps `backup_queued_at` on **every other live offer**, including tenant
   **B**'s still-`accepted` offer.
2. partner-app cannot see `backup_queued_at` (**A10**), so B's offer still renders with the
   green "Offer accepted" card and its **"The arrangement fell through"** link.
3. The broker taps it on B's offer. `report_fall_through` passes its only status guard
   (`if v_status <> 'accepted'`), then branches on the **listing's** status —
   `v_listing_status = 'reserved'` — and executes the Tier-2 collapse path: sets the listing
   back to `active`, **nulls `reserved_at` / `reserved_deadline_at` / `reservation_extension_used`**,
   and clears `backup_queued_at` on the whole queue with a "listing available again"
   notification to each backup tenant.

Net effect: reporting a *backup* offer as fallen-through **silently voids the winning tenant's
72h hard reserve** and re-opens their listing to competition, while their Agreement sits at
`tenant_signed`.

The root defect is in the shared `report_fall_through` (which should scope its reopen to the
offer that actually holds the reserve), but **partner-app is the surface that reaches it**, and
it reaches it because it has no backup-queue awareness.

**Severity: BLOCKER** — ✅ **FIXED in Phase 8, at the state check (not by hiding the button).**
`marketplace-app/db/2026-08-25-fall-through-backup-guard.sql` gates the entire tier-aware reopen
block — both branches, the reserve-field nulling, and the backup-revival loop — on
`v_single and v_backup_queued is null`. The reserve holder is identified with the linkage the
codebase already uses: `backup_queued_at is null`, the same predicate `close_broker_deal` uses to
resolve the winning offer (which is therefore **unaffected** — a backup moving to `fell_through`
simply drops out of its accepted count). A backup's fall-through still records the offer as
`fell_through` with its `offer_events` row (audit trail preserved) and touches nothing else; the
counterparty and advisor copy no longer claim the listing reopened. The UI keeps the link — a backup
tenant's own arrangement genuinely can collapse — but the confirm dialog now says it closes only that
offer. The backup badge shipped alongside (see **A10**, partial).

---

### B4. A reserved / under-offer listing can be deleted from the app
**Files:** `partner-app/src/app/listing/[id].tsx:278-287` (Delete button gated only on
`listing.status !== 'closed'`), `:95-118` (`confirmDelete`);
`partner-app/db/2026-07-19-broker-delete-listing.sql:11-26`

`delete_broker_listing` guards exactly one thing — an existing `listing_transactions` row in
`pending_financial_verification` / `verified`. It does **not** check `status in
('reserved','under_offer')` and does **not** check for live offers. The UI's only exclusion is
`closed` (admin-suspended).

So a broker can soft-delete (`deleted_at`, `is_public = false`) a listing that a tenant has
already signed an agreement on and that holds a Tier-2 reserve, plus its whole backup queue.
The offers keep pointing at a listing that no longer surfaces, and `reserve-expiry` will never
reopen it.

**Severity: HIGH**

---

### B5. `set_broker_listing_status` can be used to walk a reserved listing out of the state machine
**File:** `partner-app/db/2026-07-09-partner-broker-backend.sql:444-470`

```sql
where id = p_id and local_broker_id = b and deleted_at is null
  and status not in ('closed');  -- admin-suspended listings can't be self-changed
```

The only excluded status is `closed`. A `reserved` or `under_offer` listing can therefore be
flipped to `rented_outside_platform` / `sold_outside_platform` / `temporarily_closed`, or
reactivated to `active` — none of which touch the offer state machine, `reserved_deadline_at`,
or `backup_queued_at`.

The **UI** currently gates the button to `active`/`temporarily_closed`
(`partner-app/src/app/listing/[id].tsx:77`), so this is not reachable through the shipped
screens today — but the RPC is `grant execute … to authenticated` and is the classic
anti-leakage escape hatch ("rented outside the platform" while an accepted offer sits on the
listing).

**Severity: MEDIUM** (server-side hole, UI-shielded today)

---

### B6. The Schedule screen hands over the tenant's raw phone, bypassing the offer contact-routing rule
**Files:** `partner-app/src/app/schedule/[date].tsx:333-355` (Call + WhatsApp buttons on
`slot.tenant_phone`), `partner-app/src/types/index.ts` (`CalendarSlot.tenant_phone`),
`partner-app/db/2026-07-16-partner-scheduler-subcity-admin.sql` (`list_broker_slots`)

Elsewhere the app is careful: `get_offer_contact`
(`marketplace-app/db/2026-08-09-offer-thread-contact-broker.sql`) deliberately routes
**high-value (managed) listings through the call center** and returns `{ mode: 'call_center' }`
instead of a phone number, and `agreement/[listingId].tsx:206` calls the Agreement fill "the
anti-leakage boundary: contact details are exchanged from this point on" (backed by the
discrete `contact_exchanged` event in `save_agreement_draft`).

`list_broker_slots` returns `tenant_phone` unconditionally, and the schedule detail screen
renders a one-tap **Call** and **WhatsApp** for it — on the same listing, before any Agreement,
regardless of `is_high_value`.

I'm flagging the **inconsistency**, not asserting the rep should never have the number: a rep
conducting a showing plausibly needs to reach a late tenant. But two surfaces in the same app
apply opposite rules to the same phone number, and only one of them emits an audit event.

**Severity: MEDIUM**

---

### B7. Listing photos are watermarked client-side but never marked as watermarked
**Files:** `partner-app/src/components/watermark-stamper.tsx`,
`partner-app/src/components/listing-photo-manager.tsx:78-89`,
`partner-app/db/2026-08-07-broker-listing-parity.sql:178-179`;
compare `packages/api/src/media.ts:82-83`, `packages/api/src/media-url.ts:57-64`,
`packages/database/prisma/schema.prisma:1454-1455`

partner-app stamps the "GezaLink" watermark on-device, then `upsert_broker_listing` inserts
`listing_media (listing_id, storage_url, upload_source, is_primary, sort_order, uploaded_by_id,
media_type)` — **no `watermarked_url`, no `watermark_status`**. The columns keep their schema
defaults (`watermark_status = 'pending'`, `watermarked_url = NULL`).

The portal's equivalent path sets both (`media.ts:82-83`: `watermark_status: 'applied'`,
`watermarked_url: path`). `listingMediaUrl()` prefers `watermarked_url` and falls back to
`storage_url`, so **display is currently fine** — the fallback happens to serve the already-
watermarked file.

But the DB now says every partner-app photo is awaiting watermarking. Any backfill or
reconciliation keyed on `watermark_status = 'pending'` would re-stamp an already-stamped image.

**[INFERRED]** — related, worth a separate check outside this scope:
`partner-app/src/services/storage.ts:69-76` now uploads listing photos **direct to R2** via
`presign_photo`, while `packages/api/src/cron/media-reconcile.ts` reconciles `storage_url`
against **Supabase Storage**. If that cron isn't R2-aware, every partner-app listing photo
would report as "broken media". I did not read the cron's object-existence check closely
enough to confirm.

**Severity: MEDIUM**

---

### B8. "Close Deal" is offered directly from a completed showing, skipping the Agreement
**File:** `partner-app/src/app/showing/[id].tsx:88-96` (post-outcome alert offers
"Close Deal") and `:145-155` (a standalone "Close Deal" button next to "Fill Agreement")

Since Phase 2, `close_broker_deal` hard-requires an Agreement at `photo_uploaded` with
`transaction_id is null` (`no_agreement_for_actor`, P0010) plus a valid code. The server will
correctly refuse — but the UI presents Close Deal as a **peer** of Fill Agreement (and, in the
alert, as the *only* forward action), sends the broker through a 10-field form, and only then
fails with "No completed Agreement (signed + photographed) found…".

Wrong affordance ordering for a locked-down gate.

**Severity: MEDIUM**

---

### B9. A second, drifting copy of the offer state machine lives in the client
**File:** `partner-app/src/types/index.ts:388-425` (`isOfferClosed`, `offerBucket`)

Both are exported and, confirmed by grep, **called from nowhere** — bucket grouping moved
server-side in `marketplace-app/db/2026-08-21-offer-owner-list-bucket-filter.sql`. They are a
stale duplicate of the server's bucket definition kept alive only by the type checker. (Also a
D-category ghost; listed here because the real risk is silent divergence if someone starts
using them again.)

**Severity: LOW**

---

### B10. `auto_declined` copy describes retired behavior
**Files:** `partner-app/src/app/offer/[id].tsx:41-42, 90-91`,
`partner-app/src/app/(tabs)/offers.tsx:43-44`

*"This offer closed automatically — another offer on the listing was accepted."*

Under the two-tier model, accepting **no longer auto-declines rivals** —
`marketplace-app/db/2026-08-16-two-tier-reserve.sql:158-162` explicitly documents the removal
("does NOT auto-decline rivals … the one-accepted-per-single-unit guard is gone"). Rivals are
`backup_queued`, not `auto_declined`. Confirmed: the only remaining `auto_declined` writers are
the superseded `2026-08-08-*` files.

Keeping the label for historical rows is fine; the *explanatory sentence* is now false for
anything that could happen today.

**Severity: LOW**

---

## C. NEEDS UPDATE

### C1. The `under_offer` (Tier-1) status does not exist anywhere in partner-app
**Confirmed by grep:** `grep -rn "under_offer" partner-app/` → **zero hits in `src/`**, one hit
in `db/` (a comment in `2026-08-16-two-tier-reserve-agreement.sql:7`).

Meanwhile `under_offer` is a live enum value in `packages/database/prisma/schema.prisma:60`,
is written by `respond_offer` on every single-unit accept
(`marketplace-app/db/2026-08-18-offer-lead-bridge.sql:174`), and is a first-class closeable
status in `packages/api/src/transactions.ts:144`.

Four concrete breakages:

| File | Line | Effect |
|---|---|---|
| `partner-app/src/types/index.ts` | `ListingStatus` union | `under_offer` is not a member — a `BrokerListing` from the server is typed wrong |
| `partner-app/src/lib/labels.ts` | `:23-35` | no `under_offer` key → `listing-card.tsx:73` / `listing/[id].tsx:176` render the raw string **`under_offer`** to the broker |
| `partner-app/src/lib/labels.ts` | `:39-50` | `listingStatusTone('under_offer')` falls through to `'neutral'` — visually indistinguishable from `expired` |
| `partner-app/src/app/listing/[id].tsx` | `:76` | `editable` excludes `reserved` but **not** `under_offer` — a listing with live accepted offers stays fully editable (price, photos, everything) |

**Severity: HIGH**

---

### C2. `reserved` is still described and treated as the single-tier "offer accepted" lock
**Files:** `partner-app/src/lib/labels.ts:32` — `reserved: 'Reserved (Offer Accepted)'`;
`partner-app/src/types/index.ts` — `'reserved' // single-unit listing with an accepted offer, locked pending lease`;
`partner-app/src/app/listing/[id].tsx:72-75` — *"`reserved` (accepted offer, pending lease) is
locked from edits …"*

All three encode the **pre-two-tier** design where acceptance took the lock. Since
`partner-app/db/2026-08-16-two-tier-reserve-agreement.sql`, `reserved` means something quite
different and much stronger: *the tenant has physically signed the Agreement, rivals are
suspended, and a 72h clock is running.* The label should say so; "Offer Accepted" now describes
`under_offer`.

**Severity: MEDIUM**

---

### C3. Listing filter pills have no reserve states
**File:** `partner-app/src/app/(tabs)/listings.tsx:19-27`

`FILTERS` = All / Active / Pending / Rejected / Rented / Sold / Temp Closed. A listing that
goes `under_offer` or `reserved` disappears from **Active** (the server filter is
`l.status::text = p_status`, `2026-08-07-broker-listing-renew-boost.sql:155-157`) and is
reachable only via **All**, where it shows the raw `under_offer` badge from C1.

**Severity: MEDIUM**

---

### C4. `rpc.ts` error dictionary has drifted behind the server
**File:** `partner-app/src/services/rpc.ts:8-52`

Present and correct for the Phase-2 agreement-code codes. Missing entries for codes the app can
actually receive today, which therefore surface as raw server strings:
`unauthenticated`, `invalid_action`, `offer_not_found` *(present)*, `listing_has_active_deal`
(raised by `delete_broker_listing`, and note `listing/[id].tsx:105` works around its absence
with a `/active_deal/` regex on the message), and any §10 tenant-confirm / variance codes.

**Severity: LOW**

---

### C5. `partner-app/db/` has no README index — the direct cause of the B2 class of regression ✅ FIXED (Phase 9)
**Confirmed:** `marketplace-app/db/README.md` exists and is a maintained per-file index
(root `CLAUDE.md` explicitly says *"update that app's `db/README.md` index"*).
`partner-app/db/` has **no README at all**, and 25 chronological SQL files in which
`close_broker_deal` is `create or replace`d **8 times**:

```
   8 close_broker_deal
   6 start_broker_showing
   4 list_broker_listings / get_broker_listing / complete_broker_showing
   3 verify_broker_showing_code / upsert_broker_listing / list_broker_deals /
     get_broker_deal / get_broker_context
```

With no index recording what each version added, every rewrite is a manual re-derivation of the
full body from whichever file the author happened to open — which is exactly how
`payment_account_id` (B2) was lost.

**Severity: MEDIUM** — ✅ **FIXED in Phase 9.**
`partner-app/db/README.md` **(new)**: the append-only rule with B2 told as the cautionary tale; the
2026-08-25 drift record; a chronological index of all 27 files; a **current-version map** for every
multiply-replaced function (which resolves **D7**); and the list of RPCs partner-app calls that are
defined in `marketplace-app/db/` instead.

---

### C6. `partner-app/README.md` is stale
**File:** `partner-app/README.md:40-64`

- Screens table lists `Part 11 Profile | (tabs)/profile.tsx` — that file does not exist. It's
  `(tabs)/account.tsx` + a separate root `profile.tsx`.
- No rows for the **Offers** tab, the **Agreement** screen, **Boost**, or **Notification
  preferences** — all shipped.
- *"All broker RPCs live in `db/2026-07-09-partner-broker-backend.sql`"* — 24 later files say
  otherwise, and 7 RPCs the app calls (`respond_offer`, `get_offer_thread`, `owner_list_offers`,
  `report_fall_through`, `get_offer_contact`, `get_boost_options`, `get_my_boost_requests`,
  `register_push_token`) are defined in `marketplace-app/db/` or the Prisma migrations, not in
  `partner-app/db/` at all.

**Severity: LOW**

---

### C7. Deprecated-design sweeps that came back **clean** (verified, no action)

| Checked for | Result |
|---|---|
| **ERPNext** references | `grep -rn "ERPNext\|erpnext" partner-app/` → **0 hits**. Clean. |
| **Old 8h / 24h SLA windows** | The only `interval '8 hours'` occurrences are in `2026-07-18-overdue-showing-notifications.sql:45,78,98`, and they are a **notification de-duplication window for overdue showings**, not an offer SLA. No 8h/24h *offer* timer exists in partner-app. The 12h/48h ladder is entirely in `packages/api/src/cron/offer-expiry.ts`. Clean. |
| **Broker rating bump at close** | Removed as intended — the `performance_rating` bump survives only in the superseded `2026-07-11`/`2026-07-18`/`2026-07-19` versions and now lives in `packages/api/src/finance.ts:619-630` (at verify). Clean. |
| **Broker integrity metrics leakage** | `packages/api/src/broker-integrity.ts` `getBrokerIntegrityMetrics` is portal-only. `grep -rn "rating\|integrity" partner-app/src` → no metric surface in any screen; `profile.tsx` / `account.tsx` show tier label only. Clean — spec item 10 satisfied. |
| **Client-side `anti_leakage_threshold_etb`** | **0 hits** anywhere in partner-app. Only the derived boolean `is_high_value` crosses the wire (`2026-08-07-broker-listing-parity.sql:222`), never the threshold. Correct posture. |
| **Video handling (spec item 1)** | Correct: `media_type='video'`, `sort_order = -1` (sorts first in every existing `ORDER BY sort_order`), one-video cap enforced by `video_already_exists` in `broker_request_video_upload`, `upsert_broker_listing` scopes its media wipe to `media_type = 'image'` so edits don't destroy the video. Clean. |
| **Monitored vs. unmonitored showings (spec item 5)** | Correctly enforced at *assignment*, not in the client: `resolveAssignmentChain` (`packages/api/src/assignment.ts:77-110`) gives the showing to the premium broker if there is one, else the sub-city admin; every partner-app showing RPC is scoped `where assigned_rep_id = b or assigned_broker_id = b` (`2026-07-16-partner-scheduler-subcity-admin.sql:276,291,322,356`). A non-premium broker simply never sees a showing. No bypass path found. Clean. |

---

## D. GHOST FILES / DEAD CODE

| # | Path | What | Severity |
|---|---|---|---|
| **D1** | `partner-app/src/lib/device-id.ts` | Entire module unreferenced. `grep -rn "device-id\|getDeviceId" partner-app/src` → only its own definition. Its doc-comment claims "push token registration, telemetry", but `providers/push-provider.tsx` registers the Expo token with no device id, and there is no telemetry. `storageKeys.deviceId` in `config/app-config.ts` is dead with it. | LOW |
| **D2** | `partner-app/src/types/index.ts:388-425` | `isOfferClosed()` and `offerBucket()` — exported, never called (superseded by server-side bucketing in `2026-08-21-offer-owner-list-bucket-filter.sql`). See B9. | LOW |
| **D3** | `partner-app/src/services/storage.ts:88-95` | `uploadBase64()` — never imported. (The `uploadBase64` hits in `listing-photo-manager.tsx:78` / `upload-field.tsx:126` are a same-named **local variable**, not this function.) | LOW |
| **D4** | `partner-app/src/lib/agreement-draft-store.ts:62-65` | `getLocalDraft(clientDraftId)` — never called; the screen only ever uses `getLocalDraftForListing`. | LOW |
| **D5** | `partner-app/src/services/offers-map.ts:75,100` + `types/index.ts:364` | `is_high_value` / `isHighValue` is mapped through the whole pipeline and rendered **nowhere** — `grep -rn "isHighValue" partner-app/src` hits only the mapper, the type, and the unit test. The broker is never told a listing is high-value / call-center-managed. Dead data that *should probably be surfaced* rather than deleted. | LOW |
| **D6** | `partner-app/src/lib/labels.ts:113-120` | `PAYMENT_METHODS` still carries `telebirr` / `chapa`. Correctly documented as history-only (new closes use the 3-option list in `close-deal/[leadId].tsx:25-29`), so this is intentional — noted for completeness, **not** a defect. | INFO |
| **D7** ✅ **RESOLVED (Phase 9, via C5)** | `partner-app/db/` — superseded RPC bodies | Orphaned earlier versions still sitting in the log with no index (see C5). Confirmed superseded: `close_broker_deal` ×7 obsolete (07-09, 07-11-full-split, 07-18-seller-fields, 07-19-company-payment-accounts, 08-15-defer-commission, 08-15-agreement-code, 08-16-two-tier — all replaced by 08-17-tenant-confirm); `_mark_agreement_signed` in `2026-08-15-agreement-code-system.sql` (replaced by `2026-08-16-two-tier-reserve-agreement.sql`); `start_broker_showing` / `complete_broker_showing` / `verify_broker_showing_code` in `2026-07-11-showing-execution-parity.sql` (still keyed on the legacy `assigned_broker_id` only — replaced by the `assigned_rep_id` versions in `2026-07-16-partner-scheduler-subcity-admin.sql`). This is the folder's by-design chronological-log convention, so the files should **stay** — but without C5's README, re-running an old file out of order silently reverts live behavior. **Phase 9's `partner-app/db/README.md` carries a current-version map covering exactly these**, so the files stay and re-running one out of order now has a stated consequence. | MEDIUM (as a process risk) — ✅ resolved |
| **D8** | `partner-app/db/` — internal helpers | `_broker_tier`, `_can_reschedule`, `_mark_agreement_signed`, `_require_broker`, `_require_scheduler`, `_slot_bounds`, `_slot_index` have no client call site. Expected — they're `SECURITY DEFINER` internals. **Not dead code.** Listed only to close out the cross-check. | INFO |

**Cross-check result — no orphans in either direction beyond the above:**
Every non-underscore SQL function defined in `partner-app/db/` has a live call site in
`partner-app/src`. Every RPC called from `partner-app/src` is defined somewhere — the 7 that
aren't in `partner-app/db/` live in `marketplace-app/db/` or the Prisma migrations (see C6).
Every component, provider, hook and service module under `src/` is imported by something,
with the sole exception of D1.

---

## Severity roll-up

| Severity | Items | Status |
|---|---|---|
| **BLOCKER** | A1 (ghost offers unanswerable), A2 (pending deals invisible), B3 (fall-through on a backup offer voids the live reserve) | ✅ **all three fixed — Phase 8** |
| **HIGH** | A3, A4, A6, A9, B4, C1 | open |
| **HIGH — fixed** | B1 (both halves), B2 | ✅ **Phase 9** |
| **HIGH (partial)** | A10 | ⚠️ backup flag + badge landed in Phase 8; queue position / ETA / revival notice still open |
| **MEDIUM** | A5, A7, A8, A11, A12, A13, B5, B6, B7, B8, C2, C3 | open |
| **MEDIUM — fixed** | C5, D7 | ✅ **Phase 9** |
| **LOW** | B9, B10, C4, C6, D1–D5 | open |
| **Operational (not code)** | Seed `company_payment_accounts` + `agreement_codes` — both empty, and a mobile close cannot complete without them | open |
| **Verified correct — no action** | A14 (`confirm_closing_amount` correctly absent), C7 (ERPNext, SLA windows, rating bump, integrity metrics, threshold exposure, video handling, monitored/unmonitored split) | n/a |

**Remaining open items: 23** (6 HIGH + 1 partial HIGH, 12 MEDIUM, 9 LOW — D6/D8 are INFO, not defects).
Closed so far: A1, A2, B3 (Phase 8) · B1, B2, C5, D7 (Phase 9).

---

## Implementation order (remaining 27 items)

Ordered by **what is actively causing damage**, not by severity label. Two MEDIUMs are pulled far
forward (C5, B8) because they sit in the same file as the HIGH they enable; one (B6) is pushed back
because it needs a policy decision before any code.

**Standing prerequisite — RESOLVED in Phase 9.** Phase 8's SQL was not applied, and neither was
~15 files' worth of earlier hand-run SQL: live `close_broker_deal` was still the 2026-07-19 body,
`respond_offer` still auto-declined rivals, and the whole Agreement RPC surface did not exist. The
entire backlog was applied in dependency order and verified against `pg_get_functiondef()` — see
`PHASE9_HANDOFF.md` §0. **The live project now matches the repo**, so everything below can be
validated for real. All `db/` work stays **append-only**: new dated files only, never an in-place
edit, and update the app's `db/README.md` index (`partner-app/db/README.md` now exists).

---

### ~~Phase 9~~ — Stop writing bad data · **B2, B1, C5, D7** — ✅ **DONE**

Do this first for one reason: every close that happens before it lands writes a row that cannot be
reconstructed afterwards.

| Item | Why here |
|---|---|
| **B2** `payment_account_id` silently discarded (HIGH) | Every mobile close since 2026-08-15 writes NULL. City Finance reconciles a bank reference against an unknown destination account, and the `is_active` / `city_id` / kind validation is gone with it. The picker is currently decorative. |
| **B1 write path** ETB through JS floats (HIGH) | `Number(values.closing_price)` and `Number(price)` round-trip `Decimal(15,2)` values through doubles on the exact figures that drive commission. Same two files as B2's client half (`services/deals.ts`, `services/listings.ts`) — one pass. |
| **C5** no `partner-app/db/` README index (MEDIUM) | The *documented cause* of B2: `close_broker_deal` was rebuilt 8× from whichever file the author happened to open. Fixing B2 without the index just resets the clock on the next recurrence. Cheap — a per-file index like `marketplace-app/db/README.md`, recording what each version added and what it supersedes. |
| **D7** orphaned superseded RPC bodies (MEDIUM, process risk) | Resolved *by* C5's index; the files themselves stay (chronological-log convention). No separate work. |

**Ships:** one new dated `partner-app/db/` file restoring `payment_account_id` declaration →
validation → INSERT column, plus `partner-app/db/README.md`.

---

### Phase 10 — Give the broker a route to finish the deal · **A3, B8, A4, A5**

Phase 8 made the ghost path answerable and the closed deal visible. This phase fixes the gap in
between: a deal that came through the offer flow has no route to Agreement or Close at all.

| Item | Why here |
|---|---|
| **A3** no path from an accepted offer to Agreement/Close (HIGH) | Phase 6's `_attach_or_create_offer_lead` auto-creates a closeable warm Lead on acceptance (Path B) — it exists in the DB and **no partner-app screen can reach it**. `offers.lead_id` already exists; `get_offer_thread` just needs to return it, then the thread screen gets the CTA. |
| **B8** Close Deal offered as a peer of Fill Agreement (MEDIUM) | Same two screens, same edit. The server has hard-required an Agreement at `photo_uploaded` since Phase 2; the UI still sends the broker through a 10-field form before failing. Fix the affordance ordering while you are in there. |
| **A4** no server read of an in-flight Agreement (HIGH) | The mobile Agreement surface is write-only. A reinstall or device switch strands an Agreement at `filled`/`tenant_signed` **together with its Tier-2 reserve** — the broker sees a blank form and mints a second `client_draft_id`. Needs a new `get_agreement` / `list_my_agreements` RPC. |
| **A5** drafts only sync while the Agreement screen is mounted (MEDIUM) | Same subsystem, near-zero cost: move `syncAllPendingAgreementDrafts()` + the `AppState` listener from `agreement/[listingId].tsx` up to `_layout.tsx`. |

---

### Phase 11 — Listing state machine: display truth **and** the guards behind it · **C1, C2, C3, B4, B5**

Deliberately one phase. C1/C2/C3 are the display half and B4/B5 the guard half of the same concept —
split them and you relabel a listing you can still delete out from under a signed agreement.

| Item | Why here |
|---|---|
| **C1** `under_offer` doesn't exist anywhere in partner-app (HIGH) | Zero hits in `src/`. The broker sees the raw string `under_offer` in the badge, and `editable` excludes `reserved` but **not** `under_offer` — so price and photos stay editable under live accepted offers. |
| **C2** `reserved` still labelled "Reserved (Offer Accepted)" (MEDIUM) | Describes the retired single-tier design. Post-two-tier it means *the tenant has signed, rivals are suspended, a 72h clock is running*. "Offer Accepted" now describes `under_offer` — so C1 and C2 must be relabelled together or they swap confusions. |
| **C3** no filter pills for the reserve states (MEDIUM) | An `under_offer` / `reserved` listing drops out of **Active** and is reachable only under **All**, where C1's raw badge greets it. |
| **B4** a reserved / under-offer listing can be deleted (HIGH) | `delete_broker_listing` guards only for an existing transaction. A listing with a signed Agreement and a live Tier-2 reserve — plus its whole backup queue — can be soft-deleted, and `reserve-expiry` will never reopen it. |
| **B5** `set_broker_listing_status` walks a reserved listing out of the machine (MEDIUM) | UI-shielded today, but the RPC is `grant execute … to authenticated` and is the classic "rented outside the platform" anti-leakage escape hatch. Close it in the same server pass as B4. |

---

### Phase 12 — Make post-close integrity legible · **A6, A8 → A7, A9 + A10 (remainder)**

Order *within* the phase matters here.

1. **A6** tenant-confirmation hold invisible (HIGH) — do first: it is a column added to the deal RPCs
   Phase 8 has just rewritten, so it is a small delta on a fresh file. Today the broker cannot tell a
   slow finance queue from a tenant who never tapped confirm, and has no prompt to go nudge them.
2. **A8** accepted offer amount never shown at Deal Closure (MEDIUM) — the one number the whole
   integrity model compares against is the one number the broker cannot see while typing.
3. **A7** no variance warning before a below-offer price (MEDIUM–HIGH) — **depends on A8**: you cannot
   warn at 10% under an amount the screen has not fetched.
4. **A9** zero awareness of the 72h reserve TTL / one-time extension (HIGH) — partner-app *itself* is
   the trigger (`mark_agreement_tenant_signed`), yet the screen that fires it says nothing about the
   clock it starts, and nothing anywhere shows the remaining time.
5. **A10 remainder** — pair with A9: queue position, reserve ETA, backup counts, a broker-side notice
   when a backup revives, and the live "Call tenant" button still offered on a backup-queued offer.
   Same countdown data, same screens.

---

### Phase 13 — Reach & ergonomics · **A12, A11, A13**

| Item | Why here |
|---|---|
| **A12** in-app offer notification taps go nowhere (MEDIUM) | A **one-line** fix: `notifications.tsx:63` pushes `deep_link` raw while `push-provider.tsx` already normalizes `/offers/` → `/offer/`. Highest value-per-effort in the entire audit — **pull it forward into any earlier phase that touches that file.** |
| **A11** Offers buried for premium brokers, no offer signal on the Dashboard (MEDIUM) | With a 12h SMS / 48h ghost ladder now governing offers, burying the primary offer surface two taps deep with no action-needed count anywhere is a direct contributor to the ghosting A1 exists to mitigate. |
| **A13** agreement codes typed blind (MEDIUM) | Needs a new mobile RPC ("which codes are allocated to me and still unconsumed?"). All four failure modes are currently discovered on submit, after a 10-field form. |

---

### Phase 14 — Consistency & cleanup · **B6, B7, B10, C4, C6, B9, D1–D5**

| Item | Note |
|---|---|
| **B6** schedule screen hands over the raw tenant phone (MEDIUM) | **Needs a policy decision before any code** — a rep chasing a late tenant plausibly needs the number. The defect is that two surfaces in the same app apply opposite rules to the same phone and only one emits an audit event. Decide the rule, then implement. |
| **B7** photos watermarked on-device but never marked watermarked (MEDIUM) | Display is fine today (the fallback serves the stamped file), but the DB says every partner-app photo is awaiting watermarking. Also settle the **[INFERRED]** R2-vs-`media-reconcile` question flagged in the item. |
| ~~**B1 display path**~~ | ✅ Pulled forward into Phase 9 — it sat on the exact lines Phase 9 touched. |
| **B10, C4, C6** | Copy describing retired auto-decline behavior; `rpc.ts` error dictionary drift (incl. the `/active_deal/` regex workaround at `listing/[id].tsx:105`); stale `partner-app/README.md`. |
| **B9, D1–D5** | Dead code — the drifting client-side offer state machine, `device-id.ts`, `uploadBase64`, `getLocalDraft`. **D5** (`is_high_value` mapped everywhere, rendered nowhere) should probably be *surfaced* rather than deleted. |

---

### At a glance

| Phase | Items | Theme |
|---|---|---|
| ~~8~~ | ~~A1, A2, B3~~ | ✅ **done** — blockers |
| ~~9~~ | ~~B2, B1, C5, D7~~ | ✅ **done** — data written wrong **right now** (+ applied the whole SQL backlog) |
| 10 | A3, B8, A4, A5 | the broker can't reach or finish the deal |
| 11 | C1, C2, C3, B4, B5 | listing state: labels **and** guards |
| 12 | A6, A8, A7, A9, A10(rest) | post-close integrity visibility |
| 13 | A12, A11, A13 | reach & ergonomics |
| 14 | B6, B7, B10, C4, C6, B9, D1–D5 | consistency & cleanup |
