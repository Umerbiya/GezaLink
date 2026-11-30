# Phase 2 — Findings

> Companion to [`impelementation_plan.md`](./impelementation_plan.md) §Phase 2 and [`audit.md`](./audit.md).
> Date: 2026-11-29. Work is in the tree, **uncommitted**, on top of the uncommitted Phase 1.

## 1. What shipped, by task

| # | Task | State |
|---|---|---|
| 2.1 | Install primitives | Done in one pass (not two PRs). New in `components/ui/`: `skeleton tabs toggle toggle-group label field input-group checkbox slider empty alert breadcrumb collapsible aspect-ratio spinner scroll-area item popover command carousel sonner`. New deps (in `apps/portal` only): `cmdk`, `embla-carousel-react`, `sonner`; `cmdk` pulls in a few `@radix-ui/*` packages transitively. No existing primitive was overwritten: `button`, `input`, `textarea`, `dialog`, `separator` were skipped by answering "n", and a diff against a backup confirms only the files above are new. |
| 2.2 | Extend primitives | Done, additive. `Button`: variants `brand-link`, `whatsapp`, `telegram`; sizes `md` (40), `touch` (44), `xl` (48), `icon-md`, `icon-touch`; `shape="pill"`. `Badge`: variants `success`, `warning`, `deal`, `muted`; sizes `sm` (16) / `md` (20, unchanged) / `lg` (24). `Input controlSize="md"` (h-10) and `SelectTrigger size="md"`. Defaults are unchanged. |
| 2.3 | `ctaVariants` → `Button` | Done. 19 files converted, `cta.ts` deleted, `grep ctaVariants` is empty. |
| 2.4 | `no-raw-controls` guard | Live: 7 tests. The allow-list is 15 files / 41 raw controls, all Phase 3-5 surfaces. A file may not gain a control, a clean file must leave the list, and a lowered count must be written back. Confirmed it fails on a new raw `<button>`. |
| 2.5 | `EmptyState` on `Empty` | Done. New `as` prop (`h1`/`h2`/`h3`, default `h2`); both `role="heading"` hacks removed; the error boundary and the two not-found/invalid-link states use `as="h1"`. Danger tone now uses `text-danger-text`. |
| 2.6 | `Skeleton` | Swapped to the shadcn one (adds `motion-reduce:animate-none`, `aria-hidden`). The card skeleton is **not** rebuilt: it waits for the Phase 3 card. |
| 2.7 | Toasts | Done. `MarketplaceToaster` mounted in the `(public)` layout (inside `.marketplace`). Share and save-search confirm with a toast; favourite gets "Saved to your homes" / "Removed" with **Undo**, one toast per listing id so rapid taps replace rather than stack. z-index comes from `--z-toast`; mobile bottom offset is `6rem + safe area`, to clear the listing action bar. |
| 2.8 | `Collapsible` | Done for description and amenities: `aria-expanded`/`aria-controls` come with the trigger, the clamped preview is not duplicated in the DOM, body copy is `text-base text-foreground/90` (C-32), amenities show all when there are 8 or fewer (C-31). |
| 2.9 | `report-listing` | Done: `Checkbox`, `Label`, `Textarea`, `Button`. The file now has no raw controls. |
| 2.10 | Focus recipe | `components/ui/README.md`. All new variants inherit `focus-visible:ring-3 ring-ring/50`. |
| X-06 | `ui-web` duplicates | Deleted `src/components/button.tsx` and `tailwind.config.js` (it still listed the deleted `apps/public-web`), the barrel export, the two `package.json` exports and the unused `@radix-ui/react-slot`. Nothing imported them. |

## 2. Verification

Done:

- `tsc --noEmit` clean; `vitest` 22 files / 216 tests pass; `eslint` on every changed file: 0 errors, 3 warnings (the pre-existing `set-state-in-effect` in `listing-gallery.tsx`, which Phase 4 rewrites, and the generated, still-unused `carousel.tsx`).
- `pnpm install --frozen-lockfile` passes with the regenerated lockfile.
- `next dev` against the **local replica** (not production): `/en`, `/en/listings`, `/en/discounts`, `/en/map`, `/en/favorites`, `/en/company/{about,faq,contact}` and `/am` return 200 with no errors in the dev log; `/en/owner` redirects (307, its auth gate). The toast region is in the server HTML, and a converted pill link renders with the base `rounded-lg` correctly dropped.

**Not done — needs a browser or a production build:**

- [ ] **Admin smoke pass** (`/admin/listings`, `/brokers`, `/users/tenants`, `/offers`, light + dark). Not run. By construction nothing the admin uses changed: every new class is behind a new variant/size, and `buttonVariants` returns its original string for every call that does not use a new size or `shape="pill"`.
- [ ] Bundle delta: no `next build` was run, so the route JS cost of `sonner` / `cmdk` / `embla-carousel-react` is **not measured**. Today only `sonner` is imported by public code (via the toaster in the public layout); `cmdk` and `embla` are installed but unused until Phase 3.
- [ ] Visual check of the converted buttons (the 36 px → 40 px change below), the toast position over the mobile listing bar, and the toast in `am`.
- [ ] Keyboard: Tab through `/`, `/listings`, `/discounts`, 404 for visible focus rings; the new favourite toast's Undo action by keyboard.

## 3. Decisions and deviations

- **Sizes.** `ctaVariants` had `sm` 36 px / `md` 40 px / `lg` 48 px. They map to `md` / `md` / `xl`, so the old `sm` buttons grow from 36 to 40 px. That is deliberate (audit C-08/C-12: one 40 px control height), but it is a visible change on the empty states, the map "search this area" button and the report form.
- **`Input` prop is `controlSize`, not `size`** as the plan wrote it: `size` is the native `<input size>` attribute and already typed on the element. `SelectTrigger` already had a `size` prop, so it takes `"md"` there.
- **`buttonVariants` is wrapped.** `Button` merges classes with `cn`; a bare `buttonVariants()` on a `<Link>` does not, so `rounded-full` would have sat next to `rounded-lg`. Only calls with `shape="pill"` or one of the new sizes are merged; every other call returns the exact original string so the admin's `sm`/`xs` links are untouched.
- **The shadcn installer adds a bogus `cn` npm package** to `package.json` (the registry writes `import { cn } from "cn"`, which it resolves as a dependency). I removed it each time and rewrote the imports to `@/lib/utils`. This is now in `components/ui/README.md`. `-y` does **not** skip the overwrite prompt; pipe `yes n`.
- **Two installs, not four.** The plan's PR A/B split was done as one working-tree change; split it when committing if you want it reviewable in two.
- **Lockfile.** Regenerated with the repo's pnpm 9.15.9. Running the installer with a different pnpm produced 500 lines of unrelated churn, which I reverted.
- **`favorite-button` stays a raw `<button>`** (allow-listed): the card rework in Phase 3.7 owns its markup. Only the toast was added.
- **Generated, unused files** (`carousel`, `command`, `popover`, `input-group`, `field`, `item`, `tabs`, `toggle-group`, `slider`, `alert`, `breadcrumb`, `aspect-ratio`, `scroll-area`, `spinner`) are stock base-nova plus the import fix, kept for Phases 3-5. `sonner.tsx` and `empty.tsx` / `skeleton.tsx` are the three I adapted.

## 4. For you

1. **Amharic:** four new strings in `phase-1-amharic-review.md` ("Phase 2 additions").
2. **Browser pass:** the unchecked boxes in §2, especially the admin smoke pass, which I could not run.
3. **Decide** whether to keep the 36 → 40 px growth on the converted buttons.
