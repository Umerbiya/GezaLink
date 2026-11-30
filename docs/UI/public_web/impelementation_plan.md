# Public Web — UI/UX Implementation Plan

> Companion to [`audit.md`](./audit.md) (89 findings: 2 Critical · 17 High · 46 Medium · 24 Low).
> Finding IDs (`C-` correct, `A-` add, `R-` replace, `X-` remove) refer to that file.
> **Scope:** `apps/portal/src/app/[locale]/(public)/**` and the shared components it imports.
> **Status:** Phase 0 tooling is in place but its baselines are not captured; see [`phase-0-findings.md`](./phase-0-findings.md). Phase 1 is implemented (not committed; browser checks outstanding); see [`phase-1-findings.md`](./phase-1-findings.md). Phase 2 is implemented (not committed; browser and bundle checks outstanding); see [`phase-2-findings.md`](./phase-2-findings.md). Phase 3 is implemented (not committed; browser checks outstanding, the local replica has no active listings); see [`phase-3-findings.md`](./phase-3-findings.md). Phase 4 is implemented (not committed; browser checks outstanding, the local replica has no active listings); see [`phase-4-findings.md`](./phase-4-findings.md). Phase 5 is implemented (not committed; the full browser matrix and Lighthouse run are outstanding); see [`phase-5-findings.md`](./phase-5-findings.md).
> Filename spelling (`impelementation`) follows the original request.

## 0. Ground rules (apply to every phase)

### 0.1 Stack facts the plan depends on

- shadcn is configured as **`base-nova`** (`apps/portal/components.json`), built on **`@base-ui/react`** — not Radix. Use
  `render={<Link …/>}` (Base UI) where Radix docs say `asChild` **on non-button parts** (menu items, triggers); for a link that should *look* like a button use `buttonVariants()` on the `Link` instead: `Button render={<Link/>}` needs `nativeButton={false}`, which makes Base UI add `role="button"` to the anchor (phase-1-findings §3). Install with the repo's own shadcn dependency
  (`shadcn@^4` is already in `apps/portal/package.json`). Run the binary directly from `apps/portal`:
  `node_modules/.bin/shadcn add <name>` (`pnpm exec shadcn` fails here with "Command not found"). Generated files import
  `cn` from `"cn"`; change that to `@/lib/utils` in the first commit of each install (see phase-0-findings §3).
  Confirm each component exists in the base-nova registry with `shadcn add <name> --dry-run` first; if one does not,
  build it on the closest Base UI primitive and keep the shadcn API shape.
- `apps/portal/components/ui/*` is **shared with the admin dashboard** (importers outside the public site: `button` 95,
  `badge` 66, `input` 48, `dialog` 42, `select` 26). Therefore:
  1. **Additive only.** Add variants/sizes; never change a default's look.
  2. **Never run `shadcn add` with `--overwrite` on an existing primitive.** Use `--dry-run`/`--diff`, then hand-merge.
  3. Marketplace-only appearance (pill radius, brand colours) is delivered by `.marketplace`-scoped tokens and new variants, not by editing defaults.
- The `.marketplace` scope and `body:has(.marketplace)` (`globals.css:184-254`) already carry the brand theme into portalled overlays. New
  shadcn overlays (Popover, Command, Dialog, Drawer, Sonner) inherit it automatically; verify Sonner's portal explicitly.
- Brand colour is the emerald token set. Dark mode exists and is in scope for every check.
- `packages/api` is the only data layer for the portal ("never import `@Gezalink/database` from app components").
  Two small additions are needed (see Phase 3): a public sub-city list and a filtered result count.

### 0.2 Delivery rules

- **One phase = one or more small PRs**, each independently shippable and revertible. No phase leaves the site half-migrated:
  a component is either on the old primitive or the new one, never mixed in a single file.
- **Order inside a phase matters** (tokens → primitives → consumers). Do not start a consumer task before its primitive PR is merged.
- **No feature flags** except one: `NEXT_PUBLIC_SEARCH_SUGGEST` gates the new autocomplete (Phase 3, task 3.3) so it can ship dark.
- **Per-PR gate** (must pass before merge): `pnpm --filter @Gezalink/portal type-check`, `lint`, `test`;
  plus the **admin smoke pass** (Phase-2 onward) — open `/en/admin/listings`, `/admin/brokers`, `/admin/users/tenants`,
  `/admin/offers` in light + dark and confirm buttons, badges, selects and dialogs are unchanged.
- **Visual baseline first** (Phase 0). Every phase ends by re-capturing the same matrix and diffing it.

### 0.3 Verification matrix (referenced by every checklist)

| Axis | Values |
|---|---|
| Locale | `en`, `am` |
| Theme | light, dark |
| Width | 320, 375, 768, 1024, 1280, 1536 px |
| Input | mouse, touch (DevTools), keyboard-only, screen reader spot-check (VoiceOver/NVDA on the changed flow) |
| Pages | `/`, `/listings`, `/listings?q=bole&purpose=rent&bedrooms=2`, empty result, `/listings/[id]` (photo-rich, no-photo, video, deal, sold), `/map`, `/discounts`, `/favorites`, `/owner`, `/company/*`, a 404 |

### 0.4 Sizing and sequencing

| Phase | Theme | Est. effort | Depends on | Ships user-visible value? |
|---|---|---|---|---|
| 0 | Pre-flight & baselines | 0.5 d | — | No (enables measurement) |
| 1 | Tokens, shell, navigation | 3–4 d | 0 | Yes (contrast, header gaps, i18n) |
| 2 | shadcn standardisation | 4–5 d | 1 | Mostly internal; a11y gains |
| 3 | Home, search, grid | 6–8 d | 2 | Yes (biggest) |
| 4 | Detail page & conversion | 5–6 d | 2 (3 for shared card bits) | Yes |
| 5 | Responsive polish, a11y, cleanup | 3–4 d | 3, 4 | Yes |

Phases 3 and 4 can run in parallel by two people after Phase 2. Estimates are ideal days for one engineer who knows the codebase.

### 0.5 Quick wins that may ship immediately (independent, ≤ 1 day each)

These are formalised inside the phases below but have no dependency, so they can go out first as tiny PRs if desired:
**C-01** (pass `subCities`) · **C-07** (focus rings) · **C-05** chips + `loadMoreError` translation · **C-09** map attribution · **A-03** price in detail header · **C-06** tablet header.

---

## Phase 0 — Pre-flight and baselines

**Objective.** Make "did it get better?" answerable, and de-risk the shadcn installs.

**Scope.** Tooling and measurement only. No product code.

**Files to touch**
- `.github/workflows/lighthouse.yml` — currently `pnpm build --filter public-web` (**app no longer exists**); repoint to `@Gezalink/portal`, a fixed seeded DB or mocked data, and `lhci` URLs for `/en`, `/en/listings`, `/en/listings/<seed-id>`.
- `lighthouserc.json` (create at repo root, or the path `lhci autorun` expects) — budgets: LCP ≤ 2.5 s, CLS ≤ 0.1, a11y ≥ 0.95 (warn first, enforce after Phase 5).

**Files to create**
- `apps/portal/e2e/` or a `docs/UI/public_web/baseline/` folder (screenshots only; no app code) — Playwright script capturing the §0.3 matrix. (Playwright MCP was unreachable during the audit; run it locally.)
- `apps/portal/components/marketplace/__guards__/` tests (empty scaffolds, filled in Phase 1/2): `tokens-contrast.test.ts`, `am-parity.test.ts`, `no-raw-controls.test.ts`.

**Required shadcn components.** None. Run `shadcn add --dry-run` for every name in Phases 1–5 and record which are missing from base-nova.

**Tasks**
1. Capture baseline screenshots + Lighthouse (mobile + desktop) for the §0.3 pages. Commit the images to the docs folder or attach to the tracking issue.
2. Repoint Lighthouse CI; make it non-blocking.
3. Resolve the open confirmations from audit §6: real support email/domain (**C-25**), real social handles (**C-36**), whether hero/card images double-load (**C-11**, **R-05**), whether header nav is in ISR HTML (**C-16**). Record answers in the tracking issue — they change task scope in Phases 1, 3 and 4.
4. Create the three guard test files as `it.todo` so later PRs flip them on.

**Verification checklist**
- [ ] Baseline screenshots exist for every cell of §0.3 (at least `/`, `/listings`, `/listings/[id]` × en/am × light/dark × 375/1280).
- [ ] Lighthouse workflow runs green on a PR (non-blocking).
- [ ] `shadcn add --dry-run` result table recorded (available / missing / needs new dependency, e.g. `embla-carousel-react` for `carousel`, `sonner`, `vaul` if `drawer` is chosen).
- [ ] Audit §6 questions answered.

---

## Phase 1 — Design tokens, layout shell and navigation

**Objective.** Fix everything that is wrong at the *foundation* — contrast, typography, z-index, fonts, i18n leakage in shared primitives, and the header/footer — so later phases inherit correct tokens instead of re-fixing them per component.

**Scope.** `globals.css`, root locale layout, public layout, header, mobile drawer, locale switcher, footer, and the two shared overlays' close label. No page-body redesign.

**Files to touch**
- `apps/portal/src/app/globals.css` — `.marketplace` / `.dark .marketplace` token blocks (`:184-254`), font tokens (`:8,50-51`), Ethiopic overrides (`:12-15,257-260`), z-index scale, delete/annotate unused `--ink-muted` (`:209,247`).
- `apps/portal/src/app/[locale]/layout.tsx` — fonts (`:9-16,51,54`).
- `apps/portal/src/app/[locale]/(public)/layout.tsx` — Suspense fallback (`:18-20`).
- `apps/portal/components/marketplace/site-header.tsx`, `mobile-nav.tsx`, `locale-switcher.tsx`, `header-auth-button.tsx`, `site-footer.tsx`.
- `apps/portal/components/ui/dialog.tsx:75`, `ui/sheet.tsx:75` — i18n close label (additive `closeLabel` prop; admin keeps its default).
- `apps/portal/messages/en.json`, `am.json` — new keys, translate the 72 English-only `am` strings in public namespaces.
- `apps/portal/src/app/[locale]/(public)/company/contact/page.tsx:24` — support email constant (**C-25**).
- `apps/portal/components/marketplace/__guards__/tokens-contrast.test.ts`, `am-parity.test.ts` — flip on.

**Files to create**
- `apps/portal/components/marketplace/header-nav.tsx` — server-rendered nav links + a small client `ActiveNavState` that sets `aria-current`/active classes from `window.location` after mount (**C-16**).
- `apps/portal/lib/site-config.ts` — `SUPPORT_EMAIL`, `SOCIAL_LINKS` (hide any unset) (**C-25**, **C-36**).

**Files to delete.** None.

**Required shadcn components.** `DropdownMenu` (exists), `Button` (extend), `Sheet` (exists), `Tooltip` (exists), `Separator` (exists). Optional: `Badge` count for the Saved heart.

**Step-by-step tasks**

| # | Task | Findings | Notes |
|---|---|---|---|
| 1.1 | **Fix colour tokens.** Dark `--primary` → a fill that gives ≥ 4.5:1 with white (re-use `#0e7a57`, 5.33). Add `--brand-text` (the bright emerald, for text/icons on dark), `--danger-text` `#c4262c`, `--gold-text`, `--whatsapp`, `--telegram` (≥ 4.5 with white), and map Tailwind colours `text-brand` → `--brand-text` in dark. Keep current `--danger`/`--gold` for large type and tints. | C-02 (tokens), C-03, C-04 | Replace `text-danger` on `text-xs/sm` call sites (`discount-countdown.tsx:39`, `owner/page.tsx:97`, `discounts-banner.tsx:23`, `discounts/page.tsx:67`, `report-listing.tsx:70,131`) and gold badges (`listings/[id]/page.tsx:282,287`) with the `*-text` tokens. |
| 1.2 | **Contrast guard test.** `tokens-contrast.test.ts` parses `globals.css`, computes ratios for the documented pairs (audit §3) in both themes, fails < 4.5 (small) / 3 (large). | C-03, C-04 | Pure function, runs in existing vitest. |
| 1.3 | **Typography.** Pick one body face (+ at most one display face) for the marketplace; remove the other `next/font` families; fix `--font-sans` (undefined `--font-inter`, self-reference). Add `html:lang(am)` overrides: `letter-spacing: 0` for heading utilities and a minimum heading `line-height` ≥ 1.3; convert the ~25 inline `tracking-[-0.0xem]` / `leading-[1.05]` to a `.heading-*` utility set so the override has one place to act. | C-13, C-14 | Check the home H1 in `am` at 320 px. |
| 1.4 | **z-index scale.** Define `--z-bar`, `--z-header`, `--z-overlay`, `--z-map-ui`, `--z-toast` and use them in `site-header`, gallery, map UI, mobile bars. (Map-internal values in `ListingMap.tsx` follow in Phase 3.) | C-24 | |
| 1.5 | **Shared overlay i18n.** `DialogContent`/`SheetContent` accept `closeLabel` (default `"Close"` so admin is untouched); marketplace call sites pass `t('common.close')`. | C-05 (part) | Additive. |
| 1.6 | **Catalog fixes.** Translate `am` public-namespace English leftovers (`common.loadMore`, `common.loadMoreError`, `account.navRequests`, `offers.thread.*`, …). Add keys used by later phases now (`gallery.showAll`, `gallery.photoCounter`, `gallery.photoAlt`, `gallery.prev/next`). Flip `am-parity.test.ts` on (fail if an `am` value has no Ethiopic and isn't on an allow-list of brands/emails). | C-05 | Needs an Amharic reviewer — see `docs/oct_21/amharic_review.md` for the existing process. |
| 1.7 | **Header: tablet gap + hierarchy.** From `md`: heart icon button with count (replaces the `xl:inline` text link), "List property" as icon+label that collapses to `+` below `lg`; keep the drawer for `<md`. Use `Button` variants for sign-in/list/favourites; keep ≥ 40 px targets (44 on touch). | C-06, X-08, R-11 | Use `render={<Link/>}`. |
| 1.8 | **Header SSR.** Render nav + switcher on the server; apply active state client-side after mount. Remove `useSearchParams` from `SiteHeader` and `LocaleSwitcher`; compute the locale-switch `href` from `usePathname` + `window.location.search` on click or after mount. Replace the blank Suspense fallback. | C-16 | Confirm with `curl` per Phase 0 task 3. |
| 1.9 | **Locale switcher.** `DropdownMenu` listing "English / አማርኛ" with a globe icon (trigger ≥ 40 px). Keep real `<a href>` navigation (comment at `locale-switcher.tsx:11-17` explains why). | C-37, C-08 (part), R-11 | Reuse `ui/dropdown-menu`. |
| 1.10 | **Footer.** Add a contact column (phone/email/hours from `getContactChannels`, same source as `/company/contact`), store badges placeholder, source socials from `site-config` and hide unset ones; make column titles non-`h2`; rename "Browse Inventory". Fix `lg:grid-cols-6` spacing so Amharic column titles don't wrap awkwardly. | A-09 (footer half), C-15 (footer), C-36, X-09 | |
| 1.11 | **Drawer.** Add a search entry and a guest "Sign in" button; keep personal links. | A-21 (mobile half) | |
| 1.12 | **Contact constants.** `SUPPORT_EMAIL` single source; fix `.com`/`.et` mismatch per Phase 0 answer. | C-25 | |
| 1.13 | **Remove dead token.** Delete `--ink-muted` or mark decorative-only. | X-11 | |

**Verification checklist**
- [ ] `tokens-contrast.test.ts` and `am-parity.test.ts` pass in CI.
- [ ] Dark mode: primary buttons, active nav pill, type chips and badges are legible; spot-check with a contrast tool (≥ 4.5:1).
- [ ] 768, 800, 900, 1023 px: header shows nav, theme, locale, bell, heart, "List property" (icon/label), auth — nothing important missing, nothing wraps or overflows.
- [ ] `am` at 320 px: header, drawer and footer have no clipped or overlapping text; H1 glyphs not clipped.
- [ ] `curl -s https://…/en/discounts | grep -c 'aria-label="Primary'` (or equivalent) shows nav links in server HTML.
- [ ] Only one Latin font family is requested on a public page (Network tab); no `--font-inter` warnings.
- [ ] Keyboard: Tab order header → main; locale menu opens with Enter/Space, closes with Esc, focus returns to trigger.
- [ ] Admin pages visually unchanged (smoke pass) — particularly dialogs/sheets (close label prop default).
- [ ] No hard-coded English remains in the files touched by this phase.

---

## Phase 2 — Core shadcn/ui standardisation

**Objective.** Make one set of primitives the only way to build marketplace UI, so Phases 3–4 are mostly composition. Kill the dual button system and the 10 raw form controls' *causes* (missing primitives).

**Scope.** Install/extend primitives and migrate the **shared/low-risk** consumers. The big surfaces (filter bar, card, gallery, contact) migrate in Phases 3–4 *using* these primitives.

**Files to touch**
- `apps/portal/components/ui/button.tsx` — add `size: "touch" | "icon-touch"` (h-11 / size-11), `variant: "whatsapp" | "telegram"`, and a `shape="pill"` (or `data-pill`) path. **Defaults unchanged.**
- `apps/portal/components/ui/badge.tsx` — add `variant: "success" | "warning" | "deal" | "muted"` and `size: "sm" | "md"` (16–24 px), additive.
- `apps/portal/components/ui/input.tsx`, `select.tsx` — add `size="md"` (h-10) additively for the toolbar (C-12); admin keeps `h-8`.
- Codemod targets (`ctaVariants(...)` → `<Button>`/`buttonVariants`), the 18 importers:
  `components/marketplace/{clear-guest-data,favorites-view,load-more-listings,my-offers-list,my-requests-list,report-listing,route-error,saved-searches-view}.tsx` and
  `(public)/{page,not-found}.tsx`, `company/{about,faq}/page.tsx`, `discounts/page.tsx`, `listings/{page.tsx,[id]/not-found.tsx}`, `map/map-view.tsx`,
  `(member)/{appointments/[id],offers/[id]}/page.tsx`.
- `apps/portal/components/marketplace/page-shell.tsx` — `EmptyState` → shadcn `Empty` internals + `as` heading level (**C-15**, **R-09**).
- `apps/portal/components/marketplace/skeletons.tsx` — `Skeleton` base → shadcn.
- `apps/portal/components/marketplace/route-error.tsx`, `listings/[id]/not-found.tsx:13` — use the new `EmptyState` heading prop; drop the `role="heading"` hack.
- `apps/portal/components/marketplace/share-button.tsx`, `save-search-button.tsx` — `Button`, toast feedback (**R-17**).
- `apps/portal/src/app/[locale]/(public)/layout.tsx` — mount `<Toaster/>` (Sonner) inside `.marketplace`.

**Files to create (via `shadcn add`, never `--overwrite`)**
`skeleton`, `tabs`, `toggle-group` (+`toggle`), `label`, `field`, `input-group`, `checkbox`, `slider`, `popover`, `command`, `carousel`, `breadcrumb`, `empty`, `alert`, `sonner`, `aspect-ratio`, `collapsible`, `scroll-area`, `spinner`, `accordion` (optional; see R-15), `drawer` only if a bottom-sheet is preferred over `Sheet side="bottom"`.
Additional npm dependencies this implies: `embla-carousel-react`, `sonner`, `cmdk` (via `command`). `vaul` is not needed: base-nova's `drawer` uses `@base-ui/react`. Also add `item` (R-13). `input-group`, `command` and `carousel` try to overwrite `button`/`input`/`dialog`/`separator` (import-line only, safe) and **`textarea` (real change, keep the local file)**. Add them to `apps/portal/package.json` only.

**Files to delete (end of phase, after codemod is green)**
- `apps/portal/components/marketplace/cta.ts` (**R-01**).
- `packages/ui-web/src/components/button.tsx` and `packages/ui-web/tailwind.config.js` if confirmed unused (**X-06**) — check `grep -r "@Gezalink/ui-web"` first; `ui-web` still supplies `ListingMap`/geo, keep those.

**Required shadcn components.** All of the above.

**Step-by-step tasks**

| # | Task | Findings |
|---|---|---|
| 2.1 | Run `shadcn add --dry-run` for each component; install in two PRs (**A:** skeleton, tabs, toggle-group, label, field, input-group, checkbox, slider, empty, alert, breadcrumb, collapsible, aspect-ratio, spinner, scroll-area · **B:** popover, command, carousel, sonner [+new deps]). Commit generated files untouched, then a follow-up commit that adapts them to the `.marketplace` tokens. | R-01…R-18 prerequisites |
| 2.2 | Extend `Button` (sizes/variants/pill), `Badge` (variants), `Input`/`Select` (`md`). Add story-less visual test page `/en/(dev)/ui` **or** a Playwright snapshot of a hidden `/__ui` route (dev-only) so the admin and marketplace appearances are both pinned. | R-01, R-08, C-08, C-12 |
| 2.3 | Codemod `ctaVariants` → `Button` mapping: `primary`→`default`, `secondary`→`secondary` (marketplace tint), `outline`→`outline`, `ghost`→`ghost`, `link`→`link`; `sm/md/lg`→`sm/default/lg` + pill shape; anchors use `render={<Link href=…/>}`. Migrate in 3 small PRs (member, company/errors, rest). Delete `cta.ts` last. | R-01 |
| 2.4 | Add the lint/test guard: `no-raw-controls.test.ts` scans `components/marketplace` and `(public)` for `<button`, `<input`, `<select`, `<textarea`; starts with an allow-list of the *remaining* files (Phase 3/4 targets) and shrinks every PR. | R-01, R-04 |
| 2.5 | `EmptyState` on `Empty` with `as="h1"|"h2"` (default `h2`); update 404s; remove `role="heading"` hack. | R-09, C-15 |
| 2.6 | `Skeleton` swap + rebuild `PropertyCardSkeleton` to the final card footprint (placeholder until Phase 3 finalises card). | R-07 |
| 2.7 | Toasts: mount Sonner; replace label-swap feedback in share/save-search/favourite with toasts (keep `aria-live`). | R-17, A-15 |
| 2.8 | Replace hand-rolled expanders with `Collapsible` (`listing-description`, `amenities-grid`) incl. `aria-expanded`. | R-18, C-32, C-31 |
| 2.9 | Migrate the raw inputs that are **not** in Phase 3/4 files: `report-listing.tsx:109,121` → `Checkbox`/`Textarea`/`Field`. | R-04 (part) |
| 2.10 | Keyboard-focus recipe: confirm all new variants carry `focus-visible:ring-[3px] ring-ring/50`; document in `components/ui/README` (3 lines). | C-07 (foundation) |

**Verification checklist**
- [ ] Admin smoke pass identical in light + dark (screenshot diff ≤ 0 px on the four admin pages).
- [ ] `no-raw-controls.test.ts` allow-list is smaller than at the start of the phase; `cta.ts` no longer exists; `grep -r ctaVariants apps/portal` is empty.
- [ ] Every public CTA has a visible focus ring in both themes (Tab through `/`, `/listings`, `/discounts`, 404).
- [ ] Touch: every `size="touch"` control measures ≥ 44 px in DevTools.
- [ ] Toast appears (and is announced via `role="status"`) for save/copy; does not cover the mobile bottom bar.
- [ ] Bundle: `next build` output — public route JS delta documented (new deps `embla-carousel-react`, `cmdk`, `sonner`); no admin route grows.
- [ ] `am` locale: `Empty`, toasts, close labels all translated.

---

## Phase 3 — Home, search and property listing grid

**Objective.** Make discovery feel like a modern property portal: a decisive first screen, a location-aware search, a calm toolbar, scannable cards, and trustworthy loading/empty/error states.

**Scope.** `/`, `/listings`, `/map` toolbar, `/discounts`, `PropertyCard`/`PropertyGrid`, filters, chips, sort, load-more, skeletons.

**Files to touch**
- `(public)/page.tsx` — hero search, new sections, `revalidate`, trust de-duplication (**A-02, A-08, C-17, C-26, C-33, X-01 home, X-07**).
- `components/marketplace/hero-showcase.tsx` (simplify or remove parallax), `search-bar.tsx` (rewrite on `InputGroup` + `Command`), `type-chips.tsx` (→ `ToggleGroup`), `filter-sheet.tsx` (→ `ToggleGroup`/`Field`/`Slider`/`Select`/`Switch`), `filter-chips.tsx`, `sort-menu.tsx`, `save-search-button.tsx`, `find-me-dialog.tsx` (→ `Dialog`/`Sheet bottom` + `Field`), `load-more-listings.tsx`, `discounts-banner.tsx` (+ `next-viewing-banner.tsx`) → `Alert`/`Item`.
- `components/marketplace/property-card.tsx`, `property-grid.tsx`, `card-image-carousel.tsx`, `favorite-button.tsx`, `skeletons.tsx`, `recently-viewed-rail.tsx`.
- `(public)/listings/page.tsx`, `listings/loading.tsx`, `listings/actions.ts`; `(public)/map/page.tsx`, `map/map-view.tsx`, `map/actions.ts`; `discounts/page.tsx`, `discounts/loading.tsx`.
- `packages/ui-web/src/web/ListingMap.tsx:394,410` — z-index tokens (**C-24**).
- `packages/api/src/public/search.ts` — new `getPublicSubCities()` (cached) and `countListings(filters)`; wire `searchAutocomplete` through a server action (`(public)/actions.ts`).

**Files to create**
- `components/marketplace/search-suggest.tsx` (Command popover: Areas / Listings / Recent), `purpose-tabs.tsx` (Tabs: Buy/Rent), `listings-toolbar.tsx` (the new compact bar, sticky from `md`), `results-summary.tsx`, `browse-by-type.tsx`, `popular-areas.tsx`, `list-property-band.tsx`, `safe-image.tsx` (onError fallback), `(public)/loading.tsx` (home skeleton).
- `lib/search-suggest.ts` — debounced client helper + recent-search store hook (reuse the existing guest-storage layer in `lib/guest-storage.ts`).

**Files to delete.** None (hero parallax code may be removed within `hero-showcase.tsx`).

**Required shadcn components.** `Tabs`, `ToggleGroup`, `Command`, `Popover`, `InputGroup`, `Field`, `Label`, `Slider`, `Select`, `Switch`, `Sheet`/`Dialog`, `Badge` (new variants), `Card`, `AspectRatio`, `Carousel`, `Skeleton`, `Empty`, `Alert`, `Button` (touch size), `Sonner`.

**Step-by-step tasks**

| # | Task | Findings |
|---|---|---|
| 3.1 | **Wire the location facet (hotfix-sized).** `getPublicSubCities()` (cached 1 h) → pass `subCities` to `FilterSheet` and `subCityNames` to `FilterChips` on `/listings` and `/map`. Replace the raw `<select>` with `Select` (searchable `Command` when > 12). | C-01, R-03 |
| 3.2 | **Purpose tabs** (Buy · Rent) above the hero input and first in the `/listings` toolbar; value mirrors `?purpose`, "All" preserved. | A-02 |
| 3.3 | **Search suggestions.** `SearchSuggest` (Command in Popover, `role="combobox"`): sections *Areas* (sets `sub_city_id`), *Listings* (links to detail), *Recent*. Server action → `searchAutocomplete` (≥ 2 chars, 250 ms debounce, abort stale). Ship dark behind `NEXT_PUBLIC_SEARCH_SUGGEST`, then enable. Also resync input with URL (`key` on `q`). | A-01, C-29, R-04 |
| 3.4 | **Toolbar restructure.** One compact bar: `[Purpose tabs] [Search] [Filters (n)] [Sort] [Grid\|Map]`; type chips as a scrolling row below (with edge fade + `ScrollArea`); active chips + "Save search" + "Clear all" on their own row; **one** control height (40 px) and radius; sticky below the header from `md`; banners (`NextViewingBanner`, `DiscountsBanner`) move under the chips as a single dismissible strip; `FindMe` only in the empty state + one subtle link. | C-12, A-06, A-07, A-11, X-05, R-13 |
| 3.5 | **Filter sheet rebuild.** `ToggleGroup` for purpose/beds/baths (`aria-pressed` semantics for free), `ToggleGroup type="multiple"` for property type, `Field`+`Label`+`InputGroup` ("ETB" addon) for min/max with `min ≤ max` validation, `Slider` with presets, `Field`+`Switch` rows for amenities, footer "Show {n} homes" fed by `countListings(filters)` (debounced), "Clear all" as ghost button. Use `Sheet side="right"` on `md+`, bottom sheet on mobile. | A-05, C-23, R-03, C-07, C-08 |
| 3.6 | **Chips.** Use `listings.filters.upTo/from` keys; sub-city names; `aria-label="Remove {label}"`; ≥ 40 px target; `Badge`+ghost icon button. | C-05 (chips), R-03, C-08 |
| 3.7 | **Property card.** Four tiers only: price · title · location · specs (drop the type/purpose/furnished line; fold type into the image badge or specs). Badges via `Badge` (verified = `success`, featured/premium = `warning`, deal = `deal`, sold/rented = `muted`), max two on the image. Focus ring via `has-[:focus-visible]`. Per-context `sizes` prop. Specs `text-sm`. `SafeImage` fallback. "New" badge ≤ 7 days. Heading level prop (`h2` on `/listings`, `h3` elsewhere). | X-04, R-08, R-14, C-20, C-21, A-12, A-22, C-38, C-15 |
| 3.8 | **Card carousel.** Replace with shadcn `Carousel`: one link overlay, arrows visible on `:focus-visible` and hover, `aria-roledescription="carousel"`, dots exposed as `aria-hidden`, slides 2…N mounted on first interaction (check **R-05** network result from Phase 0). | R-05, C-07 |
| 3.9 | **Results & pagination.** `ResultsSummary` ("132 homes · Newest"); auto-load max 2 pages then explicit "Load more · 24 of 132"; preserve position on Back; announce loaded count via `aria-live`. | A-06, C-19 |
| 3.10 | **Home.** Hero: Buy/Rent tabs + suggest search; keep **one** trust badge (drop inline "every listing verified" and the floating verified chip); static hero image with a single price/location chip (design call) or keep parallax but pause rAF off-screen; stats grid `grid-cols-1 min-[420px]:grid-cols-3`. New sections: *Browse by type*, *Popular areas*, *List your property* band + app badges. `revalidate = 60`; add `(public)/loading.tsx`. Keep `Reveal` off above-the-fold content. | A-08, A-10, C-17, C-26, C-27, C-33, X-01, X-07 |
| 3.11 | **Map page toolbar.** Reuse `ListingsToolbar` (compact single row on mobile; chips in a scroller); toggle uses text only; z-index tokens; `Switch` for "search as I move". | C-28, C-24, R-04 |
| 3.12 | **Skeletons.** `listings/loading.tsx` and card skeleton match the new toolbar/card exactly; add discounts toolbar. | R-07, A-10 |
| 3.13 | **Discounts page.** Reuse toolbar (sort by % off / ending soon); dismissible banner state in local storage. | A-20 |
| 3.14 | **Find-me dialog.** `Dialog` on `md+`, `Sheet side="bottom"` on mobile; `Field`/`Input`/`Textarea`; localized error codes. | R-02, R-04, C-34 |

**Verification checklist**
- [ ] **Functional:** choosing an area in the filter sheet or suggestions changes results and appears as a chip with the real name; URL stays shareable; Back restores filters and scroll.
- [ ] Suggestions: ↑/↓/Enter/Esc work; screen reader announces "combobox, n results"; flag off ⇒ plain search still works.
- [ ] Filter sheet "Show n homes" count equals the number of results after Apply (test with 3 combos incl. 0 results).
- [ ] Toolbar: all controls same height/radius at 375/768/1280; no wrap-induced overflow in `am` at 320 px.
- [ ] Card: image ratio constant, price/title/location/specs readable at 4 columns (`am` strings truncate with ellipsis, not overflow); two badges max; no ring after mouse-clicking the heart.
- [ ] Keyboard: each card = 2 tab stops (link + heart) regardless of photo count; carousel arrows visible on focus.
- [ ] Empty state: zero results shows `Empty` with clear-filters and the single Find-me action; error state shows retry.
- [ ] Loading: `/listings` and `/` show skeletons that match final layout (CLS < 0.1 in Lighthouse).
- [ ] Perf: home TTFB improves vs baseline (ISR); hero LCP ≤ 2.5 s mobile on throttled 4G.
- [ ] Dark mode and `am` pass for every changed component.
- [ ] Admin smoke pass unchanged.

---

## Phase 4 — Property detail page and conversion flow

**Objective.** Turn the detail page into a clear, single-pass decision flow: price and trust up top, one action cluster, a gallery that is accessible, and a contact surface that works on a phone.

**Scope.** `/listings/[id]` page, gallery, contact rail/bar, description, amenities, location map, similar listings, loading/not-found.

**Files to touch**
- `(public)/listings/[id]/page.tsx`, `loading.tsx`, `not-found.tsx`.
- `components/marketplace/listing-gallery.tsx`, `listing-contact.tsx`, `listing-description.tsx`, `amenities-grid.tsx`, `location-map.tsx`, `location-map-view.tsx`, `share-button.tsx`, `favorite-button.tsx`, `report-listing.tsx`, `negotiation-signal.tsx`, `offer-sheet.tsx` (touch targets/Field), `discount-countdown.tsx`.
- `messages/en.json`, `am.json` — gallery/contact strings (keys created in Phase 1.6).

**Files to create**
- `components/marketplace/listing-header.tsx` (badges ≤ 3, H1, location, **price block**, age/ID, action cluster), `listing-facts.tsx` (hero facts chips + details list without duplicates), `listing-section-nav.tsx` (sticky anchors), `listing-gallery-lightbox.tsx` (Dialog), `mobile-cta-bar.tsx`, `location-card.tsx` (static preview + "Open in Maps" + "View larger map" Dialog).

**Files to delete.** The dead non-lightbox branch in `GalleryArrow` (`listing-gallery.tsx:477-482`) — removed with the rewrite.

**Required shadcn components.** `Card`, `Button` (touch, whatsapp/telegram), `Badge`, `Breadcrumb`, `Carousel`, `Dialog`, `AspectRatio`, `Tabs` (or anchor nav), `Collapsible`, `Sheet side="bottom"`/`Drawer`, `Separator`, `Alert`, `DropdownMenu` (overflow: share/report), `Sonner`, `Skeleton`.

**Step-by-step tasks**

| # | Task | Findings |
|---|---|---|
| 4.1 | **Header block.** Price (and `/month`, deal price, countdown) directly under the title at all breakpoints, tabular numerals; price-per-m² beneath. Cap badges at 3 (status, verified, deal) — `Negotiable` becomes a quiet text line; one favourite + share + overflow(report) cluster. | A-03, X-02, X-03 |
| 4.2 | **De-duplicate facts.** Hero facts chips = beds · baths · area · type (property type via `card.type*`, not `cap()`); Details list excludes those; "furnished" lives in Amenities only; "negotiable" once. Karta strip folded into one line in Details. | X-03, X-01 (detail), C-05 |
| 4.3 | **Gallery.** Single render tree (no duplicated hero fetch); mobile = `Carousel` + counter; desktop = mosaic (`AspectRatio`), "Show all photos" translated; lightbox = `Dialog` full-screen with `Carousel`, focus trap/restore, Esc, arrow keys, thumbnails with focus rings; video tile unchanged semantically; i18n alt text; `onError` fallback. | R-02, R-06, C-11, C-05, C-07, A-22 |
| 4.4 | **Contact rail (desktop).** `Card`; price block is *not* repeated at 3xl if shown in header — show compact price + deal there; primary = Send offer, secondary = Talk to GezaLink; channel buttons via `Button variant="whatsapp"/"telegram"` (≥ 4.5:1); trust line once; save/share removed from the rail. | R-12, C-02, X-02, X-01 |
| 4.5 | **Mobile bar.** One row: price (with unit) + single primary CTA; secondary actions in a bottom `Sheet`; `pb-[env(safe-area-inset-bottom)]`; hide when the footer enters the viewport (IntersectionObserver); `<main>` gets matching bottom padding. | C-10, C-08 |
| 4.6 | **Contact errors.** Catch `recordContactInquiry` failures → inline `Alert` with retry; success announced via `role="status"`. | C-30, A-17 |
| 4.7 | **Section nav + breadcrumb.** `Breadcrumb` (Home › Buy/Rent › Area › title, links preserve filters, truncating); sticky anchor nav from `md`. | A-04, A-16, R-10 |
| 4.8 | **Location.** Always compact attribution; static preview becomes interactive in a Dialog; "Open in Maps" link when `show_map`, otherwise area label only; neighbourhood facilities as chips. | C-09, C-22, A-13 |
| 4.9 | **Description & amenities.** Body copy `text-base text-foreground/90`; `Collapsible`; show all amenities when ≤ 8. | C-32, C-31, R-18 |
| 4.10 | **Skeleton parity.** `loading.tsx` uses `PageContainer`, the final grid, mosaic aspect and `rounded-2xl`; rail height matches. | C-18 |
| 4.11 | **Reveal.** Remove `Reveal` from detail sections (content visible by default); keep a CSS-only entrance if desired. | C-27 |
| 4.12 | **Not-found.** Uses `EmptyState as="h1"`; suggests similar listings/search. | C-15 |

**Verification checklist**
- [ ] Price is visible without scrolling on a 375×667 viewport, without the bottom bar.
- [ ] Mobile bar: ≤ 80 px tall, never overlaps the footer or the iOS home indicator; both CTAs ≥ 44 px.
- [ ] Gallery: Network panel shows the hero image fetched once at 1280 px and once at 375 px; lightbox traps focus, Esc closes, focus returns to the originating tile; arrow keys work; swipe works on touch; works with 0, 1, 2, 5, 20 photos and with/without video.
- [ ] Contrast: WhatsApp/Telegram buttons ≥ 4.5:1; dark-mode primary CTA ≥ 4.5:1.
- [ ] Direct-contact listing and managed listing both render correctly (Send offer + Talk vs channel buttons); offer sheet opens from both rail and bar.
- [ ] `am`: every string in the gallery/contact/header is Amharic; no raw enum labels ("Apartment") leak.
- [ ] Sold/rented, deal-active, no-photo, no-map, no-description variants render without layout breaks.
- [ ] JSON-LD and meta unchanged (diff the page source).
- [ ] CLS < 0.1 on `/listings/[id]` mobile Lighthouse; LCP ≤ 2.5 s.
- [ ] Map shows attribution; no console errors from MapLibre.

---

## Phase 5 — Responsive polish, accessibility and cleanup

**Objective.** Close out the long tail, enforce the guard rails, and remove dead code so the improvements stay improved.

**Scope.** Secondary pages (`/owner`, `/company/*`, `(member)/*`, `/favorites`, `/saved-searches`, `/offer-confirm`), repo-wide sweeps, CI gates, deletions.

**Files to touch**
- `owner/page.tsx`, `company/{about,contact,faq}/page.tsx`, `(member)/**`, `favorites/page.tsx`, `saved-searches/page.tsx`, `components/marketplace/{account-nav,my-offers-list,my-requests-list,offer-thread,appointments-list,appointment-detail-view,notifications-list,profile-form,favorites-view,saved-searches-view,clear-guest-data,guest-offer-confirm,sign-out-button}.tsx`.
- `eslint.config.mjs` — add `no-restricted-syntax` rules for raw `<button|input|select|textarea` and JSX text literals in `components/marketplace/**`.
- `.github/workflows/lighthouse.yml`, `lighthouserc.json` — flip budgets to blocking.
- `packages/ui-web/*` — remove duplicate Button/stale Tailwind config if unused.

**Files to create.** `components/marketplace/store-badges.tsx`, `contact-form.tsx`, `__guards__/no-raw-controls.test.ts` (final: empty allow-list).

**Files to delete.** `ui-web` duplicate button/config (**X-06**), unused tokens, any remaining `ctaVariants` references, the temporary `/__ui` dev route if created in Phase 2.

**Required shadcn components.** `Tabs`/`ScrollArea` (account nav), `Accordion` (FAQ, optional), `Field`/`Input`/`Textarea` (contact form), `Alert`, `Button`, `Empty`, `Sonner`.

**Step-by-step tasks**

| # | Task | Findings |
|---|---|---|
| 5.1 | **Owner page.** Primary "Get the Gezalink Owner app" button + store badges/QR on desktop; deep link only on mobile UAs; `Badge` variants replace `bg-gold-solid` overrides. | A-14, C-35, R-08 |
| 5.2 | **Contact page.** `Field` form (name, phone, message) → existing inquiry action; `SUPPORT_EMAIL` from config. | A-09, C-25 |
| 5.3 | **FAQ/About.** Group FAQs by audience with anchors; decide native `<details>` vs `Accordion` (keep native if no-JS parity matters); About gets stats/imagery. | A-18, A-19, R-15 |
| 5.4 | **Account area.** `AccountNav` mobile → `Tabs`/`ScrollArea`; migrate remaining raw buttons/inputs in member lists; error states use `Alert` + retry. | R-16, R-01, R-04 |
| 5.5 | **Repo-wide sweeps** against the audit tables: focus rings (**C-07**), touch targets (**C-08**), heading levels (**C-15**), z-index (**C-24**), hard-coded English (**C-05**), contrast (**C-03/04**). Fix stragglers; confirm `no-raw-controls` allow-list is empty. | C-05, C-07, C-08, C-15, C-24 |
| 5.6 | **Responsive pass** at 320/375/768/1024/1280/1536 for every §0.3 page; fix overflow, cramped grids, awkward stacking (e.g. 768 px two-column density, 1024 px three-column card width, map pane widths). | C-21, C-28, C-33 |
| 5.7 | **i18n overflow pass.** Pseudo-localise (`am` + +40 % padded `en`) for every button, chip, badge, tab, nav item, card meta row: confirm truncation uses `line-clamp`/`truncate` with a tooltip or wraps without breaking layout; test 320 px. | C-14, C-05 |
| 5.8 | **Accessibility pass.** axe-core (Playwright) on each page in both themes/locales; keyboard-only walk-through of search → filter → card → detail → contact → offer; screen-reader spot check of combobox, filter sheet, lightbox, toasts; verify `prefers-reduced-motion` and `forced-colors`. | C-07, R-02 |
| 5.9 | **Cleanup.** Delete dead code (**X-06**), unused tokens, `ui-web` duplicates, stale `auth-input` classes only if confirmed outside scope (flag to owner — **X-10**). | X-06, X-10, X-11 |
| 5.10 | **Gates.** Make Lighthouse budgets and the three guard tests blocking in CI; add ESLint rules; document the marketplace UI conventions in `apps/portal/components/marketplace/README.md` (primitives to use, tokens, i18n rule, a11y minimums). | Cross-cutting |
| 5.11 | **Server-HTML & perf recheck.** Re-run Phase 0 checks (C-11, C-16, R-05); compare Lighthouse before/after; record deltas in this folder. | C-11, C-16 |

**Verification checklist**
- [ ] **Zero** raw `<button|input|select|textarea` in `components/marketplace` and `(public)` (guard test green with empty allow-list).
- [ ] axe: 0 serious/critical violations on all §0.3 pages × (en, am) × (light, dark).
- [ ] Keyboard-only run completes search → detail → contact/offer without a trap or invisible focus.
- [ ] Lighthouse (mobile) on `/`, `/listings`, `/listings/[id]`: a11y ≥ 95, CLS ≤ 0.1, LCP ≤ 2.5 s, best-practices ≥ 95; budgets enforced.
- [ ] `am` at 320 px: no horizontal page scroll, no overlapping text anywhere in the matrix.
- [ ] Responsive: no horizontal scroll at any listed width; grids use sensible column counts at 768 and 1024; touch targets ≥ 44 px for primary actions, ≥ 24 px everywhere.
- [ ] `grep -r "cta'" apps/portal` empty; `ui-web` duplicates gone; no unused exports (run `knip`/ts-prune on the folder).
- [ ] Admin smoke pass unchanged; `pnpm type-check && pnpm lint && pnpm test` green at repo root.
- [ ] Final screenshot matrix reviewed against Phase 0 baseline and signed off.

---

## Appendix A — Finding → phase map

| Phase | Findings closed |
|---|---|
| 0 | (measurement; unblocks verification of C-11, C-16, C-25, C-36, R-05) |
| 1 | C-02 (tokens), C-03, C-04, C-05 (shared/close/catalog), C-06, C-08 (header/locale), C-13, C-14, C-15 (footer), C-16, C-24 (tokens), C-25, C-36, C-37, A-09 (footer), A-21 (drawer), R-11, X-08, X-09, X-11 |
| 2 | R-01, R-07, R-08 (primitive), R-09, R-17, R-18, C-31, C-32, C-12 (primitive), C-07 (foundation), A-15, X-06 (ui-web), R-04 (report-listing) |
| 3 | C-01, C-05 (chips), C-12, C-17, C-19, C-20, C-21, C-23, C-24 (map), C-26, C-27 (home), C-28, C-29, C-33, C-34, C-38, A-01, A-02, A-05, A-06, A-07, A-08, A-10, A-11, A-12, A-20, A-22 (cards), R-02 (find-me), R-03, R-04, R-05, R-08, R-13, R-14, X-01 (home), X-04, X-05, X-07 |
| 4 | C-02 (apply), C-08 (detail), C-09, C-10, C-11, C-18, C-22, C-27 (detail), C-30, A-03, A-04, A-13, A-16, A-17, A-22 (gallery), R-02 (lightbox), R-06, R-10, R-12, X-01 (detail), X-02, X-03 |
| 5 | C-35, A-14, A-09, A-18, A-19, R-15, R-16, X-10, + sweeps for C-05/C-07/C-08/C-15/C-24, final R-01/R-04 |

Every one of the 89 findings appears in exactly one phase's closing set or in a sweep; the Phase 5 sweeps are the safety net for any miss.

## Appendix B — Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Editing shared `ui/*` regresses the admin | High (95 importers of `Button`) | Additive variants only; admin smoke pass in every PR; screenshot pin of admin pages in Phase 2. |
| `shadcn add` overwrites a customised primitive | High | `--dry-run`/`--diff` first; never `--overwrite`; hand-merge. |
| base-nova component missing or API differs from Radix docs | Medium | Phase 0 dry-run table; build on Base UI primitive with the same prop shape. |
| New dependencies bloat public bundles | Medium | Install in `apps/portal` only; record route-level JS deltas in Phase 2; lazy-load `Command`/`Carousel` below the fold. |
| Search suggestions add DB load | Medium | Debounce, ≥ 2 chars, `take: 5/3` already in `searchAutocomplete`, rate-limit via existing `enforceRatelimit`, feature flag. |
| Amharic copy quality | Medium | Route through the existing review sheet process (`docs/oct_21/amharic_review.md`). |
| Font/typography change shifts layout everywhere | Medium | Do it in Phase 1 alone, with screenshot diff, before any component work. |
| Static ISR pages cache stale new UI | Low | `revalidate` values are short (60–300 s); purge on deploy. |
| Scope creep into admin/auth styling (`.auth-*`) | Low | Out of scope; flagged as X-10 to its owner. |

## Appendix C — Definition of done (whole programme)

1. All Critical and High findings closed; Medium/Low closed or explicitly deferred with a ticket.
2. Guard tests (contrast, `am` parity, no raw controls) and Lighthouse budgets are blocking in CI.
3. One button, one badge, one input/select, one dialog/sheet pattern in the marketplace — all shadcn base-nova — and the admin visually unchanged.
4. Public pages pass axe with 0 serious/critical issues in `en`/`am` × light/dark, and a keyboard-only user can complete search → detail → contact.
5. Before/after Lighthouse and screenshot matrices are filed in `docs/UI/public_web/`.
