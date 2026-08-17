# Mobile Inventory — `marketplace-app` (source of truth for public product behavior)

> Read exhaustively from `marketplace-app/src`. This is the **spec** the web
> `(public)` surface is measured against. Every claim cites `file:line`.
> **Auth note:** the *whole* mobile app is behind auth (`src/app/_layout.tsx:92-120`,
> `Stack.Protected guard={showApp}`). The web app’s guest-browsing model is the one
> permitted divergence — do **not** read "mobile gates everything" as a requirement
> to gate browsing on web. What matters below is *feature behavior, fields, states,
> business rules*, which are platform-independent.

---

## 1. Route / screen map

Expo Router, file-based under `src/app`. Root stack `src/app/_layout.tsx:61-123`.
Tabs `src/app/(tabs)/_layout.tsx`.

| Route | File | Params | Nav role |
|---|---|---|---|
| `(tabs)/index` — **Explore/Discovery** | `(tabs)/index.tsx` | — | Tab 1 (House icon, `tabs.explore`) |
| `(tabs)/search` — **Search** | `(tabs)/search.tsx` | `?filters` (JSON) | Tab 2 (Search icon) |
| `(tabs)/favorites` — **Saved** | `(tabs)/favorites.tsx` | — | Tab 3 (Heart icon) |
| `(tabs)/account` — **Account** | `(tabs)/account.tsx` | — | Tab 4 (User icon) |
| `listing/[id]` — **Listing detail** | `listing/[id].tsx` | `id` | pushed from cards/map |
| `map` — **Full-screen map** | `map.tsx` | — | pushed (separate from Explore’s inline map) |
| `offers/index` — **My offers** | `offers/index.tsx` | — | Account menu |
| `offers/[id]` — **Negotiation thread** | `offers/[id].tsx` | `id` | from offer sheet submit + list |
| `appointments/index` — **My appointments** | `appointments/index.tsx` | — | Account menu |
| `appointments/[id]` — **Viewing detail** | `appointments/[id].tsx` | `id` | from list |
| `discounts/index` — **Discounts** | `discounts/index.tsx` | — | Explore banner + Account |
| `saved-searches` | `saved-searches.tsx` | — | Search header + Account |
| `notifications` | `notifications.tsx` | — | Account |
| `profile` | `profile.tsx` | — | Account identity card |
| `owner/*` (index/[id]/new/boost/offers) | `owner/*` | — | Owner self-listing (hidden for brokers). **Portal parity note:** owner self-serve is a *gated* surface; portal has its own `owner/` + `account/` routes. |
| `about`, `legal`, `onboarding`, `(auth)/*`, `reset-password`, `auth-callback` | resp. | — | static / auth |

Tab bar: Explore / Search / Saved / Account (`(tabs)/_layout.tsx:23-54`). Brand active
tint `colors.brand.primary` (`#0E7A57`).

---

## 2. Explore / Discovery (`(tabs)/index.tsx`)

- **Two views in one screen**, cross-faded: **list** (default) and **map**, toggled by a
  floating pill `ViewToggle` (`index.tsx:57-124`, `478`). Map WebView stays mounted across
  toggle (opacity controlled) `index.tsx:266-319`.
- **Header** (`index.tsx:329-357`): eyebrow `discovery.eyebrow`, title `discovery.title`,
  a round Search button → `/search`, and a **static location pill** showing
  `t('discovery.location')` (`index.tsx:353-356`). **There is no city *picker* / manual
  city change** — the location label is a translation constant, not selectable.
- **Property-type filter chips** (`index.tsx:47-53`, `360-362`): House, Apartment, Condo,
  Land, Commercial. Multi-select; in-memory `types` state. Applied via `query({types})`
  (`index.tsx:154-157`).
- **Today’s Viewing banner** (`index.tsx:365-389`): shown when `nextAppointment` is within
  24h; deep-links to the listing.
- **Discounts banner** (`index.tsx:392-420`): shown when any active discount exists; ending-soon
  count copy vs. active count copy; → `/discounts`.
- **Results count** (`index.tsx:423-429`): `discovery.listingsCountOne/Other`.
- **Feed**: `FlashList` of `PropertyFeedCard` (`index.tsx:432-464`). Pull-to-refresh
  (`reload()`), skeletons while `!hydrated`, empty state `discovery.noListingsFound`.
- **Map view** (`index.tsx:266-319`): `DiscoveryMap` + a `@gorhom` BottomSheet feed
  (snap `14%/52%/92%`), header `discovery.homesInArea {count}`, its own filter chips,
  and `PropertyFeedCard` list filtered to viewport (`listingsInBounds`).
- **Map↔list sync**: map `onBoundsChange` → `setBounds` → `visible = listingsInBounds(filtered,bounds)`
  (`index.tsx:171-174`, `lib/geo.ts:27-31`). Falls back to full set when viewport empty.

### Map component (`components/organisms/discovery-map.tsx`)
- Leaflet-in-WebView. **Default center = central Addis Ababa** `CENTER {8.995, 38.78, zoom 12}`
  (`discovery-map.tsx:33`), but immediately `fitBounds` to the pin set (`discovery-map.tsx:100-102`).
- **Anti-leakage rendering**: `showMap===true` → exact price-pill marker; `false` → a **400 m
  generalized-area circle**, no pin (`discovery-map.tsx:82-95`, `AREA_RADIUS_M=22`).
- Price pill styled brand-green (`#0E7A57` light / `#12936A` dark) (`discovery-map.tsx:51-58`).
- Emits `bounds` on every `moveend` and `select` on pill tap (`discovery-map.tsx:96-108`).

### Full-screen map screen (`map.tsx`)
- Separate route. Uses **popup markers** (not price pills) and also renders 400 m circles for
  leakage-protected listings (`map.tsx:58-74`). Default view `[8.995, 38.77] zoom 12`
  then fitBounds (`map.tsx:53,76-78`). Tapping a marker → `/listing/[id]`.

---

## 3. Search (`(tabs)/search.tsx`) + Filters (`components/filters-sheet.tsx`)

- **Search bar** (free text, autofocus) `search.tsx:143`. Text matches
  `title+subcity+city+type` (`services/listings.ts:30-33`).
- **Type chips** identical to Explore (`search.tsx:33-39`).
- **Saved-searches** icon → `/saved-searches` (`search.tsx:137-141`).
- **Filters button** shows active count (`search.tsx:150-161`); **Save search** pill appears
  when filters non-empty (`search.tsx:162-172`).
- **Filters sheet** fields (`filters-sheet.tsx:174-241`):
  - **Purpose**: Any / For rent / For sale (`174-180`).
  - **Price (ETB)** range slider — domain `0..max(data)` (`search.tsx:44-47,127`), `niceStep`
    (`filters-sheet.tsx:75-81`). Value at a track-end = "no bound" (`filters-sheet.tsx:131-135`).
  - **Size (m²)** range slider — same bounds logic.
  - **Bedrooms**: Any / 1+ / 2+ / 3+ / 4+ (`212-219`).
  - **Bathrooms**: Any / 1+ / 2+ / 3+ (`221-228`).
  - **Sub-city**: Any + distinct subcities from data (`230-239`, `search.tsx:122-125`).
  - **Clear all** resets to bounds and remounts sliders (`filters-sheet.tsx:115-125`).
- **Filter combination logic** (`services/listings.ts:18-35`): AND across every field;
  `priceMin/Max` inclusive (`< priceMin` / `> priceMax` reject); beds/baths are `>=` minimums;
  subcity is case-insensitive substring; text is case-insensitive substring over the haystack.
- **Active-filter count** excludes free text (`types/search.ts:37-47`).
- **Results**: `PropertyCard` list, header count `search.resultsCount`, empty `search.noResults`.

**Sorting:** there is **no user-facing sort control** anywhere. The only ordering is the
server default in `fetchSupabaseListings` (`listings-repo.ts:201-207`): demoted last, then
boosted first, then `created_at` desc. All screens read this same in-memory order.

---

## 4. Listing detail (`listing/[id].tsx`)

Data: primarily from the in-memory feed via `getById` (`listing/[id].tsx:235`); **fallback**
one-shot fetch `fetchSupabaseListingById` when not in feed (`listing/[id].tsx:266-282`).
Loading skeleton (`285-297`); `ErrorView kind="not-found"` when missing (`299-301`).

**Gallery header** — `ListingGallery` (see §9), height 320 (`556`).

**Badges + price block** (`560-624`):
- Badges: type (`neutral`); active-discount `-N%` (`danger`, Percent icon); `boosted`
  (`gold`, Zap); `verified` (`brand`, BadgeCheck); `isNegotiable` → "Open to offers"
  (`gold`, Tag). Order fixed as listed.
- Price: if discount active → struck compact price + discounted compact price (danger) +
  `DiscountCountdown`; else compact price (`592-604`).
- **Live negotiation signal**: "N people are negotiating right now" when `activeOfferCount>0`
  (`605-612`), fetched only for `isNegotiable` listings via `fetchActiveOfferCounts`
  (`249-264`, `deals-repo.ts`).
- Title, `subcity, city` w/ MapPin, and freshness label from **`lastRenewedAt`** (never
  `created_at`) via `daysAgoAddis` → Today/Yesterday/N days ago (`306-312,613-623`).
- **Demotion notice** when `isDemoted` (`627-631`, `listing.demotedNotice`).

**Stats row** (`634-645`): beds / baths / kitchens (each shown only if `>0`) + area (always).

**Details grid** (`332-361,647-655`) — cells shown only when data present:
purpose (For sale/For rent), property type, floor (`formatFloor`, hidden for Land),
construction status, city, subcity, woreda, negotiable.

**Description** collapsible (`658-664`). **Amenities** collapsible with icon mapping
(`89-114,667-675`). **Neighborhood** — schools/hospitals/markets chip rows, each shown only
when it has names (`364-374,678-687`).

**Location map** (`690-704`): `ListingMapView` with `exact={showMap===true}`; when not exact
shows `listing.locationApprox` caption. Only rendered when lat/lng present.

**Listed by** card (`707-726`): agent name, role, tier; BadgeCheck when tier premium/verified.

**Report** low-emphasis pill → `ReportSheet` (`731-739`). **Similar listings** — horizontal
rail of up to 6 same-`type` listings excluding self (`326-328,742-763`).

**Header controls** (fixed): back, Share (native `Share.share`), favorite heart (`768-799`).

### Contact / offer footer — the anti-leakage split (`804-838`)
- **`gated = price >= appConfig.antiLeakageThresholdEtb (40000)`** (`313`, `app-config.ts:11`).
- **Gated (high-value)** footer: two buttons — **"Talk to GezaLink"** (secondary, Headset) →
  managed `ContactSheet`; **"Send Offer"** (primary, Tag) → `handleSendOffer` (`808-826`).
- **Below threshold**: single full-width **"Contact"** → direct `ContactSheet` (`830-837`).

### Contact sheet (`components/contact-sheet.tsx`)
- **Managed / gezaLink actions** (`471-508`): Call advisor, WhatsApp, Telegram, **Schedule
  viewing** — each calls `createContactAttempt(listing.id)` first, then dials/opens
  (`390-459`). Trust footer ("advisors reply in <5 min" + "managed securely") + anti-bypass
  disclosure linking to Terms (`855-876`).
- **Direct actions** (`512-546`): WhatsApp (if number), Call, Telegram (if handle) — open
  directly, **no ContactAttempt** created.
- **Contact Attempt** RPC `create_contact_attempt(p_listing_id, p_device_id)` returns
  call-center phone + company WhatsApp/Telegram; degrades to `appConfig` fallback on error
  (`services/contact.ts:39-61`). No Lead/Showing created client-side.

---

## 5. Offers (send / negotiate / accept / decline / counter)

### Send Offer sheet (`components/offer-sheet.tsx`)
Fields — **no free-text field anywhere**:
- **Offer amount (ETB)** — digit-only, formatted with thousands sep, kept as **raw string**
  never floated (`offer-sheet.tsx:191,204,275-286`). Rent adds "/ month".
- **Occupants** stepper 1..50 (`288-302`).
- **Preferred move-in window** — a *range* (start+end) via dependency-free `RangeCalendar`;
  past dates disabled (`86-185,304-318`). Submitted as `moveInDate`+`moveInEndDate`.
- **Lease duration (months)** — only for rent (`320-330`).
- **Who will live here** — occupant type chips: family/individual/students/company/other
  (`37-43,332-343`).
- **I have pets** checkbox (`345-364`).
- **Min-offer validation**: `MIN_OFFER_FRACTION = 0.5` → local gate `amount >= listingPrice*0.5`
  (`29,189,205-206`); error copy is generic ("too low"), never reveals the exact floor.
  Server `submit_offer` re-validates (`52-53` comment).
- Submit → `submitOffer` RPC → navigates to `/offers/[id]` (`233-253`, `847-850`).
- Privacy note: "Offers keep your contact private until one is accepted" (`366-368`).

### Offer write RPCs (`services/supabase/offers-repo.ts`) — **all SECURITY DEFINER**
- `submit_offer` (`58-73`) with structured params (`p_amount, p_occupant_count, p_move_in_date,
  p_move_in_end, p_lease_duration_months, p_occupant_type, p_has_pets`).
- `respond_offer(p_offer_id, p_action, p_counter_amount)` accept/decline/counter (`76-90`).
- `withdraw_offer` (`93-97`); `report_fall_through` (`104-108`).
- After every mutating RPC → best-effort `notify-offer` edge function push (`46-53`).
- Friendly error map incl. `offer_too_low`, `counter_limit_reached`, `not_your_turn` (`23-44`).

### My offers list (`offers/index.tsx`)
- **Keyset/cursor pagination** — `OFFERS_PAGE_SIZE=20`, cursor = `(updatedAt,id)`
  (`offers-repo.ts:117-133,151-174`); `onEndReached` loadMore (`offers/index.tsx:119-133,207`).
- Row: cover, title, current amount ETB, status pill, relative time, advisor line
  (`offers/index.tsx:39-87`). Distinct **error** vs **empty** states (`100,157-192`).
- Status vocabulary (`statusMeta` `17-37`): Your turn / With owner / Awaiting you / Accepted /
  Declined / Withdrawn / Closed / Fell through / Expired.

### Negotiation thread (`offers/[id].tsx`)
- Header card: listing title (tappable), **current offer** ETB + asking ETB, status pill
  (`216-240`). Structured summary rows: from-tenant (owner view), occupants+type, move-in
  window + lease, has-pets (`242-257`).
- **Advisor card** during live negotiation for high-value+tenant (`155-164,260-261`).
- **Accepted → contact routing** (`263-318`): `get_offer_contact` RPC →
  `mode:'direct'`(reveal name + Call) **or** `mode:'call_center'`(advisor arranges; Call your
  advisor via `createContactAttempt`) (`offers-repo.ts:283-290`, `[id].tsx:191-200`).
- **Fall-through** action (either party) on accepted (`298-316`); terminal fell-through
  (`320-331`) and **expired** (`333-342`) notices.
- **Timeline / negotiation history**: bullet list from `thread.events`, each line via
  `eventLine` (offered/countered/accepted/declined/withdrew/auto-decline/fell-through) +
  relative time (`66-85,344-356`).
- **Action bar** (`359-433`): when my turn → Decline (danger, confirm) / Counter / Accept
  (confirm, shows amount). Counter opens inline amount input with same 0.5 min gate
  (`166-168,362-389`). Tenant with `awaiting_owner` → Withdraw (`153,420-431`).
- **`isHighValue` is read from the thread row** (`get_offer_thread` → `is_high_value`),
  never recomputed client-side (`offers-repo.ts:232,257`, type `offer.ts:95`).

### Post-decline UX
On a `declined` thread the screen shows only the Declined status pill + history — **there is
no "send a new offer" CTA, no similar-listings module, no "view all" on the decline screen**
(`offers/[id].tsx` has no `declined` branch beyond `statusLabel`). *(Flagged: the audit brief
lists a richer post-decline UX; mobile as-built does not implement it — treat mobile as spec.)*

---

## 6. Appointments / showings

- **List** (`appointments/index.tsx`): filter tabs All/Upcoming/Expired/Completed/Cancelled
  with counts (`19-25,71-75`); per-tab empty copy (`28-34`); pull-to-refresh; `AppointmentCard`.
- **Detail** (`appointments/[id].tsx`): status hero, **5-stage stepper**
  requested→dispatched→scheduled→confirmed→completed (`63-107`), listing summary (tappable),
  date/time/type rows, **cancel** (when allowed), **reschedule via call center** (Call/WhatsApp/
  Telegram) for expired viewings (`171-185,259-284`), "need help" → call center.
- **Showings RPCs** (`services/supabase/showings-repo.ts`): `request_showing`,
  `confirm_showing`, `cancel_showing` — all SECURITY DEFINER scoped to `auth.uid()`.
- Note: on the *listing detail*, "Schedule viewing" is a managed affordance that just records a
  ContactAttempt + dials the call center (`listing/[id].tsx:444-459`) — the call center books.

---

## 7. Favorites, saved searches, notifications, discounts, account

- **Favorites** (`(tabs)/favorites.tsx`): server-backed (`user_favorites`), optimistic toggle
  with rollback, local cache (`providers/favorites-provider.tsx`). Renders saved `PropertyCard`s
  resolved from the in-memory feed via `getById` (`favorites.tsx:33-35`). Empty + error states.
- **Saved searches** (`saved-searches.tsx`, `providers/saved-searches-provider.tsx`): store a
  `SearchFilters` set + notify flag; re-apply by navigating to `/search?filters=…`
  (`search.tsx:62-116`).
- **Notifications** (`notifications.tsx`): server list, unread dot, mark-all-read, enable-push
  banner, swipe-to-delete with 5s undo, deep-link open via `isKnownRoute` (`66-69`).
- **Discounts** (`discounts/index.tsx`): `SectionList` of buildDiscountSections →
  **Ending soon** (<24h) + **Price drops** (>24h) (`services/listings.ts:70-104`); demoted never
  qualify; `PropertyCard`s.
- **Account** (`(tabs)/account.tsx`): identity card → profile; **Language** en/am switcher
  (`241-264`); **Appearance** system/light/dark (`266-299`); menu: List your property
  (hidden for brokers), My appointments, Discounts (badge), My offers, Saved searches,
  Notifications (unread hint), Privacy, Terms, About, Sign out (`129-194`). App version pill.

---

## 8. Data layer (Supabase, read directly — no Prisma/@Gezalink/api)

- **Listings feed** `fetchSupabaseListings` (`listings-repo.ts:201-233`): reads public
  read-only views `mobile_listings` + `mobile_listing_media`. **No pagination** — pulls the
  whole active/public set, ordered demoted-last / boosted-first / created desc, held in memory
  by `ListingsProvider`; all filtering/sorting/similar are client-side selectors
  (`services/listings.ts`). Media fetch scoped by listing ids to dodge PostgREST 1000-row cap.
- **Single listing** `fetchSupabaseListingById` (`listings-repo.ts:241-256`).
- **Media URL resolution** `resolveMediaUrl` (`listings-repo.ts:111-116`): absolute URLs pass;
  bare keys → `EXPO_PUBLIC_MEDIA_CDN_BASE` else Supabase Storage public URL. **The view column
  read is `storage_url`** — in the mobile views this already resolves to the public/watermarked
  asset; the app never sees a private path. Video ordered first via `media_type==='video'`.
- **Offers** — RPCs above; **offer counts** `get_public_offer_counts` (PII-free aggregate,
  `deals-repo.ts`).
- **Contact** — `create_contact_attempt` RPC (`contact.ts`).
- **Showings** — `request/confirm/cancel_showing` RPCs.
- **Geography** — `list_cities` RPC + `mobile_sub_cities` (owner-form pickers only;
  `geography-repo.ts`). **No city selector on browse.**
- **Favorites** — `user_favorites` via `favorites-repo.ts` (server source of truth).

### Row → `Property` mapping (`listings-repo.ts:145-199`, type `types/property.ts`)
Key fields: `price` (**JS `number`** — see §11), `priceUnit` (`sale`|`month`), `type`,
beds/baths/kitchens, `areaSqm`, subcity/city, coverImage/images/video, description, amenities
(derived from boolean flags `126-136`), verified (`ownership_verification_status==='verified'`),
boosted, isDemoted, propertyStatus, constructionStatus, floor, woreda, nearby* names,
isNegotiable, discountPrice/discountExpiresAt, **lastRenewedAt (falls back to created_at but
never exposes created_at)**, **showMap (defaults false — never leak exact pin)**, lat/lng,
listedBy (owner name/phone/whatsapp).

---

## 9. Media / gallery (`components/listing-gallery.tsx`)

- **One gallery, video-first**: `media = [video?] + images` (`gallery.tsx:61-64`). The single
  video (if any) is always slide 0 — **not a separate section**.
- **One video max per listing** (schema/`toProperty` picks `rows.find(video)` — a single
  `video` field on `Property`).
- **Tap-to-play, no autoplay**: player source is `null` until `videoActivated` flips on tap
  (`gallery.tsx:70-73,113,229-243`); comment explicitly guarantees "no autoplay, no preloading".
- Swipeable hero carousel + synced thumbnail strip + counter chip (`268-331`); double-tap /
  pull-down / fullscreen button → `MediaLightbox` (`107-153,335-348`). Poster frame for idle
  video via `posterUrlFor` (`59`).
- Image `contentFit="cover"`, transition 200ms; gallery height 320 on detail.
- Feed/search cards use `ImageCarousel` (`molecules/image-carousel.tsx`) — paged FlatList of
  cover+images, pager dots, height 200; **images only** (no inline video on cards).

---

## 10. Design tokens (`theme/tokens.ts`)

- **Brand primary `#0E7A57`** (light) / `#12936A` (dark); brand dark `#0A5A40`; light
  `#E7F3EC`; tint `#F3F8F5` (`tokens.ts:47-66`).
- Neutral bg `#FAFAF8`; card `#FFFFFF`/border `#ECEBE6`; ink `#1A1A1C`/sec `#565659`/muted
  `#9A9A9F`; gold `#9A6B12`; danger `#E5484D`; success `#22C55E`; whatsapp `#25D366`;
  telegram `#0088CC`. Full dark palette present (`68-87`).
- **Badge/tag vocabulary** (`components/ui/badge.tsx` tones used): `neutral`, `danger`,
  `gold`, `brand`, `glassDark`. Detail uses solid tones; cards use `glassDark` over photos.
  Labels: type name, `-N%`, Boosted, Verified, "Open to offers", "Karta/verified" tier check.
- Typography: `Heading (h2/h3)`, `Body`, `Caption` from `components/ui/typography.tsx`.
- Card anatomy (feed) `property-feed-card.tsx` / `property-card.tsx`: cover(200)/carousel →
  top-left badge stack (discount/boosted/verified) → top-right save heart on `bg-black/45` →
  body: price(20px bold, discount = struck + danger + countdown) → title(15px, 2 lines) →
  `subcity, city` w/ MapPin → divider → metrics beds/baths/kitchens/area → optional
  "N people negotiating".

---

## 11. Money & i18n

- **Money is NOT decimal.js on mobile.** `Property.price` is a JS **`number`** parsed from the
  numeric string (`listings-repo.ts:159`, `types/property.ts:26`). Formatting uses hand-rolled
  string grouping without `Intl` (`lib/format.ts:7-56`): `groupThousands`, `formatPrice`
  ("45,000 ETB / month"), `formatPriceCompact` ("30M ETB", "129.5K ETB/mo"). **Offer amounts**
  *are* kept as raw decimal **strings** end-to-end (never floated) for the min-offer gate and RPC
  (`offer-sheet.tsx:204`, `types/offer.ts:33-44`, `formatAmount` in `format.ts:20-28`).
  → Web should match the *display* formatting and the *offer no-float* rule; the "Decimal
  everywhere" phrasing in the brief is stricter than mobile actually is.
- **Locales: exactly `en` + `am`** (`i18n/messages.ts:1,8`), key-based catalog, English
  fallback for missing keys. Amharic label `አማርኛ`. Some screens still contain hardcoded English
  strings (e.g. `offer-sheet.tsx`, `offers/[id].tsx`, account menu labels) — i18n rollout is
  incremental (`messages.ts:3-7`).

---

## 12. State, caching, realtime

- `ListingsProvider` (`providers/listings-provider.tsx`): single in-memory set, cache +
  bundled-sample fallback, reconnect-triggered retry; no per-screen refetch of listings.
- `FavoritesProvider`: server source of truth + optimistic + AsyncStorage cache + reconnect sync.
- Offers/notifications/appointments: per-screen fetch on focus; offers keyset-paginated;
  notifications refetched on focus (no realtime subscription — comment notes Expo Go has no push).
- **No realtime (websocket) subscriptions** in the tenant flow; live offer-count is a one-shot
  batched RPC (`deals-repo.ts`).

---

## 13. Security invariants encoded client-side

- Anti-leakage price gate `40000` ETB → high-value contact routing (`app-config.ts:11`,
  `listing/[id].tsx:313`).
- `showMap` defaults false; area-only 400 m circle for protected listings (map + detail map).
- `lastRenewedAt` shown, `created_at` never exposed (`property.ts:77-83`).
- `is_high_value` consumed from stored/RPC column, never recomputed (`offers-repo.ts:257`).
- Min-offer floor (0.5×) is generic in copy; server re-validates.
- Contact attempts recorded server-side on managed contact taps; direct contact only below
  threshold.
</content>
</invoke>
