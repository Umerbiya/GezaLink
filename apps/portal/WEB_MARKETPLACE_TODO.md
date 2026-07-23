# Web Marketplace — Execution Tracker

Companion to `WEB_MARKETPLACE_PLAN.md`. One checkbox per shippable unit, ordered by dependency.
Status: ⬜ not started · 🟡 in progress · ✅ done · ⛔ blocked

---

## P0 — Route Split, i18n & App-Shell Architecture

- [x] ✅ **0.1** Add deps (`next-intl`, `@tanstack/react-query`, `zustand`) to `apps/portal/package.json`; `pnpm install`.
- [x] ✅ **0.2** Wire the `next-intl` plugin in `apps/portal/next.config.ts`.
- [x] ✅ **0.3** Create `src/i18n/routing.ts` (locales `['en','am']`, `defaultLocale 'en'`, `localePrefix 'always'`) + `src/i18n/request.ts`.
- [x] ✅ **0.4** Seed `messages/en.json` + `messages/am.json` (recover from deleted public-web via git; restructure by namespace).
- [x] ✅ **0.5** Create `app/[locale]/layout.tsx` provider stack (NextIntl → Theme → Query → GuestStoreHydrator → AuthSyncListener → AuthModalHost). Placeholders where P2 fills in.
- [x] ✅ **0.6** Relocate admin: `app/(portal)/dashboard/*` → `app/[locale]/admin/dashboard/*`; `app/(portal)/unauthorized` too.
- [x] ✅ **0.7** Relocate auth: `app/auth/*` → `app/[locale]/(auth)/*`.
- [x] ✅ **0.8** Codemod internal links/redirects to locale-aware `Link`/`useRouter` from `@/i18n/routing`; fix `/dashboard` → `/admin/dashboard` prefixes.
- [x] ✅ **0.9** Rewrite `src/proxy.ts`: locale strip, public allow-list (skip role fetch), `/admin` role gate re-prefixed, scraper-UA block, matcher update.
- [x] ✅ **0.10** Stub `app/[locale]/(public)/layout.tsx` (header + locale switcher + footer) and placeholder `page.tsx`.
- [x] ✅ **0.11** TanStack Query SSR hydration boundary; verify no hydration warnings.
- [x] ✅ **0.12** Gate: `pnpm type-check` + `pnpm lint` clean; admin RBAC verified on `/en/admin/dashboard` + `/am/...`; `/en` public shell renders with zero role lookups (network trace).

## P1 — Public Marketplace, Guest Browsing & Local Stores

- [x] ✅ **1.1** `components/marketplace/*` primitives (PropertyCard, PropertyGrid, FilterSheet, ListingGallery, SearchBar, SortMenu, RangeSlider, FilterChips, Skeletons).
- [x] ✅ **1.2** Home `page.tsx` — SSR featured/boosted rail + entry points.
- [x] ✅ **1.3** `/listings` results — filters in `searchParams`, SSR first page + `useInfiniteQuery` over `searchListings`.
- [x] ✅ **1.4** `/listings/[id]` detail — SSR `getListingDetail` + `getSimilarListings`, gallery, amenities, map, sticky gated CTA.
- [x] ✅ **1.5** `/map` — `getListingsInBounds` on viewport move (clustering polished in P4).
- [x] ✅ **1.6** `lib/guest-storage.ts` — envelopes + 90-day TTL + SSR guard + quota safety.
- [x] ✅ **1.7** Zustand stores — favorites, saved-searches (auto-name), recently-viewed, contact-info.
- [x] ✅ **1.8** `<FavoriteButton/>` (client-only hydration), `/favorites`, `/saved-searches`, recently-viewed rail.
- [x] ✅ **1.9** Loading/empty/error states (skeletons) across the surface.
- [~] 🟡 **1.10** Gate: type-check + build PASS. Lighthouse/a11y/no-hydration-mismatch not yet runtime-verified (no browser in env) — verify on next `pnpm dev:portal`.

## P2 — Gated Conversion Interceptor & Backend Sync Engine

- [x] ✅ **2.1** `RecentlyViewed` Prisma model + migration; `pnpm db:generate`.
- [x] ✅ **2.2** `public/saved-searches.ts` (sync/list/create/delete) — idempotent, FK-filtered, session-guarded; register export.
- [x] ✅ **2.3** `public/recently-viewed.ts` (sync/record/list) — same guarantees; register export.
- [x] ✅ **2.4** `lib/sync/orchestrator.ts` + `<AuthSyncListener/>` (parallel sync, write-then-clear, retry, adoption sync, cache invalidation, double-fire guard).
- [x] ✅ **2.5** `hooks/use-gated-action` + `stores/auth`+`auth-modal` + `<AuthModalHost/>` (OTP phone→code→name), replay on success. Intent kept in-memory (modal is navigation-free, so no sessionStorage round-trip needed).
- [x] ✅ **2.6** Gated ContactCard: click→auth→`submitLead`→reveal routed WhatsApp/Telegram (per approved flow #3 — gated before contact, identity from profile; no pre-auth guest form).
- [x] ✅ **2.7** "Clear my saved info" control + TTL enforcement in guest settings.
- [x] ✅ **2.8** Gate: type-check + full `next build` PASS (confirmed via the P3 build of the same codebase — 145 pages, exit 0). Behavioral sync/replay gates still want a runtime/browser smoke test on `pnpm dev:portal`.

## P3 — GezaLink Platform Pages & Agent Contact Flows

- [x] ✅ **3.1** `company/*` — About, Contact, Terms, Privacy, FAQ (bilingual titles, inline content, Organization/FAQPage/ContactPoint JSON-LD, generateMetadata).
- [x] ✅ **3.2** Tenant `account/*` — gated layout+nav+sign-out, overview, my-enquiries (getTenantLeads), profile edit + account deletion. Favorites/saved-searches linked. Proxy gates /account+/owner (cheap cookie check).
- [~] 🟡 **3.3** Owner `/owner` dashboard (getOwnerListings + status) + become-a-lister intro, gated by is_owner. Full web create-with-media/verification wizard routed to mobile app for now — scoped as a follow-up (signed-URL uploads + ownership doc + sub-city source needed).
- [~] 🟡 **3.4** Contact reveal via routed WhatsApp/Telegram DONE (P2, submitLead). Dedicated showing-scheduler flow (public/showings) is a follow-up.
- [x] ✅ **3.5** Gate: type-check + full `next build` PASS (145 pages, exit 0). Platform pages bilingual + indexable; sitemap lands in P4.

## P4 — 2026 Web Polish (SEO/ISR, JSON-LD, PWA, Map Clustering, Skeletons)

- [x] ✅ **4.1** `sitemap.ts` (dynamic, per-locale + hreflang alternates, from getAllActiveListingIds) + `robots.ts` (disallow /admin,/account,/owner,/auth,/api) + `manifest.ts` + brand `icon.svg`.
- [x] ✅ **4.2** `metadataBase` + `generateMetadata` with canonical + hreflang on home + detail; OG/Twitter + per-listing OG image (listing photo). Dedicated `next/og` generated cards = follow-up.
- [x] ✅ **4.3** JSON-LD: RealEstateListing + BreadcrumbList (detail); Organization/FAQPage/ContactPoint (company).
- [~] 🟡 **4.4** Detail page ISR (`revalidate=300`, `skipSession` for the cacheable guest view). Tag-revalidation from admin listing edits (revalidateTag) = follow-up wiring in admin actions.
- [ ] ⬜ **4.5** Map clustering (supercluster) + draw-to-search — follow-up (needs ui-web ListingMap changes; map is functional without it).
- [~] 🟡 **4.6** PWA `manifest.ts` + installable icon DONE. Offline service worker/shell = follow-up.
- [x] ✅ **4.7** Amharic font (Noto Sans Ethiopic via `html:lang(am)`), `next/image` LCP priority on lead cards, route `loading.tsx` skeletons.
- [x] ✅ **4.8** search/detail Sentry spans (existing) + web-vitals (Sentry browser SDK auto) + sync-failure `captureMessage` in the orchestrator.
- [~] 🟡 **4.9** Gate: type-check + full build PASS (148 pages, exit 0); sitemap.xml/robots.txt/manifest.webmanifest emitted; JSON-LD + hreflang in SSR HTML. Rich-Results/Lighthouse/PWA-install scores need a running deployment to measure.
