'use server';
import { err, appError } from './errors';

import { prisma } from '@kiraylink/database';
import { ensureListingActor } from './listings';
import { getMyProfile } from './profile';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';
import { revalidatePath } from 'next/cache';

const getAdminSupabase = () => {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
};

export async function getIdentityVerifications(profileId: string) {
  try {
    const docs = await prisma.identityVerification.findMany({
      where: { profile_id: profileId },
      orderBy: { created_at: 'desc' }
    });
    return { data: docs, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getOwnershipVerifications(listingId?: string) {
  try {
    const where = listingId ? { listing_id: listingId } : {};
    const docs = await prisma.ownershipVerification.findMany({
      where,
      orderBy: { created_at: 'desc' },
      include: { listing: { select: { title: true } } }
    });
    return { data: docs, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function uploadOwnershipDocument(listingId: string, formData: FormData, overrideDuplicate: boolean = false) {
  try {
    const actor = await ensureListingActor();
    const file = formData.get('file') as File;
    if (!file) throw new Error('No file provided');

    if (!['image/jpeg', 'image/png', 'application/pdf'].includes(file.type)) {
      throw new Error('Invalid file type. Only JPEG, PNG, and PDF are allowed.');
    }

    if (file.size > 5 * 1024 * 1024) {
      throw new Error('File is too large. Maximum size is 5MB.');
    }

    // Convert file to buffer for hash and upload
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Compute hash before upload
    const documentHash = crypto.createHash('sha256').update(buffer).digest('hex');

    if (!overrideDuplicate) {
      // Check for duplicate document hash
      const duplicate = await prisma.ownershipVerification.findFirst({
        where: { document_hash: documentHash },
        include: { listing: { select: { title: true } } }
      });
      if (duplicate) {
        return {
          data: null,
          error: appError('CONFLICT', 'DUPLICATE_DOCUMENT'),
          duplicateListingTitle: duplicate.listing.title,
        };
      }
    }

    const listing = await prisma.listing.findUnique({ where: { id: listingId } });
    if (!listing) throw new Error('Listing not found');

    if (listing.owner_id !== actor.id && !['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
      throw new Error('Not authorized');
    }

    // Upload to Storage
    const ext = file.name.split('.').pop() || 'pdf';
    const path = `verifications/ownership/${listingId}/${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
    
    const supabase = getAdminSupabase();
    const { error: uploadError } = await supabase.storage
      .from('media') // or a secure bucket like 'verifications' if it exists. Assuming 'media' for now with secure path
      .upload(path, buffer, { contentType: file.type });

    if (uploadError) throw new Error('Upload failed: ' + uploadError.message);

    // Save to DB
    const verification = await prisma.ownershipVerification.create({
      data: {
        listing_id: listingId,
        document_url: path,
        document_hash: documentHash,
        status: 'pending',
      }
    });

    // Update listing verification status
    await prisma.listing.update({
      where: { id: listingId },
      data: { ownership_verification_status: 'pending' }
    });

    revalidatePath(`/dashboard/listings/${listingId}/edit`);
    revalidatePath('/dashboard/listings');

    return { data: verification, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function approveOwnership(listingId: string, documentId: string) {
  try {
    const actor = await ensureListingActor();
    if (!['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Not authorized') };
    }

    // ── Storage existence check — must run BEFORE the $transaction ──────────
    // A broken document_url is a legal issue: do not approve a verification
    // whose underlying file cannot be confirmed to exist in storage.
    const verification = await prisma.ownershipVerification.findUnique({
      where: { id: documentId },
      select: { document_url: true },
    });

    if (!verification) {
      return { data: null, error: appError('NOT_FOUND', 'Verification document record not found') };
    }

    const supabase = getAdminSupabase();
    const urlParts = verification.document_url.split('/');
    const fileName = urlParts.pop()!;
    const folderPath = urlParts.join('/');

    const { data: storageFiles, error: storageError } = await supabase.storage
      .from('media')
      .list(folderPath, { search: fileName });

    if (storageError || !storageFiles?.length) {
      return {
        data: null,
        error: appError('VALIDATION_ERROR', 'Document not found in storage. Cannot approve verification.'),
      };
    }
    // ────────────────────────────────────────────────────────────────────────

    await prisma.$transaction(async (tx) => {
      await tx.ownershipVerification.update({
        where: { id: documentId },
        data: {
          status: 'verified',
          reviewed_by_id: actor.id,
          reviewed_at: new Date(),
        }
      });

      await tx.listing.update({
        where: { id: listingId },
        data: {
          ownership_verification_status: 'verified',
          ownership_verified_at: new Date(),
        }
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'ownership_verification',
          entity_id: documentId,
          actor_id: actor.id,
          new_value: { status: 'verified' } as any,
          note: 'verification_approved',
        }
      });
    });

    revalidatePath('/dashboard/listings');
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function rejectOwnership(listingId: string, documentId: string, reason: string) {
  try {
    const actor = await ensureListingActor();
    if (!['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Not authorized') };
    }

    if (!reason?.trim()) throw new Error('Rejection reason is required');

    await prisma.$transaction(async (tx) => {
      await tx.ownershipVerification.update({
        where: { id: documentId },
        data: {
          status: 'rejected',
          rejection_reason: reason,
          reviewed_by_id: actor.id,
          reviewed_at: new Date(),
        }
      });

      await tx.listing.update({
        where: { id: listingId },
        data: {
          ownership_verification_status: 'unverified',
          ownership_verified_at: null,
        }
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'ownership_verification',
          entity_id: documentId,
          actor_id: actor.id,
          new_value: { status: 'rejected' } as any,
          note: `verification_rejected: ${reason}`,
        }
      });
    });

    revalidatePath('/dashboard/listings');
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Identity Verification
// ---------------------------------------------------------------------------

export async function uploadIdentityDocument(profileId: string, formData: FormData, overrideDuplicate: boolean = false) {
  try {
    const { data: profile } = await getMyProfile();
    if (!profile) throw new Error('Unauthorized');
    
    // Users can upload for themselves, or admins can upload
    if (profile.id !== profileId && !['super_admin', 'city_admin', 'subcity_admin'].includes(profile.role)) {
      throw new Error('Not authorized');
    }

    const file = formData.get('file') as File;
    if (!file) throw new Error('No file provided');

    if (!['image/jpeg', 'image/png', 'application/pdf'].includes(file.type)) {
      throw new Error('Invalid file type. Only JPEG, PNG, and PDF are allowed.');
    }

    if (file.size > 5 * 1024 * 1024) {
      throw new Error('File is too large. Maximum size is 5MB.');
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const documentHash = crypto.createHash('sha256').update(buffer).digest('hex');

    if (!overrideDuplicate) {
      const duplicate = await prisma.identityVerification.findFirst({
        where: { document_hash: documentHash },
        include: { profile: { select: { full_name: true } } }
      });
      if (duplicate) {
        return {
          data: null,
          error: appError('CONFLICT', 'DUPLICATE_DOCUMENT'),
          duplicateName: duplicate.profile.full_name,
        };
      }
    }

    const ext = file.name.split('.').pop() || 'pdf';
    const path = `verifications/identity/${profileId}/${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
    
    const supabase = getAdminSupabase();
    const { error: uploadError } = await supabase.storage
      .from('media') // Same bucket or configure a new secure bucket
      .upload(path, buffer, { contentType: file.type });

    if (uploadError) throw new Error('Upload failed: ' + uploadError.message);

    const verification = await prisma.identityVerification.create({
      data: {
        profile_id: profileId,
        document_url: path,
        document_hash: documentHash,
        status: 'pending',
      }
    });

    await prisma.profile.update({
      where: { id: profileId },
      data: { identity_verification_status: 'pending' }
    });

    revalidatePath(`/dashboard/users/${profileId}/verify`);
    return { data: verification, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function approveIdentity(documentId: string) {
  try {
    const { data: profile } = await getMyProfile();
    if (!profile || !['super_admin', 'city_admin', 'subcity_admin'].includes(profile.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Not authorized') };
    }

    await prisma.$transaction(async (tx) => {
      const doc = await tx.identityVerification.update({
        where: { id: documentId },
        data: {
          status: 'verified',
          reviewed_by_id: profile.id,
          reviewed_at: new Date(),
        }
      });

      await tx.profile.update({
        where: { id: doc.profile_id },
        data: { identity_verification_status: 'verified' }
      });

      await tx.auditLog.create({
        data: {
          action: 'identity_verified',
          entity_type: 'identity_verification',
          entity_id: documentId,
          actor_id: profile.id,
          new_value: { status: 'verified' } as any,
        }
      });
    });

    revalidatePath('/dashboard/users');
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function rejectIdentity(documentId: string, reason: string) {
  try {
    const { data: profile } = await getMyProfile();
    if (!profile || !['super_admin', 'city_admin', 'subcity_admin'].includes(profile.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Not authorized') };
    }

    if (!reason?.trim()) throw new Error('Rejection reason is required');

    await prisma.$transaction(async (tx) => {
      const doc = await tx.identityVerification.update({
        where: { id: documentId },
        data: {
          status: 'rejected',
          rejection_reason: reason,
          reviewed_by_id: profile.id,
          reviewed_at: new Date(),
        }
      });

      await tx.profile.update({
        where: { id: doc.profile_id },
        data: { identity_verification_status: 'unverified' }
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'identity_verification',
          entity_id: documentId,
          actor_id: profile.id,
          new_value: { status: 'rejected' } as any,
          note: `verification_rejected: ${reason}`,
        }
      });
    });

    revalidatePath('/dashboard/users');
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
