# Phase 3 — Findings

> Companion to [`impelementation_plan.md`](./impelementation_plan.md) §Phase 3 and [`audit.md`](./audit.md).
> Date: 2026-11-29. Work is in the tree, **uncommitted**, on top of the uncommitted Phases 1 and 2.

## 1. What shipped, by task

| # | Task | State |
|---|---|---|
| 3.1 | Location facet | Done. `/listings` and `/map` fetch `getPublicSubCities()` (already existed, cached 1 h; a failure degrades to "no area filter", reported to Sentry) and pass it down. `AreaSelect` is a `Select` up to 12 areas and a searchable `Command` popover above that. Chips show the real area name. The filter sheet now applies to the **current** path: it used to push `/listings` even from `/map`. |
| 3.2 | Purpose tabs | Done. `PurposeTabs` (Buy · Rent, plus All in the results toolbar) on `Tabs`; `UrlPurposeTabs` mirrors `?purpose`. The hero uses it with local state and passes the purpose into the search URL. |
| 3.3 | Suggestions | Done, **dark behind `NEXT_PUBLIC_SEARCH_SUGGEST=true`**. `SearchBar` is a cmdk combobox: "Search for …" (first row, so Enter submits the typed text), Areas (set `sub_city_id`), Listings (open detail), Recent (new `recent-searches` guest store, cleared by "Clear my saved info"). 250 ms debounce, 2-char minimum, stale answers dropped. `searchAutocomplete` now rate-limits (`getSearchApiLimit`) and sanitises. Flag off: a plain `InputGroup` field that submits. Input resyncs from `?q` (C-29). |
| 3.4 | Toolbar | Done. `ListingsToolbar` (page and map variants): one 40 px control row, sticky under the header from `md`; type chips row; active-chips row with "Save search". Banners folded into one dismissible `ExploreStrip` (comes back after 24 h). "Find me a home" is in the empty state plus one quiet link beside the result count. |
| 3.5 | Filter sheet | Done. `ChoiceGroup` (ToggleGroup, `aria-pressed`) for purpose/type/beds/baths, `Field` + `InputGroup` ("ETB", "m²") for ranges with a min ≤ max error, `Slider` + presets once a purpose is chosen (rent and sale scale differently), `Switch` rows, "Show 132 homes" from the new `countListings`, "Clear all". Right sheet from `md`, bottom sheet below. |
| 3.6 | Chips | Done. `upTo`/`from` keys, area names, `aria-label="Remove …"`, 28 px chip with a 40 px hit area. |
| 3.7 | Card | Done. Four tiers (type moved into the specs row), `Badge` variants, max two image badges (status/deal → featured/premium → "New" ≤ 7 days), `has-[:focus-visible]` ring instead of `focus-within`, `sizes` per layout, `SafeImage` fallback, heading level prop (`h2` under the page `h1`), specs `text-sm`, verified as a `success` Badge. |
| 3.8 | Card carousel | Done on Embla. One link per card (was one per slide); slides 2…N mount on first pointer/touch/focus; arrows visible on hover and focus-within. |
| 3.9 | Pagination | Done. Two auto pages, then an explicit "Load more · 48 of 132"; count announced via `aria-live`; loaded pages and scroll position kept in `sessionStorage` for 10 min so Back restores them. **Needs a browser check.** |
| 3.10 | Home | Done. `revalidate = 60` (was `force-dynamic`), `(public)/loading.tsx`, Buy/Rent + suggest search, one trust badge (inline claim and floating chip removed), static hero with one price/location chip (parallax, rAF loop and Ken-Burns deleted), stats `grid-cols-1 min-[420px]:grid-cols-3`, `Reveal` off the featured grid, new *Browse by type*, *Popular areas* (`getHomeFacets`, cached 10 min) and *List your property* band (store buttons only for configured `APP_STORE_LINKS`). |
| 3.11 | Map toolbar | Done. Shares `ListingsToolbar` (variant `map`), sort moved beside the result count, "Search as I move" is a `Switch` + `Label`, the pane toggle lost its contradictory `aria-pressed`. |
| 3.12 | Skeletons | Done. Card skeleton matches the new card tier for tier; `ListingsToolbarSkeleton`; discounts toolbar placeholder. |
| 3.13 | Discounts | Done. Sort (Ending soon / Biggest discount / Price) as client state so the page stays ISR; pure `sortDeals` with tests. |
| 3.14 | Find-me | Done. `Dialog` from `md`, bottom `Sheet` below; `Field`/`Input`/`Textarea`; server refusals map to localized `findMe.errors.*` (`lib/find-me-errors.ts`, tested) instead of printing the English sentence. |

Also: `no-raw-controls` allow-list shrank by 8 files (card carousel, favourite button, filter chips, filter sheet, find-me, search bar, type chips, map view).

## 2. Verification

Done:

- `tsc --noEmit` clean (portal and `packages/api`); `vitest` 25 files / 225 tests pass (new: `listing-age`, `discount` sort, `find-me-errors`); `eslint` on `components/marketplace`, `lib`, `stores`, `(public)`: 0 errors, 3 warnings, none in this phase's files (`auth-modal-host`, `listing-gallery`, `notifications-bell`, all older).
- `next dev` against the **local replica** (`localhost:55433`, not production) with the suggestion flag on: `/en`, `/am`, `/en/listings`, `/en/listings?purpose=rent&bedrooms=2&q=bole`, `/am/listings`, `/en/map`, `/en/discounts`, `/en/favorites` all return 200 with nothing in the dev log. The server HTML has one tablist, the Buy/Rent label, the `role="search"` landmark, the results-view nav, one `h1`, no raw `<select>`, and the owner band on home.

**Not done:**

- [ ] **No browser pass.** The Playwright MCP's Chrome crashed on launch, and the replica has **0 active listings**, so no card, carousel, badge, "New" pill, results count, "Show n homes" or suggestion list was ever rendered with data. Everything about cards is verified by types and review only. Seed the replica (or use staging) and walk the Phase 3 checklist in the plan.
- [ ] Suggestions: ↑/↓/Enter/Esc, screen-reader announcement, flag-off behaviour.
- [ ] Back-button restore of loaded pages and scroll (3.9).
- [ ] Toolbar heights/radius at 375/768/1280; `am` at 320 px.
- [ ] Lighthouse (CLS, LCP) and the home TTFB gain from ISR; `next build` (ISR needs a DB at build time, as `/discounts` already does).
- [ ] Admin smoke pass; I touched only `ui/slider.tsx` (new in Phase 2, `thumbLabels` prop), nothing the admin imports.

## 3. Decisions and deviations

- **Toolbar chips scroller** uses a CSS mask and native scroll, not `ScrollArea` (Base UI's adds a viewport and bars for no gain here).
- **Grid | Map** is two links with `aria-current`, not a pressed-state `ToggleGroup`: each is a navigation. On `/map` it shows from `lg` only; below that the page's own list/map pane switch is the control, so mobile map users return to the grid via the header Buy/Rent links.
- **Carousel arrows are `tabIndex={-1}`.** The plan asks for exactly two tab stops per card *and* arrows visible on focus; they conflict. I kept two stops (link + heart). A keyboard user reaches every photo on the detail page.
- **`(public)/loading.tsx`** applies to every `(public)` page without its own, not just home. It is shaped as headline + search + grid so it is not wrong on the list pages.
- **Bathrooms** now offer 1 / 2 / 3+ (the SQL treats ≥ 3 as 3+, so the old "4+" button meant the same as "3+").
- **Not changed, pre-existing:** the chip "2+ bed" is shown for `bedrooms=2`, which the SQL matches as *exactly* 2 (only 4 means "4 or more"). Worth a decision.
- **Server actions** `suggestSearch` / `countFilteredListings` live in the portal's `(public)/actions.ts`, validated with the existing zod schema; the permission scans cover `packages/api`, whose new exports (`countListings`, `getHomeFacets`) are plain `server-only` functions.
- **Guest storage** gained two keys (`recentSearches`, `dismissed`) so "Clear my saved info" wipes them.

## 4. For you

1. **Seed data / browser pass** for the unchecked boxes above; this is the main risk.
2. **Amharic:** "Phase 3 additions" in `phase-1-amharic-review.md`.
3. **Decide:** turn `NEXT_PUBLIC_SEARCH_SUGGEST` on in production after the keyboard check; and the "2+ bed" wording.
