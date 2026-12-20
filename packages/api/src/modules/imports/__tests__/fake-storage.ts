/** An in-memory `ImportStorage` with real multipart semantics (parts, `ListParts`, completion), and a deterministic stand-in for the image decoder. */
import { createHash } from 'node:crypto';

import { IMPORT_PART_BYTES } from '../storage-port';
import type { ImageInspection, ImportMediaDeps, ImportStorage, UploadedPart } from '../storage-port';

export interface FakeStorage extends ImportStorage {
  objects: Map<string, Buffer>;
  uploads: Map<string, { key: string; parts: Map<number, Buffer> }>;
  calls: { createMultipart: number; copyToFinal: number; remove: string[][]; completeMultipart: number };
  /** What the browser does with a presigned single PUT. */
  put(key: string, bytes: Buffer): void;
  /** What the browser does with a presigned part URL. Returns the ETag. */
  putPart(uploadId: string, partNumber: number, bytes: Buffer): string;
  expire(uploadId: string): void;
}

export function fakeStorage(): FakeStorage {
  const objects = new Map<string, Buffer>();
  const uploads = new Map<string, { key: string; parts: Map<number, Buffer> }>();
  const calls = { createMultipart: 0, copyToFinal: 0, remove: [] as string[][], completeMultipart: 0 };
  let seq = 0;
  const etag = (b: Buffer) => `"${createHash('md5').update(b).digest('hex')}"`;
  return {
    objects, uploads, calls,
    put: (key, bytes) => void objects.set(key, bytes),
    putPart(uploadId, partNumber, bytes) {
      const u = uploads.get(uploadId);
      if (!u) throw new Error('NoSuchUpload');
      u.parts.set(partNumber, bytes);
      return etag(bytes);
    },
    expire: (uploadId) => void uploads.delete(uploadId),
    async presignPut(key) { return `memory://put/${key}`; },
    async createMultipart(key) {
      calls.createMultipart++;
      const id = `upload-${++seq}`;
      uploads.set(id, { key, parts: new Map() });
      return id;
    },
    async presignPart(key, uploadId, n) { return `memory://part/${uploadId}/${n}/${key}`; },
    async listParts(_key, uploadId): Promise<UploadedPart[] | null> {
      const u = uploads.get(uploadId);
      if (!u) return null;
      return [...u.parts].sort((a, b) => a[0] - b[0]).map(([partNumber, b]) => ({ partNumber, size: b.byteLength, etag: etag(b) }));
    },
    async completeMultipart(key, uploadId, parts) {
      calls.completeMultipart++;
      const u = uploads.get(uploadId);
      if (!u) throw new Error('NoSuchUpload');
      const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
      for (const p of sorted) if (etag(u.parts.get(p.partNumber)!) !== p.etag) throw new Error('InvalidPart');
      objects.set(key, Buffer.concat(sorted.map((p) => u.parts.get(p.partNumber)!)));
      uploads.delete(uploadId);
    },
    async abortMultipart(_key, uploadId) { uploads.delete(uploadId); },
    async head(key) { const o = objects.get(key); return o ? { size: o.byteLength } : null; },
    async get(key, firstBytes) {
      const o = objects.get(key);
      if (!o) return null;
      return firstBytes ? o.subarray(0, firstBytes) : o;
    },
    async copyToFinal(src, dst) {
      calls.copyToFinal++;
      const o = objects.get(src);
      if (!o) throw new Error('staged object is gone');
      objects.set(dst, Buffer.from(o));
    },
    async remove(keys) { calls.remove.push(keys); for (const k of keys) objects.delete(k); },
  };
}

/** A "photo" the fake decoder understands: a format tag, then a label that makes its bytes (and so its hash) unique. */
export const photo = (label: string, format: 'jpeg' | 'png' | 'webp' = 'jpeg'): Buffer => Buffer.from(`FAKE:${format}:${label}`);
export const mp4 = (size = 64): Buffer => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(Math.max(size - 12, 0), 1)]);
export const webm = (size = 64): Buffer => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(Math.max(size - 4, 8), 2)]);

export function fakeDeps(storage: FakeStorage = fakeStorage()): ImportMediaDeps & { storage: FakeStorage } {
  return {
    storage,
    async inspectImage(bytes): Promise<ImageInspection> {
      const m = /^FAKE:(jpeg|png|webp):/.exec(bytes.subarray(0, 16).toString('latin1'));
      if (!m) throw new Error('not an image');
      return { format: m[1]!, phash: createHash('sha256').update(bytes).digest('hex').slice(0, 16), width: 1600, height: 1200, is_blank: false };
    },
  };
}

export { IMPORT_PART_BYTES };
