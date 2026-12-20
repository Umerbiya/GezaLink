/**
 * `imports` — the media pipeline for one file: declare, upload (single PUT or resumable multipart), verify, copy and attach. Every step is
 * idempotent on a stable key and can be repeated after a crash or a dropped connection without a second copy of anything:
 *
 *  - declare: the same name and size gives the same media row (`_import_media_declare`);
 *  - multipart: the parts that are already in the bucket are asked of the bucket (`ListParts`), and the upload completes from that list,
 *    never from what the browser says it sent;
 *  - verify: a pure function of the stored bytes (SHA-256, decode, perceptual hash, container), recorded through a door that repeats cleanly;
 *  - attach: the final key is derived from ids only, so a repeated copy overwrites the same object, and the door's unique `import_media_id`
 *    keeps it from being attached twice.
 *
 * The browser never receives an upload id, a key it did not ask for, or a way to write outside `imports/<batch>/`: every URL is signed here,
 * for a key the database minted.
 */
import { createHash } from 'node:crypto';

import { DomainError } from '../../core';
import type { Actor } from '../../core';
import { sniffVideoContainer, VIDEO_SNIFF_BYTES } from '../../storage/video-sniff';
import { IMPORT_MAX_PHOTO_BYTES, IMPORT_MAX_VIDEO_BYTES, type ImportMediaState, type ImportMediaType } from './rules';
import {
  attachImportMedia, declareImportMedia, discardImportMedia, getImportMedia, getImportMediaFinalKey, markImportMediaUploaded,
  recordImportMediaVerification, setImportMediaUploadId,
} from './service';
import type { ImportMediaFacts } from './service';
import type { RunTx } from './run-tx';
import { IMPORT_PART_BYTES, IMPORT_URL_TTL_SECONDS } from './storage-port';
import type { ImportMediaDeps, ImportStorage } from './storage-port';


const IMAGE_FORMATS: Record<string, string> = { jpg: 'jpeg', png: 'png', webp: 'webp' };

export type UploadPlan =
  | { mode: 'none' }
  | { mode: 'single'; url: string; content_type: string }
  | { mode: 'multipart'; part_size: number; part_count: number; parts_done: { part_number: number; size: number }[] };

export interface StartedUpload {
  media_id: string;
  staging_key: string;
  state: ImportMediaState;
  /** The same file was declared before: this is its row, with whatever progress it made. */
  existing: boolean;
  upload: UploadPlan;
  error_code: string | null;
}

export const partCount = (bytes: number): number => Math.max(1, Math.ceil(bytes / IMPORT_PART_BYTES));

/**
 * Declares a file and says how to upload it. A photo, or a video of one part or less, is a single presigned PUT. A larger video is a
 * multipart upload: a fresh one, or the existing one with the parts the bucket already holds, so a dropped connection resumes where it stopped.
 * A file that is already uploaded, verified or attached needs no upload (`mode: 'none'`); a rejected one comes back with its code.
 */
export async function startImportUpload(
  run: RunTx,
  actor: Actor,
  storage: ImportStorage,
  input: { row_id: string; content_type: ImportMediaType; file_name: string; size_bytes: number; position?: number | null; is_cover?: boolean },
): Promise<StartedUpload> {
  const d = await run((tx) => declareImportMedia(tx, actor, input));
  const base = { media_id: d.media_id, staging_key: d.staging_key, state: d.state, existing: d.existing, error_code: null as string | null };
  if (d.state !== 'declared') {
    const m = d.state === 'rejected' ? await run((tx) => getImportMedia(tx, actor, d.media_id)) : null;
    return { ...base, error_code: m?.error_code ?? null, upload: { mode: 'none' } };
  }
  if (input.size_bytes <= IMPORT_PART_BYTES) {
    const url = await storage.presignPut(d.staging_key, input.content_type, IMPORT_URL_TTL_SECONDS);
    return { ...base, upload: { mode: 'single', url, content_type: input.content_type } };
  }

  const facts = await run((tx) => getImportMedia(tx, actor, d.media_id));
  let uploadId = facts.upload_id;
  let done: { part_number: number; size: number }[] = [];
  if (uploadId) {
    const parts = await storage.listParts(facts.staging_key, uploadId);
    if (parts) done = parts.map((p) => ({ part_number: p.partNumber, size: p.size }));
    else uploadId = null; // the upload expired or was completed elsewhere: start again
  }
  if (!uploadId) {
    uploadId = await storage.createMultipart(facts.staging_key, facts.content_type);
    const created = uploadId;
    await run((tx) => setImportMediaUploadId(tx, actor, { media_id: facts.id, upload_id: created }));
  }
  return { ...base, upload: { mode: 'multipart', part_size: IMPORT_PART_BYTES, part_count: partCount(facts.declared_bytes), parts_done: done } };
}

/** Fresh URLs for the parts the browser still has to send. A URL is never reused after it has expired: the browser asks again. */
export async function signImportParts(
  run: RunTx,
  actor: Actor,
  storage: ImportStorage,
  input: { media_id: string; part_numbers: number[] },
): Promise<{ part_number: number; url: string }[]> {
  const m = await run((tx) => getImportMedia(tx, actor, input.media_id));
  if (m.state !== 'declared' || !m.upload_id) throw new DomainError('import_media_wrong_state');
  const count = partCount(m.declared_bytes);
  const wanted = [...new Set(input.part_numbers)];
  if (wanted.length === 0 || wanted.length > count || wanted.some((n) => !Number.isInteger(n) || n < 1 || n > count)) throw new DomainError('invalid_input', { detail: 'part_numbers' });
  return Promise.all(wanted.map(async (n) => ({ part_number: n, url: await storage.presignPart(m.staging_key, m.upload_id!, n, IMPORT_URL_TTL_SECONDS) })));
}

export type CompletedUpload =
  | { state: 'uploaded' | 'rejected'; size_bytes: number; error_code: string | null }
  /** Nothing was recorded: the upload is not whole. `missing_parts` lists parts to send again; `problem` says why. */
  | { state: 'declared'; problem: 'object_missing' | 'size_mismatch' | 'parts_missing'; missing_parts: number[] };

/**
 * Closes the upload and records what the bucket holds. A multipart upload is completed from the bucket's own part list; an object that is
 * missing or whose size differs from the declared one is not accepted (the browser retries the PUT, which overwrites). A file over its
 * limit is rejected here and its object removed.
 */
export async function completeImportUpload(run: RunTx, actor: Actor, storage: ImportStorage, mediaId: string): Promise<CompletedUpload> {
  const m = await run((tx) => getImportMedia(tx, actor, mediaId));
  if (m.state === 'uploaded' || m.state === 'rejected') return { state: m.state, size_bytes: m.size_bytes ?? 0, error_code: m.error_code };
  if (m.state !== 'declared') throw new DomainError('import_media_wrong_state');

  if (m.upload_id) {
    const parts = await storage.listParts(m.staging_key, m.upload_id);
    if (parts) {
      const count = partCount(m.declared_bytes);
      const have = new Map(parts.map((p) => [p.partNumber, p]));
      const missing: number[] = [];
      for (let n = 1; n <= count; n++) {
        const expected = n < count ? IMPORT_PART_BYTES : m.declared_bytes - IMPORT_PART_BYTES * (count - 1);
        if (have.get(n)?.size !== expected) missing.push(n);
      }
      if (missing.length > 0 || parts.length !== count) return { state: 'declared', problem: 'parts_missing', missing_parts: missing };
      await storage.completeMultipart(m.staging_key, m.upload_id, parts.map((p) => ({ partNumber: p.partNumber, etag: p.etag })));
    }
    // `parts === null`: the upload was already completed (a retry after the response was lost); the object is checked below
  }

  const head = await storage.head(m.staging_key);
  if (!head) return { state: 'declared', problem: 'object_missing', missing_parts: m.upload_id ? [...Array(partCount(m.declared_bytes)).keys()].map((i) => i + 1) : [] };
  if (head.size !== m.declared_bytes) return { state: 'declared', problem: 'size_mismatch', missing_parts: [] };
  const state = await run((tx) => markImportMediaUploaded(tx, actor, { media_id: m.id, size_bytes: head.size }));
  if (state === 'rejected') {
    await storage.remove([m.staging_key]);
    return { state: 'rejected', size_bytes: head.size, error_code: 'file_too_large' };
  }
  return { state: 'uploaded', size_bytes: head.size, error_code: null };
}

/** Throws away an upload that was started and never finished, so the bucket does not keep its parts. Best effort. */
export async function abortImportUpload(run: RunTx, actor: Actor, storage: ImportStorage, mediaId: string): Promise<void> {
  const m = await run((tx) => getImportMedia(tx, actor, mediaId));
  if (m.upload_id && m.state === 'declared') {
    await storage.abortMultipart(m.staging_key, m.upload_id).catch(() => undefined);
    await run((tx) => setImportMediaUploadId(tx, actor, { media_id: m.id, upload_id: null }));
  }
}

export interface VerifiedMedia {
  state: 'verified' | 'rejected';
  error_code: string | null;
}

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/**
 * Reads the stored object and records what it is: its SHA-256, and for a photo its decoded size, perceptual hash and blankness, for a
 * video its real container (the first bytes, never the extension or the declared type). A photo that is not an image, or is a different
 * format from its extension, and a video that is not a video are rejected with a code. A repeated call returns the recorded result.
 */
export async function verifyImportMedia(run: RunTx, actor: Actor, deps: ImportMediaDeps, mediaId: string): Promise<VerifiedMedia> {
  const m = await run((tx) => getImportMedia(tx, actor, mediaId));
  if (m.state === 'verified' || m.state === 'attached') return { state: 'verified', error_code: null };
  if (m.state === 'rejected') return { state: 'rejected', error_code: m.error_code };
  if (m.state !== 'uploaded') throw new DomainError('import_media_wrong_state');

  const cap = m.kind === 'image' ? IMPORT_MAX_PHOTO_BYTES : IMPORT_MAX_VIDEO_BYTES;
  const bytes = await deps.storage.get(m.staging_key);
  if (!bytes) throw new DomainError('import_object_missing');
  const size = bytes.byteLength;
  const hash = sha256(bytes);
  const reject = async (error: string): Promise<VerifiedMedia> => {
    const state = await run((tx) => recordImportMediaVerification(tx, actor, { media_id: m.id, sha256: hash, size_bytes: Math.max(size, 1), error }));
    return { state, error_code: error };
  };
  if (size > cap) return reject('file_too_large');
  if (size < 1) return reject('empty_file');

  if (m.kind === 'video') {
    const container = sniffVideoContainer(bytes.subarray(0, VIDEO_SNIFF_BYTES));
    if (!container) return reject('not_a_video');
    const state = await run((tx) => recordImportMediaVerification(tx, actor, { media_id: m.id, sha256: hash, size_bytes: size, container }));
    return { state, error_code: state === 'rejected' ? 'video_container_mismatch' : null };
  }

  let image;
  try {
    image = await deps.inspectImage(bytes);
  } catch {
    return reject('not_an_image');
  }
  if (image.format !== IMAGE_FORMATS[m.ext]) return reject('image_type_mismatch');
  const state = await run((tx) =>
    recordImportMediaVerification(tx, actor, {
      media_id: m.id, sha256: hash, size_bytes: size, phash: image.phash, width: image.width, height: image.height, is_blank: image.is_blank,
    }),
  );
  return { state, error_code: state === 'rejected' ? 'duplicate_media' : null };
}

export interface AttachedMedia {
  listing_media_id: string;
  final_key: string;
  repeated: boolean;
}

/**
 * Copies a verified file to its final key and attaches it to the row's listing. The copy comes first and the door second: a door that refuses
 * (the listing was submitted, the photo limit, the same bytes already on the listing) removes the copy it just made and throws, so a refused
 * attach leaves no public object behind; a crash between the two leaves an object at a key derived from ids, which the retry overwrites and
 * `media-reconcile` would sweep if nothing ever attached it.
 */
export async function attachImportMediaFile(run: RunTx, actor: Actor, deps: ImportMediaDeps, mediaId: string): Promise<AttachedMedia> {
  const m: ImportMediaFacts = await run((tx) => getImportMedia(tx, actor, mediaId));
  if (m.state === 'attached' && m.final_key) {
    const again = await run((tx) => attachImportMedia(tx, actor, mediaId));
    return { listing_media_id: again.listing_media_id, final_key: m.final_key, repeated: true };
  }
  if (m.state !== 'verified') throw new DomainError('import_media_wrong_state');
  const finalKey = await run((tx) => getImportMediaFinalKey(tx, actor, mediaId));
  await deps.storage.copyToFinal(m.staging_key, finalKey, m.content_type); // outside any transaction: a large copy outlives Prisma's five seconds
  try {
    const out = await run((tx) => attachImportMedia(tx, actor, mediaId));
    return { listing_media_id: out.listing_media_id, final_key: finalKey, repeated: false };
  } catch (e) {
    await deps.storage.remove([finalKey]).catch(() => undefined);
    throw e;
  }
}

/** Discards a file and removes its staged object. The database row goes first, so a failed delete leaves only an orphan object for the cleanup cron. */
export async function discardImportMediaFile(run: RunTx, actor: Actor, storage: ImportStorage, mediaId: string): Promise<void> {
  const m = await run((tx) => getImportMedia(tx, actor, mediaId));
  if (m.state === 'attached') throw new DomainError('import_media_attached');
  await run((tx) => discardImportMedia(tx, actor, mediaId));
  if (m.upload_id) await storage.abortMultipart(m.staging_key, m.upload_id).catch(() => undefined);
  await storage.remove([m.staging_key]).catch(() => undefined);
}
