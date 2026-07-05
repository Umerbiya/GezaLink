#!/usr/bin/env tsx
/**
 * scripts/setup-storage-bucket.ts
 *
 * Provisions the Supabase Storage `media` bucket that listing image uploads
 * depend on. Without it, `createSignedUploadUrl` / `upload` fail with a 404
 * ("The related resource does not exist"), which the upload route surfaces to
 * the UI as a generic "An unexpected error occurred" per file.
 *
 * The image pipeline stores only processed assets, so the bucket is locked to
 * `image/webp` with a 5MB ceiling and public read (watermarked images are meant
 * to be served directly). Safe to run repeatedly — it creates the bucket if
 * missing and otherwise reconciles its settings.
 *
 * Uses the Supabase Storage REST API directly (no JS client) to avoid the
 * Node.js WebSocket/realtime initialisation error.
 *
 * Usage (from repo root):
 *   export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh" && nvm use 20
 *   cd apps/portal && set -a && source .env && set +a
 *   npx tsx ../../scripts/setup-storage-bucket.ts
 */

// ── Config ─────────────────────────────────────────────────────────────────

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error('\n❌  Missing required env vars.');
  console.error('    NEXT_PUBLIC_SUPABASE_URL =', SUPABASE_URL ? '✓' : '✗ MISSING');
  console.error('    SUPABASE_SERVICE_ROLE_KEY =', SERVICE_ROLE_KEY ? '✓' : '✗ MISSING');
  process.exit(1);
}

const STORAGE_URL = `${SUPABASE_URL}/storage/v1`;
const HEADERS = {
  'Content-Type': 'application/json',
  Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
  apikey: SERVICE_ROLE_KEY,
};

const BUCKET = {
  id: 'media',
  name: 'media',
  public: true,
  file_size_limit: 5 * 1024 * 1024, // 5MB — matches the upload route's cap
  allowed_mime_types: ['image/webp'], // pipeline output is always WebP
};

// ── Main ───────────────────────────────────────────────────────────────────

async function main() {
  // Does the bucket already exist?
  const getRes = await fetch(`${STORAGE_URL}/bucket/${BUCKET.id}`, { headers: HEADERS });

  if (getRes.ok) {
    // Reconcile settings so an existing bucket ends up with the expected config.
    const updateRes = await fetch(`${STORAGE_URL}/bucket/${BUCKET.id}`, {
      method: 'PUT',
      headers: HEADERS,
      body: JSON.stringify({
        public: BUCKET.public,
        file_size_limit: BUCKET.file_size_limit,
        allowed_mime_types: BUCKET.allowed_mime_types,
      }),
    });
    if (!updateRes.ok) {
      console.error(`\n❌  Failed to update "${BUCKET.id}" bucket:`, updateRes.status, await updateRes.text());
      process.exit(1);
    }
    console.log(`✓  "${BUCKET.id}" bucket already existed — settings reconciled.`);
    return;
  }

  if (getRes.status !== 400 && getRes.status !== 404) {
    console.error(`\n❌  Unexpected response probing "${BUCKET.id}" bucket:`, getRes.status, await getRes.text());
    process.exit(1);
  }

  // Create it.
  const createRes = await fetch(`${STORAGE_URL}/bucket`, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify(BUCKET),
  });
  if (!createRes.ok) {
    console.error(`\n❌  Failed to create "${BUCKET.id}" bucket:`, createRes.status, await createRes.text());
    process.exit(1);
  }
  console.log(`✓  Created public "${BUCKET.id}" bucket (image/webp, 5MB limit).`);
}

main().catch((err) => {
  console.error('\n❌  Bucket setup failed:', err);
  process.exit(1);
});
