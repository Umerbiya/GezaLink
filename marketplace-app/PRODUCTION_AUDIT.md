# Gezalink Mobile (`marketplace-app`) — Production Readiness Audit

_Audit date: 2026-07-31. Scope: `marketplace-app/` (Expo Router + React Native + NativeWind mobile client)._

## 1. Executive Summary & Health Score

**Health Score: 74/100** — Better than the average early-stage RN app. Architecture, offline handling, dark mode, and RLS/security hygiene are genuinely solid, and the team's own `TO_BE_IMPLEMENTED.md` is an unusually honest, accurate self-assessment (verified against code, not just taken at face value). The score is held back by one **CI-breaking regression** (lint currently fails), a handful of real async/state bugs, and the usual monolithic-screen debt.

| Area | Score | Notes |
|---|---|---|
| Feature completeness | 80% | Core tenant flows (browse/search/save/lead/showings/notifications) are real and server-backed, not mocked. Gaps are honestly tracked and mostly ops/config, not code. |
| Correctness & code quality | 65% | `tsc` clean, tests pass, but `eslint` **currently fails** (4 errors) — contradicts docs claiming "clean." Several unhandled-promise and race-condition issues. |
| UI/UX uniformity | 78% | Strong token system (`theme/tokens.ts` + `useThemeColors()`), but ~9 real leaks of hardcoded hex/px bypassing it, mostly around dark-mode edge cases. |
| Dead code / ghost files | 70% | One orphaned dev screen shipped as a live route, several unused lib exports, 14 unused template-leftover image assets, 4 unused npm deps. |
| Architecture / complexity | 68% | Three files >450 lines with 25+ `useState` hooks in one component; otherwise clean provider/service layering. |

---

## 2. Critical Blockers (Must Fix Before Release)

1. **`eslint` fails with 4 errors right now** — CI (`mobile-ci.yml` → `npx eslint .`) will go red on the next push touching these files, or already is.
   - `src/components/navigation/tab-bar.tsx:156,160,165` — `scale.value = withSpring(...)` triggers `react-hooks/immutability` (the new React Compiler ESLint rule flags direct `.value` mutation of a Reanimated shared value passed into a hook). The codebase already has the fix pattern documented for this exact issue in `TO_BE_IMPLEMENTED.md` H2 (`.set()/.get()` API) but it was never applied to `tab-bar.tsx`.
   - `src/app/owner/new.tsx:449` — `react-hooks/set-state-in-effect`: `setSelectedCityId` called synchronously inside a `useEffect` body derived from other state, causing a cascading re-render.
   - **Fix:** convert the 3 shared-value writes in `tab-bar.tsx` to `scale.set(...)`, and derive `selectedCityId` via `useMemo` (or move the sync into the state setter that changes `subCityId`) instead of an effect.

2. **No network request timeouts anywhere in `src/services/`** — every Supabase call (`supabase.rpc`, `.from().select()`, storage uploads) has no `AbortController`/timeout. A slow/hanging connection (common on Ethiopian mobile networks, which this app explicitly targets) leaves loading spinners spinning indefinitely instead of falling back to the offline/error UI that `D2` already built. This is the one real gap in an otherwise good offline story.

3. **`auth-provider.tsx:68-72` — unhandled rejection on session bootstrap.** `supabase.auth.getSession().then(...)` has no `.catch()`. If it rejects (cold start with no network), `initializing` never flips to `false`, and `SessionGate` (the thing holding the splash screen per `B4`) can hang forever on a real device with no connectivity at launch.

---

## 3. Incomplete & Unimplemented Features

Cross-checked against `TO_BE_IMPLEMENTED.md`, which is accurate — verified rather than duplicated. Only listing what's still genuinely open (not already fixed by the team):

- **B1 — OTP delivery is off.** Phone auth provider is disabled in Supabase; only a config/dashboard action, no code work needed.
- **C6 — Saved-search matcher has no scheduler.** `notify_saved_search_matches()` exists but nothing calls it (no pg_cron/Edge Function schedule) — saved searches silently never notify anyone in production today.
- **D1 — Media CDN not stood up.** `resolveMediaUrl()` is R2-ready but R2/CDN infra doesn't exist yet; falls back to Supabase Storage public URLs, which work but weren't the intended path.
- **G3 — Deep links non-functional externally.** `scheme: "gezalink"` works for the custom scheme, but no `apple-app-site-association`/`assetlinks.json` are hosted, so `https://gezalink.com/...` links won't open the app.
- **New (not in the doc): no request-timeout fallback** — see Blocker #2 above; this is a real gap the existing doc doesn't mention because D2 only covers *offline*, not *slow*.
- **New: `notifications-provider.tsx:146-178`** — the listener-registration `useEffect` depends on `refresh`, which itself depends on `user`; every auth state change tears down and re-registers the `expo-notifications` listeners. Functionally works today but is wasteful and risks a missed notification during the brief unregistered window on token refresh.
- **New: `favorites-provider.tsx:85-100`** — `toggleFavorite()` fires the server sync without awaiting/reconciling; two rapid taps (double-tap favorite/unfavorite) can leave local and server state diverged with no rollback. Low blast radius (favorites, not leads/payments) but a real inconsistency source.

---

## 4. UI Uniformity & Design System Violations

The token system (`theme/tokens.ts` + `useThemeColors()`) is well-designed; these are leaks around its edges, verified against it directly:

| Severity | Location | Issue |
|---|---|---|
| High | `src/app/listing/[id].tsx:462,476,494,509` | `color="#25D366"` (WhatsApp) / `#0088cc"` (Telegram) hardcoded with no dark-mode variant — should be tokens. |
| High | `src/app/appointments/[id].tsx:216` | `'#22c55e'` for "completed" status — doesn't match any token (`brand.primary` is `#0E7A57`); a different, undocumented green. |
| Medium | `src/app/profile.tsx:117` | `<ActivityIndicator color="#fff" />` instead of `colors.white` from the hook — breaks if the surrounding overlay ever changes. |
| Medium | `src/components/ui/range-slider.tsx:123,131` | Slider handles hardcode `bg-white`, not theme-derived — will wash out against light card surfaces in dark mode. |
| Medium | `src/app/owner/new.tsx:789` | Inline `fontSize: 15` instead of using `<Caption>`/`<Body>` typography primitives that already exist in the codebase. |
| Low | `src/components/filters-sheet.tsx:145` | "Clear all" `Pressable` missing `accessibilityRole="button"`. |
| Low | ~10 `Image` instances (`owner/index.tsx:177` etc.) | No `alt`/`accessibilityLabel` on avatar/thumbnail images. |
| Low | `src/app/owner/index.tsx:99` + auth screens | Isolated 1px inline margins (`marginTop: 1`) instead of the Tailwind 4px scale — likely fine as optical alignment, but undocumented as such. |

**Not a bug:** `bg-white/20`–`/95` overlays on brand-green surfaces (Account header, map pills) are an intentional, documented exception in the project's own dark-mode notes — correctly excluded.

---

## 5. Dead Code & Ghost Files

- **`src/app/gallery.tsx` — a fully orphaned screen shipped in production.** Registered as a route (`_layout.tsx:91`, `<Stack.Screen name="gallery" />`) but **zero navigation entry points anywhere in the app** link to it (`grep` for `/gallery` push/href returns nothing). It's a component/design-system showcase using `sample-properties.ts` demo data — reachable only via a manual deep link (`gezalink://gallery`), and ships dead UI plus sample data into the production bundle. **Remove the route or gate it behind `__DEV__`.**
- **4 unused npm dependencies** (zero imports anywhere, not in `app.json` plugins): `@expo/ui`, `expo-symbols`, `expo-font`, `expo-glass-effect` (the last has a comment saying it's "layered in when available" — it isn't).
- **14 unused image assets**, all Expo-template leftovers never removed: `expo-badge.png`, `expo-badge-white.png`, `expo-logo.png`, `logo-glow.png`, `react-logo.png`/`@2x`/`@3x`, `tutorial-web.png`, plus 6 unused `tabIcons/home*`/`explore*` PNGs (tab bar actually uses `lucide-react-native` icons, not these).
- ~~**9 unused exported utilities** with zero external importers: `abbreviateNumber`, `addDays`, `formatShortDate`, `toISODate`, `isBeforeToday`, `RenewalLevel` (type), `resetOnboarding()`, `DealSection` (interface), plus `negotiableFrom`/`verifiedFrom` which are exported but only ever called internally.~~ **Corrected during remediation:** `isBeforeToday` is actually imported and used by `appointment-status.ts` (a real cross-file usage the original scan missed — not dead). `abbreviateNumber`, `addDays`, `formatShortDate`, `toISODate`, `groupThousands` are exercised by their own test files (and `addDays` is used as a fixture helper by *other* tests in the same file) — removing them would have broken passing tests for no benefit, so they were left alone. Only `resetOnboarding()` was genuinely dead everywhere (including tests) and was deleted; `RenewalLevel`, `DealSection`, `negotiableFrom`, `verifiedFrom`, `isWithinBounds`, `expiredStage` had no *external* importers but were used within their own module, so the `export` keyword was dropped rather than deleting live code.
- **28 loose `.sql` files in `db/`** outside `prisma/migrations/`, with no README/index tying them to the tracked migration history — matches the exact drift already flagged in `TO_BE_IMPLEMENTED.md` A6 ("8 pending / 8 history-only... blocks `migrate deploy`"). Not new, but worth re-surfacing since it's unresolved.
- **`eas.json` hardcodes the Supabase URL + anon key** for the `preview` build profile instead of referencing an EAS secret. Low risk (anon key is public-by-design, RLS-protected, same value as `.env.example`), but it means rotating the key requires a code change, and it's committed to git history permanently.

---

## 6. Code Complexity & Architecture Debt

| File | Lines | Issue |
|---|---|---|
| `src/app/owner/new.tsx` | 988 | **27 `useState` hooks in one component.** The listing-creation form (property type, amenities, media, location, pricing, construction status, etc.) should be a `useReducer`/form-schema-driven component split into step subcomponents. This is also the source of Blocker #1's lint error. |
| `src/i18n/messages.ts` | 775 | Flat catalog file — acceptable for now, but will need namespacing before `am` translation coverage grows past current partial rollout (only 26/56 screens use `useTranslation()` — `E1` in the TODO doc is accurately marked partial). |
| `src/app/listing/[id].tsx` | 518 | Large but mostly composition of existing subcomponents (gallery, contact sheet, similar-listings rail) — lower risk than `owner/new.tsx`. |
| `src/components/navigation/tab-bar.tsx` | 419 | Custom animated tab bar + FAB; reasonable for what it does, but it's the file with the lint-breaking Reanimated pattern above. |

No deep prop-drilling or over-engineered abstractions found — the provider-per-domain pattern (`favorites-provider`, `listings-provider`, etc.) is clean and consistently applied. The complexity debt is concentrated, not systemic.

---

## 7. Actionable Remediation Checklist

**P0 — Critical (blocks release / CI)**
- [x] P0 - **Fixed.** `react-hooks/immutability` lint errors in `tab-bar.tsx:156,160,165` — converted the 3 `scale.value = ...` writes and the `useAnimatedStyle` read to the `.set()`/`.get()` API (matches the pattern already used in `range-slider.tsx`). Verified: `npx eslint src/components/navigation/tab-bar.tsx` now reports 0 problems.
- [x] P0 - **Fixed.** `react-hooks/set-state-in-effect` in `owner/new.tsx:449` — replaced the `useEffect` with a direct conditional `setSelectedCityId(...)` call during render (React's documented "adjust state from a data change" escape hatch, guarded by `!selectedCityId` to avoid loops), removing the extra cascading-render effect entirely. Verified: `npx eslint src/app/owner/new.tsx` now reports 0 problems.
- [x] P0 - **Verified.** `npx eslint .` now exits with **0 errors** (was 4) — only the pre-existing `favorites-provider.tsx` exhaustive-deps warning remains (tracked separately, not a CI failure since warnings don't fail the `mobile-ci.yml` lint step). `tsc --noEmit` still clean.
- [x] P0 - **Fixed.** Added a global 15s request timeout in `src/lib/supabase.ts` via a `fetchWithTimeout()` wrapper passed as `global.fetch` to `createClient(...)`. Verified via `supabase-js` source (`SupabaseClient.ts`) that `global.fetch` is forwarded into every sub-client (PostgREST, Storage, GoTrue, Functions) through `this.fetch` — so this covers every `supabase.rpc`/`.from()`/`.storage`/`.auth` call app-wide from one place, instead of touching each call site in `src/services/supabase/*` individually. A hung request now rejects and feeds the existing offline/error UI (D2) instead of spinning forever.
- [x] P0 - **Fixed.** Added `.catch()` to `supabase.auth.getSession()` in `auth-provider.tsx:66-82` — on rejection (e.g. no network at cold start), falls back to `session = null` (treated as guest) and still resolves `initializing = false`, so `SessionGate` can no longer hang the splash screen indefinitely.

**P1 — High**
- [x] P1 - **Fixed.** Deleted the orphaned `src/app/gallery.tsx` screen and its `<Stack.Screen name="gallery" />` entry in `_layout.tsx` (removing the entry alone wouldn't have unregistered the route — Expo Router routes are file-based, so the file itself had to go). Confirmed zero navigation references beforehand; the deletion is git-reversible. User confirmed keeping the deletion. Verified: `tsc`/`eslint`/tests all clean.
- [ ] P1 - Schedule `notify_saved_search_matches()` (pg_cron or Edge Function) — currently dead code path in production (C6). **Deferred by user decision:** requires running a schedule against the live, shared production Supabase project — flagged as an ops task rather than applied automatically here.
- [x] P1 - **Fixed.** Added `success`/`successBg` (theme-adaptive, `danger`/`dangerBg` pattern) and fixed `whatsapp`/`telegram` brand tokens to `theme/tokens.ts` (`Hex`, `ThemeColors`, `toPalette`, `toVars`), wired `success`/`whatsapp`/`telegram` Tailwind color utilities into `tailwind.config.js`, and seeded the new CSS vars in `global.css`'s `:root` light defaults. Replaced all 4 hardcoded `color="#25D366"`/`"#0088cc"` + `bg-[#25D366]/10`/`bg-[#0088cc]/10"` occurrences in `listing/[id].tsx` with `colors.whatsapp`/`colors.telegram` + `bg-whatsapp/10`/`bg-telegram/10`, and the `'#22c55e'` literal in `appointments/[id].tsx:216` with `colors.success`. Verified: `tsc`/`eslint`/tests all clean.
- [x] P1 - **Fixed.** `notifications-provider.tsx` listener churn — added a `refreshRef` that always points at the latest `refresh`, moved the listener callbacks to call `refreshRef.current()`, and dropped `refresh` from the registration effect's deps (now `[]`), so the `expo-notifications` listeners register once for the provider's lifetime instead of on every sign-in/sign-out. Also added a `.catch()` to the previously-unhandled `getLastNotificationResponseAsync()` cold-start promise while in the area.
- [x] P1 - **Fixed.** `favorites-provider.tsx:85-107` — on server-sync failure, the `.catch()` now rolls the optimistic update back, guarded so it only reverts if nothing else has touched that listing's membership since (avoids clobbering a newer, already-succeeded toggle from a rapid second tap).

**P2 — Medium**
- [x] P2 - **Fixed.** Removed `@expo/ui`, `expo-symbols`, `expo-font`, `expo-glass-effect` from `package.json` and ran `npm install` to sync `package-lock.json`. Verified with `npx expo export --platform android` (the same bundle smoke test CI runs) — 4537 modules resolve cleanly, no missing-dependency errors.
- [x] P2 - **Fixed.** Deleted the 14 unused template-leftover images (`expo-badge*.png`, `expo-logo.png`, `logo-glow.png`, `react-logo*.png`, `tutorial-web.png`, `tabIcons/home*.png`, `tabIcons/explore*.png`) — re-verified each had zero references (including `app.json`) before removing. Confirmed via the same `expo export` smoke test.
- [x] P2 - **Fixed, with corrections to the original finding.** On closer inspection while fixing, two of the original 9 "unused exports" were wrong and were **not** touched: `isBeforeToday` (`lib/date.ts`) is actually imported and used by `appointment-status.ts` — a real cross-file usage the original scan missed; `addDays`/`toISODate`/`formatShortDate` (`lib/date.ts`) and `groupThousands` (`lib/format.ts`) are exercised by their own test files and, in `addDays`'s case, used as test fixture helpers by *other* tests in the same file — deleting them would have broken passing tests for no benefit. Actually removed: `resetOnboarding()` in `lib/onboarding.ts` (zero references anywhere, including tests — deleted outright), and un-exported (kept, just dropped the `export` keyword) `isWithinBounds` (`lib/geo.ts`), `expiredStage` (`lib/appointment-status.ts`), `RenewalLevel` (`lib/renewal.ts`), `DealSection`/`negotiableFrom`/`verifiedFrom` (`services/listings.ts`) — all confirmed used only within their own module and nowhere else (including tests) before the change. Verified: `tsc`/`eslint`/tests all clean.
- [x] P2 - **Fixed.** `profile.tsx:117` — `<ActivityIndicator color="#fff" />` → `colors.white`. `owner/new.tsx:791` — inline `<Text style={{ color: colors.ink.muted, fontSize: 15 }}>` → `<Body className="text-[15px] text-ink-muted">`, matching the sibling branch's typography-primitive pattern (removed the now-unused `Text` import). **Not changed:** `range-slider.tsx`'s `bg-white` handles — on inspection this is functionally identical to the `white` design token (`#FFFFFF` in both light and dark per `tokens.ts`), so it wasn't an actual dark-mode bug; forcing it to `bg-card-bg` would have made the handle blend into the track instead of standing out. Verified: `tsc`/`eslint`/tests clean.
- [x] P2 - **Fixed.** Added `accessibilityRole="button"` + `accessibilityLabel` to the "Clear all" `Pressable` in `filters-sheet.tsx`. Added `alt` text to the 4 previously-unlabeled `Image`s: `profile.tsx` (avatar), `(tabs)/account.tsx` (avatar), `owner/index.tsx` (listing cover thumbnail, using the listing title), `listing-media-manager.tsx` (per-photo, noting cover status), `photo-picker.tsx` (per-photo, noting cover status). **Not changed:** the thumbnail-strip `Image` in `listing-gallery.tsx` — it's nested inside a `Pressable` that already carries `accessibilityLabel={"View photo N"}`, so adding `alt` there would double-announce to screen readers rather than fix a real gap.
- [ ] P2 - Move the `eas.json` `preview` Supabase URL/anon key to an EAS secret/env reference. **Deferred by user decision:** real risk is low (public, RLS-protected anon key, same value already in `.env.example`); doing this now would break `preview` builds until someone pairs it with `eas env:create`, which needs EAS CLI login this session doesn't have.
- [ ] P2 - Split `owner/new.tsx`'s 27-`useState` form into a reducer + step subcomponents. **Deferred by user decision:** large, behavior-risk refactor of a file that can't be visually/runtime-tested in this session (no simulator) — left as documented architecture debt rather than risking an unverified change.
- [x] P2 - **Fixed.** Added `db/README.md` indexing all 28 loose SQL files chronologically with a one-line description each, and a note pointing at the `TO_BE_IMPLEMENTED.md` A6 migration-drift issue so the files aren't mistaken for the current source of truth.

---

**Bottom line:** this is closer to production-ready than a typical audit target — most of "feature completeness" is real, server-backed work with an unusually honest paper trail. The immediate priority is the CI-breaking lint errors and the missing network-timeout handling; everything else is cleanup that can land incrementally without touching the core architecture.
