# Web Marketplace — Execution Tracker

Companion to `WEB_MARKETPLACE_PLAN.md`. One checkbox per shippable unit, ordered by dependency.
Status: ⬜ not started · 🟡 in progress · ✅ done · ⛔ blocked

---

## P0 — Route Split, i18n & App-Shell Architecture

- [ ] ⬜ **0.1** Add deps (`next-intl`, `@tanstack/react-query`, `zustand`) to `apps/portal/package.json`; `pnpm install`.
- [ ] ⬜ **0.2** Wire the `next-intl` plugin in `apps/portal/next.config.ts`.
- [ ] ⬜ **0.3** Create `src/i18n/routing.ts` (locales `['en','am']`, `defaultLocale 'en'`, `localePrefix 'always'`) + `src/i18n/request.ts`.
- [ ] ⬜ **0.4** Seed `messages/en.json` + `messages/am.json` (recover from deleted public-web via git; restructure by namespace).
- [ ] ⬜ **0.5** Create `app/[locale]/layout.tsx` provider stack (NextIntl → Theme → Query → GuestStoreHydrator → AuthSyncListener → AuthModalHost). Placeholders where P2 fills in.
- [ ] ⬜ **0.6** Relocate admin: `app/(portal)/dashboard/*` → `app/[locale]/admin/dashboard/*`; `app/(portal)/unauthorized` too.
- [ ] ⬜ **0.7** Relocate auth: `app/auth/*` → `app/[locale]/(auth)/*`.
- [ ] ⬜ **0.8** Codemod internal links/redirects to locale-aware `Link`/`useRouter` from `@/i18n/routing`; fix `/dashboard` → `/admin/dashboard` prefixes.
- [ ] ⬜ **0.9** Rewrite `src/proxy.ts`: locale strip, public allow-list (skip role fetch), `/admin` role gate re-prefixed, scraper-UA block, matcher update.
- [ ] ⬜ **0.10** Stub `app/[locale]/(public)/layout.tsx` (header + locale switcher + footer) and placeholder `page.tsx`.
- [ ] ⬜ **0.11** TanStack Query SSR hydration boundary; verify no hydration warnings.
- [ ] ⬜ **0.12** Gate: `pnpm type-check` + `pnpm lint` clean; admin RBAC verified on `/en/admin/dashboard` + `/am/...`; `/en` public shell renders with zero role lookups (network trace).

## P1 — Public Marketplace, Guest Browsing & Local Stores

- [ ] ⬜ **1.1** `components/marketplace/*` primitives (PropertyCard, PropertyGrid, FilterSheet, ListingGallery, SearchBar, SortMenu, RangeSlider, FilterChips, Skeletons).
- [ ] ⬜ **1.2** Home `page.tsx` — SSR featured/boosted rail + entry points.
- [ ] ⬜ **1.3** `/listings` results — filters in `searchParams`, SSR first page + `useInfiniteQuery` over `searchListings`.
- [ ] ⬜ **1.4** `/listings/[id]` detail — SSR `getListingDetail` + `getSimilarListings`, gallery, amenities, map, sticky gated CTA.
- [ ] ⬜ **1.5** `/map` — `getListingsInBounds` on viewport move (clustering polished in P4).
- [ ] ⬜ **1.6** `lib/guest-storage.ts` — envelopes + 90-day TTL + SSR guard + quota safety.
- [ ] ⬜ **1.7** Zustand stores — favorites, saved-searches (auto-name), recently-viewed, contact-info.
- [ ] ⬜ **1.8** `<FavoriteButton/>` (client-only hydration), `/favorites`, `/saved-searches`, recently-viewed rail.
- [ ] ⬜ **1.9** Loading/empty/error states (skeletons) across the surface.
- [ ] ⬜ **1.10** Gate: full guest journey persists across refresh; no hydration mismatch; Lighthouse perf ≥ 85; a11y pass.

## P2 — Gated Conversion Interceptor & Backend Sync Engine

- [ ] ⬜ **2.1** `RecentlyViewed` Prisma model + migration; `pnpm db:generate`.
- [ ] ⬜ **2.2** `public/saved-searches.ts` (sync/list/create/delete) — idempotent, FK-filtered, session-guarded; register export.
- [ ] ⬜ **2.3** `public/recently-viewed.ts` (sync/record/list) — same guarantees; register export.
- [ ] ⬜ **2.4** `lib/sync/orchestrator.ts` + `<AuthSyncListener/>` (parallel sync, write-then-clear, retry, adoption sync, cache invalidation, double-fire guard).
- [ ] ⬜ **2.5** `lib/intent/*` + `useGatedAction` + `<AuthModalHost/>` (OTP modal), intent in `sessionStorage`, replay on success.
- [ ] ⬜ **2.6** Contact modal — guest submit (`submitLead`) + tracked reveal (`SystemConfiguration` links) + auto-fill.
- [ ] ⬜ **2.7** "Clear my saved info" control + TTL enforcement in guest settings.
- [ ] ⬜ **2.8** Gate: union merge (A,B + B,C → A,B,C), partial-failure keeps failed key, double-SIGNED_IN idempotent, gated action replays, adoption links prior lead.

## P3 — GezaLink Platform Pages & Agent Contact Flows

- [ ] ⬜ **3.1** `company/*` — About, Contact, Terms, Privacy, FAQ, Overview (bilingual, indexable, Organization JSON-LD).
- [ ] ⬜ **3.2** Tenant `account/*` — profile, leads, saved searches, favorites, showings, notifications, deletion.
- [ ] ⬜ **3.3** Owner `owner/*` — list-your-property wizard + media + verification + lifecycle (gated by `is_owner` + identity).
- [ ] ⬜ **3.4** Contact/showing flows wired to routing + WhatsApp/Telegram/phone deep-links.
- [ ] ⬜ **3.5** Gate: tenant + owner end-to-end journeys; platform pages bilingual + in sitemap.

## P4 — 2026 Web Polish (SEO/ISR, JSON-LD, PWA, Map Clustering, Skeletons)

- [ ] ⬜ **4.1** `app/sitemap.ts` (dynamic, per-locale + hreflang) + `app/robots.ts`.
- [ ] ⬜ **4.2** `generateMetadata` on all public routes (canonical, hreflang, OG/Twitter, `next/og` listing images).
- [ ] ⬜ **4.3** JSON-LD: `RealEstateListing`, `BreadcrumbList`, `Organization`.
- [ ] ⬜ **4.4** ISR + tag revalidation via `@Gezalink/api/cache-tags` on listing mutations.
- [ ] ⬜ **4.5** Map clustering (supercluster) + draw-to-search.
- [ ] ⬜ **4.6** PWA: `manifest.ts`, icons, offline shell/service worker.
- [ ] ⬜ **4.7** Perf: `next/image` LCP priority, route `loading.tsx` skeletons, font optimization (Latin + Ethiopic).
- [ ] ⬜ **4.8** Observability: search/detail Sentry spans, web-vitals, sync-failure alert.
- [ ] ⬜ **4.9** Gate: valid sitemap/robots, Rich Results pass, hreflang valid, Lighthouse SEO ≥ 95 + PWA installable + perf ≥ 90.
