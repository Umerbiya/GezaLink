'use server';

import { prisma } from '@kiraylink/database';
import { getServerSession } from '../auth';
import { createClient } from '@supabase/supabase-js';

// Initialize admin Supabase client for storage signed URLs
const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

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
    if (existingProfile.role !== 'direct_owner') {
      return { error: 'ROLE_CONFLICT' }; // This phone is registered as another role
    }
    return { data: undefined }; // Already owner, idempotent
  }

  try {
    await prisma.profile.create({
      data: {
        id: user.id,
        full_name: input.fullName,
        phone_number: user.phone || '',
        role: 'direct_owner',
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
    const { data, error } = await supabaseAdmin.storage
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

  if (!profile || profile.role !== 'direct_owner') {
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
