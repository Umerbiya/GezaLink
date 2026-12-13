/**
 * The rule every "the upload is done" step applies to what a client PUT (R2.3, AUD-030).
 *
 * A presigned PUT cannot cap `Content-Length`, so the size a client declared when it asked for a slot proves nothing: the only
 * truth is a HEAD on the object afterwards. This file is that rule, pure (no storage import), so each flow can inject its own
 * `size` and `remove` (a fake in a unit test, `storageObjectSize` / `deleteStorageObjects` in production) and a test mock of the
 * storage module cannot knock it out.
 *
 * Fail-closed, like `storageObjectExists`: `size` returns `null` for an object that is absent AND for a HEAD that errored, and
 * both mean "cannot confirm", which every caller turns into its own "not uploaded" refusal. Nothing is deleted on `missing`.
 */

/** A declared size may differ from the object's by this much before it counts as a different file (headers, rounding). */
export const UPLOAD_SIZE_TOLERANCE_BYTES = 1024;

export type UploadSizeVerdict = 'ok' | 'missing' | 'file_too_large';

/** One object: `actual` is the HEAD result (`null` = cannot confirm). `declared` is the size the client announced, when there is one. */
export function judgeUploadSize(actual: number | null, maxBytes: number, declared?: number | null): UploadSizeVerdict {
  if (actual === null || !Number.isFinite(actual)) return 'missing';
  if (!(actual > 0) || actual > maxBytes) return 'file_too_large';
  if (declared != null && Math.abs(actual - declared) > UPLOAD_SIZE_TOLERANCE_BYTES) return 'file_too_large';
  return 'ok';
}

export interface UploadCheckOptions {
  /** The cap of this kind of file. */
  maxBytes: number;
  /** HEAD one key: its size, or `null` when absent or unknown. Must not throw (a throw is treated as `null`). */
  size(key: string): Promise<number | null>;
  /** Best-effort removal of the refused objects. Not called when nothing is oversized, and never awaited past a failure. */
  remove(keys: string[]): Promise<void>;
  /** Sizes the client declared, by key, for the flows that know one. */
  declared?: Readonly<Record<string, number>>;
}

/**
 * HEADs every key in parallel. `file_too_large` when any object is over the cap or off its declared size (those objects are
 * removed), else `missing` when any could not be confirmed, else `ok`. An oversize wins over a missing one: the refusal that
 * names the file's fault is the one the person can act on.
 */
export async function checkUploadedObjects(keys: readonly string[], opts: UploadCheckOptions): Promise<UploadSizeVerdict> {
  const sizes = await Promise.all(keys.map((k) => opts.size(k).catch(() => null)));
  const verdicts = sizes.map((s, i) => judgeUploadSize(s, opts.maxBytes, opts.declared?.[keys[i]!]));
  const refused = keys.filter((_, i) => verdicts[i] === 'file_too_large');
  if (refused.length > 0) {
    await opts.remove([...refused]).catch(() => {});
    return 'file_too_large';
  }
  return verdicts.includes('missing') ? 'missing' : 'ok';
}
