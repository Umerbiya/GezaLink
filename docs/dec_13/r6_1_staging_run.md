# R6.1 staging purchase run (2026-12-18)

Status: **done.** The trigger and the new code are on staging; three purchase paths over the REST API and one through the portal's screens passed under it; Finance confirmed the three REST orders in the console (stock, invoices, PDFs, notices); a forged amount and a back-dated order were refused. Everything here ran on staging (`gezalink-staging-*`, `staging.gezalink.et`); production was not touched.

## What was deployed to staging

| Step | Detail |
|---|---|
| Code | `git archive HEAD` (commit `cdc37d7`) of `apps packages infra scripts` and the root manifests, `rsync -rc` onto `/opt/gezalink-staging` (about 43 files differed; `infra/env`, `infra/.env*`, `infra/secrets` excluded; replaced files kept in `/opt/gezalink-backups/staging-tree-pre-R6.1-<ts>/`) |
| Migration | `20261224100000_v2_order_items_price_guard` through an `ssh -L 55434` tunnel as `gezalink_owner`: applied, `prisma migrate status` "Database schema is up to date!" (32 migrations). The trigger `trg_order_items_price_matches` is enabled; the function is owned by `gezalink_owner` |
| Images | `api` and `portal` rebuilt on the host (`nice -n 19`), rolled out with `up -d --no-deps` (api: both replicas healthy; portal healthy; `GET /v1/config` 200, the portal's `/en` 200) |
| Prices | None entered. Staging already carried the earlier test catalog (7 priced products: posting fee rent residential 30 d and 60 d at 100.00, Premium 7 d 300.00, Featured 7 d 400.00, refresh packs 50.00 and 250.00, Pro monthly 1,000.00), `billing_enforce` on. Production's catalog is the owner's to enter |

## Three real purchase paths, with the trigger live (new `checkout()`)

A fresh member `r61-buyer@` (signed up through the API, phone marked verified with `_record_phone_verification`), over the REST API on the new api build:

| Path | Call | Order | Total | `order_items` check |
|---|---|---|---|---|
| Posting fee | `POST /listings/:id/submit` (30 days, no stock) | `NJW45A`, listing `pending_payment` | 100.00 | `unit_amount` 100.00 = catalog 100.00, `price_id` pinned |
| Boost | `POST /listings/:id/boost-order` (Premium 7 d) | `GPGEST` | 300.00 | 300.00 = 300.00, pinned |
| Plan start | `POST /me/plan/subscribe` (Pro, monthly) | `SEHGG2` | 1,000.00 | 1,000.00 = 1,000.00, pinned |

All three orders were created without a `price_mismatch`, each line's `price_id` is the price in force, and each then took a receipt (`payment_submitted`). Plan renew and upgrade, and the boost applied to a live listing, share the same `checkout()` call (the DB tests cover them; the source scan in `order-items-price-guard.db.test.ts` pins that no other writer exists).

## The forged insert, on staging (`r6_1_forged_insert.sql` and `.out.txt`)

Run as the `authenticated` role with the buyer's id as `sub`, each case in its own transaction that is rolled back:

1. **Forged amount** (1.00 against the 100.00 posting-fee price): refused, `price_mismatch`, DETAIL "unit_amount is not the price's amount".
2. **Right amount** (positive control, same path): accepted.
3. **Back-dated order** (`created_at` three days ago): refused, `price_mismatch`, DETAIL "the order's created_at is not recent".

Afterwards no row of the three test orders remained. (The error lines print out of order in the `.out.txt` because psql sends them on stderr.)

## Finance's confirmation, in the console (headless Chrome, a Finance session)

The three orders were confirmed on `/admin/payments/<order>` by `finance@staging.gezalink.et` (the dialog "Confirm this payment?", then "Confirm payment"), at 12:39 to 12:40 UTC:

| Order | Result |
|---|---|
| `NJW45A` posting fee | confirmed; invoice `GZ-INV-2026-000013` (100.00); the slot was consumed by the listing, which moved `pending_payment` to `pending_review` |
| `GPGEST` Premium 7 d | confirmed; `GZ-INV-2026-000014` (300.00); a `premium` boost on the listing is `active`, its stock consumed (the boost dialog shows "Running now: Premium") |
| `SEHGG2` Pro monthly | confirmed; `GZ-INV-2026-000015` (1,000.00); subscription `active`, five listing slots, 1 Premium, 1 Featured, 3 Refresh credits minted |

The invoice numbers are consecutive. The `invoice.render` jobs ran at the next full drain (the scheduler drains in full every ten minutes, and every minute only for chat pushes); all three invoices have an English and an Amharic PDF, and the buyer downloaded all three through `GET /v1/invoices/:id/download` (HTTP 200, `application/pdf`, `%PDF-`, 25 to 26 KB). The three `notification.send` jobs were handled. The "same receipt file is attached to 2 other orders" warning appeared on each order because one test image was reused; it never blocks.

## A purchase through the portal's own screens (new portal image)

As the buyer in headless Chrome: dashboard, the listing's actions menu, Boost, "Buy for 400 ETB" (Featured 7 days). The portal's Server Action ran `checkout()` in-process and created order `82BGGD`, `awaiting_payment`, total 400.00, one `boost_featured` line with `unit_amount` 400.00 equal to its catalog price. (It is left unpaid. The page it lands on is headed "Pay for your posting" and says "Posting fee for ..." although the order is a boost: a wording defect in `dashboard/orders/[id]`, not changed here.)

## Findings from the run (none caused by R6.1)

- **The staging portal image cannot send SMTP mail.** `packages/api/src/email/transports.ts` loads `nodemailer` through a variable import (`webpackIgnore`), which Next's file tracing does not see, so the portal's standalone image has no `nodemailer` (`Cannot find package 'nodemailer'` in the portal log); the api image has it. Production uses Resend, so it is not affected, and on staging the portal's own mails (the staff sign-in code from `/api/auth/login`, a reset requested on the portal origin) never leave. Staff sign-in on staging worked here only because the code was requested from the api origin (`/v1/auth/email-otp/send-verification-otp`) between the portal's factor 1 and `/api/auth/verify-2fa`. **Not fixed** (outside the Target): add `nodemailer` to `serverExternalPackages` and the standalone trace, or send staging's mail from the api.
- **A staff session cannot be minted on the api origin** (`/v1/auth/sign-in/email-otp` answers `two_factor_required` for a staff role): the S4.1 rule that a staff session comes only from the portal's login route, which held.
- **The Playwright MCP browser did not keep the portal's session cookie** (the sign-in answered 200, the next request had no session); the same sign-in works in headless Chrome driven over CDP (`docs/dec_13/r5_3_rerun/chat-check.mjs`). The Finance and buyer steps above used headless Chrome.

## Left on staging

Test data: member `r61-buyer@staging.gezalink.et` (password not recorded here), the staging Finance account `finance@staging.gezalink.et` (**its password was reset on 2026-12-18 with the owner's permission, to a random value kept only in the agent's scratch directory; reset it again from the sign-in page when you need it**), listings `f101acfe-9226-4216-abae-4d25ef727075` (draft with four fixture photo rows, now `pending_payment`) and `b39b5de7-836d-4f6e-a29c-f356375f2e53` (active, inserted directly as a fixture), the three confirmed orders above and the unpaid order `82BGGD`. The tunnels opened for this run are closed.
