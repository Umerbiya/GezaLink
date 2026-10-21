'use server';

import { prisma } from '@Gezalink/database';
import { getServerSession } from '../auth';
import { deleteStorageObjects, presignStoragePut } from '../storage';
import { resolveListingMediaUrl } from '../media-url';
import { isAllowedImageMimeType } from '../sanitize';
import { checkRateLimit, getFileUploadLimit } from './rate-limit';
import { authorizeOwnerListing } from './owner-authz';

export type Result<T = void> = { data?: T; error?: string };

export async function generateOwnerMediaUploadUrl(listingId: string, mimeType: string): Promise<Result<{ signedUrl: string, storagePath: string }>> {
  const { data: { user }, error: sessionError } = await getServerSession();
  if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  // Rate limit: 10 upload URL requests per hour per session user
  try {
    await checkRateLimit(getFileUploadLimit(), user.id);
  } catch {
    return { error: 'RATE_LIMIT_EXCEEDED' };
  }

  const { error: authError } = await authorizeOwnerListing('owner_listing.media', listingId);
  if (authError) return { error: authError };

  // Validate MIME type against whitelist (not just extension)
  if (!isAllowedImageMimeType(mimeType)) {
    return { error: 'INVALID_FILE_TYPE' };
  }

  const ext = mimeType.split('/')[1] || 'bin';
  const uuid = crypto.randomUUID();
  // `listings/`, not the old `media/`. The prefix is what routes the object to the
  // public CDN bucket (../storage.ts `PUBLIC_PREFIXES`), and it is also what every
  // other listing-photo writer already uses — `media.ts`, the presign endpoint in
  // apps/api, and the mobile apps. The old `media/<listingId>/…` keys would have
  // landed in the PRIVATE bucket and then failed to render, since the gallery
  // resolves them through the CDN.
  const storagePath = `listings/${listingId}/${uuid}.${ext}`;

  try {
    // The key is minted here from server-side inputs and the URL is signed for
    // exactly that key. Signing a client-supplied key would let the caller write
    // anywhere in the bucket.
    const signedUrl = await presignStoragePut(storagePath, mimeType);
    return { data: { signedUrl, storagePath } };
  } catch (err) {
    console.error('Generate media upload URL error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function createOwnerListingMedia(listingId: string, storagePath: string): Promise<Result<{ id: string }>> {
  const { user, listing, error: authError } = await authorizeOwnerListing('owner_listing.media', listingId);
  if (authError) return { error: authError };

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
  } catch (err: unknown) {
    console.error('Create listing media error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function setOwnerPrimaryMedia(mediaId: string, listingId: string): Promise<Result> {
  const { listing, error: authError } = await authorizeOwnerListing('owner_listing.media', listingId);
  if (authError) return { error: authError };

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
  } catch (err: unknown) {
    console.error('Set primary media error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function deleteOwnerMedia(mediaId: string, listingId: string): Promise<Result> {
  const { listing, error: authError } = await authorizeOwnerListing('owner_listing.media', listingId);
  if (authError) return { error: authError };

  try {
    const media = await prisma.listingMedia.findUnique({ where: { id: mediaId } });
    if (!media || media.listing_id !== listingId) {
      return { error: 'MEDIA_NOT_FOUND' };
    }

    // Routed to whichever bucket the key belongs to; best-effort, because the DB
    // row is the thing that matters and a stray object is not worth failing on.
    await deleteStorageObjects([media.storage_url]);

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
  } catch (err: unknown) {
    console.error('Delete media error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function getOwnerListingMedia(listingId: string): Promise<Result<any[]>> {
  const { listing, error: authError } = await authorizeOwnerListing('owner_listing.read', listingId);
  if (authError) return { error: authError };

  try {
    const media = await prisma.listingMedia.findMany({
      where: { listing_id: listingId },
      orderBy: { created_at: 'asc' },
    });

    // Listing photos are PUBLIC objects on the CDN, so the preview URL is just
    // the CDN URL — no signature, no expiry, and cacheable.
    //
    // The comment this replaces said "storage_url is not public", which was true
    // of the Supabase bucket's default read path and is not true of R2:
    // `listings/` is on the public allow-list precisely because the gallery, the
    // marketplace feed and `next/image` all read these through
    // NEXT_PUBLIC_MEDIA_CDN_BASE. Minting a 1-hour signed URL here produced a
    // link that was slower (uncacheable), expired mid-session, and differed from
    // the URL every other surface used for the same object.
    const mediaWithPreviews = media.map((m) => ({
      ...m,
      preview_url: resolveListingMediaUrl(m),
    }));

    return { data: mediaWithPreviews };
  } catch (err: unknown) {
    console.error('Get media error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}
