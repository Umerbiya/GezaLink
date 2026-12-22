# Stage 4: orders, before billing (PAY-01)

## 4.1 Reuse an open boost order
- In `openBoostOrder`, return the caller's existing open order for the same listing and product (as `openOrderFor` does for plans). Guard concurrent calls (lock the listing row). Database test: two calls, one order.
- Check `openPostingOrder` with the same test.

## 4.2 "My orders" on web and app
- Web `/dashboard/orders` and an app screen over `billing.listMyOrders`, linking to the existing order pages; add the deep link. No migration.
