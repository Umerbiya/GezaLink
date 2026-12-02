# Stage 4 status: monetization

Updated as each phase lands. Plan: `implementation_plan/stage-4-monetization.md`. Where the plan and the code disagree, the code wins and the deviation is recorded here.

## S4.1 Catalog and plans

**Built on the S2.5 baseline plus S3.1 to S3.5, not on production.** Nothing here touches production. The migration `20261202140000_v2_catalog_plans` applies cleanly on a database built the way CI builds one (`roles.sql` + `migrate deploy`, seven migrations) and on one that also holds the S2.3 handoff rows; `prisma migrate diff` shows nothing from it except the one index Prisma cannot express (`uq_catalog_products_variant`, `NULLS NOT DISTINCT`).

### Shipped

| Layer | What |
|---|---|
| DB migration | Enums `CatalogProductKind`, `BillingPeriod`, `BankAccountKind`. Tables `plans` (3 seeded rows), `catalog_products` (30 seeded rows, all inactive), `catalog_prices` (append only), `company_bank_accounts`. Row security, column grants and audit triggers for each. `system_configuration.vat_rate` (`numeric(5,4)`, default 0.15, CHECK 0..1) and `_cfg('vat_rate')`. The data move from `archive_v1.v2_handoff_bank_accounts`. |
| Service | `packages/api/src/modules/billing/`: `catalog.ts` (`getPriceSheet`, `quote`, `getCatalogAdmin`, `setPrice`, `setProductActive`), `plans.ts` (`listPlans`, `updatePlan`), `bank-accounts.ts` (`listBankAccounts`, `createBankAccount`, `updateBankAccount`), `money.ts` (exact integer-cent arithmetic and the VAT extraction), `actions.ts` (eight Server Actions). The `./modules/billing/actions` export is in `packages/api/package.json`. |
| System settings | `vat_rate` joins `SystemSettings` (default, bounds, validation) and the System Config form. |
| Portal admin | `/admin/catalog` (the price matrix, a per-cell price editor and on-sale switch, the price history), `/admin/plans` (a card per plan), `/admin/bank-accounts` (add, edit, retire, restore). Admin edits; Finance reads (controls hidden, inputs disabled, and the action refuses them anyway). The three sidebar entries are under a new "Billing" section for Admin and Finance. `ROUTE_RULES` already had these routes. |
| Docs | `CLAUDE.md`, `docs/architecture/marketplace.md` (modules, §5, schema map), `docs/architecture/permission-matrix.md` (deviation 8), the module README, the S2.6 runbook note, `amharic_review.md`. |

Skipped layers, because S4.1 has nothing in them: **`packages/core-sdk` contracts and `apps/api` routes** (the plan lists no endpoint; the price picker that needs `GET` of the price sheet is S4.4, and it will add the contract with its consumer, so `pnpm generate:api` has nothing to regenerate and produced no diff), and **`marketplace-app`** (no screen, and no endpoint to call). The admin screens are English only, like every other admin screen; the Amharic is the product and plan names in the data (`name_am`), listed for review.

### What the tests prove

| File | Tests | What |
|---|---|---|
| `billing/__tests__/money.test.ts` | 19 | The decimal reader and printer (exact, no floats; a table of refusals), the VAT extraction `gross × r / (1 + r)` against hand-worked cases, round half up at the cent (at a 100 % rate every odd cent ends in .5), a 0 % rate, **5,000 random cases against an independent `decimal.js` implementation**, and the order totals: lines add up, VAT is taken once on the total so **splitting an order into more lines never changes what is charged**, `subtotal + vat = total` exactly over 2,000 random orders. |
| `catalog.db.test.ts` | 27 | As the real roles (`authenticated`, `anon`), rolled back. **The seed** is the whole spec sheet (30 products: 15 posting fees on the five purpose and category rows by 30/60/90, boosts 7/14/30, packs 1/5/10, three plans monthly and yearly), none on sale, none priced, and a product row cannot mix dimensions or repeat a variant. **Versioning**: a new price is a new row and the old one is untouched; **a quote taken before a price change keeps its `price_id` and amount, and the answer for any earlier moment never changes**; a scheduled price takes effect at its moment and a guest never sees it early; UPDATE, DELETE and TRUNCATE are refused even to the service role; a back-dated or equal version is refused. **Switching on** needs a price in force (a future-dated one does not count). **Price sheet and quote**: a guest sees only products on sale; VAT at 15 %, 5 % and 0 %; merged lines; every refusal (`empty_quote`, `too_many_items`, `invalid_quantity`, `product_not_found`, `product_not_available`); the code default of the VAT rate equals the column default and `_cfg`. **Permissions**: one allow and one deny per key (`catalog.manage` Admin yes, Finance, moderator, user forbidden, suspended admin `account_suspended`); the read is Admin and Finance; the database is the second wall (RLS refuses a write by anyone else, columns an editor does not own give `permission denied`). **Audit**: one row per price and per switch, none for a no-op. |
| `plans-bank.db.test.ts` | 15 | Plans: seeded TBD and off, read by Admin and Finance only, edited by Admin only (`plan.manage`), a patch merges over the stored row, **a plan with a TBD term cannot be put on sale and an active one cannot go back to TBD** (service code `plan_incomplete` and the database CHECK), 14 malformed terms each give their code, code and badge are out of an editor's reach, the public sees a plan only while it is on sale, audit. Bank accounts: create, edit, retire in checkout order, `bank_account.manage` Admin only, the read Admin and Finance, **one account number is one account whatever the spaces, dashes and case**, nine malformed forms, never deleted, invisible to a plain user and a guest, audit. |
| `archive-move.db.test.ts` | 1 | Against the handoff table itself, not a list in the test: every usable account number is one row, nothing is invented, a duplicate that had an active row survives active, a wallet stays a wallet, the order is rewritten 10, 20, 30. On a database with no `archive_v1` it proves the table starts empty. **I corrupted a row to see it fail, then restored it.** |
| `apps/portal/lib/billing.test.ts` | 19 | The matrix layout is built from the products (a 45-day fee becomes a column; every product is placed exactly once); the price field accepts exactly what `toMinor` does (a table run through both); **every code the billing module raises has admin copy, and no copy is stale**; the plan form's completeness rule and its refusals; the bank-account form's alphabet is the service's own pattern. |
| `apps/portal/components/billing/render.test.ts` | 12 | The three views rendered to static HTML: TBD cells, a priced and a scheduled cell, the history newest first with its states, the VAT line, Admin has the controls and Finance has none (every input disabled), an empty catalog and an empty account list. **Not looked at in a browser.** |
| `apps/portal/lib/sidebar-nav.test.ts`, `route-rules.test.ts` | | The three links are shown to Admin and Finance only and admitted by the route table. |

### Verification run (2026-12-02)

| Check | Result |
|---|---|
| `packages/api` vitest, `DATABASE_URL` = a database built by `roles.sql` + `migrate deploy` | 1,927 passed, 9 skipped (the R2 suite, no credentials), 0 failed (before the data move was switched to the handoff table; the billing suites, 62 tests, were re-run after on both scratch databases) |
| `apps/portal` vitest | 396 passed |
| `packages/core-sdk` vitest | 88 passed |
| `apps/api` vitest | one real failure, fixed: `invalid_amount` was pinned as a dead client key and is now raised by the billing service (it left `DEAD_CLIENT_KEYS`, as `profile_not_found` did in S3.4). **One failure remains and is not from S4.1**: `registry.test.ts` "registers exactly the functions the mobile apps call" lists 20 `owner_*`, `get_my_listings` and boost RPCs that `marketplace-app` no longer calls, because S3.6 removed the owner screens. It reads `marketplace-app/src`, which S4.1 does not touch. |
| `pnpm generate:api` | no diff |
| `type-check`: portal, `apps/api`, `core-sdk`, `api-client` (`type-check:rn`) | pass. (`packages/api` has no script; `tsc --noEmit -p` shows two errors in `listings/__tests__/checks.test.ts` that were there before.) |
| `lint`: `packages/api` 0 errors; the portal files I wrote 0 errors, 0 warnings | The portal as a whole has 61 existing warnings. |
| `infra/scripts/verify-legacy-sweep.sh` | no new hits |
| `prisma migrate diff` (scratch DB to `schema.prisma`) | only `uq_catalog_products_variant` |

### Deviations from the plan

1. **The data move reads `archive_v1.v2_handoff_bank_accounts`, not the two raw archive tables.** The plan says "migrated from `boost_bank_accounts` and `company_payment_accounts`". S2.3 had already written the de-duplicated union for S4.1 to read (decision B2), so the migration reads that, and takes `kind` (wallet or bank) from the archived `company_payment_accounts` row of the same number because the handoff has none. A row with no bank or holder name cannot pass the new CHECKs and is left behind; the migration's NOTICE gives the counts. (My first version re-derived the union from the raw tables; on the same fixture it produced exactly the handoff's four rows, which is a useful cross-check, and it was then replaced.)
2. **`system_configuration.vat_rate` is added here.** The plan says "quote with VAT" and decision Q2 says a configurable rate defaulting to 15 %, but names no column. It follows the S3.2 and S3.4 pattern (column, `_cfg` key, `SystemSettings`, the System Config form). `billing_enforce` is **not** added: the S0.2 comment in `flags.ts` said S4.1 would, but the free-window gate is the entitlement seam of S4.3, which first reads it. The comment now says S4.3.
3. **The tables are written by the service as `authenticated`, not through SQL doors.** The status-door pattern is for a status column, and there is none in S4.1. So this follows S3.1 (row security, column grants), with audit triggers (S0.2's pattern) instead of audit rows written by a door. An editor can change only `is_active` on a product, the terms of a plan (not its code, badge or creation date) and a bank account; prices are insert only.
4. **No new matrix key for the staff read.** The spec gives Finance "read" on the three pages and the matrix has no read key. The service asks `payment.confirm` (Admin and Finance), documented in `permission-matrix.md` (deviation 8).
5. **`plans.badge` is a column, as the spec has it, and `no-verified-flags.test.ts` now names it.** That test pins "the only badge columns" and flagged it. It is the mapping from a plan to the status badge it confers (fixed by the migration, not editable), not a stored state: a member's badge will be derived from an active subscription in S4.6 and hidden when it lapses. The allow-list entry says so.
6. **Plan terms are nullable, with a CHECK, instead of seeded with invented numbers.** Quotas and credits are TBD under Q1. A NULL column is "TBD" and `plans_active_needs_terms` stops a plan being on sale while any is NULL. The same idea as the price: no row is TBD, and a product cannot be switched on without one (trigger `price_not_set`).
7. **A scheduled price is supported in the service (`effectiveFrom`) but the screen only sets prices that start now.** The history table and the cell show a scheduled version if one exists. A date field can be added to the cell if the product owner wants to schedule from the UI.
8. **VAT is extracted once from the order total, not per line.** Per-line rounding makes a split order charge a different VAT than the same order whole. The test proves the split-invariance. S4.2's `orders.vat_amount` should be this number, and S4.6's invoice should copy the rate.
9. **A product has no editable name or sort order.** Names are seeded in both languages (Amharic is a draft for review). An editor can switch it on and off and set its price; adding a new variant (a 14-day boost) is a migration.

### Open

- **The admin screens have not been opened in a browser** (static render tests only). That includes the Radix switch, the inline price editor and the plan card layout at narrow widths.
- **The Amharic product and plan names are drafts** (four rows in `amharic_review.md`).
- **Q1 (the prices) and Q2 (is the company VAT-registered, does an invoice need a TIN) are still open.** Nothing can be sold until the first is answered; the 15 % default is the planning assumption.
- **A latent bug from S3.4, not fixed here:** `updateSystemConfig` copies the current row into a new version column by column, and it does not copy `badge_fast_reply_hours` and `badge_fast_reply_min_threads`. Saving the System Config form therefore resets both to their defaults (4 hours, 5 threads). `vat_rate` is carried correctly (it goes through `SYSTEM_SETTING_KEYS`). Worth a two-line fix and a test; I left it because it is outside this phase.
- **Bank accounts are readable by staff only.** Checkout (S4.2) must add what a buyer with an order may read (the active accounts), by policy or a function.
- **Production.** The migration ships with the Stage 3 migrations in the next release window; it has not been rehearsed on production's data, and the runbook says so. `infra/postgres/extracted/` has not been re-extracted.
- CI could not run (billing lock, see S0.1); verification above is local.
