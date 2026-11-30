# Gezalink v2: decision log (2026-11-30)

Every product decision behind `master_plan.md` and `implementation_plan/`. The **D** entries were confirmed by the product owner in the planning Q&A. The **R** entries are recommendations made during planning that nobody has challenged; each one says how to reverse it. The **Q** entries are still open, and each names the stage that is blocked until it is answered.

## Confirmed decisions

| ID | Decision | Detail |
|---|---|---|
| D1 | **In-place strip-down** | Keep the pnpm monorepo, Postgres 17 + Prisma, `apps/api` (Fastify), Better Auth, R2 storage, `next-intl`, the listing/search/media core and the SSE bus. Remove the rest in stages, then add monetization. No rewrite from scratch. |
| D2 | **Remove all operations roles and workflows** | Call center, intake, advisor, sub-city admin, city admin, city finance, the brokerage workflow (Inquiry → Customer → Requirement → Showing → Agreement → Deal → Commission → Payout) and everything built for it. |
| D3 | **Remove `partner-app`** | Only two clients remain: the public mobile app (`marketplace-app`) and the web app (`apps/portal`: the public site plus a slim admin console). |
| D4 | **Account types: Individual + Agency** | Anyone signs up as a user. A user who lists is either an **Individual** (owner) or an **Agency** (a business profile that can post many listings, which also covers solo agents). There are no team seats in v2. Listers and seekers use the same app. |
| D5 | **Staff roles: Admin, Moderator, Finance** | Admin has full control (pricing, plans, users, settings). Moderator handles the listing queue and verifications. Finance confirms payments and issues refunds and invoices. There are no geographic staff scopes. |
| D6 | **Payments: manual bank transfer first** | The user picks a product, sees the company bank accounts and a unique payment reference, and uploads a receipt. Finance confirms it. The code goes through a `PaymentProvider` adapter so that Chapa or Telebirr can be added later without a redesign. |
| D7 | **Activation only after confirmation** | Nothing paid goes live (listing, boost or plan) until Finance confirms the payment. |
| D8 | **Posting fee: pay per listing, tiered** | The price depends on category (rent/sale × residential/commercial/land) and duration (30/60/90 days). Admin sets the prices. Subscribers post from their plan's quota instead of paying per listing. |
| D9 | **Subscriptions: tiered plans open to everyone** | Plans such as Basic, Pro and Agency, billed monthly or yearly. Each gives an active-listing quota, monthly boost credits, a "Pro"/"Agency member" status badge, analytics and priority support. |
| D10 | **Boost products** (chosen by planning, see R1) | **Premium** (top of search), **Featured** (homepage, city pages and badge), **Refresh** (bump back to the top of the default sort). |
| D11 | **Seeker ↔ lister interaction** | In-app chat, formal price offers (accept / counter / decline) and viewing requests. The platform never mediates the deal and takes no commission. |
| D12 | **Accepting an offer** | The listing becomes **Under offer** (still visible, with a badge) and the other open offers are declined automatically. The lister later marks it **Rented** or **Sold**, or **reopens** it. |
| D13 | **Contact** | Chat for everyone signed in. **Show phone** reveals the number to signed-in users only, and every reveal is logged as a lead. |
| D14 | **Moderation** | The fee is confirmed first. Then automated checks run (duplicate photos, banned words, price sanity) and the listing goes to a moderator queue. Listings from subscribers and verified listers can auto-publish when the checks are clean, and are spot-checked afterwards. |
| D15 | **Verification** | Phone OTP is **required** before posting. ID verification (national ID / Fayda) is available to individuals for the Verified Owner badge. Business-license verification gives agencies the Verified Agency badge (added back, D17). |
| D16 | **Data** | Migrate users, listings, media, favorites and saved searches. Brokers become Agency accounts. Active listings get a one-time free grace period. Everything else from the brokerage workflow is copied into a read-only `archive_v1` schema and then dropped from `public`. |
| D17 | **Badge model** (product owner, 2026-11-30) | See the badge section below. |
| D18 | **Languages** | English + Amharic, as today. |
| D19 | **Rollout** | Staged releases behind feature flags. Production keeps running throughout. Monetization is switched on last, with a free launch window. |

### D17: badges

There are two families, and they are deliberately worded so that one can never be mistaken for the other.

**Trust badges** are earned through verification only and are **never sold**.

| Badge | Earned by | Where it shows |
|---|---|---|
| Phone verified | Phone OTP (every lister has this, because it is required) | Profile only, never on listing cards, because a badge that everyone has carries no signal there |
| Verified Owner | An individual's ID (national ID / Fayda / passport) approved by a moderator | Profile, listing card, listing detail |
| Verified Agency | An agency's business license approved by a moderator | Profile, agency page, listing card, listing detail |

**Status badges** come from a plan, a boost or activity. They are styled differently from trust badges (no check-mark or shield icon) and do not use the word "verified".

| Badge | Source | Lifetime |
|---|---|---|
| Pro / Agency member | Active subscription | Ends with the plan, after any grace period |
| Featured / Premium | Active boost on that listing | Ends with the boost |
| Responds quickly | Computed: median first-reply time in chat < N hours over the last 30 days, with at least M conversations | Recomputed daily |
| Member since YYYY | `profiles.created_at` | Permanent |

Rules:
1. A trust badge is **derived**, never stored as a free flag: it is a projection of an approved `verifications` row. Revoking the verification removes the badge automatically.
2. Paid badges expire with their plan or boost. They are also derived, from `subscriptions` / `listing_boosts`.
3. Only a Moderator (or an Admin) can approve a verification, and so only they can grant a trust badge. No code path grants one as a side effect of a payment.
4. Activity badge thresholds are `system_configuration` values, not code constants.

## Recommendations (planning defaults, reversible)

| ID | Recommendation | Why | How to reverse |
|---|---|---|---|
| R1 | Boosts are Premium, Featured and Refresh. **No "Urgent" badge.** | These three are the standard set on professional property portals. An "Urgent" tag tends to become noise that every listing buys, and it reads as a pressure tactic. | Add a product row in the catalog. The ranking code already supports badge-only boosts. |
| R2 | Mark sponsored placements as such: Premium slots in search carry a small "Premium" label. | Trust and transparency. Seekers notice unmarked ads. | Remove the label from the card component. |
| R3 | **Guests can browse, but must sign in to chat, offer, request a viewing or reveal a phone number.** The guest-offer flow (`offer_guest_tokens`, `/offer-confirm`) is removed. | Every contact a lister receives comes from a phone-verified account, which is the main anti-spam control. | Reinstate the guest token path. Not recommended. |
| R4 | The owner "deal price + countdown" feature (`listing_promotions`, `/discounts`, `fomo-closeout`) is replaced by a plain **price history** with a "Price reduced" status label. | Countdown timers are a pressure tactic that does not fit a professional portal, and it was tied to the reserve workflow. | Keep `listing_promotions` and the `/discounts` page. |
| R5 | `City` and `SubCity` stay as **location data** (filters, SEO pages, listing address). Only the sub-city *operations* (admins, routing, phones, assignments) are removed. | Location is core to search. Removing it would break every listing. | n/a |
| R6 | New feature code goes in `packages/api/src/modules/<module>/` as **TypeScript domain services** shared by the portal (Server Actions) and `apps/api` (REST). It runs in a transaction through `withUser`, with authorization in one TS permission matrix. Postgres keeps the *invariants*: CHECK and UNIQUE constraints, the transition-guard trigger for status columns, and row-level `SECURITY DEFINER` functions only where a single statement must be atomic. | The SQL-first rule existed because the mobile apps once went through PostgREST. Now both clients reach the same TypeScript layer through `apps/api`, and keeping every write in TS makes it testable and reviewable. The transition guard stays, so a stray `UPDATE … SET status` still fails. | Keep writing the transitions as SQL functions. The module layout still applies. |
| R7 | New mobile endpoints are **contract-first**: zod schemas in `packages/core-sdk/src/contracts/` → Fastify routes → generated `@Gezalink/api-client`. The old `rpc/http-map.ts` generator is kept only until its last RPC is gone. | One source of truth, as with the current generator, without needing a SQL function per endpoint. | Keep adding SQL functions and http-map entries. |
| R8 | Staff role mapping at migration: `super_admin` → admin, `city_admin` → moderator, `city_finance` → finance, and `subcity_admin` / `intake_agent` / `advisor` lose staff access and become plain users. | Least privilege. The Moderator and Finance roles have no geographic scope, so a former city-scoped role gets national reach and must be granted on purpose. | Re-grant through the admin Users page after the migration. |
| R9 | The existing **Report listing** feature (`listing_reports`, already built) is kept as is and routed into the Moderator queue. No new reporting features are built in v2. | Not selected as a new feature, but removing a working safety tool from a marketplace would be a step backwards. | Delete it in Stage 1 with the other removals. |
| R10 | A **Block user** control in chat, plus message rate limits. | The minimum safety needed for chat between strangers. | Drop it from Stage 5. |
| R11 | An agency is one login (no seats). Optional *agent display names* can be added per listing as text. | Team seats were not selected (D4). | Phase 2 of the roadmap: `agency_members`. |

## Open questions

| ID | Question | Default if unanswered | Blocks |
|---|---|---|---|
| Q1 | Actual ETB prices: the posting-fee matrix, boost durations and plan prices and quotas. | Catalog ships with `TBD` rows and `is_active = false`. The free launch window covers the gap. | Stage 7 (switch-on), not development |
| Q2 | VAT and receipts: is the company VAT-registered? Does every invoice need a TIN, and does an ERCA-compliant receipt number format apply? | Invoices are numbered `GZ-INV-YYYY-NNNNNN` and show VAT as a configurable rate defaulting to 15%, plus the buyer's optional TIN. | Stage 4.6 |
| Q3 | Refund policy: are rejected listings refunded or credited? What about a cancelled subscription? | A listing rejected by moderation gets a **credit** (an entitlement to re-post), not cash. Subscriptions are not refunded pro rata. Cash refunds are at Finance's discretion and logged. | Stage 4.2 |
| Q4 | How long is the free launch window, and how long is the grace period for migrated listings? | 60 days for both, set by `system_configuration`. | Stage 7 |
| Q5 | Which ID documents are accepted for Verified Owner? | National ID, Fayda, passport, driving licence. | Stage 3.4 |
| Q6 | Can a seeker make offers on more than one listing at a time? | Yes. One *open* offer per seeker per listing. | Stage 5.2 |
| Q7 | Do offers apply to both rent and sale? | Yes. A rent offer carries monthly rent, move-in date and lease term. A sale offer carries price and an optional financing note. | Stage 5.2 |
| Q8 | How long is chat history retained? | Kept while either account exists. Deleted with the account, apart from a 90-day moderation hold. | Stage 5.1 |
| Q9 | App store naming: does `marketplace-app` keep the "Gezalink" store listing? | Yes. The same bundle id, so existing installs update in place. | Stage 7 |
