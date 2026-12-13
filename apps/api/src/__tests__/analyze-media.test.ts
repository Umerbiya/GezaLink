/**
 * S3.2: the `listing_media.analyze` job. `analyzeImage` runs real `sharp` decoding over synthetic photos, so what is proved is the
 * thing that matters for the duplicate check: the same picture re-encoded, resized or recompressed lands within the match
 * distance of the original, and a different picture does not. `analyzeMediaJob` is the worker around it, with the database and
 * the object store stubbed.
 */
import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  findUnique: vi.fn(),
  updateMany: vi.fn(async (_args: { where: Record<string, unknown>; data: Record<string, unknown> }) => ({ count: 1 })),
  getObject: vi.fn(),
  getSize: vi.fn(),
}));
vi.mock('@Gezalink/database', () => ({ prisma: { listingMedia: { findUnique: db.findUnique, updateMany: db.updateMany } } }));
vi.mock('@Gezalink/api/storage', () => ({ getStorageObject: db.getObject, storageObjectSize: db.getSize }));

import { analyzeImage, analyzeMediaJob } from '../jobs/analyze-media.ts';
import { hammingDistance, MAX_PHOTO_BYTES, PHASH_MATCH_DISTANCE } from '@Gezalink/api/modules/listings';

/** A scene as an SVG, rendered at 1600 x 1200: blocks, a disc and a gradient, so it has structure like a room does. */
const scene = (variant: number) => {
  const shapes: string[] = [
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="${variant % 2}"><stop offset="0" stop-color="#${['d8c8a8', '304050', '88aa66', 'aa6644', '445566'][variant % 5]}"/><stop offset="1" stop-color="#${['203040', 'e0d0c0', '224422', 'eeddcc', 'ccddee'][variant % 5]}"/></linearGradient></defs>`,
    `<rect width="1600" height="1200" fill="url(#g)"/>`,
  ];
  for (let i = 0; i < 6; i++) {
    const x = (variant * 137 + i * 251) % 1300;
    const y = (variant * 71 + i * 197) % 900;
    shapes.push(`<rect x="${x}" y="${y}" width="${150 + ((variant + i) % 4) * 60}" height="${120 + ((variant * 3 + i) % 5) * 40}" fill="hsl(${(variant * 53 + i * 67) % 360},55%,${25 + ((i * 13 + variant * 7) % 50)}%)"/>`);
  }
  shapes.push(`<circle cx="${400 + variant * 90}" cy="${300 + variant * 60}" r="${160 + variant * 10}" fill="hsl(${variant * 90},60%,70%)"/>`);
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200">${shapes.join('')}</svg>`);
};
const render = (variant: number) => sharp(scene(variant)).png().toBuffer();

describe('analyzeImage', () => {
  it('reads the size and a 16-hex hash', async () => {
    const a = await analyzeImage(await render(1));
    expect(a).toMatchObject({ width: 1600, height: 1200, is_blank: false });
    expect(a.phash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('puts the same picture within the match distance after recompression, resizing and a watermark', async () => {
    for (const variant of [1, 3, 4]) {
      const png = await render(variant);
      const original = await analyzeImage(png);
      const jpeg = await sharp(png).jpeg({ quality: 35 }).toBuffer();
      const small = await sharp(png).resize(900, 675).webp({ quality: 60 }).toBuffer();
      const watermark = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200"><text x="1250" y="1150" font-size="48" fill="white" fill-opacity="0.6">Gezalink</text></svg>`);
      const marked = await sharp(png).composite([{ input: watermark }]).jpeg({ quality: 80 }).toBuffer();
      for (const [name, buf] of Object.entries({ jpeg, small, marked })) {
        const re = await analyzeImage(buf);
        expect(hammingDistance(original.phash, re.phash), `variant ${variant} ${name}`).toBeLessThanOrEqual(PHASH_MATCH_DISTANCE);
      }
    }
  });

  it('keeps different pictures apart', async () => {
    const hashes = await Promise.all([1, 2, 3, 4, 5].map(async (v) => (await analyzeImage(await render(v))).phash));
    for (let i = 0; i < hashes.length; i++) {
      for (let j = i + 1; j < hashes.length; j++) {
        expect(hammingDistance(hashes[i]!, hashes[j]!), `${i} vs ${j}`).toBeGreaterThan(PHASH_MATCH_DISTANCE);
      }
    }
  });

  it('reports a portrait photo taken sideways (EXIF orientation 6) as the portrait the seeker sees', async () => {
    const sideways = await sharp(await render(1)).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    expect(await analyzeImage(sideways)).toMatchObject({ width: 1200, height: 1600 });
  });

  it('flags a flat picture as blank', async () => {
    const white = await sharp({ create: { width: 1000, height: 800, channels: 3, background: '#ffffff' } }).png().toBuffer();
    expect(await analyzeImage(white)).toMatchObject({ width: 1000, height: 800, is_blank: true });
  });

  it('flags a small picture by its size, which image_quality then judges', async () => {
    const tiny = await sharp(await render(2)).resize(320, 240).png().toBuffer();
    expect(await analyzeImage(tiny)).toMatchObject({ width: 320, height: 240, is_blank: false });
  });

  it('throws on bytes that are not an image', async () => {
    await expect(analyzeImage(Buffer.from('not an image at all'))).rejects.toThrow();
  });
});

describe('analyzeMediaJob', () => {
  beforeEach(() => {
    db.findUnique.mockReset();
    db.updateMany.mockClear();
    db.getObject.mockReset();
    db.getSize.mockReset();
    db.getSize.mockResolvedValue(2 * 1024 * 1024); // a normal photo; the oversize tests override it
  });

  it('stores the analysis, once, on an unanalysed photo', async () => {
    db.findUnique.mockResolvedValue({ storage_url: 'listings/l1/a.webp', media_type: 'image', analyzed_at: null });
    db.getObject.mockResolvedValue({ body: await render(3), contentType: 'image/png' });
    await analyzeMediaJob({ media_id: 'm1', listing_id: 'l1' });

    expect(db.getSize).toHaveBeenCalledWith('listings/l1/a.webp');
    expect(db.getObject).toHaveBeenCalledWith('listings/l1/a.webp');
    expect(db.updateMany).toHaveBeenCalledTimes(1);
    const arg = db.updateMany.mock.calls[0]![0];
    expect(arg.where).toEqual({ id: 'm1', analyzed_at: null }); // two drains racing write once
    expect(arg.data).toMatchObject({ width: 1600, height: 1200, is_blank: false });
    expect(arg.data.phash).toMatch(/^[0-9a-f]{16}$/);
    expect(arg.data.analyzed_at).toBeInstanceOf(Date);
  });

  it('leaves a photo that is already analysed, was deleted, or is a video', async () => {
    for (const row of [
      { storage_url: 'k', media_type: 'image', analyzed_at: new Date() },
      null,
      { storage_url: 'videos/v.mp4', media_type: 'video', analyzed_at: null },
    ]) {
      db.findUnique.mockResolvedValue(row);
      await analyzeMediaJob({ media_id: 'm1' });
    }
    expect(db.getObject).not.toHaveBeenCalled();
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it('throws when the object is not in the store yet, so the drain retries', async () => {
    db.findUnique.mockResolvedValue({ storage_url: 'listings/l1/a.webp', media_type: 'image', analyzed_at: null });
    db.getSize.mockResolvedValue(null); // absent, or the HEAD failed: storageObjectSize is fail-closed
    await expect(analyzeMediaJob({ media_id: 'm1' })).rejects.toThrow(/no object at listings\/l1\/a.webp/);
    expect(db.getObject).not.toHaveBeenCalled();
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it('skips an oversized photo without downloading it, and records it as analysed with no dimensions so image_quality warns (R2.3)', async () => {
    db.findUnique.mockResolvedValue({ storage_url: 'listings/l1/huge.jpg', media_type: 'image', analyzed_at: null });
    db.getSize.mockResolvedValue(MAX_PHOTO_BYTES + 1);
    await analyzeMediaJob({ media_id: 'm1' });

    expect(db.getSize).toHaveBeenCalledWith('listings/l1/huge.jpg');
    expect(db.getObject).not.toHaveBeenCalled(); // the API never buffers it
    expect(db.updateMany).toHaveBeenCalledTimes(1);
    const arg = db.updateMany.mock.calls[0]![0];
    expect(arg.where).toEqual({ id: 'm1', analyzed_at: null });
    expect(arg.data).toEqual({ size_bytes: MAX_PHOTO_BYTES + 1, analyzed_at: expect.any(Date) });
    expect(arg.data).not.toHaveProperty('phash'); // no hash: the duplicate check ignores it
  });

  it('downloads a photo exactly at the cap', async () => {
    db.findUnique.mockResolvedValue({ storage_url: 'listings/l1/a.webp', media_type: 'image', analyzed_at: null });
    db.getSize.mockResolvedValue(MAX_PHOTO_BYTES);
    db.getObject.mockResolvedValue({ body: await render(3), contentType: 'image/png' });
    await analyzeMediaJob({ media_id: 'm1' });
    expect(db.getObject).toHaveBeenCalledTimes(1);
  });

  it('throws on an object that is not an image, and on a payload with no media id', async () => {
    db.findUnique.mockResolvedValue({ storage_url: 'k', media_type: 'image', analyzed_at: null });
    db.getObject.mockResolvedValue({ body: Buffer.from('<html>oops</html>'), contentType: 'text/html' });
    await expect(analyzeMediaJob({ media_id: 'm1' })).rejects.toThrow();
    await expect(analyzeMediaJob({})).rejects.toThrow(/no media_id/);
    expect(db.updateMany).not.toHaveBeenCalled();
  });
});
