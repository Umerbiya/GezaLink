# Photos → R2 migration — Phase A handoff

**Date:** 2026-08-06 · **Branch:** `portal-audit-fixes` · **Commit:** `4562ac9`

Phase A moves the photo **write path** off Supabase Storage and onto Cloudflare R2
(presigned direct upload), matching how video already works. Reads still fall back to
Supabase during the transition — the read cutover and cleanup are Phase B (Step 3).

---

## (a) What changed

### Edge function — `supabase/functions/presign-video-upload/index.ts`
- Added **`presign_photo`** action (Option B). Contract:
  - Request: `POST { action:'presign_photo', listing_id?, content_type? }`, `Authorization: Bearer <user JWT>`.
  - Authorization: if `listing_id` is present, caller must satisfy `owner_id = caller OR local_broker_id = caller` on that (non-deleted) listing. If `listing_id` is absent (partner brokers upload photos **before** the listing exists), caller must have `profiles.role = 'local_broker'` — so arbitrary users can't write into the `listings/` prefix.
  - Object key is **minted server-side**: `listings/{listing_id}/{uuid}.{ext}` or `listings/{uuid}.{ext}`. Client never chooses the key.
  - Response: `{ upload_url, object_key }`.
- **Deployed as v3, ACTIVE, `verify_jwt: true`.** Smoke-tested: `401` on a bogus JWT, no `503`.

### Mobile — marketplace owner (`marketplace-app/src/services/supabase/media-upload.ts`)
- `uploadListingPhoto` now: presign (`presign_photo` + `listing_id`) → PUT the compressed WEBP straight to R2 via `expo-file-system` upload task → attach the bare key via the existing `owner_add_listing_media` RPC (unchanged).
- Removed the Supabase `storage.upload` + best-effort `mirrorToR2` hop (and the now-unused `captureError` import). Client WEBP compression (`expo-image-manipulator`) unchanged.
- **Out of scope, untouched:** `uploadAvatarPhoto` still writes to Supabase (`avatars/`).

### Mobile — partner/broker (`partner-app/src/services/storage.ts`)
- `uploadProcessedImage(base64, folder)` now routes on folder:
  - `folder === 'listings'` → `uploadListingPhotoToR2()`: presign (`presign_photo`, no `listing_id`) → write WEBP to a temp cache file → PUT to R2 → return the key. Keys are later attached by `upsert_broker_listing` (unchanged).
  - **any other folder** (e.g. `broker-applications/*`) → unchanged Supabase path. These are broker documents, explicitly out of scope.
- Removed `mirrorToR2`. WEBP+watermark compression (`processImage` / watermark-stamper) unchanged.

### Server — portal admin (`packages/api/src/media.ts`)
- `uploadProcessedMedia`: `putDualWrite(...)` → **`putR2Object(...)`** (R2-only). Hard-errors if `!isR2Enabled()` so a photo is never silently lost. The `@cf-wasm/photon` WEBP+watermark step in `apps/portal/src/app/api/listings/[id]/media/route.ts` is untouched.
- Delete path (`deleteMedia`) left as-is (still removes from Supabase + R2 mirror) — correct during transition.

### Verification
- Type-checks green: marketplace `tsc` exit 0; partner clean except the pre-existing `video-validation.test.ts` node-types noise; `packages/api` clean except the pre-existing unrelated `cache-revalidation.ts` error.

---

## (b) Deferred to Step 3 (Phase B — cutover, separate session)

Do these only after Phase A is verified in production:

1. **Backfill** the existing Supabase photo objects into R2. Enumerable from `listing_media`: **111 image rows, all bare keys (0 legacy full URLs), 104 with a bare `watermarked_url`** (2 video rows already R2). Backfill = run `mirrorSupabaseObjectToR2(key)` over all-time image rows (both `storage_url` and `watermarked_url`); verify by HEAD-ing each key in R2. Trivial volume.
2. **Retire** `supabase/functions/mirror-listing-media` and the `mirror-to-r2` cron (`packages/api/src/cron/mirror-to-r2.ts`, scheduled `*/5 * * * *` in `apps/portal/vercel.json`) — nothing writes to Supabase for photos anymore, so there's nothing to mirror.
3. **Fix `packages/api/src/cron/media-reconcile.ts`** ⚠️ — it currently treats **Supabase as source of truth**: it flags any `listing_media` image row whose *Supabase* object is missing as "broken media" (fires `reportAlert`) and reaps Supabase-side orphans. Once photos are R2-only, every new photo has no Supabase object and this cron will **false-alarm on all of them**. Must be repointed at R2 (or neutralized) in the cutover.
4. **Remove the Supabase read fallbacks** (kept intentionally in Phase A so dev + not-yet-backfilled objects still resolve):
   - `marketplace-app/.../listings-repo.ts` `resolveMediaUrl` (Supabase `getPublicUrl` branch)
   - `partner-app/.../storage.ts` `publicUrl` (Supabase `getPublicUrl` branch)
   - `packages/api/src/media-url.ts` `resolveMediaUrl` (Supabase public-path branch)
   - `apps/portal/components/listings/MediaUploader.tsx:29` — hardcoded `${NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/media/...` preview URL → switch to CDN.

---

## (c) Dead-code files flagged for a future hygiene pass

Both have **zero callers** anywhere in `apps/` or `packages/` (there is no `apps/public-web`; the public site lives in `apps/portal/[locale]/(public)`). They are leftovers from a removed public-web app and were **not** touched this phase:

- `packages/api/src/public/submit-media.ts` (`uploadPublicSubmissionFile`)
- `packages/api/src/public/owner-media.ts` (`generateOwnerListingMediaUploadUrl`, `createOwnerListingMedia`)

Candidates for deletion in a separate cleanup (not part of the R2 migration).

---

## ⚠️ Deploy ordering
The `presign_photo` action is **already deployed (v3)**, so the committed client/server
changes are safe to ship. If the edge function is ever rolled back, mobile + portal photo
uploads will fail with "Could not start the photo upload" — keep the edge function at ≥ v3.
