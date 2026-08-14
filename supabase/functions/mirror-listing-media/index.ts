// Mirrors a just-uploaded listing image from Supabase Storage → Cloudflare R2.
//
// Why this exists: mobile clients upload photos straight to the Supabase
// `media` bucket (client SDK), but the portal and both apps READ media through
// the R2 CDN. Without a copy in R2 the CDN 404s and the image renders as a
// placeholder — and Cloudflare caches that 404. Video avoids this by uploading
// direct-to-R2 (presign-video-upload); this function gives images the same
// end-state by copying the object into R2 right after upload, so it's present
// in R2 before anyone views the listing.
//
// Key-based (not media_id-based) on purpose: partner-app uploads image keys
// before any listing_media row exists, so there's nothing to look up. Security
// is not a concern here because both stores are public-read for `listings/*` —
// this only copies an already-public object to the same key in the other store.
// We still require a signed-in caller, restrict to known key prefixes, and only
// copy objects that actually exist in Supabase.
//
// DESIGN NOTE — kept intentionally lightweight. An earlier version imported the
// full `@aws-sdk/client-s3` + `supabase-js`. Under a burst of uploads (several
// photos, each retried) those heavy module graphs blew the edge worker's
// boot/memory budget and the PLATFORM returned 503 (WORKER_LIMIT) before this
// code ever ran — so the client saw "couldn't publish to the CDN" even though
// the photo was safely in Supabase. This version has a tiny dependency surface:
// `aws4fetch` (~5KB SigV4 signer) for the R2 PUT and a plain fetch to the auth
// endpoint for the caller check. No aws-sdk, no supabase-js. It is not the sole
// guarantee that R2 is populated — the daily media-reconcile cron re-mirrors any
// object this misses (see packages/api/src/cron/media-reconcile.ts).
//
// Deploy:  supabase functions deploy mirror-listing-media
import { AwsClient } from 'https://esm.sh/aws4fetch@1.0.20';

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
// listings/ + submissions/ = photos; videos/ = video poster thumbnails (the
// video itself goes direct-to-R2, but its on-device poster is mirrored here).
const ALLOWED_PREFIX = /^(listings|submissions|videos)\//;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'method_not_allowed' }, 405);
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return jsonResponse({ error: 'unauthorized' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'server_misconfigured' }, 500);
  }

  // Require a valid signed-in caller (owner or broker). Validate the JWT against
  // GoTrue directly — the same check supabase-js's getUser() does — so we don't
  // pull in the whole SDK just to authenticate one request. We don't gate on
  // which listing the key belongs to — see the file header for why that's safe.
  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { Authorization: authHeader, apikey: anonKey || serviceRoleKey },
  });
  if (!userRes.ok) {
    return jsonResponse({ error: 'unauthorized' }, 401);
  }

  let body: { key?: string };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'invalid_json' }, 400);
  }

  const key = body.key?.trim();
  if (!key || /^https?:\/\//i.test(key) || key.includes('..') || !ALLOWED_PREFIX.test(key)) {
    return jsonResponse({ error: 'invalid_key' }, 400);
  }

  const endpoint = Deno.env.get('R2_ENDPOINT');
  const bucket = Deno.env.get('R2_MEDIA_BUCKET');
  const accessKeyId = Deno.env.get('R2_ACCESS_KEY_ID');
  const secretAccessKey = Deno.env.get('R2_SECRET_ACCESS_KEY');
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    return jsonResponse({ error: 'server_misconfigured' }, 500);
  }

  // Path-style URL (bucket in the path) — matches the Node r2.ts client's
  // forcePathStyle and is the most resilient addressing for R2. Object keys here
  // are machine-generated (timestamps, uuids, short random + extension) and
  // never contain characters that need escaping.
  const objectUrl = `${endpoint.replace(/\/+$/, '')}/${bucket}/${key}`;
  const aws = new AwsClient({ accessKeyId, secretAccessKey, region: 'auto', service: 's3' });

  try {
    // Idempotent: if it's already in R2, we're done.
    const head = await aws.fetch(objectUrl, { method: 'HEAD' });
    if (head.ok) {
      return jsonResponse({ status: 'mirrored', cached: true });
    }

    const dlUrl = `${supabaseUrl}/storage/v1/object/media/${encodeURI(key)}`;
    const res = await fetch(dlUrl, {
      headers: { Authorization: `Bearer ${serviceRoleKey}`, apikey: serviceRoleKey },
    });
    if (!res.ok) {
      return jsonResponse({ error: 'source_not_found', source_status: res.status }, 422);
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength <= 0 || bytes.byteLength > MAX_IMAGE_BYTES) {
      return jsonResponse({ error: 'file_too_large' }, 422);
    }
    const contentType = res.headers.get('content-type') || 'application/octet-stream';

    const put = await aws.fetch(objectUrl, {
      method: 'PUT',
      body: bytes,
      headers: { 'Content-Type': contentType },
    });
    if (!put.ok) {
      const detail = await put.text().catch(() => '');
      console.error('[mirror-listing-media] R2 PUT failed', put.status, detail.slice(0, 300));
      return jsonResponse({ error: 'r2_put_failed', status: put.status }, 502);
    }
    return jsonResponse({ status: 'mirrored' });
  } catch (err) {
    console.error('[mirror-listing-media]', err);
    return jsonResponse({ error: 'internal_error' }, 500);
  }
});
