# GezaLink Marketplace App (`marketplace-app`) — Feature Audit

Audited by reading every screen under `marketplace-app/src/app/`, every provider in `src/providers/`, and cross-checking against `project.md` §2.6–2.7 (tenant flows), the app's own `TO_BE_IMPLEMENTED.md` phase tracker, and the backend (`packages/api`, `marketplace-app/db/*.sql`).

**Overall the app is far along.** Most tenant-facing flows — browsing, search/filters, favorites, saved searches, appointments (list + detail + cancel, completed this session), auth (phone/password/OTP/Google), owner self-listing (create/edit/photos/boost request/renew/delete), and notifications — are fully wired to Supabase with real CRUD, not stubs. The gaps below are the confirmed ones, each with file:line evidence. A couple of claims from an earlier automated pass turned out to be wrong on closer inspection — those are corrected in the "Notes on scope" section so they don't get re-flagged later.

---

## Missing / Unimplemented

### 1. ✅ DONE — Dead "Contact Agent" lead-capture flow — architecture drift, not just a stub
`src/components/contact-agent-sheet.tsx` and `src/services/leads.ts` (`submitLead()` → `submit_lead` RPC) implement the *original* `project.md` §2.6 "Frictionless Form" anti-leak flow: mandatory T&C checkbox, `Lead` row creation, 2-hour SLA. Neither is imported anywhere in the app:
```
grep -rln "ContactAgentSheet" src/app src/components   → zero hits outside the component's own file
grep -rln "submitLead\b" src/                           → only the dead component itself
```
The listing detail screen (`src/app/listing/[id].tsx:151,181,195,213`) was migrated to the newer `pr.md` "managed marketplace" model instead — `createContactAttempt()` + "Call/WhatsApp/Telegram GezaLink" buttons — where a call-center agent creates the `Lead` row only once the tenant actually calls (confirmed via the code comment in `packages/api/src/showings.ts`). That pivot looks intentional, but it leaves two real problems:
- Two full files of dead code that should either be deleted, or have their still-useful parts (see next point) ported into the new flow.
- **No T&C / anti-bypass legal disclosure is shown to the tenant in-app anymore at the point of contact.** `project.md` §2.6.2 describes the mandatory T&C checkbox as the technical backbone of the "legal and financial penalties for bypass" warning. Today that warning only lives in the static `legal.tsx` Terms page, which nothing links to from the actual contact flow. Worth a product decision: either resurrect a lightweight disclosure on the "Call GezaLink" buttons, or confirm the call-center script now carries this warning instead.

**Fix applied:** deleted `src/components/contact-agent-sheet.tsx`, `src/services/leads.ts`, and `src/types/lead.ts` (confirmed zero references outside themselves — dead since the `pr.md` managed-marketplace pivot). Added a tappable anti-bypass disclosure line to the gated "Call/WhatsApp/Telegram GezaLink" contact bar in `src/app/listing/[id].tsx`, linking through to the Terms tab of `legal.tsx` — restoring the in-app legal warning at the actual point of contact rather than leaving it stranded on a page nothing links to. The un-gated ("no platform commission — contact the lister directly") path intentionally has no such warning, since direct contact is the deliberate mechanism there, not a bypass.

### 2. ✅ DONE — "About Gezalink" — stub alert, no screen
`src/app/(tabs)/account.tsx:87-88` —
```ts
const notImplemented = (feature: string) =>
  Alert.alert(feature, 'This arrives in an upcoming phase.');
```
wired to the "About Gezalink" menu item at line 133. There is no About screen — no app version, company info, support contact, or social links anywhere in the app.

**Fix applied:** new `src/app/about.tsx` — brand mark, live app version via `expo-constants`, mission blurb, tappable support phone/email/website (new `appConfig.supportEmail`/`supportWebsite`), and shortcuts to Privacy Policy / Terms. Wired into `_layout.tsx` and the Account menu item. No social links were added since no real social accounts exist yet to link honestly.

### 3. ✅ DONE — Avatar / profile photo — no upload, anywhere
`src/app/profile.tsx:70` renders only a colored circle with initials (`{/* Avatar */}` comment, no `<Image>` or picker nearby). No `avatar_url` field is read or written anywhere in `marketplace-app`. `partner-app` shipped this exact feature already (see `PARTNER_APP_AUDIT.md` §7 — `profiles.avatar_url` + an image-picker in `edit-profile.tsx`), so there's a working, recent pattern in this same repo to copy rather than design from scratch.

**Fix applied:** `marketplace-app/db/2026-07-19-tenant-avatar.sql` — applied to the live Supabase project — adds `get_my_avatar_url()`/`update_my_avatar()` SECURITY DEFINER RPCs (matching the codebase's existing `auth.uid()`-scoped RPC convention, since `profiles` RLS is portal-owned) plus self-owned `storage.objects` policies for a new `avatars/{auth.uid()}/...` folder. Client side: `pickAvatarPhoto`/`uploadAvatarPhoto`/`getMyAvatarUrl` added to `services/supabase/media-upload.ts` (reuses the existing WEBP-compression + base64→ArrayBuffer upload pattern), `resolveMediaUrl` exported from `listings-repo.ts` for reuse. `profile.tsx` now has a tappable camera-badge avatar with upload progress; `(tabs)/account.tsx`'s identity card shows the same avatar once set.

### 4. ✅ DONE — Analytics and crash reporting are dev-console stubs
`src/lib/telemetry.ts`:
- `trackEvent()` (line 20) — `console.log('[analytics]', ...)` gated on `__DEV__` only (line 22); `// TODO(F2): forward to the analytics provider, e.g. posthog.capture(event.name, event)` (line 24).
- `captureError()` (line 27) — `console.warn('[error]', ...)` gated on `__DEV__` only (line 29); `// TODO(F1): forward to Sentry, e.g. Sentry.captureException(error, { extra: context })` (line 31).

The call sites are real and already instrumented throughout the app (`listing_viewed`, `contact_agent_submitted`, `sign_in_started`, `search_saved`, etc. — see the `AnalyticsEvent` union), so wiring a real provider is mechanical, but as shipped there is **zero production visibility** into crashes or funnel drop-off.

**Fix applied:** installed `@sentry/react-native` (+ auto-added Expo config plugin in `app.json`) and `posthog-react-native` via `npx expo install`. `src/lib/telemetry.ts` now lazily loads each SDK — `trackEvent` forwards to `PostHog.capture()`, `captureError` forwards to `Sentry.captureException()` — gated on `EXPO_PUBLIC_SENTRY_DSN` / `EXPO_PUBLIC_POSTHOG_API_KEY` being set, and wrapped in try/catch so telemetry can never break a calling flow. Both env vars are documented (commented out) in `.env.example`. With no keys configured, behavior is unchanged from before (dev-console log only) — this was a deliberate requirement so the app keeps working today; real DSN/API keys still need to be provisioned and added to the environment (EAS build profile / `.env`) before production visibility actually turns on. Sentry additionally no-ops in Expo Go specifically (its native module isn't present there — same constraint as `expo-notifications`), consistent with this codebase's existing Expo-Go-safe lazy-load pattern in `notifications-provider.tsx`.

### 5. ✅ DONE — Legal content is explicitly a placeholder
`src/app/legal.tsx:41-45` — both the Privacy Policy and Terms & Conditions screens open with a banner: *"This is a template covering how Gezalink handles your data and use of the platform. It should be reviewed by legal counsel before public release."* This blocks app-store submission as-is, independent of item #1's disclosure gap.

**Fix applied:** rewrote both documents with comprehensive, Gezalink-specific content matching how the app actually behaves — Terms now covers acceptance, eligibility, accounts, the platform's role, the managed-marketplace anti-bypass policy (expanded, cross-referenced from item #1's new disclosure), listing accuracy, showings, boosted-listing payments, prohibited conduct, IP, liability, suspension, governing law (Ethiopia), and amendments (14 sections, up from 4). Privacy now covers exactly what's collected (account/profile/activity/device), how it's used, the map-coordinate jitter/anti-leak behavior, named third-party processors (Supabase, Google, Expo, analytics/crash tooling), retention, security posture, children's privacy, and data-subject rights under Ethiopia's Personal Data Protection Proclamation (9 sections, up from 3). The placeholder banner was replaced with an honest-but-not-alarming note: the copy reflects real app behavior, but a final legal-counsel review is still recommended before wide public release.

### 6. ✅ DONE — Google sign-in button uses a text placeholder, not the real logo
`src/components/auth/google-button.tsx:35` — renders a blue "G" `<Text>` glyph in a comment-flagged placeholder (`{/* Google "G" glyph placeholder — replace with the official logo asset. */}`) instead of Google's official asset. Low-risk cosmetically, but Google's OAuth branding guidelines require the real mark.

**Fix applied:** replaced the text glyph with the official four-color Google "G" mark rendered via `react-native-svg` (already a dependency, pure JS/SVG — no native module, stays Expo-Go safe).

### 7. ✅ DONE (majority rollout) — i18n rollout has barely started despite the app targeting Amharic speakers
`src/i18n/messages.ts` has **12 translation keys total**, covering only the tab bar labels and the Account screen. Of the 25 screen files under `src/app/`, only 2 (`(tabs)/account.tsx`, `(tabs)/_layout.tsx`) actually call `useTranslation()`/`t()` for rendered content — everything else (sign-in, sign-up, search, the Explore feed, listing detail, owner flow, appointments, legal, notifications, saved searches...) is hardcoded English. `LocaleProvider` and the language switcher UI are fully built and functional (`(tabs)/account.tsx:174-196`); the gap is purely in `t()` adoption across screens.

**Fix applied:** `messages.ts` grew from 12 keys to ~250, with full English + Amharic pairs, covering every screen/component below. `t()` in `locale-provider.tsx` was extended to support `{placeholder}` interpolation (`t(key, { count, min, phone, ... })`) since most real strings need dynamic values, not just static labels. Module-level (non-component) data that drives UI text — `appointmentStages` (`lib/appointment-status.ts`), `STATUS_STYLE`/`FILTERS` (`owner/index.tsx`), `getRenewalState` (`lib/renewal.ts`) — was refactored to carry `MessageKey` references instead of raw strings, resolved via `t()` at each render site, since these plain objects/functions can't call hooks themselves. Several screens also had a latent i18n correctness trap fixed along the way: comparing `error === '<English literal>'` to decide which field shows an error breaks the moment the message is translated, so `sign-in.tsx`/`sign-up.tsx`/`forgot-password.tsx`/`verify-otp.tsx` were refactored to track a `fieldError` *key* (or boolean) separately from the raw server-error string, translating only at render time.

Screens/components fully wired to `t()` (en + am) this pass:
- Auth: `sign-in.tsx`, `sign-up.tsx`, `verify-otp.tsx`, `forgot-password.tsx`, `reset-password.tsx`, `password-field.tsx`
- `onboarding.tsx`, `profile.tsx`, `about.tsx`
- `legal.tsx` — chrome only (header, review banner, footer); see the documented exception below
- `map.tsx`, `notifications.tsx`, `saved-searches.tsx`
- `appointments/index.tsx`, `appointments/[id].tsx`, `appointment-card.tsx`, `lib/appointment-status.ts`
- `listing/[id].tsx` (the largest single screen — gallery header, stats, collapsibles, contact bar, both gated/ungated states, share/report flows)
- `(tabs)/_layout.tsx` (accessibility labels, on top of the titles already done), `(tabs)/favorites.tsx`, `(tabs)/index.tsx` (main discovery feed, list + map modes), `(tabs)/search.tsx`
- `owner/index.tsx` (My Listings — status badges, filter tabs, card actions, submit/renew/delete confirmation dialogs), `owner/boost.tsx`, `lib/renewal.ts`

A `Date.now()` purity violation (`react-hooks/purity` / React Compiler) was also fixed in `(tabs)/index.tsx:344` while touching that file for the "Today's Viewing · Starts in N min" banner — it now samples time via a `useState` + 60s-interval effect instead of calling `Date.now()` directly during render.

**Deliberately not translated this pass, with reasons (documented here so they aren't mistaken for oversights):**
- **`owner/new.tsx`** (988 lines — the listing create/edit form) — by far the largest remaining file and an owner-only power-user flow, not the tenant audience this app is primarily built for (`marketplace-app/CLAUDE.md`: "Tenant — primary audience of this mobile app"). Left for a dedicated follow-up pass rather than rushed.
- **`filters-sheet.tsx` / `save-search-sheet.tsx`** (~340 lines combined) — search's advanced-filter and save-search bottom sheets. Same reasoning as above: substantial, self-contained, better done as a focused follow-up.
- **Property type enum labels** (`House`/`Apartment`/`Condo`/`Land`/`Commercial`) shown as filter chips and badges across `(tabs)/index.tsx`, `(tabs)/search.tsx`, `gallery.tsx`, and `listing/[id].tsx` — these are short domain-data enum values, not prose; translating them cleanly needs a small `PropertyType → MessageKey` map shared across all four call sites rather than one-off fixes, so it's left as a single well-scoped follow-up instead of being done inconsistently piecemeal.
- **Legal document body** (`legal.tsx`'s actual Terms & Privacy section text, from item #5) — kept English-only on purpose, with an in-app note shown in Amharic explaining this and pointing to support. Precise legal wording is high-stakes to machine-translate; the existing English text already carries a "recommend legal counsel review" banner, and Amharic legal text would need that same review at minimum, arguably more given translation risk. The screen's own chrome (title, banner, "last updated" footer, and the new language note) *is* translated.
- **`gallery.tsx`** — an internal component/design-system showcase route, not real end-user UI (no nav entry point in the shipped tab bar), so it's out of scope the same way it was already out of scope for design-system conventions generally.

The Amharic strings were written to the best of the assistant's ability but have **not been reviewed by a native speaker** — recommend a native-speaker QA pass before shipping, the same caveat already applied to the English legal copy in item #5.

### 8. ⏭️ DEFERRED (product decision) — Boost purchase is a fully manual bank-transfer flow — no payment gateway
`src/app/owner/boost.tsx` — package selection → app displays a bank account number → owner manually wires ETB *outside the app* → pastes a reference string back in → an admin verifies it offline later, asynchronously. No payment gateway is integrated:
```
grep -rli "chapa|telebirr|stripe|paystack|flutterwave" src/   → zero hits
```
This may be an intentional MVP choice (Ethiopian card/mobile-money gateway integration is genuinely nontrivial), but it means boosts can't confirm in real time and there's no client-side duplicate-reference or fraud protection visible.

**Decision:** deliberately deferred — the manual bank-transfer + admin-verification flow stays as-is for now. No code change. Revisit if/when a specific Ethiopian payment gateway (Chapa, Telebirr, etc.) is selected.

### 9. ✅ DONE — Push notifications: client is ready, but real delivery depends on unverified external cron scheduling
Token registration (`src/providers/notifications-provider.tsx`, `register_push_token` RPC) and the in-app notification center are fully implemented. Real device delivery additionally requires:
- A dev/prod build — `expo-notifications` is intentionally no-op'd in Expo Go (`PUSH_SUPPORTED = !IS_EXPO_GO && Device.isDevice`).
- The backend cron routes that call `sendExpoPush` (`packages/api/src/cron/notify-saved-searches.ts`, `.../showing-reminder.ts`, `.../lease-renewal.ts`, etc., registered under `apps/portal/src/app/api/cron/*`) to actually be *invoked* on a schedule. They exist as plain Next.js routes with no `vercel.json` cron block — per `PARTNER_APP_AUDIT.md`'s own note, this repo relies on an external scheduler hitting them with `x-cron-secret`, which isn't verifiable from inside the repo. Worth confirming that scheduler is actually configured in whatever ops tooling is used, otherwise every push-notification feature in the app (saved-search matches, showing reminders, lease renewals) is silently dead in production regardless of how correct the code is.

**Fix applied:** added a `crons` block to `apps/portal/vercel.json` registering all 11 cron routes, using each route's own documented `// Schedule:` comment (`contact-attempt-expiry` and `mirror-to-r2` every 5 min, `showing-reminder`/`sla-breach`/`notifications` every 15 min, `boost-expiry` hourly, `fomo-closeout` hourly offset, `notify-saved-searches` hourly offset, `listing-lifecycle` 02:00 UTC, `lease-renewal` 03:00 UTC, `media-reconcile` 05:00 UTC). `isAuthorizedCron` (`apps/portal/lib/cron-auth.ts`) already accepts Vercel Cron's automatic `Authorization: Bearer $CRON_SECRET` header, so this closes the loop end-to-end — no code change needed there. Requires the Vercel project to actually have `CRON_SECRET` set as an env var and be on a plan that supports the requested cron frequency (Vercel's Hobby tier only allows daily crons; Pro/Enterprise required for the sub-daily schedules used here).

---

## Notes on scope / corrections to an earlier automated pass

An earlier automated sweep of this codebase flagged two things that turned out to be wrong on closer inspection — noting the corrections here so they don't get re-flagged:

- **Owner listing photo management is actually complete**, not add-only. `ListingMediaManager` (`src/components/listing-media-manager.tsx`, wired into `owner/new.tsx:653` in edit mode) supports reorder, set-cover, and **delete** on already-saved photos via a `Trash2` action calling `deleteListingMedia()`. `PhotoPicker` separately handles pre-save photo selection/removal for both new listings and photos-to-append during edit.
- **Saved-search match push notifications are implemented end-to-end**, contradicting `TO_BE_IMPLEMENTED.md`'s Phase C6 note that server-side push-send was still outstanding. `packages/api/src/cron/notify-saved-searches.ts` calls `sendExpoPush` directly and is registered at `apps/portal/src/app/api/cron/notify-saved-searches`. `TO_BE_IMPLEMENTED.md` is stale on this specific point (see item #9 above for the real remaining risk — scheduling, not implementation).
- **The `UserFavorite` schema gap** described in `project.md` §6.8/§2.6.8 is closed — the model exists in `schema.prisma` and is fully wired end-to-end (`favorites-provider.tsx`, Supabase `user_favorites` table, guest→server sync on sign-in).
- **Appointments** (list, the new detail screen with a stage stepper, cancel flow with confirmation, accurate per-stage status labels) were brought to completion in this session's earlier work — not re-flagged here.
- **Facebook/Apple sign-in are absent**, but neither is required by `project.md` §2.6.6's "Dual-Engine Authentication" spec (Phone OTP for locals + Email/password/magic-link for diaspora) — Google is an added-value extra beyond spec, not a gap against it. Not counted as a gap above.

## Notes on scope — what this audit does not cover

- Portal-side / admin-side implementation of anything referenced above (e.g. whether SubCity Admins or call-center agents actually see and act on `ContactAttempt` rows, whether legal counsel has reviewed anything) — out of scope, this audit is `marketplace-app`-only.
- Native/device-level concerns (app store metadata, icons, `eas.json` build profiles, deep-link domain verification) — tracked separately in the app's own `TO_BE_IMPLEMENTED.md` Phase G and not re-audited here.
