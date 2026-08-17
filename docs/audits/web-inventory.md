# Web Inventory — `apps/portal/src/app/[locale]/(public)` (Next.js App Router)

> Same inventory shape as `mobile-inventory.md`. Every claim cites `file:line`.
> Data access goes through `@Gezalink/api/public/*` (Prisma → Postgres **`listings`
> table directly**, NOT the `mobile_listings` obfuscating view). Server components
> fetch on the server; client islands use Server Actions.

---

## 1. Route / surface map

| Route | File | Render | Auth |
|---|---|---|---|
| `/` — **Marketing home** | `(public)/page.tsx` | RSC, `force-dynamic` | public |
| `/listings` — **Search/browse** | `(public)/listings/page.tsx` | RSC first page + client `LoadMoreListings` | public |
| `/listings/[id]` — **Listing detail** | `(public)/listings/[id]/page.tsx` | RSC, `revalidate=300` (ISR) | public |
| `/map` — **Full map search** | `(public)/map/page.tsx` → `map-view.tsx` | client (`force-dynamic`, `ssr:false` Leaflet) | public |
| `/favorites` — **Saved homes** | `(public)/favorites/page.tsx` | client (guest store) | **public (guest)** |
| `/saved-searches` | `(public)/saved-searches/page.tsx` | client (guest store) | **public (guest)** |
| `/account`, `/account/leads`, `/account/profile` | `(public)/account/*` | RSC | **gated** (cookie + tenant) |
| `/owner/*` | `(public)/owner/page.tsx` (+ portal owner routes) | mixed | **gated** (cookie) |
| `/company/{about,contact,faq,privacy,terms}` | `(public)/company/*` | RSC | public |

Chrome: `(public)/layout.tsx` = `SiteHeader` + `SiteFooter` + **`AuthModalHost`** (the single
gated-auth modal), scoped by `.marketplace` brand class. **No auth guard in the layout.**

### Middleware (`src/middleware.ts`)
- Public marketplace paths → **i18n only, no auth lookup** (`middleware.ts:259-260`). ✔ browsing is guest-open.
- `/account/*`, `/owner/*` → cookie-presence check; missing → redirect `/{locale}?signin=1`
  (opens modal) (`middleware.ts:244-257`). ✔ no blanket guard on browse/detail/map.
- `/admin/*` → RBAC (not public). Matcher excludes `api`, `_next`, dotted files (`263-267`).

### Header nav (`components/marketplace/site-header.tsx`)
Links: Buy (`/listings?purpose=sale`), Rent (`/listings?purpose=rent`), Sell (`/owner`),
Search (`/map`), **Saved Homes** (`/favorites`), Sign in / Account (`HeaderAuthButton`).
**No affordance anywhere for Offers, Appointments, Notifications, or Discounts.**

---

## 2. Marketing home (`page.tsx`) — *not* a browse feed

Hero cityscape + search bar, **placeholder** stats (`STATS`, "NOTE needs backend" `page.tsx:31-38`),
**Featured premium homes** (`searchListings({tier:'premium'})`, 8 cards), How-it-works, **sample**
testimonials (`page.tsx:46-51`), Recently-viewed rail, newsletter. Browsing lives at `/listings`,
not here. **No property-type chips, no discounts banner, no "today's viewing" banner, no map toggle,
no city/location selector.**

---

## 3. Search / browse (`listings/page.tsx`)

- Toolbar: `SearchBar`, `FilterSheet`, results count, `SaveSearchButton`, **`SortMenu`**, `FilterChips`.
- Data: `searchListings(filters, cursor)` (`packages/api/src/public/search.ts`). First page SSR;
  `LoadMoreListings` calls `loadMoreListings` action for cursors (`listings/actions.ts`).
- **Cursor pagination** — `PAGE_SIZE=24`, id-cursor keyset (`search.ts:244,276-289,351`). ✔
- Filters (URL query params, `lib/search-params.ts`): `q`, `purpose`, `property_type[]`
  (house/apartment/condo/commercial/land), `sub_city_id`, `min_price`/`max_price`,
  `bedrooms`(4=4+), `bathrooms`(3=3+), `min_area`/`max_area`, **6 amenity booleans**
  (`has_parking/generator/water_tank/elevator/security_guard/balcony_terrace`), `is_furnished`,
  **`tier`** (all/free/premium), **`sort`** (newest/price_asc/price_desc/relevance).
- `buildWhere` (`search.ts:133-217`): AND semantics; price `gte/lte`; text = ILIKE over
  title+description; metadata filters via relation. Demoted excluded, with a no-results fallback
  that re-includes demoted, plus up to 4 demoted appended to page 1 (`search.ts:293-336`).
- Sort default `newest` = boosted desc → boosted_at desc → activated_at desc (`buildOrderBy:223-238`).
- Empty state: `noResults` + Clear filters link.

**Card projection** (`SearchListingResult`, `search.ts:43-127`): id, title, price(string), type,
purpose, tier, is_boosted, is_demoted, sub_city, `primary_image_url` (**watermarked_url only**),
image_count, bedrooms, bathrooms, area_sqm, is_furnished, activated_at, status. **No video, no
discount/deal, no negotiable, no kitchens, no verified/karta, no last_renewed_at.**

---

## 4. Listing detail (`listings/[id]/page.tsx` + `getListingDetail`)

Data `getListingDetail(id,{skipSession:true})` (`packages/api/src/public/listing-detail.ts`):
- **Media**: only `media_type:'image'` rows, `watermarked_url` resolved via `resolveMediaUrl`
  (`listing-detail.ts:139-149,252-255`). **`storage_url` for images is never selected/returned.** ✔
- **Video**: single `media_type:'video', status:'ready'` row; `storage_url` resolved to `video_url`
  (`listing-detail.ts:169-173,259`). One video max. ✔
- **`is_high_value`** is selected server-side to compute `show_direct_contact = !is_high_value`
  (`listing-detail.ts:109,183`) — **not returned to the browser.** ✔ (uses frozen column, ✔)
- **Karta ID** masked unless `tier_2_premium` (`listing-detail.ts:206-214`).
- **Geo masking** (`listing-detail.ts:216-219`): `isFree = tier_1_free`; `lat/lng` returned **only
  for free-tier**, else `null`. ⚠ **This is the wrong signal** — the anti-leakage guard is
  `show_map` (schema `schema.prisma:877-881`), and the mobile view jitters coords 120–250 m when
  `show_map=false` (`marketplace-app/db/2026-07-09-map-leakage-and-listing-details.sql`). Web uses
  `listing_tier` instead and never jitters → a `tier_1_free` listing with `show_map=false` exposes
  its **exact** pin; a premium listing with `show_map=true` (admin-approved exact) is hidden.

Page render (`listings/[id]/page.tsx`):
- Gallery (`ListingGallery`), breadcrumb, JSON-LD (Product/RealEstateListing, VideoObject, Breadcrumb).
- Badges: `For Sale/For Rent`, `Karta Verified` (if karta_id), `Premium` (if tier premium)
  (`page.tsx:198-208`). **No type badge, no discount, no boosted, no "open to offers".**
- Title, `subcity, city · Woreda N`, **Listing ID (short)**, **"Posted N days ago"** from
  `activated_at` (`page.tsx:73-82,215-218`). ⚠ Mobile deliberately hides created/activated date and
  uses `last_renewed_at` for freshness — web exposes activation age.
- Spec chips: beds/baths/area/type + Furnished (`page.tsx:107-112,224-238`).
- Actions row: Share + Report. Favorite button top-right.
- Karta verification strip.
- Description (`ListingDescription`).
- **Property details** grid (`page.tsx:114-125`): property type, listing type, bedrooms, bathrooms,
  area, **floor_count** (raw number, no B/G formatting), furnishing, parking, **price per m²**,
  **"Year built: Not specified"** (hardcoded placeholder, not in data model). No construction status,
  no woreda-in-grid, no negotiable, no kitchens.
- Amenities grid (`AmenitiesGrid` from metadata booleans). **No neighborhood schools/hospitals/markets
  module.**
- **Location** section: `<LocationMap lat lng />` (a single point) when lat/lng present, else
  "Approximate location available on request" (`page.tsx:286-307`). **No area-circle obfuscation.**
- **Contact** rail/bottom-bar: `ListingContact` (see §5).
- **Similar listings**: `getSimilarListings` — same type+purpose+sub_city, boosted-first, take 6,
  excludes demoted (`listing-detail.ts:280-350`). ✔ present.
- `RecentlyViewedRail`, `RecordView` (records the view client-side).

---

## 5. Contact — **lead-unlock model** (`components/marketplace/listing-contact.tsx`)

This is the **OLD product model**, not mobile's managed-marketplace/offer model.
- Props from detail: `showDirectContact` (=`!is_high_value`), `whatsappLink`, `telegramLink`.
- **Below threshold** (`show_direct_contact=true`): wa/tg links are the **subcity admin phone**
  built in `getListingDetail` (`listing-detail.ts:188-204`), shown directly.
- **High-value**: buttons **"Contact agent"** / **"Request a showing"** → `useGatedAction` →
  auth modal → `submitLead({listingId, message, tcAccepted})` → reveal subcity WhatsApp/Telegram
  (`listing-contact.tsx:52-64,124-149`).
- **`submitLead`** (`packages/api/src/public/leads.ts`): high-value only (`is_high_value`), creates a
  `Lead` (status new→unlocked), 2h SLA, notifies subcity admin, returns wa/tg links. Supports guest
  + authenticated. **No ContactAttempt row, no call-center dial, no company WhatsApp/Telegram from
  SystemConfiguration.**
- **Missing entirely vs mobile**: Send Offer, negotiation, accept/decline/counter, occupants/move-in
  window/lease/occupant-type/pets, min-offer validation, "N people negotiating", post-acceptance
  contact routing (direct-phone vs call-center), fall-through/expired states, "Schedule viewing" →
  call-center ContactAttempt, WhatsApp/Telegram/Call *company* channels + trust footer + anti-bypass
  disclosure.

### Auth gating mechanics (the permitted divergence — implemented well)
- `useGatedAction` (`hooks/use-gated-action.ts`): signed in → run now; else
  `openModal({reason, onSuccess: action})`.
- `AuthModalHost` (`components/marketplace/auth-modal-host.tsx`): phone → OTP → (name) → on success
  `setUser` + `runGuestSync` + `router.refresh()` + **`runPending()` replays the captured action**.
  ✔ Return-to-intent works (the closure re-runs); ✔ it's a modal, not a redirect to home; ✔ the
  affordance (Contact/Request showing button) is visible to anonymous users.
- **BUT**: the only gated affordances that exist on web are Contact/Request-showing and Save. Offers,
  appointments, notifications have **no visible affordance at all** → per the brief, hiding the
  affordance is itself a defect (there's nothing to gate because the feature is absent).

---

## 6. Map (`map/map-view.tsx`, `getListingsInBounds`, `ui-web/web/ListingMap.tsx`)

- Client full-screen Leaflet; refetch pins on every `moveend/zoomend` via `fetchMapPins(bounds,filters)`
  → `getListingsInBounds` (`packages/api/src/public/map.ts`).
- **`getListingsInBounds` returns raw exact `lat/lng`** for every listing in bounds (`take:200`),
  reusing `buildWhere(filters, includeDemoted=true)` and a bounding box (`map.ts:21-72`). **No
  `show_map` check, no jitter, no obfuscation.**
- `ListingMap` renders each pin as an **exact `<Marker position={[lat,lng]}>`** with a popup
  (`ListingMap.tsx:153-214`). **No area circles.** ⚠⚠ Exact coordinates of `show_map=false`
  leakage-protected listings reach the browser and are drawn as precise pins → **P0 leak**.
- Default center Addis `[9.0227, 38.7469]` zoom 12 (`ListingMap.tsx:129`); "Near me" geolocation
  control; marker cluster. **No manual city selector.**
- Marker colors: **orange (free) / amber (premium) / indigo (boosted)**; popup price
  `text-emerald-600` — **none use brand `#0E7A57`** (`ListingMap.tsx:31-35,199`).
- Filters flow from URL query (WEB_OK). No inline list↔map toggle like mobile's Explore; map is a
  separate route with no synced list panel.

---

## 7. Favorites / saved searches — **guest local stores (not gated, not server-backed)**

- **Favorites** (`favorites/page.tsx`, `stores/favorites`): zustand + localStorage; IDs held
  client-side ("no account needed" `favorites/page.tsx:36`), hydrated to cards via
  `hydrateListingCards`. Auth modal runs `runGuestSync` to reconcile on login. ⚠ Mobile **requires
  auth** to favorite (`favorites-provider.tsx:129` `if (!user) return`) and treats the server as
  source of truth. Divergent model (guest vs gated/server).
- **Saved searches** (`saved-searches/page.tsx`, `stores/saved-searches`): zustand + localStorage,
  re-apply via `/listings?…`. ⚠ Mobile saved searches are server-backed with a notify flag +
  new-match alerts. Web has no notify/alerts.

## 8. Account (gated) — `account/page.tsx`

Overview cards: **My enquiries** (`/account/leads`), Saved Homes, Saved Searches. `account/profile`.
`AccountLayout` redirects non-tenant sessions to home. **No My Offers, My Appointments, Notifications,
or Discounts pages.**

---

## 9. Media / money / i18n / design (web)

- **Media** (`ListingGallery`): video-first (`video ? [video] : []` `listing-gallery.tsx:31-34`);
  one video; hero `<video preload="none" controls>` (no autoplay), poster = first image; lightbox
  video autoplays; thumbnail strip + counter + keyboard/swipe. ✔ close parity (poster source differs
  from mobile's uploaded poster frame). Cards render a single image (no per-card carousel).
- **Money** (`lib/utils.ts:9-15`): `Intl.NumberFormat('en-ET', currency ETB).format(Number(price))`
  → e.g. `ETB 45,000`. ⚠ **Floats** via `Number(price)`; renders **"ETB 45,000"** (symbol-first,
  no `/month` suffix for rentals, no compact `30M`) vs mobile `45,000 ETB / month` / `30M ETB`.
- **i18n**: `next-intl`, locales from `routing` (`en`,`am`), `[locale]` prefix, per-page
  `getTranslations`. Many public components use hardcoded English (home STATS/STEPS/testimonials,
  detail "Property details"/"Year built", favorites "Saved Homes", account cards).
- **Design**: brand token `bg-brand`/`text-brand` = `#0E7A57` used in home/detail/cards ✔, **but**
  the map markers/popup use orange/amber/indigo/emerald (not brand), and card badges use `gold`
  (Featured/Premium) with no green. Card anatomy differs from mobile (see parity matrix).
- **SEO** (WEB_OK): canonical + hreflang alternates, OpenGraph, JSON-LD (Product, VideoObject,
  Breadcrumb), ISR on detail. Legitimate web-only.

---

## 10. Security-invariant status (web)

| Invariant | Status | Evidence |
|---|---|---|
| `storage_url` (images) never to browser | ✔ OK | only `watermarked_url` selected (`listing-detail.ts:143-147`, `search.ts:86-91`) |
| `anti_leakage_threshold_etb` never to browser | ✔ OK | not selected anywhere in public api |
| `is_high_value` from frozen column, not recomputed | ✔ OK | `listing-detail.ts:109,183` server-only |
| No service-role/privileged client in public route | ✔ OK | public api uses Prisma reads; middleware avoids service-role for guest |
| **Exact coordinates gated by `show_map`** | ✖ **P0** | map returns raw lat/lng for all (`map.ts:41-72`, `ListingMap.tsx:159-162`); detail masks by tier not show_map, no jitter (`listing-detail.ts:216-219`) |
</content>
</invoke>
