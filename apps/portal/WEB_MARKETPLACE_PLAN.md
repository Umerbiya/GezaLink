# GezaLink Web — Unified Marketplace + Admin Portal Implementation Plan (2026)

**Author:** Principal Solutions Architect / Lead Full-Stack Engineer
**Target app:** `apps/portal` (Next.js 16.2, React 19.2, Tailwind 4, Supabase SSR)
**Status:** Approved specs — ready for execution
**Companion docs:** `project.md` (authoritative product spec — §2.6.x, §4.8, §6.3), `apps/portal/PORTAL_TODO.md`, `apps/portal/TO_BE_IMPLEMENTED.md`

---

## 0. Executive Summary

We are collapsing two apps into one. `apps/public-web` is being deleted (137 files staged for removal). Its
responsibility — the tenant-facing bilingual marketplace — moves into `apps/portal`, which today only serves the
admin dashboard. The result is a **single Next.js deployment** where:

- `/[locale]/(public)/…` — the public, SEO-first, guest-browsable property marketplace.
- `/[locale]/admin/…` — the existing RBAC-gated admin portal (today's `(portal)/dashboard/*`, relocated).

**The backend already exists.** `@Gezalink/api` ships a complete `public/*` server-action surface
(`search`, `map`, `listing-detail`, `leads`, `favorites`, `adoption-sync`, `auth`, `showings`, `tenant-account`,
`owner-*`, `broker*`). The `UserFavorite` and `SavedSearch` Prisma models are live, and `project.md` §2.6.8 / §6.3
already specify the guest→remote sync contract down to the exact `localStorage` keys. **This is a front-end build
against a settled backend**, not a data-layer project. Our job is a polished, production-grade web experience plus
three thin new server actions (guest saved-search sync, recently-viewed) and a small schema addition.

### What we are NOT doing
- Not resurrecting `apps/public-web` (rebuild fresh — approved).
- Not building a multi-agency broker directory ("Company Profile" = GezaLink platform pages — approved).
- Not adding a subdomain split (single deploy, route groups — approved).
- Not touching the financial/commission/payout engine (out of scope — owned by `TO_BE_IMPLEMENTED.md`).

---

## 1. Current-State Findings (the ground truth this plan is built on)

### 1.1 Backend server actions already in place (`packages/api/src/public/*`)

| Concern | Export | Signature / notes |
|---|---|---|
| Search | `searchListings(filters: SearchFilters, cursor?)` | `public/search.ts`. Cursor pagination, boosted/demoted ranking, rate-limited, `unstable_cache`. |
| Autocomplete | `searchAutocomplete(q)` | `public/search.ts`. |
| Map | `getListingsInBounds(bounds)` | `public/map.ts`. Viewport query for clustering. |
| Detail | `getListingDetail(id, { skipSession })`, `getSimilarListings(id)`, `getAllActiveListingIds()` | `public/listing-detail.ts`. Last one feeds `sitemap.ts` / SSG. |
| Favorites | `toggleFavorite(listingId)`, `syncGuestFavorites(listingIds[])`, `getUserFavorites()` | `public/favorites.ts`. **Sync already implemented** — FK-filters, idempotent upsert. |
| Leads / contact | `submitLead(input)`, `reUnlockContactLinks(listingId)` | `public/leads.ts`. Guest lead keyed by `prospect_contact` (phone). |
| Auth (OTP) | `requestOtpAction(phone)`, `verifyOtpAction(phone, token)`, `createTenantProfile(userId, fullName)` | `public/auth.ts`. |
| Adoption sync | `runHistoricalAdoptionSync()` | `public/adoption-sync.ts`. §2.6.5 — retroactively claims past guest leads/showings by phone on first auth. |
| Tenant account | `getTenantProfile`, `updateTenantProfile`, `getTenantLeads`, `requestAccountDeletion` | `public/tenant-account.ts`. |
| Showings | `public/showings.ts` | Showing-request lifecycle. |
| Owner / broker | `public/owner-*`, `public/broker*` | Listing submission, media, verification, finance (later phases). |

**Implication:** P1–P3 wire UI to these. The only new server-side code is guest **saved-search** sync,
**recently-viewed** persistence, and a **combined sync orchestrator**.

### 1.2 Data model (`packages/database/prisma/schema.prisma`)
- `UserFavorite (profile_id, listing_id, @@unique)` — live. Schema comment explicitly documents the §2.6.8.A sync event.
- `SavedSearch (profile_id, name, filters: Json, last_notified_at)` — live. Cron `notify-saved-searches` already consumes it.
- **No `RecentlyViewed` model** — new (see §7).
- **No `Company`/`Agency` model** — and none needed (platform pages are static/CMS-lite).

### 1.3 Routing / middleware
- Portal uses **`src/proxy.ts`** (Next 16 renamed `middleware` → `proxy`), NOT `middleware.ts`. It decodes the Supabase
  cookie without a network call, then does a raw REST role lookup, and enforces `ROUTE_RULES` prefix→roles.
- Current admin routes live in `apps/portal/src/app/(portal)/dashboard/*` and auth in `src/app/auth/*`.
- **No i18n today.** `next-intl` must be added; the deleted public-web's `en.json`/`am.json` are recoverable from git as a translation seed.

### 1.4 Product-spec contract (`project.md`) — bind the sync work to this
- **§2.6.8 Lazy Auth favorites:** guest favorite → `localStorage['Gezalink_guest_favorites']`; on login, bulk-insert into `UserFavorite`, then clear local cache.
- **§2.6.3 Guest contact auto-fill:** contact form caches Name/Phone/Email to `localStorage['Gezalink_guest_contact_info']`; signed-in users pull from `Profile` and ignore local.
- **§2.6.5 Historical Adoption:** on first auth, link past guest leads/showings by phone.
- **§6.3 Guest Data Lifecycle (compliance — Ethiopia PDPP):** (a) 90-day inactivity TTL on cached guest data; (b) explicit "Clear my saved info" action; (c) **clear local cache only after the backend write is confirmed** — never clear-then-write.

---

## 2. Target Architecture

### 2.1 Directory layout (single app, route groups under one `[locale]`)

```
apps/portal/src/
  proxy.ts                      # rewritten: locale + public/admin split + guest allowance
  i18n/
    routing.ts                  # next-intl: locales ['en','am'], defaultLocale 'en', localePrefix 'always'
    request.ts                  # getRequestConfig — loads messages/{locale}.json
  middleware helpers…
  app/
    layout.tsx                  # root <html> shell; theme + fonts only
    [locale]/
      layout.tsx                # NextIntlClientProvider + <Providers> (Query, stores, auth listener)
      (public)/                 # PUBLIC MARKETPLACE — no auth required
        layout.tsx              # public chrome: header, locale switcher, footer, auth modal host
        page.tsx                # home / discovery
        listings/
          page.tsx              # search results (SSR + filters in searchParams)
          [id]/page.tsx         # listing detail (ISR + generateMetadata + JSON-LD)
        map/page.tsx            # full-screen map search (clustering)
        favorites/page.tsx      # guest+auth favorites (client store hydrated)
        saved-searches/page.tsx
        account/…               # tenant dashboard (auth-gated by proxy)
        owner/…                 # "list your property" (auth + owner capability)
        company/                # GEZALINK PLATFORM PAGES (§Requirement 4)
          about/page.tsx
          contact/page.tsx
          terms/page.tsx
          privacy/page.tsx
          faq/page.tsx
      admin/                    # RELOCATED ADMIN PORTAL (was (portal)/dashboard/*)
        layout.tsx              # admin chrome + role gate
        dashboard/…             # users, brokers, listings, leads, showings, finance, …
      (auth)/                   # public auth screens (login/register/OTP/verify)
  components/
    marketplace/                # property cards, filter sheet, gallery, map, contact modal…
    admin/                      # existing admin components (moved)
    ui/                         # shared primitives (button, skeleton, badge, sheet…)
  stores/                       # Zustand guest stores (favorites, saved-searches, recently-viewed, contact-info)
  lib/
    sync/                       # orchestrator + onAuthStateChange wiring
    guest-storage.ts            # typed localStorage wrapper w/ TTL + schema versioning
```

**Rationale for one `[locale]` segment wrapping both `(public)` and `admin`:** locale is a cross-cutting concern
(admin staff also get `en`/`am`); keeping a single `[locale]` root avoids duplicate i18n providers and lets the
proxy reason about `pathname` after stripping exactly one locale prefix.

### 2.2 i18n (next-intl, `localePrefix: 'always'`)
- Add `next-intl` to `apps/portal/package.json`; wire the plugin in `next.config.ts`.
- `messages/en.json`, `messages/am.json` — seed from the deleted public-web's message files (git-recoverable), then
  restructure by namespace (`common`, `marketplace`, `listing`, `auth`, `account`, `admin`, `company`).
- Amharic: verify font stack (Noto Sans Ethiopic) and number/date formatting via `next-intl` formatters.
- `hreflang` alternates emitted in `generateMetadata` for every public route (see §9.1).

### 2.3 Proxy / routing rules (rewrite `src/proxy.ts`)
Order matters (first match wins). After stripping the locale prefix:

| Path (locale-stripped) | Access |
|---|---|
| `/`, `/listings`, `/listings/[id]`, `/map`, `/company/*` | **Public** — no session required. Guest allowed. |
| `/favorites`, `/saved-searches` | **Public shell** — renders guest state client-side; server calls no-op without session. |
| `/account/*` | Tenant session required → else redirect to `/(auth)/login?next=…`. |
| `/owner/*` | Tenant session **and** `is_owner` (or owner onboarding) → else gate. |
| `/admin/*` | `PORTAL_ROLES` only (existing `ROUTE_RULES`, re-prefixed from `/dashboard/*` to `/admin/dashboard/*`). |
| `/(auth)/*` | Public; redirect **staff** to `/admin`, **tenants** to `/account`. |

- Keep the existing cookie-decode + raw-REST role lookup (proven pattern). **Skip the role fetch entirely for public
  paths** — a network round-trip on every marketplace page view is unacceptable for SEO/latency. Only paths that
  require a session pay for the lookup.
- Add scraper-UA blocking on `/listings/[id]` (public-web previously did this; port the UA list).
- `config.matcher` must exclude `/_next`, `/api`, static assets, and the sitemap/robots/manifest routes.

### 2.4 App shell & providers
`[locale]/layout.tsx` mounts, in order:
1. `NextIntlClientProvider`
2. `ThemeProvider` (next-themes — already a dep)
3. `QueryClientProvider` (TanStack Query — **new dep**) with SSR-safe hydration
4. `<GuestStoreHydrator/>` — rehydrates Zustand stores from `localStorage` post-mount (avoids SSR mismatch)
5. `<AuthSyncListener/>` — the `onAuthStateChange` orchestrator (§3.4)
6. `<AuthModalHost/>` — single portal-mounted modal for the gated-conversion interceptor (§4)

---

## 3. State-Synchronization Architecture (the crucial subsystem)

Three guest datasets, one lifecycle: **Favorites**, **Saved Searches**, **Recently Viewed**. Plus a
non-syncing convenience cache: **Guest Contact Info** (§2.6.3, auto-fill only).

### 3.1 Storage layer — `lib/guest-storage.ts`
A single typed wrapper over `localStorage`, because raw access is where bugs live:
- **Namespaced keys** (spec-mandated exact names): `Gezalink_guest_favorites`, `Gezalink_guest_saved_searches`,
  `Gezalink_guest_recently_viewed`, `Gezalink_guest_contact_info`.
- **Envelope schema** per key: `{ v: number, updatedAt: ISO, lastActiveAt: ISO, data: T }`. `v` enables forward-compatible migrations.
- **90-day TTL (§6.3):** on read, if `now - lastActiveAt > 90d`, drop the payload and return empty. Touch `lastActiveAt` on every write.
- **SSR guard:** every method no-ops if `typeof window === 'undefined'`.
- **Quota safety:** wrap writes in try/catch; on `QuotaExceededError`, trim recently-viewed first (it's the most expendable), surface a non-blocking toast if favorites can't be saved.
- **Cross-tab:** emit via `storage` events; stores subscribe to reconcile.

### 3.2 Client stores — Zustand + `persist` (`stores/*`)
- `useFavoritesStore` — `Set<listingId>`, `toggle()`, `isFavorite()`, `hydrateFromServer(ids)`, `clear()`.
- `useSavedSearchesStore` — `SavedSearchDraft[]` with **auto-naming** (§3.5).
- `useRecentlyViewedStore` — capped ring buffer (max 50), most-recent-first, dedup by `listingId`.
- `useContactInfoStore` — `{ name, phone, email }`, auto-fill only, never synced (server has the profile).

All use the `persist` middleware pointed at the `guest-storage` wrapper (custom `StateStorage` adapter) so TTL and
enveloping are centralized. **Server state (once authed) is TanStack Query** — the store's job flips from
source-of-truth to optimistic overlay.

### 3.3 SSR / hydration discipline (avoids the classic mismatch)
- Listing cards render **server-side** for SEO with the heart in a **neutral/unknown state** (no fill).
- A client-only `<FavoriteButton listingId>` reads the store **after mount** (`useEffect`/`useSyncExternalStore`) and
  fills the heart. First paint is deterministic (server) → no `useLayoutEffect` warning, no flash of wrong state.
- Never read `localStorage` during render. Only in effects / event handlers.

### 3.4 The Sync Event — `lib/sync/orchestrator.ts` + `<AuthSyncListener/>`
Subscribes to Supabase `onAuthStateChange`. On `SIGNED_IN` (and once on initial load if a session already exists):

```
1. Read local envelopes: favorites[], savedSearches[], recentlyViewed[]  (via guest-storage)
2. If all empty → skip to step 6.
3. Fire, in parallel, idempotent server actions:
     - syncGuestFavorites(favoriteIds)                 // EXISTS — public/favorites.ts
     - syncGuestSavedSearches(savedSearchDrafts)       // NEW    — public/saved-searches.ts (§7)
     - syncGuestRecentlyViewed(recentlyViewedIds)      // NEW    — public/recently-viewed.ts (§7)
4. Await all. Each returns { data: { synced }, error }.
5. For each action that returned error === null:  clear ONLY that key from localStorage.  // §6.3: write-then-clear
   For any that errored: KEEP local data, schedule one retry on next app load, log to Sentry.
6. runHistoricalAdoptionSync()                         // EXISTS — links past guest leads/showings by phone
7. Invalidate TanStack Query caches: ['favorites'], ['saved-searches'], ['recently-viewed'].
8. Refetch server truth → hydrateFromServer() flips stores into overlay mode.
```

**Merge semantics = union, never overwrite.** All three sync actions use `upsert … onConflict(profile_id, X)`
(favorites already does). A guest who already had server favorites on another device gets the union — no data loss in
either direction. `syncGuestFavorites` already FK-filters invalid listing IDs; the two new actions must do the same.

**Idempotency & double-fire:** `onAuthStateChange` can fire multiple times (token refresh emits `SIGNED_IN` in some
flows). Guard with an in-memory `syncInFlight` flag + a per-session `sessionStorage` "synced-at" marker so we don't
re-run the union on every token refresh.

### 3.5 Saved-search auto-naming (§Requirement 6)
Guests can save a search without typing a name. Generate a deterministic, human-readable name from the filter set,
localized:
- `en`: "Apartments for rent in Bole · 2+ bed · under 40k"
- `am`: same via `next-intl` message with ICU pluralization.
Algorithm: purpose + property_type(s) + sub-city name + salient numeric bounds, truncated. Store the generated name so
the server row (`SavedSearch.name` is required) is satisfied on sync. User can rename later.

### 3.6 Guest contact info (§2.6.3) — auto-fill, not sync
- On lead submit as guest → cache `{ name, phone, email }`.
- Next contact form (any listing) → pre-fill from cache.
- On auth → **ignore** local; pull from `Profile`, render fields as pre-verified/read-only.
- Covered by the same 90-day TTL and the explicit "Clear my saved info" control (§6.3).

### 3.7 Failure matrix
| Scenario | Behavior |
|---|---|
| Sync action errors | Keep local key, retry next load, Sentry breadcrumb. Never data loss. |
| Partial success (favorites ok, saved-searches fail) | Clear only the succeeded key. |
| Offline at sign-in | Stores stay in guest mode; orchestrator retries on reconnect (`navigator.onLine` + focus). |
| Listing deleted between favorite and sync | FK-filtered server-side → silently dropped from server set; local heart reconciles on next refetch. |
| Quota exceeded | Trim recently-viewed, preserve favorites/saved-searches, toast if still failing. |
| Two tabs, sign in on one | `storage` event + BroadcastChannel notifies the other tab to refetch. |

---

## 4. Gated Conversion Interceptor (§Requirement 4)

High-intent actions (Contact Agent, Call, WhatsApp/Telegram reveal, Request Showing, Save Search-to-account) are gated
for guests. The pattern is **intent-capture → auth → replay**, with the full contract already specified in
`project.md` §2.6 (guest can submit a lead *without* auth, but revealing direct contact links + logging to the
authenticated dashboard is the conversion moment).

### 4.1 Mechanism — `lib/intent/`
```ts
type PendingIntent =
  | { kind: 'contact'; listingId: string; payload: LeadInput }
  | { kind: 'reveal-contact'; listingId: string }
  | { kind: 'request-showing'; listingId: string; slot?: string }
  | { kind: 'save-search'; draft: SavedSearchDraft }
```
- `useGatedAction(intent)` — if session exists, run immediately; else `openAuthModal({ intent })`.
- `<AuthModalHost/>` renders the OTP flow (`requestOtpAction`/`verifyOtpAction` + `createTenantProfile`) as a **modal
  overlay**, not a route push — the user never loses their place on the listing.
- On successful auth, the orchestrator's sync runs first (§3.4), then the pending intent is **replayed**: e.g.
  `submitLead(payload)` → then reveal WhatsApp/Telegram/phone from `SystemConfiguration`
  (`company_whatsapp`, `company_telegram`).
- Intent is persisted in `sessionStorage` so a full-page auth fallback (older browsers / redirect flows) still replays.

### 4.2 Contact-reveal specifics (managed marketplace)
- Guest submits lead → `submitLead` commits a `Lead` keyed by phone (allowed **without** auth per §2.6). Contact links
  unlock immediately, and the "create an account to track this" prompt appears (§2.6.4).
- For the **authenticated** dashboard trail + historical adoption, the reveal-with-tracking path routes through the
  modal. Direct links (WhatsApp/Telegram/phone) come from `SystemConfiguration`, not from broker PII — consistent with
  the managed-marketplace routing model.
- Respect existing lead-velocity limiting (device-id / rate-limit in `public/rate-limit.ts` + `public/leads.ts`).

---

## 5. Company / Platform Pages (§Requirement 4 — GezaLink pages)

Static, SEO-optimized, bilingual pages under `[locale]/(public)/company/*`: **About, Contact, Terms, Privacy, FAQ,
Platform Overview.** Content in `messages/*.json` (or MDX if editorial cadence warrants). Contact page posts to a
lightweight support-lead action (reuse `submitLead` semantics or a dedicated support endpoint). All indexable, in
sitemap, with Organization JSON-LD on About/Contact.

---

## 6. Phased Execution Plan

Legend: ⬜ not started · 🟡 in progress · ✅ done. Each phase is shippable and gated by acceptance criteria.

### **P0 — Route Split, i18n & App-Shell Architecture**
*Goal: portal boots as a bilingual two-surface app; admin works exactly as before under `/admin`; a blank public shell renders.*

- ⬜ Add deps: `next-intl`, `@tanstack/react-query`, `zustand`. Wire `next-intl` plugin in `next.config.ts`.
- ⬜ Create `src/i18n/routing.ts` + `request.ts`; seed `messages/en.json` + `am.json` from git-recovered public-web files.
- ⬜ Introduce `app/[locale]/layout.tsx` with the provider stack (§2.4).
- ⬜ **Relocate admin:** move `app/(portal)/dashboard/*` → `app/[locale]/admin/dashboard/*`; move `app/auth/*` → `app/[locale]/(auth)/*`. Update all internal links/redirects to be locale-aware (`useRouter` + `Link` from `@/i18n/routing`).
- ⬜ **Rewrite `src/proxy.ts`** per §2.3: locale handling, public allow-list, `/admin` role gate re-prefixed, skip role-fetch on public paths, scraper-UA block, matcher update.
- ⬜ Stub `app/[locale]/(public)/layout.tsx` (header + locale switcher + footer) and a placeholder `page.tsx`.
- ⬜ Set up TanStack Query SSR hydration boundary; verify no hydration warnings.
- **Acceptance:** `/en/admin/dashboard` and `/am/admin/dashboard` load with correct RBAC; unauth staff bounce to login; `/en` renders the public shell for guests with zero role lookups (verify in network trace); `pnpm type-check` + `pnpm lint` clean; existing admin e2e paths unbroken.

### **P1 — Public Marketplace, Guest Browsing & Local Stores**
*Goal: a guest can discover, filter, view, favorite, save searches, and see recently-viewed — all without an account.*

- ⬜ Build `components/marketplace/*`: `PropertyCard`, `PropertyGrid`, `FilterSheet` (mirror mobile `filters-sheet.tsx`), `ListingGallery`, `SearchBar`, `SortMenu`, `RangeSlider`, `FilterChips`, `Skeleton` variants. Port UX/IA from `marketplace-app` (property-feed-card, image-carousel, discovery-map) — **rebuild for web**, do not import RN.
- ⬜ Home `page.tsx`: featured/boosted rail, category entry points, popular sub-cities — SSR via `searchListings`.
- ⬜ Results `/listings`: filters serialized to `searchParams` (shareable/SEO URLs), SSR first page + cursor "load more" via TanStack Query `useInfiniteQuery` against `searchListings`.
- ⬜ Detail `/listings/[id]`: SSR via `getListingDetail` (+ `getSimilarListings`), gallery, amenities, map, sticky contact CTA (gated). ISR (§9).
- ⬜ Map `/map`: `getListingsInBounds` on viewport move; clustering (P4 polish, functional here).
- ⬜ Implement `lib/guest-storage.ts` (envelopes + TTL + SSR guard + quota) and the three Zustand stores + `useContactInfoStore`.
- ⬜ `<FavoriteButton/>` (client-only hydration), `/favorites` page (guest store → grid), `/saved-searches` page with auto-naming, recently-viewed rail on home/detail.
- ⬜ Loading/empty/error states everywhere (skeletons, not spinners).
- **Acceptance:** full guest journey works with `localStorage` only; refresh preserves favorites/saved-searches/recently-viewed; no SSR hydration mismatch (React strict + prod build clean); Lighthouse mobile perf ≥ 85 on results/detail; a11y pass (keyboard, focus, ARIA on cards/sheet).

### **P2 — Gated Conversion Interceptor & Backend Sync Engine**
*Goal: guest data merges into the profile on login; high-intent actions gate → auth → replay.*

- ⬜ Schema: add `RecentlyViewed` model + migration (§7); `pnpm db:generate`.
- ⬜ New server actions: `public/saved-searches.ts` (`syncGuestSavedSearches`, `listSavedSearches`, `createSavedSearch`, `deleteSavedSearch`) and `public/recently-viewed.ts` (`syncGuestRecentlyViewed`, `recordView`, `listRecentlyViewed`) — all idempotent, FK-filtered, session-guarded. Register in `packages/api/package.json` exports.
- ⬜ `lib/sync/orchestrator.ts` + `<AuthSyncListener/>` implementing §3.4 (parallel, write-then-clear, retry, adoption sync, cache invalidation).
- ⬜ `lib/intent/*` + `useGatedAction` + `<AuthModalHost/>` (OTP modal via `public/auth.ts`), intent persisted to `sessionStorage`, replay on success.
- ⬜ Contact modal: guest submit path (`submitLead`, no auth) + tracked path (auth → reveal `SystemConfiguration` links); contact-info auto-fill (§3.6).
- ⬜ Explicit "Clear my saved info" control + 90-day TTL enforcement surfaced in guest settings (§6.3).
- **Acceptance:** sign-in merges all three datasets as a union with zero loss (test: guest favorites A,B + existing server favorites B,C → result A,B,C); partial-failure keeps only failed key local; double `SIGNED_IN` doesn't double-run; gated Call/Contact opens modal, auth completes, and the *original* action replays (lead logged + links revealed); adoption sync links a prior guest lead by phone.

### **P3 — GezaLink Platform Pages & Agent Contact Flows**
*Goal: institutional pages + the complete authenticated tenant/owner surface.*

- ⬜ `company/*` pages (About, Contact, Terms, Privacy, FAQ, Overview) — bilingual, indexable, Organization JSON-LD.
- ⬜ Tenant `account/*`: profile, my leads (`getTenantLeads`), saved searches, favorites, showings (`public/showings.ts`), notifications (`public/notifications.ts`), account deletion (`requestAccountDeletion`).
- ⬜ Owner surface `owner/*`: "list your property" wizard (`public/owner-listings.ts`, `owner-media`, `owner-verification`, `owner-lifecycle`), gated by `is_owner` capability + identity verification.
- ⬜ Contact/showing flows fully wired to routing + `SystemConfiguration` links; WhatsApp/Telegram/phone deep-links.
- **Acceptance:** a tenant can manage their whole footprint; an owner can submit + manage a listing end-to-end; platform pages render bilingually and are in the sitemap.

### **P4 — 2026 Web Polish (SEO/ISR, JSON-LD, PWA, Map Clustering, Skeletons)**
*Goal: enterprise finish + discoverability.*

- ⬜ `app/sitemap.ts` (dynamic, from `getAllActiveListingIds` + static routes, per-locale + hreflang), `app/robots.ts` (allow public, disallow `/admin`, `/account`, `/api`).
- ⬜ `generateMetadata` on every public route: titles, descriptions, canonical, `alternates.languages` (hreflang), OG/Twitter, per-listing OG images via `next/og`.
- ⬜ `RealEstateListing` / `Product` JSON-LD on detail; `BreadcrumbList`; `Organization` on company pages.
- ⬜ ISR/caching: detail pages `revalidate` + tag-based invalidation (`@Gezalink/api/cache-tags` already exists — hook listing mutations to `revalidateTag`).
- ⬜ Map clustering (supercluster) + draw-to-search; marker perf at city scale.
- ⬜ PWA: `manifest.ts`, icons, offline shell/service worker (public-web shipped a `sw.js` — reference), installability.
- ⬜ Performance: image sizing via Supabase CDN `remotePatterns` (already configured), `next/image` priority on LCP, route-level `loading.tsx` skeletons, font optimization (Latin + Ethiopic).
- ⬜ Analytics/observability: Sentry (already wired) spans on search/detail; web-vitals reporting.
- **Acceptance:** valid sitemap/robots; Rich Results test passes on detail; hreflang validates; Lighthouse SEO ≥ 95, PWA installable, perf ≥ 90 on key routes; tag-based revalidation confirmed after an admin listing edit.

---

## 7. Data-Model & Server-Action Additions

### 7.1 New Prisma model — `RecentlyViewed`
```prisma
model RecentlyViewed {
  id         String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  profile_id String   @db.Uuid
  profile    Profile  @relation(fields: [profile_id], references: [id], onDelete: Cascade)
  listing_id String   @db.Uuid
  listing    Listing  @relation(fields: [listing_id], references: [id], onDelete: Cascade)
  viewed_at  DateTime @default(now()) @db.Timestamptz(6)

  @@unique([profile_id, listing_id])   // upsert bumps viewed_at
  @@index([profile_id, viewed_at])
  @@map("recently_viewed")
  @@schema("public")
}
```
Add inverse relations on `Profile` and `Listing`. Migration name suggestion:
`YYYYMMDDHHMMSS_add_recently_viewed`. (Consider capping retention via the existing cron pattern, or trim on write to last 50 per profile.)

### 7.2 New server actions (mirror the shape of `public/favorites.ts`)
- `public/saved-searches.ts`: `syncGuestSavedSearches(drafts)`, `listSavedSearches()`, `createSavedSearch(draft)`, `deleteSavedSearch(id)`.
- `public/recently-viewed.ts`: `syncGuestRecentlyViewed(ids)`, `recordView(listingId)`, `listRecentlyViewed()`.
- Both: `'use server'`, `getServerSession()` guard, FK-filter listing IDs, idempotent `upsert`, `ServerActionResult`-style returns. Register in `packages/api/package.json` `exports`.

No other schema changes. Favorites, saved-searches storage, adoption sync, leads, OTP auth all already exist.

---

## 8. Cross-Cutting Concerns

### 8.1 Security
- Public paths must never trigger the admin role lookup (perf + attack-surface).
- `/admin/*` keeps the proven cookie-decode + REST role gate; re-verify prefixes after relocation.
- Guest sync actions are session-guarded server-side — a client can't write favorites for another profile (upsert keys on `session.user.id`, never a client-supplied `profile_id`). Audit the two new actions for this.
- Rate-limit guest lead/contact endpoints (existing `public/rate-limit.ts`); keep device-id velocity limiting.
- CSP/headers for the public surface; scraper-UA block on detail pages.

### 8.2 Compliance (Ethiopia PDPP — §6.3)
90-day TTL, explicit clear action, write-then-clear on sync, no indefinite guest retention. Privacy page documents guest caching.

### 8.3 Testing
- Unit (Vitest, already in `@Gezalink/api`): the two new sync actions (union semantics, FK-filter, idempotency), auto-naming, guest-storage TTL/envelope/quota.
- Component: `FavoriteButton` hydration (no SSR mismatch), FilterSheet, contact modal replay.
- Integration/e2e (Playwright — add): full guest→login→merge journey; gated action → auth → replay; partial-failure keeps local; double-SIGNED_IN idempotency; admin RBAC unaffected post-relocation.
- Type/lint gates in CI stay green each phase.

### 8.4 Observability
Sentry spans on `searchListings`/`getListingDetail` (search already instrumented); sync-orchestrator breadcrumbs; web-vitals; a sync-failure alert (guest data at risk).

### 8.5 Performance budget
SSR/ISR for indexable routes; TanStack Query for client fetches with cursor infinite scroll; `next/image` + Supabase CDN; skeletons over spinners; code-split the map + admin bundles away from the marketplace critical path.

---

## 9. SEO & Rendering Strategy (detail)

### 9.1 Rendering matrix
| Route | Strategy | Why |
|---|---|---|
| `/[locale]` home | SSR + short revalidate | Fresh boosted rail, still cacheable. |
| `/[locale]/listings` | SSR (first page) + client infinite | Indexable filtered URLs; deep pages client-fetched. |
| `/[locale]/listings/[id]` | **ISR** + tag revalidation | Best crawl + freshness; invalidate on admin edit via `cache-tags`. |
| `/[locale]/map` | Client (CSR) | Interactive; not primary SEO surface. |
| `/[locale]/company/*` | Static | Stable content. |
| `/[locale]/account`, `/owner`, `/admin` | Dynamic, `noindex` | Private. |

### 9.2 Structured data & metadata
- `RealEstateListing` JSON-LD (price, address/sub-city, images, beds/baths, area), `BreadcrumbList`, `Organization`.
- `generateMetadata` everywhere public: canonical + `alternates.languages` (en/am hreflang), OG/Twitter, `next/og` per-listing images.
- `sitemap.ts` (dynamic, per-locale) + `robots.ts`.

---

## 10. Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Admin relocation breaks RBAC/links | Do P0 as an isolated, fully-tested move; snapshot admin e2e before/after; re-verify every `ROUTE_RULES` prefix. |
| SSR/localStorage hydration mismatch | Server renders neutral heart; client-only hydration in effects; enforced lint rule against `localStorage` in render. |
| Sync data loss | Strict write-then-clear (§6.3), per-key partial handling, retry, Sentry alert. Never clear-then-write. |
| Double `SIGNED_IN` re-runs sync | In-flight flag + per-session marker. |
| i18n regressions in admin | Locale-aware `Link`/`useRouter` from `@/i18n/routing`; codemod internal hrefs; add missing-message CI check. |
| Public role-lookup latency | Proxy skips role fetch on public allow-list — verified in P0 acceptance. |
| Amharic rendering/formatting | Noto Sans Ethiopic, `next-intl` formatters, manual QA of numerals/dates. |

---

## 11. Sequencing & Dependencies

```
P0 (routing+i18n+shell)  ──►  P1 (public marketplace + guest stores)  ──►  P2 (sync + gated conversion)
                                                                             │
                                                    P3 (platform pages + account/owner) ◄─┘
                                                                             │
                                                                     P4 (SEO/ISR/PWA/polish)
```
P0 is a hard prerequisite for everything. P1 and the P2 stores can overlap once P0 lands. P4 polish can begin on any
route as soon as its P1/P3 version exists. The backend (`@Gezalink/api/public/*`) is ready today — no backend
milestone blocks the front-end critical path except the two thin sync actions + `RecentlyViewed` migration in P2.

---

## Appendix A — Reused vs. New

**Reused as-is (no changes):** `searchListings`, `searchAutocomplete`, `getListingsInBounds`, `getListingDetail`,
`getSimilarListings`, `getAllActiveListingIds`, `toggleFavorite`, `syncGuestFavorites`, `getUserFavorites`,
`runHistoricalAdoptionSync`, `submitLead`, `reUnlockContactLinks`, `requestOtpAction`, `verifyOtpAction`,
`createTenantProfile`, all `tenant-account`/`showings`/`owner-*`/`broker*` actions, `cache-tags`, `rate-limit`.

**New backend:** `RecentlyViewed` model + migration; `public/saved-searches.ts`; `public/recently-viewed.ts`.

**New frontend:** entire `[locale]/(public)/*` tree, `components/marketplace/*`, `stores/*`, `lib/guest-storage.ts`,
`lib/sync/*`, `lib/intent/*`, i18n setup, rewritten `proxy.ts`, `sitemap.ts`/`robots.ts`/`manifest.ts`, JSON-LD +
`generateMetadata`, PWA assets.

**Relocated:** `(portal)/dashboard/*` → `[locale]/admin/dashboard/*`; `auth/*` → `[locale]/(auth)/*`.
