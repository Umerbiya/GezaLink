/**
 * `imports` — the Cloudflare R2 implementation of `ImportStorage`. **Reachable only as `@Gezalink/api/modules/imports/r2-storage`** (it loads
 * the S3 SDK; no page bundle needs it).
 *
 * It builds its own clients from the same `R2_*` variables as `storage/r2.ts` and applies the same rule: a key decides its bucket
 * (`bucketForKey`), `imports/` is private, and the private bucket is never replaced by the public one. It does not touch `storage/r2.ts`.
 *
 * Verified against a local S3 emulator in Phase 0, **not yet against real R2**: run `infra/scripts/r2-import-spike.mjs` on staging, and give
 * the private bucket a CORS rule for the portal origin (PUT, GET, HEAD; the `Content-Type` header), before the browser uploader ships.
 */
import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand, DeleteObjectsCommand, GetObjectCommand, HeadObjectCommand,
  ListPartsCommand, PutObjectCommand, S3Client, UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

import { bucketForKey } from '../../storage';
import type { ImportStorage } from './storage-port';

type Which = 'media' | 'docs';

interface Cfg {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function config(which: Which): Cfg {
  const endpoint = process.env.R2_ENDPOINT;
  const bucket = which === 'docs' ? process.env.R2_DOCS_BUCKET : process.env.R2_MEDIA_BUCKET;
  // a blank value counts as unset, and the private bucket may share the media token (as `storage/r2.ts` does)
  const accessKeyId = (which === 'docs' ? process.env.R2_DOCS_ACCESS_KEY_ID : '') || process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = (which === 'docs' ? process.env.R2_DOCS_SECRET_ACCESS_KEY : '') || process.env.R2_SECRET_ACCESS_KEY;
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error(which === 'docs' ? '[imports] the private bucket is not configured (R2_DOCS_BUCKET); staged files are never written to the public bucket' : '[imports] R2 is not configured');
  }
  return { endpoint, bucket, accessKeyId, secretAccessKey };
}

const clients: Partial<Record<Which, S3Client>> = {};

function at(key: string): { s3: S3Client; bucket: string; which: Which } {
  const which = bucketForKey(key);
  const cfg = config(which);
  clients[which] ??= new S3Client({
    region: 'auto',
    endpoint: cfg.endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
  });
  return { s3: clients[which]!, bucket: cfg.bucket, which };
}

const notFound = (e: unknown): boolean => {
  const x = e as { $metadata?: { httpStatusCode?: number }; name?: string };
  return x?.$metadata?.httpStatusCode === 404 || x?.name === 'NotFound' || x?.name === 'NoSuchKey' || x?.name === 'NoSuchUpload';
};

export function r2ImportStorage(): ImportStorage {
  return {
    async presignPut(key, contentType, expiresInSeconds) {
      const { s3, bucket } = at(key);
      return getSignedUrl(s3, new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType }), { expiresIn: expiresInSeconds });
    },

    async createMultipart(key, contentType) {
      const { s3, bucket } = at(key);
      const r = await s3.send(new CreateMultipartUploadCommand({ Bucket: bucket, Key: key, ContentType: contentType }));
      if (!r.UploadId) throw new Error('[imports] the bucket returned no upload id');
      return r.UploadId;
    },

    async presignPart(key, uploadId, partNumber, expiresInSeconds) {
      const { s3, bucket } = at(key);
      return getSignedUrl(s3, new UploadPartCommand({ Bucket: bucket, Key: key, UploadId: uploadId, PartNumber: partNumber }), { expiresIn: expiresInSeconds });
    },

    async listParts(key, uploadId) {
      const { s3, bucket } = at(key);
      const parts: { partNumber: number; size: number; etag: string }[] = [];
      let marker: string | undefined;
      try {
        for (;;) {
          const r = await s3.send(new ListPartsCommand({ Bucket: bucket, Key: key, UploadId: uploadId, PartNumberMarker: marker }));
          for (const p of r.Parts ?? []) {
            if (p.PartNumber !== undefined && p.Size !== undefined && p.ETag) parts.push({ partNumber: p.PartNumber, size: p.Size, etag: p.ETag });
          }
          if (!r.IsTruncated || r.NextPartNumberMarker === undefined) break;
          marker = String(r.NextPartNumberMarker);
        }
      } catch (e) {
        if (notFound(e)) return null;
        throw e;
      }
      return parts;
    },

    async completeMultipart(key, uploadId, parts) {
      const { s3, bucket } = at(key);
      await s3.send(
        new CompleteMultipartUploadCommand({
          Bucket: bucket, Key: key, UploadId: uploadId,
          MultipartUpload: { Parts: [...parts].sort((a, b) => a.partNumber - b.partNumber).map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })) },
        }),
      );
    },

    async abortMultipart(key, uploadId) {
      const { s3, bucket } = at(key);
      try {
        await s3.send(new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId }));
      } catch (e) {
        if (!notFound(e)) throw e;
      }
    },

    async head(key) {
      const { s3, bucket } = at(key);
      try {
        const r = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return { size: r.ContentLength ?? 0 };
      } catch (e) {
        if (notFound(e)) return null;
        throw e;
      }
    },

    async get(key, firstBytes) {
      const { s3, bucket } = at(key);
      try {
        const r = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key, ...(firstBytes ? { Range: `bytes=0-${firstBytes - 1}` } : {}) }));
        if (!r.Body) return null;
        return Buffer.from(await (r.Body as { transformToByteArray: () => Promise<Uint8Array> }).transformToByteArray());
      } catch (e) {
        if (notFound(e)) return null;
        throw e;
      }
    },

    async copyToFinal(srcKey, dstKey, contentType) {
      const body = await this.get(srcKey);
      if (!body) throw new Error(`[imports] the staged object ${srcKey} is gone`);
      const { s3, bucket } = at(dstKey);
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: dstKey, Body: body, ContentType: contentType }));
    },

    async remove(keys) {
      const byBucket = new Map<Which, string[]>();
      for (const k of keys) byBucket.set(bucketForKey(k), [...(byBucket.get(bucketForKey(k)) ?? []), k]);
      for (const [, list] of byBucket) {
        const { s3, bucket } = at(list[0]!);
        for (let i = 0; i < list.length; i += 1000) {
          await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: list.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true } }));
        }
      }
    },
  };
}
