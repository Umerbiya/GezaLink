# Cloudflare R2 migration — runbook

Living checklist for moving listing media from Supabase Storage to Cloudflare R2.
Update as phases complete.

Related files:
- `packages/api/src/media-url.ts` — shared URL resolver (bare key → CDN or Supabase)
- `packages/api/src/__tests__/media-url.test.ts` — resolver tests
- `apps/public-web/next.config.ts` — auto-adds CDN host to remotePatterns + CSP
- `marketplace-app/db/2026-07-18-normalize-listing-media-keys.sql` — one-time backfill

## Environment variables

Same env var name across the four apps (with the framework's prefix):

| App              | Var                             |
|------------------|---------------------------------|
| apps/portal      | `NEXT_PUBLIC_MEDIA_CDN_BASE`    |
| apps/public-web  | `NEXT_PUBLIC_MEDIA_CDN_BASE`    |
| marketplace-app  | `EXPO_PUBLIC_MEDIA_CDN_BASE`    |
| partner-app      | `EXPO_PUBLIC_MEDIA_CDN_BASE`    |

Leave unset in an environment to keep reading from Supabase Storage.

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
- [ ] Mobile clients still upload straight to Supabase via the client SDK. The tail cron mirrors them within 5 min. If we want synchronous dual-write for mobile, we need a portal route that mints a presigned PUT URL (`presignR2Put`) and a mobile change to PUT to both destinations. Recommendation: defer to Phase 4/5 — the cron is good enough for dual-write confidence-building.
- [ ] Schedule the `/api/cron/mirror-to-r2` route on Vercel Cron (every 5 min) once R2 env vars are set on the deployment target.
- [ ] Confirm `R2_ENDPOINT` etc. are set in Vercel (Preview first, then Production) before enabling the cron.

**How to enable dual-write in an environment:**
Set all four server-side env vars (`R2_ENDPOINT`, `R2_MEDIA_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`). Missing any = no-op, so partial config is safe. `isR2Enabled()` gates everything.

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

## Phase 5 — remove Supabase writes — TODO

- Delete the dual-write branch.
- Rewrite `packages/api/src/cron/media-reconcile.ts` against R2 (S3 `ListObjectsV2` + `DeleteObjects`).
- Update `scripts/setup-storage-bucket.ts` (or replace with `wrangler r2 bucket create`).

## Phase 6 — Supabase teardown (30–60 days later) — TODO

- Migrate `gezalink-docs` contents. Rewrite signed-URL callers to use R2 SigV4.
- Set Supabase `media` bucket to read-only for the deprecation window.
- Remove Supabase host from `next.config.ts` `remotePatterns` and CSP `img-src`.
- Delete the Supabase bucket.

## Rollback

Every phase before Phase 5 is reversible by unsetting `NEXT_PUBLIC_MEDIA_CDN_BASE` — all readers fall back to Supabase Storage because `storage_url` rows hold bare keys. Keep dual-write on for at least a full week of production traffic before removing it.

## Changing the CDN domain later

Because the DB stores bare keys, swapping the CDN domain is:
1. Attach the new custom domain to `gezalink-media` in Cloudflare.
2. Update `NEXT_PUBLIC_MEDIA_CDN_BASE` env var + redeploy.
3. Leave the old domain attached for a soft-deprecation window (external links, WhatsApp shares, cached SEO images will 404 otherwise).
