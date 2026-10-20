# City Finance (`city_finance`)

## 1. Who they are

The money gate for one city. Sees **deals, not the people behind them**. Verifies that a closed deal has the paper evidence and payment details it needs, turns it into ledger entries, an invoice and payout requests, then approves, pays and reconciles those payouts. The only role that can *verify* a deal.

## 2. Access & scope

- **Scope:** one city (`CityFinanceProfile.assigned_city_id`). No city assignment → `NOT_FOUND: No city assignment`. Super Admin reaches the same data unscoped but with `canVerify = false` (read/override only).
- **Surface:** portal only.
- **Deliberately excluded:** customers, requirements, offers, showings, follow-ups, intake. `CRM_ROLES` omits this role. Matrix reads are limited to rows **attached to a deal** (`deal_linked`).
- **Routes admitted:** `/admin` (dashboard), `/admin/transactions`, `/admin/finance/*` (including the finance-only `verifications`, `adjustments`, `reconciliation`), `/admin/payouts`, `/admin/reports` (generic reports), `/admin/notifications`, `/admin/settings`.
- **Re-authentication:** verify, submit-payment and confirm-payment require a recent re-auth (`requireRecentReauth`).

## 3. Daily workflow

```text
Deal closed by the designated closer
   │   status: pending_financial_verification
   ▼
1. Verifications queue (aging: fresh <24h · watching 24–72h · overdue >72h)
   ├─ evidence gate: Agreement linked AND status = photo_uploaded (code consumed, both signatures, photo)
   ├─ integrity gate: premium-broker close with unresolved tenant confirmation, or closing price >10% below
   │    accepted offer → HELD until a City Admin / Super Admin approves a variance exception
   ├─ Verify  → deal = verified, invoice generated, ledger entries + payout requests created,
   │            requirement → fulfilled (cascade), closer notified (commission unpaid)
   └─ Reject (reason) → deal = rejected; the requirement stays live
2. Payouts: approve (pending → approved) → submit payment / settle with bank reference
3. Reconcile a bank statement against payment references
4. Corrections: request an adjustment or reversal → Super Admin approves/rejects
```

## 4. Feature list

| Feature | Where | Rule |
|---|---|---|
| Verification stats & queue | `/admin/finance/verifications` | city-scoped; aging buckets |
| Verification detail (deal, closer, price, channel, reference, agreement evidence) | `/admin/finance/verifications/[transactionId]` | |
| **Verify deal** | same | City Finance only; evidence + integrity gates; never bypasses the gate |
| **Reject deal** | same | reason required |
| Commission queue | `/admin/finance/commissions` | payouts by state: unpaid → payment_submitted → paid |
| **Submit commission payment** | commissions | channel, reference, date (not in the future), remarks |
| **Confirm commission paid** | commissions | re-auth required |
| Payouts: list, stats | `/admin/payouts` | |
| **Approve payout** (single or batch) | payouts | `pending → approved`; idempotent; **a payee cannot approve their own payout** |
| **Settle payout** | payouts | `approved → settled`; **City Finance only**; bank reference required; cannot settle own payout; writes the `payout_debit` ledger entry once |
| **Reject payout** | payouts | **City Finance only**; reason required |
| Adjustments & reversals: request | `/admin/finance/adjustments` | amount, recipient, reason; `requestAdjustment` / `requestReversal` |
| **Reconcile bank statement** | `/admin/finance/reconciliation` | matches bank references to system payments in the city |
| Transactions (read) | `/admin/transactions`, `/[id]`, `/invoice`, `/agreement` | city scope |
| Reports | `/admin/reports` (+ commissions, deals, leakage, fallback) | not the workflow funnels |
| Dashboard | `/admin` | |

### Commission payees on verification
Broker, SubCity Admin, City Admin and the company. **Advisors earn no per-deal commission.** The split is frozen from the versioned commission rule effective at close time.

## 5. What they cannot do

- See customers, requirements, offers or showings except as attached to a deal.
- Close a deal, capture an Agreement, or hold agreement codes.
- Approve their *own* payout, or approve financial corrections (Super Admin only).
- Approve a variance exception (City Admin / Super Admin) — they only wait for it.
- Verify deals in another city.
- Override a missing Agreement — only `verifyDealManualOverride` (Super Admin, audited) can.

## 6. Hand-offs

- **From the designated closer:** a closed deal enters `pending_financial_verification`.
- **To City Admin:** deals held by the integrity gate.
- **To Super Admin:** correction requests; deals with unreachable paper.
- **Out of the system:** `materializeVerifiedTransaction` is the single future ERPNext integration point (`job_outbox`). ERPNext is **not** integrated today; finance runs inside GezaLink.

## 7. Source of truth

`finance.ts` (`resolveFinanceScope`, `verifyDeal`, `rejectDeal`, adjustments, reconciliation), `payouts.ts`, `deal-integrity.ts`, `permissions.ts` (column `city_finance`), `route-rules.ts`.
