# Stage 4: monetization (catalog, orders, payments, entitlements, boosts, subscriptions)

Goal: the full billing system built and tested end to end, shipped **behind flags** (`v2_billing`, `v2_boosts`, `v2_subscriptions`) with `billing_enforce = false`. It is switched on in Stage 7.

Reference: `../spec/monetization.md` (all section numbers below refer to it).

## S4.1 Catalog and plans (§1, §5)

- Migration: `catalog_products`, `catalog_prices` (versioned with `effective_from`, never updated in place), `plans`, `company_bank_accounts` (data migrated from `boost_bank_accounts` and `company_payment_accounts` in Stage 2's archive).
- `modules/billing/catalog.ts`: `getPriceSheet()`, `quote(items)`.
- Admin pages `/admin/catalog` (price matrix editor; a new price creates a new version), `/admin/plans`, `/admin/bank-accounts`.
- Seed: product rows with `TBD` prices, `is_active = false` (Q1).
- Tests: price versioning (a historical order keeps its price), quote arithmetic, VAT.

## S4.2 Orders, payments and receipts (§2)

- Migration: `orders`, `order_items`, `payments`, `payment_receipts`, plus the order transition seed (guard `enforce`), the CHECK that Finance cannot confirm their own order, and the financial-table grants (append only).
- `modules/billing/orders.ts`: `checkout`, `submitReceipt`, `cancelOrder`, `confirmPayment`, `rejectPayment`, `refundOrder`, and `fulfilOrder` (idempotent, §2).
- `PaymentProvider` interface plus `ManualBankProvider` (`modules/billing/providers/`).
- Reference generator (unambiguous alphabet, retry on collision). Receipt upload with a presigned PUT to `receipts/`, sha256 dedupe.
- Cron `order-expiry` with the T-24h reminder.
- Contracts: `POST /v1/orders`, `GET /v1/orders/:id`, `POST /v1/orders/:id/receipt`, `POST /v1/orders/:id/cancel`, `GET /v1/me/orders`.
- Tests: the full state machine, idempotent fulfilment under concurrent confirm (two transactions), duplicate receipt flagging, own-order confirmation denied.

## S4.3 Entitlements (§3)

- Migration: `entitlements`, `entitlement_ledger`.
- `modules/billing/entitlements.ts`: `grant`, `consumeListingSlot` (**replaces the S3.1 stub**), `consumeBoost`, `release` (credit back on reject or cancel), `expireDue` (cron `entitlement-expiry`, folded into `boost-expiry`).
- `billing_enforce = false` path: mint a grant slot (§3). Then the listings flow is re-tested with enforce on and off.
- Admin and Finance grant UI on the user detail page.
- Tests: FIFO and source priority, category matching, no double consumption (`UNIQUE` plus row lock), credit on rejection.

## S4.4 Posting fee in the listing flow

- `submitListing` with no usable slot and `billing_enforce = true` → listing `pending_payment` + an order for the chosen duration. `onOrderConfirmed` → `pending_review`.
- Wizard step 7 becomes "Review & publish". It shows *uses 1 of your plan's N slots*, *uses your credit*, or the duration and price picker, then checkout.
- Expiry and renewal: `renewListing` consumes a new slot. Reminders at T-7 and T-1.

## S4.5 Boosts and ranking (§4)

- Migration: `listing_boosts`. Indexes on `(kind, status, starts_at, ends_at)`.
- `modules/billing/boosts.ts`: `applyBoost(listing, entitlement)` and `scheduleFeatured` (inventory per city), Refresh (24 h limit), and cancellation with a credit back.
- `modules/discovery/ranking.ts`: the Premium strip (filter-matched, seeded hourly rotation, cap per page, labelled) and Featured selection for the homepage and city pages. "Recommended" orders by `ranked_at` plus the quality tie-breaker. "Newest" orders by `published_at`. Premium listings are deduplicated out of the organic results.
- Cron `boost-expiry` rewritten (end boosts, start scheduled ones, T-1d notice).
- UI: "Boost this listing" sheet (web and mobile) showing the three products with plain explanations and example placement, then checkout or spend credits. Premium/Featured badges on cards (status style, D17).
- Tests: rotation fairness (each Premium listing appears within k requests), filter correctness (a Premium listing never shows in a non-matching search), pagination stability, Featured inventory queueing.

## S4.6 Subscriptions (§5)

- Migration: `subscriptions` (partial unique for one active subscription per user).
- `modules/billing/subscriptions.ts`: subscribe (order → activate), renewal order creation, `subscription-cycle` cron (mint monthly credits, period roll, past_due → grace → lapsed with the pause policy), upgrade (immediate, pro-rata credit), downgrade (at period end), cancel at period end.
- Quota-backed slots: listing `expires_at` follows the period. A lapse pauses the overflow, newest-ranked first.
- Member badge derived from an active (not past_due) subscription.
- UI: Pricing page (public, both languages, plan comparison), "My plan" in the dashboard (usage bars: listings used of quota, credits left, renewal date, invoices).

## S4.7 Invoices and finance console (§2, §8)

- Migration: `invoices` (gapless yearly sequence, assigned on confirm inside the fulfil transaction).
- PDF generation (server side, both languages, company details, VAT line, buyer TIN if given) stored in the private bucket. Download is presigned to the owner and to Finance.
- `/admin/payments` queue and detail, `/admin/orders`, `/admin/invoices`, `/admin/revenue` (by product and period, CSV export).
- Runbook `docs/ops/payments.md`: daily reconciliation against the bank statement by reference, how to handle wrong amounts, refunds and credits.

## Stage 4 exit gate

- [ ] Staging, enforce on: posting fee purchase → receipt → Finance confirm → listing to review → live. Reject → resubmit. Expiry → cancelled order.
- [ ] Boost purchase and credit spend for all three products. Placement verified in search and on the homepage.
- [ ] Subscription lifecycle simulated with a clock-shifted test: subscribe → monthly credits → renewal → past_due → lapse pause.
- [ ] Concurrency test: double confirm creates exactly one set of entitlements.
- [ ] Invoices numbered without gaps. PDF correct in en and am.
- [ ] Flags still **off** in production, enforce false. `stage_4_status.md` written.
