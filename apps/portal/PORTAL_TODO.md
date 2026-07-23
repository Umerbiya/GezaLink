# Portal To-Do — audit findings, in implementation order

Source: comprehensive code/architecture audit of `apps/portal/` (2026-07-23). Complements
`TO_BE_IMPLEMENTED.md` (which tracks the team's own phased gap log) — this file tracks
issues found by direct inspection that weren't already on that list, plus the Settings
feature rebuild, ordered so each phase is safe to start only once the phase above it is done.

Status legend: ⬜ not started · 🟡 in progress · ✅ done

---

## Phase 0 — Stop-the-bleeding security fixes (do first, each is independent, do in parallel)

- [x] ✅ **0.1 Fix the hardcoded encryption-key fallback.** `packages/api/src/subcity-profile.ts`
      no longer falls back to `'Gezalink_dev_key_32chars_pad000'` — `getEncryptionKey()` throws if
      `DATABASE_ENCRYPTION_KEY` is unset. Write path (`updateSubCityBankDetails`) now fails closed
      instead of silently encrypting with the old fallback key; read path (`getSubCityAdminProfile`)
      keeps its existing graceful-degrade-to-null behavior on decrypt failure (no security downgrade
      — you can't decrypt without the key either way). Documented the var in `apps/portal/.env.example`.
      Generated a fresh dev key into the local (gitignored) `.env` so local dev keeps working.
      **⚠️ Remaining — ops decision, not yet done:** confirm whether `DATABASE_ENCRYPTION_KEY` was
      ever set in production. If not, any real bank details saved so far are encrypted with the old
      fallback key and need a deliberate migration (temporarily set the old key to decrypt existing
      rows, then re-encrypt under a real key) before/alongside deploying this fix — do **not** deploy
      blind, this needs a person who can see the prod DB to sequence it.
- [x] ✅ **0.2 Removed `api/debug-mw`.** Deleted `src/app/api/debug-mw/route.ts` — confirmed
      unreferenced anywhere else in the repo before removal.
- [x] ✅ **0.3 Removed `cookies.txt` from git.** `git rm`'d and added `cookies.txt` to the root
      `.gitignore`. **⚠️ Remaining — not done:** the file is still in git *history* (this only
      stops future commits); rewriting history to purge it is a separate, riskier operation
      (force-push required) that needs explicit sign-off before attempting. The session token
      itself should also be treated as compromised and rotated/invalidated in Supabase — flagging
      for a decision rather than doing it silently, since it touches live auth state.
- [x] ✅ **0.4 Resolved the duplicate `proxy.ts`.** Confirmed via the Next.js docs shipped in
      `node_modules/next/dist/docs/.../file-conventions/proxy.md`: proxy must live "at the same
      level as `app`" — since this project's `app` dir is under `src/`, only `src/proxy.ts` (the
      full RBAC-aware one) is in the conventionally-correct location. Deleted the root-level
      `apps/portal/proxy.ts` (weaker, auth-only, no role table).

## Phase 1 — Build integrity (unblocks CI, unblocks trusting `tsc`/tests going forward)

- [x] ✅ **1.1 Schema drift — was already resolved / a stale claim.** Investigated: there is a
      **single** canonical schema at `packages/database/prisma/schema.prisma`. Both
      `prisma.config.ts` files (portal + database package) point at it, and there is **no**
      root-level `prisma/schema.prisma` — so the `TO_BE_IMPLEMENTED.md` §6.2 and `portal-ci.yml`
      comments about "root/copy drift" and "canonical root `prisma/` set" are stale. `prisma
      validate` passes. No drift to reconcile. **Cleanup left:** the stale comment in
      `portal-ci.yml` (lines ~116-118) should be removed to stop implying a second schema exists.
- [ ] 🟡 **1.2 Migration `deploy` reproducibility — verifiable only in CI / with a throwaway DB.**
      `prisma validate` passes and the migration set is internally consistent (single lineage,
      valid `migration_lock.toml`, OTP migration `20260704120000_phase3_showing_otp_handshake`
      present). The actual `migrate deploy` on a fresh DB needs a throwaway Postgres — Docker here
      requires group/sudo access that isn't available, so this is left to the CI `migrations` job
      (which spins up Postgres 16 and runs `migrate deploy` + `migrate status`). **To verify
      locally:** `DIRECT_URL=<throwaway-db> pnpm --filter @Gezalink/database exec prisma migrate
      deploy`. Do **not** point this at the prod/dev pooler DB.
- [x] ✅ **1.3 Showing-OTP work — already landed, not mid-flight.** The schema has
      `verification_code` / `code_generated_at` / `code_verified_at` on `ShowingRequest`, the
      generated Prisma client includes them (81 refs), `showings.ts` uses them, and there's a
      committed migration for them. Type-checks clean — the §6.2 "known-red showings drift" claim
      is stale.
- [x] ✅ **1.4 Type-check is clean.** Full `tsc --noEmit -p .` on the portal returns **0 errors**
      (the only failures were stale `.next/` cache files referencing the deleted `debug-mw` route,
      purged in Phase 0). The `NewBrokerForm.tsx` / `BrokersTable.tsx` errors in the checked-in
      `ts_errors.txt` no longer reproduce — already fixed upstream; `ts_errors.txt` is a stale
      dump (delete in Phase 4.1).
- [x] 🟡 **1.5 Portal is green; the shared CI job is still blocked by *other* workspaces.**
      **Portal now passes all its gates:** lint (0 errors — see below), type-check (0 errors),
      unit tests (58 passing across api + core-sdk). **Lint fix applied** (per user decision —
      "downgrade + fix trivials"): in `apps/portal/eslint.config.mjs`, downgraded
      `@typescript-eslint/no-explicit-any` and `react-hooks/set-state-in-effect` to `warn` (both
      fire only on the codebase's intentional patterns — ~99 deliberate `as any` casts and the
      standard prop→state-sync / debounced-load idioms); and properly fixed the 8
      `react/no-unescaped-entities`, the 1 `no-empty-object-type` (textarea.tsx), and a dead
      `eslint-disable` directive in ListingForm.tsx. **Still red in the shared `portal-ci.yml`
      `quality` job (root `pnpm lint`/`type-check`), but OUTSIDE the portal audit scope:**
      (a) `@Gezalink/core-sdk` has **no `eslint.config.mjs`** so its `eslint src/` lint script
      hard-errors; (b) `apps/public-web` has **85 lint errors** (same preset: 41 `any`, 26
      unescaped-entities, 8 `set-state-in-effect`, 8 `no-html-link-for-pages`, 2 misc). These need
      a separate decision — see the note at the end of Phase 1.

**Phase 1 CI extension — public-web + core-sdk (done, per user decision "extend the fix to both"):**
- ✅ **core-sdk**: added `packages/core-sdk/eslint.config.mjs` (base JS + typescript-eslint
  recommended — it's a framework-agnostic lib, no Next preset; `no-explicit-any` → warn to match
  portal policy). Fixed the one real error (dead `currentYear` var in `validators/listing-input.ts`).
  Now lints clean (0 errors, 16 `any` warnings).
- ✅ **public-web**: downgraded `no-explicit-any` + `set-state-in-effect` to warn in
  `apps/public-web/eslint.config.mjs` (same intentional patterns). Fixed the genuinely-real ones:
  2× `<a href>` internal links → `next/link` `<Link>` (broker + owner listing wizards — the bare
  `<a>` also dropped the i18n locale prefix, so this fixes a latent nav bug); a dead
  `@ts-ignore`/`@ts-expect-error` JSX comment in `invoice-download.tsx` (removed — it suppressed
  nothing, TS2578); a `react-hooks/purity` false-positive on `Date.now()` in a `server-only`
  component (scoped disable with reason); and all 26 `no-unescaped-entities` (→ `&apos;`/`&quot;`).
  Now lints clean (0 errors).

**CI gate status (verified locally, exactly as `portal-ci.yml`'s `quality` job runs them):**
- ✅ `pnpm lint` — 5/5 workspaces, exit 0 (all warnings, 0 errors)
- ✅ `pnpm type-check` — 6/6, exit 0
- ✅ `pnpm test` — 58 passing (50 api + 8 core-sdk)
- ✅ `pnpm build` — 4/4 tasks, exit 0 (both apps "Compiled successfully"). **Fixed a pre-existing
  build blocker:** public-web's `src/app/sitemap.ts` ran a DB query during static prerender, so any
  build without a reachable DB (CI's placeholder env, exactly) failed with `DatabaseNotReachable`.
  Wrapped the listing query in try/catch (serves the static base sitemap if the DB is unreachable)
  and added `export const revalidate = 3600` (ISR) so listing URLs stay fresh without a redeploy.
- 🟡 `migrations` job (`migrate deploy` on fresh Postgres 16) — the only CI gate not verifiable
  here (local Docker needs group/sudo access that isn't available). Runs in CI itself; see 1.2.

**Net: all four `quality`-job gates (lint / type-check / test / build) pass locally with CI's exact
placeholder env.** The `migrations` job is unverified locally but its inputs (`prisma validate`,
consistent migration lineage) are green.

_Also removed the now-superseded stale artifacts during this phase (Phase 4.1 overlap): `ts_errors.txt`,
`dev.log` (git-removed + gitignored); `cookies.txt` and root `proxy.ts` already handled in Phase 0._

## Phase 2 — Settings feature rebuild

Built as a **role-aware hub** per user direction: Settings' main job is to surface each role's
*operational* settings (commission % for super_admin, payout bank/wallet for subcity_admin, …)
plus account basics for everyone. Type-check + lint clean.

- [x] ✅ **2.1 Information architecture — decided & built.** `/dashboard/settings` is now a
      **role-aware hub** (`settings/page.tsx`) that renders cards for (a) **Account** (all roles) and
      (b) the operational settings the caller's role owns. Operational settings keep living in their
      existing RBAC-protected routes and are *linked* from the hub (not relocated) — chosen over
      moving `system-config/*` because relocating would churn `proxy.ts` RBAC prefixes for no real
      gain. Hub entries: Account (all), Lead Routing & Payout (subcity_admin → existing
      `settings/profile`), Platform & Financial Config / Commission / Payment Accounts (super_admin →
      existing routes).
- [x] ✅ **2.2 Sidebar visibility fixed.** `Sidebar.tsx` "Settings" now shows to all five portal
      roles, since every role has a real landing (the hub).
- [x] ✅ **2.3 Dead-end redirect fixed.** `settings/page.tsx` is a real hub (no more blind redirect
      to `/profile`). `settings/profile/page.tsx` now sends non-subcity roles back to
      `/dashboard/settings` (the hub) instead of dumping them at `/dashboard` with no explanation.
- [x] 🟡 **2.4 Account settings — built (all 5 roles).** New `packages/api/src/account.ts` (exported
      from the barrel): `getMyAccount`, `updateMyProfile` (name + Ethiopian-validated phone, audit-
      logged, P2002 unique-conflict handling), `updateMyNotificationPrefs` (allow-listed keys merged
      into `notification_prefs`), `changeMyPassword` (gated by `requireRecentReauth()` → Supabase
      `updateUser`, closes the sudo window after). UI: `settings/account/page.tsx` +
      `components/settings/AccountSettings.tsx` — Profile card, Notifications card (master switch +
      the 4 `PushCategory` toggles the push layer honors), Security card (password change via the
      existing `PasswordReentryDialog` reauth flow). **Correction to the original audit:** the portal's
      "2FA" is **email-OTP at login, not TOTP** — there is nothing to enroll, so no QR/backup-code UI
      was built; the Security card shows an accurate "Email OTP · On" status instead.
      **Deferred (optional, not built):** "active sessions / sign-out-everywhere" surfacing of the 12h
      idle policy; moving the theme toggle into Settings (left header-only).
- [x] ✅ **2.5 SubCity operational settings hardened.** Removed the dead `RoutingCard` function in
      `ProfileSettings.tsx`; mapped `assertCanManageProfile`'s throw through a typed `ForbiddenError`
      → `appError('FORBIDDEN', …)` in all four subcity-profile actions (was masked as `INTERNAL`);
      fixed the `{error as any}` render in `settings/profile/page.tsx` (now `errorMessage(error)`).
      **Still open:** manual check that the account-number `onFocus`/`onBlur` masking in
      `ProfileSettings.tsx` doesn't leave the unmasked value in the DOM between focus events.
- [x] ✅ **2.6 Platform settings surfaced from the hub** (linked, not relocated — see 2.1).
      **Still open:** sanity-check `getCurrentSystemConfig()`'s auto-create-default-row against the
      Prisma schema defaults for `anti_leakage_threshold_etb` / `company_commission_percentage` /
      `boost_cap_per_subcity` (a misconfigured prod DB silently serves defaults instead of failing).
- [ ] ⬜ **2.7 Test the redirect chain + encryption round-trip.** Not done. Add a test (or manual QA)
      per role hitting `/dashboard/settings` (the exact bug class 2.3 was), and a unit test that the
      bank-details encryption round-trips + fails closed when `DATABASE_ENCRYPTION_KEY` is unset (0.1).
      Best done once a Postgres test harness exists (`TO_BE_IMPLEMENTED.md` §6.1).

## Phase 3 — Architectural contradictions (resolve once Phase 0–1 stable)

- [x] ✅ **3.1 R2 vs Supabase — reconciled (not actually a contradiction).** Investigated: the R2
      code is a **dormant, env-gated dual-write hedge**, not an active second store — `isR2Enabled()`
      returns false unless all four `R2_*` vars are set, so every R2 path (inline mirror in
      `storage/mirror.ts` + the `mirror-to-r2` cron) is a no-op by default. It exists to make a future
      cutover cheap, which directly supports the ADR's own "Revisit triggers." The real gap was that
      the ADR never documented this plumbing. **Fixed:** added a "Dormant R2 dual-write hedge" section
      to `docs/adr/0001-media-storage-supabase-vs-r2.md` explaining what's dormant, the independent
      `NEXT_PUBLIC_MEDIA_CDN_BASE` read path, and the delete-it alternative if the team decides the
      hedge isn't worth carrying. Kept the code (deleting deliberate, zero-cost-when-disabled
      migration insurance would be the wrong default).
- [x] ✅ **3.2 FOMO-window hardcode fixed.** `transactions.ts` deal-close no longer hardcodes 7 days —
      it reads `SystemConfiguration.fomo_duration_days` (default 5) via `getCurrentSystemConfig()`
      (`expiresAt = now + config.fomo_duration_days`), so ops can tune the close-out window without a
      deploy. tsc clean (only the pre-existing unrelated `cache-revalidation.ts` error remains).
- [ ] 🟡 **3.3 Cron plan requirement — confirmed *required*, account plan is an ops check.** Confirmed
      `vercel.json` unambiguously needs Vercel **Pro**: it has multiple sub-daily schedules
      (`contact-attempt-expiry` + `mirror-to-r2` `*/5`; `showing-reminder` + `sla-breach` +
      `notifications` `*/15`; three hourly) and Hobby is daily-only + caps at 2 crons total. **Cannot
      verify from here** whether the production Vercel project is actually on Pro — needs someone with
      Vercel dashboard access to confirm the plan + that `CRON_SECRET` is set.
- [x] ✅ **3.4 Cron snapshot updated.** `TO_BE_IMPLEMENTED.md` top-of-file snapshot now lists all 11
      scheduled jobs (was 7, missing `contact-attempt-expiry`, `showing-reminder`, `mirror-to-r2`,
      `media-reconcile`); §5.1's "all 7" note corrected to point at the authoritative snapshot.

## Phase 4 — Repo hygiene (any time, no dependencies, do last so it doesn't churn diffs mid-fix)

- [x] ✅ **4.1 Dev artifacts no longer tracked.** `dev.log` + `ts_errors.txt` git-removed and added
      to `.gitignore` (done in Phase 1); `tsconfig.tsbuildinfo` confirmed **not tracked** (already
      covered by the `*.tsbuildinfo` ignore). `cookies.txt` handled in Phase 0.
- [x] ✅ **4.2 Empty leftover dirs removed.** Deleted `src/components/layout/` +
      `src/components/settings/` (empty stubs; git doesn't track empty dirs so they weren't in the
      repo anyway — removed locally to stop implying components belong under `src/`). **Kept
      `src/lib/empty-module.ts`** — verified it IS referenced: `next.config.ts` aliases it as the
      browser stub for `pg` / `pg-native` / `@prisma/client` / `@Gezalink/database`. Removing it
      would break the client bundle.
- [x] ✅ **4.3 Dead dependencies removed.** Confirmed zero usages of `bullmq` / `ioredis` anywhere
      in `apps/` or `packages/`; removed both plus the now-orphaned `@types/ioredis` from
      `apps/portal/package.json`, and regenerated `pnpm-lock.yaml`.
- [x] ✅ **4.4 `shadcn` moved to `devDependencies`** — it's the CLI codegen tool, not a runtime lib.

---

## Out of scope here (tracked in `TO_BE_IMPLEMENTED.md` instead)

Anti-leak broker scoring (§5.3), Telegram/WhatsApp dispatch (§2.1), DB-bound integration tests
(§6.1), secrets/rate-limit/CSP hardening (§7.2), production seed runbook (§7.3) — these are
already logged there with more implementation context and shouldn't be duplicated.
