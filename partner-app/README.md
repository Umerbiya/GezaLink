# GezaLink Partner — final release (sunset)

> **Retired (v2 plan S1.2, decision D3).** Version 1.2.0 is the last release: it shows one screen,
> "GezaLink Partner has moved", with a link to the main GezaLink app. Brokers sign in there with the
> same account. Release and removal steps: `docs/nov_30/partner_sunset.md`. This directory is deleted
> once that build is live in the stores.

---

# GezaLink Partner — Broker Mobile App

A dedicated, standalone Expo app for **brokers only** (distinct from the tenant-facing
`marketplace-app`). Brokers manage listings, deals, commissions, showings, and — for
Premium brokers — their showing schedule. Built to `pr-broker.md`.

## Stack

Expo SDK 57 · Expo Router (file routes under `src/app`) · React Native 0.86 ·
NativeWind 4 (light-red / coral brand) · Supabase (phone + password auth). Same backend
as the web monorepo; separate mobile codebase. npm-managed, outside the pnpm workspace.

```bash
npm install
npm start          # Expo dev server
npm run ios | android | web
npx tsc --noEmit   # type-check
npx expo lint
```

Requires `.env` with the variables in `.env.example` (the API base URL and the media CDN base). The app talks to `apps/api` only; there is no Supabase configuration.

## Architecture

- **Auth & gating** — `src/providers/auth-provider.tsx` resolves the central
  `get_broker_context` RPC. `src/app/_layout.tsx` `NavigationGate` routes by state:
  onboarding → login/apply → forced password change → **application-status** (pending/
  rejected/none) or the **tab app** (approved brokers).
- **Tier-aware tabs** — `src/app/(tabs)/_layout.tsx`. Standard/Verified see 4 tabs; the
  **Schedule** tab is fully absent for non-Premium (`href: null`).
- **Services** (`src/services/*`) are thin wrappers over SECURITY-DEFINER RPCs, each gated
  to the calling broker via `auth.uid()`. All return `Result<T>`.
- **Theme** — `src/theme/tokens.ts` + `theme-provider.tsx` (light/dark via NativeWind
  `vars()`), light-red primary `#F0555C`.

## Screens ↔ spec

| pr-broker | Route |
|---|---|
| Part 1 Onboarding | `onboarding.tsx` |
| Part 2 Login | `(auth)/login.tsx`, `(auth)/forgot-password.tsx` |
| Part 3 Apply | `apply/{index,professional,documents,success}.tsx` |
| Part 4 App status | `application-status.tsx` |
| Part 5 Password change | `change-password.tsx` |
| Part 6 Dashboard | `(tabs)/index.tsx` |
| Part 7 Listings | `(tabs)/listings.tsx`, `listing/new.tsx`, `listing/[id].tsx` |
| Part 8 Deals | `(tabs)/deals.tsx`, `deal/[id].tsx`, `close-deal/[leadId].tsx` |
| Part 9 Schedule | `(tabs)/schedule.tsx`, `schedule/[date].tsx` |
| Part 10 Showing exec | `showing/[id].tsx` |
| Part 11 Profile | `(tabs)/profile.tsx` |
| Part 12 Notifications | `notifications.tsx` |

## Backend

All broker RPCs live in `db/2026-07-09-partner-broker-backend.sql` (idempotent,
`SECURITY DEFINER`, gated per broker). Apply with:

```bash
# from packages/database
pnpm exec prisma db execute --file ../../partner-app/db/2026-07-09-partner-broker-backend.sql
```

The `broker_applications` extended columns are mirrored in the Prisma schema.

### Backend prerequisites (ops)
- **Broker accounts** are created by a SubCity Admin on the web dashboard on approval
  (phone + temp password + `user_metadata.must_change_password = true`). There is **no
  self-registration** in the app.
- Supabase **Phone auth with password** must be enabled; the Apply flow and password
  reset use **phone OTP** (SMS provider required — see the marketplace `send-sms-hook`).
- A Storage bucket named `media` must exist for listing photos / application documents.
