'use server';

import { prisma } from '@kiraylink/database';
import { getServerSession } from '../auth';
import { dispatchNotification } from '../notifications';
import { getSupabaseAdmin } from '../supabase-admin';
import crypto from 'crypto';

export type Result<T = void> = { data?: T; error?: string };

const BUCKET_NAME = 'ownership-docs';

export async function generateOwnershipUploadUrl(listingId: string, mimeType: string): Promise<Result<{ signedUrl: string, storagePath: string }>> {
  const { data: { user }, error: sessionError } = await getServerSession();
  if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  const listing = await prisma.listing.findUnique({ where: { id: listingId } });
  if (!listing) return { error: 'NOT_FOUND' };
  if (listing.owner_id !== user.id && listing.local_broker_id !== user.id) return { error: 'UNAUTHORIZED' };

  if (!['image/jpeg', 'image/png', 'application/pdf'].includes(mimeType)) {
    return { error: 'INVALID_FILE_TYPE' };
  }

  const ext = mimeType.split('/')[1] || 'bin';
  const uuid = crypto.randomUUID();
  const storagePath = `${listingId}/${uuid}.${ext}`;

  try {
    const { data, error } = await getSupabaseAdmin().storage
      .from(BUCKET_NAME)
      .createSignedUploadUrl(storagePath); // Signed upload URLs default to 60s in Supabase unless options are provided, or we can just rely on the default short lived token.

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
    console.error('Generate signed URL error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function submitOwnershipDocument(listingId: string, storagePath: string): Promise<Result> {
  const { data: { user }, error: sessionError } = await getServerSession();
  if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  const listing = await prisma.listing.findUnique({ where: { id: listingId } });
  if (!listing) return { error: 'NOT_FOUND' };
  if (listing.owner_id !== user.id && listing.local_broker_id !== user.id) return { error: 'UNAUTHORIZED' };

  try {
    // 1. Download file from storage to compute hash server-side
    const { data: fileData, error: downloadError } = await getSupabaseAdmin().storage
      .from(BUCKET_NAME)
      .download(storagePath);

    if (downloadError || !fileData) {
      return { error: 'FILE_NOT_FOUND' };
    }

    // Compute SHA-256 hash
    const buffer = Buffer.from(await fileData.arrayBuffer());
    const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');

    // 2. Duplicate Check
    const duplicate = await prisma.ownershipVerification.findFirst({
      where: { document_hash: fileHash },
    });

    if (duplicate) {
      // It's a blocking warning
      return { error: 'DUPLICATE_DOCUMENT' };
    }

    // 3. Database Updates
    await prisma.$transaction([
      prisma.ownershipVerification.create({
        data: {
          listing_id: listingId,
          document_url: storagePath,
          document_hash: fileHash,
          status: 'pending',
        },
      }),
      prisma.listing.update({
        where: { id: listingId },
        data: {
          ownership_verification_status: 'pending',
        },
      }),
      prisma.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: user.id,
        },
      }),
    ]);

    // 4. Queue Notification
    const activeAdmin = await prisma.subCityAdminProfile.findFirst({
      where: {
        assigned_sub_city_id: listing.sub_city_id,
        is_active: true,
      },
      orderBy: { created_at: 'asc' },
    });

    if (activeAdmin) {
      await dispatchNotification({
        channel: 'in_app',
        template: 'ownership_submitted',
        recipient: '',
        recipient_id: activeAdmin.id,
        entity_type: 'listing',
        entity_id: listingId,
        vars: {
          listing_title: listing.title,
        },
      });
    }

    return { data: undefined };
  } catch (err: any) {
    console.error('Submit ownership document error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function getVerificationStatus(listingId: string): Promise<Result<{ currentStatus: string, history: any[] }>> {
  const { data: { user }, error: sessionError } = await getServerSession();
  if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  const listing = await prisma.listing.findUnique({
    where: { id: listingId },
    select: { owner_id: true, local_broker_id: true, ownership_verification_status: true },
  });

  if (!listing) return { error: 'NOT_FOUND' };
  if (listing.owner_id !== user.id && listing.local_broker_id !== user.id) return { error: 'UNAUTHORIZED' };

  try {
    const history = await prisma.ownershipVerification.findMany({
      where: { listing_id: listingId },
      orderBy: { created_at: 'desc' },
      select: {
        id: true,
        status: true,
        submitted_at: true,
        rejection_reason: true,
        created_at: true,
      },
    });

    return {
      data: {
        currentStatus: listing.ownership_verification_status,
        history,
      },
    };
  } catch (err: any) {
    console.error('Get verification status error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}
