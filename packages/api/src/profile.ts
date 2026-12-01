'use server';
import { appError } from './errors';

import { getServerSession } from './auth';
import { prisma } from '@Gezalink/database';
import type { PortalRole } from './types';
import { logger } from './logger';

// permissions: n/a — returns the caller's own profile; the session is the credential
export async function getMyProfile() {
  try {
    const { data: { user }, error: authError } = await getServerSession();

    if (authError || !user) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const profile = await prisma.profile.findUnique({
      where: { id: user.id },
      select: {
        id: true,
        role: true,
        full_name: true,
        status: true,
      }
    });

    if (!profile) {
      return { data: null, error: appError('NOT_FOUND', 'Profile not found') };
    }

    return {
      data: {
        id: profile.id,
        role: profile.role as PortalRole,
        full_name: profile.full_name,
        status: profile.status,
      },
      error: null,
    };
  } catch (error: unknown) {
    logger.error({ err: error }, '[profile.getMyProfile] failed');
    return { data: null, error: appError('INTERNAL', 'Failed to fetch profile') };
  }
}
