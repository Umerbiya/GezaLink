# TO BE IMPLEMENTED — KirayLink Mobile (path to production)

Status legend: ✅ done · 🟡 partial · ⬜ missing
References are to `../project.md` sections.

This list is ordered by **implementation dependency** — do the phases top-to-bottom.
Each phase unblocks the next. Backend/data foundations come first because most
client features are gated on them.

---

## Snapshot: what already exists

- ✅ Expo SDK 57 + Expo Router + NativeWind design system, tab navigation
- ✅ Screens: Explore, Search, Saved, Account, Listing detail, Applications, Saved Searches, Auth (phone/email OTP)
- ✅ Supabase client with AsyncStorage session persistence; dual-engine OTP flows (client side)
- ✅ Listings read from Supabase via `mobile_listings` views (6 seeded demo rows) with sample-data fallback
- ✅ Saved Searches persist to Supabase (`saved_searches`) for signed-in users; local for guests
- ✅ Anti-leak Contact Agent sheet, guest favorites + applications/showings (on-device)
- ✅ Staggered entrance animations, empty/loading states

Known honest gaps carried below: lead/showing/favorite **server persistence**, OTP **delivery config**,
real **listing data/media pipeline**, search **filters/map**, notifications, i18n, tests, release/ops.

---

## Phase A — Backend foundations (unblocks everything)

> Nothing user-owned truly persists until these exist. Do first.

- [x] ✅ **A1. Auto-create `profiles` row on signup.** Trigger `on_auth_user_created` →
      `public.handle_new_user()` (SECURITY DEFINER, exception-safe so it never blocks signup)
      applied 2026-07-02 (`db/2026-07-02-profiles-on-signup.sql`); backfills existing users.
      Verified via rolled-back tx: email signup → name from metadata + `pending:<id>` phone;
      phone signup → phone set; both `role=tenant`; and a `user_favorites` FK insert now succeeds.
- [x] ✅ **A2. `submit_lead` RPC.** `public.submit_lead(...)` SECURITY DEFINER, granted to
      anon+authenticated (`db/2026-07-02-submit-lead-rpc.sql`, applied 2026-07-02). Resolves the
      SubCity Admin (specific → any active), enforces a 5/hour per-contact velocity limit + 1h
      dedupe, sets `tc_accepted_at` + 2h SLA + `unlocked` status + `authenticated_prospect_id`,
      returns the SubCity routing phone. Client `src/services/leads.ts` now calls it (local reveal
      only as an offline fallback). Verified: happy path, dedupe, tc_required, listing_not_found,
      rate_limited, and anon REST callability. *Note:* a real SubCity `subcity_phone_number` was
      set for the Bole admin; other sub-cities fall back to it until they have their own admin.
- [x] ✅ **A3. Lead velocity / rate limiting** (`db/2026-07-02-a3-lead-rate-limit.sql`, applied).
      `submit_lead` now caps per **phone (5/hr)**, **device (8/hr)**, and **IP (30/hr, coarse —
      carrier NAT)** via a dedicated `lead_submission_log` (shared `leads` schema untouched); reads
      the client IP from the PostgREST `request.headers` GUC. Client passes a persistent
      `getDeviceId()` (`src/lib/device-id.ts`). Verified: happy path logs an attempt; phone + device
      caps raise `rate_limited`; anon can call the new 8-arg signature. *Remaining (optional):* the
      lightweight per-listing OTP challenge — deferred until B1's SMS delivery is live.
- [ ] 🟡 **A4. Listings data pipeline.** _Mobile-side done; ingestion is portal-owned._ Expanded
      `mobile_listings` (`db/2026-07-02-a4-listings-view-expand.sql`) with `lat/lng`, `is_demoted`,
      `listing_tier`, `activated_at`, `last_renewed_at`; seeded Addis coords. App maps `lat/lng/
      isDemoted`, sorts **demoted last** (§5.3), and excludes demoted from Featured. The view reads
      the live `listings` table, so **admin/web-created listings flow through automatically** — the
      remaining piece is the portal's listing-creation UI (not a mobile task).
- [x] ✅ **A5. Anon PII lockdown** (`db/2026-07-02-a5-profiles-pii-lockdown.sql`, applied
      2026-07-02). (1) `profiles` anon access is now **column-level** — `id, full_name, role,
      identity_verification_status, created_at, updated_at` only; `phone_number`/`select=*` return
      401. (2) `mobile_listings.owner_phone` is gated in the view — populated **only for
      below-threshold listings** (< 40000), `null` for high-value ones. Verified via anon REST.
      Safe for web apps (their anon `profiles` read is `select('id, role')`, run as `authenticated`).
      *Remaining:* source the view threshold from `SystemConfiguration` (not the hard-coded 40000);
      broader base-table RLS is portal/web-owned (see F3).
- [x] ✅ **A6. Reconcile hand-applied SQL with Prisma** (mobile side done; 2 team actions remain).
      Consolidated all mobile DB objects into an idempotent, tracked migration
      `prisma/migrations/20260702120000_kiraylink_mobile_backend/` (+ `README.md` runbook), and
      added `model LeadSubmissionLog` to `schema.prisma` (the only new plain table, so `migrate
      dev` won't drop it). Re-ran the migration on the live DB to prove idempotency. **Surfaced a
      pre-existing drift** (folder migrations ≠ applied history — 8 pending / 8 history-only; blocks
      `migrate deploy`) — flagged in the README; it's a portal/web baseline task, not mobile.
      **Team must:** `prisma migrate resolve --applied 20260702120000_kiraylink_mobile_backend`,
      baseline the drift, and apply the pending `20260701000001_listing_media_sort_order` (that's
      why `sort_order` is missing — not added by hand to avoid colliding with it; mobile doesn't use it).

## Phase B — Auth hardening

- [ ] 🟡 **B1. OTP delivery.** _Code + runbook done; dashboard/credentials remain (user)._
      Delivered: `supabase/functions/send-sms-hook/` — a Send SMS auth hook that routes phone
      OTP through Africa's Talking / a generic HTTP gateway (Ethio Telecom-friendly, §2.6.6) with
      Standard-Webhooks signature verification; plus `README.md` runbook. Client is ready (both
      channels + iOS/Android OTP autofill in `verify.tsx`). **Probed state:** email enabled but
      template needs `{{ .Token }}`; **phone provider is OFF**. *User must:* `supabase functions
      deploy send-sms-hook --no-verify-jwt`, set gateway secrets + `SEND_SMS_HOOK_SECRET`, enable
      Phone signups + wire the Send SMS hook, and add `{{ .Token }}` to the email template.
      *Accept:* real device receives a code and verifies.
- [x] ✅ **B2. Redirect-back after auth (§2.6.5 step 4).** Flattened `(auth)` into top-level modal
      routes `sign-in`/`verify` so `verify` can `router.dismiss(2)` — returning the user to exactly
      where they launched sign-in (a listing, a tab) instead of jumping to root. *Remaining (ops):*
      universal-links / associated-domains config for external magic-link deep-links → see G3.
- [x] ✅ **B3. Historical adoption sync (§2.6.5).** `adopt_guest_activity()` RPC (SECURITY DEFINER,
      authenticated-only) links prior guest `leads` to `auth.uid()` by phone (last-9-digits) / email;
      called on `SIGNED_IN` in `auth-provider`. Verified via a rolled-back tx (`linked_leads: 1`).
      *Remaining:* extend to `ShowingRequest` once showings move server-side (C2).
- [x] ✅ **B4. Session bootstrap UX.** `SessionGate` in the root layout keeps the native splash up
      until the persisted session is restored (`useAuth().initializing`), so no signed-out flash.
      Expired sessions downgrade to guest gracefully via `onAuthStateChange`. *(Owner-only gating is
      N/A — the mobile app is tenant-only today.)*
- [x] ✅ **B5. Favorites server sync** — unblocked by A1 (every user now has a `profiles` row) and
      A4 (real listing UUIDs). Best-effort mirror + guest→server bulk sync on sign-in; local kept as
      an offline mirror (no clear-then-write). *Note:* union-merge propagates adds, not removals —
      full two-way sync (tombstones/LWW) is a later enhancement; runtime needs a live session (B1).

## Phase C — Core tenant features

- [x] ✅ **C1. Real lead submission wired** (done with A2). Contact Agent sheet → `submit_lead`
      RPC; reveal now uses the **SubCity Admin** routing phone (WhatsApp + Call). *Remaining:*
      store a Telegram handle for SubCity Admins to also surface a Telegram link.
- [x] ✅ **C2. Showings persistence.** `request_showing` / `confirm_showing` / `cancel_showing`
      RPCs (`db/2026-07-02-c2-showings-rpc.sql`, applied; SECURITY DEFINER, authenticated-only,
      ownership via `client_id = auth.uid()`). `ApplicationsProvider` is now auth-aware: signed-in
      users write to `showing_requests` (best-effort) and store the `serverId` on the local showing;
      guests stay local; local showings are pushed to the server on sign-in. Verified request/
      confirm/cancel + ownership guard via rolled-back tx. *Live-schema drift handled:* the table has
      `assigned_salesperson_id` (not `assigned_subcity_admin_id`) and **no `lead_id`** — RPCs written
      against live columns. (This also satisfies B3's showing-linkage note: guest showings become
      server rows owned by the user on sign-in, so nothing to retro-link.)
- [x] ✅ **C3. Application tracking from server.** `get_my_applications()` RPC (SECURITY DEFINER,
      authenticated-only) returns the user's leads (via `authenticated_prospect_id`) + latest
      showing + listing summary. `ApplicationsProvider` merges the server set into the local list on
      sign-in (server authoritative for status/showing; keyed by listing). Verified via rolled-back tx.
- [x] ✅ **C4. Advanced search filters.** `SearchFilters` extended with purpose, price range, min
      beds/baths, sub-city; `filterListings` applies them; new `FiltersSheet` (bottom sheet) with an
      active-count badge on the Search screen. Saved searches now serialize/restore the **full**
      filter set. (Area filter folded into price/beds/baths; add later if needed.)
- [x] ✅ **C5. Map view.** `app/map.tsx` — **Leaflet in a `react-native-webview`** (OpenStreetMap
      tiles), markers from `lat/lng` with price popups → tap posts the id → open listing; entry point
      on the Explore header. Swapped off `react-native-maps` because it's a New-Arch Fabric native
      module **not in Expo Go** (broke the dev bundle); WebView works in Expo Go with no dev build or
      Google Maps key. Needs network for tiles. *Native maps can be reintroduced later for a dev build
      if desired.*
- [ ] 🟡 **C6. Saved-search notifications.** Matcher **`notify_saved_search_matches()`** built
      (finds new listings matching each saved search's filters, inserts an `in_app_notifications`
      row, advances `last_notified_at`) — verified. In-app "N matches now" also shipped. **Remaining
      (ops):** schedule the matcher (pg_cron / scheduled Edge Function) and the Expo **push-send**
      from a server. (§4.6)
- [x] ✅ **C7. Notifications center + push.** `expo-notifications` + `NotificationsProvider`;
      `device_push_tokens` table + `register_push_token` / `get_my_notifications` /
      `mark_notification_read` / `mark_all_notifications_read` RPCs; notification center
      `app/notifications.tsx` (reads `in_app_notifications`), permission-priming banner, unread badge
      on Account. *`expo-notifications` is **lazy-loaded** (guarded by `pushSupported`) — it throws on
      import in Expo Go (SDK 53+ removed remote push), so it never evaluates there. Token registration
      works only in a dev build (+ EAS projectId); server push-send is ops. The notification
      list/read + center work everywhere.*
- [x] ✅ **C8. Listing detail depth.** Share sheet (native `Share`), report action, similar-listings
      rail, and a demotion notice (§5.3) on the listing screen. (Amenities were already rendered.)
      *Report is a client ack — add a backend `report` table/RPC later.*
- [x] ✅ **C9. Pull-to-refresh + virtualization.** `ListingsProvider.reload()` (awaitable);
      `RefreshControl` on Explore/Search/Favorites; Search + Favorites converted to `FlatList`.
      (Explore stays a curated `ScrollView`; infinite scroll deferred until data volume warrants it.)

## Phase D — Data, media & resilience

- [ ] 🟡 **D1. Cloudflare R2 media (§5.6).** Client seam done: `resolveMediaUrl()` in listings-repo
      resolves bare object keys via `EXPO_PUBLIC_MEDIA_CDN_BASE` and passes absolute URLs through, so
      the app is R2-ready. Remaining (ops/backend): stand up R2 + CDN, point `ListingMedia.storage_url`
      at it, and apply the pending `sort_order` migration (see A6) for gallery ordering.
- [x] ✅ **D2. Offline & error handling.** Listings are cached to AsyncStorage on success and reused
      when offline (real data, not samples); `ListingsProvider` exposes `error`; a global offline
      `NetworkBanner` (expo-network) and an Explore retry banner surface failures instead of silent
      catches.
- [x] ✅ **D3. Loading skeletons.** `Skeleton` / `PropertyCardSkeleton` replace the spinners on
      Explore and the listing detail. (Search hydrates at launch, so it shows results immediately.)
- [ ] 🟡 **D4. Environment config.** `.env.example` documents the `EXPO_PUBLIC_*` model + the CDN var;
      per-environment (dev/staging/prod) config is done via **EAS build profiles** (`eas.json`
      `build.<profile>.env`) — that file lands with **G2**.

## Phase E — Quality & correctness

- [ ] 🟡 **E1. i18n (en/am).** Foundation done: `LocaleProvider` (`useTranslation().t`) with
      `expo-localization` device detection + AsyncStorage persistence + live switching; en/am
      catalog in `src/i18n/messages.ts`; wired into the tab bar + an Account language switcher.
      Remaining: incremental `t()` rollout across the remaining screens (missing keys fall back to
      English). Ethiopian number formatting already Intl-free (`groupThousands`).
- [ ] 🟡 **E2. Accessibility.** Interactive elements already carry roles/labels; added image `alt`
      text (cards, gallery). Remaining: full audit of contrast / touch targets / dynamic type +
      screen-reader testing.
- [x] ✅ **E3. Automated tests.** Jest configured (minimal node/babel-jest config — jest-expo
      targets jest 29 and conflicts with RN 0.86's jest 30); **35 unit tests across 6 suites**
      (format, phone, date, listing filters, search filters, application status) — all green via
      `npm test`. Component/E2E (RNTL/Maestro) remain.
- [x] ✅ **E4. Form validation polish.** Disabled-until-valid submit on the Contact Agent sheet,
      sign-in, and verify screens; text-only searches are now saveable (`filtersAreEmpty` fix).

## Phase F — Observability & security

- [ ] 🟡 **F1. Crash + error reporting.** Provider-agnostic `captureError` seam (`src/lib/telemetry.ts`)
      + a root **ErrorBoundary** (`src/components/error-boundary.tsx`, exported from `_layout`, inline
      styles so it survives provider failures). Remaining (ops): wire the Sentry SDK + DSN + source
      maps — needs a dev build for native crash reporting.
- [ ] 🟡 **F2. Product analytics.** Typed `trackEvent` seam + instrumented events: `listing_viewed`,
      `contact_agent_submitted`, `search_saved`, `sign_in_started`. Remaining (ops): forward to a
      provider (PostHog/Amplitude/Firebase).
- [x] ✅ **F3. Secrets & RLS review.** A5 lockdown + a reusable audit script (`db/f3-security-audit.sql`),
      run & passing: anon SELECT = only the 2 `mobile_*` views, `profiles.phone_number` leak = 0, RLS
      on all 4 user-owned tables, per-user policies intact. App ships only the anon key. (Base-table
      RLS for portal-written tables remains a web-team decision.)
- [x] ✅ **F4. Guest data compliance (§6.3).** 90-day TTL (guest cache) + a **comprehensive** "Clear my
      saved info" that wipes favorites, contact info, applications, saved searches, and the listings
      cache **and** resets the in-memory providers; PDP-aligned Privacy Policy screen (see G6).

## Phase G — Release & ops

- [ ] 🟡 **G1. App identity.** Display name **KirayLink**, bundle id `com.kiraylink.app` (iOS +
      Android) set in app.json. Remaining (design): final icon / adaptive-icon / splash artwork
      (currently the Expo template defaults).
- [x] ✅ **G2. EAS Build/Submit.** `eas.json` with development / preview / production profiles +
      channels + remote app-version + auto-increment; `.npmrc` (`legacy-peer-deps=true`) so
      `npm ci`/EAS installs resolve. Running `eas build`/`submit` (accounts, signing) is ops.
- [ ] 🟡 **G3. Deep links.** `scheme: "kiraylink"`, iOS `associatedDomains`, Android verified
      `intentFilters` for `kiraylink.com` set in app.json. Remaining (ops): own the domain + host the
      `apple-app-site-association` / `assetlinks.json` files.
- [ ] 🟡 **G4. OTA updates.** `expo-updates` installed + `runtimeVersion.policy = appVersion`;
      channels defined in `eas.json`. Remaining (ops): `eas update:configure` (sets the update URL)
      and publishing via `eas update`.
- [x] ✅ **G5. CI/CD.** `.github/workflows/mobile-ci.yml` — on `marketplace-app/**` changes: install,
      generate router types + bundle smoke test (`expo export`), **type-check + lint + test**.
- [ ] 🟡 **G6. Store readiness.** Real **Privacy Policy** and **Terms & Conditions** screens
      (`app/legal.tsx`, wired from Account) with the anti-bypass + PDP/guest-data language. Remaining
      (ops/design): screenshots, store descriptions, privacy nutrition labels, legal review.

## Phase H — 2026 UI overhaul polish

> Gaps from the "hyper-modern UI" pass. All four are **non-breaking** enhancements over the
> current, working screens — do them independently. Deps for every item are already installed
> (`react-native-reanimated`, `@shopify/flash-list`, `@gorhom/bottom-sheet`, `nativewind`).

- [x] ✅ **H1. Collapsible listing detail.** `app/listing/[id].tsx` uses a plain `ScrollView`
      with a static gallery header and pinned header controls. **The Reanimated
      `Animated.ScrollView` + `useScrollOffset` parallax was removed** — it hard-crashed the app
      (native, no JS error) on every listing open **in Expo Go**: the scroll-event worklet
      registration path (`useEvent`/`registerForEvents`) is not viable there. Reintroduce the
      parallax only behind a JS `onScroll` handler or in a dev build, never `useScrollOffset` in
      Expo Go. New
      `components/ui/collapsible.tsx` accordion (UI-thread `withTiming` height/opacity + rotating
      chevron, driven by React state so no shared-value mutation) wraps Description + Amenities.
      Sticky contact bar + anti-leakage gate untouched. tsc + eslint clean, 35 tests green.
- [x] ✅ **H2. Range sliders in Filters.** New `components/ui/range-slider.tsx` — a dual-handle
      slider on Reanimated + gesture-handler (no new dep): handle positions live as 0..1 fractions in
      shared values (survive track re-measure), drags run on the UI thread, labels update live via a
      localized `runOnJS`, and `onChange` commits only on release. Uses the `.set()/.get()` shared-
      value API to stay clear of the react-compiler immutability lint, and the sheet's `Modal` now
      wraps its content in its own `GestureHandlerRootView` (gestures don't cross the RN modal
      boundary otherwise). `filters-sheet.tsx` swaps the numeric price inputs for the slider **and
      adds a Size (m²) range**; bounds are derived from live data in `search.tsx` and passed in.
      Added `areaMin/areaMax` through `SearchFilters` → `ListingQuery`/`matches`, `countActiveFilters`,
      `describeFilters`, and the Saved-Searches (de)serialization (C4). Track-end values map to "no
      bound" so the active-count stays honest; "Clear all" remounts the sliders via a reset key.
      tsc + eslint clean, 37 tests green (+2 area cases).
- [x] ✅ **H3. Dark Mode.** Full light/dark system. `tailwind.config.js` gets `darkMode: 'class'`
      and every color resolves from CSS vars (`rgb(var(--x) / <alpha>)`); `theme/tokens.ts` is the
      single source (`lightHex`/`darkHex` → `lightVars`/`darkVars` for classes + `lightColors`/
      `darkColors` for runtime Lucide/gradient/native props via `useThemeCo
      lors()`). `ThemeProvider`
      restores the persisted preference (AsyncStorage, mirrors `LocaleProvider`), injects the active
      var set at the root with NativeWind `vars()`, and flips the `StatusBar`; Account has a
      system/light/dark segmented toggle (en+am). `global.css` seeds the light vars as `:root`
      defaults so first paint is correct. Also made the Leaflet WebViews theme-aware — `map.tsx` +
      `discovery-map.tsx` swap in CartoDB `dark_all` tiles + a dark backdrop/pill styling, and the
      pills floating over the map (Explore top bar, map back-bar) moved off hardcoded `bg-white/95`
      to `bg-card-bg/95` so their `text-ink` stays legible. Overlays over photos (favorite buttons,
      gallery dots, modal scrims) intentionally keep `bg-white/*`. tsc + eslint clean, 37 tests green.
- [x] ✅ **H4. FlashList swap.** All three card feeds now render on `@shopify/flash-list` v2:
      Favorites + Search use `FlashList`; Explore's draggable feed is a plain `FlashList` with
      `renderScrollComponent={useBottomSheetScrollableCreator()}` — the current, non-deprecated
      bottom-sheet integration (the old `BottomSheetFlashList` wrapper is deprecated). The bridge
      routes FlashList through the sheet's scroll/gesture handling, so drag/scroll hand-off is
      preserved. v2 is the
      RecyclerView rewrite: no `estimatedItemSize` required, and since it recycles rows the
      container `gap` is no longer honored between them — each feed swaps `contentContainerStyle`
      gap for a 16px `ItemSeparatorComponent` (Search also restores the header/first-card gap via
      `ListHeaderComponentStyle`). `refreshControl`, `keyExtractor`, `ListEmptyComponent`, and the
      staggered `PropertyCard` entrance animations carry over unchanged. tsc + eslint clean, 37
      tests green, and `expo export` (the CI bundle smoke test) succeeds — confirms FlashList +
      the bottom-sheet integration resolve and bundle.

> **Intentional deviation (not a gap):** `react-native-maps` is *deliberately not installed* — the
> map uses Leaflet-in-`react-native-webview` (see C5) because native maps need a dev build and break
> Expo Go. Only revisit if the project moves off Expo Go.

---

## Out of scope for the tenant mobile app (belongs to portal/web)

Commission & payout state machine (§3), dispute resolution (§2.7.2), lease-renewal engine
(§2.7.1), admin hierarchy management, broker/owner listing creation & boost purchase, ownership
verification review. Surface read-only status in the app where relevant, but the workflows live
in the portal.

---

## Suggested next 3 (highest leverage)

1. **B1** — OTP delivery config (SMS gateway + email `{{ .Token }}`) so sign-in works on a device.
2. **C2** — move showings to `showing_requests` server-side now that A1 gives every user a profile.
3. **A4** — expand real listing data + view fields (lat/lng) to unblock the map (C5).

_(Done: A1 profiles-on-signup, A2 submit_lead RPC, C1 lead wiring, A5 anon PII lockdown.)_
