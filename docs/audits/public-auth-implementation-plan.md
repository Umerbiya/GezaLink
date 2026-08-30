# Public-Web Auth — Correct Implementation Plan & To-Do

**Scope:** `apps/portal/src/app/[locale]/(public)/*` (tenant marketplace). Keep the **in-app modal**
as the sign-in surface (no full login page), but replace the phone-OTP-only flow with a complete
multi-method auth system.

**Target auth model (agreed with product):**

- **Sign in** = (email **or** phone) **+ password**, **or** Google. *No OTP on normal sign-in.*
- **Register** = phone number → **OTP** (to that phone) → set name + password (email optional).
- **Forgot password** = user picks a channel (**phone or email**) → **OTP** to that channel → set new
  password. If the account already has a phone number, the OTP defaults to that number.
- Everything stays inside the modal. Google is the one exception — OAuth needs a full-page redirect,
  so intent is preserved across the round trip and the modal/replay resumes on return.

---

## ✅ Implementation status (2026-08-30 — Phases 1–7 complete)

**Shipped (code, type-check 5/5 clean, api tests 94/94):**
- **Phase 3** — `?signin` dead-end fixed. Middleware now sends `redirect=<path>`
  (`src/middleware.ts`); new `components/marketplace/auth-intent-opener.tsx` consumes it, opens the
  modal, and lands the user back. Also handles the post-Google `complete_profile=1` hand-off.
- **Phase 1** — `Profile.email` added (schema + generated client + migration
  `20260818150000_add_profile_email`). **Migration NOT applied to the live DB — run it yourself.**
- **Phase 2** — server actions in `packages/api/src/public/auth.ts`: `signInWithPassword`,
  `startPhoneRegistration`, `completeRegistration`, `startPasswordReset`, `verifyResetOtp`,
  `setNewPassword`, `startPhoneLink`, `completeProfileWithPhone`; pure helpers in
  `auth-core.ts` (+14 unit tests); rate-limits `getPasswordSignInLimit`/`getPasswordResetLimit`;
  tenant OAuth callback `src/app/[locale]/auth/callback/route.ts`.
- **Phase 4** — modal reworked into a mode machine (`auth-modal-host.tsx`): sign-in (password +
  Google + forgot/create links), register (phone **or email** → OTP → name+password), forgot
  (channel→OTP→new password). Store carries `mode` (`signin` | `register` | `forgot`).
  *Correction to an earlier draft of this doc:* there is **no** "sign in with a phone code" link on the
  sign-in step, and no complete-after-Google step — Google produces a complete profile server-side in
  `auth/callback/route.ts`. A legacy no-password account signs in by setting one through
  **Forgot password** (D1 still holds, via that route rather than a fallback link).
- **Phase 5** — hydration race fixed: `useGatedAction` waits for `ready` (cookie read, no network) with
  a 2s safety timer; `AuthSyncListener` always resolves `ready`; `HeaderAuthButton` shows a placeholder
  until ready.
- **Phase 6 (2026-08-30)** — session-drift recovery. New client-safe
  `packages/api/src/public/session-errors.ts` (`UNAUTHENTICATED` + `isUnauthenticated()`, 6 unit tests)
  detects all four envelope shapes the tenant surface returns; `AppErrorCode` gains `UNAUTHENTICATED`
  (401). `public/notifications.ts` mutations now **return** `{ error }` instead of throwing (a thrown
  Server Action error is redacted in production, so drift was undetectable). New portal hook
  `hooks/use-session-recovery.ts` clears the stale client store, re-opens the modal in sign-in mode and
  replays the action. Wired into offer-sheet, offer-thread, my-offers-list, schedule-viewing-sheet
  (eligibility + submit), appointment-detail-view (cancel), notifications-list (open/mark-all/delete).
- **Phase 7 (2026-08-30)** — full en/am i18n of the modal. `auth-core.ts` now returns stable
  `AuthErrorCode`s (`AUTH_ERROR_MESSAGES` + `authErrorCode()` + `passwordErrorCode()`); every action in
  `public/auth.ts` returns `{ success, error, code }` — `error` stays user-ready English, `code` is what
  the client renders in-locale. 62 new `auth.*` keys in `messages/{en,am}.json` (48 copy + 14
  `auth.errors.<code>`), en/am key sets verified identical. The modal, `HeaderAuthButton` and
  `AuthIntentOpener` are `useTranslations('auth')`-driven; the error line got `role="alert"`.

**Still required before this works end-to-end (YOUR action):**
- **Supabase config (Phase 0):** enable Email(password) + Google OAuth providers; add the callback
  redirect URL(s) `…/{locale}/auth/callback`; set SMS + email OTP templates. Add `Profile.email`
  migration to the DB (`pnpm db:migrate` / `prisma migrate deploy`).
- **Env:** Google provider is configured in Supabase (no app key needed client-side beyond the anon key).

**Known, deliberate non-coverage:**
- **`createContactAttempt` has no drift recovery** — by design it *fails open* (it always returns the
  call-center channels, recording the attempt anonymously when there is no session) so a hiccup never
  blocks a tenant from reaching the call center. It never returns `UNAUTHENTICATED`, so there is nothing
  to recover from.
- **Guest stores (favorites / saved searches / recently viewed)** fall back to the local store on drift
  rather than prompting — that is the intended guest behaviour (F1/F2 in `parity-gaps.md`).
- **Mobile `db/` drift note:** low-touch (mobile keys off `auth.users`, not `Profile.email`); confirm
  before shipping.
- **`pnpm lint` cannot run for `apps/portal`** — eslint 9 fails to resolve the `react-hooks` plugin
  referenced by `eslint.config.mjs`; **pre-existing** (reproduces with all of this work stashed) and
  unrelated to these phases.

---

**Two problems this plan fixes at once:**
1. **Feature request:** password + Google + phone-OTP-registration + forgot-password (the above model).
2. **Existing P0 bug:** direct navigation to a gated route (`/offers`, `/account`, `/appointments`,
   `/notifications`, `/owner`) redirects to `/{locale}?signin=1`, but **nothing reads `?signin=1`** —
   the user lands on the homepage with no sign-in prompt. The redirect is a dead end.
   (`apps/portal/src/middleware.ts` sets it; no consumer exists.)

---

## Current state (what exists, verified)

| Piece | File | Status |
|---|---|---|
*(state as first audited — every ⚠️/❌ row below is now closed; see the status block above.)*

| Gating hook | `apps/portal/hooks/use-gated-action.ts` | ✅ works, but ignores `ready` (hydration race) |
| Auth modal | `components/marketplace/auth-modal-host.tsx` | ⚠️ phone-OTP-only (phone → OTP → name) |
| Client auth store | `stores/auth.ts` | ✅ has `userId` + unused `ready` flag |
| Modal store (intent replay) | `stores/auth-modal.ts` | ✅ captures + replays `onSuccess` |
| Session listener | `components/auth-sync-listener.tsx` | ✅ mounts; resolves session async (causes race) |
| Server auth actions | `packages/api/src/public/auth.ts` | ⚠️ only `requestOtp`/`verifyOtp`/`createTenantProfile` |
| Server SSR client | `packages/api/src/auth.ts` | ✅ `createClient()` cookie-bound |
| Header sign-in button | `components/marketplace/header-auth-button.tsx` | ✅ opens modal; flashes on hydration |
| Sign-out | `components/marketplace/sign-out-button.tsx` | ✅ clears client + cookies + sync marker |
| Route gate | `apps/portal/src/middleware.ts` | ⚠️ redirects to dead `?signin=1`, no `redirect=` path |
| `Profile.email` | `packages/database/prisma/schema.prisma` | ❌ does not exist (only `phone_number`) |

---

## Decisions to confirm (flagged, non-blocking — sensible defaults chosen)

- **D1 — Existing phone-OTP users have no password.** Default: keep a **"Sign in with phone code"**
  fallback link in the modal for legacy/no-password accounts, and let anyone set a password via
  Forgot-password. (Alternative: force a one-time password set on next sign-in.)
- **D2 — Email at registration.** Default: **phone is the primary registration identifier**, email is
  an **optional** field captured at the name/password step (enables email sign-in + email reset later).
  (Alternative: also allow email-first registration with an email-confirmation link.)
- **D3 — Google account linking.** Default: a Google sign-in whose email/phone matches an existing
  profile **links** to it; otherwise it creates a new tenant profile (name from Google, phone left
  blank until they add one). Confirm whether an unverified-phone Google user may perform phone-gated
  actions (offers/showings) before adding a phone.
- **D4 — Reset delivery to email.** Email OTP vs. magic-link. Default: **email OTP** (6-digit) to match
  the phone UX and keep it all in the modal.

---

## Phase 0 — Backend / Supabase enablement (do first; mostly config)

- [ ] **Enable Email provider (password)** in Supabase Auth (email+password sign-in/sign-up).
- [ ] **Confirm Phone provider + SMS OTP** still enabled (already used today).
- [ ] **Enable Google OAuth provider** — client ID/secret; add redirect URLs for local + Cloudflare
  Worker deploy origin(s) to the allow-list.
- [ ] Confirm SMS OTP works for **both** sign-up and password-reset templates; add/adjust the reset SMS
  + email OTP templates.
- [ ] Set Auth URL config (`Site URL`, additional redirect URLs) for the portal origin(s).

*No app code — but it gates every later phase. Record the Google client ID in env (`.env.local` +
`wrangler.jsonc` vars) and document in CLAUDE.md env table.*

---

## Phase 1 — Schema: add `email` to Profile

- [ ] Add `email String? @unique(map: "uq_profiles_email")` to `model Profile`
  (`packages/database/prisma/schema.prisma`).
- [ ] `pnpm db:migrate` (dev) → new dated Prisma migration.
- [ ] **Mobile drift (per CLAUDE.md):** add the matching dated SQL to `marketplace-app/db/` +
  `partner-app/db/` if their views/RPCs read profile identity, and update each `db/README.md` index.
  (Likely low-touch — mobile keys off `auth.users`, not `Profile.email`.)
- [ ] `pnpm db:generate`, then `pnpm type-check`.

---

## Phase 2 — Server actions: the auth API (`packages/api/src/public/auth.ts`)

All return the existing `Result` shape (`{ success, error? }`) or `ServerActionResult<T>`; all rate-limited.

**Sign-in (password):**
- [ ] `signInWithPassword({ identifier, password })` — detect email vs phone (regex on `identifier`),
  call `supabase.auth.signInWithPassword({ email|phone, password })`. Generic error on failure (never
  reveal which field was wrong). New rate-limit `getPasswordSignInLimit()` (per identifier + per IP).

**Google (OAuth):**
- [ ] `getGoogleOAuthUrl(redirectTo)` — `supabase.auth.signInWithOAuth({ provider:'google',
  options:{ redirectTo, skipBrowserRedirect:true } })` returns the URL; client navigates to it.
  (Or do it client-side with the browser client — see Phase 4.)
- [ ] **OAuth callback route** `apps/portal/src/app/[locale]/auth/callback/route.ts` (tenant-scoped;
  distinct from the staff `mobile-callback`): `exchangeCodeForSession(code)`, ensure a `Profile` row
  exists (create tenant profile from Google identity if new — D3), then redirect to the preserved
  `redirect` path (default `/{locale}`).

**Registration (phone → OTP → password):**
- [ ] `startPhoneRegistration(phone)` — `signInWithOtp({ phone, options:{ shouldCreateUser:true } })`.
- [ ] `verifyRegistrationOtp(phone, token)` — `verifyOtp({ phone, token, type:'sms' })` → returns user.
- [ ] `completeRegistration(userId, { fullName, password, email? })` — `updateUser({ password, email })`
  then create the `Profile` (reuse/rename `createTenantProfile`; sanitize name; enforce unique
  email/phone). Rate-limited (reuse `getAccountCreateLimit`).

**Forgot password (channel choice → OTP → new password):**
- [ ] `startPasswordReset({ channel:'phone'|'email', identifier })` — phone → `signInWithOtp({ phone,
  shouldCreateUser:false })`; email → `signInWithOtp({ email, shouldCreateUser:false })` (email OTP, D4).
  Generic success regardless of account existence (no enumeration). New `getPasswordResetLimit()`.
- [ ] `verifyResetOtp({ channel, identifier, token })` — `verifyOtp` with `type:'sms'|'email'`.
- [ ] `setNewPassword(password)` — session-bound `updateUser({ password })` after OTP verify.

**Hygiene:**
- [ ] Password policy validator (min length, etc.) in a client-safe `auth-core.ts` (a `'use server'`
  file can only export async fns) + friendly error map; unit-test identifier detection + validation +
  error mapping (`__tests__/auth-core.test.ts`).
- [ ] Keep amounts/secrets server-only; never return password/OTP details to the client.

---

## Phase 3 — Fix the `?signin=1` dead-end + return-to-intent (the P0 bug)

- [ ] **Middleware** (`apps/portal/src/middleware.ts`): when redirecting a guest off a gated tenant
  route, append **`redirect=<original pathname+search>`** alongside `signin=1` (currently only
  `signin=1`).
- [ ] **New client consumer** — a small island mounted in `(public)/layout.tsx` (e.g.
  `auth-intent-opener.tsx`) that reads `?signin=1` (+ `?redirect=`), opens the modal in **sign-in
  mode** with `onSuccess = () => router.replace(redirect ?? '/{locale}')`, and strips the params from
  the URL. This closes the dead end so direct navigation to `/offers` etc. actually prompts sign-in
  and then lands the user where they were going.
- [ ] Ensure gated **buttons** (Contact, Send Offer, Schedule viewing, Save) still use the in-place
  modal + closure replay (no navigation) — unchanged behaviour, just re-verified against the reworked
  modal.

---

## Phase 4 — Rework the modal (`components/marketplace/auth-modal-host.tsx`)

Turn the 3-step phone flow into a **mode machine**: `signin` (default) · `register` · `forgot`, each
preserving `onSuccess`/`runPending` replay.

- [ ] **Sign-in mode (default):** identifier (email/phone) + password fields; **primary "Sign in"**;
  **"Continue with Google"** button; **"Forgot password?"** and **"Create account"** links; optional
  **"Sign in with a phone code"** legacy fallback (D1).
- [ ] **Register mode:** phone → OTP → (name + password + optional email) → success.
- [ ] **Forgot mode:** choose channel (phone/email; prefill phone if known) → OTP → new password →
  drop back into a signed-in success.
- [ ] **Google flow:** before navigating to the OAuth URL, **persist the pending intent** (the
  `reason` + a marker) and the current path to `sessionStorage`; the callback route (Phase 2) returns
  to `redirect`, and an on-load check reopens/replays intent if one was captured. (In-page closures
  can't survive a full redirect — only route-level intent does; document this limitation.)
- [ ] Keep the modal accessible (focus, escape, error announce) and i18n-driven (Phase 7).

---

## Phase 5 — Fix the hydration race (signed-in users wrongly gated / button flash)

Root cause: `useGatedAction` and `HeaderAuthButton` read `userId` before `AuthSyncListener` resolves
the session, so a signed-in user can briefly be treated as a guest.

- [ ] **Seed auth state from the server.** The `(public)/layout.tsx` (server) already can call
  `getServerSession()`. Pass the initial `userId` into the store via a tiny hydrator
  (mirror `guest-store-hydrator.tsx`), so `ready:true` from first paint.
- [ ] **`useGatedAction`:** if `!ready`, defer the decision (await readiness) instead of assuming
  guest; use the store's `ready` flag (currently unused outside `notifications-bell`).
- [ ] **`HeaderAuthButton`:** render a neutral placeholder until `ready` to avoid the sign-in↔account
  flash.

---

## Phase 6 — Session-drift recovery on gated server actions  ✅ DONE (2026-08-30)

- [x] Distinct auth code returned by tenant server actions when the session is missing/expired.
  `showings.ts` and `tenant-account.ts` already returned `'UNAUTHENTICATED'`; `offers.ts` already
  returned `code: 'unauthenticated'`; `notifications.ts` was converted from **throwing**
  `Error('UNAUTHORIZED')` to returning `{ error: 'UNAUTHENTICATED' }` (a thrown Server Action error is
  redacted in production, so the client could never tell drift from a real failure), and
  `AppErrorCode` gained `UNAUTHENTICATED` (401) for future `appError()` callers.
- [x] One detector for all of them: `packages/api/src/public/session-errors.ts` — client-safe (no
  `'use server'`), accepts the bare code, `{ error }`, `{ code }` and `{ error: { code } }`, and is
  deliberately **false** for `UNAUTHORIZED`/`FORBIDDEN` (a permission failure must not loop the user
  through the sign-in modal). 6 unit tests.
- [x] Client callers detect it and **re-open the auth modal** (sign-in mode, replaying the action) via
  the new `apps/portal/hooks/use-session-recovery.ts`, which also clears the stale `userId` so the
  store stops disagreeing with the server: `offer-sheet` (submit), `offer-thread` (accept/decline/
  counter/withdraw/fall-through), `my-offers-list` (retry + load-more), `schedule-viewing-sheet`
  (eligibility check + submit), `appointment-detail-view` (cancel — split so the replay doesn't
  re-prompt the confirm), `notifications-list` (open/mark-read, mark-all, delete-commit).

---

## Phase 7 — i18n, rate-limits, polish  ✅ DONE (2026-08-30)

- [x] All modal copy through `next-intl` (`en` + `am`): titles/subtitles per step, identifier/password
  fields, forgot + create links, Google button, channel picker, OTP step, password rules, and the
  sign-in **reasons** raised by `HeaderAuthButton` / `AuthIntentOpener`. 62 `auth.*` keys, en/am key
  sets verified identical.
- [x] **Errors are translated too** — server actions now return a stable `code` (`AuthErrorCode` in
  `auth-core.ts`) beside the English `error`; the modal renders `auth.errors.<code>` and only falls
  back to the server sentence when a code is absent. Anti-enumeration is unchanged: the codes are as
  generic as the English was (`invalid_credentials`, `maybe_sent`, …).
- [x] Rate-limit helpers `getPasswordSignInLimit` / `getPasswordResetLimit` (+ OTP limits) — landed
  with Phase 2; per-identifier and per-IP.
- [x] No raw color literals in the modal (it inherits `primary`/`border`/`destructive` tokens).
  *Deferred:* the Google button is text-only ("Continue with Google") — adding Google's brand mark per
  their guidelines is a follow-up.
- [x] `/saved-searches` stays guest-OK (local store) and is **not** in the middleware gated list
  (`middleware.ts` gates `/account`, `/owner`, `/offers`, `/appointments`, `/notifications` only).

---

## Phase 8 — Verify

- [x] `pnpm type-check` → 5/5 clean; `pnpm --filter @Gezalink/api test` → **94/94** (10 files; +6
  `session-errors`, +4 `auth-core` code-mapping). `pnpm lint`: core-sdk/api clean (warnings only);
  **`apps/portal` lint cannot run** — eslint 9 fails to resolve the `react-hooks` plugin referenced by
  `apps/portal/eslint.config.mjs`. Pre-existing: it reproduces identically with this work stashed.
- [ ] **Manual matrix (seeded)** — still pending; needs the Phase 0 Supabase config + the `Profile.email`
  migration applied. Nothing below can run until a provider is enabled:
  - Register with phone → OTP → set password/name → land signed in.
  - Sign in with phone+password; sign in with email+password; sign in with Google (redirect + return).
  - Forgot password via phone OTP; via email OTP; set new password; sign in with it.
  - **Dead-end fix:** as guest open `/offers` directly → modal appears → after auth lands on `/offers`.
  - **Button gate:** as guest tap Send Offer → modal → after auth the offer sheet reopens (replay).
  - **Race:** hard-refresh `/account` as a signed-in user → no sign-in flash, no false modal.
  - **Expiry:** clear the session cookie, tap a gated action (Send Offer, cancel a viewing, delete a
    notification) → modal re-opens and the action replays after re-auth (Phase 6).
  - Sign out → client + cookies cleared; gated routes redirect again.
  - **i18n:** switch to `am` and walk sign-in / register / forgot — no English left, including error
    lines (force one with a wrong password and one with a bad OTP) (Phase 7).

---

## Suggested order

```
Phase 0 (Supabase config)  ─►  Phase 1 (schema)  ─►  Phase 2 (server actions)
Phase 3 (dead-end fix) can land in parallel — small, high value, unblocks the redirect prompt.
Phase 4 (modal) depends on 2. Phase 5 (race) + 6 (drift) + 7 (i18n) fold in after 4.
Phase 8 verifies throughout.
```

Do **Phase 3** early even before the full method set — it alone fixes the "no sign-in prompt on
protected pages" bug you reported. The password/Google/reset work (Phases 0–2, 4) is the larger build.
</content>
</invoke>
