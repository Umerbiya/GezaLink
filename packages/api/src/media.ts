'use server';
import { err, appError } from './errors';

import { createClient } from '@supabase/supabase-js';
import { prisma } from '@kiraylink/database';
import { ensureListingActor } from './listings';
import { revalidatePath } from 'next/cache';
import crypto from 'crypto';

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
      where: { listing_id: listingId },
      orderBy: [{ is_primary: 'desc' }, { created_at: 'asc' }],
      select: {
        id: true,
        storage_url: true,
        watermarked_url: true,
        is_primary: true,
        watermark_status: true,
      }
    });
    return { data: media, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function generateUploadUrl(listingId: string, filename: string, mimeType: string) {
  try {
    const actor = await ensureListingActor();

    // Verify ownership or admin rights
    const listing = await prisma.listing.findUnique({ where: { id: listingId } });
    if (!listing) throw new Error('Listing not found');
    
    if (listing.owner_id !== actor.id && !['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
      throw new Error('Not authorized to upload media to this listing');
    }

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
      throw new Error('Invalid file type. Only JPEG, PNG, and WebP are allowed.');
    }

    const supabase = getAdminSupabase();
    
    const ext = filename.split('.').pop();
    const safeFilename = crypto.randomBytes(16).toString('hex') + '.' + ext;
    const path = `listings/${listingId}/${safeFilename}`;

    // Create a 60-second signed URL for upload
    const { data, error } = await supabase.storage
      .from('media')
      .createSignedUploadUrl(path);

    if (error || !data) {
      throw new Error('Failed to generate signed upload URL: ' + error?.message);
    }

    return { 
      data: { 
        signedUrl: data.signedUrl, 
        path, 
        token: data.token 
      }, 
      error: null 
    };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function confirmMediaUpload(listingId: string, storagePath: string) {
  try {
    const actor = await ensureListingActor();

    // Verify ownership
    const listing = await prisma.listing.findUnique({ where: { id: listingId } });
    if (!listing) throw new Error('Listing not found');
    
    if (listing.owner_id !== actor.id && !['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
      throw new Error('Not authorized');
    }

    let uploadSource: 'owner_upload' | 'company_photographer' = 'owner_upload';
    if (['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
      uploadSource = 'company_photographer';
    }

    // Check if it's the first media to automatically set as primary
    const existingMediaCount = await prisma.listingMedia.count({ where: { listing_id: listingId } });

    const media = await prisma.listingMedia.create({
      data: {
        listing_id: listingId,
        storage_url: storagePath,
        watermark_status: 'pending',
        upload_source: uploadSource,
        uploaded_by_id: actor.id,
        is_primary: existingMediaCount === 0,
      }
    });

    revalidatePath(`/dashboard/listings/${listingId}/media`);
    return { data: media, error: null };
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
    await supabase.storage.from('media').remove([media.storage_url]);
    
    if (media.watermarked_url) {
      // Assuming watermarked URL is just another path, we should delete it too
      // The path would be in the same bucket. We'll extract the path
      // if it's a full URL, we extract the path
      const urlObj = new URL(media.watermarked_url);
      const pathParts = urlObj.pathname.split('/storage/v1/object/public/media/');
      if (pathParts.length === 2) {
        await supabase.storage.from('media').remove([pathParts[1]]);
      }
    }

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
