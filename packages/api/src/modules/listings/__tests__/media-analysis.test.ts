/**
 * S3.2: the perceptual hash and the blank test (`media-analysis.ts`). Synthetic 32 x 32 thumbnails, so no image library is needed.
 */
import { describe, expect, it } from 'vitest';

import {
  analyzeThumbnail, hammingDistance, isBlankImage, perceptualHash, PHASH_MATCH_DISTANCE, PHASH_SIZE,
} from '../media-analysis';

const N = PHASH_SIZE;
/** Deterministic pseudo-random 0..255 values. */
function noise(seed: number, n = N * N): number[] {
  let s = seed;
  return Array.from({ length: n }, () => ((s = (s * 1664525 + 1013904223) % 4294967296) >>> 24));
}
const make = (f: (x: number, y: number) => number): number[] =>
  Array.from({ length: N * N }, (_, i) => Math.max(0, Math.min(255, Math.round(f(i % N, Math.floor(i / N))))));

// Scenes with structure at different scales, each with its own fixed texture (a real photo has detail at every frequency; a
// bare gradient has none, and its hash would hang on rounding noise, which says nothing about photos).
const textured = (seed: number, f: (x: number, y: number) => number): number[] => {
  const grain = noise(seed);
  return make((x, y) => f(x, y) * 0.8 + 20 + (grain[y * N + x]! / 255) * 25);
};
const scenes: Record<string, number[]> = {
  horizontalGradient: textured(11, (x) => (x / (N - 1)) * 255),
  verticalGradient: textured(12, (_, y) => (y / (N - 1)) * 255),
  checker: textured(13, (x, y) => (((x >> 2) + (y >> 2)) % 2 ? 230 : 25)),
  disc: textured(14, (x, y) => (Math.hypot(x - 16, y - 16) < 9 ? 220 : 40)),
  stripes: textured(15, (x) => (Math.floor(x / 3) % 2 ? 210 : 60)),
  diagonal: textured(16, (x, y) => ((x + y) / (2 * (N - 1))) * 255),
  cross: textured(17, (x, y) => (Math.abs(x - 16) < 3 || Math.abs(y - 16) < 3 ? 235 : 50)),
  blobs: textured(18, (x, y) => 127 + 100 * Math.sin(x / 4) * Math.cos(y / 5)),
};

describe('perceptualHash', () => {
  it('is 16 lowercase hex characters', () => {
    for (const px of Object.values(scenes)) expect(perceptualHash(px)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('is deterministic', () => {
    expect(perceptualHash(scenes.disc!)).toBe(perceptualHash([...scenes.disc!]));
  });

  it('refuses a thumbnail of the wrong size', () => {
    expect(() => perceptualHash(new Array(100).fill(0))).toThrow(/expected 1024 pixels/);
  });

  it('survives a brightness change, a contrast change and mild noise (the same photo, re-encoded)', () => {
    for (const [name, px] of Object.entries(scenes)) {
      const base = perceptualHash(px);
      const brighter = px.map((v) => Math.round(v * 0.9 + 25)); // brighter without clipping
      const lowContrast = px.map((v) => Math.round(128 + (v - 128) * 0.8));
      const jitter = noise(99).map((v) => (v % 5) - 2);
      const noisy = px.map((v, i) => Math.max(0, Math.min(255, v + jitter[i]!)));
      expect(hammingDistance(base, perceptualHash(brighter)), `${name} brighter`).toBeLessThanOrEqual(PHASH_MATCH_DISTANCE);
      expect(hammingDistance(base, perceptualHash(lowContrast)), `${name} contrast`).toBeLessThanOrEqual(PHASH_MATCH_DISTANCE);
      expect(hammingDistance(base, perceptualHash(noisy)), `${name} noise`).toBeLessThanOrEqual(PHASH_MATCH_DISTANCE);
    }
  });

  it('keeps different photos far apart', () => {
    const names = Object.keys(scenes);
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        const d = hammingDistance(perceptualHash(scenes[names[i]!]!), perceptualHash(scenes[names[j]!]!));
        expect(d, `${names[i]} vs ${names[j]}`).toBeGreaterThan(PHASH_MATCH_DISTANCE);
      }
    }
  });
});

describe('hammingDistance', () => {
  it('counts differing bits', () => {
    expect(hammingDistance('0000000000000000', '0000000000000000')).toBe(0);
    expect(hammingDistance('0000000000000000', 'ffffffffffffffff')).toBe(64);
    expect(hammingDistance('0123456789abcdef', '0123456789abcdee')).toBe(1);
    expect(hammingDistance('f000000000000000', '0000000000000001')).toBe(5);
  });

  it('is symmetric and refuses a malformed hash', () => {
    expect(hammingDistance('00ff00ff00ff00ff', 'ff00ff00ff00ff00')).toBe(hammingDistance('ff00ff00ff00ff00', '00ff00ff00ff00ff'));
    expect(() => hammingDistance('abc', 'abc')).toThrow();
  });
});

describe('isBlankImage', () => {
  it('flags a flat colour, black, white or grey', () => {
    for (const v of [0, 128, 255]) expect(isBlankImage(new Array(N * N).fill(v))).toBe(true);
  });
  it('flags a nearly flat picture (compression noise of a blank upload)', () => {
    expect(isBlankImage(noise(3).map((v) => 120 + (v % 3)))).toBe(true);
  });
  it('does not flag a photo', () => {
    for (const px of Object.values(scenes)) expect(isBlankImage(px)).toBe(false);
  });
  it('treats an empty thumbnail as blank', () => {
    expect(isBlankImage([])).toBe(true);
  });
});

describe('analyzeThumbnail', () => {
  it('combines the decoder\'s size with the hash and the blank flag', () => {
    expect(analyzeThumbnail({ width: 1600, height: 1200 }, scenes.disc!)).toEqual({
      phash: perceptualHash(scenes.disc!), width: 1600, height: 1200, is_blank: false,
    });
    expect(analyzeThumbnail({ width: 800, height: 600 }, new Array(N * N).fill(200)).is_blank).toBe(true);
  });
});
