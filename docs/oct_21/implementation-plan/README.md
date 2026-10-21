# Public marketplace fix plan (Oct-21)

Built from `../audit.md`. Each task names the findings it closes. The three stages run in order. Each
stage leaves the tree type-checking and linting clean, so any stage can ship on its own.

| Stage | File | Theme | Closes |
|---|---|---|---|
| 1 | `stage-1.md` | Cleanup and correctness (no visual redesign) | A2–A9, A12, A13, B5, B8, D1–D5 |
| 2 | `stage-2.md` | Functional completion: boundaries, metadata, i18n, account shell, real home data | A1, B1–B4, B6, B7, B9, B10, C1–C4, D7 |
| 3 | `stage-3.md` | UI/UX overhaul and verification | A10, A11, D6, E1–E7 |

## Ground rules

- **URLs do not change.** Route groups (`(member)`) are invisible in the path. Notification deep links, the mobile apps and `src/middleware.ts` all depend on the current paths.
- **No `packages/api` contract changes.** The one addition is a new read (`getMarketplaceStats`) in `packages/api/src/public/search.ts`, a `server-only` module that is not `'use server'`, so the `public-actions-permissions` scan does not apply.
- All data access goes through `@Gezalink/api`. Never import `@Gezalink/database` from portal code (CLAUDE.md).
- Every user-visible string goes into both `messages/en.json` and `messages/am.json`. New Amharic strings are listed in `../amharic_review.md` for a native-speaker pass, following the precedent of `docs/oct_19/amharic_review_guestoffer.md`.
- Style only with the marketplace tokens (`brand`, `gold`, `danger`, `muted`, …). No raw palette colours, except photo overlays, which are white or black on purpose.
- Next 16: error boundaries use `unstable_retry`, and `params`/`searchParams` are promises (`node_modules/next/dist/docs`).

## Verification (every stage)

```bash
cd apps/portal
npx tsc --noEmit
npx eslint "src/app/[locale]/(public)" components/marketplace lib stores hooks
npx vitest run
```

## Status (2026-10-21): all three stages implemented on the working tree, uncommitted

| Check | Before | After |
|---|---|---|
| `tsc --noEmit` (portal, `packages/api`) | 0 errors | 0 errors |
| eslint, public surface | 12 warnings | 3 warnings (pre-existing `set-state-in-effect` in `auth-modal-host`, `listing-gallery`, `notifications-bell`; logic untouched) |
| portal vitest | 177 tests | 185 tests (new: `search-filters-schema.test.ts`, `contact-links.test.ts`) |
| `packages/api` vitest | — | 6382 pass (DB-backed suites skipped without a database) |
| `next build` | — | succeeds; `/[locale]/[...rest]` registered |
| en/am key parity | 807/807 | 875/875; all 662 literal `t('…')` keys on the public surface resolve in both |

Smoke-tested with `next start` against an **unreachable** database (to stay off production): home degrades to the featured empty state, `/en/does-not-exist` returns 404 with the branded page inside the public chrome, private pages emit `noindex, nofollow`, canonicals/hreflang render, `/am/*` titles are Amharic, and the fake phone number and fabricated stats/testimonials are gone. A browser visual pass was not possible (the Playwright Chrome crashes on launch in this environment), so layout at 320 px / dark mode still needs a manual look.

Found and fixed on the way (not in the audit):
- `ThemeToggle` compared `theme === 'light'`; with the `system` default the first click was a no-op. It now uses `resolvedTheme`.
- The home page threw (500) when the featured-listings read failed. It now degrades to the empty state.
- The WhatsApp prefill (`I'm interested in: …`) was hard-coded English (`listingContact.waPrefill`).
- Clearing guest data was a one-click irreversible wipe. It now asks once.

Deviations from the plan:
- S2.4: the member shell's guard redirects with `redirect=/account` (a layout can't see the path). Each page keeps its own precise lapsed-session redirect, and middleware already sends cookie-less visitors with the exact path.
- S3.3: "Saved homes" stays in the desktop header only from `xl`. The drawer and footer carry it at every width.

Still open (from the audit's out-of-scope list): rate-limited search showing as "no results", the three unauthenticated-error contracts in `packages/api/src/public/*`, real App/Play Store links for the owner page, confirming `support@gezalink.com`, and the native-speaker pass in `../amharic_review.md`.
