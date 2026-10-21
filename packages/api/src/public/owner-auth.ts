'use server';

import { prisma } from '@Gezalink/database';
import { getServerSession } from '../auth';
import { authorizeFor } from '../domain/authorize';
import { presignStoragePut } from '../storage';

export type Result<T = void> = { data?: T; error?: string };
// permissions: n/a — self-service: grants the session user's own is_owner flag and nothing else, which is a product choice, not a role decision
export async function createOwnerProfile(input: {
  fullName: string;
}): Promise<Result> {
  const { data: { user }, error: sessionError } = await getServerSession();
  if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  // Check if profile already exists
  const existingProfile = await prisma.profile.findUnique({
    where: { id: user.id },
  });

  if (existingProfile) {
    if (existingProfile.is_owner) {
      return { data: undefined }; // Already an owner, idempotent
    }
    // Grant owner capability on top of whatever role this profile already has
    // (normally `tenant`) — owning/listing property is additive, not exclusive.
    try {
      await prisma.profile.update({
        where: { id: user.id },
        data: { is_owner: true },
      });
      return { data: undefined };
    } catch (err: unknown) {
      console.error('Owner profile upgrade error:', err);
      return { error: 'INTERNAL_SERVER_ERROR' };
    }
  }

  try {
    await prisma.profile.create({
      data: {
        id: user.id,
        full_name: input.fullName,
        phone_number: user.phone || '',
        role: 'tenant',
        is_owner: true,
      },
    });

    return { data: undefined };
  } catch (err: unknown) {
    console.error('Owner profile creation error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function generateIdentityUploadUrl(input: {
  fileName: string;
  contentType: string;
}): Promise<Result<{ signedUrl: string; storagePath: string }>> {
  const { data: { user }, error: sessionError } = await getServerSession();
  if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  // `verification.upload_identity`, own profile: the key below is minted under the caller's id.
  const auth = await authorizeFor('verification.upload_identity', { customerProfileId: user.id });
  if (auth.error) return { error: 'UNAUTHORIZED' };

  // Allowed types
  if (!['image/jpeg', 'image/png', 'application/pdf'].includes(input.contentType)) {
    return { error: 'INVALID_FILE_TYPE' };
  }

  const ext = input.fileName.split('.').pop() || 'tmp';
  const uuid = crypto.randomUUID();
  // `identity-docs/` is not on the public allow-list, so this routes to the
  // private bucket. The key is scoped to the caller's own id, minted here — a
  // presigned PUT authorises exactly one key, so this is also what stops one user
  // uploading into another's folder.
  //
  // The bucket this used to name, `'verifications'`, **does not exist** — the
  // Phase 0 inventory lists only `media`. So this flow has been returning
  // "Bucket not found" for as long as it has existed, and re-pointing it needs no
  // migration.
  const storagePath = `identity-docs/${user.id}/${uuid}.${ext}`;

  try {
    const signedUrl = await presignStoragePut(storagePath, input.contentType);
    return { data: { signedUrl, storagePath } };
  } catch (err) {
    console.error('Generate signed URL error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function submitIdentityDocument(input: {
  storagePath: string;
  fileHash: string;
  nationalIdNumber?: string;
}): Promise<Result> {
  const { data: { user }, error: sessionError } = await getServerSession();
  if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  const auth = await authorizeFor('verification.upload_identity', { customerProfileId: user.id });
  if (auth.error) return { error: 'UNAUTHORIZED' };

  // The matrix cell is "own profile" for any role; this action has only ever served owners, so
  // the flag stays as the narrower precondition.
  const profile = await prisma.profile.findUnique({
    where: { id: user.id },
  });

  if (!profile || !profile.is_owner) {
    return { error: 'UNAUTHORIZED' };
  }

  try {
    await prisma.$transaction([
      prisma.identityVerification.create({
        data: {
          profile_id: profile.id,
          document_url: input.storagePath,
          status: 'pending',
          document_hash: input.fileHash,
        },
      }),
      prisma.profile.update({
        where: { id: profile.id },
        data: {
          identity_verification_status: 'pending',
        },
      }),
    ]);

    return { data: undefined };
  } catch (err: unknown) {
    console.error('Submit identity doc error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}
