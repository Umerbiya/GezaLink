# Public-Web Implementation Plan & To-Do

**Goal:** bring `apps/portal/src/app/[locale]/(public)/` to parity with `marketplace-app`
(the source of truth), resolving every defect in [`parity-gaps.md`](./parity-gaps.md).
Companion refs: [`mobile-inventory.md`](./mobile-inventory.md), [`web-inventory.md`](./web-inventory.md).

Mobile is the spec. The **only** permitted divergence is the guest-browsing auth model
(anonymous browse/search/detail/map/company; sign-in gate for write/owned-data actions), plus
the settled decision that **web favorites/saved-searches live in a guest local store** (F1 = WEB_OK).

Each phase below is independently shippable. Checkboxes are the actual to-do list. Every phase
ends with **Acceptance criteria** (mapped to parity-gap IDs) and **Verify** steps.

---

## 0. Ground rules & conventions (read once)

- [ ] All public data access goes through `@Gezalink/api/public/*` server actions returning
  `{ data, error }` / `ServerActionResult<T>`; **never import `@Gezalink/database` from a
  `(public)` component.**
- [ ] Public reads must **never** select `storage_url` (images), `anti_leakage_threshold_etb`, raw
  `is_high_value`, or exact `lat/lng` unless `show_map=true`. Re-audit each new `select` against
  `web-inventory.md §10`.
- [ ] Gate every write/owned-data action through `useGatedAction` (`hooks/use-gated-action.ts`) so the
  affordance stays **visible** to anonymous users and the intent replays post-auth
  (`components/marketplace/auth-modal-host.tsx:66-73`). Hiding the button is a defect.
- [ ] Money: use a single ETB formatter (see W58/R6). Never `Number()` an offer amount destined for a
  write — keep offer amounts as **decimal strings** end-to-end (mobile `types/offer.ts:33`).
- [ ] i18n: new user-facing copy goes through `next-intl` (`en` + `am`); mirror the mobile keys in
  `marketplace-app/src/i18n/messages.ts` where they exist.
- [ ] After any Prisma `select`/schema touch: `pnpm db:generate`, then `pnpm type-check`, `pnpm lint`,
  `pnpm --filter @Gezalink/api test`.
- [ ] Brand primary is `#0E7A57` (`bg-brand`/`text-brand`); no orange/amber/indigo/emerald literals in
  new public UI.

---

## 1. Prerequisites / retrofit debt (do before the phases that need them)

These unblock multiple phases. Several are smaller than the audit implied — the public showings and
notifications data layers **already exist**.

### R1 — Expose call-center config to web  *(blocks W49)*
- [x] Confirm `getCurrentSystemConfig()` (`packages/api/src/system-config-core.ts:20`) returns the
  call-center phone + company WhatsApp/Telegram (fields on `SystemConfiguration`). ✅ All three fields
  (`call_center_phone`, `company_whatsapp`, `company_telegram`) already present on the model.
- [x] Add a thin public server action `getContactChannels()` in `@Gezalink/api/public/contact-attempt.ts`
  that returns `{ callCenterPhone, companyWhatsapp, companyTelegram }` (no PII, cacheable). ✅ DONE.

### R2 — Tenant offer server actions reachable from web  *(blocks W50)*  ✅ DONE (W50)
- [x] **Decided: path A** — call the SECURITY DEFINER RPCs via the session-bound `createClient()`
  (`packages/api/src/auth.ts`), so `auth.uid()` resolves inside each function exactly as on mobile.
  Implemented in W50 (`packages/api/src/public/offers.ts`). `notify-offer` is invoked from the same
  session client (best-effort) so the counterparty still gets a push.
- [ ] ~~Decide the write path. Two options:~~ *(resolved above)*
  - **(A, preferred) Call the existing SECURITY DEFINER RPCs** (`submit_offer`, `respond_offer`,
    `withdraw_offer`, `report_fall_through`, `get_my_offers`, `get_offer_thread`,
    `get_offer_contact`, `get_public_offer_counts` — mobile `services/supabase/offers-repo.ts`) from a
    server action using a **request-scoped Supabase client bound to the tenant session** (so
    `auth.uid()` resolves), mirroring how mobile calls them. Reuse the session cookie the way
    `getServerSession()` (`packages/api/src/auth.ts`) does.
  - **(B, fallback) Reimplement in Prisma** in `@Gezalink/api/public/offers.ts` against the `Offer` /
    `OfferEvent` models (schema `model Offer`, enums `OfferStatus`/`OfferActorRole`/`OccupantType`
    already exist; admin `packages/api/src/offers.ts` shows the read pattern). Must replicate the
    RPC's validation: min 0.5× amount, single-unit auto-decline of other pending offers, turn
    enforcement, counter limit.
- [ ] Whichever path: confirm the `notify-offer` edge function is invokable from web (or replace with
  `dispatchNotification`), so the counterparty still gets notified (parity O10).

### R3 — Widen listing projections  *(blocks W53, W54, W55, G9)*  ✅ DONE (detail W53; search W54)
- [x] **Detail-side (W53):** Extended `getListingDetail` (`packages/api/src/public/listing-detail.ts`)
  `select` + return type to add: `kitchens`, nearby facility names (schools/hospitals/markets),
  `construction_status`, `is_negotiable`, `deal_price`/`deal_expires_at`, `last_renewed_at`, `show_map`
  (last two already present), plus `ownership_verification_status` + `is_demoted` (needed by the W53
  Verified badge / demotion notice). All exist on the `Listing`/`property_metadata` models.
- [x] **Search-side (W54):** Extended `searchListings` `SEARCH_SELECT` + `SearchListingResult`
  (`packages/api/src/public/search.ts`) to add: `is_negotiable`, `deal_price`/`deal_expires_at`,
  `last_renewed_at`, `ownership_verification_status`, `kitchens`, and `city_name` (via the
  `sub_city.city.name` join, for the "subcity, city" line). `status` was already projected — a
  Sold/Rented card badge reuses it (no `property_status` field exists on the model). Image projection
  stays `watermarked_url`-only.
- [x] **Search-side (W54):** Widened `PropertyCardData` (`lib/marketplace-types.ts`) with the new fields
  as **optional**, keeping it the common denominator so the leaner `SimilarListing`/`getListingCardsByIds`
  projections still satisfy it and the card degrades gracefully when they're absent.

### R4 — Shared coordinate-obfuscation helper  *(blocks W48)*  ✅ DONE
- [x] Port the DB view's deterministic 120–250 m jitter (seeded by listing id) from
  `marketplace-app/db/2026-07-09-map-leakage-and-listing-details.sql` into a reusable server-side
  helper `jitterCoord(id, lat, lng)` in `@Gezalink/api` (`packages/api/src/geo-obfuscation.ts`).
  Same md5-seeded bearing/distance so web output matches mobile. Unit-tested
  (`packages/api/src/__tests__/geo-obfuscation.test.ts`): determinism, 120–250 m band, parity anchor.

### R5 — Saved-search alerts (deferred decision)  *(affects W59 only)*  ✅ DECIDED
- [x] **Decision (2026-08-17): web needs alerts.** Web gains server-backed saved searches purely to
  drive **new-match alerts** at parity with mobile (`saved-searches-provider`). The guest local store
  stays for anonymous users and syncs to `SavedSearch` on login (like favorites); once signed in the
  store runs in server mode so saves/deletes hit the DB and the hourly cron can fire alerts. Implemented
  in W59 below.

### R6 — Shared ETB formatter spec  *(blocks W58)*
- [ ] Add `formatEtb`/`formatEtbCompact` to `@Gezalink/core-sdk` matching mobile `lib/format.ts`
  (`45,000 ETB / month`, `30M ETB`, no float/Intl-currency). Web imports it; mobile keeps its own copy
  but to the same spec.

### R7 — Post-decline UX spec  *(blocks the O6 slice of W52)*  ✅ DECIDED (W52)
- [x] **Decision: (a) match mobile — status only.** Mobile is the source of truth and does not implement
  the richer "new offer + similar + view all" flow (O6 is explicitly UNVERIFIED-as-spec in parity-gaps).
  The web thread shows the terminal Declined/Withdrawn/Closed status pill and the timeline entry, with no
  bespoke post-decline surface, keeping the two clients in lockstep. Revisit only if product later
  specifies richer behavior on *both* platforms.

---

## Phase W48 — Anti-leakage location fix  🔴 P0 · do first · no deps  ✅ DONE

**Fixes:** A7, A8, E6, E7. **Files:** `packages/api/src/public/map.ts`,
`packages/api/src/public/listing-detail.ts`, `packages/ui-web/src/web/ListingMap.tsx`,
`apps/portal/src/app/[locale]/(public)/listings/[id]/page.tsx`, `components/marketplace/location-map*.tsx`.
**Depends on:** R4.

- [x] **Map API (`map.ts`)**: add `show_map` to the `select`; for `show_map=false` rows, return
  **jittered** coords via `jitterCoord()` (R4) and a `show_map:false` flag; for `show_map=true` return
  exact. Never return raw exact coords for a protected listing. Keep `take:200`.
- [x] **MapPin type**: add `show_map: boolean` (`packages/api/src/public/map.ts`).
- [x] **`ListingMap.tsx`**: when `show_map=false` render an **`Circle` (400 m radius)** in brand
  `#0E7A57` (stroke/fill like mobile `discovery-map.tsx:88-95`) instead of a `Marker`; exact `Marker`
  only when `show_map=true`. Popup for protected listings shows an "approximate area" note.
- [x] **Recolor markers/pills** to brand `#0E7A57` (dropped orange/amber/indigo; dropped `text-emerald-600`;
  `#12936A` accent for boosted, neutral slate for the Premium badge).
- [x] **Detail API (`listing-detail.ts`)**: replaced the `listing_tier` geo-mask with a
  `show_map` gate: `show_map=true` → exact `lat/lng`; else → `jitterCoord()` result **and** a
  `show_map` flag in `PublicListingDetail`. Added `show_map` to the `select`.
- [x] **Detail page location section** (`listings/[id]/page.tsx`): renders an exact brand marker when
  `show_map=true`, else a 400 m brand area circle (`location-map-view.tsx`); caption switches accordingly.

**Acceptance:** A7/A8/E6 → MATCH; E7 → MATCH. A `show_map=false` listing renders only a jittered
400 m circle on `/map` and detail; a `show_map=true` listing renders an exact brand-green marker.
**Verify:** seed one `show_map=false` + one `show_map=true` listing; load `/map` and both detail pages;
inspect the network payloads — confirm no exact coord for the protected listing reaches the browser.

---

## Phase W49 — Contact model → managed marketplace  🟠 P1 · deps: R1

**Fixes:** C1, C2, C3, C5. **Files:** `components/marketplace/listing-contact.tsx`,
new `packages/api/src/public/contact-attempt.ts`, `listings/[id]/page.tsx`, `contact-card.tsx`.
Replaces the lead-unlock model with mobile's "Talk to GezaLink" model (`listing/[id].tsx:390-546`,
`components/contact-sheet.tsx`).

- [x] New public action `createContactAttempt(listingId, deviceId?)` wrapping the
  `create_contact_attempt` RPC (mobile `services/contact.ts`); returns call-center phone + company
  WhatsApp/Telegram, degrading to `getContactChannels()` (R1) on error. **Records a ContactAttempt,
  not a Lead.** ✅ DONE — replicates the RPC in Prisma (frozen `is_high_value` gate, 10/device/hr +
  5/IP/hr guards, `expires_at = now + contact_attempt_ttl_hours`, `authenticated_prospect_id`).
- [x] Rebuild `ListingContact` as a **two-mode** surface driven by `show_direct_contact` (=`!is_high_value`): ✅ DONE.
  - **High-value (managed):** "Talk to GezaLink" records a `createContactAttempt` then reveals **Call /
    WhatsApp / Telegram** (`tel:`/`wa.me`/`t.me`) + the trust footer + anti-bypass disclosure. (Reveal-
    after-record instead of programmatic `window.open`, to survive the auth modal / popup blockers.)
  - **Below threshold (direct):** surfaces the owner's direct WhatsApp/Call/Telegram immediately (C5 —
    sourced from `owner.phone_number` + new `direct_phone`, not the subcity admin). ✅ DONE in `listing-detail.ts`.
- [x] Gate the managed actions with `useGatedAction`. ✅ DONE.
- [x] "Schedule viewing" as a dedicated managed affordance — ✅ DONE. New
  `components/marketplace/schedule-viewing-sheet.tsx`, wired into `ListingContact` (desktop rail + mobile
  bar) as a gated "Schedule viewing" button (`useGatedAction`, intent-replay). On open it pre-checks
  `getShowingEligibility`: a **direct** (below-threshold) listing self-books via `requestShowing` — creating
  a `ShowingRequest` that surfaces in `/appointments` (W56) — while a **managed** (high-value) listing
  returns `LEAD_REQUIRED`, so the sheet mirrors mobile and routes the tenant to the call center (which books
  the tour). Duplicate/closed listings and submit-time races surface inline terminal states. This finally
  wires the previously-dead `requestShowing`/`getShowingEligibility` actions to a UI.
- [x] Remove/park the `submitLead`-reveal path from the public contact surface (`leads.ts` kept for admin
  use; the tenant contact UI no longer creates Leads). ✅ DONE — `ListingContact` no longer imports `submitLead`.

**Acceptance:** C1/C2/C3/C5 → MATCH; tapping a managed channel creates a ContactAttempt row and dials
the call-center number from SystemConfiguration. **Verify:** as guest, tap "Talk to GezaLink" → auth
modal → after auth the sheet reopens (intent replay) → tap Call → ContactAttempt persisted + dialer
opens.

---

## Phase W50 — Offers backend for web (data layer only)  🟠 P1 · deps: R2

**Fixes (backing):** O1–O5, O7, O9, O10, O8. **Files:** new `packages/api/src/public/offers.ts`
(+ tests). No UI in this phase.

- [x] Implement tenant-facing actions mirroring mobile `offers-repo.ts` — **path A** chosen (call the
  same SECURITY DEFINER RPCs via a session-bound `createClient()` where `auth.uid()` resolves, exact
  behavioral parity, no Prisma re-impl). New `packages/api/src/public/offers.ts` + client-safe
  `offers-core.ts` (types/error-map/validation — a `'use server'` module may only export async fns). ✅
  - [x] `submitOffer(input)` → `submit_offer` (structured params, decimal-string amount) → offerId. ✅
  - [x] `respondToOffer(offerId, 'accept'|'decline'|'counter', counterAmount?)` → `respond_offer`. ✅
  - [x] `withdrawOffer(offerId)`, `reportFallThrough(offerId)`. ✅
  - [x] `getMyOffers(cursor?)` → keyset page (`get_my_offers`, PAGE_SIZE 20). ✅
  - [x] `getOfferThread(offerId)` → `get_offer_thread` (includes `is_high_value`, `viewer_role`, events). ✅
  - [x] `getOfferContact(offerId)` → `get_offer_contact` (direct vs call_center). ✅
  - [x] `getActiveOfferCounts(listingIds)` → `get_public_offer_counts` (returns a plain record). ✅
- [x] Fire counterparty notification after each mutating action — best-effort `notify-offer` edge invoke
  via the session client (in-app row already written by the RPC), mirroring mobile. ✅
- [x] Port the friendly error map (mobile `offers-repo.ts:23-44`) to shared web copy (`offers-core.ts`). ✅
- [x] Preserve **decimal-string** amounts throughout (no float) — parity G2. ✅
- [x] Unit tests (`__tests__/offers-core.test.ts`, 15): friendly-error mapping for every RPC code
  (incl. `counter_limit_reached`/`not_your_turn`/`offer_too_low`), decimal-string money guard,
  `isOfferClosed` terminal-state guard, `offerInputSchema` validation, page-size. ✅
  **Note:** the 0.5×-min / turn / single-unit auto-decline / counter-cap *enforcement* lives in the
  RPC (the tested unit on the DB side); path A delegates to it, so those can't be unit-tested from the
  web layer without a live DB — they're covered by the mobile/DB test surface + friendly-error mapping.

**Acceptance:** actions callable server-side; RPC parity confirmed against mobile (same RPCs, same params). ✅
**Verify:** `pnpm --filter @Gezalink/api test` → 70/70; `pnpm type-check` → clean.

---

## Phase W51 — Send Offer UI + "N negotiating"  🟠 P1 · deps: W50  ✅ DONE

**Fixes:** O1, O2, O8. **Files:** new `components/marketplace/offer-sheet.tsx`, new
`components/marketplace/negotiation-signal.tsx`, wire into `listings/[id]/page.tsx` +
`listing-contact.tsx`; added `is_negotiable` to `PublicListingDetail`.

- [x] Build the offer form to mobile parity (`components/marketplace/offer-sheet.tsx`), **no free-text
  field**: amount (ETB digit string, thousands-formatted, no float), occupants stepper (1–50),
  **move-in window** (earliest + latest date inputs, past dates disabled via `min`), lease duration
  (rent only), occupant-type chips (family/individual/students/company/other), "I have pets" checkbox.
- [x] Client min-offer gate: `amount >= listingPrice * 0.5`, generic "too low" copy (never reveals the
  exact floor); `submit_offer` RPC re-validates server-side (O2).
- [x] Primary **"Send Offer"** CTA for managed (high-value) listings in the contact rail + mobile bar
  (`listing-contact.tsx`, `canOffer = !showDirectContact`); gated with `useGatedAction` (reason "Sign
  in to send an offer") so the sheet reopens post-auth (§4 replay); on submit → `submitOffer` →
  `router.push('/offers/[id]')`. The `/offers/[id]` thread route is now provided by **W52**.
- [x] **"N people negotiating"** signal under the detail title via `getActiveOfferCounts`, negotiable
  listings only, fetched client-side to keep the ISR page static (O8).

**Acceptance:** O1/O2/O8 → MATCH; anonymous "Send Offer" → auth → sheet reopens → submit calls
`submitOffer`. **Verified:** type-check 5/5 clean; `@Gezalink/api` 70/70 (min-offer/decimal-guard/
schema covered by `offers-core.test.ts`). Server 0.5× re-validation is the `submit_offer` RPC's tested
unit (path A). Live below-0.5× / valid-submit smoke deferred to a DB-connected run.

---

## Phase W52 — My Offers list + negotiation thread  🟠 P1 · deps: W50, W51 · R7  ✅ DONE

**Fixes:** O4, O5, O7, O9, O6(per R7). **Files:** new routes
`(public)/offers/page.tsx` (list) + `(public)/offers/[id]/page.tsx` (thread); new
`components/marketplace/my-offers-list.tsx`, `offer-thread.tsx`; `lib/offer-status.ts` (shared status
pills, ported from mobile); `middleware.ts` (+`/offers` cookie gate); `account-nav.tsx` +
`account/page.tsx` (discoverability); `lib/utils.ts` (`timeAgo`, `formatShortDate`).

- [x] **My Offers list** (mobile `offers/index.tsx`): "load more" keyset pagination, row =
  cover/title/amount/status pill/relative time/advisor line; distinct **error** vs **empty** states
  (a failed fetch never reads as "no offers yet"); gated route (middleware `/offers`). Server-seeded
  first page + client `getMyOffers` load-more.
- [x] **Negotiation thread** (mobile `offers/[id].tsx`): header (current vs asking amount, role-aware
  status pill), structured summary (occupants+type, move-in window+lease, pets), **history timeline**
  (O5), sticky action bar (accept/decline/counter with `window.confirm` gates + 0.5× counter gate) (O4).
  Refetches the thread after each action.
- [x] **Post-accept contact routing** (O7): `getOfferContact` → high-value shows "Call your advisor"
  (`createContactAttempt` + call center); below-threshold reveals owner phone. Fall-through + expired
  terminal notices included; either party can report fall-through.
- [x] **Advisor card** during live negotiation for high-value tenants (managed listings only).
- [x] **Post-decline UX** per R7 decision (a) — status-only, matching mobile.
- [x] Add **My Offers** to account nav + `account/page.tsx` cards (fixes part of F4). Thread handles
  both viewer roles (RPC party-scoped), so an owner viewing on web gets the same surface.

**Acceptance:** O4/O5/O7/O9 → MATCH; O6 status-only per R7. **Verified:** type-check 5/5 clean;
`@Gezalink/api` 70/70; eslint clean on new files. Actions delegate to the same `respond_offer` /
`withdraw_offer` / `report_fall_through` RPCs mobile uses (path A) — turn enforcement, 0.5× counter,
auto-decline and terminal guards are the DB-side tested unit. Live offer→counter→accept / offer→decline
walkthrough against a seeded owner deferred to a DB-connected run.

---

## Phase W53 — Listing detail field parity  🟠 P1 · deps: R3  ✅ DONE

**Fixes:** G7, G8, G9 (detail side), plus L10 (status badge on detail). **Files:**
`listings/[id]/page.tsx`, `components/marketplace/listing-contact.tsx` (deal price block), new
`components/marketplace/discount-countdown.tsx`, `lib/discount.ts`, `lib/utils.ts` (`formatFloor`).

- [x] Detail fields from R3: **kitchens** (spec chip + row), **floor** with B/G formatting
  (`formatFloor`, hidden for land), **construction status**, **woreda** (detail row), **negotiable**.
- [x] **Neighborhood** section (schools/hospitals/markets name rows) rendered only when present.
- [x] **"Open to offers"** badge when `is_negotiable`; **Verified** badge from
  `ownership_verification_status === 'verified'`; **demotion notice** when `is_demoted`.
- [x] **Discount pricing** in the price block (`ListingContact` rail + mobile bar): struck original +
  discounted headline + `DiscountCountdown`, gated on `isDiscountActive` (`lib/discount.ts`) — G9. Also
  a `-N%` badge in the title block.
- [x] **Removed** the hardcoded `"Year built"` row. Kept **Price per m²** as a web-only enhancement
  (noted in code — mobile omits it).
- [x] **Freshness label** now driven by **`last_renewed_at`** (G7); `activated_at` no longer exposed to
  tenants on detail.
- [x] **Reserved/Rented** status badge when `status ∈ {rented, sold}` (L10).

**Acceptance:** G7/G8/G9/L10 → MATCH. **Verified:** type-check 5/5 clean; `@Gezalink/api` 70/70; eslint
clean (only pre-existing W49 unused-prop warnings). Visual render walkthrough (deal/basement/rented) is
data-dependent — deferred to a DB-connected run.

---

## Phase W54 — Card + search parity  🟡 P1/P2 · deps: R3  ✅ DONE (L3 carousel deferred — see note)

**Fixes:** L1, L2, L9, L10 (card), L12, G6 (card). **Files:**
`components/marketplace/property-card.tsx`, `packages/api/src/public/search.ts`,
`lib/marketplace-types.ts`, new `listings/error.tsx`.

- [x] **Card badges** to mobile parity: **type** badge (icon + label), **Verified**
  (`ownership_verification_status === 'verified'`), **discount −N%** (read-time `isDiscountActive`),
  **Boosted** (kept "Featured"); purpose badge retained as a web extra since it carries the rent/sale
  signal until W58 adds `/month`. Colors on brand palette (`bg-gold`, `--danger`, `text-brand`) (L1, G6).
- [x] **Card body**: `subcity, city` (via `city_name`; falls back to subcity when absent), **kitchens**
  (CookingPot), **discount price + countdown** (struck original + discounted headline + `DiscountCountdown`);
  furnished kept as an extra (L2, G9).
- [x] **Swipeable image carousel** on the card (mobile *Explore feed* card `property-feed-card.tsx`) —
  **DONE (follow-up).** `SEARCH_SELECT` now projects up to 6 image keys (`image_urls`, cover first;
  `take: 6`) and `SearchListingResult`/`PropertyCardData` carry them (optional — leaner
  `SimilarListing`/`getListingCardsByIds` projections omit them and the card falls back to the single
  cover). New client island `components/marketplace/card-image-carousel.tsx` gives native scroll-snap
  swiping (each slide is a Link → tap navigates, drag scrolls), position dots, and hover arrows on desktop.
  `PropertyCard` renders it when a listing has >1 photo. (L3 → MATCH, P3.)
- [x] **Reserved/status badge** on the card (L10): a Sold/Rented pill shows for `status ∈ {rented, sold}`.
  Inert for the search grid (search filters `status: 'active'`) but correct wherever a closed card is
  rendered, matching the W53 detail badge.
- [x] **Free-text search** broadened to also match **sub_city name + city name + property_type**
  (mobile `services/listings.ts:30-33`). `property_type` is an enum, so it's matched by resolving the query
  against the known type values and filtering `in` (not an ILIKE `contains`) (L12).
- [x] **List states**: `/listings` already streams a route-level **loading skeleton** (`loading.tsx`);
  added an **error boundary** (`listings/error.tsx`) with a retry, matching mobile's explicit error state (L9).

**Acceptance:** L1/L2/L9/L10/L12/G6 → MATCH/closed; L3 → MATCH (swipeable card carousel added in follow-up). **Verify:**
search "Bole" returns subcity matches and "apartment" returns type matches; card shows type+verified+discount;
throw in the server render to see the error state.

---

## Phase W55 — Discounts + Explore-style browse  🟡 P1/P2 · deps: W53 (deal fields), W56 (appointments banner)  ✅ DONE

**Fixes:** E1, E8, E9, and the Discounts surface. **Files:** new
`(public)/discounts/{page,error}.tsx`, `packages/api/src/public/search.ts` (`getDiscountedListings`
+ `getActiveDiscountCount`), `lib/discount.ts` (`splitDiscountSections`), new
`components/marketplace/{type-chips,discounts-banner,next-viewing-banner}.tsx`, `listings/page.tsx`,
`site-header.tsx` + `messages/{en,am}.json` (nav `deals`).

- [x] **Discounts page** (mobile `discounts/index.tsx`, `services/listings.ts:70-104`): two sections
  **Ending soon (<24h)** + **Price drops (>24h)**, demoted excluded, cards with `DiscountCountdown`.
  Server component: `getDiscountedListings` (active/unexpired/non-demoted, soonest-first) →
  `splitDiscountSections` (ending-soon by expiry asc, price-drops by % off desc) → `PropertyGrid` with
  per-section counts + eyebrow header; distinct **empty** state vs an **error boundary** (`error.tsx`).
  `revalidate = 60` so an expired deal never lingers (split re-checks at read time).
- [x] Add a **type-chip row** (`type-chips.tsx`, toggles `property_type` in the URL, syncs with the filter
  sheet) + **Discounts banner** (`discounts-banner.tsx`, shown when `getActiveDiscountCount() > 0`) +
  **Today's Viewing banner** (`next-viewing-banner.tsx`, guest-safe client island fetching
  `getTenantShowings`, next viewing within 24h) to `/listings` (Explore parity E1/E8/E9).
- [x] Add a **Deals** entry point to the header nav + mobile drawer (`site-header.tsx`, `nav.deals` en+am)
  so the browse feed feels like mobile Explore.

**Acceptance:** E1/E8/E9 → MATCH; Discounts page matches mobile sectioning. **Verified:** `pnpm type-check`
clean (5/5); `@Gezalink/api` 70/70. Live seed of both deal horizons + an imminent viewing deferred to a
DB-connected run. List↔map toggle (E4/E5) stays an accepted optional divergence.

---

## Phase W56 — Appointments / showings surface  🟠 P1 · deps: `public/showings.ts`  ✅ DONE

**Fixes:** C4, E8 (data), part of F4. **Files:** `packages/api/src/public/showings.ts`,
new `apps/portal/lib/appointment-status.ts`, `components/marketplace/appointments-list.tsx` +
`appointment-detail-view.tsx`, `(public)/appointments/{page,[id]/page}.tsx`, `lib/utils.ts`
(viewing date/time helpers), `middleware.ts`, `account-nav.tsx`, `account/page.tsx`.

- [x] **Appointments list** at `/appointments` with filter tabs (All/Upcoming/Expired/Completed/Cancelled)
  + per-tab **counts** + per-tab **empty copy** (mobile `appointments/index.tsx`). Full list loaded once
  server-side (a tenant's showings are few); tab filtering is client-side.
- [x] **Appointment detail** `/appointments/[id]` with the 5-stage stepper
  (requested→dispatched→scheduled→confirmed→completed; `in_progress` folds into `confirmed`), status hero
  with date/time, listing summary, **cancel** (`cancelShowing`, gated to `!cancelled/!completed/!expired/
  !in_progress`, `window.confirm`), and **reschedule via call center** (Call/WhatsApp/Telegram from
  `getContactChannels`) shown for expired viewings (mobile `appointments/[id].tsx`). "Expired" is a derived
  client-only state (pending viewing whose scheduled day has passed).
- [x] **Extended `getTenantShowings`** to a typed `TenantShowing[]` (was `any[]` w/ only `listing.title`):
  now returns status, scheduled_at, client/owner_confirmed, created_at + a listing summary
  (title, price, purpose, subcity, city, resolved cover image).
- [x] **Shared status module** `lib/appointment-status.ts` (client-safe) ports the mobile stage config
  (labels/descriptions/tones/icons), stage order + index, coarse-status + expired derivation, and tab
  filter/empty-copy — so the card and detail never drift.
- [x] Added **My viewings** to account nav + `account/page.tsx` (F4) and gated `/appointments` in middleware
  (cookie-presence, matching `/offers`).

**Acceptance:** C4 → MATCH; stepper + cancel + reschedule present. **Verify:** create a showing, walk the
statuses (seed), cancel an upcoming one, and let one expire to see the reschedule channels.

---

## Phase W57 — Notifications center  ✅ DONE · deps: `public/notifications.ts` (already existed)

**Fixes:** F3, part of F4. **Files:** `(public)/notifications/{page,error}.tsx` (top-level like
`/appointments` + `/offers`, matching mobile's `/notifications` route), `notifications-list.tsx`,
`notifications-bell.tsx`, `notification-link.ts`; data-layer `deleteNotification` added to
`packages/api/src/public/notifications.ts` (session-scoped hard delete, mirrors mobile `delete_notification`
RPC). Middleware adds `/notifications` to the cookie-gated tenant surfaces.

- [x] **Notifications list** (`notifications-list.tsx`): unread indicator/tint, mark-all-read,
  delete with a 5s inline **undo** window (commits on timeout *and* on unmount so a mid-window
  navigation doesn't leave a zombie row — same rule as mobile), deep-link open via
  `resolveNotificationHref` (`notification-link.ts`, web mirror of mobile `lib/deep-link.ts`) which
  normalises mobile-only spellings (`/listing/<id>` → `/listings/<id>`) and drops portal-dashboard links.
  List loaded once server-side (`force-dynamic`); mutations optimistic.
- [x] **Unread badge**: header bell (`notifications-bell.tsx`) — a client island that only calls
  `getUnreadCount` once the auth store confirms a signed-in user, so the guest header stays
  network-free; renders nothing for guests, a `var(--danger)` count badge (9+) when unread.
- [x] Web push deferred (WEB_OK) — in-app center only; `registerPushSubscription` left untouched.
- [x] Added **Notifications** to account nav + `account/page.tsx` overview card (F4).

**Acceptance:** F3 → MATCH; F4 account surfaces (offers/appointments/notifications) all present. ✅
**Verify:** type-check 5/5, api tests 70/70. Live trigger of an offer/lead notification (appears →
mark-read → deep-link → delete/undo) deferred to a DB-connected run.

---

## Phase W58 — Money / i18n / design polish  🟡 P2 · deps: R6 · standalone  ✅ DONE (G4 home-scoped — see note)

**Fixes:** G1, G2 (display), G4 (home), G5, E7 (residual), G6 (residual). **Files:**
new `packages/core-sdk/src/format/price.ts` (+ test), `core-sdk` index, `lib/utils.ts`,
`packages/api/src/public/{map,owner-listings}.ts`, `packages/ui-web/src/web/ListingMap.tsx`,
public components (`property-card`, `listing-contact`, `contact-card`, `filter-chips`,
`appointment-detail-view`, detail page, owner/leads pages), `messages/{en,am}.json`, home `page.tsx`.

- [x] **R6 shared formatter** — new `formatEtb`/`formatEtbCompact`/`groupThousands`/`priceUnitForPurpose`
  in `@Gezalink/core-sdk` (`format/price.ts`), mobile-parity (`45,000 ETB / month`, `30M ETB`,
  no-float via string grouping; compact abbreviates for cards/pins). 13 unit tests mirror mobile
  `format.test.ts`. Re-exported from `apps/portal/lib/utils.ts` for the public surfaces. Distinct from
  the admin `formatETB` (`format/money.ts`, `ETB 45,000`) which is unchanged.
- [x] **Public money migration (G1/G2)** — cards + map pins → `formatEtbCompact` (unit from `purpose`);
  detail contact rail/bar, listing detail meta, appointment, owner listings → `formatEtb` with the
  `/ month` suffix for rentals; filter-chips + leads → full `formatEtb` (no unit). Added `purpose` to
  the `MapPin` projection (map pins now show `129.5K ETB/mo`) and to `getOwnerListings`. Offer
  paths already keep **decimal-string** amounts (`groupThousands` in `offer-status.ts`/`offer-sheet`),
  so G2 (no-float writes) holds.
- [x] **Brand-token sweep (G5)** — owner "Featured" badge `bg-amber-500` → `bg-gold`; map markers/circles/
  price already brand `#0E7A57`/`#12936A` (W48). No raw orange/amber/indigo/emerald classes remain in
  `components/marketplace` or `(public)/*`.
- [x] **i18n (G4) — home page** — STATS labels, STEPS titles/bodies, testimonials heading, and the inline
  "Every listing Karta-verified" now come from `en`+`am` catalogs (placeholder testimonial quotes/names
  left as flagged sample data).
- [x] **i18n (G4) — detail / account / favorites (follow-up)** — the remaining public copy is now `en`+`am`:
  the **listing detail** page (breadcrumb, badges, spec chips, `Property details` rows + values, construction/
  posted labels via ICU plurals, Karta strip, Neighborhood, Location captions, Similar), **`ListingContact`**
  (price purpose, Talk-to-GezaLink / channels / schedule / notes / gated sign-in reasons), **`AmenitiesGrid`**,
  the **card** (`property-card` badges/type/discount/furnished — new `card` namespace), and the **account**
  surfaces (overview cards, `AccountNav`, favorites, leads, profile page + `ProfileForm`). New message
  sections: `listingDetail` (extended), `listingContact`, `amenities`, `card`, `account` (extended),
  `profileForm`. The public site is now `am`-complete. (G4 → MATCH.)
- [x] **(Optional) Design-token diff** (`globals.css` `.marketplace` vs mobile `theme/tokens.ts` +
  `tailwind.config.js`) — **run.** Every semantic color token matches mobile in light + dark. One
  divergence fixed: Telegram brand color `#229ED9` → `#0088CC` (mobile token parity) in `listing-contact.tsx`
  + `contact-card.tsx`. `success`/`success-bg` tokens are absent on web but **unused** in the public UI
  (no green literals) so were left unadded; WA/TG literal-vs-token and a ~2px card-radius delta are accepted
  differences. Full writeup: [`design-token-audit.md`](./design-token-audit.md).

- [x] **i18n (G4) — full public sweep (2026-08-30, third follow-up)** — everything the earlier passes
  left in English is now `en`+`am`: the **offers** spine (sheet, My Offers, negotiation thread,
  status pills, "N negotiating"), **appointments** (list, filter tabs, stage stepper, detail),
  **notifications** (list + header bell), the **schedule-viewing** sheet, the **discounts** page, the
  **browse chrome** (filter sheet, sort menu, search bar, filter/type chips, banners, gallery,
  save-search, share, report, favourite, newsletter, mobile nav, sign-out, clear-guest-data),
  **saved searches**, the **owner** page, the four **error boundaries** + listing not-found, and
  **about / FAQ / contact**. 691 keys, en/am key sets identical. New namespaces: `offers`,
  `appointments`, `notificationsCenter`, `scheduleViewing`, `discounts`, `common`, `savedSearches`;
  `listings`, `owner`, `company`, `errors`, `footer` extended.
  - `lib/offer-status.ts` and `lib/appointment-status.ts` now carry **no copy** — they return message
    *keys* (`StatusPill.labelKey`, `StageConfig.key`), so the pills/stages translate with the UI and
    the compiler enumerates every consumer.
  - `filter-sheet` / `filter-chips` / `type-chips` were each carrying a private English label map for
    property types and amenities; all three now read the existing `card.type*` / `amenities.*` keys —
    three duplicated maps deleted, not translated.
  - Deleted `components/marketplace/contact-card.tsx`: dead since W49 replaced it with
    `ListingContact` (nothing imported it), so it was removed rather than translated.
  - **Not translated, on purpose:** `company/terms` + `company/privacy` bodies (legally operative
    text — needs a reviewed translation, not this pass), notification row `title`/`body` (written
    server-side in English; needs templating), and the home testimonial placeholders.
  - **Known consequence of the `ብር` decision:** `formatEtb` keeps a literal `ETB` in every locale
    (mobile G1 spec), so `/am` shows `129.5K ETB/mo` on a card and `45,000 ብር` in the offer thread.
    Recorded in `parity-gaps.md` G1 as the open follow-up.

**Acceptance:** G1 → MATCH; G5 → MATCH; G4 → MATCH (home + detail/account/favorites + full public sweep).
**Verified:** `pnpm type-check` clean (5/5); `@Gezalink/core-sdk` 21/21 (13 new); `@Gezalink/api` 70/70.
**Verify:** a rent listing card shows `129.5K ETB/mo`, its detail rail shows `… ETB / month`; switch
locale to `am` and confirm the detail, account, favorites and card surfaces show no English.

---

## Phase W59 — Saved-search alerts  🟢 P2 · deps: R5 decision  ✅ DONE

R5 decided **web needs alerts**, so this landed the full server-backed path:

- [x] **Server-backed saved searches** (`packages/api/src/public/saved-searches.ts`):
  `listSavedSearches` / `createSavedSearch` / `deleteSavedSearch` (owner-scoped) + `syncGuestSavedSearches`
  (idempotent login bulk-merge, dedup by name).
- [x] **Guest→server continuity** (`stores/saved-searches.ts`, `lib/sync/orchestrator.ts`): the guest
  local store stays for anonymous users; on login the sync merges drafts, then the store flips to
  **server mode** (`setServerSearches`) — from then on saves/deletes hit the DB and don't touch
  localStorage, mirroring the favorites overlay pattern. Re-visits re-hydrate from `listSavedSearches`.
- [x] **New-match alert cron** (`packages/api/src/cron/notify-saved-searches.ts`, route
  `api/cron/notify-saved-searches`, hourly `30 * * * *` in both `wrangler.jsonc` and `cron-entry.ts`):
  for each search, counts listings matching its filters (`buildWhere`) activated since
  `last_notified_at ?? created_at`, writes a `saved_search_alert` `InAppNotification` (deep-link
  `/saved-searches`), fires a best-effort push, advances `last_notified_at`. Honours a `notify: false`
  opt-out folded into filters (mobile parity). Uses a direct `listing.count` (not paged
  `searchListings`) so a new non-boosted match can't be pushed off page 1.
- [x] **Surfaced** in the notifications center (W57): bell/list resolve the `/saved-searches` deep-link
  via the known-route allowlist.

**Acceptance:** F2 → MATCH. **Verify:** signed in, save a search; seed a listing that matches and activate
it; run the cron; confirm the in-app notification appears in the notifications center and deep-links to
`/saved-searches`.

---

## Dependency graph & suggested order

```
R1 ─► W49 ─► W50 ─► W51 ─► W52
R2 ─► W50
R3 ─► W53, W54, (W55 deal fields)
R4 ─► W48
R6 ─► W58
R7 ─► W52 (post-decline slice)

Order:
  1. W48            (P0 security — ships alone)
  2. R1,R2,R3,R4,R6 (retrofit; parallelizable)
  3. W49            (contact model)
  4. W50 ─► W51 ─► W52   (offers spine)
  5. W54, W58            (cheap parity wins; interleave early)
  6. W53                 (detail parity)
  7. W56, W57            (appointments, notifications — data layer ready)
  8. W55                 (discounts + explore; needs W53+W56)
  9. W59                 (conditional)
```

**Do W48 first** (P0 location leak). W54 + W58 are low-risk and can land alongside the offers spine to
show visible parity progress early.

---

## Definition of done — parity-gap coverage map

| Phase | Closes parity IDs |
|---|---|
| W48 | A7, A8, E6, E7 |
| W49 | C1, C2, C3, C5 |
| W50 | O3, O10 (backing), G2 |
| W51 | O1, O2, O8 |
| W52 | O4, O5, O7, O9, O6(R7), F4(offers) |
| W53 | G7, G8, G9(detail), L10(detail) |
| W54 | L1, L2, L3, L9, L12, G6(card), L10(card) |
| W55 | E1, E8, E9 |
| W56 | C4, F4(appointments) |
| W57 | F3, F4(notifications) |
| W58 | G1, G4, G5 |
| W59 | F2 (conditional) |
| already OK / WEB_OK | A1–A6, A9, E2, E3, L5, L6, L8, L11, M1–M3, G3, F1 |
| accepted platform diffs (no action) | L4 (superset filters), L7 (sort), M4/M5 (poster/aspect), E4/E5 (map recenter/sync — optional in W55), F5 (verify locale switch) |

Everything in the comparison matrix is assigned to a phase, an "already OK" bucket, or an accepted
platform difference. When a phase lands, flip its rows to MATCH in `parity-gaps.md`.
</content>
