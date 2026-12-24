# Phase 4: orders and billing pages on the web

Finish before phase 6. No migration: the data and the service exist.

## 4.1 Orders list (PAY-01)
- Page `/dashboard/orders` over `billing.listMyOrders` (add `listMyOrdersAction`): reference, what it is for, amount, status, date, link to the order. Unpaid orders first.
- Give each order its invoice link once confirmed.
- Behind `v2_billing`, but still open to a member who already has an order, because money may have been sent. Do the same for `/dashboard/invoices`.

## 4.2 One open boost order (PAY-01)
- `openBoostOrder` returns the caller's unpaid order for the same listing and product instead of opening another. Lock the listing row so two clicks cannot race.
- Database test: two calls, one order. Check `openPostingOrder` the same way.

## 4.3 Wording (ACC-08, ACC-09)
- Order page heading by what is bought: posting, boost or plan. The back button of a plan order goes to My plan.
- My plan and Pricing mention the posting fee only when `billing_enforce` is on.

## 4.4 Sidebar groups (ACC-10)
Fifteen flat links become four headed groups. The phone version keeps one scrolling row in the same order.

| Group | Links |
|---|---|
| Listing | My listings, Offers received, Viewing requests, Analytics |
| Looking | Saved homes, Saved searches, My offers, My viewings |
| Billing | My plan, Orders, Invoices |
| Account | Overview, Messages, Notifications, Notification settings, Verification, Profile |

## 4.5 Browser test
- Buy a plan, leave the page, find the order from the sidebar, upload a receipt, confirm as Finance in the admin screen, download the invoice.

**Done when** 4.5 passes and no purchase can be lost by closing the tab.
