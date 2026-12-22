@AGENTS.md

# Marketplace App — Project Brain

Mobile (Expo Router + React Native + NativeWind) client for the **Gezalink** Ethiopian
property rental/sales platform: a self-serve listing marketplace (v2). It talks to `apps/api` over REST through
`@Gezalink/api-client`; it never imports `@Gezalink/api` or Prisma. The canonical description of the domain is
`docs/architecture/marketplace.md`; read it before changing anything below.

## Stack (Phase 1 — scaffolded)

- **Expo SDK 58** with **Expo Router** (file-based routing under `src/app/`).
- **TypeScript** (strict), path alias `@/* -> ./src/*`.
- **NativeWind 4** (Tailwind CSS v3.4 for RN) — styling via `className`.
  - Global stylesheet: `src/global.css` (`@tailwind` directives), wired through
    `metro.config.js` (`withNativeWind`) and imported in `src/app/_layout.tsx`.
  - `babel.config.js` uses `jsxImportSource: "nativewind"` + `nativewind/babel`.
  - `tailwind.config.js` scans `src/app`, `src/components`, `src/hooks`.
- Reanimated 4 + `react-native-worklets`, `react-native-safe-area-context`, `react-native-screens`.

## Roles (v2)

Four roles, as in the web: the staff roles `admin`, `moderator` and `finance` (they use the portal, not this app), and `user`.
Everyone in this app is a `user`. **Seeker** and **lister** are relationships to a listing, not roles, and one account is both.
`account_type` (individual or agency) is lister presentation, not authority, and a badge is never a permission input. A
`suspended` account can read and cannot write (`account_suspended`). The old broker, advisor and tenant roles, the geographic
hierarchy and `isBroker` are gone from the product (`isBroker` was deleted from `auth-provider`; the tab bar asks `isStaffRole(role)`). `auth-provider` still calls the legacy `get_broker_status` RPC at sign-in for a
role nothing in the lister area reads; the lister screens never branch on it (a clean-up for the auth provider, not S3.6).

## The lister's area (S3.6)

Account tab → **My listings** (`src/app/my-listings/*`) and **Verification** (`src/app/verification/*`, flag `v2_verification`).
Everything goes through contract-first endpoints (`packages/core-sdk/src/contracts/{listings,identity}.ts`) via
`src/services/api/my-listings-repo.ts` and `verification-repo.ts`; the `owner_*` RPCs and `owner/*` screens are retired (`owner/*`
only redirects).

- **The 7-step wizard** (`src/components/lister/listing-wizard.tsx`) shares its rules with the web wizard: the pure logic is in
  `packages/api-client/src/shared/listing-wizard.ts`, re-exported by `src/lib/listing-wizard.ts`, and both apps run
  `packages/core-sdk/src/__fixtures__/listing-wizard.json`. The app has no zod; the server validates every call. A draft is created when
  the lister leaves the location step and saved on every step after; a live listing is saved with a button (a material change waits for
  a moderator).
- **Status actions** (`src/lib/listing-status.ts`, `src/hooks/use-listing-actions.ts`): each one is a SQL-guarded door on the server.
  The app only offers what the status allows and shows the server's refusal (`invalid_status`) in the app's language.
- **Phone gate**: a listing is submitted only from a verified phone (`phone_not_verified`). `/verify-phone` takes the number, then
  `VerifyOtpView` (`src/components/auth/verify-otp-view.tsx`, the screen behind `(auth)/verify-otp`, in `phone` mode) checks the code.
  `(auth)` is closed to a signed-in user, which is why the view is shared rather than navigated to.
- **Verification** (`src/lib/verification.ts`, pinned to the service by `verification-rules.json`): document photos are taken with the
  camera (or chosen from the gallery) and go to the PRIVATE bucket through a presigned PUT; a badge is derived from the moderator's
  approval and nothing in the app grants one.
- **Error copy**: every code the lister screens can meet has English in `ERROR_MESSAGES` (`src/lib/listing-errors.ts`, read by
  `apps/api`'s error-contract test) and a translated `listingError.<code>` string (`listing-errors.test.ts` holds them equal).
- **Strings** are in `src/i18n/lister-messages.ts` (en + am); new Amharic is a draft listed in `docs/nov_30/amharic_review.md`.

## Contact details

The platform takes no part in the deal and no commission. How a seeker reaches a lister (chat, offers, viewings, phone reveal) is
Stage 5 (`docs/nov_30/spec/engagement.md`): offers are built (S5.2, flag `v2_offers`: `src/components/offers/*`, `src/app/offers/*`, `src/services/api/offers-repo.ts`, copy in `src/i18n/offer-messages.ts` and `src/lib/offer-errors.ts`; the card's buttons are the server's `offer.can`), chat and the inbox (S5.6), viewings are built too (S5.3, flag `v2_viewings`: `src/components/viewings/*`, `src/app/viewings/*`, `src/services/api/viewings-repo.ts`, copy in `src/i18n/viewing-messages.ts` and `src/lib/viewing-errors.ts`; the slot rules are `@Gezalink/api-client` `viewings`, held equal to the server's by a fixture; the exact location and the lister's note come back only for a confirmed viewing, so the card cannot show them early), the phone reveal is built too (S5.4, flag `v2_phone_reveal`: the number is in no listing the app loads, `mobile_listings.owner_phone` is NULL; the listing screen's "Show phone" calls `revealPhone` in `src/services/api/contact-repo.ts`, needs a signed-in member with a verified phone, and the sheet offers Call, WhatsApp with the shared bilingual prefill and Copy, which is the share menu because the app has no clipboard module; copy in `src/i18n/contact-messages.ts`, errors in `src/lib/chat-errors.ts`). Impressions and views go to `POST /v1/listing-events` in batches (`src/lib/listing-events.ts`, signed-in only, a card must stay on screen 800 ms), and a lister's own listing screen shows its counters, and the trend, sources and benchmark on a plan with analytics (`ListingAnalyticsCard`). Never render or store a lister's raw phone number anywhere but that sheet. The preference centre is built too (S5.5): Account > Notification settings (`src/app/notification-settings.tsx`, `src/services/api/notification-prefs-repo.ts`, copy in `src/i18n/notification-messages.ts`, errors in `src/lib/notification-errors.ts`) draws the server's cells (category by channel, billing and security locked on, marketing off) and the language of the notices; each switch saves on its own and rolls back with the reason when the server refuses.

## The polish pass (S6.4)

- **Tabs**: Home · Favorites · Inbox (`v2_messaging`) · Account, and the Add Listing button beside the bar (hidden for a staff role, `lib/roles.ts`). Search is still a screen of the tab group but `tabBarItemStyle: { display: 'none' }` keeps it out of the bar (never `href: null`: Expo Router 58 turns that into a hidden tab and redirects a focused hidden tab to Home, so Search could not open; `lib/bar-tabs.ts` is the bar's filter): Home's search button, deep links, saved searches and onboarding open it, and Home stays highlighted (`tabs.test.ts` pins the screens, their order and that). Account lists My listings, Verification, Offers, Viewings, **Agency page** (`/become-agency`), **Plan & billing** (`/plan`, flag `v2_subscriptions`), **Invoices** (`/invoices`, flag `v2_billing`), saved searches, notifications and their settings, the Help centre, terms, privacy and About.
- **Plan, invoices, agency** go through contract-first endpoints (`billing.{getPricing,getMyPlan,subscribe,renewPlan,upgradePlan,downgradePlan,cancelPlan,listMyInvoices,getInvoiceDownload}`, `identity.{getMyAgency,isAgencySlugAvailable,becomeAgency,updateAgency,getListingLister}`) via `src/services/api/{plan,agency,lister}-repo.ts`. The plan screen only draws the buttons the status allows (`src/lib/plan.ts`); the doors are S4.6's, and buying opens an order that is paid on `/orders/<id>`. Copy is `src/i18n/plan-messages.ts` and `src/lib/plan-errors.ts` (read by `apps/api`'s error-contract test).
- **Onboarding** ends with "I'm looking / I'm listing / I'm an agency" (`src/lib/onboarding-intent.ts`). The choice is stored and read once after sign-in to open Search, the new-listing wizard or the agency form; it changes no permission.
- **Deep links** (`src/lib/deep-link.ts`): every notification `deep_link` goes through `resolveDeepLink`, which maps the server's spellings (`/account/verification`, `/owner/*`, the portal's paths) to this app's routes and returns `null` for anything else. `deep-link.test.ts` resolves every template key from `packages/core-sdk/src/__fixtures__/notification-links.json`, which is generated from the catalog (`pnpm --filter @Gezalink/api generate:notification-links`). **A new screen a notice should open needs a row in `deep-link.ts`; a new template needs the fixture regenerated.**
- **Terms and privacy** are not carried in the app: `/legal` opens the portal's page, so there is one text. **Saved-search alert frequency** (instant, daily, weekly, off) is written with `notify` (`@Gezalink/api-client` `savedSearchAlerts`, held to core-sdk by a fixture); never write `notify` alone, it drops the frequency.
- The web ↔ mobile parity checklist, with what is still open, is in `docs/nov_30/stage_6_status.md` (S6.4).

## Listing lifecycle

Twelve statuses and the doors between them are in `docs/architecture/marketplace.md` §3.2; the backend owns every transition
(`listing-lifecycle` cron only **expires** a listing whose `expires_at` has passed, and sends the T-7d and T-1d reminders). The app
shows the status and offers the doors; it never decides a transition. There is no 30/60-day demotion any more.

## Phase discipline

- **Work to the phase.** The plan is `docs/nov_30/implementation_plan/`; the app's phases are S3.6 (lister), S5.x (chat, offers,
  viewings), S6.x (polish). Do not build a screen a later phase owns.
- Before writing Expo/RN code, consult the versioned docs referenced in `AGENTS.md`.
- Checks: `npx tsc --noEmit && npx eslint . && npm test`. `.expo/types/router.d.ts` is generated by `expo start`; start it once after
  adding a route so `router.push` type-checks.
