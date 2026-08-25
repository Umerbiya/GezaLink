# ERPNext Integration Audit — Gezalink

> Architecture & codebase audit to plan integrating ERPNext (focus: **City Admin**
> and **City Finance** modules) alongside the existing Supabase/Postgres system.
> Grounded in the current code as of branch `portal-audit-fixes`.

---

## 0. What the code actually does today (the facts that drive everything)

- **One money-materialization choke point.** Nearly all financial truth is created in a
  *single* function: `packages/api/src/finance.ts → materializeVerifiedTransaction`
  (called by `verifyDeal` / `verifyDealManualOverride`). Inside one `prisma.$transaction`
  it writes the `Invoice`, the four-way `TransactionLedgerEntry` split
  (broker / subcity_admin / city_admin / company), and the `PayoutRequest` rows.
  This is the natural, and mostly *only*, place financial events enter the system.

- **The ledger is already append-only + immutable.** `TransactionLedgerEntry` is
  "never updated, never deleted"; corrections go through `LedgerAdjustment` as
  *compensating* entries (`AdjustmentKind.reversal | adjustment`). This maps 1:1 onto
  ERPNext's submitted-document model (submitted docs are immutable; you correct with
  Credit Notes / Journal Entries). **The data model is already ERP-shaped.**

- **The team already hit the exact wall the hypothesis worries about.** In `verifyDeal`,
  the notification step was deliberately *moved out* of the `prisma.$transaction` because
  an external HTTP call (Expo push) "was blowing Prisma's 5s interactive transaction
  timeout (P2028)." An ERPNext REST call inside that transaction would do the identical
  thing — guaranteed P2028 failure.

- **Portal runs on Cloudflare Workers**, not a long-lived Node server. There is no existing
  queue/broker (no rabbitmq/kafka/bullmq anywhere). There **is** a working scheduled-job
  harness: Cloudflare Cron Triggers → `apps/portal/cron-entry.ts` → `/api/cron/*` →
  `packages/api/src/cron/*`.

- **Two write paths.** `apps/portal` writes via Prisma/`@Gezalink/api`. The two Expo apps
  (`marketplace-app`, `partner-app`) **bypass Prisma entirely** and write straight to
  Supabase Postgres via RPCs. Any integration that assumes "all writes flow through
  `@Gezalink/api`" will silently miss mobile-originated writes.

---

## 1. Hypothesis review: right conclusion, refine the reasoning

**Avoiding synchronous dual-write is the correct call — but not because of a throughput
bottleneck.** Deal closes are *low-volume* events (a real-estate deal, not a checkout
button); raw QPS is not the problem. The real reasons sync fails here are:

1. **Transaction timeout (proven).** The financial write is an *interactive*
   `prisma.$transaction` with a 5s ceiling. A synchronous ERPNext call inside it repeats
   the P2028 bug already fixed once. Calling ERPNext *after* commit but still in-request
   gives you the next problem:
2. **Dual-write consistency.** If Postgres commits and the ERPNext POST then fails
   (network blip, ERPNext down, validation error), the two systems diverge with no
   rollback. There is no distributed transaction across HTTP.
3. **Availability coupling.** ERPNext (Frappe/MariaDB) going down would take deal
   verification down with it. Unacceptable for a core operational action.

**But "manual / batch jobs" over-corrects.** Batch introduces staleness, gives finance a
stale ERPNext, and turns reconciliation into a periodic fire drill. You don't have to
choose between "sync and fragile" and "batch and stale."

### Recommended: Transactional Outbox + async drain (not webhooks, not RabbitMQ)

```
verifyDeal()  ─┐
               │  ONE prisma.$transaction:
               ├─ write Invoice + LedgerEntries + PayoutRequests   (as today)
               └─ INSERT integration_outbox row (pending)          ← local DB write, ~0ms, atomic
                        │
   (returns to user immediately — no ERPNext in the request path)
                        │
   Cron drain worker (existing /api/cron/* harness, every 1–2 min)
                        ├─ SELECT ... FROM integration_outbox WHERE status='pending' ORDER BY created_at
                        ├─ upsert to ERPNext (idempotent, by external key)
                        └─ mark sent | failed(retry_count++) | dead_letter
```

Why this over the alternatives:

| Option | Verdict for Gezalink |
|---|---|
| **Sync dual-write** | ✗ Breaks the 5s tx; couples availability. |
| **In-request webhooks** | ✗ Same latency/consistency coupling as sync — a webhook fired in-request is just sync with extra steps. |
| **RabbitMQ / Kafka** | ✗ Over-engineered for low-volume financial events, and awkward alongside a Cloudflare Worker with no persistent process. Ops burden you don't need yet. |
| **Manual / batch** | ⚠ Works, but stale + reconciliation-heavy. Fine as a *fallback/backfill* mechanism, not the primary path. |
| **Transactional outbox + cron drain** | ✓ Atomic with business data (zero added request latency), survives ERPNext downtime (rows stay `pending`), near-real-time (minutes), reuses existing infra, trivially replayable. |

The outbox *is* the durable queue — Postgres is the broker. You get event-driven
semantics without standing up Kafka.

**Placement decision:** put the outbox capture at the **DB layer (a Postgres trigger on the
financial tables → outbox table)**, *not* only in `verifyDeal`. Reason: the mobile apps
bypass `@Gezalink/api`. Boost approvals happen in-portal today, but a DB-trigger outbox is
writer-agnostic and future-proofs against any Supabase-RPC path that touches money. If you
are confident all money-affecting writes stay in the portal, an app-level outbox in
`@Gezalink/api` is simpler — but document that assumption.

---

## 2. Integration points (specific functions/modules)

**Primary (money in):**

| Trigger | File / function | ERPNext doctype |
|---|---|---|
| Deal verified → commission materialized | `finance.ts` `materializeVerifiedTransaction` (via `verifyDeal`, `verifyDealManualOverride`) | **Sales Invoice** (commission revenue) + **Journal Entry** for the 4-way split |
| Deal closed (pre-verify) | `transactions.ts` `closeListingDeal` | *Recommend: do NOT sync here.* Optionally a **draft** Sales Invoice. Sync at verify — that's when money is real. |
| Deal rejected after a draft was pushed | `finance.ts` `rejectDeal` | Cancel/void the ERPNext draft |
| Boost purchase approved | `boost.ts` (ListingBoostRecord → active) | **Sales Invoice + Payment Entry** (direct platform revenue from owners) |
| Telebirr/Chapa payment confirmed | `payments.ts`, `Payment` status → confirmed | **Payment Entry** against invoice (sync only on `confirmed`, never `pending`) |

**Payouts (money out):**

| Trigger | File / function | ERPNext doctype |
|---|---|---|
| Commission payment submitted / confirmed | `finance.ts` `submitCommissionPayment`, `confirmCommissionPaid` | **Payment Entry** (pay Supplier/Employee) |
| Payout settled / approved / rejected | `payouts.ts` `settlePayout`, `approvePayout`, `rejectPayout` | **Payment Entry** / status update |
| Ledger adjustment / reversal approved | `finance.ts` adjustment approval, `LedgerAdjustment` | **Journal Entry** / **Credit Note** (compensating) |

**Master data (populations — see §3):**
- `role-assignment.ts`, `users.ts`, `brokers.ts`, `broker-applications.ts` (approval),
  city/subcity admin creation, `auth/callback` profile creation.

**Keep in-app, do NOT move to ERPNext:** `commission-rules.ts` / `commission.ts` split
logic — this is product config, not accounting. ERPNext receives the *result* (the split),
not the rule engine.

---

## 3. Populations — current structure & sync model

**Current structure:**
- `Profile` is the master identity, `id` = Supabase `auth.users` uid (1:1). Role via
  `UserRole` enum + **satellite per-role tables**: `CityAdminProfile`,
  `CityFinanceProfile`, `SubCityAdminProfile`, `LocalBrokerProfile`. Ownership is a
  `Profile.is_owner` flag, not a role.
- **Bank details are scattered and inconsistent** — a real problem for payouts:
  `CityAdminProfile.bank_account_number/bank_name`,
  `SubCityAdminProfile.bank_account_name/number/bank_name`, and
  `LocalBrokerProfile.additional_info` (freeform **JSON**). ERPNext needs a structured
  Bank Account per payee.

**Recommended sync model:**

1. **Don't bulk-sync everyone.** Map by *financial* relationship, not by user count:
   - **Local brokers** → ERPNext **Supplier** (they receive commission).
   - **SubCity / City admins** (payees of internal shares) → **Employee** or **Supplier**.
   - **Owners** → **Customer**, but only **lazily on first financial event** (boost
     purchase). Most are non-paying.
   - **Tenants** → **do not sync** by default. They don't transact with the platform
     directly; syncing tens of thousands of browsers into ERPNext is pure noise. Create a
     Customer lazily only if/when one ever pays the platform.
2. **Store the mapping explicitly and idempotently.** Add `erp_party_type` + `erp_party_id`
   columns to `Profile` (nullable). Push the Supabase UUID into a custom field on the
   ERPNext party (`custom_gezalink_id`) so every sync is an **upsert keyed on the UUID** —
   retries never create duplicates.
3. **Consolidate bank details.** Before payouts flow to ERPNext, normalize the three
   scattered bank representations into one shape (a `BankAccount`-style structure) so each
   Supplier/Employee gets a clean ERPNext Bank Account. Prerequisite cleanup.
4. **Direction:** Postgres owns identity; ERPNext is strictly downstream (push on
   create/update). Never let ERPNext mutate profile identity.

---

## 4. Edge cases & architectural gaps to resolve before building

1. **System-of-record split.** Declare it explicitly: **Postgres = operational source of
   truth; ERPNext = accounting/tax system of record.** Don't let both mutate the same fact.
   The one ambiguous flow is *commission settlement* — decide whether finance clicks
   "settle" in the portal (portal → ERPNext) or inside ERPNext (then you need a reverse
   sync / ERPNext webhook back). Pick one owner per fact.
2. **Idempotency everywhere.** Every outbox event carries a stable key (`transaction_id`,
   `invoice_number`, `payout_id`) → ERPNext external ref → **upsert, not insert**.
   Non-negotiable given retries.
3. **Invoice numbering conflict.** `nextInvoiceNumber` uses `count()+1` — both
   **race-prone under concurrency** and irrelevant to ERPNext, which owns its own naming
   series. Decision: keep the app number as an *external reference*, let ERPNext assign its
   own name, store ERPNext's name back on `Invoice`. Don't force app numbers into ERPNext.
4. **Event ordering / dependencies.** Party must exist before its Invoice; Invoice before
   Payment. Either drain in `created_at` order with dependency awareness, or have the
   ERPNext push *upsert the party on demand* before posting the invoice.
5. **City/SubCity dimensions.** Biggest modeling decision: map **City → ERPNext Company**
   (if cities are legally separate books) *or* **Cost Center** (if one company, many cost
   centers), and **SubCity → Cost Center**. The four-way split (`city_id`/`sub_city_id` are
   already denormalized onto `ListingTransaction` and `PayoutRequest`) needs a per-city
   account/cost-center mapping table. Currency is uniformly ETB — set company currency ETB,
   no FX.
6. **Internal vs external shares.** In `verifyDeal`, City & Company shares are auto-settled
   *internal receipts* (settled `PayoutRequest` + compensating `payout_debit`), while broker
   & subcity are real *payables*. Model them differently in ERPNext — internal shares are
   revenue recognition, not vendor payables. Getting this wrong double-counts.
7. **Corrections map cleanly — use that.** `LedgerAdjustment` (reversal/adjustment,
   "original entries never edited") → ERPNext Journal Entry / Credit Note. The
   immutable-ledger discipline is a gift here; preserve it.
8. **Failure handling & reconciliation.** Outbox needs `status`, `retry_count`,
   `last_error`, and a **dead-letter** state after N retries with alerting. Add a periodic
   reconciliation cron that compares Postgres ledger totals vs ERPNext GL and reports drift
   — this is the safety net and doubles as the backfill/replay tool.
9. **Networking / secrets.** ERPNext is self-hosted. If it sits behind a VPN/private
   network, a **Cloudflare Worker may not be able to reach it** — in that case the drain
   worker should run somewhere with network access (a small always-on service or a Supabase
   Edge Function / pg_cron job), not `cron-entry.ts`. Confirm ERPNext reachability from CF
   *before* committing to the drain location. Store ERPNext API key/secret as Worker
   secrets (or wherever the drain runs).
10. **PII / GDPR.** Profiles support soft-delete + PII nulling (`deleted_at`). The ERPNext
    copy must honor the same anonymization, or deletion leaks PII downstream.
11. **Mobile write paths (repeat, because it bites).** Confirm every money-affecting write
    — especially boost purchases originating in `marketplace-app` — is captured by the chosen
    outbox mechanism. This is the argument for the **DB-trigger outbox** over an app-level one.

---

## 5. Suggested phasing

1. **Foundation:** master-data sync (brokers → Suppliers, admins → Employees) +
   `erp_party_id` columns + bank-detail consolidation + outbox table & drain worker skeleton.
2. **Revenue:** `verifyDeal` → Sales Invoice + Journal Entry (the choke point; highest value).
3. **Payouts:** commission settlement + adjustments/reversals.
4. **Boosts + payment confirmations**, then the reconciliation cron.

---

## Appendix — key models referenced

| Model | File | Role in integration |
|---|---|---|
| `ListingTransaction` | `schema.prisma:2118` | The deal; carries `closing_price`, frozen `commission_rule_id`, denormalized `city_id`/`sub_city_id`, verification status |
| `Invoice` | `schema.prisma:2432` | Commission invoice; internal `invoice_number` → ERPNext external ref |
| `TransactionLedgerEntry` | `schema.prisma:2457` | Append-only immutable ledger → ERPNext GL |
| `Payment` | `schema.prisma:2483` | Telebirr/Chapa; has `idempotency_key` |
| `PayoutRequest` | `schema.prisma:2579` | Per-party commission settlement (broker/subcity/city/company) |
| `LedgerAdjustment` | `schema.prisma:2545` | Compensating corrections → Journal Entry / Credit Note |
| `ListingBoostRecord` | `schema.prisma:2903` | Direct platform revenue (boosts) |
| `CommissionRule` | `schema.prisma:2827` | Split engine — stays in-app |
| `Profile` (+ role satellites) | `schema.prisma:702` | Populations / party master |
| `CompanyPaymentAccount` | `schema.prisma:2960` | City-scoped company bank/wallet accounts |
