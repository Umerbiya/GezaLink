# Phase 12 findings — remove Supabase from the code (§15.1)

**Status:** §15.1 done **in code**. **Not done:** the real cutover (§14.2), deleting
the Supabase *project* (Day 30), §15.2 (port RPCs to Prisma), most of §15.3.
**Run:** 2026-10-04, branch `workflow-rewrite`. Gate: `infra/scripts/verify-phase12.sh`.

## 0. Order of events, and one thing that went wrong first

Phase 11 shipped cutover *tooling*; the cutover itself still needs a VPS, DNS and
app-store access. The removal was nonetheless requested up front, then reordered by
the owner to: R2 parity first, removal after.

**R2 parity was NOT clean.** `scripts/reconcile-media-to-r2.ts` (dry run, read-only)
found Supabase 35 objects / 5,292,954 bytes vs R2 **20** objects: 20 missing
(14 listing photos over 5 listings, 2 avatars, rest `listings/`), 0 size mismatches.
After approval, `--apply` copied 20, failed 0; a second dry run reports 0 missing,
0 mismatched (R2 now 40 objects — 5 R2-only objects were left alone). Removing the
Supabase fallback before this would have broken those 20 images in production.

Read-only production checks (Supabase MCP): 0 rows in `listing_media` /
`profiles.avatar_url` hold a `supabase.co` URL (114 / 107 / 1 bare keys); the
`media` bucket has 35 objects, none created in the last 7 days.

## 1. What was removed

- `packages/api/src/supabase-admin.ts`, `storage/mirror.ts`, `cron/mirror-to-r2.ts`,
  the portal `/api/cron/mirror-to-r2` route, the `mirror-to-r2` job in
  `apps/api` (lock id 2007 retired, not reused — registry now 12 jobs; the
  `COLLIDING_LOCK_IDS` note went with it) and its scheduler entry.
- `@supabase/ssr` and `@supabase/supabase-js` from `packages/api` and `apps/portal`
  (lockfile refreshed); the mobile apps already had none.
- `supabase/` (four Edge Functions — no live caller remained).
- The Supabase branch of `resolveMediaUrl`, the Supabase `remotePatterns` and CSP
  hosts in `next.config.ts` (one decision, removed together), the Supabase host in
  `lib/image-opt.ts`, the `SUPABASE_SERVICE_ROLE_KEY` sudo-cookie fallback,
  `seed-accounts.ts`, `scripts/setup-storage-bucket.ts` (+ `setup:storage`), and the
  Supabase env vars in `turbo.json` and `portal-ci.yml`.
- `CLAUDE.md` updated; `verify-phase4.sh` now asserts `mirror.ts` is gone.

## 2. A real bug found on the way: private documents linked to the public bucket

`IdentityVerificationQueue.tsx` and `VerificationDetailView.tsx` built
`…/storage/v1/object/public/media/<key>` links for identity and deal documents.
Those keys live in the **private** R2 bucket, so with Supabase gone the "View" links
would have 404'd. New `resolveStorageHref()` in `storage.ts` (CDN URL for public keys,
expiring presigned URL for private ones, never a CDN URL for a private key) is used by
`getIdentityVerifications` (`document_href`) and `getVerificationDetail`
(`documents[].href`). Not exercised against real R2 — unit/type checks only.

## 3. Deliberately kept

- `apps/api/src/routes/v1/auth-migrate.ts`, `SUPABASE_JWT_SECRET`, both apps'
  `lib/session-migration.ts` and `EXPO_PUBLIC_SUPABASE_URL`: legacy-session
  migration for installs that have not taken the forced update. Remove after adoption.
- `legal.tsx` ("engages Supabase") in both apps — privacy-policy wording is a
  product/legal decision. `fetchSupabaseListings` naming in marketplace-app — cosmetic.
- `packages/database/prisma/supabase_only.sql` — orphaned by the `seed.ts` message
  change; not deleted, check before removing.

## 4. Verification

- `pnpm --filter @Gezalink/api test` 3405 passed; `api-server` 261 passed;
  `scheduler` 4 passed. `apps/portal` `tsc --noEmit` clean after fixing one
  `string | null` in `MediaUploader.tsx`. Portal `next build` compiled (see run log).
- `pnpm --filter @Gezalink/portal lint`: 4 errors, all `react-hooks/*` in
  `components/marketplace/*` files this phase did not touch.
- `verify-phase12.sh` passes. `verify-phase4.sh` needs the R2 env sourced to run.

## 5. Still open

1. The real cutover and rollback drill (Phase 11 §3).
2. Day-30: delete the Supabase project after a restorable copy of its final dump exists.
3. §15.2 RPC → Prisma ports; §15.3 `direct_owner` enum, `db/` reconciliation, repo-root cleanup.
4. Decide on `supabase_only.sql`, legal copy, and the legacy session migration's end date.
