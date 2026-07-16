'use server';

import { prisma } from '@Gezalink/database';
import { getServerSession } from '../auth';
import { getSupabaseAdmin } from '../supabase-admin';

export type Result<T = void> = { data?: T; error?: string };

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
    } catch (err: any) {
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
  } catch (err: any) {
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

  // Allowed types
  if (!['image/jpeg', 'image/png', 'application/pdf'].includes(input.contentType)) {
    return { error: 'INVALID_FILE_TYPE' };
  }

  const ext = input.fileName.split('.').pop() || 'tmp';
  const uuid = crypto.randomUUID();
  const storagePath = `identity-docs/${user.id}/${uuid}.${ext}`;

  try {
    const { data, error } = await getSupabaseAdmin().storage
      .from('verifications')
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
  } catch (err: any) {
    console.error('Submit identity doc error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}
