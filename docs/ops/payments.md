# Payments runbook (Finance and Admin)

Gezalink takes payment by bank transfer (decision D6). A buyer pays into a company account, uploads the receipt, and Finance confirms it by hand. This page is the daily routine, how to reconcile, and what to do when a payment is not clean. The code behind it is `packages/api/src/modules/billing/` (spec: `docs/nov_30/spec/monetization.md` §2 and §8).

The screens, in the sidebar under **Billing**:

| Screen | Use it to |
|---|---|
| `/admin/payments` | Work the queue: receipts waiting for a decision, the longest wait first. |
| `/admin/payments/<order>` | Decide one order: zoom into the receipt, see the lines, the duplicate warning, the buyer's other orders. |
| `/admin/orders` | Find any order in any state, by reference or buyer name. |
| `/admin/invoices` | Find an invoice, download its PDF, export the list as CSV, edit the seller details (Admin). |
| `/admin/revenue` | Revenue by product and period, outstanding money, CSV for the accountant. |
| `/admin/bank-accounts` | The company accounts buyers pay into (Admin edits). |

Admin and Finance can use all of these. A moderator and a member cannot. **You cannot decide an order you placed yourself**: the screen and the database both refuse it. Ask another Finance or Admin user.

## The service level

A receipt should have a decision **within 24 hours** of arriving (`PAYMENT_SLA_HOURS`, `modules/billing/rules.ts`). The queue shows how long each receipt has waited, counted from the moment the buyer uploaded it, not from when the order was opened. Under 18 hours is plain, from 18 hours it says "due soon", from 24 hours it says "late". The buyer is told on the payment page that most payments are confirmed within one working day.

An order that nobody pays expires on its own 72 hours after checkout (`order-expiry` cron, hourly); the buyer gets a reminder 24 hours before. A rejected receipt keeps the order open until that same deadline, so the buyer can upload a new one.

## The daily routine

1. Open `/admin/payments`. Start at the top: that is the longest wait.
2. For each order, open the bank statement for the company account the buyer paid into (the account is on the receipt; the buyer chose from the active accounts in `/admin/bank-accounts`).
3. Find the credit. A transfer matches the order only when **all four** hold:
   - the **reference** (six characters, for example `K7M3PQ`) is in the transfer's reason or narration;
   - the **amount** equals the order total exactly (the page says "Total to find in the bank");
   - the money has **arrived in the account** (a screenshot alone is not proof);
   - the **date** is after the order was opened.
4. Decide on the order's page:
   - **Confirm payment** when all four hold. In one step the buyer receives what they bought (a listing slot, a boost, a plan), the listing goes to review, an **invoice** is issued with the next number, and the buyer is notified.
   - **Ask for a clearer receipt** when the picture cannot be read. This rejects the receipt with the reason `unreadable_receipt` and the buyer uploads another.
   - **Reject receipt** with a reason when something does not match (below).
5. A decision is final for that receipt. A confirmed order can only be refunded, not edited.

Confirming twice is safe: a second click, or a second tab, finds the order already confirmed and changes nothing (one set of stock, one invoice).

## When a payment is not clean

| What you see | What to do |
|---|---|
| **Less than the total** | Reject with `amount_mismatch`, and say in the note how much arrived. The system has no partial payments: the buyer must pay the full total against the order. Settle the earlier transfer outside the system (return it, or count it toward the new transfer) and write which in the note. |
| **More than the total** | Confirm the order. Return the excess by bank transfer outside the system and note it in your own ledger against the reference. The system does not record a partial refund. |
| **The reference is missing from the transfer** | If exactly one open order matches the amount, payer name and time, confirm it. If it is ambiguous, reject with `reference_missing` and ask the buyer to resend the receipt with the bank's own transaction reference. |
| **The receipt shows a transfer that is not in the statement** | Reject with `not_received`. The buyer can resubmit when it has arrived. |
| **The red "same receipt file is attached to another order" banner** | One transfer cannot pay two orders. Open both. Confirm at most one, and reject the other with `duplicate_receipt`. A repeated file is not proof of fraud: a buyer may resend a proof after a rejection, so the warning never blocks you. |
| **A receipt you cannot read** | "Ask for a clearer receipt". |
| **A transfer from someone else** | Fine if the amount and reference match (a relative or an employer pays). Confirm; the receipt records the payer's name. |
| **The buyer says they paid but there is no receipt** | Nothing to do on the order: ask them to upload it from the payment page. You cannot upload for them. |
| **The order has expired** | An expired order cannot be confirmed. If the money did arrive, the buyer opens a new order; refund the old transfer, or grant the stock yourself from the user's page (`entitlement.grant`: Admin and Finance can; a written reason is required and logged). |

## Refunds and credits

- **Refund** (`Refund order…` on a confirmed order): takes back the stock the order bought that is **not yet used**, records a negative payment row, and marks the invoice refunded. The invoice and its number stay. A listing slot already attached to a live listing stays used. The money itself goes back to the buyer by bank transfer **outside the system**: put its bank reference in the refund note.
- **A listing a moderator rejects** is not refunded. The slot comes back to the lister as a **credit** they use to resubmit (decision Q3). A moderator's take-down of a live listing gives no credit.
- **A cancelled subscription** is not refunded pro rata (decision Q3). It stops renewing and keeps its listings until their own end dates.
- **Goodwill stock** is granted from the user's page in Users, not by refunding.
- A **credit note** is not issued by the system yet. A refunded invoice shows as refunded and keeps its number. If the tax authority requires credit notes, that is a follow-up (see `docs/nov_30/stage_4_status.md`, S4.7 deviations).

## Reconciling against the bank statement

Do this at the end of every working day, and again at month end.

1. Open `/admin/revenue`, set **From** and **To** to today, choose **Whole period**.
2. **Confirmed (incl. VAT)** must equal the sum of the day's bank credits that carry a Gezalink reference and that you confirmed. If it does not, open `/admin/orders`, filter **Confirmed**, and compare reference by reference.
3. **Receipts waiting for Finance (now)** should be zero, or every one of them inside the 24 hour target.
4. **Orders waiting for the buyer to pay (now)** are not money yet. Do not count them.
5. Every bank credit with a reference that is **not** in the confirmed list is either a receipt not yet uploaded, a transfer to the wrong reference, or an expired order. Chase it the next morning.
6. At month end, **Export as CSV** on `/admin/revenue` (grouped by month or day) and on `/admin/invoices` (the same period) and send both to the accountant. The revenue file is VAT-inclusive gross by product, with the refunded part; the invoices file has the exact net, VAT and total of each invoice. They do not need to add up line by line: VAT is taken out once per order, on the order total, so use the invoices file for VAT.

Days are Addis Ababa days. Money counts on the day Finance **confirms** it, not the day the buyer paid.

## Invoices

- Format `GZ-INV-YYYY-NNNNNN` (decision Q2's default). The year is the calendar year in Addis Ababa. The sequence is **gapless**: the number is taken inside the transaction that confirms the order, so a confirmation that fails gives its number back and nothing is skipped. If you ever see a gap, treat it as an incident: do not renumber anything, and ask an engineer to look at `invoice_counters` and the `invoice_issued` rows of the audit log.
- An invoice is a **snapshot**. The seller, the buyer, the lines and the VAT rate are copied when it is issued, and the database refuses every later change (only the PDF keys and the refund mark move) and every delete. Editing the seller details or the VAT rate affects new invoices only.
- **The VAT rate** is in System Config (`vat_rate`, default 0.15). Catalog prices include VAT; the invoice shows the net, the VAT at the rate the order was priced at, and the total.
- **The seller** (company name, TIN, address, email, phone) is edited by Admin at the bottom of `/admin/invoices`. The TIN is optional until decision Q2 is answered.
- **The buyer's "billed to"** is whatever the buyer saved on their Invoices page (name, optional TIN, address). If they saved nothing the invoice uses their agency's business name, or their account name.
- **The PDF** is made by a background job a few seconds after the confirmation, in English and in Amharic, and stored in the private bucket. The buyer and Finance download it from a link that expires after five minutes. Until the job has run the buttons say "being prepared".

### If a PDF stays "being prepared"

The queue is the `job_outbox` table, drained by `apps/api` (`POST /internal/jobs/drain`, driven by `apps/scheduler`).

1. Check the job: `SELECT id, attempts, last_error, deferred_at FROM public.job_outbox WHERE kind = 'invoice.render' AND done_at IS NULL ORDER BY created_at;`
2. `last_error` says what failed. The usual cause is the private bucket not being configured (`R2_DOCS_BUCKET` unset: the job refuses to write a document to the public bucket). Fix the setting.
3. A claim is a lease of 10 minutes (`OUTBOX_LEASE_MINUTES`): if the API died mid-drain, the row is taken again by a drain after that, and the take counts as an attempt. `GET /internal/jobs/stats` shows `stale_claims` per kind and `GET /internal/cron/health` reports `outbox.stale_claims`; a claim that is still stale after 20 minutes makes the outbox unhealthy (no drain is running).
4. After five failed attempts the row is parked (`deferred_at` set). Replay it: `UPDATE public.job_outbox SET deferred_at = NULL, attempts = 0 WHERE kind = 'invoice.render' AND done_at IS NULL;` then wait for the next drain.
5. The invoice itself is fine meanwhile: only its PDF is missing. Nothing needs to be re-issued.

## Switching billing on (the owner's runbook, R6.1)

Nothing here is done by an engineer on the owner's behalf: the catalog entry and the `billing_enforce` flip are the owner's, on staging first, then production. The code only refuses what is wrong.

### What the database now guarantees

An `order_items` line cannot be written, by any role (the service, a member through row security, `service_role`, a superuser), unless:

- `unit_amount` is exactly the amount of the `catalog_prices` row named by `price_id`;
- `product_kind` is the kind of that price's product;
- that price was **the version in force at the order's `created_at`** (it had started, and no later version had started);
- `quantity` is above zero;
- the order's `created_at` is not in the future and not more than ten minutes old (a member may set that column, so without this a back-dated order would buy at an old price).

Otherwise the insert fails with `price_mismatch` (trigger `fn_order_items_price_matches`, the S7.1 item A1). The checkout takes its quote at the database's clock, so a price saved while someone checks out cannot make the two disagree except for the instant a price starts. **If an engineer sees `price_mismatch` from a real checkout**, it is that instant, or a bug: the buyer retries, and a second failure is a bug to report with the order's product and the time. The failing rule is in the error's DETAIL in the API log.

### Entering the prices (Q1)

1. Admin opens `/admin/catalog` on **staging**. The 30 variants are seeded inactive with no price. For each one to be sold, enter the ETB amount (VAT-inclusive) and switch it on. A product cannot be switched on without a price in force (`price_not_set`), so a TBD cell can never be sold by accident.
2. A price is never edited: a change is a new version, which takes effect from its own start time. Orders already opened keep the version they were quoted at. **Adjust prices through the catalog, never by a database change.**
3. Plans (`/admin/plans`): a plan with an unset term cannot be activated.
4. Check the public sheet at `/pricing` (and the listing flow's "what it costs") against the amounts you meant.
5. Repeat on **production** after the staging run below has passed. Production's catalog is entered separately: a staging price does not carry over.

### The staging purchase run (do this before production)

With the prices in on staging and `v2_billing`, `v2_boosts` and `v2_subscriptions` on, billing still **not** enforced:

1. As a member with a verified phone, buy one of each through the screens: a boost on a live listing, a plan (start), and force a posting fee by setting `billing_enforce` on **staging only** for the posting-fee step (then set it back).
2. For each: the order is `awaiting_payment` with the right total; upload a receipt; as a different Finance or Admin user confirm it. The buyer gets the stock, an invoice is issued, the invoice PDF opens.
3. Try the forged case once, in `psql` on the staging database as `authenticated` (a member's id as `sub`): insert an `orders` row and an `order_items` line with the right `price_id` and a smaller `unit_amount`. It must fail with `price_mismatch` and leave no row.
4. Record the run (date, who, each order reference, the three results, the forged attempt's output) in `docs/dec_13/r6_1_staging_run.md`.

### Who flips `billing_enforce`, and when

The **owner** (an Admin), in `/admin/settings`, group Billing. Preconditions (v2 S7.5): the prices set and approved, VAT confirmed (Q2), the bank accounts live, Finance trained on this page, at least two Finance and two Moderator staff accounts, and the staging run above recorded.

| When | Step |
|---|---|
| Before | `v2_billing`, `v2_boosts`, `v2_subscriptions` on in `/admin/flags` with `billing_enforce` still off: boosts and plans are for sale, posting stays free. |
| **T-14 days** | Notify listers that posting fees start on date D (the notice goes out of the owner's own channels; the free-window end is decision Q4). |
| **T-3 days** | Second notice. Re-check the catalog and `/pricing`, and that `/admin/payments` has two people who can decide. |
| **Day D** | Set `billing_enforce` to on. The page asks for a **reason** and a confirmation; each save is a new settings version with an audit row (`system_configuration_changed`). Suggested reason text: `Billing switched on, posting fees start today (D = YYYY-MM-DD). Prices version <date>, notices sent T-14 (<date>) and T-3 (<date>), staging run recorded in r6_1_staging_run.md.` Migrated listings keep their `migration` slots until the grace ends (Q4). |
| After | Watch daily for two weeks: the payment queue against its 24-hour SLA, the share of drafts that reach a paid order, abandoned orders (they expire at 72 hours), support questions. To switch off in an emergency, set `billing_enforce` off again with a reason; orders already opened stay payable. |

## Decision Q2 is still open

`docs/nov_30/decisions.md` Q2 (is the company VAT-registered, must every invoice carry a TIN, is there an ERCA receipt format) is unanswered. The default is in force: the number format above, VAT shown as a rate, an optional TIN for the buyer and for the seller. When Q2 is answered, the changes are: a required seller TIN (a check in `updateCompanyProfile` and the migration's CHECK), a different number format (`_issue_invoice` and `invoices_number_format`), a fiscal-year rather than calendar-year counter (the `year` expression in `_issue_invoice`), and credit notes. Invoices already issued are never rewritten: new rules apply from a date.

## Who to call

An engineer, with the order's reference, for: a confirmation that errors, a gap in the invoice numbers, a PDF that is wrong, two invoices for one order (this cannot happen: `invoices.order_id` is unique), or a buyer who got stock twice. Admin, for: a change of bank accounts and the seller's details.
