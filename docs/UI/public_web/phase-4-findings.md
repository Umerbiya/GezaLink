# Phase 4 — Findings

> Companion to [`impelementation_plan.md`](./impelementation_plan.md) §Phase 4 and [`audit.md`](./audit.md).
> Date: 2026-11-30. Work is in the tree, **uncommitted**, on top of the uncommitted Phases 1–3.

## 1. What shipped, by task

| # | Task | State |
|---|---|---|
| 4.1 | Header block | Done. `listing-header.tsx`: badges capped at 3 (state, price drop, verified, premium; first three win), one action cluster (`listing-actions.tsx`: heart, share, overflow menu holding "Report"), title, location, then the **price** (tabular, deal price leading with the old one struck and the countdown, `/month` unit) and price per m². "Open to offers" is a quiet line, not a badge. |
| 4.2 | De-duplicated facts | Done. `listing-facts.tsx` is beds · baths · area · type (type through `card.type*`); the Details list holds only kitchens, floor, construction and woreda. Furnished lives in Amenities only; the Karta explanation is one line in Details. |
| 4.3 | Gallery | Done, rewritten. One render tree, one `priority` image (the LCP photo is fetched once). Mobile: Embla `Carousel` with a counter. `md`+: hero + up to four tiles and a translated "Show all photos". Lightbox: full-screen `Dialog` (focus trap, Esc, focus restored to the originating tile) with a looping carousel, arrow keys and a thumbnail rail. Video is the first slide (tap-to-play on mobile, muted autoplay in the lightbox). `SafeImage` fallback and i18n alt text. The dead `GalleryArrow` branch is gone. |
| 4.4 | Contact rail | Done. A `Card` with price, "Send offer" (primary) and "Talk to GezaLink" (secondary); WhatsApp/Telegram are `Button` variants (the contrast-checked tokens, no inline `style`); trust line once; save/share removed from the rail. |
| 4.5 | Mobile bar | Done. One row: price + unit and the primary CTA (managed listings also get a 44 px icon button for "Contact options"); the rest opens in a bottom `Sheet`. Safe-area padding; the bar slides away and goes `inert` while the footer is on screen; the page container carries the matching bottom padding. |
| 4.6 | Contact errors | Done. `connect()` now has a `catch`: an inline destructive `Alert` with "Try again". The success announcement is a `role="status"` region that is always mounted. |
| 4.7 | Section nav + breadcrumb | Done. `Breadcrumb` is Home › Buy/Rent › Area › title (middle crumbs keep the purpose and area filter, the area crumb drops out below `sm`, the title truncates); the BreadcrumbList JSON-LD gained the same two crumbs. `listing-section-nav.tsx` is a sticky anchor bar from `md` (plain `<a href="#…">`, IntersectionObserver for the current section). |
| 4.8 | Location | Done. `location-card.tsx`: static preview, "View larger map" opens an interactive map in a `Dialog`, "Open in Maps" only when `show_map` (an approximate pin would send people to the wrong point). Attribution is `{ compact: true }` (C-09). Neighbourhood facilities are chips. |
| 4.9 | Description / amenities | Done in Phase 2.8 and kept: `Collapsible`, `text-base text-foreground/90`, all amenities shown when there are 8 or fewer. |
| 4.10 | Skeleton parity | Done. `loading.tsx` uses `PageContainer`, the page grid, 4:3 → 3:2 gallery aspect, `rounded-2xl`, and a rail placeholder. |
| 4.11 | Reveal | Done. No `Reveal` on the detail page. |
| 4.12 | Not-found | Done. `EmptyState as="h1"` with all homes / Rent / Buy / Map. |

`share-button`, `report-listing` (now a dialog the overflow menu opens), `negotiation-signal`, `offer-sheet` (`Input`, `Label`, 44 px `icon-touch` and `touch` buttons; it still uses plain `<label>` wrappers for the date inputs, not `Field`) and `discount-countdown` (`text-danger-text`) were adapted for the above. None of the Phase 4 files is on the `no-raw-controls` allow-list.

## 2. Verification

Done:

- `tsc --noEmit` clean; `vitest` 26 files / 229 tests pass (includes `am-parity` and `no-raw-controls`); `eslint` on `components/marketplace`, `(public)`, `lib`: 0 errors, 2 warnings, both older and outside this phase (`auth-modal-host`, `notifications-bell`). The gallery's earlier `set-state-in-effect` warning is gone with the rewrite.
- A script check that every `t('…')` key used by the Phase 4 files exists in both `en.json` and `am.json` (0 missing; dynamic keys not covered).
- Shared `ui/*` changes are additive (`closeLabel` on `Dialog`/`Sheet`, `viewportClassName` on `Carousel`, the Phase 2 variants).

**Not done:**

- [ ] **No browser pass and no rendered detail page.** The local replica still has no active listing, so no `/listings/[id]` has been rendered with data; the 404 path was not exercised either. Seed the replica or use staging, then walk the plan's Phase 4 checklist.
- [ ] Price visible without scrolling at 375×667; mobile bar ≤ 80 px, clear of the footer and the iOS home indicator; both CTAs ≥ 44 px.
- [ ] Network panel: hero fetched once at 1280 and once at 375; lightbox focus trap/restore, Esc, arrows, swipe; 0, 1, 2, 5, 20 photos, with and without video.
- [ ] Direct-contact vs managed listing; offer sheet from rail and bar; sold, deal-active, no-photo, no-map, no-description variants.
- [ ] `am` at 320 px; dark mode; WhatsApp/Telegram contrast in the browser.
- [ ] Diff the page source for JSON-LD and meta (the BreadcrumbList changed on purpose; Product/RealEstateListing and VideoObject should not have).
- [ ] Lighthouse (CLS < 0.1, LCP ≤ 2.5 s) and the MapLibre console check; `next build`.
- [ ] Admin smoke pass (dialogs and sheets in particular, because of `closeLabel`).

## 3. Decisions and deviations

- **No separate `mobile-cta-bar.tsx`, `listing-gallery-lightbox.tsx`** (plan's file list): the bar is `MobileBar` inside `listing-contact.tsx` because it shares the state of the offer sheet and the contact panel; the lightbox lives in `listing-gallery.tsx` next to the carousel it controls.
- **Tabs vs anchors:** the section nav is anchor links, not `Tabs`. The plan allowed either; anchors work without JS and keep the URL hash.
- **`Report` is a dialog** opened from the overflow menu (it used to be an inline link in the rail).
- **Managed listings in the mobile bar** show price, a contact icon and "Send offer"; the plan says one primary CTA, and the icon is the secondary path into the sheet. Direct listings show price and one "Contact" button.
- **Breadcrumb filters:** the area crumb links to `/listings?purpose=…&sub_city_id=…`, which is the listing's own area, not the visitor's previous search (the page is ISR and cannot know it).

## 4. For you

1. **Seed data / browser pass** for the unchecked boxes above; this is the main risk, as in Phase 3.
2. **Amharic:** "Phase 4 additions" in `phase-1-amharic-review.md`.
3. **Decide** whether the managed-listing mobile bar should keep its contact icon next to "Send offer".
