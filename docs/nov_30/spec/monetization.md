# Spec: monetization (catalog, orders, payments, entitlements, boosts, subscriptions)

Covers D6–D10, D17 (paid badges), R1, R2, Q1–Q4.

## 1. Catalog

Everything that can be sold is a `catalog_products` row with one or more versioned `catalog_prices` rows. An order line keeps the `price_id` it was bought at, so changing a price never rewrites history (the same idea as the append-only `system_configuration`).

| Product `kind` | Variant dimensions | Grants |
|---|---|---|
| `posting_fee` | purpose (`rent` / `sale`) × category (`residential` / `commercial` / `land`) × `duration_days` (30/60/90) | 1 × `listing_slot` entitlement (category-matched, duration) |
| `boost_premium` | `duration_days` (7/14/30) | 1 × `boost` entitlement of kind premium, for a chosen listing |
| `boost_featured` | `duration_days` (7/14/30) | same, kind featured |
| `boost_refresh` | pack size (1 / 5 / 10) | N × `refresh` entitlements |
| `subscription` | plan × `billing_period` (monthly / yearly) | an active `subscriptions` period (see §5) |

Category mapping: `residential` = house, apartment, condo. `commercial` = commercial. `land` = land.

### Price sheet shape (values are Q1, currently TBD)

| Purpose | Category | 30 d | 60 d | 90 d |
|---|---|---|---|---|
| rent | residential | TBD | TBD | TBD |
| rent | commercial | TBD | TBD | TBD |
| sale | residential | TBD | TBD | TBD |
| sale | commercial | TBD | TBD | TBD |
| sale | land | TBD | TBD | TBD |

| Boost | 7 d | 14 d | 30 d |
|---|---|---|---|
| Premium | TBD | TBD | TBD |
| Featured | TBD | TBD | TBD |
| Refresh (pack 1/5/10) | TBD | TBD | TBD |

All prices are ETB, `Decimal(15,2)`, **VAT-inclusive** display, with the VAT rate stored on the invoice (Q2).

## 2. Orders and payments

```
orders(id, user_id, reference 'GZ-XXXXXX' UNIQUE, status, subtotal, vat_amount, total,
       currency 'ETB', provider 'manual_bank', expires_at, confirmed_at, confirmed_by, ...)
order_items(id, order_id, price_id, product_kind, quantity, unit_amount,
            target_listing_id NULL, target_plan_id NULL, meta jsonb)
payments(id, order_id, provider, amount, status, provider_ref, created_at)
payment_receipts(id, payment_id, storage_key (private), sha256, payer_name, payer_bank,
                 paid_at, bank_reference, uploaded_at)
company_bank_accounts(id, bank_name, account_name, account_number, kind bank|wallet,
                      is_active, sort_order)            -- replaces boost_bank_accounts + company_payment_accounts
invoices(id, order_id UNIQUE, number 'GZ-INV-YYYY-NNNNNN' UNIQUE, issued_at,
         buyer_name, buyer_tin, lines jsonb, vat_rate, totals, pdf_storage_key)
```

**Reference:** 6 characters from an unambiguous alphabet (no 0/O/1/I), `UNIQUE`, shown large with a copy button, and the user is told to put it in the bank transfer reason. This is how Finance matches transfers.

### Order state machine

| From | To | Actor | Notes |
|---|---|---|---|
| — | awaiting_payment | user (`checkout`) | `expires_at = now + order_payment_window_hours` (default 72) |
| awaiting_payment | payment_submitted | user (`submitReceipt`) | receipt to the private bucket `receipts/<order>/…`. A duplicate `sha256` across orders → flagged for Finance |
| payment_submitted | payment_submitted | user | can replace the receipt until Finance acts |
| payment_submitted | confirmed | finance | the `fulfilOrder` transaction creates the entitlements and attaches them to their targets, issues the invoice and notifies the user |
| payment_submitted | rejected | finance | reason code: `amount_mismatch`, `reference_missing`, `unreadable_receipt`, `not_received`, `duplicate_receipt`, `other`. The user can submit a new receipt (→ payment_submitted) within the window |
| awaiting_payment | expired | cron `order-expiry` | target listing goes back to `draft` |
| awaiting_payment | cancelled | user | |
| confirmed | refunded | finance | reverses unused entitlements, records a refund payment row (negative), credit note |

- `fulfilOrder` is **idempotent**, keyed on `order_id`, and runs in one transaction with the entitlement inserts. A double click by Finance cannot grant twice: `UNIQUE (source_order_item_id)` on `entitlements`.
- Finance cannot confirm their own order (DB CHECK through the trigger, matrix rule).

### Provider adapter (D6)

```ts
interface PaymentProvider {
  id: 'manual_bank' | 'chapa' | 'telebirr';
  startPayment(order): Promise<{ kind: 'instructions'; accounts; reference } | { kind: 'redirect'; url }>;
  handleCallback?(req): Promise<{ orderId; status: 'paid' | 'failed'; providerRef }>;  // webhooks later
}
```

Only `manual_bank` ships. `fulfilOrder` is provider-agnostic: a confirmed webhook later calls the same function that the Finance "Confirm" button calls today.

## 3. Entitlements (the one gate)

```
entitlements(id, user_id, kind listing_slot|boost_premium|boost_featured|refresh,
             category NULL, duration_days, source order|subscription|grant|migration|credit,
             source_order_item_id UNIQUE NULL, subscription_id NULL,
             status available|consumed|expired|revoked,
             consumed_by_listing_id NULL, consumed_at, valid_until, created_at)
entitlement_ledger(id, entitlement_id, event, actor_id, at, note)   -- append-only audit
```

- **Consumption is always FIFO by `valid_until`**, then source priority: `credit` > `migration` > `grant` > `subscription` > `order`. Credits and grants are spent before paid stock.
- `consumeListingSlot(listing)` looks for an available slot with a matching category. It falls back to a subscription quota slot (§5). If neither exists, the result is `needs_payment`.
- While `billing.enforce = false` (free launch window, D19), `consumeListingSlot` mints a `grant` slot on the fly with `duration = free_window_duration_days`. The *rest of the code is identical*, which is the point of the gate.
- Admin and Finance can `grant` entitlements (goodwill, support), and the grant is logged.

## 4. Boosts and ranking (D10, R1, R2)

```
listing_boosts(id, listing_id, kind premium|featured|refresh, entitlement_id UNIQUE,
               starts_at, ends_at NULL (refresh), status scheduled|active|ended|cancelled)
```

- A boost can only be applied to an `active` or `under_offer` listing. Pausing a listing does **not** stop the boost clock (stated at purchase). If the listing reaches a terminal state, the boost is cancelled, and any remaining days of 3 or more are credited back as a boost entitlement of the same kind.
- **Premium (top of search):** for a search request, take up to `premium_slots_per_page` (default 3) Premium listings that match *all* of the user's filters. Rotate them by a seeded shuffle keyed on (search hash, hour), so every Premium listing gets fair exposure. Place them at the top with a "Premium" label (R2). Premium listings are *not* repeated in the organic list on the same page.
- **Featured:** eligible for the homepage carousel and the city/category landing pages (rotation as above, cap `featured_slots_per_city`), with a "Featured" badge and a gold card border. Inventory is limited per city: if `featured_slots_per_city × 3` active Featured boosts already exist, the purchase is queued to `scheduled` with the next available `starts_at`, and the user sees the date before paying.
- **Refresh:** sets `listings.ranked_at = now()`. Limited to one Refresh per listing per 24 h. Its pack entitlements are spent one at a time.
- **Organic "Recommended" sort:** `ranked_at DESC` with a quality tie-breaker (photo count, description length, trust badge). The "Newest" sort uses `published_at DESC`, which a Refresh cannot game. Price sorts ignore boosts apart from the Premium strip.
- `cron boost-expiry` (kept, rewritten) ends boosts and starts scheduled ones.

## 5. Subscriptions (D9)

```
plans(id, code basic|pro|agency, name_en, name_am, listing_quota, monthly_boost_credits jsonb
      {premium:n, featured:n, refresh:n}, max_listing_duration_days, analytics bool,
      priority_support bool, badge pro_member|agency_member, allowed_account_types, is_active, sort)
subscriptions(id, user_id, plan_id, billing_period, status, current_period_start,
              current_period_end, grace_until, cancel_at_period_end, order_item_id)
```

- **One active subscription per user** (partial UNIQUE index).
- **Quota model:** a subscriber can have up to `listing_quota` listings in the states (`pending_review`, `active`, `paused`, `under_offer`) that are backed by a `subscription` slot. Each such listing's `expires_at` follows `current_period_end` and renews with the plan, so subscribers never pay per listing within their quota. Beyond the quota they can still buy single posting fees.
- **Monthly credits:** at each period start (`subscription-cycle` cron), boost credits are minted with `valid_until = period end`. Unused credits expire and do not roll over.
- **Renewal (manual payments):** at T-7d and T-1d a renewal order is created (`awaiting_payment`) and the user is notified. When it is confirmed, the period extends from `current_period_end`, with no gap.
- **Lapse:** at period end without payment the status becomes `past_due` and `grace_until = end + grace_days` (default 7). The listings stay live and the member badge is **hidden** (a paid badge ends with payment). When grace ends: `lapsed`. Quota-backed listings beyond what single slots cover are **paused** (newest-ranked first), and the user is told how to convert them to paid postings.
- **Upgrade** mid-period: a new order for the higher plan at full price, starting immediately. The remaining value of the old plan is credited as listing-slot and boost credits pro rata (simple, no cash). **Downgrade:** takes effect at period end.
- Plans can restrict `allowed_account_types` (for example, the Agency plan only for `agency`).

## 6. Free launch window and migration grace (D16, D19, Q4)

- `system_configuration.billing_enforce` (bool, default `false`) and `free_window_duration_days`.
- Migrated active listings get a `migration` slot entitlement with `valid_until = cutover + grace_days`.
- Turning on `billing_enforce` does not affect listings that are already live. Their current slot simply runs out and the normal expiry and renewal flow takes over.

## 7. Notifications triggered by billing

`order.created` (payment instructions), `order.reminder` (T-24h before expiry), `order.confirmed` (receipt plus invoice link), `order.rejected` (reason, how to fix), `order.expired`, `subscription.renewal_due` (T-7, T-1), `subscription.past_due`, `subscription.lapsed`, `boost.started`, `boost.ending` (T-1d), `listing.slot_expiring` (T-7, T-1). All are bilingual templates (see `engagement.md` §5).

## 8. Finance console

- **Queue:** `payment_submitted` orders, oldest first. Each row shows reference, user, total, receipt thumbnail, duplicate-hash warning, and how long it has waited against the SLA.
- **Detail:** receipt zoom, order lines, user history, buttons for Confirm / Reject (with reason) / Request clearer receipt.
- **Reports:** revenue by product, day and period. Outstanding orders. Refunds. CSV export for accounting.
- **Bank accounts:** CRUD (admin), shown in checkout by `sort_order`.
