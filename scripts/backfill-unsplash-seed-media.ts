#!/usr/bin/env tsx
/**
 * scripts/backfill-unsplash-seed-media.ts
 *
 * Production CSP (apps/portal/next.config.ts) deliberately allows images ONLY
 * from the Supabase CDN + the media CDN (cdn.dangts.et). `images.unsplash.com`
 * is added to `img-src` only in development. The seed script historically wrote
 * full Unsplash URLs into `listing_media.storage_url/.watermarked_url`, so every
 * seeded listing shows NO image in production (the browser blocks the request as
 * a CSP violation).
 *
 * This one-time backfill fixes that WITHOUT widening the CSP:
 *
 *   Step A — provision assets: for each canonical seed photo, download it from
 *            Unsplash (as webp) and upload it to R2 (the CDN read source) + the
 *            Supabase `media` bucket at a stable bare key `seed/<photo-id>.webp`.
 *            Idempotent (HEADs R2 first).
 *   Step B — rewrite rows: any `listing_media` row whose storage_url/watermarked_url
 *            is an Unsplash URL is repointed to its `seed/<photo-id>.webp` bare key.
 *            resolveMediaUrl() then serves it via NEXT_PUBLIC_MEDIA_CDN_BASE /
 *            Supabase — both CSP-allowed and optimizer-allowed — exactly like a
 *            real upload.
 *
 * After this runs, seeded listings render through the identical, production-locked
 * path as genuine uploads. Also run it once per environment after `pnpm db:seed`
 * now that seed-accounts.ts writes bare `seed/*.webp` keys (Step A uploads the
 * asset objects those keys point at; Step B is then a no-op).
 *
 * Display path: NEXT_PUBLIC_MEDIA_CDN_BASE (cdn.dangts.et) is the Cloudflare R2
 * custom domain for bucket R2_MEDIA_BUCKET. resolveMediaUrl() serves bare keys
 * from there, so the seed asset objects MUST land in R2 (source for the CDN). We
 * ALSO write them to the Supabase `media` bucket to match the app's dual-write
 * convention (Supabase = source of truth, R2 = read mirror).
 *
 * Uses raw REST (PostgREST + Storage v1) for Supabase + @aws-sdk/client-s3 for
 * R2 — mirrors scripts/bulk-copy-media-to-r2.ts, and avoids supabase-js pulling
 * in Realtime under Node 20.
 *
 * Usage (from repo root):
 *   set -a && source apps/portal/.env && set +a
 *   ./node_modules/.pnpm/node_modules/.bin/tsx scripts/backfill-unsplash-seed-media.ts          # dry-run
 *   ./node_modules/.pnpm/node_modules/.bin/tsx scripts/backfill-unsplash-seed-media.ts --apply  # execute
 *
 * Safe to re-run. Idempotent.
 */

import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

// ── Config ────────────────────────────────────────────────────────────────

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const R2_ENDPOINT = process.env.R2_ENDPOINT;
const R2_MEDIA_BUCKET = process.env.R2_MEDIA_BUCKET;
const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID;
const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY;

const missing: string[] = [];
if (!SUPABASE_URL) missing.push('NEXT_PUBLIC_SUPABASE_URL');
if (!SERVICE_ROLE_KEY) missing.push('SUPABASE_SERVICE_ROLE_KEY');
if (!R2_ENDPOINT) missing.push('R2_ENDPOINT');
if (!R2_MEDIA_BUCKET) missing.push('R2_MEDIA_BUCKET');
if (!R2_ACCESS_KEY_ID) missing.push('R2_ACCESS_KEY_ID');
if (!R2_SECRET_ACCESS_KEY) missing.push('R2_SECRET_ACCESS_KEY');
if (missing.length > 0) {
  console.error('❌  Missing env vars:', missing.join(', '));
  console.error('    Run:  set -a && source apps/portal/.env && set +a');
  process.exit(1);
}

const APPLY = process.argv.slice(2).includes('--apply');
const BUCKET = 'media';
const SEED_PREFIX = 'seed';

const HEADERS = {
  Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
  apikey: SERVICE_ROLE_KEY!,
};

const r2 = new S3Client({
  region: 'auto',
  endpoint: R2_ENDPOINT,
  credentials: { accessKeyId: R2_ACCESS_KEY_ID!, secretAccessKey: R2_SECRET_ACCESS_KEY! },
  forcePathStyle: true,
});

// Canonical seed photo IDs — kept in sync with PHOTOS in
// packages/database/prisma/seed-accounts.ts. Listing here (rather than only
// deriving from existing DB rows) lets the asset-provisioning step run even on a
// freshly seeded DB whose rows already carry bare `seed/*.webp` keys.
const CANONICAL_PHOTO_IDS = [
  'photo-1568605114967-8130f3a36994',
  'photo-1570129477492-45c003edd2be',
  'photo-1583608205776-bfd35f0d9f83',
  'photo-1522708323590-d24dbb6b0267',
  'photo-1493809842364-78817add7ffb',
  'photo-1502672260266-1c1ef2d93688',
  'photo-1512917774080-9991f1c4c750',
  'photo-1560448204-e02f11c3d0e2',
  'photo-1545324418-cc1a3fa10c00',
  'photo-1497366216548-37526070297c',
  'photo-1497366811353-6870744d04b2',
  'photo-1524758631624-e2822e304c36',
  'photo-1500382017468-9049fed747ef',
  'photo-1416879595882-3373a0480b5b',
  'photo-1470071459604-3b5ec3a7fe05',
];

function unsplashSrc(id: string): string {
  return `https://images.unsplash.com/${id}?auto=format&fit=crop&w=1200&q=70`;
}

function seedKey(id: string): string {
  return `${SEED_PREFIX}/${id}.webp`;
}

/** Extract the `photo-…` id from any images.unsplash.com URL, else null. */
function unsplashIdFromUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const u = new URL(value);
    if (u.hostname !== 'images.unsplash.com') return null;
    const id = u.pathname.replace(/^\/+/, '').split('/')[0];
    return id || null;
  } catch {
    return null;
  }
}

// ── Storage ──────────────────────────────────────────────────────────────
// R2 is the read source for the CDN (cdn.dangts.et), so presence is judged by
// R2. Uploads dual-write to R2 (mirror the CDN reads) + Supabase (source of
// truth), matching packages/api/src/storage/mirror.ts putDualWrite().

async function r2Has(key: string): Promise<boolean> {
  try {
    await r2.send(new HeadObjectCommand({ Bucket: R2_MEDIA_BUCKET!, Key: key }));
    return true;
  } catch (err: any) {
    if (err?.$metadata?.httpStatusCode === 404 || err?.name === 'NotFound') return false;
    throw err;
  }
}

/** Present-for-display check: R2 backs the CDN, so that's what matters. */
async function storageHas(key: string): Promise<boolean> {
  return r2Has(key);
}

async function putSupabase(key: string, bytes: Buffer, contentType: string): Promise<void> {
  const putUrl = `${SUPABASE_URL}/storage/v1/object/${BUCKET}/${encodeURI(key)}`;
  const up = await fetch(putUrl, {
    method: 'POST',
    headers: {
      ...HEADERS,
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'x-upsert': 'true',
    },
    body: bytes,
  });
  if (!up.ok) throw new Error(`supabase upload ${up.status} ${up.statusText}: ${await up.text()}`);
}

async function uploadSeedAsset(id: string): Promise<number> {
  const src = unsplashSrc(id);
  const dl = await fetch(src, { headers: { Accept: 'image/webp' } });
  if (!dl.ok) throw new Error(`unsplash download ${dl.status} ${dl.statusText}`);
  const contentType = dl.headers.get('content-type') || 'image/webp';
  const bytes = Buffer.from(await dl.arrayBuffer());
  const key = seedKey(id);

  // R2 first — it is the CDN read source and the presence check. Supabase second
  // for source-of-truth parity (best-effort; a failure there doesn't break display).
  await r2.send(
    new PutObjectCommand({
      Bucket: R2_MEDIA_BUCKET!,
      Key: key,
      Body: bytes,
      ContentType: contentType,
      CacheControl: 'public, max-age=31536000, immutable',
    }),
  );
  try {
    await putSupabase(key, bytes, contentType);
  } catch (err: any) {
    console.warn(`  ! supabase parity write failed for ${key}: ${err?.message ?? err} (R2 ok, display works)`);
  }
  return bytes.length;
}

// ── PostgREST rows ──────────────────────────────────────────────────────────

interface MediaRow {
  id: string;
  storage_url: string | null;
  watermarked_url: string | null;
}

async function fetchUnsplashRows(): Promise<MediaRow[]> {
  const PAGE = 1000;
  const rows: MediaRow[] = [];
  let offset = 0;
  const filter = 'or=(storage_url.ilike.*unsplash*,watermarked_url.ilike.*unsplash*)';
  for (;;) {
    const url =
      `${SUPABASE_URL}/rest/v1/listing_media` +
      `?select=id,storage_url,watermarked_url&${filter}` +
      `&order=created_at.asc&limit=${PAGE}&offset=${offset}`;
    const res = await fetch(url, { headers: HEADERS });
    if (!res.ok) throw new Error(`PostgREST ${res.status} ${res.statusText}: ${await res.text()}`);
    const page = (await res.json()) as MediaRow[];
    rows.push(...page);
    if (page.length < PAGE) break;
    offset += PAGE;
  }
  return rows;
}

async function patchRow(id: string, patch: Record<string, string>): Promise<void> {
  const url = `${SUPABASE_URL}/rest/v1/listing_media?id=eq.${id}`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { ...HEADERS, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`PostgREST PATCH ${res.status} ${res.statusText}: ${await res.text()}`);
}

// ── Main ────────────────────────────────────────────────────────────────────

async function main() {
  console.log(`Mode: ${APPLY ? 'APPLY (writing)' : 'DRY-RUN (no writes)'}\n`);

  // ── Discover which assets we need (canonical + anything present in the DB). ──
  const rows = await fetchUnsplashRows();
  console.log(`Found ${rows.length} listing_media rows still pointing at Unsplash.`);

  const neededIds = new Set<string>(CANONICAL_PHOTO_IDS);
  for (const r of rows) {
    const a = unsplashIdFromUrl(r.storage_url);
    const b = unsplashIdFromUrl(r.watermarked_url);
    if (a) neededIds.add(a);
    if (b) neededIds.add(b);
  }

  // ── Step A: provision seed asset objects. ──
  console.log(`\nStep A — provisioning ${neededIds.size} seed asset(s) → ${BUCKET}/${SEED_PREFIX}/…`);
  let uploaded = 0;
  let present = 0;
  let assetFailed = 0;
  let bytesUploaded = 0;
  for (const id of neededIds) {
    const key = seedKey(id);
    try {
      if (await storageHas(key)) {
        present++;
        console.log(`  = ${key}`);
        continue;
      }
      if (!APPLY) {
        uploaded++;
        console.log(`  ~ ${key}  (dry-run, would upload from ${unsplashSrc(id)})`);
        continue;
      }
      const n = await uploadSeedAsset(id);
      uploaded++;
      bytesUploaded += n;
      console.log(`  + ${key}  (${(n / 1024).toFixed(1)} KB)`);
    } catch (err: any) {
      assetFailed++;
      console.error(`  ✗ ${key}  ${err?.message ?? err}`);
    }
  }

  // ── Step B: rewrite rows from Unsplash URL → bare seed key. ──
  console.log(`\nStep B — rewriting ${rows.length} row(s) → bare seed keys`);
  let rewritten = 0;
  let rowFailed = 0;
  for (const r of rows) {
    const patch: Record<string, string> = {};
    const sId = unsplashIdFromUrl(r.storage_url);
    const wId = unsplashIdFromUrl(r.watermarked_url);
    if (sId) patch.storage_url = seedKey(sId);
    if (wId) patch.watermarked_url = seedKey(wId);
    if (Object.keys(patch).length === 0) continue;

    // Never rewrite a row to an asset key we failed to upload / that is absent.
    const targets = Object.values(patch);
    const allPresent = APPLY
      ? (await Promise.all(targets.map(storageHas))).every(Boolean)
      : true;
    if (APPLY && !allPresent) {
      rowFailed++;
      console.error(`  ✗ ${r.id}  target asset missing, skipping (${targets.join(', ')})`);
      continue;
    }

    try {
      if (APPLY) await patchRow(r.id, patch);
      rewritten++;
      if (rows.length <= 120) {
        console.log(`  ${APPLY ? '+' : '~'} ${r.id}  ${JSON.stringify(patch)}`);
      }
    } catch (err: any) {
      rowFailed++;
      console.error(`  ✗ ${r.id}  ${err?.message ?? err}`);
    }
  }

  // ── Summary ──
  console.log('\n── Summary ────────────────────────────────');
  console.log(`  assets uploaded (or would):   ${uploaded}`);
  console.log(`  assets already present:       ${present}`);
  console.log(`  assets failed:                ${assetFailed}`);
  console.log(`  rows rewritten (or would):    ${rewritten}`);
  console.log(`  rows failed:                  ${rowFailed}`);
  if (APPLY) console.log(`  bytes uploaded:               ${(bytesUploaded / 1024 / 1024).toFixed(2)} MB`);
  console.log('');

  if (!APPLY) {
    console.log('Dry-run only. Re-run with --apply to upload assets and rewrite rows.\n');
  } else if (assetFailed === 0 && rowFailed === 0) {
    console.log('✅ Seed media migrated off Unsplash. Every seeded listing now renders via the CSP-locked CDN path.\n');
  }

  process.exit(assetFailed > 0 || rowFailed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
