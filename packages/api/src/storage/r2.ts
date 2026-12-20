/**
 * Cloudflare R2 — S3-compatible object storage, addressed via an account-scoped
 * endpoint.
 *
 * ---------------------------------------------------------------------------
 * Two buckets, and why that is not optional (Phase 4)
 * ---------------------------------------------------------------------------
 * The migration plan's §4.2 says "rewrite `storage.ts` against `storage/r2.ts`,
 * keeping the exported surface" with `MEDIA_BUCKET → R2_MEDIA_BUCKET` — one
 * bucket for everything, the way the Supabase `media` bucket held everything.
 *
 * That cannot be carried over, because the two stores are not equivalent.
 * Supabase's `media` bucket is public *for reads through its public URL path*,
 * but everything in this codebase read private objects through
 * `createSignedUrl()` / `download()` with the service-role key — so an ownership
 * document was never fetchable without a signature. `gezalink-media` is
 * different: it is attached to a **public CDN custom domain**, and the runbook's
 * own cache rules include a `/submissions/*` → *bypass cache* entry, i.e. that
 * prefix is expected to be publicly fetchable. Put an identity document at
 * `submissions/documents/<uuid>.pdf` in that bucket and anyone who can guess or
 * leak the key can read it, forever, with no signature and no log.
 *
 * The objects at stake are not incidental: ownership proofs
 * (`verifications/ownership/`), identity documents (`verifications/identity/`,
 * `identity-docs/`), signed agreement photographs (`agreements/`), deal
 * documents (`deals/documents/`) and guest submission proofs
 * (`submissions/documents/`). `storage.ts`'s own comment calls a broken
 * `storage_url` on an ownership document "a legal-integrity issue (§6.4)".
 *
 * So this module addresses **two** buckets:
 *
 *   'media' — public, CDN-served. Listing photos, videos, posters, avatars,
 *             guest submission *photos*. Reads go through
 *             `NEXT_PUBLIC_MEDIA_CDN_BASE`; no signature.
 *   'docs'  — private, no custom domain, no public access. Every document above.
 *             Reads go through `presignR2Get()` and expire.
 *
 * `../storage.ts` routes each key to a bucket by prefix, so no call site has to
 * remember which is which.
 *
 * The timing is what makes this cheap: the Phase 0 inventory
 * (`infra/postgres/extracted/storage-objects.tsv`) shows the live bucket holds
 * **35 objects — `listings/` (18), `seed/` (15), `avatars/` (2) — and not one
 * private document.** Every document path above has either never been exercised
 * or was writing to a bucket that does not exist (see `../storage.ts`). There is
 * nothing to migrate and nothing to re-classify; there is only a split to get
 * right before the first real document arrives.
 *
 * `R2_DOCS_BUCKET` unset ⇒ `isDocsBucketConfigured()` is false and the document
 * paths fail closed with a named error rather than silently falling back to the
 * public bucket. A misconfiguration must never be the thing that publishes an
 * identity document.
 *
 * ---------------------------------------------------------------------------
 * No `import 'server-only'`
 * ---------------------------------------------------------------------------
 * It used to be the first line. It has to go, for the same reason
 * phase-2-findings §3.1 had to extract `sms.ts`: `server-only` throws outside a
 * Next.js server context, and §4.3 moves the mobile presign endpoints onto the
 * Fastify service, which is a plain Node process. `apps/api` importing this
 * module is exactly the point.
 *
 * What `server-only` was protecting against is a client bundle reading
 * `R2_SECRET_ACCESS_KEY`. That protection is preserved differently and more
 * strongly: this module reads only non-`NEXT_PUBLIC_` env vars, which Next does
 * not expose to the browser at all, so a client import would get `undefined` and
 * `isR2Enabled()` would be false rather than leaking a key. Nothing in
 * `apps/portal/components/**` imports it, and nothing should.
 */

import {
  CopyObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/**
 * Which store an object lives in.
 *
 * `'media'` is world-readable through the CDN. `'docs'` is not readable without
 * a signature. Treat the type as a security boundary, not a routing hint.
 */
export type R2BucketName = 'media' | 'docs';

interface R2Config {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function readMediaConfig(): R2Config | null {
  const endpoint = process.env.R2_ENDPOINT;
  const bucket = process.env.R2_MEDIA_BUCKET;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return { endpoint, bucket, accessKeyId, secretAccessKey };
}

/**
 * The private bucket's config.
 *
 * Credentials fall back to the media token (a BLANK value counts as unset: `||`, not `??`;
 * the shipped env examples leave both lines empty, and on production that made the private
 * bucket look unconfigured, dec-13 R5.6) because the runbook provisions two
 * bucket-scoped tokens but a single account-scoped token also works, and
 * requiring four more env vars to enable the *safer* store would be an incentive
 * in the wrong direction. `R2_DOCS_BUCKET` itself has no fallback: if it is
 * unset there is no private bucket, and the document paths must fail rather than
 * write somewhere public.
 */
function readDocsConfig(): R2Config | null {
  const endpoint = process.env.R2_ENDPOINT;
  const bucket = process.env.R2_DOCS_BUCKET;
  const accessKeyId = process.env.R2_DOCS_ACCESS_KEY_ID || process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_DOCS_SECRET_ACCESS_KEY || process.env.R2_SECRET_ACCESS_KEY;
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return { endpoint, bucket, accessKeyId, secretAccessKey };
}

function readConfig(which: R2BucketName): R2Config | null {
  return which === 'docs' ? readDocsConfig() : readMediaConfig();
}

/** True when the public media bucket is usable. */
export function isR2Enabled(): boolean {
  return readMediaConfig() !== null;
}

/**
 * True when the private document bucket is usable.
 *
 * Callers that store documents must check this and fail with a clear error.
 * There is deliberately no fallback to the media bucket — see the header.
 */
export function isDocsBucketConfigured(): boolean {
  return readDocsConfig() !== null;
}

function requireConfig(which: R2BucketName): R2Config {
  const cfg = readConfig(which);
  if (cfg) return cfg;
  if (which === 'docs') {
    throw new Error(
      '[R2] The private document bucket is not configured. Set R2_DOCS_BUCKET (and, if the ' +
        'media token is not account-scoped, R2_DOCS_ACCESS_KEY_ID / R2_DOCS_SECRET_ACCESS_KEY). ' +
        'Documents are NEVER written to the public media bucket — it is served by a CDN custom ' +
        'domain, so an ownership or identity document there would be world-readable.',
    );
  }
  throw new Error(
    '[R2] Missing config. Set R2_ENDPOINT, R2_MEDIA_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY.',
  );
}

// One client per bucket. Cached because S3Client construction resolves the
// credential chain and builds a request handler; doing that per call would add
// latency to every upload.
const clients: Partial<Record<R2BucketName, S3Client>> = {};

function client(which: R2BucketName): { s3: S3Client; bucket: string } {
  const cfg = requireConfig(which);
  const cached = clients[which];
  if (cached) return { s3: cached, bucket: cfg.bucket };

  const s3 = new S3Client({
    // Cloudflare R2 ignores region but the SDK requires a value; "auto" is the
    // conventional placeholder in R2 examples.
    region: 'auto',
    endpoint: cfg.endpoint,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    // R2 supports virtual-hosted-style but path-style is more resilient across
    // custom domains, and matches how the Supabase Storage adapter behaved.
    forcePathStyle: true,
  });
  clients[which] = s3;
  return { s3, bucket: cfg.bucket };
}

const isNotFound = (err: unknown): boolean => {
  const e = err as { $metadata?: { httpStatusCode?: number }; name?: string };
  return e?.$metadata?.httpStatusCode === 404 || e?.name === 'NotFound' || e?.name === 'NoSuchKey';
};

export async function r2ObjectExists(key: string, which: R2BucketName = 'media'): Promise<boolean> {
  const { s3, bucket } = client(which);
  try {
    await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch (err) {
    if (isNotFound(err)) return false;
    throw err;
  }
}

/**
 * Actual uploaded size of an R2 object, or null if it doesn't exist. A
 * presigned PUT's signature doesn't cap Content-Length, so confirm-style
 * flows (see requestVideoUpload/confirmVideoUpload in media.ts) HEAD the
 * object after upload to verify what the client actually sent.
 */
export async function getR2ObjectSize(
  key: string,
  which: R2BucketName = 'media',
): Promise<number | null> {
  const { s3, bucket } = client(which);
  try {
    const res = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return res.ContentLength ?? null;
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
}

/**
 * The first `length` bytes of an object (a ranged GET), or null if it does not exist. `/v1/media/video/confirm` reads a video's
 * header with it to check the container, so the 50 MB file is never downloaded.
 */
export async function getR2ObjectHead(
  key: string,
  length: number,
  which: R2BucketName = 'media',
): Promise<Uint8Array | null> {
  const { s3, bucket } = client(which);
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key, Range: `bytes=0-${Math.max(1, length) - 1}` }));
    if (!res.Body) return null;
    return await (res.Body as { transformToByteArray: () => Promise<Uint8Array> }).transformToByteArray();
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
}

/**
 * Server-side copy of one object to another key in the same bucket (the bytes never leave R2). `/v1/media/video/confirm` copies a
 * finished upload from the key the client holds a presigned PUT for to a key no URL was ever signed for, so the object that is
 * validated and then served cannot be overwritten with the old URL. Metadata (the signed Content-Type) is kept. Returns false when
 * the source does not exist.
 */
export async function copyR2Object(srcKey: string, dstKey: string, which: R2BucketName = 'media'): Promise<boolean> {
  const { s3, bucket } = client(which);
  try {
    await s3.send(
      new CopyObjectCommand({
        Bucket: bucket,
        Key: dstKey,
        CopySource: `${bucket}/${srcKey.split('/').map(encodeURIComponent).join('/')}`,
        MetadataDirective: 'COPY',
      }),
    );
    return true;
  } catch (err) {
    if (isNotFound(err)) return false;
    throw err;
  }
}

export async function putR2Object(
  key: string,
  body: Uint8Array | Buffer,
  contentType: string,
  which: R2BucketName = 'media',
): Promise<void> {
  const { s3, bucket } = client(which);
  await s3.send(
    new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
  );
}

/** Download an object's bytes. Used for server-side hashing of private documents. */
export async function getR2Object(
  key: string,
  which: R2BucketName = 'media',
): Promise<{ body: Buffer; contentType: string } | null> {
  const { s3, bucket } = client(which);
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!res.Body) return null;
    // `transformToByteArray` is on the SDK's stream mixin in Node and the browser.
    const bytes = await (res.Body as { transformToByteArray: () => Promise<Uint8Array> })
      .transformToByteArray();
    return { body: Buffer.from(bytes), contentType: res.ContentType ?? 'application/octet-stream' };
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
}

export async function removeR2Objects(
  keys: string[],
  which: R2BucketName = 'media',
): Promise<void> {
  if (keys.length === 0) return;
  const { s3, bucket } = client(which);
  // S3 DeleteObjects caps at 1000 keys per request.
  for (let i = 0; i < keys.length; i += 1000) {
    const batch = keys.slice(i, i + 1000);
    await s3.send(
      new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
      }),
    );
  }
}

export interface R2ListResult {
  keys: string[];
  /** The same keys with `LastModified` (epoch ms; `null` when the listing gave none), for a caller that needs an object's age. */
  objects: { key: string; lastModified: number | null }[];
  cursor: string | null;
}

export async function listR2Objects(
  prefix: string,
  cursor?: string,
  limit = 1000,
  which: R2BucketName = 'media',
): Promise<R2ListResult> {
  const { s3, bucket } = client(which);
  const res = await s3.send(
    new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: prefix,
      MaxKeys: limit,
      ContinuationToken: cursor,
    }),
  );
  const objects = (res.Contents ?? [])
    .filter((o) => !!o.Key)
    .map((o) => ({ key: o.Key as string, lastModified: o.LastModified ? o.LastModified.getTime() : null }));
  return {
    keys: objects.map((o) => o.key),
    objects,
    cursor: res.IsTruncated ? (res.NextContinuationToken ?? null) : null,
  };
}

/**
 * Presigned PUT URL — used by mobile clients to upload directly to R2 without
 * exposing the secret key. Caller is responsible for auth-checking before
 * minting the URL.
 *
 * A presigned single PUT **cannot enforce a content-length range at the
 * signature level**, so size limits must be verified after the fact by HEADing
 * the object (see `confirmVideoUpload`). That is not a detail — it is the actual
 * enforcement point for the 50MB video cap.
 */
export async function presignR2Put(
  key: string,
  contentType: string,
  expiresInSeconds = 300,
  which: R2BucketName = 'media',
): Promise<string> {
  const { s3, bucket } = client(which);
  const cmd = new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType });
  return getSignedUrl(s3, cmd, { expiresIn: expiresInSeconds });
}

/**
 * Presigned GET URL — the only way to read from the private `docs` bucket.
 *
 * Defaults to the `docs` bucket, because that is the only one that needs it: the
 * media bucket is read through the CDN and a signature there would just be a
 * slower, uncacheable URL for a public object.
 */
export async function presignR2Get(
  key: string,
  expiresInSeconds = 3600,
  which: R2BucketName = 'docs',
): Promise<string> {
  const { s3, bucket } = client(which);
  const cmd = new GetObjectCommand({ Bucket: bucket, Key: key });
  return getSignedUrl(s3, cmd, { expiresIn: expiresInSeconds });
}
