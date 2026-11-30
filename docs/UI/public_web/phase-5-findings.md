# Phase 5 — Findings

> Companion to [`impelementation_plan.md`](./impelementation_plan.md) §Phase 5 and [`audit.md`](./audit.md).
> Date: 2026-11-30. Work is in the tree, **uncommitted**, on top of the uncommitted Phases 1–4.

## 1. What shipped, by task

| # | Task | State |
|---|---|---|
| 5.1 | Owner page | Done. `OwnerAppCta` (client): on a phone it opens the platform's store page when one is published, otherwise `gezalink://owner`; on a desktop it shows the store badges, or, with none published, a line saying to open the page on a phone plus an "Ask for the app link" button to `/company/contact`. "Manage in the app" per listing is `ManageInAppLink`, rendered **only on a phone** (C-35). "How verification works" links to the new `#verification` section on About. `bg-gold-solid` overrides became `Badge variant="warning"`. New: `store-badges.tsx` (also used by the footer and the home owner band, which had two copies of the same markup), `hooks/use-mobile-device.ts`. |
| 5.2 | Contact page | Done, with a deviation (§3). `contact-form.tsx`: `Field` form (name, phone, message), `SUPPORT_EMAIL` from config. |
| 5.3 | FAQ / About | FAQ grouped by audience (browsing, verification, contacting, owners) with a jump bar and an anchor per group; native `<details>` kept. About gained the real marketplace stats (same non-zero-only rule as the home page) and a three-step "How verification works" section. No photo band (§3). |
| 5.4 | Account area | `AccountNav` keeps `nav` + `aria-current` (not `Tabs`, §3) but now uses `buttonVariants` (40 px, shared focus ring), an edge fade on the mobile scroller, and scrolls the current item into view. The 8 remaining raw controls became `Button` / `ChoiceGroup`; inline `text-destructive` paragraphs became `Alert`; the viewings list error state got a retry; the two detail-page "not found" states are `as="h1"`. |
| 5.5 | Repo-wide sweeps | See §2. |
| 5.6–5.8 | Responsive / i18n overflow / a11y passes | Tooling done (`baseline/audit.mjs`); results in §4. |
| 5.9 | Cleanup | `ui-web` duplicate `Button` and stale Tailwind config were already removed in Phase 2 (X-06); `grep ctaVariants` and `grep "cta'"` are empty; `--ink-muted` is gone (guarded by a test). X-10 (`.auth-*` classes) untouched: outside the public scope, flag to the auth owner. |
| 5.10 | Gates | `no-raw-controls` allow-list is **empty**. ESLint `no-restricted-syntax` (raw controls, English JSX text, English `aria-label`/`title`/`placeholder`/`alt`) on `components/marketplace/**` and `(public)/**`, verified to fire on a probe file in `(public)`. `portal-ci.yml` already runs `lint`, `type-check`, `test`, so all three guards and the lint rules block merges. `lighthouserc.cjs`: LCP, CLS, accessibility and best-practices are `error`; `continue-on-error` removed. `components/marketplace/README.md` documents the conventions. |
| 5.11 | Server-HTML / perf recheck | **Not done** (needs a production build against a database with listings). |

## 2. Sweep results (5.5)

- **Raw controls:** 8 files → 0. The auth modal's two `ChannelChip`s became a `ToggleGroup` (`aria-pressed` for free); text-style buttons are `Button variant="ghost"|"brand-link"`.
- **Contrast (C-03/C-04):** `text-destructive` is used on 11 small error strings and `--destructive` in `.marketplace` was `#e5484d` (3.91:1). It is now `#c4262c` (5.74:1), scoped to `.marketplace` so the admin is unchanged; `tokens-contrast.test.ts` pins `--destructive` on page and card in both themes (22 tests).
- **Focus (C-07):** an automated scan of every `<Link>`/`<a>` found 13 with literal class strings and no focus style (viewing/offer cards and links, privacy links, popular-areas "map" link, the account "profile" link, the call-advisor icon). All now carry `outline-none focus-visible:ring-3 focus-visible:ring-ring/50`. The map's "Near me" control had `focus:outline-none` and no ring; it has one now.
- **Touch targets (C-08):** save-search button 28 → 40 px, call-advisor icon 36 → 40 px, map "Near me" 32 → 40 px, reschedule-channel tiles ≥ 44 px.
- **Heading levels (C-15):** the viewing and offer "not found" states rendered an `h2` with no `h1` on the page. Fixed.
- **z-index (C-24):** the map package's `z-[1000]` / `z-[400]` are now `--z-map-ui` (the loading overlay is `+1`). The remaining `z-10/z-20` are layers inside a single card or carousel.
- **Hard-coded English (C-05):** the only literals the new lint rule found were the wordmark (now `BrandWordmark`, one component instead of three copies), the copyright name and the `09XXXXXXXX` format hint (constants in `lib/site-config.ts`). `ListingMap` (in `packages/ui-web`, no i18n of its own) had an English "Searching..." overlay and an icon-only "Near me" button named only by an English `title`; it now takes a `labels` prop and `/map` passes translated strings.

## 3. Decisions and deviations

- **The contact form does not store anything.** There is no "message GezaLink" action: `recordContactInquiry` is per listing, and `submitFindMe` files a customer requirement (it needs an area, and a support question would land in the advisors' queue as a property search). Adding a support-ticket action means a new SQL function and a migration, which is outside a UI phase. The form therefore opens the visitor's own mail app (and WhatsApp, when the company number is configured) with the message pre-filled, says so in the form, and shows a `role="status"` confirmation. **If you want the message stored, that is a backend task; only `send()` in `contact-form.tsx` would change.**
- **`AccountNav` is not `Tabs`.** The plan said `Tabs`/`ScrollArea`. A tablist promises panels and arrow-key roving that page links do not have, so it stays a `nav`. Native scroll with a mask, as the Phase 3 toolbar chips, instead of `ScrollArea` (same reasoning as Phase 3).
- **FAQ stays on native `<details>`** (no-JS parity, and the `FAQPage` JSON-LD already mirrors it). Five questions in four groups: some groups hold one question. I did not invent new FAQ answers or Amharic policy text.
- **No QR code and no About photo band.** A QR needs a new dependency and a store URL that is not published yet; there is no photography in the repo to use and I did not add stock imagery. Both are one-component additions once the URLs and assets exist.
- **Lighthouse is blocking in config but the trigger is still manual.** The workflow has never had a green run on GitHub; a `pull_request` trigger now would make a broken workflow look like a page regression. The comment in the workflow says what to add after two green manual runs.
- **`ListingMap` gained a `labels` prop** (additive, English defaults), the one change in `packages/ui-web`.

## 4. Verification

Done:

- `tsc --noEmit` clean; `vitest` 26 files / 231 tests pass (guards: `am-parity`, `no-raw-controls` with an empty allow-list, `tokens-contrast`); `eslint` on `components/marketplace`, `(public)`, `hooks`, `lib`: 0 errors, 2 warnings (`set-state-in-effect`, older, outside this phase).
- Every new message key exists in both `en.json` and `am.json` (added by one script; the `am-parity` test covers Ethiopic presence).

Browser results (headless Chrome + axe-core against `next dev` on the local replica, which has no active listings, so no card or detail page was rendered): see §5.

**Not done:**

- [ ] Detail page, cards, carousel, lightbox: still never rendered with data (the replica has 0 active listings; seeding a dev database was not done without asking, as in Phases 3 and 4).
- [ ] Lighthouse (CLS, LCP, best practices) and the 5.11 server-HTML recheck: need `next build` against a database.
- [ ] Screen-reader pass (combobox, filter sheet, lightbox, toasts), `forced-colors`.
- [ ] Final screenshot matrix vs. the Phase 0 baseline (the baseline was never captured).
- [ ] Admin smoke pass (`/admin/listings`, `/brokers`, `/users/tenants`, `/offers`, light + dark).
- [ ] `knip` / `ts-prune` for unused exports (not installed).

## 5. Browser audit results

**No audit result exists.** `baseline/audit.mjs` was written and a headless Chrome + axe-core run was set up (installed in a scratch folder, not in the repo; Chrome via `PW_CHANNEL=chrome`). The dev server against the replica compiled and returned 200 for `/en`, `/listings`, `/map`, `/discounts`, `/favorites`, `/saved-searches`, `/about`, `/contact`, `/faq`, `/privacy` (`/owner` redirects to sign-in, as designed), but the process was killed before the audit itself finished, three times, so there is no axe, overflow or pseudo-localisation output. The script itself has therefore **never completed a run**: treat its first run as a test of the script too.

```bash
mkdir /tmp/pw && cd /tmp/pw && npm init -y >/dev/null
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm i playwright @axe-core/playwright
cp <repo>/docs/UI/public_web/baseline/audit.mjs .
BASE_URL=http://localhost:3000 PW_CHANNEL=chrome node audit.mjs --out audit-report.json            # axe + overflow, full matrix
BASE_URL=http://localhost:3000 PW_CHANNEL=chrome node audit.mjs --locales am --widths 320 --pseudo  # +40 % text at 320 px
```

## 6. For you

1. **Decide** whether the contact form should store messages (needs a backend action) or keep handing off to mail/WhatsApp.
2. **Provide** the real support mailbox (`SUPPORT_EMAIL`, still `.com` vs. `.et`), social URLs and store URLs in `lib/site-config.ts`; the footer, owner page and home band light up by themselves.
3. **Amharic:** "Phase 5 additions" in `phase-1-amharic-review.md`.
4. **Seed a dev database or use staging** for the unchecked boxes above, then run `audit.mjs` and `capture.mjs`.
5. **Add the `pull_request` trigger** to `lighthouse.yml` after two green manual runs.
