# Gezalink v2: master plan

Status: **approved for planning, 2026-11-30.** Decisions are recorded in `decisions.md` (D = confirmed, R = recommendation, Q = open). The stage-by-stage implementation is in `implementation_plan/`. The detailed specifications are in `spec/`.

---

## 1. Vision

Gezalink becomes a **professional, self-serve property listing platform for Ethiopia**: a place where owners and agencies publish rentals and properties for sale, and where seekers find them and contact the lister directly. The platform makes its money from **posting fees, boosts and subscriptions**, not from commission on deals. It does not run a brokerage operation: no call center, no advisors, no intake, and no city or sub-city field staff.

In one sentence: *the Property Finder / Bayut model, built for the Ethiopian market, in English and Amharic, on web and one mobile app.*

### What changes

| Today (v1) | v2 |
|---|---|
| A brokerage operated by the platform: inquiries go to intake, then to an advisor, who manages requirements, shortlists, showings, paper agreements, deal closing, commission and payouts | A marketplace: listers publish, seekers contact them directly, and the platform does not take part in the deal |
| 9 roles, with city and sub-city scopes | 4 roles: `admin`, `moderator`, `finance`, `user`. A user has an `account_type` of individual or agency |
| 3 clients: portal, marketplace-app, partner-app | 2 clients: the web app (public site plus admin console) and the mobile app |
| Revenue from deal commission | Revenue from posting fees, boosts and subscriptions |
| Listings were sourced by brokers and verified by the call center | Listings are self-served, paid, checked automatically and moderated |
| Offers tied to a requirement and an advisor | Offers sent straight from seeker to lister, inside a chat thread |
| Showings run by an executor | Viewing requests agreed between seeker and lister |

### Success metrics (first 90 days after switch-on)

- Paid listings as a share of new listings (target set with Q1 pricing).
- Median time from a confirmed payment to the listing going live: **< 4 business hours**.
- Payment confirmation SLA: **95% within 1 business day**.
- Median lister first reply in chat: **< 6 h**.
- Share of active listings with at least one lead (chat, reveal or offer) within 14 days.
- Spam/scam reports per 1,000 listings, trending down.

---

## 2. Scope

### In scope for v2

1. **Identity and accounts.** Sign-up with password, Google or phone OTP. Phone verification is required to post. Individual and Agency account types. Agency profile page. ID verification (Verified Owner) and business-license verification (Verified Agency).
2. **Listings.** A create/edit wizard, media (photos and video), location and map, amenities, a lifecycle with duration and expiry, renewal, pause, Under offer / Rented / Sold, and price history.
3. **Discovery.** Search, filters, map, a ranking that includes boosts, favorites, saved searches and alerts, recently viewed, SEO city and category pages.
4. **Monetization.** A product catalog (posting fees, boosts, plans), orders, manual bank-transfer payments with receipt upload, Finance confirmation, entitlements (quota, credits), invoices and receipts, a free launch window, and a provider adapter for Chapa or Telebirr later.
5. **Engagement.** Chat (per listing, per seeker), structured offers inside the chat, viewing requests, phone reveal with lead logging, lister analytics.
6. **Notifications.** In-app, push, email and SMS, from templates in both languages, with per-channel preferences.
7. **Trust and safety.** Automated listing checks, a moderator queue, the badge model (D17), report listing (R9), block user (R10), audit log.
8. **Admin console.** Dashboard, moderation queue, verification queue, payments queue, catalog and pricing, bank accounts, users and staff, locations, system settings, feature flags, audit.

### Out of scope for v2 (roadmap)

- Online payment providers (Chapa, Telebirr). The adapter is built and the providers are not.
- Agency team seats and agent sub-accounts.
- Coupons and promo codes, beyond the free launch window and admin-issued credits.
- Mortgage, valuation and new-development (project) pages.
- In-app e-signature or lease generation.
- A third language (Afaan Oromo).

### Removed (full inventory in `spec/removal-inventory.md`)

`partner-app/`. The roles `super_admin` (renamed), `city_admin`, `city_finance`, `subcity_admin`, `intake_agent`, `advisor`, `local_broker` and `tenant` (replaced). Customers, contacts, requirements, shortlists, inquiries, activities, follow-ups, on-behalf actions, lister-verification tasks, showings and calendar slots, agreements and agreement codes, deals (`listing_transactions`), invoices, payments and ledger from the commission era, payouts, commission rules, disputes, leases, reservations and conflicts, the owner discount countdown, broker applications, guest offers, legacy CRM maps, and 6 of the 13 cron jobs.

---

## 3. Personas and journeys

| Persona | Primary journeys |
|---|---|
| **Seeker** (renter or buyer) | Browse and search without an account → save favorites → sign in → chat, make an offer, request a viewing, reveal a phone number → get alerts for saved searches |
| **Individual lister** (owner) | Verify phone → create a listing → pay the posting fee (or use quota) → listing reviewed → live → answer chats and offers → accept an offer (Under offer) → mark Rented/Sold. Optional: verify ID for the Verified Owner badge, buy boosts |
| **Agency** | Same as the individual lister, plus an agency profile and page, a subscription with quota and boost credits, bulk listing management, analytics, business-license verification for the Verified Agency badge |
| **Moderator** | Listing queue (auto-check results, approve, reject with reason), verification queue (ID, license), reports, take-downs, user suspension |
| **Finance** | Payment queue (match receipt to reference, confirm or reject), refunds and credits, invoices, revenue reports |
| **Admin** | Everything the other staff roles can do, plus catalog and pricing, plans, bank accounts, staff management, locations, settings, feature flags |

---

## 4. Module architecture

v2 is organised into eight **modules**. Each module owns its tables, its domain service, its permission rows, its REST contract and its UI. Modules talk to each other only through each other's exported service functions, never through each other's tables.

| # | Module | Owns (tables) | Depends on |
|---|---|---|---|
| M1 | `identity` | `profiles`, `agency_profiles`, `verifications`, Better Auth `ba_*`, `device_push_tokens`, `user_blocks` | n/a |
| M2 | `listings` | `listings`, `property_metadata`, `listing_media`, `listing_price_history`, `listing_moderation_checks`, `listing_reports` | identity, billing (entitlement check) |
| M3 | `discovery` | `saved_searches`, `user_favorites`, `recently_viewed`, search read models and ranking | listings, billing (boost state) |
| M4 | `billing` | `catalog_products`, `catalog_prices`, `plans`, `orders`, `order_items`, `payments`, `payment_receipts`, `company_bank_accounts`, `subscriptions`, `entitlements`, `entitlement_ledger`, `listing_boosts`, `invoices` | identity |
| M5 | `engagement` | `conversations`, `conversation_participants`, `messages`, `offers`, `offer_events`, `viewings`, `contact_reveals` | identity, listings |
| M6 | `notifications` | `notification_templates`, `in_app_notifications`, `notification_logs`, `push_subscriptions` | identity |
| M7 | `admin` | `audit_logs`, `feature_flags`, `system_configuration`, `cities`, `sub_cities` | all modules (read) |
| M8 | `platform` | (no domain tables) storage, rate limiting, observability, the job queue, scheduler | n/a |

### Code layout (R6)

```
packages/
  core-sdk/src/contracts/<module>.ts     zod request/response schemas (shared web, mobile, api)
  api/src/modules/<module>/
    service.ts        domain service: authorization (assertCan) + orchestration, runs in withUser tx
    queries.ts        read models
    transitions.ts    the status state machine (TS door to the SQL transition guard)
    actions.ts        'use server' thin wrappers for the portal
    __tests__/
  api/src/permissions.ts                 the single PERMISSION_MATRIX (rewritten, spec/roles-and-permissions.md)
apps/api/src/routes/v1/<module>.ts       Fastify routes, built from the contracts
packages/api-client/src/generated.ts     generated from the contracts (R7)
apps/portal/src/app/[locale]/
  (public)/...                           seeker site
  (public)/(member)/...                  signed-in user area: inbox, offers, viewings, account
  (public)/(member)/dashboard/...        lister dashboard: listings, billing, boosts, analytics
  admin/...                              staff console (admin | moderator | finance)
marketplace-app/src/app/...              one app for seekers and listers
```

### Invariants carried forward from v1

- **Never call `prisma` directly in a request path.** Use `withUser`. A bare call runs as `service_role` and bypasses RLS silently (CLAUDE.md).
- **Status changes go through one door per entity.** The guard trigger is backed by the `workflow_transitions` table and is reseeded with the v2 state machines. It starts in `enforce` mode for new entities, because they have no legacy writers.
- **Error codes are API.** The mobile copy maps index on them. Never reword one.
- The two-bucket R2 split (public media, private documents) is unchanged. Receipts and verification documents go in the **private** bucket.
- Cron jobs live in `packages/api/src/cron/*`. The scheduler triggers them through `apps/api` `/internal/cron/:job`, each under an advisory lock pinned with `$transaction`.

---

## 5. Domain model summary

Full Prisma sketches are in `spec/data-model.md`.

```
Profile (role: admin|moderator|finance|user, account_type: individual|agency|null)
 ├─ AgencyProfile (1:0..1)  business name, logo, license no, office, about
 ├─ Verification (*)        kind: phone|identity|business_license, status, reviewer
 ├─ Subscription (0..1 active)──► Plan
 ├─ Entitlement (*)         listing_slot | boost_credit, source: order|subscription|grant|migration
 ├─ Order (*) ─► OrderItem (*) ─► CatalogPrice ; Payment (*) ─► PaymentReceipt ; Invoice
 └─ Listing (*)
      ├─ ListingMedia, PropertyMetadata, ListingPriceHistory, ListingModerationCheck
      ├─ ListingBoost (*)   kind: premium|featured|refresh, starts_at, ends_at
      ├─ Conversation (*, one per seeker) ─► Message (*) (text|image|offer|viewing|system)
      ├─ Offer (*)          seeker, amount, terms, status ─► OfferEvent
      ├─ Viewing (*)        seeker, proposed slots, confirmed slot, status
      └─ ContactReveal (*)  lead log
```

### State machines (full transition tables in the specs)

- **Listing:** `draft → pending_payment → pending_review → active ⇄ paused`, `active → under_offer → active | rented | sold`, `active|paused|under_offer → expired → (renew) pending_payment|pending_review`, `pending_review → rejected → draft`, `any → removed` (moderator) and `any → archived` (lister). `rented`, `sold`, `removed` and `archived` are terminal. Relisting creates a new listing from a copy.
- **Order:** `awaiting_payment → payment_submitted → confirmed | rejected`, `awaiting_payment → expired | cancelled`, `confirmed → refunded`.
- **Offer:** `pending ⇄ countered → accepted | declined | withdrawn | expired`, and `accepted → rescinded` (the lister reopens the listing).
- **Viewing:** `requested → confirmed | declined | cancelled`, `confirmed → completed | no_show | cancelled`, and `requested|confirmed → rescheduled` (a new proposal).
- **Subscription:** `pending_payment → active → past_due (grace) → lapsed`, `active → cancelled` (runs to period end).
- **Verification:** `submitted → approved | rejected`, `approved → revoked`.

---

## 6. Monetization model (full spec: `spec/monetization.md`)

**Three products, one checkout.**

1. **Posting fee.** One paid *listing slot* for N days. The price is set per (purpose × category × duration). The slot attaches to one listing when it is submitted.
2. **Boosts.** **Premium** pins the listing in the top search slots for its city and purpose, rotated fairly and labelled. **Featured** puts it on the homepage and city landing pages with a badge. **Refresh** resets the listing's rank timestamp once. Each is bought per listing and per duration, or paid with boost credits.
3. **Subscriptions.** Plans (Basic, Pro, Agency) with an active-listing quota, monthly boost credits, the member badge and analytics. Billed monthly or yearly. Manual payment means renewal is a *reminder plus a new order*, not an automatic charge.

**Entitlements** are the single gate. Publishing a listing consumes a `listing_slot` entitlement. Boosting consumes a boost entitlement or credit. Orders, subscriptions, admin grants and the migration all *create* entitlements, and the listing and boost code only ever *consumes* them. That one rule is what lets the free launch window, grace periods, refund credits and future online payment all work without touching listing code.

**Payment (manual, D6/D7):** checkout → order `awaiting_payment` with reference `GZ-XXXXXX` and the company bank accounts → the user uploads a receipt (private bucket) → `payment_submitted` → Finance confirms (entitlement created, listing advances) or rejects with a reason. Unpaid orders expire after 72 h (configurable). An invoice and receipt are generated on confirmation.

---

## 7. Data migration (D16; full mapping in `spec/data-model.md` §4)

Production is small (2026-10-20 counts: 23 profiles, 54 listings, 114 media, 3 offers, 3 showings, 2 brokers, 1 boost record). That makes a **single, rehearsed, scripted migration** realistic, and it can be verified by eye row by row.

1. Take a full `pg_dump` (the cut-over precondition).
2. `CREATE SCHEMA archive_v1`, then copy every table that is about to be dropped (`CREATE TABLE archive_v1.x AS TABLE public.x`), and revoke all privileges except `admin` read.
3. Transform: roles (R8), `local_broker_profiles` → `agency_profiles`, `is_owner` tenants → individual listers, listing status mapping, the boost record → a `listing_boosts` row, active listings → a `migration` listing-slot entitlement for the grace window (Q4).
4. Drop the v1 tables, functions, triggers, views and policies.
5. Re-extract the live SQL surface and generate a new baseline migration (the same method as P2.6).

---

## 8. Rollout strategy (D19)

The rollout is gated by **feature flags** (new `feature_flags` table, read by the portal, `apps/api` and the mobile app through `GET /v1/config`), plus the existing **min-version gate** in the mobile app (`update-required.tsx`).

| Release | Lands in production | Users see |
|---|---|---|
| R-A (end of Stage 1) | Staff operations hidden or removed. Partner-app sunset notice. | Admin console with 4 roles. Brokers told to use the main app. |
| R-B (end of Stage 2) | Data migrated, new roles, archive. | No visible change for seekers. |
| R-C (end of Stage 3) | New listing wizard, moderation, verification and badges. Fees **not enforced** (`billing.enforce = false`). | Professional listing flow, free. |
| R-D (end of Stage 5) | Chat, offers, viewings, phone reveal. | The new contact experience. |
| R-E (Stage 7) | `billing.enforce = true` after the free launch window. Boosts and plans on sale. | Pricing goes live. |

**Mobile compatibility rule.** An `apps/api` endpoint used by a shipped `marketplace-app` version is removed only after `min_supported_version` has been raised above that version and has stayed there for 14 days.

---

## 9. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Old mobile builds call removed RPCs | Crashes and broken screens | Min-version gate, a compatibility window, and contract tests on removed endpoints (they return `410 gone_upgrade_required`) |
| The working tree is dirty (uncommitted Phase 4 and Oct-21 work) | Removal stages collide with unfinished work | Stage 0.1 commits or shelves everything before deleting anything |
| Hidden dependencies on removed tables: views, triggers, `mobile_listings`, RLS policies | Migration failures, silent empty reads | Stage 2 drops in dependency order using `infra/postgres/extracted/*`, and a fresh-DB `migrate deploy` in CI |
| Manual payments overwhelm Finance | Slow activation, churn | Unique reference matching, queue SLA metrics, a free launch window, the adapter ready for Chapa |
| Fraudulent receipts | Free exposure | No activation before confirmation (D7), receipt image hash dedupe, bank statement matching by reference |
| Chat abuse and scams | Loss of trust | Phone-verified accounts only (R3), rate limits, block, report, link and phone-number scrubbing hints, moderation access to reported threads |
| Over-boosting makes search look like ads | Loss of seeker trust | A cap on Premium slots per page, labels (R2), fair rotation |
| Amharic copy quality | Unprofessional look | Native-speaker review sheet per stage, as in Oct-19 and Oct-21 |

---

## 10. Documentation deliverables

| Doc | Status |
|---|---|
| `docs/nov_30/README.md`, `decisions.md`, `master_plan.md` | This set |
| `docs/nov_30/spec/*` | This set |
| `docs/nov_30/implementation_plan/*` | This set |
| `docs/architecture/marketplace.md` | **Replaces** `workflow.md`, written in Stage 2.6 |
| `docs/architecture/permission-matrix.md` | Rewritten in Stage 1.6, with a parity test |
| `CLAUDE.md`, `marketplace-app/CLAUDE.md` | Updated at the end of every stage |
| `docs/nov_30/amharic_review.md` | Grows stage by stage |
| `docs/nov_30/stage_N_status.md` | Written as each stage closes |
| Admin runbooks: `docs/ops/payments.md`, `docs/ops/moderation.md` | Stage 6 |
