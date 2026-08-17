'use server';
import { err, appError } from './errors';

import { createClient } from '@supabase/supabase-js';
import { prisma } from '@Gezalink/database';
import { ensureListingActor } from './listings';
import { revalidatePath } from 'next/cache';
import crypto from 'crypto';
import { deleteR2Mirror } from './storage/mirror';
import { isR2Enabled, putR2Object, presignR2Put, getR2ObjectSize, removeR2Objects } from './storage/r2';

// Service role client for bypassing RLS to generate signed upload URLs
const getAdminSupabase = () => {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
};

export async function getListingMedia(listingId: string) {
  try {
    const media = await prisma.listingMedia.findMany({
      // Photos only — a video row (media_type='video') shares this table but has
      // an R2 object key in storage_url that this image-only manager can't render.
      where: { listing_id: listingId, media_type: 'image' },
      orderBy: [{ sort_order: 'asc' }, { created_at: 'asc' }],
      select: {
        id: true,
        storage_url: true,
        watermarked_url: true,
        is_primary: true,
        watermark_status: true,
        sort_order: true,
      }
    });
    return { data: media, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// Stores an already-processed (validated, watermarked, WebP-compressed) image and
// creates its ListingMedia row. The heavy image work happens in the portal route
// handler (which has `sharp` and no Server-Action body-size limit); this action only
// handles authorization, storage upload, and the DB write. Called server-to-server.
export async function uploadProcessedMedia(listingId: string, webpBytes: Uint8Array) {
  try {
    const actor = await ensureListingActor();

    const listing = await prisma.listing.findUnique({ where: { id: listingId } });
    if (!listing) throw new Error('Listing not found');

    if (listing.owner_id !== actor.id && !['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
      throw new Error('Not authorized to upload media to this listing');
    }

    let uploadSource: 'owner_upload' | 'company_photographer' = 'owner_upload';
    if (['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
      uploadSource = 'company_photographer';
    }

    const path = `listings/${listingId}/${crypto.randomBytes(16).toString('hex')}.webp`;

    // R2-only write: the processed WEBP goes straight to Cloudflare R2, never to
    // Supabase Storage. R2 is now the sole store for listing photos, so an
    // unconfigured R2 is a hard error (a silent no-op would lose the photo).
    if (!isR2Enabled()) {
      throw new Error('R2 storage is not configured');
    }
    await putR2Object(path, Buffer.from(webpBytes), 'image/webp');

    // First image on a listing becomes the primary/cover photo.
    const existingMediaCount = await prisma.listingMedia.count({ where: { listing_id: listingId } });

    const media = await prisma.listingMedia.create({
      data: {
        listing_id: listingId,
        storage_url: path,
        // Watermarking now happens synchronously before storage. Store the same
        // bare key in both columns; resolveMediaUrl() turns them into full URLs.
        watermark_status: 'applied',
        watermarked_url: path,
        upload_source: uploadSource,
        uploaded_by_id: actor.id,
        is_primary: existingMediaCount === 0,
        sort_order: existingMediaCount,
      },
      select: {
        id: true,
        storage_url: true,
        watermarked_url: true,
        is_primary: true,
        watermark_status: true,
        sort_order: true,
      },
    });

    revalidatePath(`/dashboard/listings/${listingId}/media`);
    return { data: media, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function reorderMedia(listingId: string, orderedMediaIds: string[]) {
  try {
    const actor = await ensureListingActor();

    const listing = await prisma.listing.findUnique({ where: { id: listingId } });
    if (!listing) throw new Error('Listing not found');

    if (listing.owner_id !== actor.id && !['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
      throw new Error('Not authorized');
    }

    const existing = await prisma.listingMedia.findMany({
      where: { listing_id: listingId },
      select: { id: true },
    });
    const existingIds = new Set(existing.map((m) => m.id));
    if (orderedMediaIds.length !== existingIds.size || orderedMediaIds.some((id) => !existingIds.has(id))) {
      throw new Error('Media list does not match listing');
    }

    await prisma.$transaction(
      orderedMediaIds.map((id, index) =>
        prisma.listingMedia.update({ where: { id }, data: { sort_order: index } })
      )
    );

    revalidatePath(`/dashboard/listings/${listingId}/media`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function setPrimaryMedia(listingId: string, mediaId: string) {
  try {
    const actor = await ensureListingActor();

    const listing = await prisma.listing.findUnique({ where: { id: listingId } });
    if (!listing) throw new Error('Listing not found');

    if (listing.owner_id !== actor.id && !['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
      throw new Error('Not authorized');
    }

    await prisma.$transaction(async (tx) => {
      // Set all to false
      await tx.listingMedia.updateMany({
        where: { listing_id: listingId },
        data: { is_primary: false }
      });

      // Set target to true
      await tx.listingMedia.update({
        where: { id: mediaId },
        data: { is_primary: true }
      });
    });

    revalidatePath(`/dashboard/listings/${listingId}/media`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function deleteMedia(listingId: string, mediaId: string) {
  try {
    const actor = await ensureListingActor();

    const listing = await prisma.listing.findUnique({ where: { id: listingId } });
    if (!listing) throw new Error('Listing not found');

    if (listing.owner_id !== actor.id && !['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
      throw new Error('Not authorized');
    }

    const media = await prisma.listingMedia.findUnique({ where: { id: mediaId } });
    if (!media || media.listing_id !== listingId) throw new Error('Media not found');

    const supabase = getAdminSupabase();
    const toRemove = new Set<string>();
    if (media.storage_url) toRemove.add(media.storage_url);
    if (media.watermarked_url) {
      // Legacy rows may still hold a full Supabase URL here; extract the key.
      if (media.watermarked_url.startsWith('http')) {
        try {
          const urlObj = new URL(media.watermarked_url);
          const pathParts = urlObj.pathname.split('/storage/v1/object/public/media/');
          if (pathParts.length === 2) toRemove.add(pathParts[1]);
        } catch {
          // ignore unparseable URLs
        }
      } else {
        toRemove.add(media.watermarked_url);
      }
    }

    const keys = Array.from(toRemove);
    await supabase.storage.from('media').remove(keys);
    // Mirror the delete to R2 (best-effort; no-op if R2 not configured).
    await deleteR2Mirror(keys);

    await prisma.listingMedia.delete({
      where: { id: mediaId }
    });

    revalidatePath(`/dashboard/listings/${listingId}/media`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Video upload — presign/confirm flow, mirroring the mobile owner_request_video_upload
// / presign-video-upload Edge Function pair (marketplace-app/db/2026-07-31-owner-listing-video.sql)
// so the admin portal and mobile owner flow enforce the same rules. Unlike photos,
// this uploads the raw file straight to R2 from the browser (no watermark/WebP
// pipeline, no Cloudflare Worker request body in the path) — the portal only
// mints the presigned URL and verifies what actually landed.
// ---------------------------------------------------------------------------

const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const VIDEO_EXT_BY_CONTENT_TYPE: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
};

export async function requestVideoUpload(listingId: string, contentType: string, sizeBytes: number) {
  try {
    const actor = await ensureListingActor();

    const listing = await prisma.listing.findUnique({ where: { id: listingId } });
    if (!listing) throw new Error('Listing not found');
    if (listing.owner_id !== actor.id && !['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
      throw new Error('Not authorized to upload media to this listing');
    }

    const ext = VIDEO_EXT_BY_CONTENT_TYPE[contentType];
    if (!ext) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Only MP4 or WebM video is supported.') };
    }
    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_VIDEO_BYTES) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Video must be under 50MB.') };
    }

    // One video per listing — a failed row doesn't block a retry.
    const existingVideo = await prisma.listingMedia.findFirst({
      where: { listing_id: listingId, media_type: 'video', status: { not: 'failed' } },
    });
    if (existingVideo) {
      return { data: null, error: appError('VALIDATION_ERROR', 'This listing already has a video — delete it before uploading a new one.') };
    }

    if (!isR2Enabled()) {
      return { data: null, error: appError('INTERNAL', 'R2 storage is not configured') };
    }

    const key = `videos/${listingId}/${crypto.randomBytes(16).toString('hex')}.${ext}`;
    let uploadSource: 'owner_upload' | 'company_photographer' = 'owner_upload';
    if (['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
      uploadSource = 'company_photographer';
    }

    const media = await prisma.listingMedia.create({
      data: {
        listing_id: listingId,
        storage_url: key,
        // Video is never watermarked — 'applied' (not the 'pending' default)
        // so nothing waits on a watermark job that will never run for this row.
        watermark_status: 'applied',
        watermarked_url: key,
        upload_source: uploadSource,
        uploaded_by_id: actor.id,
        is_primary: false,
        sort_order: -1, // video rows always sort first (see schema comment)
        media_type: 'video',
        provider: 'r2',
        status: 'pending',
        size_bytes: sizeBytes,
      },
      select: { id: true },
    });

    const uploadUrl = await presignR2Put(key, contentType, 300);

    return { data: { mediaId: media.id, objectKey: key, uploadUrl }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function confirmVideoUpload(mediaId: string) {
  try {
    const actor = await ensureListingActor();

    const media = await prisma.listingMedia.findUnique({ where: { id: mediaId } });
    if (!media || media.media_type !== 'video') return { data: null, error: appError('NOT_FOUND', 'Video not found') };

    const listing = await prisma.listing.findUnique({ where: { id: media.listing_id } });
    if (!listing) return { data: null, error: appError('NOT_FOUND', 'Listing not found') };
    if (listing.owner_id !== actor.id && !['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Not authorized') };
    }

    // A presigned PUT's signature doesn't cap Content-Length, so verify what
    // actually landed rather than trusting the size declared at request time.
    const size = await getR2ObjectSize(media.storage_url);
    if (size === null || size > MAX_VIDEO_BYTES) {
      if (size !== null) await removeR2Objects([media.storage_url]);
      await prisma.listingMedia.update({ where: { id: mediaId }, data: { status: 'failed' } });
      return {
        data: null,
        error: appError('VALIDATION_ERROR', size === null ? 'Upload not found — try again.' : 'Video exceeds the 50MB limit.'),
      };
    }

    const updated = await prisma.listingMedia.update({
      where: { id: mediaId },
      data: { status: 'ready', size_bytes: size },
      select: { id: true, storage_url: true, status: true, size_bytes: true },
    });

    revalidatePath(`/dashboard/listings/${media.listing_id}/media`);
    return { data: updated, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// Narrow read for the edit form's video slot — a sibling to getListingMedia,
// which is deliberately image-only (see its own comment above).
export async function getListingVideo(listingId: string) {
  try {
    const video = await prisma.listingMedia.findFirst({
      where: { listing_id: listingId, media_type: 'video', status: { not: 'failed' } },
      orderBy: { created_at: 'desc' },
      select: { id: true, storage_url: true, status: true, size_bytes: true, created_at: true },
    });
    return { data: video, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
