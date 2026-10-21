# Stage 3: UI/UX overhaul and verification

Goal: one cohesive, accessible visual system across every `(public)` page, built from a few shared
primitives instead of copy-pasted class strings.

## S3.1 Theme reaches portals; tokens complete (A11, E3)
- `globals.css`: apply the marketplace token block to `body:has(.marketplace)` as well as `.marketplace`, and do the same for the `.dark` variant. Portaled sheets, dialogs, selects and menus then inherit the brand. The admin has no `.marketplace` element, so it is unaffected.
- Expose `--color-danger`, `--color-danger-bg`, `--color-danger-solid` and `--color-gold-solid` in `@theme inline`. The `*-solid` tokens are AA-safe fills for white badge text in both themes.
- Replace every `bg-[var(--danger)]` / `text-[var(--danger)]` with the token classes, and every `bg-gold text-white` with `bg-gold-solid`.

## S3.2 Shared marketplace primitives (D6, E4, E5)
`components/marketplace/page-shell.tsx`:
- `PageContainer`: `mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8`, with a `size` of `default | narrow` (`max-w-3xl`, for reading pages).
- `PageHeader`: eyebrow, `h1`, description (`max-w-prose`) and an actions slot.
- `EmptyState`: icon in a tinted circle, title, body and an action. Replaces about 12 copies.

`components/marketplace/cta.ts`: `ctaVariants` (cva). Variants are `primary | secondary | outline | ghost` and sizes are `sm | md | lg`. All are pill-shaped with a consistent `focus-visible` ring, used for both `<Link>` and `<button>`.

## S3.3 Header and mobile nav (E1)
- Below `sm`, move the theme toggle and locale switcher into the drawer. The bell and the auth button stay.
- The drawer gets the browse links, a separator, then Saved homes, Saved searches and Account/Sign in, then language and theme.
- Desktop nav marks the active link (`aria-current="page"`, foreground colour, underline indicator).

## S3.4 Footer
- Columns: Explore, Company, Legal, For owners. Use the shared container, a translated trust line, and consistent link hover and focus styles.

## S3.5 Property card (E2)
- On the photo, show at most two status pills (sold/rented or discount, then featured). Type, purpose and verified move into the card body's meta line.
- Specs get `sr-only` labels ("3 bedrooms"). Guard `area_sqm` so it never renders `0`. The whole card gets a focus-visible ring.

## S3.6 Page-by-page polish
- **Home:** consistent section rhythm (`py-16 lg:py-24`), hero chip translated and theme-safe, stats strip from real data, featured grid or empty state, how-it-works.
- **Listings:** `PageHeader` with the filter-derived `h1` and results count, a grouped toolbar, the empty state with Find-me and Clear filters.
- **Listing detail:** tokenised badges, consistent section headings.
- **Map:** translated controls, an error alert, an accessible list/map toggle (`aria-pressed`).
- **Discounts, favorites, saved searches, owner:** `PageHeader` and `EmptyState`. Saved searches as cards.
- **Member shell:** the sidebar card, sign-out, and pages using `PageHeader`. The overview cards get hover and focus states.
- **Company pages:** narrow container, readable prose (`text-base leading-7 max-w-prose`), the FAQ as `<details>` disclosures, contact rows as cards.
- **Errors, not-found, loading:** shared visuals.

## S3.7 Verification (Phase 4)
- `npx tsc --noEmit`, eslint on the public surface (no new warnings, existing ones reduced), and `npx vitest run` in `apps/portal`.
- An en/am key-parity check over `messages/*.json`.
- `grep` on the public surface for `bg-\[var(--`, `text-white` outside photo overlays, and hard-coded English JSX text. The results are reviewed by hand.
