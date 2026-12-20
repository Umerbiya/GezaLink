/**
 * `imports` — the image decoder the media verification runs. **Reachable only as `@Gezalink/api/modules/imports/inspect-image`.** `sharp`
 * is loaded on the first call, never at import time, so a bundle that merely names this module does not load a native addon.
 *
 * The arithmetic is the listing photo job's own (`analyzeThumbnail`, `PHASH_SIZE` of `modules/listings/media-analysis`; `apps/api`'s
 * `analyze-media.ts` decodes the same way), so an imported photo is hashed exactly like a typed-in one and the duplicate checks compare them.
 */
import { analyzeThumbnail, PHASH_SIZE } from '../listings/media-analysis';
import type { ImageInspection } from './storage-port';

/** Decodes an image: its real format (never the extension), size after the EXIF turn, perceptual hash, blankness. Throws for anything `sharp` cannot decode, a truncated file included. */
export async function inspectImage(bytes: Buffer): Promise<ImageInspection> {
  const { default: sharp } = await import('sharp');
  const meta = await sharp(bytes, { failOn: 'error' }).metadata();
  if (!meta.width || !meta.height) throw new Error('image has no dimensions');
  // EXIF orientations 5..8 are rotated a quarter turn: the picture a seeker sees has width and height swapped.
  const turned = (meta.orientation ?? 1) >= 5;
  const { data } = await sharp(bytes, { failOn: 'error' }).rotate().resize(PHASH_SIZE, PHASH_SIZE, { fit: 'fill' }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const analysis = analyzeThumbnail(turned ? { width: meta.height, height: meta.width } : { width: meta.width, height: meta.height }, data);
  return { format: meta.format ?? '', ...analysis };
}
