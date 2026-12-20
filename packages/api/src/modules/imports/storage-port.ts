/**
 * `imports` — what the import needs from object storage, as a port. The real implementation is `r2-storage.ts` (Cloudflare R2, two buckets);
 * the tests use an in-memory one, so the whole upload, verify, attach and commit logic is exercised without a network.
 *
 * Keys decide the bucket exactly as everywhere else (`bucketForKey`): `imports/...` is private (the docs bucket, never served), the final
 * `listings/...` and `videos/...` keys are the public media bucket.
 */

/** A browser upload is cut into parts of this size (the last one is shorter). S3 and R2 need every part but the last to be at least 5 MiB. */
export const IMPORT_PART_BYTES = 8 * 1024 * 1024;

/** Presigned URLs live this long. A URL that has expired is replaced by asking again, never kept. */
export const IMPORT_URL_TTL_SECONDS = 900;

export interface UploadedPart {
  partNumber: number;
  size: number;
  etag: string;
}

export interface ImportStorage {
  /** A URL the browser PUTs the whole file to (a photo, or a video that fits in one part). */
  presignPut(key: string, contentType: string, expiresInSeconds: number): Promise<string>;
  /** Starts a multipart upload and returns its id. */
  createMultipart(key: string, contentType: string): Promise<string>;
  presignPart(key: string, uploadId: string, partNumber: number, expiresInSeconds: number): Promise<string>;
  /** Every part the bucket holds for this upload (all pages), or `null` when the upload no longer exists (completed, aborted, expired). */
  listParts(key: string, uploadId: string): Promise<UploadedPart[] | null>;
  completeMultipart(key: string, uploadId: string, parts: { partNumber: number; etag: string }[]): Promise<void>;
  abortMultipart(key: string, uploadId: string): Promise<void>;
  /** The stored object's size, or `null` when there is none. Never throws for "not found". */
  head(key: string): Promise<{ size: number } | null>;
  /** The whole object, or the first `bytes` of it. `null` when there is none. */
  get(key: string, firstBytes?: number): Promise<Buffer | null>;
  /** Copies a staged object to its final key (read, then write: the token that reads the private bucket need not be able to copy across). */
  copyToFinal(srcKey: string, dstKey: string, contentType: string): Promise<void>;
  /** Best effort and idempotent: a key that is not there is not an error. */
  remove(keys: string[]): Promise<void>;
}

/** What a verified photo or video is, as the injected decoder sees it (`sharp` lives in `apps/api`, so the package takes it as a dependency). */
export interface ImageInspection {
  /** The decoder's format name: `jpeg`, `png` or `webp`. */
  format: string;
  phash: string;
  width: number;
  height: number;
  is_blank: boolean;
}

export interface ImportMediaDeps {
  storage: ImportStorage;
  /** Decodes an image. Throws when `bytes` are not one. */
  inspectImage(bytes: Buffer): Promise<ImageInspection>;
}
