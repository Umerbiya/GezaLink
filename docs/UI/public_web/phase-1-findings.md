# Phase 1 — Findings

> Companion to [`impelementation_plan.md`](./impelementation_plan.md) §Phase 1 and [`audit.md`](./audit.md).
> Date: 2026-11-28. Work is in the tree, **uncommitted**. All 13 tasks are implemented; the browser-dependent checks in §2 are not done.

## 1. What shipped, by task

| # | Task | State |
|---|---|---|
| 1.1 | Colour tokens | Done. Dark `--primary`/`--brand` are now the fill `#0e7a57` (5.33:1 with white, was 3.88). New text tokens `--brand-text` (`#0e7a57` light, `#1aa57a` dark), `--danger-text` (`#c4262c` / `#ff6b70`), `--gold-text` (`#8a5f0f` / `#d6ad5c`), and fills `--whatsapp` `#128140` (4.95:1) and `--telegram` `#006fa8` (5.47:1). All 24 `text-brand` files moved to `text-brand-text`; the small-text `text-danger`/`text-gold` sites and three small `text-primary` sites (filter-chips, auth modal ×2) moved to the `*-text` tokens. The search placeholder drops its `/80` (4.41 → 7.3:1 on light). |
| 1.2 | Contrast guard | Done. `__guards__/tokens-contrast.test.ts`: 20 tests, both themes, parses `globals.css` so the pairs cannot drift from the file. |
| 1.3 | Typography | Done. Geist removed; `--font-inter` is now a real variable; `.marketplace` re-points `--font-sans` at Spline Sans (so `font-sans` and `font-heading` follow the surface); the self-referential `--font-sans: var(--font-sans)` is gone. 19 inline `tracking-[-0.0xem]` / `leading-[1.05]` became `heading-display` / `heading-1` / `heading-2`; `html:lang(am)` zeroes tracking and sets line-height 1.3 on them in one place. |
| 1.4 | z-index scale | Done for the sites the plan names: header, gallery lightbox, map toolbar + toggle, both mobile bars. `ListingMap.tsx` internals stay for Phase 3, as planned. |
| 1.5 | Overlay close label | Done. `closeLabel` (default `"Close"`) on `DialogContent`/`SheetContent`; filter sheet, offer sheet, auth modal and drawer pass `common.close`. |
| 1.6 | Catalog | Done. 71 English-only `am` strings translated (78 had no Ethiopic; the other 7 are placeholders and brand names, allow-listed; the audit's count of 72 was from earlier). Added `common.close`, `nav.savedHomesCount`, `footer.getTheApp`, `gallery.*` (5). `am-parity.test.ts` is live: same keys, Ethiopic in every value, no stale allow-list entry, ICU placeholders match. **All new Amharic is a draft:** `phase-1-amharic-review.md`. |
| 1.7 | Header at `md`–`lg` | Done. Heart with count and "List property" (icon below `lg`) from `md`; sign-in collapses to an icon at `md`–`lg` and shows its label at `sm`–`md` and `lg`+. Controls are 40 px. |
| 1.8 | Header SSR | Done. `SiteHeader` is a server component; `useSearchParams` is gone from it and from `LocaleSwitcher`; the blank Suspense fallback is gone. See §3 for how the active highlight works. |
| 1.9 | Locale switcher | Done. Globe `DropdownMenu`, "English / አማርኛ", still real `<a href>` links. |
| 1.10 | Footer | Done. Contact column (phone from `system_configuration` via `getContactChannels`, email, hours); column titles are `<p>` not `<h2>`; "Browse inventory" → "Browse all homes"; grid is `1.5fr + 5×1fr` with `text-balance`/`break-words`. Socials and store badges render only when configured. |
| 1.11 | Drawer | Done. Search field, guest "Sign up / Log in" button, `closeLabel`. |
| 1.12 | Contact constants | Done. `lib/site-config.ts`; the **two** duplicated constants (contact and privacy pages) both import it. Value unchanged. |
| 1.13 | `--ink-muted` | Deleted; the test fails if it returns. |

## 2. Verification

Done:

- `pnpm --filter @Gezalink/portal` **type-check** clean, **test** 209 passed / 5 todo (the 5 are `no-raw-controls`, Phase 2.4), **lint** 0 errors on every changed file. (`tsc` also reports one error from `.next/dev/types/validator.ts`, a stale generated file from Oct 21 that predates this work.)
- Compiled the stylesheet directly with `@tailwindcss/postcss`: `.text-brand-text`, `.text-danger-text`, `.heading-*`, `z-(--z-header)`, the `html:lang(am)` heading override, `--font-sans` for `:root` / `.marketplace` / `am`, and no `ink-muted`.
- Served `/en/company/faq` and `/am/company/faq` from `next dev` against the **local replica** (not production): HTTP 200; the four primary-nav links, "List property" and the footer contact are in the server HTML in both locales; the footer has no `<h2>`; no social icons.

**Not done — needs a browser or a production build:**

- [ ] **C-16 on a real ISR page.** The dev server renders everything per request, so it cannot show that the header is in *prerendered* HTML. By construction it is (the only `useSearchParams` readers sit inside a Suspense whose fallback is the same links), but run the plan's `curl … | grep` against `next build && next start`.
- [ ] Screenshots at 768, 800, 900, 1023 px (header row fits?), `am` at 320 px (header, drawer, footer, H1 clipping — C-14), dark-mode legibility of primary buttons and the active pill.
- [ ] One Latin family on the wire. Inter now has `preload: false`, so public pages should request only Spline Sans; confirm in the Network panel.
- [ ] Keyboard: locale menu opens with Enter/Space, closes with Esc, focus returns to the trigger.
- [ ] Admin smoke pass (§3, last bullet).

The dev server also served **stale CSS** for ~10 minutes (old `globals.css` output next to new utility classes). It was a Turbopack cache artefact from running a different Next patch version (16.2.6) than the one in `.next/dev`, not a code fault; if you see the same, restart `pnpm dev`.

## 3. Decisions and deviations

- **`buttonVariants` on `Link`, not `Button render={<Link/>}`.** In Base UI 1.5, `Button` with a non-`<button>` render needs `nativeButton={false}`, and then `useButton` sets `role="button"` on the element (`internals/use-button/useButton.js:161-164`). That would make every header link announce as a button. Phase 2.3's codemod note is corrected in the plan.
- **Active nav via Suspense fallback, not DOM mutation.** The plan suggested a client component that sets `aria-current` from `window.location` after mount. Instead `HeaderNav` renders `<Suspense fallback={<NavLinks/>}><ActiveNavLinks/></Suspense>`: the server HTML has the real links, the island swaps in the highlighted version, and React owns the attribute throughout. Same result, no imperative DOM writes.
- **Social links are now hidden** until `lib/site-config.ts` is filled in. The three handles that were hard-coded (`t.me/gezalink`, `facebook.com/gezalink`, `instagram.com/gezalink`) were never confirmed (C-36); phase-0-findings §4 recommended hiding unconfirmed ones. This **removes three icons from the live footer** until you add verified URLs.
- **Support email unchanged** (`support@gezalink.com`) but now in one place. The repo still disagrees with itself on `.com` vs `.et` (C-25); that is your call, and a one-line change.
- **Public layout gets `export const revalidate = 600`.** The footer now reads the phone number, so a statically prerendered page (the `/company/*` pages) would otherwise bake whatever the database returned at build time, possibly nothing, forever. Pages that set a shorter `revalidate` keep it. It makes those pages ISR instead of fully static; harmless, but it is a behaviour change worth knowing.
- **Admin-visible change (small):** removing Geist changes `font-heading` — used by shadcn dialog, sheet and card titles — from Geist to Inter in the admin dashboard, which is also the admin body face. Nothing else in admin consumes a changed token, header piece, or primitive default (`closeLabel` defaults to the old literal). I could not run the admin smoke pass, so look at dialog titles on `/admin/listings` and `/admin/brokers`.
- **Inter `preload: false`.** Public pages never render Inter, so preloading it was a wasted request; admin text now loads it on first use (Next's size-adjusted fallback keeps the swap close to invisible).
- **Dark-mode `text-primary` on the shadcn `Button` `link` variant** is now `#0e7a57` on dark surfaces (3.3:1), lower than the old `#12936a` (4.5:1). Only the three small-text call sites that actually render `text-primary` in the marketplace were moved to `text-brand-text`; the `link` variant's default stays, because it is shared with admin. Phase 2 should give the marketplace a `link` that uses `text-brand-text`.

## 4. For you

1. **Socials:** the real Telegram / Facebook / Instagram URLs (or confirmation to leave them hidden), and the real support mailbox domain.
2. **Amharic:** have a native reviewer go through `phase-1-amharic-review.md`, starting with the three vocabulary choices at the top.
3. **Browser pass:** the unchecked boxes in §2.
