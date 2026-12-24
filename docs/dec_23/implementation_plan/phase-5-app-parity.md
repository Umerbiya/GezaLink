# Phase 5: the app

Plan, Invoices, order payment, boosts, verification and the listing wizard are already in the app.

## 5.1 Flags match the web (APP-01, ACC-06)
- Plan row and screen: need `v2_billing` and `v2_subscriptions`.
- Boost action: needs `v2_billing` and `v2_boosts`.
- Invoices screen with billing off: say "not available", not "no invoices".

## 5.2 Orders list (APP-02)
- Screen `src/app/orders/index.tsx` over the existing `billing.listMyOrders` endpoint, a row on the Account tab, and `/orders` and `/dashboard/orders` in `lib/deep-link.ts`.

## 5.3 "Billed to" details (APP-03)
- Two new contracts, `billing.getBillingDetails` and `billing.saveBillingDetails`, over the services the web uses. Then `pnpm generate:api`.
- A form on the Invoices screen.

## 5.4 Agency logo and cover (APP-04)
- One new contract for an upload slot under `agencies/<profile>/`, with the size and type limits of the web upload.

## 5.5 Amharic (APP-05)
- Move the hard-coded text on the Account tab, Home and About into the message files.

## 5.6 Build and device check (APP-06)
- New preview build. On a real phone: Search opens, wizard with camera photos, plan screen, order and receipt, invoice PDF, and a notification opening the right screen. None of the plan, invoice or agency screens has a recorded run on a device.

**Not planned:** agency directory, bulk actions and full analytics. See the decisions table in the audit report.

**Done when** 5.6 passes in English and Amharic.
