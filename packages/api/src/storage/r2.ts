import 'server-only';

import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

// ============================================================================
// Cloudflare R2 client — S3-compatible, addressed via account-scoped endpoint.
// ============================================================================
//
// Enabled via env vars:
//   R2_ENDPOINT           — https://<account_id>.r2.cloudflarestorage.com
//   R2_MEDIA_BUCKET       — e.g. "gezalink-media"
//   R2_ACCESS_KEY_ID      — from the token issued for the media bucket
//   R2_SECRET_ACCESS_KEY  — from the same token
//
// When any of these is absent, `isR2Enabled()` returns false and callers should
// no-op (or continue writing to Supabase only). This lets us ship the code
// behind a config flag and roll it forward per-environment.
//
// R2 has no per-request auth engine — reads go through the public custom domain
// (aggressive cache for `/listings/*`, bypass for `/submissions/*`); writes go
// through this signed client. Never expose the secret key to the browser or
// EXPO_PUBLIC_ env vars.
// ============================================================================

let _client: S3Client | null = null;

interface R2Config {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function readConfig(): R2Config | null {
  const endpoint = process.env.R2_ENDPOINT;
  const bucket = process.env.R2_MEDIA_BUCKET;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return { endpoint, bucket, accessKeyId, secretAccessKey };
}

export function isR2Enabled(): boolean {
  return readConfig() !== null;
}

function requireConfig(): R2Config {
  const cfg = readConfig();
  if (!cfg) {
    throw new Error(
      '[R2] Missing config. Set R2_ENDPOINT, R2_MEDIA_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY.',
    );
  }
  return cfg;
}

function client(): S3Client {
  if (_client) return _client;
  const cfg = requireConfig();
  _client = new S3Client({
    // Cloudflare R2 ignores region but the SDK requires a value; "auto" is the
    // conventional placeholder in R2 examples.
    region: 'auto',
    endpoint: cfg.endpoint,
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
    // R2 supports virtual-hosted-style but path-style is more resilient across
    // custom domains, and matches how the Supabase Storage adapter behaved.
    forcePathStyle: true,
  });
  return _client;
}

export async function r2ObjectExists(key: string): Promise<boolean> {
  const cfg = requireConfig();
  try {
    await client().send(new HeadObjectCommand({ Bucket: cfg.bucket, Key: key }));
    return true;
  } catch (err: any) {
    if (err?.$metadata?.httpStatusCode === 404 || err?.name === 'NotFound') return false;
    throw err;
  }
}

/**
 * Actual uploaded size of an R2 object, or null if it doesn't exist. A
 * presigned PUT's signature doesn't cap Content-Length, so confirm-style
 * flows (see requestVideoUpload/confirmVideoUpload in media.ts) HEAD the
 * object after upload to verify what the client actually sent.
 */
export async function getR2ObjectSize(key: string): Promise<number | null> {
  const cfg = requireConfig();
  try {
    const res = await client().send(new HeadObjectCommand({ Bucket: cfg.bucket, Key: key }));
    return res.ContentLength ?? null;
  } catch (err: any) {
    if (err?.$metadata?.httpStatusCode === 404 || err?.name === 'NotFound') return null;
    throw err;
  }
}

export async function putR2Object(
  key: string,
  body: Uint8Array | Buffer,
  contentType: string,
): Promise<void> {
  const cfg = requireConfig();
  await client().send(
    new PutObjectCommand({
      Bucket: cfg.bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
    }),
  );
}

export async function removeR2Objects(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const cfg = requireConfig();
  // S3 DeleteObjects caps at 1000 keys per request.
  for (let i = 0; i < keys.length; i += 1000) {
    const batch = keys.slice(i, i + 1000);
    await client().send(
      new DeleteObjectsCommand({
        Bucket: cfg.bucket,
        Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
      }),
    );
  }
}

export interface R2ListResult {
  keys: string[];
  cursor: string | null;
}

export async function listR2Objects(
  prefix: string,
  cursor?: string,
  limit = 1000,
): Promise<R2ListResult> {
  const cfg = requireConfig();
  const res = await client().send(
    new ListObjectsV2Command({
      Bucket: cfg.bucket,
      Prefix: prefix,
      MaxKeys: limit,
      ContinuationToken: cursor,
    }),
  );
  return {
    keys: (res.Contents ?? []).map((o) => o.Key ?? '').filter(Boolean),
    cursor: res.IsTruncated ? res.NextContinuationToken ?? null : null,
  };
}

/**
 * Presigned PUT URL — used by mobile clients to upload directly to R2 without
 * exposing the secret key. Caller is responsible for auth-checking before
 * minting the URL.
 */
export async function presignR2Put(
  key: string,
  contentType: string,
  expiresInSeconds = 300,
): Promise<string> {
  const cfg = requireConfig();
  const cmd = new PutObjectCommand({
    Bucket: cfg.bucket,
    Key: key,
    ContentType: contentType,
  });
  return getSignedUrl(client(), cmd, { expiresIn: expiresInSeconds });
}

/**
 * Presigned GET URL — for private buckets. The public media bucket serves
 * reads through the CDN custom domain, so this is intended for future use with
 * `gezalink-docs`.
 */
export async function presignR2Get(
  key: string,
  expiresInSeconds = 3600,
): Promise<string> {
  const cfg = requireConfig();
  const cmd = new GetObjectCommand({ Bucket: cfg.bucket, Key: key });
  return getSignedUrl(client(), cmd, { expiresIn: expiresInSeconds });
}
