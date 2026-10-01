/**
 * Reconcile Supabase Storage against Cloudflare R2 — migration plan §4.1's gate.
 *
 *   # Dry run (default): report only, write nothing.
 *   set -a && source apps/portal/.env && set +a
 *   npx tsx scripts/reconcile-media-to-r2.ts
 *
 *   # Copy whatever is missing.
 *   npx tsx scripts/reconcile-media-to-r2.ts --apply
 *
 * Idempotent, safe to re-run, and exits non-zero when anything is still missing —
 * so it doubles as the check `infra/scripts/verify-phase4.sh` calls.
 *
 * ---------------------------------------------------------------------------
 * Why not `rclone`, and why not the existing bulk script
 * ---------------------------------------------------------------------------
 * §4.1 suggests `rclone copy` + `rclone check`. That is the right tool for a large
 * bucket, and the wrong one here: the live bucket holds **35 objects / 5,292,954
 * bytes** (`infra/postgres/extracted/storage-objects.tsv`), so the transfer is
 * trivial and the interesting part is the *reconciliation*, which rclone would
 * make a second, unversioned configuration step. Requiring an `rclone.conf` with
 * both remotes to verify a phase gate is a worse trade than 200 lines of script
 * that runs from the env vars already in `.env`.
 *
 * `scripts/bulk-copy-media-to-r2.ts` already exists and is **not** sufficient,
 * which is the finding that prompted this file. It iterates
 * `public.listing_media` and copies the keys it finds there. Anything in the
 * bucket that no `listing_media` row points at is invisible to it — and measured
 * against the live bucket, that was **4 objects**: two `avatars/` (referenced by
 * `profiles.avatar_url`, a different table) and two `listings/` keys under a
 * listing whose rows had been replaced. The runbook records "12/12 already
 * present, 0 mirrored. ✅ Parity confirmed", which was true of `listing_media` and
 * not of the bucket.
 *
 * So this script enumerates the **bucket**, not a table. The lesson generalises:
 * a storage reconcile driven by application rows can only ever prove the rows are
 * satisfied, never that the store is empty of anything else.
 *
 * ---------------------------------------------------------------------------
 * What it checks
 * ---------------------------------------------------------------------------
 *  1. every object in Supabase `media` exists in R2 **with the same byte size**
 *     (a same-name/different-size object is a silently truncated copy, which a
 *     name-only check reports as success);
 *  2. the totals match the committed Phase 0 inventory, so a drift between "what
 *     Phase 0 measured" and "what is there now" is visible rather than assumed;
 *  3. nothing is reported as copied that was not actually re-HEADed afterwards.
 *
 * Private documents are **not** in scope: the inventory shows the live bucket
 * contains only `listings/`, `seed/` and `avatars/` — not one document — so there
 * is nothing to move into the private bucket. See `packages/api/src/storage.ts`.
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..');
const INVENTORY = resolve(repoRoot, 'infra/postgres/extracted/storage-objects.tsv');

const APPLY = process.argv.includes('--apply');
const SUPABASE_BUCKET = 'media';

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`error: ${name} is not set. Run: set -a && source apps/portal/.env && set +a`);
    process.exit(2);
  }
  return value;
}

// ── Supabase side, over plain HTTP ──────────────────────────────────────────
//
// Deliberately NOT `@supabase/supabase-js`. `createClient()` constructs a
// RealtimeClient eagerly, and on Node < 22 that throws before any storage call
// happens:
//
//   Error: Node.js 20 detected without native WebSocket support.
//
// This script runs from a phase gate, so it must not require a specific Node
// major or an extra `ws` dependency to list two buckets. The Storage REST API is
// three endpoints and a bearer token.

const SUPABASE_URL = required('NEXT_PUBLIC_SUPABASE_URL').replace(/\/+$/, '');
const SERVICE_KEY = required('SUPABASE_SERVICE_ROLE_KEY');

const storageHeaders = {
  Authorization: `Bearer ${SERVICE_KEY}`,
  apikey: SERVICE_KEY,
};

interface SupabaseListEntry {
  name: string;
  id: string | null;
  metadata: { size?: number } | null;
}

/**
 * Every object in the bucket, recursively, with its size.
 *
 * Supabase's list endpoint is **one directory at a time** — it returns files plus
 * "folder" entries (which have a null `id`) and does not recurse. A flat list of
 * `''` therefore reports three folders and zero files for this bucket, which is
 * exactly how a reconcile can report "nothing missing" while having looked at
 * nothing. So this walks.
 */
async function listSupabaseObjects(): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const queue: string[] = [''];

  while (queue.length > 0) {
    const prefix = queue.pop()!;
    let offset = 0;
    for (;;) {
      const res = await fetch(`${SUPABASE_URL}/storage/v1/object/list/${SUPABASE_BUCKET}`, {
        method: 'POST',
        headers: { ...storageHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prefix,
          limit: 1000,
          offset,
          sortBy: { column: 'name', order: 'asc' },
        }),
      });
      if (!res.ok) {
        throw new Error(`Supabase list('${prefix}') failed: ${res.status} ${await res.text()}`);
      }
      const page = (await res.json()) as SupabaseListEntry[];

      for (const entry of page) {
        const full = prefix ? `${prefix}/${entry.name}` : entry.name;
        // A folder placeholder has a null id and no metadata.
        if (entry.id === null) {
          queue.push(full);
        } else {
          out.set(full, entry.metadata?.size ?? 0);
        }
      }

      if (page.length < 1000) break;
      offset += 1000;
    }
  }

  return out;
}

// ── R2 side ─────────────────────────────────────────────────────────────────

const r2 = new S3Client({
  region: 'auto',
  endpoint: required('R2_ENDPOINT'),
  credentials: {
    accessKeyId: required('R2_ACCESS_KEY_ID'),
    secretAccessKey: required('R2_SECRET_ACCESS_KEY'),
  },
  forcePathStyle: true,
});
const R2_BUCKET = required('R2_MEDIA_BUCKET');

async function listR2(): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  let cursor: string | undefined;
  do {
    const res = await r2.send(
      new ListObjectsV2Command({ Bucket: R2_BUCKET, ContinuationToken: cursor, MaxKeys: 1000 }),
    );
    for (const o of res.Contents ?? []) {
      if (o.Key) out.set(o.Key, o.Size ?? 0);
    }
    cursor = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (cursor);
  return out;
}

async function copyOne(key: string): Promise<number> {
  const res = await fetch(
    `${SUPABASE_URL}/storage/v1/object/${SUPABASE_BUCKET}/${key.split('/').map(encodeURIComponent).join('/')}`,
    { headers: storageHeaders },
  );
  if (!res.ok) throw new Error(`download failed: ${res.status} ${await res.text()}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  await r2.send(
    new PutObjectCommand({
      Bucket: R2_BUCKET,
      Key: key,
      Body: bytes,
      ContentType: res.headers.get('content-type') || 'application/octet-stream',
    }),
  );
  return bytes.length;
}

// ── The committed Phase 0 inventory ─────────────────────────────────────────

function readInventory(): Map<string, number> {
  const out = new Map<string, number>();
  for (const line of readFileSync(INVENTORY, 'utf8').trim().split('\n')) {
    const f = line.split('\t');
    if (f.length >= 3) out.set(f[1], Number(f[2]));
  }
  return out;
}

// ── Main ────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log(`[reconcile] ${APPLY ? 'APPLY' : 'DRY RUN'} — supabase:${SUPABASE_BUCKET} → r2:${R2_BUCKET}`);

  const [supaObjects, r2Objects, inventory] = await Promise.all([
    listSupabaseObjects(),
    listR2(),
    Promise.resolve(readInventory()),
  ]);

  const supaBytes = [...supaObjects.values()].reduce((a, b) => a + b, 0);
  const invBytes = [...inventory.values()].reduce((a, b) => a + b, 0);

  console.log(`[reconcile] supabase: ${supaObjects.size} objects, ${supaBytes} bytes`);
  console.log(`[reconcile] r2:       ${r2Objects.size} objects`);
  console.log(`[reconcile] phase-0 inventory: ${inventory.size} objects, ${invBytes} bytes`);

  // Drift against the committed measurement. Not a failure — objects are added
  // and removed in the normal course — but it must be *visible*, because the
  // gate's numbers came from that file and a silent divergence makes them
  // meaningless.
  const addedSincePhase0 = [...supaObjects.keys()].filter((k) => !inventory.has(k));
  const goneSincePhase0 = [...inventory.keys()].filter((k) => !supaObjects.has(k));
  if (addedSincePhase0.length > 0 || goneSincePhase0.length > 0) {
    console.log(
      `[reconcile] drift vs phase-0: +${addedSincePhase0.length} added, -${goneSincePhase0.length} removed`,
    );
    for (const k of addedSincePhase0.slice(0, 10)) console.log(`              + ${k}`);
    for (const k of goneSincePhase0.slice(0, 10)) console.log(`              - ${k}`);
  }

  const missing = [...supaObjects.keys()].filter((k) => !r2Objects.has(k));
  // Same key, different size: a truncated or interrupted copy. A name-only check
  // calls this success, which is the failure mode worth catching.
  const mismatched = [...supaObjects.entries()].filter(
    ([k, size]) => r2Objects.has(k) && size > 0 && r2Objects.get(k) !== size,
  );

  console.log(`[reconcile] missing on r2:  ${missing.length}`);
  console.log(`[reconcile] size mismatch:  ${mismatched.length}`);

  if (!APPLY) {
    for (const k of missing) console.log(`   would copy  ${k} (${supaObjects.get(k)} bytes)`);
    for (const [k, size] of mismatched) {
      console.log(`   would recopy ${k} (supabase ${size} → r2 ${r2Objects.get(k)})`);
    }
    if (missing.length === 0 && mismatched.length === 0) {
      console.log('[reconcile] ✅ R2 holds every Supabase object at the same size.');
      process.exit(0);
    }
    console.log('[reconcile] re-run with --apply to copy.');
    process.exit(1);
  }

  let copied = 0;
  let failed = 0;
  for (const key of [...missing, ...mismatched.map(([k]) => k)]) {
    try {
      const bytes = await copyOne(key);
      copied++;
      console.log(`   copied ${key} (${bytes} bytes)`);
    } catch (err) {
      failed++;
      console.error(`   FAILED ${key}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Re-list rather than trusting the writes. `copied` counts PUTs that did not
  // throw; this counts objects that are actually there — the only number worth
  // reporting as the gate.
  const after = await listR2();
  const stillMissing = [...supaObjects.keys()].filter((k) => !after.has(k));
  const stillMismatched = [...supaObjects.entries()].filter(
    ([k, size]) => after.has(k) && size > 0 && after.get(k) !== size,
  );

  console.log(`[reconcile] copied ${copied}, failed ${failed}`);
  console.log(`[reconcile] after: r2 holds ${after.size} objects`);

  if (stillMissing.length === 0 && stillMismatched.length === 0) {
    console.log('[reconcile] ✅ verified — every Supabase object is in R2 at the same size.');
    process.exit(0);
  }
  for (const k of stillMissing) console.error(`   STILL MISSING ${k}`);
  for (const [k, size] of stillMismatched) {
    console.error(`   STILL MISMATCHED ${k} (supabase ${size} → r2 ${after.get(k)})`);
  }
  process.exit(1);
}

main().catch((err) => {
  console.error('[reconcile] fatal:', err);
  process.exit(2);
});
