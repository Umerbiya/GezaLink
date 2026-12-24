# Phase 6: switch billing on

Mostly owner decisions. Phases 4 and 5 come first.

## 6.1 Owner decides (BILL-01)
- Prices for the 15 posting fees, 9 boosts and 6 plan products.
- For Basic, Pro and Agency: number of listings, monthly boost credits, longest listing duration.
- VAT registration and TIN (Q2), refunds (Q3), length of the free period (Q4).

## 6.2 Owner enters it in the admin console
- `/admin/bank-accounts`: replace the placeholder account numbers (BILL-02). Have a second person check them.
- `/admin/invoices`: the seller's legal name, TIN and address, which are printed on every invoice.
- `/admin/catalog` and `/admin/plans`: prices and terms, then activate.

## 6.3 Pass the Stage 4 gate on staging (BILL-03)
- Run `docs/dec_13/release_runbook.md` Part C again with the real prices. Include the posting fee with `billing_enforce` on, which this audit did not run.

## 6.4 Switch on, one step at a time

| Step | Flag | What appears |
|---|---|---|
| 1 | `v2_billing` for one test account | Invoices, Orders. Buy something, confirm it, check the invoice |
| 2 | `v2_billing` for everyone | the same |
| 3 | `v2_boosts` | Boost on live listings |
| 4 | `v2_subscriptions` | My plan, Pricing |
| 5 | `billing_enforce` (settings) | Posting is no longer free. Announce this first |

**Undo:** switching `v2_billing` off stops new purchases. Orders already open can still be paid, cancelled or refunded.

**Done when** a real transfer for a real order is confirmed and its invoice downloaded.
