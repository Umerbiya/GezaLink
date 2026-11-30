# Public Web — UI/UX Audit

> **Scope:** `apps/portal/src/app/[locale]/(public)/**` plus every shared component it imports
> (`apps/portal/components/marketplace/*`, `components/ui/*`, `components/brand`, `components/theme-toggle`,
> `src/app/globals.css`, `src/app/[locale]/layout.tsx`, `packages/ui-web` map/geo helpers).
> **Date:** 2026-11-28 · **Mode:** read-only. No source, config or style file was modified; only this report and
> `impelementation_plan.md` were written.
> **Companion:** [`impelementation_plan.md`](./impelementation_plan.md) (filename spelled as requested).

## 0. Method and limits — read this first

- **Static audit.** Every route, layout and imported component was read in full. The Playwright MCP server failed to
  connect (`CONNECT_TIMEOUT`), so **nothing here was observed in a browser.** Findings are code-evidenced
  (`File:Line`). Contrast ratios were *computed* from the real tokens in `globals.css` (WCAG 2.x formula), not eyeballed.
  Items whose truth depends on runtime behaviour are tagged **(verify)** and listed again in §6.
- **The "UI UX pro max" skill is not installed** in this environment (not in the skill list). The audit applies the
  shadcn/ui, WCAG 2.2 AA and real-estate-portal conventions directly.
- **Important stack fact that shapes every recommendation:** `apps/portal/components.json` is `style: "base-nova"` and
  the primitives in `components/ui/*` are built on **`@base-ui/react`, not Radix** (`ui/button.tsx:1`, `ui/dialog.tsx`,
  `ui/sheet.tsx:4`, `ui/select.tsx:4`). New components must come from the **base-nova** registry, and Radix-flavoured
  snippets from the web will not drop in. Only `@radix-ui/react-slot` and `react-switch` remain as Radix deps.
- **Blast radius:** `components/ui/*` is shared with the admin dashboard. Non-public importers today:
  `button` 95 files, `badge` 66, `input` 48, `dialog` 42, `select` 26. **Any change to a shared primitive's default
  look is an admin regression.** Every "replace with shadcn" recommendation below is therefore *additive*
  (new variants/sizes, or `.marketplace`-scoped tokens), never a rewrite of defaults.

Severity scale: **Critical** = a core task is broken or an essential control is illegible/unreachable ·
**High** = significant defect on a primary flow, an accessibility failure, or a systemic design-system break ·
**Medium** = real friction/inconsistency, workaround exists · **Low** = polish.

---

## 1. Executive summary

### Overall maturity

| Dimension | Score /10 | Read |
|---|---|---|
| Visual identity & hierarchy | **7.0** | Coherent emerald brand, restrained cards, good whitespace, real light/dark tokens. This is a better-than-typical starting point; the Oct-21 overhaul (page shell, `PageContainer`/`PageHeader`/`EmptyState`, `(member)` group) shows. |
| Discovery & search UX | **5.0** | Free-text only; location facet is wired but never rendered; no suggestions despite an API for them; toolbar is crowded. |
| Listing detail & conversion | **5.5** | Strong gallery and contact modes, but price is missing from the page flow, trust messaging repeats three times, and the mobile bar is heavy. |
| Design-system consistency | **4.0** | Two parallel button systems plus 55 raw `<button>`s, 10 raw form controls, 2 hand-rolled modals, ad-hoc pills instead of `Badge`. |
| Accessibility | **5.0** | Good bones (skip link, landmarks, `aria-current`, sr-only spec labels, reduced-motion) undermined by invisible focus on several controls, hand-rolled dialogs without focus management, and four contrast failures. |
| i18n resilience (en/am) | **5.0** | Catalog is complete for `am`, but 72 `am` strings are still English and ~10 UI strings are hard-coded English in components. Typography is not tuned for Ethiopic. |
| Responsive | **6.0** | Mobile-first and mostly sound; a header dead-zone at 768–1023 px and a heavy fixed bottom bar are the main faults. |
| **Overall** | **~5.5 / 10** | A solid foundation that reads as "good template", not yet "professional property platform". Most of the gap is consistency and a few high-leverage fixes, not a redesign. |

### Findings by severity and bucket

Counts are generated from the tables in §4 (re-run `grep -c` on the table rows if you edit them).

| Bucket | Critical | High | Medium | Low | Total |
|---|---:|---:|---:|---:|---:|
| To Add | 0 | 3 | 12 | 7 | 22 |
| To Correct | 2 | 8 | 20 | 8 | 38 |
| To Replace | 0 | 4 | 10 | 4 | 18 |
| To Remove | 0 | 2 | 4 | 5 | 11 |
| **Total** | **2** | **17** | **46** | **24** | **89** |

### Top systemic issues

1. **Two button systems, no shared source of truth.** `ctaVariants` (`marketplace/cta.ts:9`, 18 importers) vs `ui/Button`
   (8 importers) vs 55 raw `<button>` elements. They disagree on radius (pill vs `rounded-lg`/`rounded-md`), height
   (40–48 px vs 28–36 px) and focus ring. This single issue explains most visual inconsistency in the toolbar and detail page.
   → R-01.
2. **The most important search facet — location — is dead UI.** `FilterSheet` renders its sub-city picker only when
   given `subCities`, and no public page ever passes it (`listings/page.tsx:88`, `map/map-view.tsx:136`).
   `searchAutocomplete()` exists in `packages/api/src/public/search.ts:555` and has **zero callers**. → C-01, A-01.
3. **Accessibility debt concentrated in custom controls:** invisible keyboard focus (carousel arrows, filter segments,
   type chips, filter chips), hand-rolled dialogs with no focus trap (gallery lightbox, "Find me" modal), and failing contrast on
   the WhatsApp CTA (1.98:1), dark-mode primary buttons (3.88:1) and small red text (3.4–3.9:1). → C-02…C-08, R-02.
4. **Hard-coded English leaks into the Amharic UI** and Ethiopic typography is untuned (tight leading, negative tracking). → C-05, C-14.
5. **Trust signalling is repetitive instead of strong.** "Verified/Karta-checked" appears 4× on the home hero and 3× on the
   detail page; favourite/share appear 3× on detail; "furnished" 4×. Repetition dilutes trust and wastes the
   first screen. → X-01…X-03.
6. **Detail page hides the price from the page flow** (only in the rail on desktop, only in a truncated fixed bar on mobile). → A-03.

### Quick wins (≤ 1 day each, low regression risk)

| # | Fix | Finding | Why it is quick |
|---|---|---|---|
| 1 | Pass `subCities` to `FilterSheet` and `subCityNames` to `FilterChips` | C-01 | Two props, one existing query |
| 2 | Add `focus-visible` rings to the 12 controls that lack them | C-07 | Class strings only |
| 3 | Use existing i18n keys `listings.filters.upTo/from` in chips; move 8 hard-coded strings to the catalog; translate `common.loadMoreError` | C-05 | Keys already exist for the chips |
| 4 | WhatsApp/Telegram button: dark text or darker fills | C-02 | Two constants |
| 5 | Add `--danger-text` token (#c4262c) and use it for small red text | C-04 | One token, ~6 call sites |
| 6 | Restore map attribution on the detail map | C-23 | One flag |
| 7 | Put price in the detail header block | A-03 | Reuses existing formatter |
| 8 | Show "List property" and "Saved" in the 768–1023 px header | C-06 | Breakpoint classes |

---

## 2. Route and component inventory

### 2.1 Routes under `(public)`

| Route | File | Notes |
|---|---|---|
| `/` | `(public)/page.tsx` (220 L) | Hero + search, featured grid, how-it-works, recently viewed. `force-dynamic`, no `loading.tsx`. |
| `/listings` | `listings/page.tsx` (133) + `loading.tsx` + `error.tsx` + `actions.ts` | Results + toolbar; SSR first page, client infinite scroll. |
| `/listings/[id]` | `listings/[id]/page.tsx` (451) + `loading.tsx` + `not-found.tsx` | Detail. ISR 300 s. |
| `/map` | `map/page.tsx`, `map/map-view.tsx` (247), `map/actions.ts` | Split-view map search. |
| `/discounts` | `discounts/page.tsx` + `loading.tsx` + `error.tsx` | Price-drop feed. ISR 60 s. |
| `/favorites`, `/saved-searches` | `favorites/page.tsx`, `saved-searches/page.tsx` | Guest-first; client stores. |
| `/owner` | `owner/page.tsx` (125) + `loading.tsx` | Owner explainer / "my properties". |
| `/company/{about,contact,faq,privacy,terms}` | `company/*/page.tsx` | Static content. |
| `/offer-confirm/[token]` | `offer-confirm/[token]/page.tsx` | Guest offer confirmation. |
| `(member)/account`, `/account/profile`, `/account/requests`, `/offers`, `/offers/[id]`, `/appointments`, `/appointments/[id]`, `/notifications` | `(member)/**` | Signed-in shell (`layout.tsx`, `loading.tsx`, `notifications/error.tsx`). |
| Boundaries | `layout.tsx`, `error.tsx`, `not-found.tsx`, `[...rest]/page.tsx` | Public chrome, global error, branded 404, catch-all → 404. |
| Server actions | `actions.ts`, `listings/actions.ts`, `map/actions.ts` | Not UI. |

### 2.2 Shared components imported (`components/marketplace/*`, 56 files)

- **Chrome:** `site-header`, `mobile-nav`, `site-footer`, `locale-switcher`, `header-auth-button`, `notifications-bell`, `account-nav`, `sign-out-button`, `auth-modal-host`, `auth-intent-opener`, `theme-toggle`, `brand/brand-icon`.
- **Page shell:** `page-shell` (`PageContainer`, `PageHeader`, `EmptyState`), `cta` (`ctaVariants`), `reveal`, `skeletons`, `route-error`, `map-loading`, `json-ld`.
- **Discovery:** `search-bar`, `type-chips`, `filter-sheet`, `filter-chips`, `sort-menu`, `save-search-button`, `find-me-dialog`, `load-more-listings`, `discounts-banner`, `next-viewing-banner`, `saved-searches-view`, `favorites-view`, `recently-viewed-rail`.
- **Card & grid:** `property-card`, `property-grid`, `card-image-carousel`, `favorite-button`, `discount-countdown`, `hero-showcase`.
- **Detail:** `listing-gallery`, `listing-contact`, `listing-description`, `amenities-grid`, `location-map`, `location-map-view`, `share-button`, `report-listing`, `negotiation-signal`, `record-view`, `offer-sheet`.
- **Member:** `my-offers-list`, `offer-thread`, `appointments-list`, `appointment-detail-view`, `my-requests-list`, `notifications-list`, `profile-form`, `guest-offer-confirm`, `clear-guest-data`.
- **shadcn primitives actually used by public UI** (import counts): `button` 8, `input` 5, `sheet` 3, `badge` 2, `switch` 1, `select` 1, `dialog` 1.
  Available but unused by public UI: `card`, `separator`, `tooltip`, `avatar`, `dropdown-menu`, `textarea`, `table`, `searchable-select`.
  **Not installed at all:** `skeleton`, `tabs`, `toggle-group`, `label`/`field`, `checkbox`, `slider`, `popover`, `command`,
  `carousel`, `accordion`, `breadcrumb`, `pagination`, `sonner`, `alert`, `empty`, `spinner`, `aspect-ratio`, `collapsible`, `scroll-area`, `input-group`.
- **Global:** `src/app/globals.css` (tokens, `.marketplace` theme, motion), `src/app/[locale]/layout.tsx` (fonts, providers).

### 2.3 What is already good (keep)

- `.marketplace` scoped brand theme with light **and** dark token sets, and `body:has(.marketplace)` so portalled overlays inherit it (`globals.css:184-254`).
- `PageContainer` / `PageHeader` / `EmptyState` give consistent widths and empty states (`page-shell.tsx`).
- `auth-modal-host.tsx` correctly uses shadcn `Dialog` with title/description and `role="alert"` errors — the pattern to copy.
- Skip link, `<main id tabIndex=-1>`, labelled landmarks, `aria-current`, sr-only spec labels on cards, `prefers-reduced-motion` handling.
- Listing detail JSON-LD, hreflang alternates, ISR, and private-page `noindex`.
- `aria-live` result counts, `role="search"`, fail-safe empty/error states on `/listings` and `/map`.

---

## 3. Contrast ledger (computed from `globals.css`)

| Pair | Ratio | Verdict | Where used |
|---|---|---|---|
| White on `#25D366` (WhatsApp fill) | **1.98** | ❌ fails (even for large text) | `listing-contact.tsx:32,136-139` |
| White on `#0088CC` (Telegram fill) | **3.89** | ❌ small text | `listing-contact.tsx:33,148-151` |
| **Dark** white on `--primary #12936a` | **3.88** | ❌ small text | `globals.css:230-231`; every primary CTA, header sign-in, active type chip in dark mode |
| **Dark** `text-brand #12936a` on `brand-light #12291f` | **3.97** | ❌ small text | active nav pill (`site-header.tsx:84`), `bg-brand-light text-brand` badges |
| Light `text-danger #e5484d` on card `#fff` | **3.91** | ❌ small text | countdown `discount-countdown.tsx:39`, owner note `owner/page.tsx:97`, banner label `discounts-banner.tsx:23` |
| Light `text-danger` on `danger-bg #fdecec` | **3.43** | ❌ | discount count pill `discounts/page.tsx:67` |
| Light `text-gold #9a6b12` on `gold-bg #fbf3e2` | **4.24** | ❌ small text | "Open to offers"/"Premium" badges `listings/[id]/page.tsx:282,287` |
| Light placeholder (`muted-foreground/80`) on card | 4.41 | ⚠️ borderline | `search-bar.tsx:57` |
| `--ink-muted #9a9a9f` on white | 2.80 | ❌ if ever used for text | token defined `globals.css:209`; **not currently used** — delete or restrict to decoration |
| Light white on `--primary #0e7a57` | 5.33 | ✅ | primary CTA (light) |
| Light `text-brand` on `brand-light` | 4.68 | ✅ | |
| Dark `text-brand` on page `#0d0f0e` | 4.95 | ✅ | |
| Dark `text-danger #ff6b70` on card | 6.27 | ✅ | |
| White on `danger-solid #c4262c` | 5.74 | ✅ | |

Large deal prices (`text-xl/3xl font-bold text-danger`) are ≥ 18.66 px bold, so 3:1 applies and they pass; the failures are the
small `text-xs/sm` uses.

---

## 4. Findings

Format: **ID · Severity · File:Line · Current issue · Concrete target state.**
IDs are stable and referenced by the implementation plan. `(verify)` = needs a browser/network check.

### 4.1 To Correct — broken, misaligned, inaccessible, mis-localised

| ID | Sev | File:Line | Current issue | Target state |
|---|---|---|---|---|
| C-01 | **Critical** | `listings/page.tsx:88,95`; `map/map-view.tsx:136,146`; `filter-sheet.tsx:102,195-211`; `filter-chips.tsx:36,58` | `FilterSheet` and `FilterChips` are mounted with **no props**. `subCities` defaults to `[]`, so the sub-city picker (`:195`) never renders; a URL with `sub_city_id` shows a generic "Sub-city" chip (`:58`). Location is the #1 property-search facet and is unreachable in the UI. | Fetch sub-cities once (server, cached) in `listings/page.tsx` and `map/page.tsx`; pass `subCities` and `subCityNames`. Replace the raw `<select>` with a searchable shadcn `Select`/`Command` (see A-01, R-03). |
| C-02 | **Critical** | `listing-contact.tsx:32-33,121-153` | White text on WhatsApp green is **1.98:1**; on Telegram blue 3.89:1. These are the primary conversion buttons on direct-contact listings. Colours are hard-coded hex + inline `style`. | Define `--whatsapp`/`--telegram` fill tokens that pass 4.5:1 with white (e.g. WhatsApp `#128C4A`/`#0B7A3E`, Telegram `#0077B5` darkened to ≥4.5) or use dark text on the brand green; expose as `Button` variants `whatsapp`/`telegram`. Remove inline `style`. |
| C-03 | **High** | `globals.css:230-231,243-245` (dark `.marketplace`) | Dark-mode `--primary #12936a` with white `--primary-foreground` = **3.88:1**; dark `text-brand` on `brand-light` = **3.97:1**. The comment says "brighter emerald for AA on dark" — it is brighter *for text on dark*, but it breaks *white text on the fill*. | Split tokens: keep a darker **fill** (`--primary`, ≥4.5 with white — the light-mode `#0e7a57` already gives 5.33) and introduce `--brand-text` (the brighter emerald) for text/icons on dark surfaces. Retarget `text-brand` to `--brand-text`. Add a unit test that fails if any documented pair drops below 4.5. |
| C-04 | **High** | `globals.css:203,212`; `discount-countdown.tsx:39`; `owner/page.tsx:97`; `discounts-banner.tsx:23`; `discounts/page.tsx:67`; `listings/[id]/page.tsx:282,287`; `report-listing.tsx:70,131` | Small red text is 3.4–3.9:1; small gold-on-gold-bg 4.24:1. | Add `--danger-text` (`#c4262c`, 5.74 on white) and `--gold-text` (darker than `#9a6b12`); keep current `--danger` for large type and tints only. |
| C-05 | **High** | `listing-gallery.tsx:169,220,280,329,338-339`; `ui/dialog.tsx:75`; `ui/sheet.tsx:75`; `filter-chips.tsx:63-66`; `listings/[id]/page.tsx:77-79,146,150,158,64`; `messages/am.json` (`common.loadMoreError` + 71 more) | Hard-coded English in a bilingual product: "Show all photos", "photos" in the counter, "— photo N of M" alt text, "Previous item/Next item", sr-only "Close" on every dialog/sheet, chip text "Up to"/"From" (**the catalog already has `listings.filters.upTo/from`**), `cap()` title-cases the raw enum (`"Apartment"`, `"under construction"`) instead of using `card.type*`/`construction*`, and `purpose` is interpolated raw into the meta description. 72 `am` strings are still English (e.g. `offers.thread.*`, `account.navRequests`, `common.loadMore*`). | Route every string through `next-intl`; add keys for the gallery; use `card.type*` for property type; add a vitest guard that fails if an `am` value has no Ethiopic characters (allow-list for emails/brands) and a lint rule banning JSX text/aria literals in `components/marketplace`. Add `aria-label` i18n to `Dialog`/`Sheet` close via a `closeLabel` prop defaulting from `common.close`. |
| C-06 | **High** | `site-header.tsx:93-106`; `mobile-nav.tsx:45` | Between 768 and 1023 px the drawer trigger is hidden (`md:hidden`) **and** "List property" (`lg:inline-flex`) and "Saved homes" (`xl:inline`) are also hidden → the primary owner CTA and favourites are unreachable from the header on tablets and small laptops. | Show a compact icon button for Saved (heart + count) from `md`, and "List property" from `md` as an icon+label that collapses to a `+` icon below `lg`. Keep the full drawer for `<md`. |
| C-07 | **High** | `filter-sheet.tsx:82-91` (SegBtn), `:147` (trigger); `type-chips.tsx:41-47`; `filter-chips.tsx:90-95,100-105`; `card-image-carousel.tsx:81-100`; `save-search-button.tsx:36`; `find-me-dialog.tsx:69,89`; `share-button.tsx:41-44`; `listing-contact.tsx:122-151,196-200,268-273`; `listing-gallery.tsx:299-306,347-356`; `amenities-grid.tsx:56-60`; `listing-description.tsx:30-37` | Controls with **no `focus-visible` style at all**, or focusable-but-invisible: carousel arrows are `opacity-0` and only revealed by `group-hover` (`:86,96`), so keyboard users tab onto invisible buttons. | One shared focus recipe (`focus-visible:ring-[3px] ring-ring/50`) delivered by the shadcn `Button`/`ToggleGroup`/`Badge` primitives so it cannot be forgotten; add `focus-visible:opacity-100` to carousel arrows (or use shadcn Carousel). |
| C-08 | **High** | `ui/button.tsx:27` (`lg` = `h-9`); `listing-contact.tsx:279-295`; `header-auth-button.tsx:38`; `filter-chips.tsx:94`; `locale-switcher.tsx:38`; `filter-sheet.tsx:86`; `favorite-button.tsx:45`; `card-image-carousel.tsx:86` | Touch targets: the **mobile primary CTAs ("Send offer", "Talk to GezaLink") are 36 px** (`Button size="lg"` is `h-9`); header sign-in 36 px; filter chips ~28 px; locale switcher ~24 px; favourite 36 px. | Primary mobile actions ≥ 44 px; secondary controls ≥ 40 px; none below 24 px (WCAG 2.2 AA). Add an additive `size="touch"` (h-11) and `size="icon-touch"` to `ui/button` — do **not** change `lg`, 95 admin files use it. |
| C-09 | **High** | `location-map-view.tsx:51` vs `packages/ui-web/src/web/ListingMap.tsx:336` | The detail-page map sets `attributionControl: false` on OpenFreeMap/OSM tiles; the `/map` page keeps a compact attribution. OSM/OpenFreeMap terms require attribution. | `attributionControl: { compact: true }`. |
| C-10 | **High** | `listing-contact.tsx:245,253`; `listings/[id]/page.tsx:176` | Mobile fixed bar: no `env(safe-area-inset-bottom)` padding; when both Offer and Talk buttons show it is ~150 px (≈ 22 % of a 667 px viewport); the struck-through price drops the unit (`formatEtb(price)` vs `formatEtb(price, unit)` at `:253`); `pb-28` is only on the page container, so the bar covers the **footer** at the end of the page. | Safe-area padding; collapse to one row (price + single primary CTA, secondary actions in a `Drawer`); consistent unit; add bottom padding to `<main>` or hide the bar when the footer intersects. |
| C-11 | **Medium** | `listing-gallery.tsx:175-248` and `:251-283` (+`:218-226`, `:415-423`) | Mobile carousel and desktop mosaic are both mounted and both mark the first image `priority` (CSS `hidden` does not stop the fetch) → the LCP image is requested twice, ~hundreds of KB wasted per view **(verify in Network panel)**. | Render one tree: a single responsive `<Image>` set with `sizes`, or `useMediaQuery` after hydration; only the visible variant gets `priority`. |
| C-12 | **Medium** | `search-bar.tsx:57-58`; `type-chips.tsx:43`; `filter-sheet.tsx:147`; `save-search-button.tsx:36`; `find-me-dialog.tsx:69`; `sort-menu.tsx:38`+`ui/select.tsx` (h-8) | One toolbar row mixes heights (48 / 38 / 36 / 36 / 36 / **32**) and radii (pill vs `rounded-md`). | One control height (40 px) and one radius on the whole `/listings` and `/map` toolbar, enforced by using the same `Button`/`Select` sizes. |
| C-13 | **Medium** | `layout.tsx:9-16,51,54`; `globals.css:8,50-51,217` | **Three Latin families are loaded** (Geist, Inter, Spline Sans). `--font-sans: var(--font-inter)` references a variable that is never defined (`Inter()` has no `variable`), and `@theme inline { --font-sans: var(--font-sans) }` is self-referential. `body` uses `inter.className`, `.marketplace` overrides to Spline Sans, admin gets Inter. | Decide one body face (+ optionally one display face) for the marketplace; delete the unused families (saves 2 font requests); fix the token chain. |
| C-14 | **Medium** | `home page.tsx:102`; `page-shell.tsx:58`; ~25 `tracking-[-0.0xem]` call sites | Negative letter-spacing and `leading-[1.05]` on headings are tuned for Latin. Ethiopic (Noto Sans Ethiopic) needs ≥ 1.3 leading and zero tracking; tall syllable glyphs can clip or collide **(verify with `am` screenshots)**. | `html:lang(am)` overrides in `globals.css` for `--tracking-heading: 0` and a minimum heading line-height; express heading styles as tokens/utility classes rather than inline arbitrary values. |
| C-15 | **Medium** | `listings/page.tsx:77` → `property-card.tsx:184`; `site-footer.tsx:94`; `page-shell.tsx:103`; `listings/[id]/not-found.tsx:13` | Heading outline skips a level (`h1` → card `h3`); the footer adds four `h2`s; `EmptyState` titles are `<p>` so the 404 fakes a heading with `role="heading"` inside a `<p>`. | Cards use `h2`/`h3` per context (prop `headingLevel`); footer column titles become `<p>`/`<span>` or `h2` visually-hidden-free nav labels; `EmptyState` takes `as="h1"|"h2"`. |
| C-16 | **Medium** | `(public)/layout.tsx:18-20`; `site-header.tsx:27`; `locale-switcher.tsx:22`; `site-footer.tsx:120` | The header and locale switcher read `useSearchParams()`, so on statically rendered/ISR routes (`/listings/[id]`, `/discounts`, `/company/*`) the Suspense fallback — an **empty 64 px bar** — is what the server sends **(verify with `curl` on a built ISR page)**. Nav links are then absent from the initial HTML and appear after hydration. | Render the nav and switcher on the server with no search-param dependency; apply `aria-current`/active styling in a tiny client enhancement that reads `window.location.search` after mount. |
| C-17 | **Medium** | `home page.tsx:18` | `force-dynamic` on the most-visited page: two DB reads per request, no cache, no `loading.tsx`. | `revalidate = 60` (the data is already ISR-safe: `/discounts` does it) and add `loading.tsx` using the hero/grid skeletons. |
| C-18 | **Medium** | `listings/[id]/loading.tsx:5-15` | Skeleton does not match the page: raw container instead of `PageContainer`, `aspect-[16/10]` vs the real 3:2 mosaic, `rounded-xl` vs `rounded-2xl`, rail is a plain block. Layout shift on swap. | Rebuild to the same grid, radii and rail height; share dimensions via constants. |
| C-19 | **Medium** | `load-more-listings.tsx:48-59,85-90` | Infinite scroll with a 600 px look-ahead and no end: users can never reach the footer while results remain; no "Showing X of Y"; the manual button is the same node as the observer sentinel. | Auto-load at most 2 pages then switch to an explicit "Load more (24 of 132)"; keep URL state (`?page=`/cursor) so Back restores position. |
| C-20 | **Medium** | `property-card.tsx:96` | `focus-within:ring-2` also fires on **pointer** focus of the heart button, so clicking "save" leaves a ring on the card. | `has-[a:focus-visible]:ring-2 has-[button:focus-visible]:ring-2`. |
| C-21 | **Medium** | `property-card.tsx:29`; `map-view.tsx:167,187` | `sizes="… 25vw"` assumes 4 columns, but `lg` (1024–1279) has 3 → the browser picks an image ~25 % too small; on `/map` the grid is 1–2 columns inside a 40–46 % pane. | Per-context `sizes` prop (`grid-4`, `grid-3`, `map-pane`, `rail`). |
| C-22 | **Medium** | `location-map-view.tsx:50` | `interactive: false`, fixed `h-64`, no "Open in Maps"/directions link; for approximate listings the circle is the only cue. | Static preview that becomes interactive on tap/click ("View larger map" Dialog), plus an "Open in Maps" link (disabled/obfuscated when `show_map` is false). |
| C-23 | **Medium** | `filter-sheet.tsx:134-143,229-243` | Price/area `<Input type="number">` have **no label** (placeholder only, "Min"/"Max"), no currency affordance, no `min ≤ max` validation, native spinners. | `Field`+`Label` ("Price (ETB)"), `InputGroup` with a "ETB" addon, `inputMode="numeric"`, inline error when min > max. |
| C-24 | **Medium** | `map-view.tsx:207,232`; `listing-gallery.tsx:288`; `ListingMap.tsx:394,410` | Ad-hoc z-index values `z-[100]`, `z-[400]`, `z-[500]`, `z-[600]`, `z-[1000]` alongside shadcn's `z-50`. Overlay-vs-map stacking is fragile. | Define a small layer scale (`--z-header 40`, `--z-bar 40`, `--z-overlay 50`, `--z-map-ui 20`) and use it everywhere. |
| C-25 | **Medium** | `contact/page.tsx:24` vs `seo.ts:5`, `layout.tsx:25` | Support email is `support@gezalink.com`; the canonical site origin is `gezalink.et`. Looks like a trust slip on the contact page **(confirm intended domain)**. | One `SUPPORT_EMAIL` constant sourced from config/`system_configuration`. |
| C-26 | **Medium** | `hero-showcase.tsx:59-61,105` | The pointer-parallax `requestAnimationFrame` loop runs forever (even when the hero is off-screen or the pointer is idle) and the Ken-Burns animation is infinite; the hero image is also `priority`. | Pause rAF when idle/off-screen (IntersectionObserver); stop Ken-Burns after one cycle or remove (X-07). |
| C-27 | **Medium** | `reveal.tsx:39-44`; `globals.css:267-277`; `listings/[id]/page.tsx:354-417` | `.reveal` ships SSR content at `opacity:0` until JS + IntersectionObserver fire → blank sections with JS disabled, in print, in link-preview crawlers and for a beat on slow devices; applied to above-the-fold-adjacent detail sections. | Default to visible; add the animation class only after mount, or use CSS `animation-timeline: view()` with `@supports`. Do not wrap primary content. |
| C-28 | **Medium** | `map-view.tsx:131-147,228,235-243` | On mobile the list pane's header stacks search + chips + filter row + chips (~220 px) before the first card; the view toggle has both a changing label **and** `aria-pressed`, which is contradictory. | Collapse to one row (search + Filters button with count); chips in a horizontal scroller; toggle uses label only (`aria-pressed` removed). |
| C-29 | **Medium** | `search-bar.tsx:29` | Input state is seeded once from the URL and never resynced, so Back/Forward or navigating to `/listings?purpose=rent` from the header leaves stale text. | Key the component on `q` or sync with an effect. |
| C-30 | **Medium** | `listing-contact.tsx:100-116` | `connect()` has `try/finally` and no `catch`: a failed `recordContactInquiry` is an unhandled rejection and the user sees nothing. | Catch → inline `role="alert"` message with retry (see A-17). |
| C-31 | **Low** | `amenities-grid.tsx:27,36-37,55-63` | `LIMIT = 6` with 7 possible amenities: the "+1 more" button hides a single item. | Show all when `items.length ≤ 8`. |
| C-32 | **Low** | `listing-description.tsx:29-37`; `amenities-grid.tsx:56` | Disclosure buttons lack `aria-expanded`/`aria-controls`; body copy is `text-sm text-muted-foreground`, i.e. the main descriptive content is styled as secondary text. | `Collapsible` primitive; body `text-base text-foreground/90`. |
| C-33 | **Low** | `home page.tsx:120-129` | 3-column stats at 320 px with long Amharic labels. | `grid-cols-1 min-[420px]:grid-cols-3` or horizontal scroll-snap. |
| C-34 | **Low** | `find-me-dialog.tsx:60` | Surfaces `res.error.message` raw to users. | Map error codes to localized strings (as `report-listing.tsx` does with `ERROR_KEYS`). |
| C-35 | **Low** | `owner/page.tsx:111-116` | `gezalink://` deep link does nothing on desktop browsers. | Store badges + QR on desktop; deep link only on mobile UA. |
| C-36 | **Low** | `site-footer.tsx:56-58` | Social URLs are guessed handles **(confirm they exist)**. | Source from config; hide any unset. |
| C-37 | **Low** | `locale-switcher.tsx:9,27-47` | "EN | አማ" abbreviations are cryptic, 24 px targets, no language icon. | `DropdownMenu` "English / አማርኛ" with a globe icon (R-11). |
| C-38 | **Low** | `property-card.tsx:119-124` | `ImageOff` fallback only when there is **no URL**; a broken/404 image URL shows an empty grey box. | `onError` → fallback state (A-22). |

### 4.2 To Add — missing states, affordances, trust, layout

| ID | Sev | File:Line | Current issue | Target state |
|---|---|---|---|---|
| A-01 | **High** | `search-bar.tsx:49-60`; `packages/api/src/public/search.ts:555`; `home page.tsx:108`; `listings/page.tsx:85` | Search is a bare text box. The placeholder promises "sub-city, neighbourhood or listing ID" but there is no suggestion list, no recent searches and no area picker. `searchAutocomplete` is implemented and **never called**. | shadcn `Command` in a `Popover` anchored to the input: sections *Areas* (sub-cities → sets `sub_city_id`), *Listings* (→ detail), *Recent* (from the existing guest store). Debounced server action calling `searchAutocomplete`; keyboard (↑↓/Enter/Esc) and `role="combobox"` semantics come with the primitive. |
| A-02 | **High** | `home page.tsx:107-109`; `listings/page.tsx:84-96` | No Buy/Rent choice at the point of search. Purpose is reachable only via the header links or buried in the filter sheet. Every mainstream portal leads with it. | shadcn `Tabs` (or `ToggleGroup`) "Buy · Rent" above the hero input and as the first control in the `/listings` toolbar; selected state mirrors `?purpose`. |
| A-03 | **High** | `listings/[id]/page.tsx:260-303` | The **price is not part of the page content.** Desktop: only in the right rail. Mobile: only in the fixed bottom bar, truncated (`listing-contact.tsx:251,262`). The H1 block has badges, title, location, ID, age — but no price. | Price (and deal price/`/month` unit) directly under the title on all breakpoints, large and tabular; price-per-m² as secondary text. The rail/bar repeats it by design. |
| A-04 | **Medium** | `listings/[id]/page.tsx:255-437` | A 450-line single scroll with no way to jump. Long on mobile. | Sticky in-page section nav (Overview · Details · Amenities · Location · Similar) using `Tabs`-style anchors, visible from `md`. |
| A-05 | **Medium** | `filter-sheet.tsx:270-277` | "Show results" has no count; "Reset" clears the draft but doesn't say so; no price presets/slider. | Footer button "Show 132 homes" driven by a debounced count action; `Slider` + two `Input`s for price with presets; "Clear all" as a `Button variant="ghost"`. |
| A-06 | **Medium** | `listings/page.tsx:77-81,87-94` | Result count is under the H1, far from Sort; nothing says how many are loaded. | One summary row: "132 homes · Sorted by Newest" with Sort aligned right; later "Showing 24 of 132". |
| A-07 | **Medium** | `listings/page.tsx:84-96`; `site-header.tsx:44` | Map is a separate destination: no "Map" toggle on results, and switching loses the active filters. | `ToggleGroup` "Grid · Map" in the toolbar that navigates to `/map` with the current query (and back). |
| A-08 | **Medium** | `home page.tsx:184-217` | Below the featured grid the home page has only "How it works". Missing: browse by property type, browse by area, an owner-acquisition band ("List your property"), app download, social proof. | Add 3 sections: *Browse by type* (5 tiles → pre-filtered `/listings`), *Popular areas* (sub-city tiles with counts), *List your property* CTA band + app badges. Each reuses `PageContainer`/`Card`. |
| A-09 | **Medium** | `contact/page.tsx:92-137`; `site-footer.tsx:61-124` | Contact page is a list of links; no message form. Footer has no phone/email/hours and no app badges. | `Field`-based contact form (name, phone, message) posting to an existing inquiry action; footer contact column and store badges. |
| A-10 | **Medium** | `(public)/` has no `loading.tsx` for `/`; `company/*`; `favorites`; `saved-searches` | Home blocks on two DB reads with no skeleton. | Hero skeleton + `PropertyGridSkeleton`; reuse shadcn `Skeleton`. |
| A-11 | **Medium** | `listings/page.tsx:84` | Filters scroll away; refining a search 30 cards down means scrolling to the top. | Make the toolbar sticky below the header (`top-16`) from `md`, collapsing to a single compact row on scroll. |
| A-12 | **Medium** | `property-card.tsx:129-148,184-204` | No recency cue ("New", "Listed 3d ago") even though the detail page computes `postedLabel`. | Single "New" badge for ≤ 7 days; `title` attribute/line for age. |
| A-13 | **Medium** | `listings/[id]/page.tsx:396-416` | Location section has no distance cues, no "Open in Maps"; neighbourhood facilities are a text list. | Link-out + (later) points-of-interest chips. |
| A-14 | **Medium** | `owner/page.tsx:63-66` | A non-owner lands on an explainer whose only call to action is a sentence about the app. No button, no store links. | Primary `Button` "Get the Gezalink Owner app" + badges/QR; secondary "Learn how verification works". |
| A-15 | **Medium** | `listing-contact.tsx:196-206` | No inline feedback on save/share beyond label swaps. | `sonner` toast ("Saved to favourites" with Undo; "Link copied"). |
| A-16 | **Low** | `listings/[id]/page.tsx:237-253` | Breadcrumb has Home › Listings › title; no purpose/area crumb. | Home › Rent › Bole › title (links preserve filters). |
| A-17 | **Low** | `listing-contact.tsx:100-116` | No error state for contact reveal (see C-30). | Inline alert + retry. |
| A-18 | **Low** | `company/faq/page.tsx:24` | Only 5 FAQs, no categories or search. | Group (Buying, Renting, Owners, Verification); anchor links. |
| A-19 | **Low** | `company/about/page.tsx:53-77` | Text-only; no imagery, numbers or proof. | Reuse home stats, add a photo band and verification explainer. |
| A-20 | **Low** | `discounts/page.tsx:63-72` | Deals list lacks sort/filter; the discount banner on `/listings` can't be dismissed. | Reuse the shared toolbar (sort by % off / ending soon); dismissible banner (stored locally). |
| A-21 | **Low** | `site-header.tsx` | No search affordance in the sticky header once the user scrolls past the hero. | Compact search trigger (icon → `Command` dialog) from `md`. |
| A-22 | **Low** | `property-card.tsx:111-124`; `listing-gallery.tsx:218,415` | No image-error fallback (see C-38). | Shared `SafeImage` wrapper with `onError` → muted placeholder. |

### 4.3 To Replace — swap bespoke UI for shadcn/ui primitives

| ID | Sev | File:Line | Current issue | Target state (shadcn **base-nova**) |
|---|---|---|---|---|
| R-01 | **High** | `cta.ts:9-29` (18 importers); `ui/button.tsx` (8 public importers); 55 raw `<button>` in `components/marketplace` | Parallel button systems with different radii, heights and focus rings; the pill look exists only in `ctaVariants`. | One `Button`. Add **additive** marketplace variants to `ui/button.tsx` (`pill` radius via `data-` or `.marketplace` `--radius`, `size="touch"`, `variant="whatsapp"|"telegram"`), codemod `ctaVariants(...)` → `<Button>`/`buttonVariants`, then delete `cta.ts`. Use `render={<Link/>}` (Base UI) instead of styling anchors as buttons. Add an ESLint `no-restricted-syntax` for raw `<button` in `components/marketplace`. |
| R-02 | **High** | `listing-gallery.tsx:286-374`; `find-me-dialog.tsx:78-79` | Hand-rolled modals: `div role="dialog" aria-modal`, **no focus trap, no focus restore, no inert background** (gallery has Escape + scroll-lock, find-me has neither). | `Dialog` (full-screen variant for the lightbox) / `Drawer` on mobile for find-me. The `auth-modal-host.tsx` already shows the correct pattern. |
| R-03 | **High** | `filter-sheet.tsx:45-95,198-209,250-265`; `type-chips.tsx:26-60`; `filter-chips.tsx:87-107` | Bespoke `SegBtn`/`Segmented` (no `aria-pressed`, no focus ring), a native `<select>`, raw chip buttons. | `ToggleGroup` (`type="single"` for beds/baths/purpose, `type="multiple"` for property type), `Select`/`Command` for area, `Field`+`Label`+`Switch` for amenities, `Badge` + ghost icon `Button` for removable chips with `aria-label="Remove {filter}"`. |
| R-04 | **High** | `search-bar.tsx:49-60`; `find-me-dialog.tsx:111-150`; `report-listing.tsx:109,121`; `map-view.tsx:218` | 9 raw `<input>`/`<textarea>`/checkbox with copy-pasted class strings (`h-10 rounded-md border …`, no focus ring on find-me). | `InputGroup` (search icon + button addon), `Input`, `Textarea`, `Checkbox`, `Switch`, all inside `Field`/`FieldLabel`/`FieldError`. |
| R-05 | **Medium** | `card-image-carousel.tsx:18-116` | Custom scroll-snap carousel with N duplicate links per card (every slide is a `Link` → N tab stops), invisible arrows, no carousel semantics. | shadcn `Carousel` (Embla) with **one** link overlay; arrows visible on focus; `aria-roledescription="carousel"`. Lazy-mount slides 2…N on first interaction (also fixes N image requests per card **(verify)**). |
| R-06 | **Medium** | `listing-gallery.tsx:93-283` | Bespoke mobile swipe handlers and mosaic. | `Carousel` for mobile, `AspectRatio` for the mosaic, `Dialog` for the lightbox with `Carousel` inside. |
| R-07 | **Medium** | `skeletons.tsx:5-56` | Custom `Skeleton`/`PropertyCardSkeleton`. | shadcn `Skeleton` (keep the card/grid composites). |
| R-08 | **Medium** | `property-card.tsx:131,135,140,144`; `listings/[id]/page.tsx:267,272,277,282,287`; `discounts/page.tsx:67`; `owner/page.tsx:101` | Hand-built pills with per-site colour classes; `ui/badge` has one 20 px size and no semantic variants. | Add **additive** `Badge` variants: `success` (verified), `warning` (premium/featured), `deal`, `muted` (sold/rented); one size scale. |
| R-09 | **Medium** | `page-shell.tsx:70-108` | Custom `EmptyState` (non-semantic title). | shadcn `Empty` (+`EmptyHeader/Title/Description/Media/Content`) with heading level. |
| R-10 | **Medium** | `listings/[id]/page.tsx:237-253` | Hand-rolled breadcrumb. | shadcn `Breadcrumb` with `BreadcrumbEllipsis` for truncation. |
| R-11 | **Medium** | `locale-switcher.tsx`; `site-header.tsx:93-112`; `header-auth-button.tsx:37-62` | Pills and links hand-styled. | `DropdownMenu` for language; `Button variant="ghost"` nav items with `data-active`; `Button` for List property / Sign in. |
| R-12 | **Medium** | `listing-contact.tsx:121-153,162,196-206` | Contact CTAs are raw `<a>`, the card is a `div`. | `Card` + `Button render={<a/>}` using the new `whatsapp`/`telegram` variants (C-02). |
| R-13 | **Medium** | `discounts-banner.tsx:15-31`; `next-viewing-banner.tsx` | Bespoke tinted banner links. | `Alert`/`Item` with a link action. |
| R-14 | **Medium** | `property-card.tsx:94-98` | Card chrome is bespoke (`rounded-2xl border shadow-[…]`). | `Card` as the surface (rounded/ring tokens), keep the link semantics inside; `AspectRatio` for media. |
| R-15 | **Low** | `faq/page.tsx:51-64` | Native `<details>` (good: no-JS) styled by hand. | `Accordion` for animation/consistency, or keep native — **decision item**, not a defect. |
| R-16 | **Low** | `account-nav.tsx:30` | Hand-rolled horizontal tab row. | `Tabs`/`ScrollArea` for the mobile variant; sidebar list for `lg`. |
| R-17 | **Low** | `share-button.tsx:44-47`; `save-search-button.tsx:40-43` | Local state label swaps for feedback. | `sonner` toasts (A-15). |
| R-18 | **Low** | `listing-description.tsx`; `amenities-grid.tsx` | Hand-rolled expanders. | `Collapsible`. |

### 4.4 To Remove — noise, duplicates, dead UI

| ID | Sev | File:Line | Current issue | Target state |
|---|---|---|---|---|
| X-01 | **High** | `home page.tsx:96-99,114-116`; `hero-showcase.tsx:121-132`; `site-footer.tsx:117-119`; `property-card.tsx:168-176`; `listings/[id]/page.tsx:276-280,337-345`; `listing-contact.tsx:163-173` | "Verified / Karta-checked" is asserted **4×** in the home hero fold and **3×** on the detail page. Repetition reads as insecurity and consumes the highest-value pixels. | One verified mark per surface: hero → keep the badge, drop the inline line and floating chip; detail → keep the title-block badge, fold the karta strip into the "Details" section as a single explanatory line, drop the rail header; cards keep the compact check. |
| X-02 | **High** | `listings/[id]/page.tsx:302,331-332`; `listing-contact.tsx:195-206,268-275` | Favourite and Share each appear 3× on detail (title block, rail, mobile bar). | One action cluster (heart + share + report in an overflow menu) in the title block; the rail/bar keep only conversion CTAs (heart may remain as an icon in the mobile bar). |
| X-03 | **Medium** | `listings/[id]/page.tsx:141-147,149-165,264-289,312-327` | Specs are shown twice (chips and Details list: beds, baths, area, type), "furnished" four times (chip, details row, amenities flag, card), "negotiable" three times (badge, details row, `NegotiationSignal`), and the badge cluster can reach six pills. | Chips = the 4 hero facts (beds, baths, area, type); Details = everything else and no repeats; cap title-block badges at 3 (status, verified, deal); `Negotiable` once. |
| X-04 | **Medium** | `property-card.tsx:190-204` | Third metadata line "House · For sale · Furnished" repeats what the price unit, badges and specs already say, and adds a fifth information tier to every card. | Drop purpose/furnished (price unit `/mo` already signals rent); fold the property-type label into the specs row or the image badge. Target 4 tiers: price · title · location · specs. |
| X-05 | **Medium** | `listings/page.tsx:84-102,92,115` | The toolbar card holds six controls plus up to two banners above the results; `FindMeSearchButton` is rendered in the toolbar **and** again in the empty state. | Toolbar = search + Buy/Rent + Filters + Sort; "Save search" moves next to the active-chips row; "Find me a home" only in the empty state and as a low-key link; banners move below the first row of results or into a dismissible strip. |
| X-06 | **Medium** | `listing-gallery.tsx:459-487`; `packages/ui-web/src/components/button.tsx`, `tailwind.config.js:7` | Dead code: `GalleryArrow`'s non-lightbox branch (`group-hover` styles, never used outside the lightbox); the `ui-web` Button duplicates `ui/button` and its Tailwind config still lists `apps/public-web`. | Delete. |
| X-07 | **Low** | `hero-showcase.tsx:121-163`; `home page.tsx:133-135` | Parallax + two floating chips + Ken-Burns on the hero, all `aria-hidden` (decorative), duplicating the verified message (X-01) and a price already in the grid. | One static, well-cropped hero image with a single price/location chip; keep the empty-inventory gradient fallback. *Design call* — flagged, not required. |
| X-08 | **Low** | `site-header.tsx:100-106` | Text link "Saved Homes" next to an icon-only bell and several pills: three different control styles in one cluster. | Heart icon button (with count) like the bell. |
| X-09 | **Low** | `site-footer.tsx:27`; `home` copy `browseInventory` | "Browse Inventory" is internal jargon and duplicates Buy/Rent. | "Browse all homes"; remove from the Explore column or keep one. |
| X-10 | **Low** | `globals.css:316-436` | `.auth-input`, `.auth-btn-*` (violet gradient palette) live in the public stylesheet and conflict with the emerald brand. | Out of `(public)` scope — flag to the auth/admin owner; ensure they are not used in public modals (they are not today). |
| X-11 | **Low** | `globals.css:209,247` | `--ink-muted` (2.8:1) is defined but unused. | Remove or document as decorative-only. |

---

## 5. Cross-cutting recommendations

1. **Tokens first.** Fix the dark `--primary`, add `--brand-text`, `--danger-text`, `--gold-text`, `--whatsapp`, `--telegram`, a z-index scale and Ethiopic typography overrides before touching components; most contrast and i18n findings then disappear for free.
2. **Additive primitives.** Extend `ui/button` and `ui/badge` with new variants/sizes; never edit defaults (95 + 66 admin importers). Verify with `shadcn add <x> --dry-run`/`--diff` and never pass `--overwrite` to an existing primitive.
3. **Guard rails that stay fixed.** Three cheap vitest checks make regressions impossible to merge: (a) a token-contrast test, (b) an `am`-has-Ethiopic parity test, (c) a source scan that rejects raw `<button`/`<input`/`<select` and hard-coded JSX text in `components/marketplace`. The repo already runs vitest in CI (`portal-ci.yml`). **Caveat:** `.github/workflows/lighthouse.yml:24` builds `--filter public-web`, an app that no longer exists (it was merged into `apps/portal`), so the Lighthouse job cannot currently produce a signal — repoint it before using it as a gate (plan Phase 0).
4. **One responsive strategy per component** — render one tree (CSS) rather than two (`listing-gallery`, `listing-contact` desktop rail + mobile bar are both mounted).

## 6. Items that need a browser to confirm

| ID | Check |
|---|---|
| C-11 | Network panel on `/listings/[id]` at 1280 px: is the hero image requested twice? |
| C-14 | `am` screenshots of the home H1 and card titles: clipping/collisions with `leading-[1.05]`, `tracking-[-0.03em]`. |
| C-16 | `curl` an ISR page (`/en/listings/<id>`, `/en/discounts`): is the header nav in the HTML? |
| R-05 | Network panel on `/listings`: do all N carousel images load per card? |
| C-25 / C-36 | Confirm the real support domain and that the social handles exist. |
| General | Capture a Lighthouse + Playwright baseline (en/am, light/dark, 375/768/1280) before Phase 1 and compare after Phases 3–4 for LCP/CLS deltas. The committed Lighthouse workflow targets the deleted `public-web` app and must be repointed first. |
