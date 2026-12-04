# `billing` module (M4)

The catalog, orders and manual payments, entitlements, boosts, subscriptions and invoices.

| | |
|---|---|
| **Owns (tables)** | `catalog_products`, `catalog_prices`, `plans`, `orders`, `order_items`, `payments`, `payment_receipts`, `company_bank_accounts`, `subscriptions`, `entitlements`, `entitlement_ledger`, `listing_boosts`, `invoices` |
| **Depends on** | identity |

Source: `docs/nov_30/master_plan.md` §4. Decision R6 (TypeScript domain services) and R7 (contract-first endpoints).

## Rules

- **Only this module touches its tables.** Other modules call the functions exported from `index.ts`, never the tables and never `queries.ts` directly.
- **No bare `prisma`.** Every function takes the `Tx` from `withUser(identity, tx => …)` (`../../core/tx.ts`). A bare call runs as `service_role` and bypasses RLS without an error.
- **`assertCan(actor, '<key>', resource)` first** in every `service.ts` function, with one allow and one deny test per matrix key. A public read carries `// permissions: n/a — <reason>` instead.
- **Status changes only through `transitions.ts`**, the TS door to the SQL transition guard. Never a bare `UPDATE … SET status`.
- **Error codes are API**: stable snake_case, listed on the contract in `packages/core-sdk/src/contracts/` and added to both apps' copy maps in the same PR.
- Import the kernel from `../../core`, not from `../../domain/*` (retired in Stage 1).

## Files

| File | Purpose |
|---|---|
| `catalog.ts` (S4.1) | The price sheet and `quote` (public), the staff read (`getCatalogAdmin`), and the Admin writes `setPrice` (a NEW version, never an update) and `setProductActive`. |
| `plans.ts`, `bank-accounts.ts` (S4.1) | The plans (Admin edits, Finance reads) and the company bank accounts. |
| `money.ts` (S4.1) | Exact arithmetic in integer cents and the VAT extraction. Pure, no bigint literals (the portal compiles it at ES2017). |
| `orders.ts`, `reference.ts` (S4.2) | The order state machine (`checkout`, `submitReceipt`, `cancelOrder`, `confirmPayment`, `rejectPayment`, `refundOrder`, `fulfilOrder`) over the `_move_order` SQL door, and the 6-char order reference generator. `_move_order` mints the order's entitlements on confirm (S4.3); no invoice yet (S4.7). |
| `entitlements.ts` (S4.3) | The one gate for anything paid: `consumeListingSlot` (replaces the S3.1 stub), `consumeBoost`, `release` (credit on rejection), `grant`, `expireDue`, the staff reads, and `attachedListingSlot`. Writes are SQL doors; this file asks the matrix and maps a refusal to its bare code. |
| `posting-fee.ts`, `payment.ts`, `rules.ts` (S4.4) | The posting fee in the listing flow: the preview of the next slot (`previewListingSlot`), the price of each duration (`postingFeeOptions`), the order a submit or renewal opens (`openPostingOrder`); the buyer's payment page (`getPaymentInstructions`) and the receipt upload slot (`requestReceiptUpload`); the order rejection reason codes. The confirm half (slot attached, listing to review) is SQL, in `_move_order`. |
| `subscriptions.ts` (S4.6) | Plans for sale and the subscriber's own plan: `getPricing`, `getMyPlan`, `subscribe`, `ensureRenewalOrder` / `renewSubscription`, `upgradeSubscription`, `downgradeSubscription`, `cancelSubscription`, and the cron's two reads (`runSubscriptionTick`, `listRenewalsDue`, `markRenewalNotified`). The state changes are SQL doors; this file asks the matrix and opens the orders. |
| `providers/` (S4.2) | `PaymentProvider` and the `manual_bank` implementation. `fulfilOrder` is provider-agnostic. |
| `service.ts` | Authorization (`assertCan`) and orchestration. `(tx, actor, input) => output`. What a Fastify contract handler and a Server Action both call. |
| `queries.ts` | Read models. No authorization of its own; called from `service.ts`. |
| `transitions.ts` | The status state machine for the entities this module owns. |
| `actions.ts` | `'use server'` wrappers for the portal. Thin: resolve the actor, open `withUser`, call the service. |
| `index.ts` | The module's public surface. |
| `__tests__/` | Allow and deny tests, service tests. `*.db.test.ts` for anything that needs Postgres. |

Contracts for this module live in `packages/core-sdk/src/contracts/` and its routes in `apps/api/src/routes/v1/contracts.ts`.
