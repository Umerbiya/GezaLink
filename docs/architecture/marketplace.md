# Gezalink marketplace: the canonical domain doc (v2)

This replaces `workflow.md` (the v1 brokerage workflow), which now lives at `docs/archive/workflow-v1.md`. **Where this file and the code disagree, the code wins.** Where this file and `docs/nov_30/spec/*` disagree about something already built, the code wins and the spec is wrong; for something not built yet, the spec is the target.

Gezalink is a self-serve property listing marketplace for Ethiopia. Owners and agencies publish rentals and sales. Seekers find them and contact the lister directly. **The platform takes no part in the deal and takes no commission.** It earns from posting fees, boosts and subscriptions (Stage 4, switched on at Stage 7). Decisions: `docs/nov_30/decisions.md` (D = confirmed, R = recommended, Q = open). Plan: `docs/nov_30/master_plan.md`.

## How to read this doc: built, or planned

Each section marks what exists in the repository today:

- **Built** means it is in the code and the schema now.
- **Planned (S3.x)** means a phase of the plan builds it, and the section describes the contract that phase must meet.

As of the end of S3.3 the database and the roles are v2, the listing lifecycle's state machine and its guard are in `enforce` mode, and the `listings` module is built (the lifecycle doors, edits with review, media, the lister's contracts, the automated checks and auto-publish, the moderation console). The other `modules/*` services are still empty scaffolds (S3.4 onward fills them).

## 1. Roles and accounts (built)

Four roles in `profiles.role` (`UserRole`): the staff roles **admin**, **moderator**, **finance**, and **user**. A `user` has an `account_type` (`AccountType`): `individual` or `agency`, or none for someone who only browses. `profiles.status` (`ProfileStatus`) is `active`, `suspended` or `deleted`.

| Rule | Detail |
|---|---|
| Seeker and lister are not roles | They are the relationship a `user` has to a listing or a thread. The same account is both. |
| Staff cannot list, chat or buy | And cannot act on rows that are theirs (separation of duties). Finance cannot confirm their own order. |
| No geography in authority | A moderator or finance member sees the whole platform. `cities` and `sub_cities` are location data only (R5). |
| `suspended` | Keeps reads, refuses every write (`account_suspended`). |
| `deleted` | Refuses everything. |
| `account_type` | Presentation (agency page, member badge), never authority. A badge is never a permission input. |
| Staff sign-in | Always needs the emailed code (`packages/auth/src/two-factor-policy.ts`). |

The one authorization source is `PERMISSION_MATRIX` in `packages/api/src/core/permissions.ts` (56 keys). The cell-by-cell table is `docs/architecture/permission-matrix.md`, and `permissions-doc-parity.test.ts` fails if they differ. **A new action needs a matrix key, an allow test and a deny test.** Spec: `docs/nov_30/spec/roles-and-permissions.md`.

Status changes for a profile (`suspendUser`, `reinstateUser`, `removeUserAccess` in `role-assignment.ts`) write `profiles.status`, the revocation deny-list and the session stamps (`ba_session."portalRole"` / `"portalStatus"`).

## 2. Modules

Eight modules, each owning its tables, service, permission keys, REST contract and UI. **Modules talk to each other only through each other's exported service functions, never through each other's tables.** `@Gezalink/database` may not be imported inside `packages/api/src/modules/**` (lint error; `*.db.test.ts` and type imports exempt). Layout: `packages/api/src/modules/<m>/{service,queries,transitions,actions}.ts`; contracts in `packages/core-sdk/src/contracts/<m>.ts`; routes in `apps/api/src/routes/v1/`.

| Module | Owns | State today |
|---|---|---|
| `identity` | `profiles`, `agency_profiles`, `verifications`, `ba_*`, `device_push_tokens` | Tables built. Service scaffold. Profile and verification code is still in the root files (`profile.ts`, `verifications.ts`, `role-assignment.ts`). **Built S3.4 (verification, badges) and S3.5 (agency account, public lister pages)**; was: verification flow and `badges.ts`. |
| `listings` | `listings`, `property_metadata`, `listing_media`, `listing_price_history`, `listing_revisions`, `listing_moderation_checks`, `listing_spot_checks`, `listing_reports` | **Built (S3.1, S3.2, S3.3)**: `modules/listings` (every door of the transition table, edits with review, media, `GET /v1/me/listings`), the 20 contracts under `/v1/listings`, the six automated checks and auto-publish (`modules/listings/checks/`), the pHash job, and the moderation console (`moderation.ts`, the portal's `/admin/moderation/listings` and `/admin/moderation/reports`). The moderator's approve / reject / remove are the module's doors and each queues the lister's notice (`notification.send` job). |
| `discovery` | `saved_searches`, `user_favorites`, `recently_viewed`, search read models | Built in `public/*` (search, map, favorites, saved searches), ordered by `ranked_at`. No boost ranking yet (Stage 4). |
| `billing` | catalog, orders, payments, entitlements, boosts, subscriptions, invoices | **Catalog built (S4.1)**: `catalog_products`, `catalog_prices`, `plans`, `company_bank_accounts`, the price sheet and quote (`modules/billing/catalog.ts`), and the portal's `/admin/catalog`, `/admin/plans`, `/admin/bank-accounts`. Orders and payments (S4.2) and **entitlements (S4.3)**: `entitlements`, `entitlement_ledger`, the SQL doors and `modules/billing/entitlements.ts`, the grant card on the admin user page, and the stock's expiry. **The posting fee in the listing flow (S4.4)**: a submit or renewal with `billing_enforce` on and no stock opens an order and the listing waits in `pending_payment`; Finance's confirmation attaches the slot and moves it to review (`_attach_order_listings`); the payment page, receipt upload and expiry reminders. **Boosts and ranking (S4.5)**: `listing_boosts` (Premium, Featured with per-city inventory and a queue, Refresh), the SQL doors `_apply_boost` / `_cancel_my_boost`, `modules/billing/boosts.ts`, `modules/discovery/ranking.ts` (the Premium strip, Featured, Recommended / Newest), the "Boost this listing" sheet on web and mobile, the `boost-expiry` cron. **Subscriptions (S4.6)**: `subscriptions`, `subscription_payments`, the SQL doors and `modules/billing/subscriptions.ts`, the `subscription-cycle` cron (period roll, past_due, grace, lapse, downgrade, monthly credits, the T-7 / T-1 renewal orders), the public `/pricing` page and the dashboard's `/dashboard/plan`. **Invoices and the Finance console (S4.7)**: `invoices` (a gapless yearly number `GZ-INV-YYYY-NNNNNN` taken inside the confirming transaction, a snapshot nothing can edit), `company_profile` (the seller), `billing_details` (the buyer's "billed to"), the `invoice.render` job (PDF in English and Amharic into the private bucket), the staff reads and `modules/billing/{invoices,finance}.ts`, and the portal's `/admin/payments`, `/admin/orders`, `/admin/invoices`, `/admin/revenue` and the member's `/dashboard/invoices`. Runbook: `docs/ops/payments.md`. |
| `engagement` | conversations, messages, offers, viewings, contact reveals | **Planned, Stage 5.** No tables yet. |
| `notifications` | `in_app_notifications`, `notification_logs`, `push_subscriptions` | Built (`notifications.ts`, `notify-core.ts`, the `notifications` cron). Templates and preferences **planned S5.5**. |
| `admin` | `audit_logs`, `feature_flags`, `system_configuration`, `cities`, `sub_cities` | Built: flags (`modules/admin/flags.ts`, 30 s cache), audit (`audit.ts`), system settings. |
| `platform` | storage, rate limiting, observability, the job queue, the scheduler | Built. See section 9. |

**v1 modules and tables are gone.** Customers, requirements, inquiries, showings, agreements, deals, commission, payouts, disputes, leases, reservations, guest offers and the call centre: the code was deleted in Stage 1, and the tables were copied into the read-only `archive_v1` schema and dropped from `public` in S2.2. `archive_v1` is closed to `anon` and `authenticated`; only `archive_reader` (admin tooling) can read it. `archive_v1._manifest` records what was copied and the counts. The v1 `profiles`, `listings` and `system_configuration` are there whole, as `*_v1`.

## 3. State machines

### 3.1 The one rule: a status changes through one door

**Never write a status directly.** `UPDATE ... SET status` from Prisma, psql or anything else fails with `illegal_transition`. The guard trigger (`fn_guard_status_transition`, one `trg_*_transition_guard` per table) lets a change through only when both hold: the write came through a door, which sets the transaction-local setting `gezalink.transition` to the entity name, and the edge `from → to` is a row in `workflow_transitions`. Otherwise the reason is `unsanctioned_writer` or `illegal_edge`. Terminal states have no outgoing edge, so they have no way out. An entity with no `workflow_guard_mode` row is in `enforce`.

| Entity | SQL door | TypeScript door | Guard mode | Built |
|---|---|---|---|---|
| listing | `_transition_listing`, `_transition_listings` (bulk, service role: the expiry cron) and `_move_listing` (the one `authenticated` may run, with the side-effect columns) | `transitionListing`, `transitionListings` in `listing-transition.ts`; every lister and moderator door in `modules/listings/transitions.ts` | `enforce` | yes |
| listing_revision | `_move_revision` | `modules/listings/revisions.ts` | `enforce` | yes (S3.1) |
| verification | `_transition_verification` | `verifications.ts` today, the `identity` module from S3.4 | `enforce` | yes (the flow and its UI are S3.4) |
| order, entitlement, offer, viewing, subscription, boost | `_move_<entity>` / the entity's doors | `modules/<m>/transitions.ts` | `enforce` from day one (no legacy writers) | built: S4.2 order, S4.3 entitlement (five edges); S4.4 added the listing edge `rejected -> pending_payment` (38 edges); S4.5 boost (`listing_boosts`: scheduled -> active | cancelled, active -> ended | cancelled; the doors are `_apply_boost`, `_cancel_my_boost` and the cron's `_boost_tick`); S4.6 subscription (`subscriptions`: active -> past_due | cancelled, past_due -> active | lapsed | cancelled; the doors are `_cancel_my_subscription`, `_downgrade_my_subscription`, the confirmation's `_apply_order_subscriptions` and the cron's `_subscription_tick`); planned: S5.2 offer, S5.3 viewing |

`workflow_guard_mode` (per entity) and `workflow_transition_violations` (a log used in `log` mode) are the only workflow tables left. A new entity seeds its own graph in its own migration, and the entity-name CHECK is a shape check, not a closed list. Test a guard with `assertTransitionGuarded(tx, table, from, to, rowIn)` from `db-harness.ts` (needs the superuser `DATABASE_URL`).

### 3.2 Listing (built; spec `docs/nov_30/spec/listing-lifecycle.md` §1)

12 statuses (`ListingStatus`): `draft`, `pending_payment`, `pending_review`, `active`, `paused`, `under_offer`, `rented`, `sold`, `expired`, `rejected`, `removed`, `archived`.

```
draft ─► pending_payment ─► pending_review ─► active ⇄ paused
  ▲            │                  │              │
  └────────────┘                  └─► rejected ──┘ (resubmit: back to pending_review)
active ⇄ under_offer ─► rented | sold            active|paused|under_offer ─► expired ─► (renew) pending_payment | pending_review
any non-terminal ─► removed (moderator) | archived (lister)
```

21 edges plus `removed` and `archived` from any non-terminal state. `rented`, `sold`, `removed` and `archived` are terminal. Relisting makes a new listing from a copy. The graph is the `workflow_transitions` rows for entity `listing`; the table in the spec lists who may take each edge and what the side effects are, and `modules/listings/transitions.ts` implements them (one function per door; its header lists each door with its matrix key).

- `listing_price_history` gets a row on every price change of a listing that has been published, written by a trigger (`trg_listing_price_history`) so every writer is covered: a price the market never saw (a draft, a listing in review, a rejected one never published) leaves none. The `price_reduced` badge (14 days after a drop of 5% or more) replaces the v1 deal price and countdown (R4).
- `ranked_at` is set at publish, renew and Refresh. `published_at` never changes. The default sort is `ranked_at`.
- **Editing a live listing (`active`, `under_offer`) never hides it.** Minor fields (wording, amenities, a price change within 30%) apply at once. Material ones (price change over 30%, purpose, type, location) become one pending `listing_revisions` row while the old version stays visible; a later edit is merged into it, and a moderator applies or rejects it. Editing a paused, expired or unpublished listing applies everything at once. Open: more than half the photos replaced is also material in the spec, and `assessMaterialChange` implements it, but the media endpoints do not feed it yet (S3.5's wizard can replace photos, but it saves a live listing's photos at once and does not yet feed the ratio).
- **Renewing an expired listing** goes straight back to `active` when the reviewable content (text, type, purpose, location; not price, not photos) is what a moderator last approved (`listings.reviewed_hash`), and to `pending_review` otherwise.
- **What `authenticated` may write** (the migration `20261201160000_v2_listing_lifecycle`): row security gives a lister their own rows and admin and moderator read all (finance reads only listings awaiting payment); column grants allow only the content columns; `status`, `published_at`, `ranked_at`, `expires_at`, `activated_at`, `last_renewed_at`, `rejection_reason`, `archived_at`, `deleted_at`, `show_map` and `reviewed_hash` are written only by `_move_listing` / `_stamp_listing_review`, in the same statement as the status.

### 3.3 Verification (built, S3.4; spec §3)

`submitted → approved | rejected`, `approved → revoked`. Kinds: `phone`, `identity`, `business_license`. At most one `submitted` row per profile and kind (partial unique index, in SQL only). **Only a moderator or admin approves**, so only they can cause a trust badge.

- **Phone** has no reviewer: the Better Auth phone plugin's `callbackOnVerification` calls `_record_phone_verification` after a successful OTP (service role only), which writes an approved row for that number and, for a new number, revokes the previous row through the guarded door. A session start repairs an account whose number is verified in the auth tables but has no row.
- **Identity** (an individual's ID: national ID, Fayda, passport or driving licence) and **business licence** (an agency's trade licence, with a required renewal date). The lister uploads 1 to 3 files straight to the private bucket under `verifications/<profile>/` through a presigned PUT whose key the server mints, then submits the keys. The submit writes under the lister's own session (column grants and a row-security check that every key is under their prefix), and `storageObjectExists` is asked fail-closed at submit and again before a moderator can approve.
- **Decisions** go through `_move_verification` (approve, reject, revoke), which writes the guarded status, the reviewer columns, the audit row and the lister's notice (`verification.approved`, `.rejected`, `.revoked`) in one statement sequence. A moderator cannot decide on their own row.
- **Expiry** is the `verification-expiry` cron (daily, lock 2016): T-30d and T-7d reminders (each once), revoke with reason `expired` after the end date, and deletion of the evidence 90 days after a rejection or a revocation. A document stops counting on its end date even before the cron runs, because the badge derivation ignores an expired row.

### 3.4 Planned machines (full tables in the specs)

- **Order** (`monetization.md` §2): `awaiting_payment → payment_submitted → confirmed | rejected`; `awaiting_payment → expired | cancelled`; `confirmed → refunded`.
- **Offer** (`engagement.md` §2): `pending ⇄ countered → accepted | declined | withdrawn | expired`; `accepted → rescinded`. Accepting makes the listing `under_offer` and declines the other open offers.
- **Viewing** (`engagement.md` §3): `requested → confirmed | declined | cancelled`; `confirmed → completed | no_show | cancelled`.
- **Subscription** (`monetization.md` §5): `pending_payment → active → past_due → lapsed`; `active → cancelled`.

### 3.3a The lister's web screens (built, S3.5)

`/dashboard` (the `(member)` group; `/owner` redirects to it) shows the counts per status, what ends soon and what needs the lister, and a filterable table of their listings with bulk pause, resume, renew and delete. `/dashboard/listings/new` and `/dashboard/listings/<id>/edit` are the 7-step wizard (`v2_listing_wizard` flag; off, they send the lister to the app): purpose and type, location (sub-city, neighbourhood, a map pin that buyers see only as an approximate area), details, amenities, photos (upload, drag or arrow reorder, cover), price and availability, and a review step that shows the six automated checks live (`previewChecks`, stored nowhere). A draft or rejected listing autosaves; a live listing is saved with one button and its material changes wait for review as a revision. `/become-agency` makes the agency account (`become_agency`: `account_type = agency` and the public page in one transaction; `agency.manage`), and the public pages are `/agencies/<slug>` (`RealEstateAgent` JSON-LD, the licence number only while Verified Agency holds) and `/users/<id>` (`Person` JSON-LD, first name and initial, never a phone number or email; an agency's owner is redirected to the agency page). Both read `public_agency_page` / `public_lister_page` and the discoverable listings.

### 3.3b The lister's mobile screens (built, S3.6)

Account tab → **My listings** (`marketplace-app/src/app/my-listings/`) and **Verification** (`verification/`, flag `v2_verification`). The same 7-step wizard as the web, on the same rules (`packages/api-client/src/shared/listing-wizard.ts`, held to the portal's copy by a shared fixture), through contract-first endpoints only: `listings.saveDraft` (the autosave; `POST /listings/draft`), `update`, the doors (`submit`, `pause`, `resume`, `close`, `reopen`, `renew`, `archive`, `cancelSubmission`), the media calls and `previewChecks`. A draft is created when the lister leaves the location step; a live listing is saved with a button, and a material change waits for a moderator. The status actions the app offers (`src/lib/listing-status.ts`) are the doors' own source statuses, and a refusal is shown as the server's bare code in the app's language.

**The phone gate.** A listing is submitted only from a verified phone (`phone_not_verified`). The app's `/verify-phone` takes the number and checks the SMS code with the same code screen as sign-up (`VerifyOtpView`, `phone` mode, `phoneNumber.verify` with `updatePhoneNumber`); the server's `callbackOnVerification` records the approved `phone` row, which the submit door and the Phone verified badge both read.

**Verification screens.** An individual submits an ID (national ID, Fayda, passport, driving licence; one to three photos) and an agency a trade licence (one or two photos, a renewal date), photographed with the camera or chosen from the gallery. The photos go to the private bucket through a presigned PUT, then `identity.submitVerification` sends the keys; the badge is derived from the moderator's approval (§3.3). The notices the server sends link to `/account/verification`, which the app resolves to this screen. Creating an agency page is web only (`/become-agency`).

## 4. Who can see and act on a listing (built)

One definition, in SQL and TypeScript, pinned together by `listing-visibility.db.test.ts`:

| | SQL | TypeScript | True when |
|---|---|---|---|
| Discoverable | `listing_is_discoverable(status, deleted_at)` | `isListingDiscoverable`, `LISTING_DISCOVERABLE` in `listing-visibility.ts` | status is `active` or `under_offer`, and not soft-deleted |
| Accepts offers | `listing_accepts_offers(status, deleted_at)` | same file | status is `active`, and not soft-deleted |

Do not write `status = 'active'` into a new query or view. A test fails if the TypeScript form reappears. `mobile_listings` (the view the mobile app reads) has no tier, boost or demotion column. It carries `ranked_at`, `trust_badges`, `listing_badges`, `agency_slug` and `agency_name`, and still returns `deal_price` and `deal_expires_at` as typed NULLs and `ownership_verification_status` for installed builds until the compatibility window ends.

## 5. Billing: the catalog (built, S4.1) and the entitlement gate (built, S4.3; `monetization.md` §1, §3, §5)

**The catalog (built).** Everything that can be sold is a `catalog_products` row, one per variant (posting fee by purpose, category and 30/60/90 days; Premium and Featured boosts by 7/14/30 days; Refresh packs of 1/5/10; a plan by monthly or yearly), and each has append-only `catalog_prices`. A price is ETB and **includes VAT**. A new price is a new version; the price at time T is the newest version not after T; an order line (S4.2) keeps its `price_id`, so editing a price never rewrites an order. A product is seeded inactive and unpriced (decision Q1) and cannot go on sale until it has a price in force. `quote(items)` prices the lines and extracts VAT once from the total at `system_configuration.vat_rate` (decision Q2, default 15 %), so the lines always add up. Plans (`basic`, `pro`, `agency`) hold the quota, the monthly boost credits and the badge they confer; a plan with a TBD term cannot be on sale. Bank accounts are the transfer targets shown at checkout; they are retired, never deleted. Admin writes all of it, Finance reads it.

**The entitlement gate (built, S4.3).** `entitlements(user_id, kind, category, purpose, duration_days, source, status, consumed_by_listing_id, valid_until, …)` and an append-only `entitlement_ledger`. Statuses `available → consumed | expired | revoked`, `consumed → expired | revoked` (guard entity `entitlement`, `enforce`). `category` and `purpose` narrow a listing slot (NULL = any). `valid_until` is the last moment unspent stock can be used (NULL = does not run out: what an order bought, and credits). `source_order_item_id` is unique together with `source_ordinal`, because one order line mints several rows (a quantity, a pack of refreshes).

**Publishing consumes an entitlement; boosting consumes an entitlement. Nothing else gates a paid action.** Orders, subscriptions, admin grants, refund credits and the migration all *create* entitlements (`listing_slot`, `boost_premium`, `boost_featured`, `refresh`). Listing and boost code only ever *consumes* them, first-in-first-out by `valid_until`, spending credits and grants before paid stock. That one rule is what lets the free launch window (`billing.enforce = false` mints a grant slot on the fly), the migration grace, refund credits and a future online payment provider work without touching listing code.

- Manual bank transfer first (D6): checkout gives an order with a reference and the company bank accounts; the user uploads a receipt (private bucket); **Finance confirms**; only then are entitlements created (D7), by `_move_order` in the same transaction. `fulfilOrder` is idempotent (the guard refuses a second confirm, and `UNIQUE (source_order_item_id, source_ordinal)` makes a repeated mint a no-op). A refund revokes the stock that is still unspent.
- **Spending**: first-in-first-out by `valid_until`, then credit > migration > grant > subscription > order, then oldest. A rejected listing's slot is withdrawn and returned as a `credit` of the same category, purpose and duration (Q3); a take-down is not refunded. With `billing_enforce` false (default) and no stock, `_consume_listing_slot` mints a `grant` slot of `free_window_duration_days`; true gives `listing_slot_unavailable`.
- **Grants**: Admin and Finance, for a member other than themselves, with a logged reason (`entitlement.grant`).
- **The posting fee in the listing flow (built, S4.4; `monetization.md` §2 and §3, `listing-lifecycle.md` §1).** With `billing_enforce` off nothing changes: a submit mints a free-window slot. With it on, `submitListing` / `renewListing` spend stock the lister holds, and with none they open an order for the chosen duration (`billing.openPostingOrder`, one `posting_fee` line targeting the listing, `meta.trigger` = `submit` | `resubmit` | `renew`) and move the listing to `pending_payment`; `duration_days` is required then (`duration_required`), and a catalog with nothing on sale is `posting_fee_unavailable`. **Finance's confirmation does the rest in one transaction** (`_move_order` -> `_attach_order_listings`): the slot that line minted is claimed for that listing, the listing's old slot (a renewal) is closed out, the listing moves to `pending_review`, and a `listing.review` job is queued. The job (`apps/api`, run as the lister, because the checks' SQL door admits the lister and staff, not Finance) runs `onOrderConfirmed`: the six checks and the auto-publish decision, after the fee (D14), or, for a renewal of content a moderator already approved, straight to `active` (`_publish_renewed_listing`). A listing that is no longer waiting when its order is confirmed keeps nothing attached: the slot stays in stock for the next submit. `getSubmitPlan` (`GET /listings/:id/submit-plan`) is what step 7 shows, from `_peek_listing_slot`, which reads the same pick `consumeListingSlot` makes; it spends nothing. `cancelSubmission` cancels the awaiting order (and is `payment_under_review` once a receipt is with Finance); the `order-expiry` cron sends a waiting listing back to `draft`. The buyer's payment screen is `GET /orders/:id/payment` (the reference, the active accounts) and `POST /orders/:id/receipt-upload` (a presigned PUT into `receipts/<order>/`), on the portal `/dashboard/orders/[id]` and the app's `orders/[id]`. The T-7d and T-1d reminders are `_remind_listing_expiry` (`listing.slot_expiring`, once per expiry date).
- A `PaymentProvider` adapter keeps Chapa or Telebirr a later addition. Only `manual_bank` ships.
- **The migration grace**: the S2.3 data move sets `expires_at = cut-over + 60 days` on every listing that is `active` afterwards (D16, Q4) and writes the `archive_v1.v2_handoff_*` tables. S4.1 turned the bank accounts into rows, **S4.3 turned `v2_handoff_migration_slots` into `migration` entitlements already consumed by those listings**, **S4.5 turned `v2_handoff_featured_boosts` into running Featured boosts** (`_import_v1_featured_boosts`: a `migration` entitlement already consumed plus an active `listing_boosts` row, ending when the v1 boost would have; honoured over the new city cap).
- The `listing-lifecycle` cron only **expires listings whose `expires_at` has passed** and sends the T-7d and T-1d reminders. It must not demote or soft-delete on age: that was the v1 behaviour and it would wipe the grace.

## 6. Badges (D17; spec `roles-and-permissions.md` §5)

Two families, deliberately worded so one can never pass for the other.

| Family | Badges | Source | Shown on |
|---|---|---|---|
| **Trust** (never sold) | Phone verified, Verified Owner, Verified Agency | An approved `verifications` row | Phone verified: profile only. The others: profile, agency page, listing card, listing detail |
| **Status** (from a plan, boost or activity) | Pro member, Agency member, Featured, Premium, Responds quickly, Member since | `subscriptions`, `listing_boosts`, chat statistics, `profiles.created_at` | Styled differently (no check or shield icon) and never the word "verified" |

Rules, all enforced by tests or by construction:
1. **A badge is derived, never stored as a flag.** There is no `is_verified` column on `profiles`, `agency_profiles` or `listings`, and a test fails if one is added. Revoking a verification removes the badge by itself.
2. A paid badge ends with its plan or boost.
3. **No code path grants a trust badge as a side effect of a payment.**
4. Activity thresholds are `system_configuration` values, not constants.
5. **One derivation** (S3.4): SQL `_profile_trust_badges(profile)` (approved, not expired; strongest first) is what `mobile_listings.trust_badges` (phone left off), the `profile_badges` view, `modules/identity/badges.ts` (`getTrustBadges`, `getProfileBadges`, `getListingBadges`, `hasTrustBadge`), the portal's search, map and listing-detail reads, and the auto-publish eligibility rule all call. The portal's own "verified" derivation (which ignored an expired document and a licence) is gone.
6. **`profile_badges`** lists a profile only if it owns a live listing, has an agency page, or is the caller; for any other profile `getProfileBadges` answers "nothing", so a guest cannot probe ids. It carries `trust_badges`, `status_badges` (`responds_quickly`, `member_since`) and `member_since` (the year).
7. **Status badges:** `pro_member` / `agency_member` are derived from an ACTIVE subscription (S4.6, `_profile_member_badge`, in the `profile_badges` view: a `past_due`, lapsed or cancelled plan shows none) and `premium` / `featured` joined `mobile_listings.listing_badges` with boosts (S4.5: derived from the view `active_listing_boosts`, never stored). `responds_quickly` is a cache in `profile_activity_stats`, recomputed daily by the `badge-refresh` cron from the two `system_configuration` thresholds; until messaging measures a reply time (S5.1) nobody has it.
8. **UI**: `TrustBadge` and `StatusBadge` in `packages/ui-web/src/badges` (portal) and `marketplace-app/src/components/badges` (mobile). A trust badge is a shield-and-check in the `trust` colour (a blue family, apart from the brand green and the status gold); a status badge is a neutral pill with no icon and never the word "verified" (a test reads both message catalogs, English and Amharic, under `badges.status.*`).

## 7. Verification, moderation and auto-publish (checks built in S3.2, the moderator console in S3.3, verification in S3.4; spec `listing-lifecycle.md` §2 to §3)

A submitted listing gets automated checks (required fields, banned words and contact details in text, duplicate photos, duplicate listing, price sanity, image quality), each a `pass | warn | fail` row (**built, S3.2**: `listing_moderation_checks`, one run of six rows per submit, resubmit, renewal or material edit). A moderator reviews it. It **auto-publishes** only if there is no `fail`, at most one `warn`, the owner is a subscriber or holds a trust badge (Verified Owner / Verified Agency, derived from an approved, unexpired `verifications` row; an ACTIVE subscription counts, a `past_due` one does not), and the owner has had no take-down in 90 days; auto-published listings are spot-checked at `system_configuration.spot_check_rate` (`listing_spot_checks`). The only door for `pending_review -> active` besides a moderator's is `_auto_publish_listing`, which re-reads the recorded run in SQL. A rejection carries a reason code (`incomplete_info`, `poor_photos`, `duplicate`, `misleading_price`, `prohibited_content`, `wrong_category`, `suspected_fraud`, `other`), and the slot comes back as a credit.

**The console (built, S3.3).** `/admin/moderation/listings` has four tabs (Pending, oldest first and aged from `listings.review_queued_at`; Spot-check, the sampled auto-publishes nobody has looked at; Rejected; Removed). Each row carries the lister, the derived trust badges and the check counts of the newest run. The detail view puts the check cards, the photo gallery, a side-by-side comparison for every photo that is within 6 of 64 bits of a photo on another owner's live listing (staff only: a lister is only told the count), the lister's history (listings, earlier rejections and removals, open reports) and the actions Approve, Reject (reason code and note), Remove, Suspend user, Re-run checks, and, on a sampled listing, Looks fine or Remove. Reports (R9, unchanged feature) are `/admin/moderation/reports`, each linked to the listing's detail. The lister is notified of every approval, rejection and removal (`listing.approved`, `listing.rejected`, `listing.removed`; in-app row plus push, in the lister's language).

**The verification queue (built, S3.4).** `/admin/verifications` has five tabs (Pending, oldest first; Approved; Ending soon, approved documents that end within 30 days; Rejected; Revoked) and a kind filter. A row shows the document, the person or agency, and how the name on the document compares with the account (`compareNames`: match, partly, differ; a reading aid, never the decision). The detail view shows the evidence through presigned read links (ten minutes), the document, the account and agency, the badges held now and the person's whole verification history, with Approve (the moderator may correct the end date), Reject (reason code and note) and Revoke. Approve is disabled when a file is missing from the bucket.

Built today: `listing_reports` (report a listing, kept as is, R9) and `approveListing`, `rejectListing`, `removeListing` on the matrix.

## 8. Engagement (planned, Stage 5; spec `engagement.md`)

Everything a seeker does to reach a lister (chat, offer, viewing request, phone reveal) needs a signed-in, **phone-verified** account (R3). That is the main anti-spam control. Chat is one conversation per listing and seeker. Offers are structured messages inside the thread, with a cap on counters and an expiry. Accepting one does not reveal a phone number; the reveal is a separate, rate-limited, logged step, and each reveal is a lead in the lister's analytics. Viewings replace the v1 showing: proposed slots, a confirmed slot, no executor. Block user and message rate limits are the minimum safety (R10).

## 9. Platform invariants (built; they apply to every module)

- **Never call `prisma` directly in a request path.** Use `withUser(identity, tx => …)` from `@Gezalink/api/rpc-core`. It opens one transaction, sets `SET LOCAL ROLE authenticated|anon` and `request.jwt.claims`, and that makes `auth.uid()` resolve for the `SECURITY DEFINER` functions and the RLS policies. A bare `prisma.*` runs as `service_role` (`BYPASSRLS`) and returns every user's rows with no error. `authenticated` has no grant on `profiles`, so the actor of a request is read with `loadSessionActor(tx)` (the SECURITY DEFINER `current_actor()`), which is what `apps/api`'s contract routes use; `loadActor` is for code that runs as `service_role`.
- **State-changing logic lives in TypeScript services** (R6), run inside `withUser`, with authorization in `assertCan` against `PERMISSION_MATRIX`. Postgres keeps the invariants: CHECK and UNIQUE constraints, the status guard, and a `SECURITY DEFINER` function only where one statement must be atomic.
- **Contract-first endpoints** (R7): `defineEndpoint` in `packages/core-sdk/src/contracts/<module>.ts` → handler in `apps/api/src/routes/v1/contracts.ts` → `pnpm generate:api` emits the typed client and OpenAPI. The older `rpc/http-map.ts` generator survives only for the RPCs the mobile app still calls.
- **Error codes are API.** Stable snake_case, passed through verbatim, never reworded; both clients' copy maps index on them. The RPCs the S2.2 migration stubbed raise `gone_upgrade_required` (HTTP 410).
- **Media**: two R2 buckets, a security boundary (`packages/api/src/storage.ts`). Public media under `listings/`, `videos/`, `avatars/`, `seed/`, `submissions/photos/`; everything else, including identity and licence evidence and payment receipts, in the private bucket, read only through an expiring presigned URL. `bucketForKey` defaults to private.
- **Cron**: jobs in `packages/api/src/cron/*`, one caller (`apps/api` `POST /internal/cron/:job`, driven by `apps/scheduler`), each under its own advisory lock pinned with `prisma.$transaction`. Live now: `listing-lifecycle` (2001), `notify-saved-searches` (2006), `media-reconcile` (2008), `badge-refresh` (2015), `verification-expiry` (2016), `order-expiry` (2017), `boost-expiry` (2019: ends and starts boosts, warns T-1d, expires unspent stock; folded `entitlement-expiry` (2018, retired) in) and the `notifications` retry pass (1001). Retired lock ids are never reused; the registry is in `apps/api/src/routes/internal/index.ts`. `subscription-cycle` (2020: period end, grace, lapse, downgrades, monthly credits, the T-7 / T-1 renewal orders). Planned: `offer-expiry` (S5.2), `viewing-reminder` (S5.3), `message-digest` (S5.5).
- **Feature flags** (`feature_flags`, read through `isEnabled`) gate every release: `v2_listing_wizard`, `v2_moderation`, `v2_verification`, `v2_billing`, `v2_boosts`, `v2_subscriptions`, `v2_messaging`, `v2_offers`, `v2_viewings`, `v2_phone_reveal`, `v2_admin_console` (all off today). The mobile app reads them through `GET /v1/config`, and `MOBILE_MIN_VERSION_MARKETPLACE` forces an update.
- **Mobile and web do not share code.** Pure helpers shared by both live in `packages/api-client/src/shared/`.

## 10. Schema map (built, 33 tables in `public`)

Identity: `profiles`, `agency_profiles`, `verifications`, `profile_activity_stats`, `ba_user`, `ba_account`, `ba_session`, `ba_verification`, `ba_jwks`, `device_push_tokens`. Listings: `listings`, `property_metadata`, `listing_media`, `listing_price_history`, `listing_reports`. Discovery: `saved_searches`, `user_favorites`, `recently_viewed`. Notifications: `in_app_notifications`, `notification_logs`, `push_subscriptions`. Admin: `audit_logs`, `feature_flags`, `system_configuration`, `cities`, `sub_cities`. Billing (S4.1 to S4.7): `catalog_products`, `catalog_prices`, `plans`, `company_bank_accounts`, `orders`, `order_items`, `payments`, `payment_receipts`, `entitlements`, `entitlement_ledger`, `listing_boosts`, `subscriptions`, `subscription_payments`, `invoices`, `invoice_counters`, `company_profile`, `billing_details` (S4.7). Guard: `workflow_transitions`, `workflow_guard_mode`, `workflow_transition_violations`. Views: `mobile_listings`, `mobile_listing_media`, `mobile_sub_cities`. `system_configuration` is append-only versioned; operating constants are read through `getSystemSettings()` or SQL `_cfg(key)` (whitelisted).

Every new migration applies the checklist in `docs/nov_30/spec/data-model.md` §2. The schema's source is `packages/database/prisma/schema.prisma` plus the baseline migration; `listings.category` is a generated column and the partial unique indexes on `verifications` exist only in SQL.

## 11. Where things are

| Need | Go to |
|---|---|
| Why a decision was made | `docs/nov_30/decisions.md` |
| Plan and stages | `docs/nov_30/master_plan.md`, `docs/nov_30/implementation_plan/` |
| What a phase shipped, and its deviations | `docs/nov_30/stage_<N>_status.md`, `docs/nov_30/STATUS.md` |
| Specs for what is not built | `docs/nov_30/spec/` |
| Permission cells | `docs/architecture/permission-matrix.md` |
| The v1 brokerage workflow, for history | `docs/archive/workflow-v1.md` (describes tables that are now in `archive_v1`; do not build on it) |
| How production was migrated | `docs/nov_30/s2_6_cutover_runbook.md`, `packages/database/prisma/migrations_archive/README.md` |
