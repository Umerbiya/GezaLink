/**
 * `listings` — what the `listing_media.analyze` job computes from a photo (S3.2): a perceptual hash, and whether the picture is
 * blank. Pure arithmetic on a small grayscale thumbnail, so the job (`apps/api/src/jobs`, which owns the image decoding with
 * `sharp`) and the unit tests share one implementation, and no image library is needed here.
 *
 * The hash is the classic pHash: a 32 x 32 grayscale thumbnail, its 2-D DCT, the 8 x 8 block of the lowest frequencies, and
 * one bit per coefficient (above or below the median of that block, the DC term left out). Two photos of the same scene
 * differ in a few bits whatever the compression, the watermark or a small crop; unrelated photos differ in about half of them.
 * Stored as 16 lowercase hex characters (`listing_media.phash`); SQL compares them with `bit_count(a # b)`.
 */

/** Side of the thumbnail the job hands in. */
export const PHASH_SIZE = 32;
const LOW = 8;

/** A hash within this many bits (of 64) of another is "the same photo" (`_photo_duplicate_counts` default). */
export const PHASH_MATCH_DISTANCE = 6;

/** Below this standard deviation of the 0..255 luminance, a picture is one flat colour: blank. */
export const BLANK_STDDEV = 4;

// cos((2x + 1) * u * pi / (2N)) for u < LOW, x < N
const COS: number[][] = Array.from({ length: LOW }, (_, u) =>
  Array.from({ length: PHASH_SIZE }, (_, x) => Math.cos(((2 * x + 1) * u * Math.PI) / (2 * PHASH_SIZE))),
);

/**
 * pHash of a `PHASH_SIZE` x `PHASH_SIZE` grayscale thumbnail (row-major, 0..255). Throws on any other length, because a
 * hash of the wrong thumbnail is a silent wrong answer.
 */
export function perceptualHash(gray: ArrayLike<number>): string {
  if (gray.length !== PHASH_SIZE * PHASH_SIZE) throw new Error(`perceptualHash: expected ${PHASH_SIZE * PHASH_SIZE} pixels, got ${gray.length}`);
  // Rows first: tmp[y][u] = sum_x gray[y][x] * cos(x, u), only the LOW columns that survive.
  const tmp: number[][] = Array.from({ length: PHASH_SIZE }, () => new Array<number>(LOW).fill(0));
  for (let y = 0; y < PHASH_SIZE; y++) {
    for (let u = 0; u < LOW; u++) {
      let sum = 0;
      for (let x = 0; x < PHASH_SIZE; x++) sum += gray[y * PHASH_SIZE + x]! * COS[u]![x]!;
      tmp[y]![u] = sum;
    }
  }
  const coeffs: number[] = [];
  for (let v = 0; v < LOW; v++) {
    for (let u = 0; u < LOW; u++) {
      let sum = 0;
      for (let y = 0; y < PHASH_SIZE; y++) sum += tmp[y]![u]! * COS[v]![y]!;
      coeffs.push(sum);
    }
  }
  const sorted = coeffs.slice(1).sort((a, b) => a - b); // the DC term is the average brightness, not the structure
  const median = sorted[Math.floor(sorted.length / 2)]!;
  let hex = '';
  for (let nibble = 0; nibble < 16; nibble++) {
    let v = 0;
    for (let b = 0; b < 4; b++) v = (v << 1) | (coeffs[nibble * 4 + b]! > median ? 1 : 0);
    hex += v.toString(16);
  }
  return hex;
}

/** Number of differing bits between two 16-hex-character hashes (SQL: `bit_count(a # b)`). */
export function hammingDistance(a: string, b: string): number {
  if (a.length !== 16 || b.length !== 16) throw new Error('hammingDistance: hashes are 16 hex characters');
  let bits = 0;
  for (let i = 0; i < 16; i++) {
    let x = parseInt(a[i]!, 16) ^ parseInt(b[i]!, 16);
    while (x) {
      bits += x & 1;
      x >>= 1;
    }
  }
  return bits;
}

/** True when the picture is one flat colour (a blank upload, a failed capture). */
export function isBlankImage(gray: ArrayLike<number>): boolean {
  const n = gray.length;
  if (n === 0) return true;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += gray[i]!;
  const mean = sum / n;
  let sq = 0;
  for (let i = 0; i < n; i++) sq += (gray[i]! - mean) ** 2;
  return Math.sqrt(sq / n) < BLANK_STDDEV;
}

/** What the job stores on a `listing_media` row. */
export interface MediaAnalysis {
  phash: string;
  width: number;
  height: number;
  is_blank: boolean;
}

/** Combines the decoder's output (true pixel size, the thumbnail) into the stored analysis. */
export function analyzeThumbnail(size: { width: number; height: number }, gray: ArrayLike<number>): MediaAnalysis {
  return { phash: perceptualHash(gray), width: size.width, height: size.height, is_blank: isBlankImage(gray) };
}
