# Gezalink v2: security review (S7.1)

Phase S7.1 of `implementation_plan/stage-7-launch.md`, run 2026-12-08 on branch `v2/overnight-20261130` against a database built the way CI builds one (`infra/postgres/ci/roles.sql` + `prisma migrate deploy`, 22 migrations, scratch database `gezalink_s71_ci` on the dev replica host, port 55432). Nothing here touched production.

Each finding has an id (F1…), a severity (critical, high, medium, low), what was found, and either the fix (with the file that carries it and the test that holds it) or the reason it was accepted. The accepted list is repeated at the end.

## Summary

| Area | Result |
|---|---|
| Permission matrix coverage | 58 keys, every key has a unit allow and deny case; 56 already had a deny exercised through the real service. The two that did not (`listing.report`, `location.manage`) now do, and `listing.report` was not enforced at all (F4). |
| IDOR sweep | 55 contract endpoints (every `:id` contract but the 8 whose id is by design another person's object) plus 8 v1 / direct-read routes called with a second user's session on someone else's ids: **no leak and no write**. One status code was wrong (F7). |
| Private storage prefixes | `receipts/`, `verifications/`, `messages/`, `invoices/` all route to the private bucket and resolve only through a presigned URL. The routing test now names them. The portal CSP blocked every presigned upload and image (F5). |
| Money | `service_role` (every pooled connection) still held UPDATE / DELETE / TRUNCATE on the money tables (F3). Revoked. The concurrency suites pass on the new grants. |
| Rate limits | The app's sign-up and OTP endpoints had only Better Auth's in-memory per-IP limiter (F2); every per-IP limit could be dodged with a forged `X-Forwarded-For` (F6); offers and viewing requests had no rate limit (F8). All fixed. |
| Dependencies | `better-auth@1.7.6` had a critical account-takeover advisory (F1a); `next@16.2.6` had critical and high advisories, including a middleware bypass and unauthenticated RCE in the image optimizer (F1b). Upgraded. The rest is listed under F1c to F1e. |
| Secrets | No secret in the tree or in the history patterns checked (F9). |
| CSP | Presign origin added; `object-src`, `base-uri`, `form-action` added (F5). `'unsafe-inline'` scripts accepted (A5). |

## 1. Authorization

### 1.1 Matrix coverage report

`scripts/matrix-coverage.ts` (new) prints, for every key of `PERMISSION_MATRIX`: whether `permissions.test.ts` has its allow and deny case (that suite fails if one is missing), the functions that enforce it (`assertCan`, `assertCouldAct`, `can`, `authorize*`), and how many test files exercise a refusal through one of those functions or name the key. Run it with `cd packages/api && npx tsx ../../scripts/matrix-coverage.ts`. It is a text heuristic, not a proof; its job is to show keys that are only tested in the matrix.

Result after the fixes: **58 keys, 0 with unit cases only**. Before: `listing.report` (no enforcement anywhere, F4) and `location.manage` (enforced in `geography.ts`, no test through the actions). The full table is the appendix.

### 1.2 IDOR sweep

`apps/api/src/__tests__/idor-sweep.test.ts` (new, runs with `DATABASE_URL`). A lister owns an active and a draft listing with a photo; a seeker owns a conversation, a message, an offer, a viewing, an order with a payment and a receipt, an invoice, a saved search and a notification; the lister has a Premium boost. A third person, an active phone-verified `user`, then calls every endpoint whose path takes an id, with valid input so the call reaches the service:

- every contract-first endpoint with `:id` except the eight whose id is by design someone else's object (a public listing a seeker offers on, views, or reveals the phone of; a lister card; a profile's badges; blocking a person; a slug check), and the table fails when a new `:id` contract is added without a probe;
- the v1 routes the installed apps still call: `GET/PATCH/DELETE /owner/listings/:id`, `GET /owner/listings/:id/media`, `POST /notifications/:id/read`, `DELETE /notifications/:id`, and the direct reads `PATCH/DELETE /saved-searches/:id`.

Every call must be refused with 403 `forbidden` or 404 `*_not_found` and no data (the three v1 routes that answer `ok` for any id must leave the row untouched), and a snapshot of every object (statuses, amounts, message body, reports, hides, participants' archive and mute, media order, saved-search filters, notification read flag) must be identical after the sweep. The owners reach their own objects in the same run, so a refusal is about ownership, not a broken fixture. Result: **no leak, no change**.

Verifications have no `:id` endpoint on the user side (a person reads their own list); the staff reads are `verification.review` and are covered by the matrix report. Receipts are reached through the order (`/orders/:id`, `/orders/:id/payment`, `/orders/:id/receipt*`), all in the sweep; Finance reads them through `_finance_order_receipts` (`_require_staff`). The portal's Server Actions call the same services as the contracts (`runAsSessionActor`), so the sweep covers them at the service layer.

**F7 (low), fixed.** `invoice_not_found` and `subscription_not_found` answered HTTP 422 (the default bucket) instead of 404. No data leaked, but a client that treats 422 as "fix your input" would misreport. Both added to the 404 set in `apps/api/src/errors.ts`.

## 2. Storage

The four private prefixes Stages 3 to 5 added are not in `PUBLIC_PREFIXES`, so `bucketForKey` routes them to the private bucket, and `presignStorageGet` / `resolveStorageHref` return a signed URL or nothing (never a CDN URL). Every read path was checked: `modules/billing/finance.ts` and `invoices.ts`, `modules/identity/verification.ts` and `modules/engagement/{plumbing,conversations}.ts` presign; no call to `resolveMediaUrl` takes a receipt, evidence, message or invoice key. Keys are minted server side under the owner's prefix and checked again at submit (`RECEIPT_PATH_RE` + the order id, `isEvidenceKeyOf`, `isAttachmentKeyOf`, and for evidence the row-security CHECK).

`packages/api/src/__tests__/storage-routing.test.ts` now lists `receipts/<order>/…`, `verifications/<profile>/…` (from `evidencePrefix`), `messages/<conversation>/…` (from `attachmentPrefix`) and `invoices/<year>/<number>.<locale>.pdf`, asserts no lookalike (leading slashes) can reach the public bucket, and that with no private bucket configured a private key resolves to nothing.

**F5 (high), fixed: the CSP blocked presigned URLs.** The portal CSP had `connect-src 'self' https://tiles.openfreemap.org` and no R2 host in `img-src`. A presigned URL is path-style on the R2 S3 endpoint (`https://<account>.r2.cloudflarestorage.com/<bucket>/<key>?X-Amz-…`), so in production the browser would refuse the inbox photo upload (`components/inbox/upload.ts`, a `fetch` PUT) and every receipt, evidence and message image (`<img src=presigned>`). Fixed in `apps/portal/next.config.ts`: the origin from `STORAGE_PRESIGN_ORIGIN` (falling back to `R2_ENDPOINT`) is added to `img-src` and `connect-src`. Because `headers()` is baked into the standalone build, it is a build arg: `apps/portal/Dockerfile` declares it, `infra/docker-compose.prod.yml` requires it (`${STORAGE_PRESIGN_ORIGIN:?}`), and `infra/.env.example` documents it. **Deploy note: add `STORAGE_PRESIGN_ORIGIN=https://<account_id>.r2.cloudflarestorage.com` to `infra/.env` before the next portal build, or the build stops.** The private bucket also needs a CORS rule allowing `PUT` from the portal origin (already noted in S5.6). In the same change: `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`.

## 3. Money

### 3.1 Grants

**F3 (high), fixed.** `authenticated` and `anon` had no UPDATE or DELETE on any money table (their writes are row-security INSERTs or SQL doors). But `service_role`, which every pooled connection starts as and which the crons and jobs run under, still held the blanket `GRANT ALL` of the S4.x migrations on `orders`, `order_items`, `payments`, `payment_receipts`, `invoices`, `invoice_counters`, `entitlements`, `subscriptions`, `subscription_payments`, `listing_boosts`, `catalog_prices`, `contact_reveals`. The status guard and the immutability triggers stopped status and invoice edits, but nothing stopped a `service_role` statement from rewriting an amount, deleting a payment or a receipt, or truncating a table. Every legitimate change is a SECURITY DEFINER door, which runs as the table owner and needs no grant; the search found exactly one direct write by a process, the invoice PDF job (`apps/api/src/jobs/render-invoice.ts`), which sets three columns.

Migration `20261214100000_v2_security_review` revokes UPDATE, DELETE and TRUNCATE on those thirteen tables (plus `entitlement_ledger`, already INSERT only) from `service_role`, `authenticated`, `anon` and `PUBLIC`, and grants `service_role` UPDATE on `invoices (pdf_key_en, pdf_key_am, pdf_rendered_at)` only. INSERT stays (fixtures build rows as `service_role`; an INSERT cannot rewrite an amount). Held by `packages/api/src/__tests__/security-review.db.test.ts` (no table-level grant for any application role, the column grant is exactly those three, and `service_role` is refused `UPDATE orders`, `DELETE FROM payments`, `UPDATE invoices`).

The test harness followed: fixtures and `assertTransitionGuarded`'s write probe now run as the connecting superuser (`SET LOCAL ROLE NONE`, `module-harness.ts` and `db-harness.ts`), the strongest writer there is, which is what a guard test should prove against.

### 3.2 Concurrency

The three concurrency suites race two real connections: `entitlements-concurrency.db.test.ts` (no double consumption of a slot), `invoices-concurrency.db.test.ts` (gapless numbering, a rolled-back confirm gives its number back) and `double-confirm.db.test.ts` (two Finance confirmations, one invoice, one set of entitlements). They pass on the new grants. "Against production-like data" needs a staging database, which does not exist yet (the Stage 4 gate found the same); see A6.

## 4. Abuse and rate limits

| Path | Limit | Where |
|---|---|---|
| Chat messages | 30 a minute | `RATE_WINDOWS.messages`, Redis, fail open |
| New threads | 10 an hour, 50 a day | `RATE_WINDOWS.conversations*` |
| Offers, viewing requests | 30 a minute (the message window) + the thread limits + one open per listing | **F8, new** |
| Phone reveal | 20 distinct listings a day | SQL `_reveal_phone` (`reveal_daily_limit`), cannot fail open |
| Portal sign-up, OTP, password sign-in, reset | 2/h, 3/10 min, 10/10 min, 3/15 min | `public/rate-limit.ts` (Redis) |
| App sign-up, OTP, sign-in, reset (`/v1/auth/*`) | per phone or email and per IP | **F2, new** |
| Staff sign-in | per IP + per-account lockout (5 failures, 15 min) | `login-lockout.ts` |
| Listing reports | 5 an hour | `public/rate-limit.ts` |
| Every apps/api route | 300 a minute per IP | `@fastify/rate-limit` (in memory) |

**F2 (high), fixed: SMS pumping through the app's auth path.** The app signs up and in through `/v1/auth/*`, which `apps/api/src/server.ts` hands straight to Better Auth. Its limiter is in memory, per process, per IP: 3 OTP texts a minute. One IP could make Gezalink send ~4,300 texts a day to numbers of its choosing (the sender pays per text), and nothing bounded the texts to one number across IPs. `apps/api/src/auth-limits.ts` (new) puts Redis sliding windows in front of Better Auth: per phone number (normalised to its last nine digits) 3 codes in 10 minutes and 10 a day, OTP verify 5 in 10 minutes, per email the same for the email OTP, sign-up 3 an hour, password sign-in 10 in 10 minutes, reset 3 in 15 minutes; and a wide per-IP window on each (many users share a carrier IP). A refusal is 429 `rate_limited`. Unit test `apps/api/src/__tests__/auth-limits.test.ts`.

**F6 (high), fixed: per-IP limits keyed on a client-controlled header.** `apps/api` ran with `trustProxy: true`, so `req.ip` was the left-most `X-Forwarded-For` entry, which the caller writes; the portal's `getIp()` used the whole header, and the staff login route its first entry. Sending a fresh `X-Forwarded-For` per request gave a fresh bucket on every per-IP limit (the account lockout still held for staff passwords). Fixed: `apps/api` trusts exactly one hop (the Traefik or Nginx in front of it); `clientIpFrom()` (new, `packages/api/src/ratelimit.ts`) takes the last entry, the one the edge proxy appended, and is used by `public/rate-limit.ts` and the three staff auth routes (`apps/portal/src/app/api/auth/{login,verify-2fa,resend-2fa}/route.ts`).

**F8 (medium), fixed: offers and viewing requests were not rate limited.** One open offer (or viewing) per seeker per listing bounded the count, but a withdraw-and-resubmit loop posted an unbounded number of cards into the lister's thread and pushed a notice each time. `submitOffer` and `requestViewing` now spend the sender's message allowance (30 a minute) and answer `rate_limited`, a universal contract code; the copy was added to both apps (`offers.errors.rate_limited`, `viewings.errors.rate_limited`, `offerError.*`, `viewingError.*`, en and am). Tests in `offers.db.test.ts` and `viewings.db.test.ts`.

**F4 (medium), fixed: `listing.report` was not enforced.** Both clients report through the `report_listing` RPC; no TypeScript calls `assertCan('listing.report')`, and the function accepted the listing's own lister, staff, suspended accounts, and any listing that was not soft-deleted (a draft or a removed listing: an existence oracle for ids). The function now requires a discoverable listing (`not_found` otherwise), and for a signed-in caller an active `user` who is not the lister (`forbidden`, `account_suspended`). A guest may still report (A4). The portal action maps the two new refusals. Note 18 of `docs/architecture/permission-matrix.md`; test `security-review.db.test.ts`.

Captcha (Turnstile) on sign-up: the plan says "if OTP abuse is seen". Nothing has been seen (no production traffic on the v2 flows yet), and F2 bounds the cost. Not added (A7).

## 5. Dependencies

`pnpm audit` does not finish against this lockfile (pnpm 9.15 hangs on the bulk endpoint), so every `name@version` in `pnpm-lock.yaml` (1,467 packages) was checked against OSV (`api.osv.dev/v1/querybatch`), and the app with `npm audit --omit=dev`.

**F1a (critical), fixed: `better-auth@1.7.6`.** GHSA-965c-763c-88jm (OAuth state usable as a magic link to sign in as another user) and GHSA-r4xp-prcw-77qf (OAuth proxy lets an attacker sign in as another user), both `< 1.7.7`. The server signs in with Google, so this was an account-takeover path. `packages/auth` is now on `better-auth` and `@better-auth/expo` `1.7.30` (zod 4 in that tree moved to 4.6.7, past GHSA-mrhx-c7xc-m3w5).

**F1b (critical), fixed: `next@16.2.6`.** Among others: unauthenticated RCE in the image optimizer (GHSA-2464-fhr4-w9xw, GHSA-2xp9-vwfh-vxw4), RCE in `use cache` functions (GHSA-673q-mjm6-r5xr) and `next/og` (GHSA-vcvr-r3jv-pc5j), a middleware / proxy bypass with Turbopack (GHSA-6gpp-xcg3-4w24, the portal's RBAC lives in middleware), SSRF in the image optimizer and Server Actions, Server Action DoS, and cache poisoning of ISR pages. The highest fixed version any of them needs is 16.4.5. The portal is on `next` / `eslint-config-next` `16.4.6`, and a root `pnpm.overrides` pins `next` so `packages/ui-web` (which declared `next >= 15` and resolved 16.2.6 on its own) cannot pull the old one back.

**F1c (high), fixed by override or range:** `proxy-addr` 2.0.8 (GHSA-jqcg-44mw-7w3h, IP spoofing via IPv4-mapped IPv6), `fastify` 5.12.8, `fast-uri` 3.1.9 / 4.2.4 (host confusion and SSRF in URI parsing), `qs` 6.17.1, `body-parser` 2.4.0, `ip-address` 10.7.7, `@tiptap/*` 3.35.2 and `prosemirror-view` 1.44.2 (XSS on paste in the admin rich-text editor).

**F1d (high), accepted: `zod@3.25.76`** (GHSA-mrhx-c7xc-m3w5, memory exhaustion validating very large constrained collections; fixed only in zod 4). Every contract and Server Action schema is on zod 3; moving to zod 4 is a migration of its own. Mitigated: `apps/api` caps bodies at 2 MB, the contracts bound every array with `.max()`, and the portal's Server Actions are behind the session. A6 below.

**F1e, accepted: development and build tooling** (`vite`, `vitest`, `@vitest/mocker`, `tinypool`, `rollup`, `brace-expansion`, `glob`, `minimatch`, `js-yaml`, `postcss`, `terser`, `source-map-js`, `cross-spawn`, `hono` and `@modelcontextprotocol/sdk` inside the Prisma CLI, `mysql2` / `@opentelemetry/instrumentation-*` pulled in by tooling) and `sharp@0.34.5` as Next's optional image dependency (the portal and the API use `sharp@0.35.5`, which is past the libvips advisories). None of them is in a request path of the deployed images, except the libvips one, which is covered by the 0.35.5 the apps load.

**F1f (critical by npm's count), accepted for now: `marketplace-app`.** 19 advisories, almost all in the Expo / Metro / Sentry build chain (`cross-spawn`, `shell-quote`, `node-forge`, `@xmldom/xmldom`, `ws`, `js-yaml`, `browserslist`, ...). The two that matter on a device are `better-auth` 1.7.6 (the client library; the advisories above are server-side OAuth flows, and the server is fixed) and `zod`. The app's `package.json` and lockfile carry uncommitted changes of someone else's in this tree, so they were not touched; bump `better-auth` / `@better-auth/expo` to 1.7.30 with the next app release (S7.4).

## 6. Secrets

**F9, no finding.** `git ls-files` holds no `.env`, key or certificate file (only `.env.example` files with empty values and `infra/secrets/README.md`); `.env`, `infra/.env`, `infra/env/*.env` and `marketplace-app/.env` are ignored. A content scan of the tree and a history scan (`git log --all -p -G`) for AWS keys, Resend keys, private-key blocks, GitHub tokens, `sk_live_`, `EXPO_TOKEN=` and non-empty `BETTER_AUTH_SECRET=` found nothing; the only database URLs with a password are the documented local ones (`devpassword`, `postgres:postgres` for CI). The client-side variables are public by design (`EXPO_PUBLIC_*` / `NEXT_PUBLIC_*`: API and CDN bases, the PostHog key, the Sentry DSN).

## 7. Accepted rather than fixed

| Id | What | Why it is accepted | Revisit |
|---|---|---|---|
| A1 | ~~`authenticated` may INSERT `orders` and `order_items` with any amounts (row security checks only the owner and the status).~~ **Closed by dec-13 R6.1.** | The trigger `fn_order_items_price_matches` (migration `20261224100000_v2_order_items_price_guard`) refuses, for every writer, a line whose `unit_amount` is not the `amount` of its `price_id`, whose `product_kind` is not that price's product kind, whose price was not the version in force at the order's `created_at`, or whose `quantity` is not above zero (`price_mismatch`); the order's `created_at` must also be recent, because `authenticated` may set that column and a back-dated order would otherwise buy an old price. Proved by `order-items-price-guard.db.test.ts` (a forged amount as `authenticated` is refused; `checkout` and every purchase path built on it pass). Finance's check against the receipt and the order total stays as the second line. | Closed. The switch-on itself (`billing_enforce`) is the owner's, per `docs/ops/payments.md`. |
| A2 | A moderator holds UPDATE on listing content columns through row security and column grants. | The service layer refuses (`listing.update` is lister-only), and moderators have no path that issues such an UPDATE. Defence in depth only. | Next schema pass |
| A3 | Better Auth's own in-memory limiter reads the left-most `X-Forwarded-For`. | It is the backstop; the primary limits (F2) now key on the trusted hop. | With the next auth change |
| A4 | A guest may report a listing (`listing.report` is seeker-only in the matrix). | Kept from Oct-19 P3.7: anyone may report; rate limited by IP (5 an hour, now on the trusted hop). Recorded as note 18 of the matrix doc. | — |
| A5 | CSP keeps `script-src 'unsafe-inline'`. | Next's inline bootstrap scripts need it unless every page renders per request with a nonce, which the cached listing and landing pages (ISR) cannot. `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'` and `form-action 'self'` limit what an injection can do. | If a nonce CSP becomes possible |
| A6 | Concurrency against production-like data; zod 3 (F1d). | No staging database exists (the Stage 4 gate's finding); zod 4 is its own migration. | S7.2 (staging, load tests); zod 4 after launch |
| A7 | No captcha (Turnstile) on sign-up. | The plan makes it conditional on seen abuse; F2 bounds the cost of OTP abuse. | If OTP volume per number or IP alerts |
| A8 | The app's dependency advisories (F1f) and build tooling (F1e). | Not in a deployed request path; the app's tree has someone else's uncommitted changes. | S7.4 app release |

## 8. Deploy notes

1. Apply migration `20261214100000_v2_security_review` with the release (it only changes grants and one function; reversible by re-granting).
2. Add `STORAGE_PRESIGN_ORIGIN` to `infra/.env` before building the portal (F5); confirm the private bucket's CORS allows `PUT` from the portal origin.
3. The API now trusts one proxy hop. If a second proxy is ever put in front of Traefik, revisit `trustProxy` in `apps/api/src/server.ts` and `clientIpFrom`.
4. `REDIS_URL` must be set on `apps/api` in production for F2 and F8 to bound anything (they fail open, like every limiter here).

## Appendix: matrix coverage (`scripts/matrix-coverage.ts`, after the fixes)

| key | unit cases | enforced in | service tests with a refusal |
|---|---|---|---|
| `listing.create` | allow + deny | `createListing`, `saveDraft` | 2 |
| `listing.update` | allow + deny | `uploadProcessedMedia`, `reorderMedia`, `setPrimaryMedia`, `deleteMedia`, `requestVideoUpload`, `confirmVideoUpload`, `uploadListingPhotoAction`, `(module)`, `withdrawRevision`, `saveDraft`, `updateListing` | 4 |
| `listing.submit` | allow + deny | `getSubmitPlan`, `submitListing`, `cancelSubmission` | 6 |
| `listing.pause` | allow + deny | `pauseListing` | 3 |
| `listing.resume` | allow + deny | `resumeListing` | 1 |
| `listing.archive` | allow + deny | `archiveListing` | 3 |
| `listing.mark_rented_sold` | allow + deny | `markClosed` | 4 |
| `listing.reopen` | allow + deny | `reopenListing` | 2 |
| `listing.renew` | allow + deny | `getSubmitPlan`, `renewListing` | 3 |
| `listing.boost` | allow + deny | `scheduleFeatured`, `getBoostPlan`, `applyBoost`, `openBoostOrder` | 1 |
| `listing.boost_cancel` | allow + deny | `cancelBoost` | 1 |
| `listing.approve` | allow + deny | `getAdminDashboard`, `recheckListing`, `(module)`, `reviewSpotCheck`, `approveRevision`, `approveListing` | 7 |
| `listing.reject` | allow + deny | `rejectRevision`, `rejectListing` | 5 |
| `listing.remove` | allow + deny | `removeListing` | 3 |
| `listing.report` | allow + deny | **none** | 1 |
| `report.resolve` | allow + deny | `updateListingReportStatus`, `resolveReportedConversation` | 2 |
| `verification.submit` | allow + deny | `requestEvidenceUpload`, `submitVerification`, `listMyVerifications`, `getEvidenceLinks` | 2 |
| `agency.manage` | allow + deny | `uploadAgencyImageAction`, `becomeAgency`, `updateAgency` | 1 |
| `verification.review` | allow + deny | `approveVerification`, `rejectVerification`, `nameMatchFor`, `getEvidenceLinks`, `getVerificationDetail` | 1 |
| `verification.revoke` | allow + deny | `revokeVerification` | 1 |
| `conversation.start` | allow + deny | `openConversation` | 4 |
| `message.send` | allow + deny | `sendMessage`, `editMessage`, `deleteMessage`, `hideMessage`, `markRead`, `reportMessage`, `requestAttachmentUpload` | 2 |
| `conversation.read` | allow + deny | `openConversation`, `listConversations`, `getUnreadCount`, `getConversation`, `listMessages`, `listOffers`, `getOffer`, `listViewings`, `getViewing`, `getViewingCalendar` | 4 |
| `conversation.read_reported` | allow + deny | `listReportedConversations`, `readReportedConversation` | 1 |
| `user.block` | allow + deny | `blockUser`, `unblockUser`, `listBlockedUsers` | 4 |
| `notification.preferences` | allow + deny | `setMyNotificationPreference`, `setMyNotificationLocale` | 1 |
| `offer.submit` | allow + deny | `submitOffer` | 2 |
| `offer.withdraw` | allow + deny | `withdrawOffer`, `rescindOffer` | 1 |
| `offer.counter` | allow + deny | `counterOffer`, `acceptOffer`, `declineOffer` | 1 |
| `offer.accept` | allow + deny | `acceptOffer` | 1 |
| `offer.decline` | allow + deny | `declineOffer` | 1 |
| `viewing.request` | allow + deny | `requestViewing`, `confirmViewing` | 2 |
| `viewing.cancel` | allow + deny | `cancelViewing` | 1 |
| `viewing.confirm` | allow + deny | `confirmViewing`, `cancelViewing` | 1 |
| `viewing.decline` | allow + deny | `declineViewing`, `cancelViewing` | 1 |
| `viewing.reschedule` | allow + deny | `rescheduleViewing` | 1 |
| `contact.reveal_phone` | allow + deny | `revealPhone` | 1 |
| `order.create` | allow + deny | `saveBillingDetails`, `checkout`, `subscribe` | 4 |
| `order.cancel` | allow + deny | `cancelOrder` | 1 |
| `subscription.manage` | allow + deny | `ensureRenewalOrder`, `upgradeSubscription`, `downgradeSubscription`, `cancelSubscription` | 1 |
| `payment.submit_receipt` | allow + deny | `submitReceipt`, `requestReceiptUpload` | 2 |
| `payment.confirm` | allow + deny | `getAdminDashboard`, `listBankAccounts`, `getCatalogAdmin`, `getPaymentDetail`, `listOrders`, `listInvoices`, `getCompanyProfile`, `confirmPayment`, `listFinanceQueuePage`, `listPlans` | 9 |
| `payment.reject` | allow + deny | `rejectPayment` | 1 |
| `payment.refund` | allow + deny | `refundOrder` | 4 |
| `entitlement.grant` | allow + deny | `grant`, `listUserEntitlements`, `getUserEntitlementLedger`, `getUserDetail` | 2 |
| `invoice.read` | allow + deny | `listMyInvoices`, `getInvoice`, `getInvoiceDownload`, `listInvoices`, `getBillingDetails` | 1 |
| `catalog.manage` | allow + deny | `setPrice`, `setProductActive` | 1 |
| `plan.manage` | allow + deny | `updatePlan` | 2 |
| `bank_account.manage` | allow + deny | `createBankAccount`, `updateBankAccount`, `updateCompanyProfile` | 2 |
| `user.suspend` | allow + deny | `getUserDetail` | 1 |
| `user.reinstate` | allow + deny | `getUserDetail` | 1 |
| `staff.manage` | allow + deny | `listStaff`, `checkStaffInvite`, `assignStaffRole`, `getUserDetail` | 1 |
| `location.manage` | allow + deny | `(module)` | 1 |
| `settings.manage` | allow + deny | `(module)`, `getSettings`, `getSettingsHistory`, `saveSettings` | 1 |
| `feature_flag.manage` | allow + deny | `listFlagsAdmin`, `setFlag`, `getFlagHistory` | 1 |
| `audit.read` | allow + deny | `getAdminDashboard`, `searchUsers`, `getUserDetail` | 2 |
| `report.revenue` | allow + deny | `getAdminDashboard`, `getRevenueReport`, `exportInvoicesCsv` | 2 |
| `analytics.listing` | allow + deny | `listMyListingStats`, `getListingAnalytics` | 1 |

58 keys; 0 with no service-level refusal test (unit cases only).
