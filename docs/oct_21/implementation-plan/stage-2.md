# Stage 2: functional completion

Goal: every route has metadata and graceful empty, loading, error and not-found states, the account area
is one shell, the site is fully bilingual, and the home page shows only real data.

## S2.1 Group-level boundaries (B1)
- `(public)/error.tsx`: generic `RouteError`, rendered inside the public chrome.
- `(public)/not-found.tsx`: branded 404 with search and "go home". It uses the existing `errors.notFound*` keys.
- `(public)/[...rest]/page.tsx`: calls `notFound()`, so unmatched URLs under `/{locale}/` get the branded 404 instead of Next's bare page. Static segments (`admin`, `auth`, `listings`, …) still win over the catch-all.

## S2.2 Metadata on every route (B2)
- New `lib/seo.ts`: `localeAlternates(locale, path)` (canonical plus hreflang) and `PRIVATE_ROBOTS` (`{ index: false, follow: false }`).
- Add `generateMetadata` to `/` (title and description), `/listings` (title from the filters: purpose, type, `q`; canonical without the cursor), `/map`, `/favorites`, `/saved-searches`, `/account`, `/account/profile`, `/owner`.
- `noindex` on `/account*`, `/offers*`, `/appointments*`, `/notifications`, `/owner`, `/favorites`, `/saved-searches`.
- Replace the three hand-built `alternates` blocks with the helper.

## S2.3 Server pages for favorites and saved searches (B3)
- Move the client bodies to `components/marketplace/favorites-view.tsx` and `saved-searches-view.tsx`. The `page.tsx` files become server components that export `generateMetadata`.

## S2.4 `(member)` account shell (B4)
- Create `(public)/(member)/layout.tsx`, which holds the auth guard and the sidebar from `account/layout.tsx`.
- Move `account/`, `offers/`, `appointments/` and `notifications/` under `(member)/`. The URLs are unchanged.
- Delete `account/layout.tsx`. Pages drop their own `mx-auto max-w-* px-*` wrappers because the shell owns the container.
- The guard's redirect keeps each page's own lapsed-session redirect (which carries the precise `redirect=`).
- **Verify:** `grep -rn "(public)/account\|(public)/offers\|(public)/appointments\|(public)/notifications" apps/portal` returns no stale import paths. Every account-nav link keeps the sidebar.

## S2.5 Loading states (B10)
- `(member)/loading.tsx` (page header plus list skeleton), `owner/loading.tsx`, `discounts/loading.tsx`.

## S2.6 Real home-page data (A1, B9)
- `packages/api/src/public/search.ts#getMarketplaceStats()`: `unstable_cache` for 10 minutes, returning `{ activeListings, verifiedListings, subCities }`, computed with `LISTING_DISCOVERABLE` (no hand-written visibility predicate). Errors are logged and return `null`.
- The home page shows the stats strip only when stats are present, and drops any figure that is 0. The fabricated "home seekers" and "response time" figures go away entirely.
- Delete the testimonials section and its sample data.
- With no featured listings, show an `EmptyState` with a "Browse all listings" link instead of a permanent skeleton.

## S2.7 Bilingual everywhere (B6, B7, C1, C2, C3)
- Move every hard-coded string listed in audit B6/B7 into the catalog: map controls, "Loading map…", the results count (ICU plural), "Clear filters", report reasons and their states, the hero chip, the footer trust line, and the JSON-LD breadcrumb names.
- Terms and privacy: move their sections into `company.terms.*` / `company.privacy.*` and render them from key lists.
- Listing meta description fallback: an ICU message.
- Correct the FAQ and contact copy to match the UI ("Talk to GezaLink", listing happens in the app).
- Write the new Amharic strings and list them in `docs/oct_21/amharic_review.md`.

## S2.8 Prune unused message keys (C4, D7)
- Remove the keys listed in audit C4 from both catalogs, after `grep` confirms they have no caller anywhere in `apps/portal` (admin included).
