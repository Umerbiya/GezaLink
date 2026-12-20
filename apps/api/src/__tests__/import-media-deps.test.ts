/**
 * The decoder the import's media verification runs: real `sharp` over synthetic pictures. What is proved is what verification relies on:
 * the format is the file's real one (so a PNG renamed `.jpg`, or an SVG, is not mistaken for what its name says), the hash is the listing
 * photo checks' own, and something that is not an image throws.
 */
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@Gezalink/database', () => ({ prisma: {} }));
vi.mock('@Gezalink/api/storage', () => ({ getStorageObject: vi.fn(), storageObjectSize: vi.fn() }));

import { hammingDistance, PHASH_MATCH_DISTANCE } from '@Gezalink/api/modules/listings';
import { analyzeImage } from '../jobs/analyze-media.ts';
import { inspectImage } from '../imports/deps.ts';

const scene = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200"><rect width="1600" height="1200" fill="#d8c8a8"/>` +
    `<rect x="100" y="80" width="700" height="500" fill="#304050"/><circle cx="1100" cy="700" r="300" fill="#aa6644"/></svg>`,
);

describe('inspectImage', () => {
  it('names the real format and reads the size, hash and blankness', async () => {
    const png = await sharp(scene).png().toBuffer();
    const jpeg = await sharp(scene).jpeg().toBuffer();
    const webp = await sharp(scene).webp().toBuffer();
    expect(await inspectImage(png)).toMatchObject({ format: 'png', width: 1600, height: 1200, is_blank: false });
    expect((await inspectImage(jpeg)).format).toBe('jpeg');
    expect((await inspectImage(webp)).format).toBe('webp');
    expect((await inspectImage(png)).phash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('is the listing checks\' own hash, so the same picture in another format is a duplicate', async () => {
    const png = await sharp(scene).png().toBuffer();
    const jpeg = await sharp(scene).jpeg({ quality: 40 }).toBuffer();
    const a = await inspectImage(png);
    expect(a.phash).toBe((await analyzeImage(png)).phash);
    expect(hammingDistance(a.phash, (await inspectImage(jpeg)).phash)).toBeLessThanOrEqual(PHASH_MATCH_DISTANCE);
  });

  it('an SVG reports svg (so it can never pass for a jpg, png or webp), and a blank picture is flagged blank', async () => {
    expect((await inspectImage(scene)).format).toBe('svg');
    const blank = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#ffffff' } }).png().toBuffer();
    expect((await inspectImage(blank)).is_blank).toBe(true);
  });

  it('refuses what is not an image, an empty file and a truncated one', async () => {
    await expect(inspectImage(Buffer.from('not an image at all'))).rejects.toThrow();
    await expect(inspectImage(Buffer.alloc(0))).rejects.toThrow();
    const jpeg = await sharp(scene).jpeg().toBuffer();
    await expect(inspectImage(jpeg.subarray(0, Math.floor(jpeg.byteLength / 3)))).rejects.toThrow();
  });
});
