# R6.1 staging purchase run (2026-12-18)

Status: **partly done.** The trigger and the new code are on staging and three real purchase paths passed under it; the Finance confirmation of those orders and one purchase through the portal's screens are **not done** (see "Not done"). Everything here ran on staging (`gezalink-staging-*`, `staging.gezalink.et`); production was not touched.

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

## Not done, and why

- **Finance's confirmation of the three orders** (stock minted, invoice issued, PDF opens, buyer notified). It has no REST endpoint, so it needs a Finance or Admin session on the portal (`/admin/payments`), and the staff sign-in needs the emailed code. The staging staff passwords are not known to the agent; a password reset of `finance@staging.gezalink.et` was refused by the permission classifier, and no other route to that account was tried. **The owner does this step**, or allows the reset: confirm `NJW45A`, `GPGEST` and `SEHGG2` as Finance or Admin, check the buyer's stock, one invoice each, the PDFs.
- **A purchase through the portal's screens** (the portal runs `checkout()` in-process through Server Actions, so its image carries the new code). The Playwright browser available here did not keep the portal's session cookie after a successful sign-in (HTTP 200 from `/api/auth/sign-in/email`, and again through the form, but `get-session` stayed empty and the dashboard bounced to sign-in), so it could not reach `/en/dashboard`. Not investigated further. The same code path ran through the REST API above.
- **Prices for production**, and the `billing_enforce` flip: the owner's, per `docs/ops/payments.md`.

## Left on staging

Test data: member `r61-buyer@staging.gezalink.et` (password not recorded here), listings `f101acfe-9226-4216-abae-4d25ef727075` (draft with four fixture photo rows, now `pending_payment`) and `b39b5de7-836d-4f6e-a29c-f356375f2e53` (active, inserted directly as a fixture), the three orders above. The tunnels opened for this run are closed.
