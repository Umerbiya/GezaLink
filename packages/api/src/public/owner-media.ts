'use server';

import { prisma } from '@kiraylink/database';
import { getServerSession } from '../auth';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';
import { checkRateLimit, getFileUploadLimit } from './rate-limit';
import { isAllowedImageMimeType } from '../sanitize';

export type Result<T = void> = { data?: T; error?: string };

const BUCKET_NAME = 'listings'; // Or whatever bucket handles media. I will assume 'listings' for property images.

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function generateOwnerMediaUploadUrl(listingId: string, mimeType: string): Promise<Result<{ signedUrl: string, storagePath: string }>> {
  const { data: { user }, error: sessionError } = await getServerSession();
  if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  // Rate limit: 10 upload URL requests per hour per session user
  try {
    await checkRateLimit(getFileUploadLimit(), user.id);
  } catch {
    return { error: 'RATE_LIMIT_EXCEEDED' };
  }

  const listing = await prisma.listing.findUnique({ where: { id: listingId } });
  if (!listing) return { error: 'NOT_FOUND' };
  if (listing.owner_id !== user.id) return { error: 'UNAUTHORIZED' };

  // Validate MIME type against whitelist (not just extension)
  if (!isAllowedImageMimeType(mimeType)) {
    return { error: 'INVALID_FILE_TYPE' };
  }

  const ext = mimeType.split('/')[1] || 'bin';
  const uuid = crypto.randomUUID();
  const storagePath = `media/${listingId}/${uuid}.${ext}`;

  try {
    const { data, error } = await supabaseAdmin.storage
      .from(BUCKET_NAME)
      .createSignedUploadUrl(storagePath);

    if (error || !data) {
      console.error('Supabase signed URL error:', error);
      return { error: 'STORAGE_ERROR' };
    }

    return {
      data: {
        signedUrl: data.signedUrl,
        storagePath,
      },
    };
  } catch (err) {
    console.error('Generate media upload URL error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function createOwnerListingMedia(listingId: string, storagePath: string): Promise<Result<{ id: string }>> {
  const { data: { user }, error: sessionError } = await getServerSession();
  if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  const listing = await prisma.listing.findUnique({ where: { id: listingId } });
  if (!listing) return { error: 'NOT_FOUND' };
  if (listing.owner_id !== user.id) return { error: 'UNAUTHORIZED' };

  try {
    // Check if this is the first media, make it primary if so
    const existingMediaCount = await prisma.listingMedia.count({
      where: { listing_id: listingId }
    });

    const media = await prisma.listingMedia.create({
      data: {
        listing_id: listingId,
        storage_url: storagePath,
        watermark_status: 'pending',
        upload_source: 'owner_upload',
        uploaded_by_id: user.id,
        is_primary: existingMediaCount === 0,
      },
    });

    return { data: { id: media.id } };
  } catch (err: any) {
    console.error('Create listing media error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function setOwnerPrimaryMedia(mediaId: string, listingId: string): Promise<Result> {
  const { data: { user }, error: sessionError } = await getServerSession();
  if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  const listing = await prisma.listing.findUnique({ where: { id: listingId } });
  if (!listing) return { error: 'NOT_FOUND' };
  if (listing.owner_id !== user.id) return { error: 'UNAUTHORIZED' };

  try {
    await prisma.$transaction([
      prisma.listingMedia.updateMany({
        where: { listing_id: listingId },
        data: { is_primary: false },
      }),
      prisma.listingMedia.update({
        where: { id: mediaId },
        data: { is_primary: true },
      }),
    ]);
    return { data: undefined };
  } catch (err: any) {
    console.error('Set primary media error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function deleteOwnerMedia(mediaId: string, listingId: string): Promise<Result> {
  const { data: { user }, error: sessionError } = await getServerSession();
  if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  const listing = await prisma.listing.findUnique({ where: { id: listingId } });
  if (!listing) return { error: 'NOT_FOUND' };
  if (listing.owner_id !== user.id) return { error: 'UNAUTHORIZED' };

  try {
    const media = await prisma.listingMedia.findUnique({ where: { id: mediaId } });
    if (!media || media.listing_id !== listingId) {
      return { error: 'MEDIA_NOT_FOUND' };
    }

    // Delete from Supabase
    await supabaseAdmin.storage.from(BUCKET_NAME).remove([media.storage_url]);

    // Delete from DB
    await prisma.listingMedia.delete({ where: { id: mediaId } });

    // If it was primary, try to set another one as primary
    if (media.is_primary) {
      const remainingMedia = await prisma.listingMedia.findFirst({
        where: { listing_id: listingId }
      });
      if (remainingMedia) {
        await prisma.listingMedia.update({
          where: { id: remainingMedia.id },
          data: { is_primary: true },
        });
      }
    }

    return { data: undefined };
  } catch (err: any) {
    console.error('Delete media error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function getOwnerListingMedia(listingId: string): Promise<Result<any[]>> {
  const { data: { user }, error: sessionError } = await getServerSession();
  if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  const listing = await prisma.listing.findUnique({ where: { id: listingId } });
  if (!listing) return { error: 'NOT_FOUND' };
  if (listing.owner_id !== user.id) return { error: 'UNAUTHORIZED' };

  try {
    const media = await prisma.listingMedia.findMany({
      where: { listing_id: listingId },
      orderBy: { created_at: 'asc' },
    });

    // Generate signed URLs for preview
    const mediaWithPreviews = await Promise.all(media.map(async (m) => {
      // Create short lived 1-hour URL for previewing since storage_url is not public
      const { data } = await supabaseAdmin.storage
        .from(BUCKET_NAME)
        .createSignedUrl(m.watermarked_url || m.storage_url, 3600);
      
      return {
        ...m,
        preview_url: data?.signedUrl || null,
      };
    }));

    return { data: mediaWithPreviews };
  } catch (err: any) {
    console.error('Get media error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}
