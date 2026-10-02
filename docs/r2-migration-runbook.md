# Cloudflare R2 migration — runbook

Living checklist for moving listing media from Supabase Storage to Cloudflare R2.
Update as phases complete.

> **Superseded in part by Phase 4 of the REST-API migration (2026-09-29).** This
> runbook's own phases 0–4 are done; its phase 5 ("remove Supabase writes") and most
> of phase 6 were completed by `docs/api/migration-to-rest-api.md` §7. Read
> [`docs/api/phase-4-findings.md`](./api/phase-4-findings.md) for what changed —
> most importantly that **documents now live in a second, private bucket**, which
> this runbook provisioned (`gezalink-docs`) and nothing had yet used. The
> per-phase notes below are kept as the historical record of how the media side got
> here; where they disagree with the findings, the findings are current.

Related files:
- `packages/api/src/storage.ts` — the public/private bucket router (`bucketForKey`)
- `packages/api/src/storage/r2.ts` — the two-bucket S3 client
- `packages/api/src/media-url.ts` — shared URL resolver (bare key → CDN or Supabase)
- `packages/api/src/__tests__/media-url.test.ts` — resolver tests
- `packages/api/src/__tests__/storage-routing.test.ts` — which prefixes are public
- `scripts/reconcile-media-to-r2.ts` — bucket-driven reconcile (replaces `bulk-copy-media-to-r2.ts`)
- `apps/portal/next.config.ts` — auto-adds CDN host to remotePatterns + CSP
  (`apps/public-web/next.config.ts` in earlier revisions of this file no longer
  exists — that app was merged into the portal)
- `marketplace-app/db/2026-07-18-normalize-listing-media-keys.sql` — one-time backfill

## Environment variables

Same env var name across the four apps (with the framework's prefix):

| App              | Var                             |
|------------------|---------------------------------|
| apps/portal      | `NEXT_PUBLIC_MEDIA_CDN_BASE`    |
| apps/api         | (server-side only — reads `R2_*`) |
| marketplace-app  | `EXPO_PUBLIC_MEDIA_CDN_BASE`    |
| partner-app      | `EXPO_PUBLIC_MEDIA_CDN_BASE`    |

(`apps/public-web` was merged into `apps/portal`; it is no longer a separate app.)

Leave unset in an environment to keep *reading* from Supabase Storage. **Writes no
longer have that fallback** — since Phase 4, `R2_ENDPOINT`/`R2_MEDIA_BUCKET`/
`R2_ACCESS_KEY_ID`/`R2_SECRET_ACCESS_KEY` are required and an upload with them
missing throws rather than silently writing to Supabase.

**`R2_DOCS_BUCKET` is separate and is not optional for documents.** The media bucket
is attached to a public CDN domain, so ownership proofs, identity documents, signed
agreements and deal paperwork must not go in it. Unset ⇒ document writes fail closed.
See `docs/api/phase-4-findings.md` §1.

## Phase 0 — code + data normalization (DONE)

- [x] Shared `resolveMediaUrl` helper wired into portal, public-web, marketplace-app, partner-app.
- [x] `listing_media.storage_url` + `watermarked_url` backfilled to bare object keys on the shared Supabase project (5 rows converted; 97 Unsplash seeds left as absolute URLs).
- [x] `next.config.ts` in public-web auto-adds the CDN host when the env var is set.

## Phase 1 — provisioning (in progress)

Dev CDN domain: **`cdn.dangts.et`** (temporary; using the dangts.et zone until the gezalink.com / kiraylink.com domain is registered).

**Cloudflare dashboard steps:**

1. **R2 → Overview → Create bucket** × 2:
   - `gezalink-media` — public reads (via custom domain), location `WEUR`.
   - `gezalink-docs` — private, presigned URLs only. **Not migrated in Phase 2** (docs stay on Supabase until Phase 6).
2. **R2 → `gezalink-media` → Settings → Custom Domains → Connect Domain**: `cdn.dangts.et`. Requires the `dangts.et` zone to be on Cloudflare DNS; Cloudflare auto-issues the cert. Do NOT enable the public `r2.dev` endpoint.
3. **Rules → Cache Rules** (on the `dangts.et` zone):
   - Match `Hostname eq "cdn.dangts.et" and URI Path starts_with "/listings/"` → *Eligible for cache*, Edge TTL 30d, Browser TTL 7d.
   - Match `Hostname eq "cdn.dangts.et" and URI Path starts_with "/submissions/"` → *Bypass cache*.
4. **R2 → Manage R2 API Tokens → Create API Token**:
   - Token 1: bucket `gezalink-media`, permissions *Object Read & Write*. Store as `R2_MEDIA_ACCESS_KEY_ID` + `R2_MEDIA_SECRET_ACCESS_KEY`.
   - Token 2: bucket `gezalink-docs`, same permissions. Store as `R2_DOCS_*`.
   - Note the S3 endpoint from the token dialog: `https://<account_id>.r2.cloudflarestorage.com`.

**Smoke test:**

```bash
# Upload a test object with the S3 CLI (using the R2 media token):
AWS_ACCESS_KEY_ID=<R2_MEDIA_ACCESS_KEY_ID> \
AWS_SECRET_ACCESS_KEY=<R2_MEDIA_SECRET_ACCESS_KEY> \
aws s3 cp README.md s3://gezalink-media/smoke-test.txt \
  --endpoint-url https://<account_id>.r2.cloudflarestorage.com

# Confirm it's served over the custom domain:
curl -I https://cdn.dangts.et/smoke-test.txt
# Expect: HTTP/2 200

# Clean up:
AWS_ACCESS_KEY_ID=<…> AWS_SECRET_ACCESS_KEY=<…> \
aws s3 rm s3://gezalink-media/smoke-test.txt \
  --endpoint-url https://<account_id>.r2.cloudflarestorage.com
```

## Phase 2 — write path (dual-write) — IN PROGRESS

**Done:**
- [x] `packages/api/src/storage/r2.ts` — S3 client + `putR2Object`, `removeR2Objects`, `r2ObjectExists`, `listR2Objects`, `presignR2Put`, `presignR2Get`, `isR2Enabled()`.
- [x] `packages/api/src/storage/mirror.ts` — `putDualWrite`, `mirrorSupabaseObjectToR2` (idempotent via HEAD), `deleteR2Mirror`. All no-op when R2 config is absent.
- [x] Portal admin uploads (`packages/api/src/media.ts`) — dual-write on upload, mirror deletes on delete. Also fixed a legacy bug: `watermarked_url` now stores the bare key (matches the post-2026-07-18 canonical format) rather than a full Supabase URL.
- [x] Public-web guest submit (`apps/public-web/src/app/[locale]/submit/actions.ts`) — mirrors the client-uploaded photos to R2 after the DB commit.
- [x] Tail cron for mobile uploads (`packages/api/src/cron/mirror-to-r2.ts` + `apps/portal/src/app/api/cron/mirror-to-r2/route.ts`) — sweeps `ListingMedia` rows created in the last 24h and mirrors any missing keys.
- [x] `.env.example` in portal + public-web updated with R2 server-side credential placeholders.
- [x] `pnpm --filter @Gezalink/portal type-check` and `--filter @Gezalink/public-web type-check` pass. `@Gezalink/api` test suite (50 tests) passes.

**Still TODO for Phase 2:**
- [ ] Wire up `packages/api/src/verifications.ts` (line 95, 287) and `packages/api/src/transactions.ts` (line 247) uploads via `putDualWrite`. These are private docs — Phase 6 candidates, but no reason not to mirror them now.
- [x] Mobile **photos** dual-write on upload: after the Supabase upload, the app calls the `mirror-listing-media` Edge Function (key-based Supabase→R2 copy, auth-gated, `listings/|submissions/` prefixes only). See `marketplace-app/src/services/supabase/media-upload.ts` (`mirrorToR2`) and `partner-app/src/services/storage.ts`. Closes the gap where mobile photos landed in Supabase only and 404'd on the R2 CDN. Gated on `EXPO_PUBLIC_MEDIA_CDN_BASE` (no-op in Supabase-only envs). Mobile **video** was already direct-to-R2 via `presign-video-upload`.
- [x] **This client hop is now BEST-EFFORT, not blocking (2026-08-06).** It previously `throw`w on failure and hard-failed the user's save ("photo uploaded but couldn't be published to the CDN"). Root cause: `mirror-listing-media` imported the full `@aws-sdk/client-s3` + `supabase-js`; under a burst (several photos, each retried with a rapid backoff stampede) the heavy module graph blew the edge worker's boot budget and the **platform** returned `503 WORKER_LIMIT` before the function ran — the retry stampede made it worse. Two fixes: (1) rewrote the Edge Function to a tiny dependency surface — `aws4fetch` (~5KB SigV4 signer) for the R2 PUT + a plain `fetch` to `/auth/v1/user` for the caller check, `Deno.serve`, no aws-sdk/supabase-js (deployed v3); (2) the client now makes 2 gentle attempts and, on failure, does **not** throw — the photo is already durable in Supabase and the DB row is still created, so the `mirror-to-r2` cron re-mirrors it within 5 min. A durably-stored photo must never report "upload failed".
- [x] `/api/cron/mirror-to-r2` is scheduled on Vercel Cron every 5 min (`apps/portal/vercel.json`) — this is the durable backstop for the best-effort client hop above. Sweeps `ListingMedia` image rows from the last 24h and mirrors any key missing from R2 (idempotent via HEAD).
- [ ] Confirm `R2_ENDPOINT` etc. are set in Vercel (Preview first, then Production) before enabling the cron.
- [x] Set the four `R2_*` vars as **Supabase Edge Function secrets** (for `presign-video-upload`, the mobile video-upload signer). Done on the shared project 2026-08-02 via the Management API. See the "How to enable dual-write" note above — this is a separate store from Vercel env.
- [x] **Mobile profile avatars (2026-08-07)** — `presign-video-upload` gained a `presign_avatar` action: any authenticated user presigns a PUT under `avatars/{auth.uid()}/`, key minted server-side. Both mobile apps upload direct-to-R2, no dual-write/mirror step (avatars never touched Supabase Storage in a way worth mirroring — straight cutover, same as video). `marketplace-app/src/services/supabase/media-upload.ts` (`uploadAvatarPhoto`, `resolveAvatarUrl` now via `resolveMediaUrl`) and `partner-app/src/services/storage.ts` (`uploadProcessedImage('broker-avatars', …)`). The `profiles.avatar_url` column + `get_my_avatar_url`/`update_my_avatar`/`update_partner_profile` RPCs are storage-agnostic (plain text key), unchanged. Pre-existing avatars uploaded before this cutover remain in the Supabase `media` bucket and will 404 through the CDN — no backfill script; affected users just re-upload.

**How to enable dual-write in an environment:**
Set all four server-side env vars (`R2_ENDPOINT`, `R2_MEDIA_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`). Missing any = no-op, so partial config is safe. `isR2Enabled()` gates everything.

**⚠️ These four vars must ALSO be set as Supabase Edge Function secrets** — not just
in Vercel. The `presign-video-upload` function (mobile owner/broker video upload)
signs R2 PUT URLs from its own secret store, which is **separate** from the Vercel
env. If they're missing there, the function throws "R2 is not configured" and returns
`500 internal_error`; both mobile apps surface this as "Couldn't reach the upload
service." Vercel env vars do NOT propagate to Edge Functions.

Set them via CLI:

```bash
set -a && source apps/portal/.env && set +a
supabase secrets set --project-ref <ref> \
  R2_ENDPOINT="$R2_ENDPOINT" \
  R2_MEDIA_BUCKET="$R2_MEDIA_BUCKET" \
  R2_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" \
  R2_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
```

…or via the Management API (`POST https://api.supabase.com/v1/projects/<ref>/secrets`
with a `[{name,value},…]` body and a `Bearer <personal-access-token>` header), or in
the dashboard under **Project Settings → Edge Functions → Secrets**. Verify names with
`supabase secrets list`. Secrets take effect on the function's next cold start — no
redeploy needed.

### Video poster thumbnails (convention — no DB row)

Mobile video uploads now generate a poster on the uploader's device
(`expo-video-thumbnails`) and store it as a **sibling of the video, under the
`listings/` prefix** (which the client SDK is allowed to write to; the raw
`videos/` object is uploaded by the presign flow and has no Supabase INSERT
policy). Key convention: `videos/{id}/{base}.mp4` → `listings/{id}/{base}.jpg`.
The gallery derives the poster URL from the video URL by the same swap. There is
**no `listing_media` row** for a poster.

Implications:
- The poster is uploaded to Supabase then mirrored to R2. Its **R2 copy is
  authoritative** (that's what the CDN serves). Its Supabase copy is disposable —
  `media-reconcile` (Supabase-only) may reap it as an orphan after the grace
  window; that's fine, R2 keeps serving.
- **A future R2-side reconcile (Phase 5) must treat `listings/**.jpg` whose base
  name matches a `videos/**` object as referenced**, or it will delete posters.
- Deleting a video does not currently clean up its poster (minor R2 leak).

## Phase 3 — bulk copy legacy objects — DONE (2026-07-18)

Script: `scripts/bulk-copy-media-to-r2.ts`. Iterates `public.listing_media`,
HEADs each key on R2, downloads missing ones from Supabase via Storage REST,
uploads to R2. Idempotent; safe to re-run at any time.

```bash
# Dry-run (no writes):
set -a && source apps/portal/.env && set +a
./node_modules/.pnpm/node_modules/.bin/tsx scripts/bulk-copy-media-to-r2.ts

# Execute:
./node_modules/.pnpm/node_modules/.bin/tsx scripts/bulk-copy-media-to-r2.ts --apply
./node_modules/.pnpm/node_modules/.bin/tsx scripts/bulk-copy-media-to-r2.ts --apply --concurrency 8
```

**Result on 2026-07-18 shared project:**
- 109 `listing_media` rows scanned.
- 97 skipped (Unsplash seed URLs — pass through as absolute URLs, not migrating).
- 12 bare keys copied to R2 (1.78 MB total).
- Second run: 12/12 already present, 0 mirrored. ✅ Parity confirmed.

The script is designed to co-exist with the Phase 2 dual-write cron — new
uploads land in R2 in real time (server-side) or within 5 minutes (mobile,
via the `mirror-to-r2` cron), and this bulk script catches everything from
before dual-write was enabled.

## Phase 4 — read flip — IN PROGRESS (dev done, prod pending)

**Done:**
- [x] `NEXT_PUBLIC_MEDIA_CDN_BASE` / `EXPO_PUBLIC_MEDIA_CDN_BASE` set to `https://cdn.dangts.et` in all four apps' local `.env` (`apps/portal`, `apps/public-web`, `marketplace-app`, `partner-app`). Local dev now reads media through R2/CDN, not Supabase.
- [x] Verified the CDN serves real migrated objects correctly:
  ```bash
  curl -sI https://cdn.dangts.et/listings/74d71049-3497-4f74-a296-10cce44dc3e0/1783357158784-81fwk1.webp
  # HTTP/2 200, content-type: image/webp, cf-cache-status: MISS → HIT on 2nd request
  ```
- [x] `pnpm --filter @Gezalink/portal type-check` clean after env changes.

**Still TODO before production cutover:**
- [ ] Manual QA pass in local dev: portal listing gallery/dashboard, public-web listing detail + saved + leads pages, marketplace-app + partner-app listing screens. Confirm images render (not just that the URL 200s — check the actual `<Image>`/`next/image` component renders).
- [ ] Set `NEXT_PUBLIC_MEDIA_CDN_BASE` + the four `R2_*` vars in the **Preview** deployment target (Vercel) for portal and public-web. Click through the same pages there.
- [ ] Roll to **Production** env vars. Supabase stays whitelisted in `next.config.ts` `remotePatterns` + CSP as a fallback — do not remove until Phase 6.
- [ ] EAS build profiles for marketplace-app / partner-app: add `EXPO_PUBLIC_MEDIA_CDN_BASE` to the relevant `eas.json` build profile (or OTA-push via `expo publish`/EAS Update if using a channel that doesn't require a full rebuild).
- [ ] Monitor error rate / 404s on `/_next/image` and mobile image-load failures for ~48h after each environment flip before calling Phase 4 done.

## Phase 5 — remove Supabase writes — DONE (2026-09-29)

Completed as part of `docs/api/migration-to-rest-api.md` §7. See
[`phase-4-findings.md`](./api/phase-4-findings.md).

- [x] Dual-write branch deleted — `putDualWrite` and `deleteR2Mirror` are gone. Every
      server-side write goes to R2 through `putStorageObject()`, every delete through
      `deleteStorageObjects()`. The gate greps for the old helpers and fails if either
      is called again.
- [x] `packages/api/src/cron/media-reconcile.ts` rewritten against R2 (`ListObjectsV2`
      + `DeleteObjects`), across **both** buckets. Three corrections came with it, and
      the first is the one this runbook predicted:
      - **video posters are protected.** This file's own "Video poster thumbnails"
        note warned that an R2-side reconcile "must treat `listings/**.jpg` whose base
        name matches a `videos/**` object as referenced, or it will delete posters."
        Poster keys are now derived from the video rows and skipped, counted as
        `postersProtected`;
      - videos are in scope for the broken-reference pass (they were excluded while
        this swept Supabase, which would have meant a broken video row was never
        reported);
      - the orphan sweep defers a day rather than racing a write inside the grace
        window, and reports the deferral instead of looking like "no orphans".
- [x] `mirrorSupabaseObjectToR2` + `cron/mirror-to-r2.ts` **retained on purpose** —
      the catch-up sweep for `marketplace-app`/`partner-app` installs that have not
      taken the Phase 8 forced update and still upload to Supabase through the client
      SDK. Retire in Phase 6 below.
- [ ] `scripts/setup-storage-bucket.ts` still creates the Supabase bucket. Harmless
      (it is idempotent and nothing writes there now) but dead; remove it with the
      teardown.

## Phase 6 — Supabase teardown (30–60 days later) — TODO

- [x] ~~Migrate `gezalink-docs` contents~~ — there was nothing to migrate. The Phase 0
      inventory shows the live bucket held 35 objects under `listings/`, `seed/` and
      `avatars/` only — **not one document**. Two of the buckets the code named
      (`ownership-docs`, `verifications`) never existed, so those upload flows had
      never worked. Findings §3.
- [x] Signed-URL callers rewritten to R2 SigV4 (`presignStorageGet`, which returns
      `null` for a public key so a CDN object is never needlessly signed).
- [ ] **Create the `gezalink-docs` bucket.** The only step blocking a fully closed
      Phase 4 gate: the current R2 token is scoped to `gezalink-media`, so this needs
      the Cloudflare dashboard. Private, **no custom domain**, no `r2.dev` endpoint;
      then set `R2_DOCS_BUCKET`. Until then document writes fail closed — nothing is
      exposed. Findings §5.
- [ ] Set the Supabase `media` bucket to read-only for the deprecation window.
- [ ] Remove the Supabase host from `next.config.ts` `remotePatterns` + CSP `img-src`
      — **together with** `media-url.ts`'s Supabase branch and
      `storage/mirror.ts`/`cron/mirror-to-r2.ts`. Those are one decision: removing the
      host while the resolver can still produce a Supabase URL leaves a fallback that
      `/_next/image` refuses. Findings §4.
- [ ] Delete the Supabase bucket.

## Rollback

Every phase before Phase 5 is reversible by unsetting `NEXT_PUBLIC_MEDIA_CDN_BASE` — all readers fall back to Supabase Storage because `storage_url` rows hold bare keys. Keep dual-write on for at least a full week of production traffic before removing it.

## Changing the CDN domain later

Because the DB stores bare keys, swapping the CDN domain is:
1. Attach the new custom domain to `gezalink-media` in Cloudflare.
2. Update `NEXT_PUBLIC_MEDIA_CDN_BASE` env var + redeploy.
3. Leave the old domain attached for a soft-deprecation window (external links, WhatsApp shares, cached SEO images will 404 otherwise).
