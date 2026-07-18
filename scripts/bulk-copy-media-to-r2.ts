#!/usr/bin/env tsx
/**
 * scripts/bulk-copy-media-to-r2.ts
 *
 * Phase 3 of the Supabase → Cloudflare R2 migration. Iterates every row in
 * `public.listing_media` and mirrors its storage object to R2 if not already
 * present. Idempotent: HEADs R2 first, skips already-mirrored keys. Legacy
 * full-URL rows (Unsplash seeds, historic Supabase URLs pre-normalization)
 * are skipped — those aren't migrating.
 *
 * Uses raw REST for Supabase (PostgREST + Storage v1) to avoid supabase-js
 * pulling in Realtime, which needs a WebSocket polyfill under Node 20.
 *
 * Usage (from repo root):
 *   set -a && source apps/portal/.env && set +a
 *   ./node_modules/.pnpm/node_modules/.bin/tsx scripts/bulk-copy-media-to-r2.ts             # dry-run
 *   ./node_modules/.pnpm/node_modules/.bin/tsx scripts/bulk-copy-media-to-r2.ts --apply     # execute
 *
 * Safe to re-run. When you see `mirrored=0 failed=0`, R2 is at parity.
 */

import {
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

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
  process.exit(1);
}

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const concIdx = args.indexOf('--concurrency');
const CONCURRENCY = concIdx >= 0 && args[concIdx + 1] ? Number(args[concIdx + 1]) : 4;
const SUPABASE_BUCKET = 'media';

const SUPABASE_HEADERS = {
  Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
  apikey: SERVICE_ROLE_KEY!,
};

// ── R2 client ─────────────────────────────────────────────────────────────

const r2 = new S3Client({
  region: 'auto',
  endpoint: R2_ENDPOINT,
  credentials: {
    accessKeyId: R2_ACCESS_KEY_ID!,
    secretAccessKey: R2_SECRET_ACCESS_KEY!,
  },
  forcePathStyle: true,
});

async function r2Has(key: string): Promise<boolean> {
  try {
    await r2.send(new HeadObjectCommand({ Bucket: R2_MEDIA_BUCKET!, Key: key }));
    return true;
  } catch (err: any) {
    if (err?.$metadata?.httpStatusCode === 404 || err?.name === 'NotFound') return false;
    throw err;
  }
}

// ── Supabase Storage REST download ────────────────────────────────────────

async function downloadFromSupabase(key: string): Promise<{ bytes: Buffer; contentType: string }> {
  const url = `${SUPABASE_URL}/storage/v1/object/${SUPABASE_BUCKET}/${encodeURI(key)}`;
  const res = await fetch(url, { headers: SUPABASE_HEADERS });
  if (!res.ok) {
    throw new Error(`supabase download ${res.status} ${res.statusText}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const contentType = res.headers.get('content-type') || 'application/octet-stream';
  return { bytes: buf, contentType };
}

async function copyOne(key: string): Promise<number> {
  const { bytes, contentType } = await downloadFromSupabase(key);
  await r2.send(
    new PutObjectCommand({
      Bucket: R2_MEDIA_BUCKET!,
      Key: key,
      Body: bytes,
      ContentType: contentType,
    }),
  );
  return bytes.length;
}

// ── PostgREST paged fetch of listing_media.storage_url ────────────────────

async function fetchAllKeys(): Promise<string[]> {
  const PAGE = 1000;
  const keys: string[] = [];
  let offset = 0;
  for (;;) {
    const url = `${SUPABASE_URL}/rest/v1/listing_media?select=storage_url&order=created_at.asc&limit=${PAGE}&offset=${offset}`;
    const res = await fetch(url, { headers: SUPABASE_HEADERS });
    if (!res.ok) throw new Error(`PostgREST ${res.status} ${res.statusText}: ${await res.text()}`);
    const rows = (await res.json()) as Array<{ storage_url: string | null }>;
    if (rows.length === 0) break;
    for (const r of rows) if (r.storage_url) keys.push(r.storage_url);
    if (rows.length < PAGE) break;
    offset += PAGE;
  }
  return keys;
}

interface Stat {
  mirrored: number;
  alreadyPresent: number;
  skippedNonKey: number;
  failed: number;
  bytesCopied: number;
}

async function processBatch(keys: string[], stat: Stat, showEach: boolean) {
  await Promise.all(
    keys.map(async (key) => {
      try {
        if (await r2Has(key)) {
          stat.alreadyPresent++;
          if (showEach) console.log(`  = ${key}`);
          return;
        }
        if (!APPLY) {
          stat.mirrored++;
          if (showEach) console.log(`  ~ ${key}  (dry-run, would copy)`);
          return;
        }
        const bytes = await copyOne(key);
        stat.mirrored++;
        stat.bytesCopied += bytes;
        console.log(`  + ${key}  (${(bytes / 1024).toFixed(1)} KB)`);
      } catch (err: any) {
        stat.failed++;
        console.error(`  ✗ ${key}  ${err.name ?? ''}: ${err.message ?? err}`);
      }
    }),
  );
}

// ── Main ──────────────────────────────────────────────────────────────────

async function main() {
  console.log(
    `Mode: ${APPLY ? 'APPLY (writing to R2)' : 'DRY-RUN (no writes)'}   Concurrency: ${CONCURRENCY}`,
  );
  console.log(`Supabase bucket: ${SUPABASE_BUCKET}   R2 bucket: ${R2_MEDIA_BUCKET}\n`);

  const allKeys = await fetchAllKeys();
  console.log(`Fetched ${allKeys.length} listing_media rows.\n`);

  const stat: Stat = { mirrored: 0, alreadyPresent: 0, skippedNonKey: 0, failed: 0, bytesCopied: 0 };
  const bareKeys: string[] = [];
  for (const k of allKeys) {
    if (/^https?:\/\//i.test(k)) stat.skippedNonKey++;
    else bareKeys.push(k);
  }
  console.log(
    `Skipping ${stat.skippedNonKey} full-URL rows (Unsplash seeds / legacy) — not migrating.`,
  );
  console.log(`Considering ${bareKeys.length} bare keys for copy.\n`);

  const uniqueKeys = Array.from(new Set(bareKeys));
  if (uniqueKeys.length < bareKeys.length) {
    console.log(`(deduped ${bareKeys.length - uniqueKeys.length} duplicates)\n`);
  }

  const showEach = uniqueKeys.length <= 50;
  const started = Date.now();
  for (let i = 0; i < uniqueKeys.length; i += CONCURRENCY) {
    const batch = uniqueKeys.slice(i, i + CONCURRENCY);
    await processBatch(batch, stat, showEach);
    if (!showEach && i > 0 && i % 200 === 0) {
      console.log(`  … ${i}/${uniqueKeys.length}`);
    }
  }

  const secs = ((Date.now() - started) / 1000).toFixed(1);
  console.log('\n── Summary ────────────────────────────────');
  console.log(`  mirrored (or would-mirror in dry-run): ${stat.mirrored}`);
  console.log(`  already present in R2:                 ${stat.alreadyPresent}`);
  console.log(`  skipped (full URLs, not migrating):    ${stat.skippedNonKey}`);
  console.log(`  failed:                                ${stat.failed}`);
  if (APPLY) console.log(`  bytes copied:                          ${(stat.bytesCopied / 1024 / 1024).toFixed(2)} MB`);
  console.log(`  elapsed:                               ${secs}s\n`);

  if (!APPLY) {
    console.log('Dry-run only. Re-run with --apply to actually copy.\n');
  } else if (stat.failed === 0 && stat.mirrored === 0) {
    console.log('✅ R2 is at parity with Supabase for every referenced listing_media row.\n');
  }

  process.exit(stat.failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
