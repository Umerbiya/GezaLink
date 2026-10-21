# Public marketplace audit: `apps/portal/src/app/[locale]/(public)`

Date: 2026-10-21. Branch: `chore/phase-5-owner-authz-validation-leftovers`.
Scope: every file under `(public)/`, plus the shared code those routes use:
`components/marketplace/*`, `lib/{search-params,discount,owner-listing-status,appointment-status}.ts`,
`stores/*`, `src/middleware.ts` (tenant section), `src/app/globals.css` (`.marketplace` theme),
`messages/{en,am}.json`, and the `packages/api/src/public/*` reads they call.

The fix plan is in `implementation-plan/` (README plus three stages). Finding IDs (`A1`…) are
referenced from there.

## 0. Baseline

| Check | Result |
|---|---|
| `tsc --noEmit` (portal) | passes, 0 errors |
| `eslint` on the public surface | 0 errors, 12 warnings (5 unused vars, 4 `set-state-in-effect`, 3 unused props) |
| `en.json` / `am.json` key parity | 807 / 807, no missing keys |
| Message typing | none. `next-intl` has no `AppConfig` augmentation, so `tsc` does not catch a misspelled or missing key |
| Versions | Next 16.2.6, next-intl 4.13.3, Tailwind 4.3, React 19.2 |

The tree compiles and lints clean. The problems are behaviour, completeness and consistency, which the
compiler does not see.

## 1. Route map

34 files, 2,306 lines. Shared marketplace components: 50 files, 6,226 lines.

| Route | Kind | Data | metadata | loading | error | Notes |
|---|---|---|---|---|---|---|
| `/` | RSC, `force-dynamic` | `getFeaturedListings(8)` | canonical only, no title or description | – | – | fake stats and testimonials (A1) |
| `/listings` | RSC | `searchListings`, `getActiveDiscountCount` | **none** | ✓ | ✓ | no `<h1>` (B6) |
| `/listings/[id]` | RSC, ISR 300 s | detail, similar, contact channels | ✓ | ✓ | – | not-found ✓, dead channel fetch (A4) |
| `/map` | client island | `fetchMapView` action | **none** | – | – | errors swallowed (A7) |
| `/discounts` | RSC, ISR 60 s | `getDiscountedListings` | ✓ | – | ✓ | |
| `/favorites` | **page is `'use client'`** | `hydrateListingCards` | **cannot have any** | inline | – | (B3) |
| `/saved-searches` | **page is `'use client'`** | zustand store | **cannot have any** | inline | – | (B3) |
| `/account` (+ layout) | RSC | `getTenantProfile` | **none** | – | – | |
| `/account/profile` | RSC | `getTenantProfile` | **none** | – | – | |
| `/account/requests` | RSC | `getMyRequirements` | ✓ | – | – | |
| `/offers`, `/offers/[id]` | RSC | `getMyOffers`, `getOfferThread` | ✓ | – | – | outside the account shell (B4) |
| `/appointments`, `/appointments/[id]` | RSC | `getTenantShowings` | ✓ | – | – | outside the account shell (B4) |
| `/notifications` | RSC | `getNotifications` | ✓ | – | ✓ | outside the account shell (B4) |
| `/owner` | RSC | `getTenantProfile`, `getOwnerListings` | **none** | – | – | (A9) |
| `/offer-confirm/[token]` | RSC | `getGuestOffer` | ✓ noindex, no-referrer | – | – | good |
| `/company/{about,contact,faq,privacy,terms}` | RSC | none | ✓ | – | – | English-only legal copy (C1), fake phone number (A5) |

There is **no** `error.tsx`, `not-found.tsx` or catch-all at the `(public)` or `[locale]` level. An
unknown URL such as `/en/foo` renders Next's bare default 404, without the site header, footer, locale or
brand theme. Any server error outside the three segments that do have a boundary falls through to Next's
default error page in the same way (B1).

Authenticated tenant routes are gated twice. `src/middleware.ts:247-277` checks only that the session
cookie is present and redirects to `/{locale}?signin=1&redirect=…`. Each page then re-checks identity.
That design is sound and stays.

## 2. Findings

Severity: **H** is broken behaviour, wrong data shown to users, or a security or privacy edge. **M** is
incomplete or inconsistent behaviour. **L** is polish or hygiene.

### A. Broken or incorrect behaviour

| ID | Sev | Where | Finding |
|---|---|---|---|
| A1 | H | `(public)/page.tsx:32-50` | **Fabricated social proof on the home page.** `STAT_VALUES = ['12,000+', '11', '40,000+', '< 2 hrs']` are hard-coded placeholders shown as live figures, and the three testimonials ("Marta A.", "Dawit K.", "Sara T.") are invented, as the file's own comment says ("replace with real, consented testimonials before launch"). They are also English-only on the Amharic site. A trust-led marketplace must not ship made-up numbers or quotes. |
| A2 | H | `components/marketplace/recently-viewed-rail.tsx:22,36` | The rail renders `<h2>{title}</h2>`, but no caller passes `title`, so every "Recently viewed" section has an **empty heading**. `t` is created and never used (a lint warning hides the bug). |
| A3 | H | `components/marketplace/load-more-listings.tsx:24-25` | Appended pages are held in `useState` seeded from `initialCursor`. When filters change, the server re-renders `/listings` but this client component keeps its state, so **results from the previous query stay appended** below the new first page, and the old cursor is reused. It needs a `key` derived from the filters. |
| A4 | M | `listings/[id]/page.tsx:120-122,423-425` + `listing-contact.tsx:62-64` | The page awaits `getContactChannels()` (a `system_configuration` read) on every render and passes three props that `ListingContact` never reads. The component gets the channels from `recordContactInquiry` at unlock time, which is the intended managed-marketplace design. The fetch and props are dead. Remove both. `getSimilarListings` also runs after the detail fetch instead of alongside it. |
| A5 | H | `company/contact/page.tsx:26-28,41-42` | **Placeholder phone number** `+251 11 000 0000` is shown to users and emitted in Organization JSON-LD. The real numbers live in `system_configuration.call_center_phone / company_whatsapp / company_telegram` (`getContactChannels()`). |
| A6 | M | `listings/error.tsx`, `discounts/error.tsx`, `notifications/error.tsx` | All three call `reset()`, and their comments say it "re-runs the failed server render". In Next 16, `reset()` only clears the error state and re-renders the client tree. Re-fetching is `unstable_retry()` (`next/dist/docs/01-app/03-api-reference/03-file-conventions/error.md`). **Retry never retries a failed server fetch.** The three files are also copies of each other. |
| A7 | M | `map/map-view.tsx:68-70` | `catch { /* keep last results */ }` drops errors silently. If the first search fails, the user sees "0 results in this area" with no error and no retry. |
| A8 | M | `components/marketplace/site-footer.tsx:33,41,48` | Footer links mislead. "Careers" goes to `/company/contact`, "Cookie Policy" goes to `/company/privacy`, and "For brokers → Agent Portal" goes to `/admin`. That is the **staff** dashboard, and brokers (`local_broker`) cannot sign in to it: they use partner-app. |
| A9 | M | `owner/page.tsx:19,56-58` | A missing profile does `redirect('/{locale}')` with no `signin` hand-off, so the user is silently dropped on the home page. The page also renders a `<span>` styled exactly like a button ("+ Add a property in the GezaLink app"), which is a control that does nothing when clicked. |
| A10 | M | `components/marketplace/hero-showcase.tsx:119-124` | The "Verified listing" chip is `bg-white/90` with `text-foreground`. In dark mode `--foreground` is `#f0f0ee`, so the text is **near-white on white**. The text is also hard-coded English. |
| A11 | M | `src/app/globals.css:172-236` | Marketplace tokens are scoped to `.marketplace` (the `(public)` layout `<div>`). Every Base UI portal (`Sheet`, `Dialog`, `Select`, `DropdownMenu`) mounts on `document.body`, outside that div. The **auth modal, filter sheet, mobile nav, sort menu and offer sheet therefore render in the neutral admin theme**: black primary, not emerald, and not the display font. |
| A12 | L | `listings/[id]/page.tsx:205` | Product JSON-LD always claims `availability: InStock`, including for `rented`/`sold` listings. Breadcrumb JSON-LD names are hard-coded English. |
| A13 | L | `saved-searches/page.tsx:59` | `toLocaleDateString()` without a locale formats in the browser's locale, not the page's. |

### B. Incomplete implementation

| ID | Sev | Where | Finding |
|---|---|---|---|
| B1 | H | `(public)/` | No group-level `error.tsx`, `not-found.tsx` or `[...rest]` catch-all (see §1). The `errors.notFound*` / `errors.globalError*` message keys already exist and are unused. |
| B2 | M | `/`, `/listings`, `/map`, `/account*`, `/owner` | Missing `title`/`description`/canonical/hreflang. `/listings` should reflect its filters ("Apartments for rent"). Private pages (`/account*`, `/offers*`, `/appointments*`, `/notifications`, `/owner`) carry no `robots: noindex`. Canonical/hreflang construction is copy-pasted in three places. |
| B3 | M | `favorites/page.tsx`, `saved-searches/page.tsx` | The whole page is `'use client'`, so it cannot export `metadata`, and the entire tree ships as client JS. This should be a thin server page around a client island. |
| B4 | M | `account/layout.tsx` + `account-nav.tsx` | `AccountNav` links to `/offers`, `/appointments` and `/notifications`, but those routes are siblings of `account/`, so the sidebar **disappears** as soon as one is clicked, and the pages switch to a different container width (`max-w-3xl` vs `max-w-6xl`). These three plus `/account` are all signed-in only and should share one shell. A `(member)` route group does this without changing a URL. Favorites and saved searches are guest-first by design (memory: *web guest favorites intentional*), so they stay standalone. |
| B5 | M | `(public)/listings/actions.ts`, `map/actions.ts`, `(public)/actions.ts` | **Server Actions take unvalidated client input.** A Server Action is a public POST endpoint. `loadMoreListings(filters, cursor)` and `fetchMapView(bounds, filters)` cast `filters` straight into `buildWhere` (`packages/api/src/public/search.ts:169`), which assigns `filters.purpose`, `filters.sub_city_id` and `filters.min_price` into a Prisma `where`. A crafted call can pass Prisma operator objects (`{ "sub_city_id": { "not": null } }`) or non-numeric bounds. Discoverability is **not** bypassable, because `status`/`is_public`/`deleted_at` come from `LISTING_DISCOVERABLE` and are never overwritten, but malformed input reaches the database and produces 500s. `hydrateListingCards(ids)` takes an unbounded array. Zod is already a portal dependency. `fetchMapPins` has no caller. |
| B6 | M | `listings/page.tsx` | No `<h1>`. "result"/"results" and "Clear filters" are hard-coded English, and `toLocaleString()` has no locale. |
| B7 | M | `map/map-view.tsx:26,179,189,201,205`, `location-map.tsx:9`, `load-more-listings.tsx:76`, `report-listing.tsx:10-17,47,100,111,114`, `site-footer.tsx:110` | **Hard-coded English UI** on a bilingual site: map controls, "Loading map…", "Retry", all eight report reasons with their buttons, thank-you text and placeholder, and the footer trust line. `map.searchArea` already exists in the catalog and is not used. |
| B8 | M | `report-listing.tsx:72` | Shows `res.error.message`, the raw server text, instead of a translated message keyed on `res.error.code`. |
| B9 | M | `(public)/page.tsx:140-144` | When there are no featured listings, the home page shows `PropertyGridSkeleton` **forever**: a loading state that never resolves, where an empty state belongs. |
| B10 | L | `/account*`, `/offers*`, `/appointments*`, `/notifications`, `/owner`, `/discounts` | No `loading.tsx`, so navigation into these personalised, `force-dynamic` pages shows no feedback while they render. |

### C. Internationalisation

| ID | Sev | Where | Finding |
|---|---|---|---|
| C1 | M | `company/terms/page.tsx:14-21`, `company/privacy/page.tsx:29-66` | The legal body copy is hard-coded English in JSX, so `/am/company/terms` shows English. It belongs in the catalog, and new Amharic strings need a native-speaker pass (see `docs/oct_21/amharic_review.md`). |
| C2 | L | `listings/[id]/page.tsx:63-65` | The fallback meta description is English-only (`"for sale"`, `"Karta-verified on GezaLink"`). |
| C3 | L | FAQ copy vs UI | `faq3a` and `contactListingNote` tell users to tap "Contact agent", but the button is now "Talk to GezaLink" (`listingContact`). `faq5a` says to list from the website, but the web owner page is read-only and listing happens in the app. |
| C4 | L | messages | Keys with no remaining caller: `home.readyToList`, `home.readyToListSubtitle`, `home.listForFree`, `home.browseInventory`, `home.testimonialsTitle` (after A1), `footer.careers`, `footer.cookies`, `footer.press`, `footer.subcities`, `nav.mortgage`, `nav.findBrokers`, `nav.downloadApp`, `nav.agentPortal` (after A8), `common.subscribe`, `common.emailAddress` (the newsletter was removed in the Oct-19 plan). |

Every page awaits `params` correctly (Next 16 async params). Pages call `getTranslations({ locale, … })`
or `setRequestLocale` consistently enough. Every internal link uses the locale-aware `Link` from
`@/i18n/navigation`, so locale is preserved. The one raw `<a>` is the `gezalink://` deep link and
`mailto:`/`tel:`, which is correct. `LocaleSwitcher` deliberately uses full-document `<a>` links (the
comment explains why).

### D. Dead weight

| ID | Item | Evidence |
|---|---|---|
| D1 | `components/marketplace/hero-carousel.tsx` | 0 importers (replaced by `hero-showcase`) |
| D2 | `map/actions.ts#fetchMapPins` | 0 callers |
| D3 | `ListingContact` props `callCenterPhone`, `companyWhatsapp`, `companyTelegram`, and the page fetch | see A4 |
| D4 | `offer-thread.tsx:18` `OccupantType`, `notifications-list.tsx:58,108` `_gone`, `lib/appointment-status.ts:28` `GOLD`, `recently-viewed-rail.tsx:22` `t` (fixed by A2) | eslint |
| D5 | Three identical `error.tsx` bodies | see A6 |
| D6 | About twelve copy-pasted empty-state blocks (`grid place-items-center rounded-xl border border-dashed … py-20`) and page headers (`h1.text-2xl … + p.text-muted-foreground`) | one shared component each |
| D7 | Unused message keys | C4 |

`components/ui/tooltip.tsx` also has 0 importers, but it is a shared shadcn primitive and outside this
scope. It is left alone.

### E. UI/UX

| ID | Where | Finding |
|---|---|---|
| E1 | header | At 320 px the header holds the menu button, logo, bell, theme toggle, locale switcher and auth button (≥96 px). It overflows. The mobile drawer lacks account, notifications, language and theme. Nav links have no active state (`aria-current`). |
| E2 | `property-card.tsx:111-145` | Up to **seven** pills stack over the photo (status, type, purpose, discount, featured, premium, verified) and collide with the favourite button on two-column mobile grids. Spec icons (beds, baths) have no accessible label, so a screen reader announces "3, 2". `{data.area_sqm && …}` renders a literal `0`. |
| E3 | badges | `bg-[var(--danger)] text-white` and `bg-gold text-white` fail WCAG AA in dark mode (white on `#ff6b70` ≈ 2.8:1; white on `#d6ad5c` ≈ 2.1:1). `--danger` is not exposed as a Tailwind colour, so it is written as a raw `var()` in eight places. |
| E4 | containers | Widths vary for no reason: `max-w-7xl` (listings), `max-w-6xl` (account), `max-w-5xl` (owner), `max-w-3xl` (offers, appointments, notifications, company), `max-w-2xl` (contact), `max-w-md` (offer-confirm). Vertical rhythm varies the same way: `py-6`, `py-8`, `py-14`, `py-16`. |
| E5 | buttons/links | About fifteen hand-rolled CTA class strings (`rounded-full bg-primary px-6 py-2.5 …`, `… hover:opacity-90`). `components/ui/button.tsx` (`rounded-lg`) does not fit the pill style the marketplace uses. There is no shared marketplace CTA. Several CTAs have no `focus-visible` ring. |
| E6 | company pages | Body copy is `text-sm text-muted-foreground` with no `max-w-prose`, so long legal text runs at full container width in small grey type. The FAQ is a flat `<dl>` with no disclosure. |
| E7 | account overview | Cards say nothing about state (no counts) and the profile strip wraps awkwardly. That is acceptable, but it needs the shared `PageHeader`. |

## 3. Action plan summary

**Needs deletion.** D1–D5, D7. Also the testimonials block and the fabricated stats (A1), and the dead
footer links (A8).

**Needs fixing.** A2 (empty heading), A3 (stale appended results), A4 (dead fetch), A5 (fake phone),
A6 (`unstable_retry`), A7 (silent map failure), A9 (owner redirect, fake button), A10/A11/E3 (theme and
contrast), A12, A13, B5 (Server Action validation), B8.

**Needs completion.** B1 (group error, not-found and catch-all), B2 (metadata on every route, noindex for
private pages, shared alternates helper), B3 (server page plus client island), B4 (`(member)` shell),
B6/B7/C1/C2 (i18n), B9 (empty state), B10 (loading states), and A1's replacement: real counts from the
database.

**Needs UI refactoring.** E1–E7. A small set of shared marketplace primitives (`PageHeader`,
`EmptyState`, `ctaVariants`, container sizes) is applied across every page. The card, header and footer
are tightened, and portals get the brand theme.

**Out of scope (noted, not changed).**
- `searchListings` returns an empty result when rate-limited (`packages/api/src/public/search.ts:299-302`), which the UI then shows as "no listings". Fixing this changes the `packages/api` contract that the mobile apps share.
- The three different "unauthenticated" contracts (`res.code === 'unauthenticated'`, `res.error === 'UNAUTHENTICATED'`, `res.error?.code === 'UNAUTHENTICATED'`) live in `packages/api/src/public/*`.
- There are no App Store or Play Store URLs anywhere in the repo, so the owner page can only point at the `gezalink://` scheme. It needs real store links (env or `system_configuration`) before a desktop user can act on it.
- `support@gezalink.com` (company pages) vs the `gezalink.et` site domain needs an owner to confirm which is real.
