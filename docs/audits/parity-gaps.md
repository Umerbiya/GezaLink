# Parity Gaps — Web `(public)` vs Mobile `marketplace-app` (source of truth)

Companion docs: [`mobile-inventory.md`](./mobile-inventory.md), [`web-inventory.md`](./web-inventory.md).
Every row cites `file:line` on both sides. Mobile is the spec; the guest-browsing auth
model is the **one** permitted divergence.

---

## Executive summary

**Recommendation: REBUILD the public offer/contact/negotiation surface against the mobile
app; PATCH everything else.** The web app is on an *older product model* (lead-unlock "State C"
+ tier-based masking) that predates the mobile app's managed-marketplace model (offers +
call-center ContactAttempt + `show_map` anti-leakage). Browsing/search/detail/media scaffolding
is salvageable and mostly correct, but the two highest-value public flows — **Offers/negotiation
(entirely absent)** and **anti-leakage map behavior (actively leaking exact coordinates)** — are
not patch-shaped; they need to be built to the mobile spec. Roughly **the entire Offers domain
(~10 features) is MISSING**, plus **2 confirmed P0 location-leak defects**, plus **My Appointments,
Notifications, Discounts surfaces MISSING**, plus numerous P1/P2 detail/card/format divergences.

### Counts (64 rows)

By verdict: **MISSING 18 · PARTIAL 15 · MATCH 15 · INCORRECT 9 · DIVERGENT 4 · WEB_OK 3**.

By severity (defect rows only): **P0 = 3 · P1 = 19 · P2 = 20 · P3 = 4** (the remaining 18 rows are
MATCH/WEB_OK). The 3 P0 rows are 2 underlying defects: the map coordinate leak (A7/E6 are the same
issue) and the detail tier-masking leak (A8).

### Top 10 gaps (ranked)

1. **P0 — Map leaks exact coordinates of leakage-protected listings.** `getListingsInBounds`
   returns raw `lat/lng`; `ListingMap` draws exact markers, no `show_map` check, no jitter, no
   area circle. (`packages/api/src/public/map.ts:41-72`, `packages/ui-web/src/web/ListingMap.tsx:159-162`)
2. **P0 — Detail geo-masking uses `listing_tier`, not `show_map`, and never jitters.** Free-tier
   `show_map=false` listings expose their exact pin. (`packages/api/src/public/listing-detail.ts:216-219`)
3. **P1/P0-flow — Entire Offers flow MISSING** (Send Offer, amount/occupants/move-in/lease/pets,
   min-offer rule, accept/decline/counter, history, post-accept contact routing). No web surface.
   (mobile `components/offer-sheet.tsx`, `offers/[id].tsx`, `services/supabase/offers-repo.ts`)
4. **P1 — "My Offers" surface MISSING** (list + negotiation thread). (mobile `offers/index.tsx`)
5. **P1 — Contact is the wrong model.** Web = lead-unlock + subcity-admin WhatsApp reveal; mobile =
   "Talk to GezaLink" call-center + ContactAttempt + company channels + trust footer.
   (`components/marketplace/listing-contact.tsx` vs mobile `listing/[id].tsx:390-508`)
6. **P1 — No ContactAttempt created on contact/schedule tap.** Web `submitLead` creates a Lead;
   mobile records a ContactAttempt and dials the call center. (`packages/api/src/public/leads.ts` vs
   mobile `services/contact.ts`)
7. ~~**P1 — My Appointments / showings surface MISSING**~~ ✅ RESOLVED (W56): `/appointments` list + stages + cancel + reschedule. (mobile `appointments/*`)
8. ~~**P1 — Notifications surface MISSING.**~~ ✅ RESOLVED (W57): `/notifications` center — list, mark-read on open + deep-link, mark-all-read, delete-with-undo; header bell + unread badge. (mobile `notifications.tsx`)
9. ~~**P1 — Discounts / price-drop surface MISSING**, and discount pricing absent from cards/detail.~~
   ✅ RESOLVED — discount pricing on cards/detail (W53/W54); `/discounts` page (Ending soon / Price drops)
   + Explore discounts banner (W55). (mobile `discounts/index.tsx`, `services/listings.ts:70-104`)
10. **P1 — Listing detail drops mobile fields**: kitchens, floor B/G formatting, construction status,
    neighborhood (schools/hospitals/markets), negotiable/"open to offers", live "N negotiating",
    demotion notice; and adds a hardcoded "Year built: Not specified". (`listings/[id]/page.tsx:107-125`)

---

## Comparison matrix

| ID | Feature / screen | Mobile behavior (file:line) | Web state (file:line or MISSING) | Verdict | Sev | Notes |
|---|---|---|---|---|---|---|
| **AUTH & SECURITY** |
| A1 | Anonymous can browse/search/detail/map | whole app gated (`_layout.tsx:92-120`) but that is the platform diff | public: middleware i18n-only for `/`,`/listings`,`/listings/[id]`,`/map` (`middleware.ts:259-260`) | WEB_OK | — | Permitted divergence, correctly implemented |
| A2 | Gated action prompts sign-in (modal, replays intent) | native auth stack | `useGatedAction`→`AuthModalHost`, `runPending()` replays (`hooks/use-gated-action.ts`, `auth-modal-host.tsx`); an **expired** session mid-action re-opens the modal and replays too (`hooks/use-session-recovery.ts`, `public/session-errors.ts`) | MATCH | — | Return-to-intent works; modal not redirect. Session-drift recovery added by auth-plan Phase 6 |
| A3 | No blanket guard on public routes | n/a | `/account`,`/owner` cookie-gated only (`middleware.ts:244-257`) | MATCH | — | ✔ |
| A4 | `storage_url` (images) never to browser | view exposes public urls only | only `watermarked_url` selected (`listing-detail.ts:143-147`,`search.ts:86-91`) | MATCH | — | ✔ |
| A5 | `anti_leakage_threshold_etb` never to browser | `40000` client const (`app-config.ts:11`) | never selected in public api | MATCH | — | ✔ (web has no threshold constant client-side) |
| A6 | `is_high_value` from frozen column | read from RPC row (`offers-repo.ts:257`) | `listing.is_high_value` server-only → `show_direct_contact` (`listing-detail.ts:109,183`) | MATCH | — | ✔ |
| A7 | Exact coords gated by `show_map`; jitter 120–250 m when false | DB view jitters (`db/2026-07-09-map-leakage…sql`), client draws 400 m circle (`discovery-map.tsx:82-95`) | jitters `show_map=false` via shared `jitterCoord()`, circle only; exact marker when true (`map.ts`,`geo-obfuscation.ts`,`ListingMap.tsx`) | MATCH | — | **W48 fixed** — exact coord never leaves server when protected |
| A8 | Detail map obfuscation by `show_map` | `exact={showMap===true}` else approx caption (`listing/[id].tsx:690-704`) | gated on `show_map`: exact→marker, else `jitterCoord()`+circle (`listing-detail.ts`,`location-map-view.tsx`) | MATCH | — | **W48 fixed** — no longer masks by tier |
| A9 | No service-role/privileged client on public route | n/a | Prisma reads; guest path lookup-free (`middleware.ts:242-243`) | MATCH | — | ✔ |
| **LISTINGS: SEARCH / CARDS / FILTERS / SORT** |
| L1 | Card: type badge + discount% + boosted + verified | `property-card.tsx:106-133` | type + discount −N% + Featured(boosted) + Verified + purpose(web extra) (`property-card.tsx`, W54) | MATCH | — | W54: badge set + brand vocabulary aligned |
| L2 | Card body: price(+discount+countdown), title, `subcity, city`, beds/baths/**kitchens**/area | `property-card.tsx:156-193` | struck+discount price+countdown, title, `subcity, city`, beds/baths/kitchens/area/furnished (`property-card.tsx`, W54) | MATCH | — | W54: +city+kitchens+discount; furnished kept as extra |
| L3 | Feed card = swipeable image carousel | `property-feed-card.tsx:82` (`ImageCarousel`) | swipeable scroll-snap carousel w/ dots + hover arrows (`card-image-carousel.tsx`, `property-card.tsx`); `searchListings` projects up to 6 image keys (`image_urls`) | MATCH | P3 | W58 follow-up: cards with >1 photo swipe; single-cover projections degrade gracefully |
| L4 | Filter set: purpose, price, area, minBeds, minBaths, subcity, type, text | `filters-sheet.tsx:174-239`,`services/listings.ts:18-35` | superset: +6 amenity bools, +is_furnished, +tier (`search.ts:19-41`,`search-params.ts`) | DIVERGENT | P3 | web has MORE filters; both cover mobile’s |
| L5 | Bedrooms chips 1+/2+/3+/4+; baths 1+/2+/3+ | `filters-sheet.tsx:212-228` | bedrooms(4=4+), bathrooms(3=3+) (`search.ts:184-192`) | MATCH | — | equivalent |
| L6 | Price/area default = null (no bound) | track-end = undefined (`filters-sheet.tsx:131-135`) | absent param = undefined (`search-params.ts:62-67`) | MATCH | — | ✔ neither defaults to 0 |
| L7 | **No sort control** (fixed demoted-last/boosted/created) | `listings-repo.ts:201-207` | `SortMenu`: newest/price_asc/price_desc/relevance (`search.ts:16,223-238`) | DIVERGENT | P2 | web adds sort; default order matches mobile’s newest |
| L8 | Cursor pagination | offers keyset; listings load-all in memory (`listings-repo.ts:201`) | id-cursor keyset, PAGE_SIZE 24 (`search.ts:276-289,351`) | WEB_OK | — | web cursor is *better*; brief-required ✔ |
| L9 | Empty / loading / error / no-results states | skeletons + empty (`(tabs)/index.tsx:450-463`) | no-results + route `loading.tsx` skeleton + `error.tsx` boundary w/ retry (`listings/{loading,error}.tsx`, W54) | MATCH | — | W54: added error state; loading skeleton already streamed |
| L10 | Reserved/status vocabulary (rented/sold still shown) | detail accepts `active/rented/sold` server-side | detail (W53) + card (W54) render a Sold/Rented badge when `status ∈ {rented,sold}` | MATCH | — | card badge inert in search grid (active-only) but correct for closed cards |
| L11 | Similar listings module on detail | `listing/[id].tsx:742-763` | `getSimilarListings`+`PropertyGrid` (`listings/[id]/page.tsx:326-333`) | MATCH | — | ✔ same type+purpose+subcity, take 6 |
| L12 | Search free-text over title+subcity+city+type | `services/listings.ts:30-33` | ILIKE title+description+subcity+city, plus enum `in` type match (`search.ts`, W54) | MATCH | — | W54: added subcity/city/type; also keeps description |
| **EXPLORE / MAP** |
| E1 | Explore = functional feed w/ type chips, banners, list↔map toggle | `(tabs)/index.tsx` | `/listings` browse feed: quick **type-chip row** + **discounts banner** + **today's-viewing banner** (`type-chips.tsx`, `discounts-banner.tsx`, `next-viewing-banner.tsx`, W55) | MATCH | — | W55: chips+banners on the feed; list↔map toggle stays an accepted optional divergence (E4/E5) |
| E2 | Manual city change | **none** (static location pill `discovery.location`) | **none** (subcity is a filter param) | MATCH | — | neither has a city picker; brief item N/A |
| E3 | Default city = closest registered (Addis) | map center Addis then fitBounds (`discovery-map.tsx:33,100`) | map center Addis `[9.0227,38.7469]` (`ListingMap.tsx:129`) | MATCH | — | ✔ |
| E4 | Map centers on selected city | fitBounds to pins (`discovery-map.tsx:100-102`) | fixed Addis center; no fitBounds to results (`ListingMap.tsx:129`) | PARTIAL | P2 | web doesn’t recenter to result set |
| E5 | Map↔list sync (bounds→feed) | `onBoundsChange`→`listingsInBounds` (`(tabs)/index.tsx:171-174`) | map refetches pins by bounds, but **no synced list panel** (`map-view.tsx:29-42`) | PARTIAL | P2 | web map has no list beside it |
| E6 | Anti-leakage area circle on map | 400 m circle when `showMap=false` (`discovery-map.tsx:88-95`) | 400 m brand `Circle` for `show_map=false`, marker only when true (`ListingMap.tsx`) | MATCH | — | **W48 fixed** — see A7 |
| E7 | Map pin brand color `#0E7A57` | brand green pills (`discovery-map.tsx:51-58`) | brand `#0E7A57` markers/circles/price, `#12936A` boosted (`ListingMap.tsx`) | MATCH | — | **W48 fixed** — on-brand palette |
| E8 | Today’s Viewing banner (Explore) | `(tabs)/index.tsx:365-389` | next viewing within 24h on `/listings` via client island (`next-viewing-banner.tsx`, W55) | MATCH | — | W55: guest-safe client fetch of `getTenantShowings`; links to the viewing |
| E9 | Discounts banner (Explore) | `(tabs)/index.tsx:392-420` | active-deal banner on `/listings` → `/discounts` (`discounts-banner.tsx` + `getActiveDiscountCount`, W55) | MATCH | — | W55: shown when ≥1 active price drop |
| **MEDIA** |
| M1 | Video first in same gallery | `listing-gallery.tsx:61-64` | `video ? [video] : []` first (`listing-gallery.tsx:31-34`) | MATCH | — | ✔ |
| M2 | Tap-to-play, no autoplay hero | player null until tap (`listing-gallery.tsx:70-73`) | `<video preload="none" controls>` no autoplay (hero) (`listing-gallery.tsx:93-102`) | MATCH | — | ✔ (lightbox autoplays, acceptable) |
| M3 | One video max | single `video` field | single `video` prop (`listing-gallery.tsx:29`) | MATCH | — | ✔ |
| M4 | Poster frame = uploaded poster | `posterUrlFor(video)` (`listing-gallery.tsx:59`) | poster = first image (`listing-gallery.tsx:32`) | PARTIAL | P3 | different poster source |
| M5 | Card image fallbacks/aspect | feed carousel h200; detail h320 | card aspect 4/3; detail 16/10 (`property-card.tsx:44`,`listing-gallery.tsx:91`) | PARTIAL | P2 | aspect ratios differ; acceptable but note |
| **OFFERS** |
| O1 | Send Offer form (amount/occupants/move-in window/lease/occupant-type/pets, no free text) | `offer-sheet.tsx:255-411` | `components/marketplace/offer-sheet.tsx` (W51) | MATCH | P1 | W51 — parity form, no free text |
| O2 | Min-offer validation (0.5× rule, generic copy) | `offer-sheet.tsx:29,205-206` | `offer-sheet.tsx` (client gate) + `submit_offer` RPC | MATCH | P1 | W51 — client 0.5× gate + server re-validates |
| O3 | Offer writes via SECURITY DEFINER RPCs | `submit/respond/withdraw/report_fall_through` (`offers-repo.ts:58-108`) | `packages/api/src/public/offers.ts` (path A, W50) | MATCH | P1 | W50 actions; submit wired W51, respond/withdraw/report/fall-through wired in W52 thread |
| O4 | Accept / decline / counter | `offers/[id].tsx:390-431` | `components/marketplace/offer-thread.tsx` (W52) | MATCH | P1 | W52 — sticky action bar, confirms, 0.5× counter gate |
| O5 | Negotiation history timeline | `offers/[id].tsx:344-356` | `offer-thread.tsx` timeline (W52) | MATCH | P1 | W52 — ported `eventLine` |
| O6 | Post-decline UX (new offer + similar + view all) | **not implemented on mobile either** (`offers/[id].tsx`) | status-only (matches mobile) | MATCH | P2 | R7 decision (a) — status-only; O6 richer flow unbuilt on both clients by design |
| O7 | Post-accept contact routing (high-value→call center; else reveal phone) | `get_offer_contact` (`offers-repo.ts:283-290`,`offers/[id].tsx:263-296`) | `offer-thread.tsx` accepted card (W52) | MATCH | P1 | W52 — call-center (ContactAttempt) vs direct phone |
| O8 | "N people negotiating" live signal | `deals-repo.ts`, `listing/[id].tsx:605-612` | `components/marketplace/negotiation-signal.tsx` (W51) | MATCH | P2 | W51 — negotiable-only, client fetch |
| O9 | My Offers list (cursor, statuses, advisor) | `offers/index.tsx` | `(public)/offers/page.tsx` + `my-offers-list.tsx` (W52) | MATCH | P1 | W52 — keyset load-more, error vs empty states |
| O10 | Offer/counter notifications to counterparty | `notify-offer` edge fn (`offers-repo.ts:46-53`) | `offers.ts` `notifyOffer` fires on every mutating action (W50) | MATCH | P1 | W50 — best-effort push; in-app row written by RPC |
| **CONTACT / SHOWINGS** |
| C1 | "Talk to GezaLink" call-center channels (call/WA/TG/schedule) + trust footer + disclosure | `listing/[id].tsx:471-508`,`contact-sheet.tsx` | managed two-mode `ListingContact` reveals call-center/company channels + trust footer + disclosure; **Schedule viewing** affordance (`schedule-viewing-sheet.tsx`) now present too | MATCH | P1 | W49 fixed; schedule channel wired (direct→`requestShowing`, managed→call center) |
| C2 | ContactAttempt auto-created on tap | `services/contact.ts:39-61` | `createContactAttempt` records a **ContactAttempt** (`contact-attempt.ts`) | MATCH | P1 | W49 fixed |
| C3 | Call-center dial (`tel:`) from SystemConfiguration | `listing/[id].tsx:390-405` | managed sheet reveals `tel:` from `getContactChannels()`/SystemConfiguration | MATCH | P1 | W49 fixed |
| C4 | Appointment/showing surfaces (list + stages + reschedule) | `appointments/*` | `/appointments` list (filter tabs+counts) + `/appointments/[id]` (5-stage stepper, cancel, call-center reschedule) (`appointments-list.tsx`, `appointment-detail-view.tsx`, W56) | MATCH | — | W56: `getTenantShowings` widened; shared `lib/appointment-status.ts` |
| C5 | Below-threshold direct contact (owner channels) | direct WA/Call/TG (`listing/[id].tsx:512-546`) | `show_direct_contact` reveals **owner** WA/Call/TG via `owner.phone_number` + `direct_phone` (`listing-detail.ts`) | MATCH | P1 | W49 fixed |
| **FAVORITES / SAVED SEARCHES / NOTIFICATIONS / ACCOUNT** |
| F1 | Favorites gated + server source of truth | `favorites-provider.tsx:129` (`if(!user)return`) | **guest local store**, syncs to profile on login via `runGuestSync` (`favorites/page.tsx`, `stores/favorites`, `auth-modal-host.tsx:68`) | WEB_OK | — | **Confirmed intentional** by product: web keeps favorites in a local store for anonymous users; no gating required |
| F2 | Saved searches server-backed + notify/new-match alerts | `saved-searches-provider`, `types/search.ts:19-26` | **W59**: guest local store syncs to `SavedSearch` on login, then store runs in server mode (saves/deletes hit the DB); hourly cron writes `saved_search_alert` in-app notifications for new matches (`public/saved-searches.ts`, `stores/saved-searches.ts`, `cron/notify-saved-searches.ts`) | MATCH | P2 | R5 decided web needs alerts; new-match alerts now fire, surfaced in the notifications center (web push still deferred, WEB_OK) |
| F3 | Notifications center (list/read/push/undo-delete) | `notifications.tsx` | **W57**: `/notifications` route + list island — mark-read on open (known-route deep-link allowlist), mark-all-read, delete with 5s undo; header bell + unread badge (`notifications-list.tsx`, `notifications-bell.tsx`, `notification-link.ts`) | MATCH | P1 | in-app + undo delete; web push deferred (WEB_OK) |
| F4 | My appointments / offers / discounts in account | account menu (`(tabs)/account.tsx:129-194`) | account nav + overview surface My offers (W52) + **My viewings** (W56) + **Notifications** (W57) (`account-nav.tsx`, `account/page.tsx`) | MATCH | P1 | offers, appointments, notifications all present |
| F5 | Language en/am + theme switch | `(tabs)/account.tsx:241-299` | locale-switcher present; theme via portal | PARTIAL | P3 | verify locale switch in public header |
| **MONEY / I18N / DESIGN** |
| G1 | ETB format `45,000 ETB / month`, compact `30M ETB`, no float | `lib/format.ts:7-56` | shared `formatEtb`/`formatEtbCompact` (`core-sdk/format/price.ts`, W58): `45,000 ETB / month` on detail/owner, `30M ETB`/`129.5K ETB/mo` compact on cards/pins, string-grouped (no float) | MATCH | — | **W58** — symbol order + `/month` + compact all aligned; admin `formatETB` unchanged. **Known split (2026-08-30, product decision):** `formatEtb` keeps a literal `ETB` in every locale (mobile spec), while the `am` offer/appointment copy says `ብር` — so `/am` shows `129.5K ETB/mo` on a card and `45,000 ብር` in the offer thread. Making `formatEtb` locale-aware is the open follow-up |
| G2 | Offer amounts kept as decimal strings (no float) | `offer-sheet.tsx:204`,`types/offer.ts:33` | N/A (no offers) | MISSING | P1 | must preserve when building offers |
| G3 | Locales en + am, English fallback | `i18n/messages.ts:1-8` | en + am via next-intl (`routing`) | MATCH | — | ✔ both support en/am |
| G4 | Hardcoded strings exist on mobile too | offer sheet etc. | home (W58) **plus** detail page, `ListingContact`, `AmenitiesGrid`, cards, account/favorites/leads/profile (W58 follow-up), **and the auth modal + its error copy** (auth-plan Phase 7) now `en`+`am` | MATCH | P2 | **Full sweep done (2026-08-30):** offers (sheet/list/thread/status pills), appointments (list/detail/stages), notifications, schedule-viewing, discounts, **plus** the browse chrome (filters/sort/search/chips/banners/gallery), saved-searches, owner, error boundaries, about/faq/contact. 691 keys, en/am identical. New namespaces `offers`/`appointments`/`notificationsCenter`/`scheduleViewing`/`discounts`/`common`/`savedSearches`; `listings`/`owner`/`company`/`errors`/`footer` extended. Filters/chips/type-chips now reuse the existing `card.type*` + `amenities.*` keys instead of three private English label maps. **Deliberate exclusions:** `company/terms` + `company/privacy` legal prose (needs a reviewed legal translation, not MT), notification row `title`/`body` (server-written English — needs templating), home testimonial placeholders |
| G5 | Brand `#0E7A57` consistent | tokens `#0E7A57`/`#12936A` (`theme/tokens.ts:47-66`) | `bg-brand` in home/detail/cards ✔; map markers/circles brand (W48); owner Featured badge `bg-gold` (W58) | MATCH | — | **W58** — no raw orange/amber/indigo/emerald left in public UI |
| G6 | Badge/tag vocabulary (Boosted/Verified/Open to offers/-N%) | `property-card.tsx`, `listing/[id].tsx:560-590` | card+detail: type/Verified/−N%/Featured/Open-to-offers on brand palette (W53 detail, W54 card) | MATCH | — | mobile card carries no "Open to offers" pill either; residual token sweep done in W58 |
| G7 | Freshness label from `last_renewed_at`, hide created/activated | `listing/[id].tsx:306-312`,`property.ts:77-83` | "Posted N days ago" from `last_renewed_at` (`listings/[id]/page.tsx`, W53) | MATCH | P2 | W53 (detail) — activation age no longer exposed; card side in W54 |
| G8 | Detail details grid parity (floor B/G, construction, woreda, negotiable, kitchens, neighborhood) | `listing/[id].tsx:332-374,678-687` | kitchens/floor B-G/construction/woreda/negotiable rows + Neighborhood section (`listings/[id]/page.tsx`, W53) | MATCH | P1 | W53 — "Year built" removed; Price/m² kept as web-only |
| G9 | Discount pricing on cards/detail (struck + countdown) | `property-card.tsx:157-166`,`listing/[id].tsx:592-604` | detail price block: struck + discounted + `DiscountCountdown` + `-N%` badge (W53) | PARTIAL | P1 | W53 covers **detail**; card side (`property-card`) lands in W54 |

---

## Phase 3 — targeted checks (one line each)

**Auth model**
- ✔ Anonymous reaches `/`, `/listings`, `/listings/[id]`, `/map`, `/company/*` — middleware i18n-only (`middleware.ts:259-260`).
- ✔ Gated actions prompt via modal (Contact, Request showing, Save); Offers (W52), Appointments (W56) and Notifications (W57) now have visible affordances — account nav/overview cards + a header notifications bell (`site-header.tsx`, `account/page.tsx`, `account-nav.tsx`, `notifications-bell.tsx`).
- ✔ Return-to-intent works — `runPending()` replays the captured closure (`auth-modal-host.tsx`), including after a **mid-action session expiry** (`use-session-recovery.ts` detects `UNAUTHENTICATED` and replays post-re-auth).
- ✔ No middleware blanket-guards a public route (`middleware.ts:244-260`).

**Security invariants**
- ✔ `storage_url` (images) never reaches browser — only `watermarked_url` selected (`listing-detail.ts:143-147`).
- ✔ `anti_leakage_threshold_etb` never selected in public api.
- ✔ `is_high_value` read from frozen column server-side, not recomputed (`listing-detail.ts:109,183`).
- ✔ No service-role/privileged client in public routes (Prisma reads; guest path lookup-free).
- ✖ **Exact coordinates leak** — map returns raw lat/lng (`map.ts:41-72`); detail masks by tier not `show_map` (`listing-detail.ts:216-219`). **P0.**

**Listings**
- ✔ Card anatomy aligned (W54): type/verified/−N%/boosted badges; body adds city/kitchens/discount (L1–L2).
- ◐ Filters: web is a *superset* (adds amenities/furnished/tier) and covers all mobile filters (L4).
- ✖ Sort: web adds a sort menu mobile lacks; web default order matches mobile’s implicit order (L7).
- ✔ Cursor pagination present (`search.ts:276-289`).
- ✔ Empty / no-results / loading skeleton / error boundary all present on the list page (W54, L9).
- ✔ Reserved/status (Sold/Rented) badge surfaced on detail (W53) + card (W54) (L10).
- ✔ Card image is a swipeable scroll-snap carousel with dots (`card-image-carousel.tsx`) when a listing has >1 photo (L3).
- ✔ Similar listings module present (`listings/[id]/page.tsx:326-333`).

**Explore / map**
- ✔/N-A Manual city change: neither app has one (E2).
- ✔ Default city Addis (E3); ◐ web doesn’t recenter/fitBounds to results (E4).
- ◐ Map↔list sync: web map has no adjacent list (E5).
- ✖ Video/area-circle & brand color on map wrong (E6–E7).

**Media**
- ✔ Video first in the same gallery (M1); ✔ tap-to-play/no hero autoplay (M2); ✔ one video max (M3).
- ◐ Poster source + aspect ratios differ (M4–M5).

**Offers** — ✓ full parity as of W50–W52 (O1–O10 all MATCH). Web calls the same SECURITY DEFINER
RPCs mobile uses (path A): Send Offer sheet + 0.5× gate + "N negotiating" (W51), My Offers list +
negotiation thread with accept/decline/counter/withdraw, history timeline, post-accept contact
routing, fall-through/expiry notices, and counterparty push (W52). O6 is status-only by R7 decision
(a) — matching mobile, which never implemented the richer post-decline flow.

**Contact / showings**
- ✔ Call-center "Talk to GezaLink" contact action (W49) replaces owner-channel reveal (C1, C3).
- ✔ ContactAttempt (not a Lead) recorded on high-value contact (W49) (C2).
- ✔ Appointment/showing tenant surfaces present: list + stages + cancel + reschedule (W56) (C4).

**Money & i18n**
- ✖ ETB format differs (symbol order, no `/month`, no compact, floats) (G1).
- ✔ en + am supported both sides (G3).
- ✔ Public copy is `en`+`am` complete — the **whole** `(public)` surface (2026-08-30 sweep): home, detail, contact, amenities, cards, account, auth modal, offers, appointments, notifications, discounts, browse chrome, saved searches, owner, error boundaries, about/faq/contact (G4). Excluded on purpose: `company/terms` + `company/privacy` legal prose, and server-written notification row text.

**Design**
- ◐ `#0E7A57` used in home/detail/cards but **not** on map markers/some badges (G5, E7).
- ◐ Badge/tag vocabulary + colors differ (G6).
- — Typography/spacing derive from portal tokens (not audited token-by-token; UNVERIFIED — would need `tailwind.config`/`globals.css` diff).

**UNVERIFIED (need a decision or more reading):**
- ~~F1 — web guest favorites~~ — **RESOLVED: intentional.** Web keeps favorites in a local store for
  anonymous users (syncs to the profile on login). Recorded as WEB_OK; not a defect.
- O6 — the brief’s richer **post-decline UX** is not in mobile; is mobile authoritative (drop it) or is the brief the target?
- G5/design tokens — exact typography/spacing scale parity needs a `tailwind.config.js` + `globals.css` comparison not yet performed.

---

## Phase 4 — implementation phase plan (W-series)

Each phase is independently shippable; dependencies noted. Numbering continues the master plan’s
`W`-series (public-web). Treat mobile as the spec for every item.

- **W48 — Anti-leakage location fix (P0, do first).** Add `show_map` to `getListingDetail`; gate
  detail coords on `show_map` (not tier) and apply the same 120–250 m jitter as the DB view; make
  `getListingsInBounds` jitter/gate by `show_map` and have `ListingMap` render an area **circle**
  (400 m) for `show_map=false`, exact marker only when true; recolor markers to brand `#0E7A57`.
  *No dependencies. Ships alone.* (`packages/api/src/public/map.ts`, `listing-detail.ts`,
  `packages/ui-web/src/web/ListingMap.tsx`, `(public)/listings/[id]/page.tsx`)
- **W49 — Contact model swap to managed marketplace.** Replace `ListingContact` lead-reveal with the
  "Talk to GezaLink" sheet (call/WhatsApp/Telegram/schedule), create a **ContactAttempt** (new
  `@Gezalink/api/public/contact-attempt` action wrapping the `create_contact_attempt` RPC / equiv),
  dial call-center from SystemConfiguration, trust footer + anti-bypass disclosure; keep guest→auth
  gating. *Depends on: SystemConfiguration exposure to web.* (retrofit R1)
- **W50 — Offers backend for web.** Add `@Gezalink/api/public/offers.ts` server actions calling the
  same SECURITY DEFINER RPCs (`submit_offer`, `respond_offer`, `withdraw_offer`,
  `report_fall_through`, `get_my_offers`, `get_offer_thread`, `get_offer_contact`,
  `get_public_offer_counts`) + `notify-offer`. Pure data layer, no UI. *Depends on: W49 (contact
  routing types).* (retrofit R2 — confirm RPCs are reachable by the web service role/session)
- **W51 — Send Offer UI + "N negotiating" signal.** Offer form (amount/occupants/move-in window/
  lease/occupant-type/pets, min 0.5× gate, no free-text), gated; live offer-count on detail card.
  *Depends on: W50.*
- **W52 — My Offers + negotiation thread.** List (cursor) + thread (accept/decline/counter, history,
  post-accept contact routing, fall-through/expired states, advisor card). *Depends on: W50, W51.*
- **W53 — Listing detail field parity.** Add kitchens, floor B/G formatting, construction status,
  neighborhood (schools/hospitals/markets), negotiable/"open to offers" badge, demotion notice,
  discount pricing (struck + countdown); remove hardcoded "Year built"; switch freshness to
  `last_renewed_at`. *Depends on: W54 (projection fields) if new columns needed; else standalone.*
  (retrofit R3 — `mobile_listings` fields must be exposed via `getListingDetail`/`searchListings`)
- **W54 — Card + search parity.** ✅ DONE. Card badge set (type/verified/−N%/boosted), body (city,
  kitchens, discount+countdown), status/Reserved badge; broadened free-text to subcity/city/type
  (enum `in`); added `/listings` error boundary (loading skeleton already streamed via `loading.tsx`).
  R3 search-side projection landed here. *Swipeable card carousel deferred to W55 Explore feed (L3).*
- **W55 — Discounts + Explore feed.** Discounts page (Ending soon / Price drops), Explore-style
  type chips + discounts banner + today’s-viewing banner on a browse surface; optional list↔map
  toggle with synced panel + fitBounds-to-results. *Depends on: W53 (discount fields), C-series.*
- **W56 — Appointments / showings surface.** Tenant appointments list + stage stepper + reschedule,
  wired to `@Gezalink/api/public/showings`. *Depends on: showings api completeness.*
- **W57 — Notifications center.** List/read/mark-all/delete-with-undo, deep-links; in-app/email in
  place of push (WEB_OK). *Depends on: notifications api.*
- **W58 — Money/i18n/design polish.** ETB formatter parity (`45,000 ETB / month`, compact, no float),
  translate hardcoded public strings, brand-token audit for map/badges. *Standalone; can run anytime.*

**Suggested order:** W48 → W49 → W50 → W51 → W52 (offers spine), interleave W54/W58 (cheap wins)
early, then W53/W55/W56/W57.

---

## Retrofit debt (shared packages / DB / mobile)

- **R1 — SystemConfiguration on web.** Web contact needs the call-center phone / company WhatsApp /
  Telegram that mobile gets from `create_contact_attempt`; expose via a public server action or config
  read. (`@Gezalink/api/system-config-core.ts`)
- **R2 — Offer RPCs reachability.** The offer/deal RPCs are authored for the mobile Supabase-JS
  session (`auth.uid()`); confirm the web (Prisma/service-role or tenant Supabase session) can invoke
  them with the tenant identity, or add `@Gezalink/api` equivalents that enforce the same rules.
- **R3 — Listing projections.** `searchListings`/`getListingDetail` must surface fields the web card/
  detail currently drop but the `mobile_listings` view already exposes: `kitchens`, nearby facility
  names, `construction_status`, `is_negotiable`, `deal_price`/`deal_expires_at`, `last_renewed_at`,
  `is_demoted` (card badge), `show_map`.
- **R4 — Coordinate obfuscation utility.** Extract the DB view’s deterministic 120–250 m jitter into a
  shared helper (or read from the view) so web and mobile use identical obfuscation, rather than the
  web re-implementing (risking divergence). (`marketplace-app/db/2026-07-09-map-leakage…sql`)
- **R5 — Saved-search alerts (F2).** ✅ **Decided (2026-08-17): web needs alerts.** Favorites-as-guest-store
  stays intentional (F1 = WEB_OK); web now also gains **server-backed** saved searches (synced from the guest
  store on login, server mode thereafter) purely to drive **new-match notifications** at mobile parity.
  Landed in W59 — F2 → MATCH.
- **R6 — Money formatting shared util.** ✅ **DONE (W58).** `@Gezalink/core-sdk/format/price.ts` exports
  `formatEtb`/`formatEtbCompact`/`groupThousands`/`priceUnitForPurpose` to the mobile `lib/format.ts` spec
  (`45,000 ETB / month`, `30M ETB`/`129.5K ETB/mo`, no-float). Web imports it (via `lib/utils.ts`); mobile
  keeps its own copy to the same spec. Distinct from the admin `formatETB` (`format/money.ts`).
- **R7 — Post-decline UX spec (O6).** Mobile doesn’t implement the brief’s post-decline module; decide
  authoritative behavior before W52.
</content>
