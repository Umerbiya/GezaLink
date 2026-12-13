/**
 * Object storage — Cloudflare R2, addressed by object key.
 *
 * Migration plan §4.2. The **exported surface is unchanged** (`MEDIA_BUCKET`,
 * `splitStoragePath`, `storageObjectExists`, `deleteStorageObjectsForMedia`)
 * because eight call sites destructure exactly it; what changed is what sits
 * underneath.
 *
 * ---------------------------------------------------------------------------
 * Which bucket a key belongs to is decided here, once
 * ---------------------------------------------------------------------------
 * `./storage/r2.ts` explains why there are two buckets — one public and
 * CDN-served, one private and presign-only. This module is the single place that
 * decides which one a given key lands in, so no call site has to remember, and
 * so a new prefix cannot quietly default to "public".
 *
 * The default is the **private** bucket. `PUBLIC_PREFIXES` is an allow-list; an
 * unrecognised prefix is treated as a document. That direction matters: getting
 * it wrong the safe way means a listing photo needs a signature and someone
 * notices immediately, and getting it wrong the unsafe way means an identity
 * document is world-readable and nobody notices at all.
 *
 * ---------------------------------------------------------------------------
 * Two buckets in the old code that never existed
 * ---------------------------------------------------------------------------
 * Worth recording, because it explains why the document paths can be re-pointed
 * without a migration. the old owner-verification upload uploaded to a bucket named
 * `'ownership-docs'` and the old identity-document upload to one named `'verifications'`.
 * The Phase 0 inventory (`infra/postgres/extracted/storage-buckets.txt`) lists
 * exactly **one** bucket on the live project: `media`. Neither of the other two
 * exists, so both of those `createSignedUploadUrl()` calls have been returning
 * "Bucket not found" for as long as they have been there — the owner ownership-
 * document and identity-document upload flows have never worked in production.
 *
 * And the paths that *did* target `media` (`verifications.ts`, `documents.ts`,
 * `agreements.ts`, `public/submit-media.ts`) have written nothing: the inventory
 * shows 35 objects under `listings/`, `seed/` and `avatars/` only. So the
 * document surface has no data to migrate, which is what makes the bucket split
 * above a free change rather than a backfill.
 */

import { splitStoragePath as splitPath } from './storage/keys';
import { resolveMediaUrl } from './media-url';
import {
  getR2Object,
  getR2ObjectSize,
  isDocsBucketConfigured,
  isR2Enabled,
  presignR2Get,
  presignR2Put,
  putR2Object,
  r2ObjectExists,
  removeR2Objects,
  type R2BucketName,
} from './storage/r2';

export { splitPath as splitStoragePath };
export type { R2BucketName };

/**
 * Kept for compatibility: the historical Supabase bucket name, still the value
 * `media-url.ts` builds its legacy Supabase fallback URL from, and still what
 * `deleteStorageObjectsForMedia` looks for when parsing a legacy absolute
 * `watermarked_url`. It is **not** the R2 bucket — those come from
 * `R2_MEDIA_BUCKET` / `R2_DOCS_BUCKET`.
 */
export const MEDIA_BUCKET = 'media';

/**
 * Key prefixes served publicly through the CDN. Everything else is private.
 *
 * - `listings/`     listing photos and video posters
 * - `videos/`       listing videos
 * - `avatars/`      profile photos
 * - `agencies/`     an agency page's logo and cover (S3.5; the public agency page)
 * - `seed/`         seeded demo imagery
 * - `submissions/photos/`  guest-submitted listing photos (become listing photos)
 *
 * Note `submissions/photos/` is listed but `submissions/documents/` is not — the
 * guest submit flow uploads both, and only the first is public. That is the one
 * pair in the whole scheme where sibling prefixes have different visibility, so
 * the check is prefix-exact rather than first-segment.
 */
const PUBLIC_PREFIXES = [
  'listings/',
  'videos/',
  'avatars/',
  'agencies/',
  'seed/',
  'submissions/photos/',
] as const;

/**
 * Which bucket holds this key.
 *
 * Deliberately total and deliberately biased: anything not matching a public
 * prefix is a document. See the header.
 */
export function bucketForKey(key: string): R2BucketName {
  const normalised = key.replace(/^\/+/, '');
  return PUBLIC_PREFIXES.some((p) => normalised.startsWith(p)) ? 'media' : 'docs';
}

/** True when the key is world-readable through the CDN. */
export function isPublicKey(key: string): boolean {
  return bucketForKey(key) === 'media';
}

/**
 * Confirms a storage object exists without downloading it.
 *
 * `HeadObjectCommand` — one request, no body. The previous implementation
 * `list()`ed the parent folder and scanned for an exact name match, which
 * existed only because "Supabase Storage has no cheap HEAD/exists primitive".
 * S3 does, so this is both cheaper and more accurate (`list`'s `search` is a
 * substring filter, which is why the old code needed the exact-name re-check).
 *
 * **Fail-closed, unchanged and load-bearing.** Any error returns `false`.
 * Callers gating an approval or verification MUST treat "cannot confirm present"
 * as "not present" — a broken `storage_url` on an ownership document is a
 * legal-integrity issue (§6.4). `approveOwnershipVerification` in
 * `verifications.ts` refuses to approve when this returns false, so an error that
 * returned `true` would let an unverifiable document through.
 *
 * The bucket is resolved from the key, so a caller cannot accidentally check the
 * public bucket for a private document and get `false` for the wrong reason.
 */
export async function storageObjectExists(path: string, bucket?: R2BucketName): Promise<boolean> {
  if (!path) return false;
  const which = bucket ?? bucketForKey(path);
  try {
    if (which === 'docs' ? !isDocsBucketConfigured() : !isR2Enabled()) return false;
    return await r2ObjectExists(path, which);
  } catch (e) {
    // Fail closed. Logged so a misconfiguration is visible rather than being
    // indistinguishable from a genuinely missing object.
    console.error('[storageObjectExists]', path, e);
    return false;
  }
}

/**
 * The size in bytes of a stored object, from one HEAD (no body), or `null` when it is absent **or cannot be read**.
 *
 * **Fail-closed, like `storageObjectExists`.** A presigned PUT cannot cap `Content-Length`, so the size a client declared proves
 * nothing; every "the upload is done" step (a receipt, verification evidence, a message image, a listing photo) asks this and
 * refuses a file over its kind's cap (`storage/upload-size.ts` holds the rule). A caller must read `null` as "cannot confirm",
 * never as "small enough": an unconfigured bucket and a failed request both return it, and are logged.
 */
export async function storageObjectSize(path: string, bucket?: R2BucketName): Promise<number | null> {
  if (!path) return null;
  const which = bucket ?? bucketForKey(path);
  try {
    if (which === 'docs' ? !isDocsBucketConfigured() : !isR2Enabled()) return null;
    return await getR2ObjectSize(path, which);
  } catch (e) {
    console.error('[storageObjectSize]', path, e);
    return null;
  }
}

/**
 * Best-effort deletion of the storage objects backing a set of ListingMedia
 * rows. Call this with a snapshot of `storage_url`/`watermarked_url` taken
 * BEFORE a cascading DB delete removes the rows — this function only talks
 * to Storage, not Prisma. Failures are logged and swallowed: a stray file
 * isn't worth failing the caller's delete over, since the DB record (the
 * thing that matters for correctness) is already gone.
 */
export async function deleteStorageObjectsForMedia(
  media: Array<{ storage_url: string; watermarked_url: string | null }>,
): Promise<void> {
  if (media.length === 0) return;

  const paths = new Set<string>();
  for (const m of media) {
    if (m.storage_url) paths.add(m.storage_url);
    if (m.watermarked_url) {
      paths.add(normaliseLegacyMediaRef(m.watermarked_url));
    }
  }
  paths.delete('');
  if (paths.size === 0) return;

  await deleteStorageObjects(Array.from(paths));
}

/**
 * Delete a set of keys, routing each to its own bucket. Best-effort.
 *
 * Grouping by bucket rather than issuing one request per key keeps this to at
 * most two `DeleteObjects` calls, which is what the 1000-key batching in
 * `removeR2Objects` is for.
 */
export async function deleteStorageObjects(keys: string[]): Promise<void> {
  const byBucket = new Map<R2BucketName, string[]>();
  for (const key of keys) {
    if (!key) continue;
    const which = bucketForKey(key);
    const list = byBucket.get(which) ?? [];
    list.push(key);
    byBucket.set(which, list);
  }

  for (const [which, list] of byBucket) {
    if (which === 'docs' ? !isDocsBucketConfigured() : !isR2Enabled()) continue;
    try {
      await removeR2Objects(list, which);
    } catch (e) {
      console.error('[deleteStorageObjects]', which, e);
    }
  }
}

/**
 * Turn a stored media reference into a bare object key.
 *
 * Historically `watermarked_url` held a full Supabase public URL. The
 * 2026-07-18 migration normalised rows to bare keys, but legacy rows and the 97
 * absolute Unsplash seed URLs both still exist, so anything reading these
 * columns has to cope with both. An absolute URL that is *not* a Supabase
 * storage path (an Unsplash seed) has no key at all and yields `''`, which
 * callers drop.
 */
export function normaliseLegacyMediaRef(value: string): string {
  if (!/^https?:\/\//i.test(value)) return value.replace(/^\/+/, '');
  try {
    const { pathname } = new URL(value);
    const marker = `/storage/v1/object/public/${MEDIA_BUCKET}/`;
    const idx = pathname.indexOf(marker);
    if (idx !== -1) return pathname.slice(idx + marker.length);
    return '';
  } catch {
    return '';
  }
}

/**
 * Store bytes we already hold, routing by key prefix.
 *
 * Replaces the `putDualWrite` era: R2 is the store now, not a mirror, so a
 * failure here throws rather than being logged and swallowed. Phase 2's
 * dual-write existed to keep Supabase authoritative while reads were flipped;
 * with reads flipped, a "successful" upload that only reached Supabase would be
 * an object the CDN cannot serve.
 */
export async function putStorageObject(
  key: string,
  body: Uint8Array | Buffer,
  contentType: string,
): Promise<void> {
  const which = bucketForKey(key);
  if (which === 'docs' && !isDocsBucketConfigured()) {
    throw new Error(
      `[storage] refusing to store the document ${key}: the private bucket is not configured. ` +
        'It is never written to the public media bucket — see storage/r2.ts.',
    );
  }
  if (which === 'media' && !isR2Enabled()) {
    throw new Error(`[storage] cannot store ${key}: R2 is not configured.`);
  }
  await putR2Object(key, body, contentType, which);
}

/** Read bytes back — used for server-side hashing of an uploaded document. */
export async function getStorageObject(
  key: string,
): Promise<{ body: Buffer; contentType: string } | null> {
  const which = bucketForKey(key);
  if (which === 'docs' && !isDocsBucketConfigured()) return null;
  if (which === 'media' && !isR2Enabled()) return null;
  return getR2Object(key, which);
}

/**
 * A short-lived upload URL the client PUTs to directly.
 *
 * The key must be minted by the caller from server-side inputs — never taken
 * from the request — because a presigned PUT authorises exactly the key it was
 * signed for, and signing a client-supplied key lets the client write anywhere
 * in the bucket.
 */
export async function presignStoragePut(
  key: string,
  contentType: string,
  expiresInSeconds = 300,
): Promise<string> {
  const which = bucketForKey(key);
  if (which === 'docs' && !isDocsBucketConfigured()) {
    throw new Error(`[storage] refusing to presign a document upload for ${key}: no private bucket.`);
  }
  return presignR2Put(key, contentType, expiresInSeconds, which);
}

/**
 * A short-lived read URL.
 *
 * For a **private** key this is the only way to read it. For a public key this
 * returns `null`: the caller should use `resolveMediaUrl()` and let the CDN serve
 * it. Signing a public object would produce a slower, uncacheable URL that also
 * expires — three downsides and no benefit — and the old
 * `createSignedUrl(..., 3600)` on listing media in the old owner-media upload was
 * exactly that mistake carried over from when the bucket was private.
 */
export async function presignStorageGet(
  key: string,
  expiresInSeconds = 3600,
): Promise<string | null> {
  if (!key) return null;
  if (isPublicKey(key)) return null;
  if (!isDocsBucketConfigured()) return null;
  try {
    return await presignR2Get(key, expiresInSeconds, 'docs');
  } catch (e) {
    console.error('[presignStorageGet]', key, e);
    return null;
  }
}


/**
 * A browser-openable URL for any stored object, whichever bucket it is in: the CDN
 * URL for a public key, an expiring presigned URL for a private one, an absolute
 * URL passed through. `null` when a private key cannot be signed (docs bucket
 * unset) — never a CDN URL for a private key.
 */
export async function resolveStorageHref(
  key: string | null | undefined,
  expiresInSeconds = 3600,
): Promise<string | null> {
  if (!key) return null;
  if (/^https?:\/\//i.test(key)) return key;
  if (isPublicKey(key)) return resolveMediaUrl(key);
  return presignStorageGet(key, expiresInSeconds);
}
