/**
 * R2.3 (AUD-030): the pure rule behind every "the upload is done" step. The per-flow tests (receipt, evidence, chat, photo) prove each
 * flow calls it; this proves the rule itself, with a fake bucket.
 */
import { describe, expect, it } from 'vitest';

import { checkUploadedObjects, judgeUploadSize, UPLOAD_SIZE_TOLERANCE_BYTES } from '../storage/upload-size';

const MB = 1024 * 1024;

describe('judgeUploadSize', () => {
  it('accepts a normal size, and exactly the cap', () => {
    expect(judgeUploadSize(1024, 8 * MB)).toBe('ok');
    expect(judgeUploadSize(8 * MB, 8 * MB)).toBe('ok');
  });

  it('refuses one byte over the cap, and an empty object', () => {
    expect(judgeUploadSize(8 * MB + 1, 8 * MB)).toBe('file_too_large');
    expect(judgeUploadSize(0, 8 * MB)).toBe('file_too_large');
  });

  it('reads null (absent, or a HEAD that failed) as "cannot confirm", never as small enough', () => {
    expect(judgeUploadSize(null, 8 * MB)).toBe('missing');
    expect(judgeUploadSize(Number.NaN, 8 * MB)).toBe('missing');
  });

  it('refuses a size that differs from the declared one beyond the tolerance, either way', () => {
    expect(judgeUploadSize(2_000_000, 8 * MB, 2_000_000)).toBe('ok');
    expect(judgeUploadSize(2_000_000 + UPLOAD_SIZE_TOLERANCE_BYTES, 8 * MB, 2_000_000)).toBe('ok');
    expect(judgeUploadSize(2_000_000 + UPLOAD_SIZE_TOLERANCE_BYTES + 1, 8 * MB, 2_000_000)).toBe('file_too_large');
    expect(judgeUploadSize(1_000_000, 8 * MB, 2_000_000)).toBe('file_too_large');
    expect(judgeUploadSize(1_000_000, 8 * MB, null)).toBe('ok');
  });
});

function bucket(sizes: Record<string, number | null | 'throw'>) {
  const removed: string[][] = [];
  const asked: string[] = [];
  return {
    removed,
    asked,
    size: async (k: string) => {
      asked.push(k);
      const v = sizes[k];
      if (v === 'throw') throw new Error('network');
      return v ?? null;
    },
    remove: async (keys: string[]) => {
      removed.push(keys);
    },
  };
}

describe('checkUploadedObjects', () => {
  it('ok when every object is within the cap, and nothing is removed', async () => {
    const b = bucket({ a: 10, b: 20 });
    expect(await checkUploadedObjects(['a', 'b'], { maxBytes: 100, size: b.size, remove: b.remove })).toBe('ok');
    expect(b.removed).toEqual([]);
    expect(b.asked.sort()).toEqual(['a', 'b']);
  });

  it('file_too_large removes only the offending objects', async () => {
    const b = bucket({ a: 10, b: 101, c: 5 });
    expect(await checkUploadedObjects(['a', 'b', 'c'], { maxBytes: 100, size: b.size, remove: b.remove })).toBe('file_too_large');
    expect(b.removed).toEqual([['b']]);
  });

  it('a size that differs from the declared one is refused and removed', async () => {
    const b = bucket({ a: 50 });
    expect(await checkUploadedObjects(['a'], { maxBytes: 100_000, size: b.size, remove: b.remove, declared: { a: 5_000 } })).toBe('file_too_large');
    expect(b.removed).toEqual([['a']]);
  });

  it('missing when an object is absent, and nothing is removed (nothing proves it is oversized)', async () => {
    const b = bucket({ a: 10 });
    expect(await checkUploadedObjects(['a', 'gone'], { maxBytes: 100, size: b.size, remove: b.remove })).toBe('missing');
    expect(b.removed).toEqual([]);
  });

  it('a storage error is "missing" (fail-closed), and nothing is removed', async () => {
    const b = bucket({ a: 'throw' });
    expect(await checkUploadedObjects(['a'], { maxBytes: 100, size: b.size, remove: b.remove })).toBe('missing');
    expect(b.removed).toEqual([]);
  });

  it('an oversized object wins over a missing one', async () => {
    const b = bucket({ big: 500 });
    expect(await checkUploadedObjects(['big', 'gone'], { maxBytes: 100, size: b.size, remove: b.remove })).toBe('file_too_large');
    expect(b.removed).toEqual([['big']]);
  });

  it('a failing removal does not change the verdict', async () => {
    const b = bucket({ big: 500 });
    const verdict = await checkUploadedObjects(['big'], {
      maxBytes: 100,
      size: b.size,
      remove: async () => {
        throw new Error('r2 down');
      },
    });
    expect(verdict).toBe('file_too_large');
  });

  it('HEADs every key in parallel (no key waits for the one before it)', async () => {
    let inFlight = 0;
    let peak = 0;
    const size = async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return 10;
    };
    await checkUploadedObjects(['a', 'b', 'c', 'd', 'e'], { maxBytes: 100, size, remove: async () => {} });
    expect(peak).toBe(5);
  });
});
