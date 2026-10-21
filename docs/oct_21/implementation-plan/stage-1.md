# Stage 1: cleanup and correctness

Goal: everything that renders today renders correctly, and nothing dead remains. There is no visual
redesign in this stage.

## S1.1 Delete dead code (D1–D4)
- Delete `components/marketplace/hero-carousel.tsx` (0 importers).
- Delete `fetchMapPins` from `(public)/map/actions.ts` (0 callers).
- Remove the unused imports and vars: `OccupantType` (`offer-thread.tsx`), `_gone` destructures (`notifications-list.tsx`, replaced with a filter), `GOLD` (`lib/appointment-status.ts`).
- **Verify:** `grep -rn "hero-carousel\|fetchMapPins" apps/portal --include=*.ts*` returns nothing, and eslint reports no `no-unused-vars` on the public surface.

## S1.2 Remove the dead contact-channel fetch (A4, D3)
- `listings/[id]/page.tsx`: drop the `getContactChannels()` call and the three props. Run `getListingDetail` first (for `notFound`), then `getSimilarListings` in parallel with nothing else blocking.
- `listing-contact.tsx`: drop `callCenterPhone` / `companyWhatsapp` / `companyTelegram` from the props.
- **Verify:** `tsc` passes, and the managed contact still reveals the channels returned by `recordContactInquiry`.

## S1.3 Recently-viewed heading (A2)
- `RecentlyViewedRail`: `title ?? t('recentlyViewed')`.

## S1.4 Stale infinite-scroll results (A3)
- `listings/page.tsx`: render `<LoadMoreListings key={JSON.stringify(filtersToQuery(filters))} …>` so a filter change remounts it.
- Translate the hard-coded "Retry" (`errors.retry`).

## S1.5 Error boundaries that actually retry (A6, D5)
- New `components/marketplace/route-error.tsx` (client): it reports to Sentry and renders the title, body and a retry button that calls `unstable_retry()`.
- `listings/`, `discounts/` and `notifications/` `error.tsx` become three-line wrappers that pass a title key.

## S1.6 Validate Server Action input (B5)
- New `lib/search-filters-schema.ts`: a Zod schema for `SearchFilters` (enums for purpose/type/tier/sort, uuid `sub_city_id`, finite non-negative numbers, `q` ≤ 200 chars), a bounds schema (lat −90..90, lng −180..180), a uuid cursor, and `ids` as an array of uuids with max 50.
- `loadMoreListings`, `fetchMapView` and `hydrateListingCards` parse their input first. On invalid input they return an empty result. They do not throw.
- **Verify:** a unit test (`lib/search-filters-schema.test.ts`) rejects operator objects (`{ sub_city_id: { not: null } }`) and accepts the output of `parseSearchFilters`.

## S1.7 Map failures are visible (A7)
- `map-view.tsx`: track `error`. On failure, keep the previous results and show an inline alert with a retry button.

## S1.8 Contact page uses real numbers (A5)
- `company/contact/page.tsx`: read `getContactChannels()`. Show the phone, WhatsApp and Telegram rows only when they are configured. Emit `telephone` in JSON-LD only when it is real. The email stays (see the audit's open question).

## S1.9 Owner page (A9)
- No profile → `redirect('/{locale}?signin=1&redirect=/owner')`.
- Replace the fake button `<span>` with a plain informational note.

## S1.10 Footer links (A8)
- Remove "Careers" and "Cookie Policy". Replace the "For brokers → Agent Portal (/admin)" column with "For owners" (List property, Contact).

## S1.11 Small correctness (A12, A13, B8)
- JSON-LD `availability`: `SoldOut` for `sold`/`rented`, else `InStock`. Translate the breadcrumb names.
- Saved-searches date: `toLocaleDateString(locale)`.
- `report-listing.tsx`: map `res.error.code` to translated copy.
