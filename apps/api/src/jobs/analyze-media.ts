/**
 * Job `listing_media.analyze` (S3.2): fetch a listing photo, compute its perceptual hash, size and blankness, and store them on
 * the `listing_media` row for the duplicate-photo and image-quality checks.
 *
 * Enqueued by the `trg_listing_media_analyze` trigger on every image insert (so the legacy `owner_add_listing_media` RPC of
 * shipped builds is covered too), drained by `POST /internal/jobs/drain`. The image is decoded here (`sharp`); the arithmetic is
 * `modules/listings/media-analysis.ts`, which has no image library and is what the unit tests exercise.
 *
 * **Size first (R2.3, AUD-030).** A HEAD runs before the download: an object over `MAX_PHOTO_BYTES` is never fetched (the API would
 * buffer it whole). Such a photo is recorded as analysed with no dimensions, so `image_quality` reports it as a `warn` for the moderator
 * and the duplicate check, which needs a hash, ignores it; the object itself stays until the lister deletes the photo. An object that
 * cannot be sized (absent, or the HEAD failed) throws like a failed download, so the drain retries it.
 *
 * Idempotent: a row that is already analysed is left alone, a row that has gone (the lister deleted the photo) is done. A
 * photo that cannot be fetched or decoded throws, so the drain retries it and parks it after `MAX_ATTEMPTS` with the error.
 * Runs as `service_role` through the plain Prisma client, like the drain itself: it is a worker, not a request path.
 */

import { prisma } from '@Gezalink/database';
import { analyzeThumbnail, MAX_PHOTO_BYTES, PHASH_SIZE, type MediaAnalysis } from '@Gezalink/api/modules/listings';
import { getStorageObject, storageObjectSize } from '@Gezalink/api/storage';
import sharp from 'sharp';

/** Decodes an image into its analysis. Throws if `bytes` are not an image. */
export async function analyzeImage(bytes: Buffer): Promise<MediaAnalysis> {
  const meta = await sharp(bytes, { failOn: 'error' }).metadata();
  if (!meta.width || !meta.height) throw new Error('image has no dimensions');
  // EXIF orientations 5..8 are rotated a quarter turn: the picture a seeker sees has width and height swapped.
  const turned = (meta.orientation ?? 1) >= 5;
  const { data } = await sharp(bytes, { failOn: 'error' })
    .rotate()
    .resize(PHASH_SIZE, PHASH_SIZE, { fit: 'fill' })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return analyzeThumbnail(turned ? { width: meta.height, height: meta.width } : { width: meta.width, height: meta.height }, data);
}

export async function analyzeMediaJob(payload: Record<string, unknown>): Promise<void> {
  const mediaId = payload.media_id;
  if (typeof mediaId !== 'string') throw new Error('listing_media.analyze: payload has no media_id');

  const media = await prisma.listingMedia.findUnique({
    where: { id: mediaId },
    select: { storage_url: true, media_type: true, analyzed_at: true },
  });
  if (!media || media.media_type !== 'image' || media.analyzed_at) return;

  const size = await storageObjectSize(media.storage_url);
  if (size === null) throw new Error(`listing_media.analyze: no object at ${media.storage_url}`);
  if (size > MAX_PHOTO_BYTES) {
    await prisma.listingMedia.updateMany({
      where: { id: mediaId, analyzed_at: null },
      data: { size_bytes: Math.min(size, 2_147_483_647), analyzed_at: new Date() },
    });
    console.warn(`[listing_media.analyze] ${mediaId}: ${size} bytes is over the ${MAX_PHOTO_BYTES} byte photo cap, not downloaded`);
    return;
  }

  const object = await getStorageObject(media.storage_url);
  if (!object) throw new Error(`listing_media.analyze: no object at ${media.storage_url}`);
  const analysis = await analyzeImage(object.body);

  // `analyzed_at: null` in the filter: two drains racing on one row write once.
  await prisma.listingMedia.updateMany({
    where: { id: mediaId, analyzed_at: null },
    data: { ...analysis, analyzed_at: new Date() },
  });
}
