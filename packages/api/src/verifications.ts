'use server';
import { err, appError } from './errors';

import { prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import crypto from 'crypto';
import { revalidatePath } from 'next/cache';
import { putStorageObject, resolveStorageHref, storageObjectExists } from './storage';
import { blockedWriteError } from './write-guard';
import { authorizeFor, authorizeListing } from './domain/authorize';

export async function getIdentityVerifications(profileId: string) {
  try {
    const docs = await prisma.identityVerification.findMany({
      where: { profile_id: profileId },
      orderBy: { created_at: 'desc' }
    });
    const withHref = await Promise.all(
      docs.map(async (d) => ({ ...d, document_href: await resolveStorageHref(d.document_url) })),
    );
    return { data: withHref, error: null };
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
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeListing('listing.media', listingId);
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;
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


    // Upload to Storage
    const ext = file.name.split('.').pop() || 'pdf';
    const path = `verifications/ownership/${listingId}/${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;

    // The private bucket, resolved from the `verifications/` prefix by
    // bucketForKey(). The old comment here ("or a secure bucket like
    // 'verifications' if it exists") was the whole problem: this is an ownership
    // document, and it was going into the bucket that is now served by a public
    // CDN domain. putStorageObject() throws rather than falling back, so a
    // misconfiguration cannot publish it.
    await putStorageObject(path, buffer, file.type || 'application/octet-stream');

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

    await prisma.auditLog.create({
      data: {
        action: 'status_change',
        entity_type: 'ownership_verification',
        entity_id: verification.id,
        actor_id: actor.id,
        new_value: { status: 'pending', listing_id: listingId, duplicate_override: overrideDuplicate } as any,
        note: 'ownership_document_uploaded',
      },
    });

    revalidatePath(`/admin/listings/${listingId}/edit`);
    revalidatePath('/admin/listings');

    return { data: verification, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function approveOwnership(listingId: string, documentId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeFor('verification.review');
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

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

    if (!(await storageObjectExists(verification.document_url))) {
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

    revalidatePath('/admin/listings');
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function rejectOwnership(listingId: string, documentId: string, reason: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeFor('verification.review');
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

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

    revalidatePath('/admin/listings');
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
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    // Users upload for themselves (the cell's "own profile"), or staff upload for them.
    const auth = await authorizeFor('verification.upload_identity', { customerProfileId: profileId });
    if (auth.error) return { data: null, error: auth.error };
    const profile = auth.data;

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

    // Private bucket — an identity document. See the note on the ownership
    // upload above.
    await putStorageObject(path, buffer, file.type || 'application/octet-stream');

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

    await prisma.auditLog.create({
      data: {
        action: 'status_change',
        entity_type: 'identity_verification',
        entity_id: verification.id,
        actor_id: profile.id,
        new_value: { status: 'pending', profile_id: profileId, duplicate_override: overrideDuplicate } as any,
        note: 'identity_document_uploaded',
      },
    });

    revalidatePath(`/admin/users/${profileId}/verify`);
    return { data: verification, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function approveIdentity(documentId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeFor('verification.review');
    if (auth.error) return { data: null, error: auth.error };
    const profile = auth.data;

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

    revalidatePath('/admin/users');
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function rejectIdentity(documentId: string, reason: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeFor('verification.review');
    if (auth.error) return { data: null, error: auth.error };
    const profile = auth.data;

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

    revalidatePath('/admin/users');
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
