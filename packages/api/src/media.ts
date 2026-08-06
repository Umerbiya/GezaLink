'use server';
import { err, appError } from './errors';

import { createClient } from '@supabase/supabase-js';
import { prisma } from '@Gezalink/database';
import { ensureListingActor } from './listings';
import { revalidatePath } from 'next/cache';
import crypto from 'crypto';
import { deleteR2Mirror } from './storage/mirror';
import { isR2Enabled, putR2Object } from './storage/r2';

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
