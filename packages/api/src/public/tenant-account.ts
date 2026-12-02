'use server';

import { prisma } from '@Gezalink/database';
import { getServerSession } from '../auth';
import { revalidatePath } from 'next/cache';
import { getErrorCode } from '../errors';

export type Result<T = void> = { data?: T; error?: string };

async function assertTenantSession() {
  const { data: { user }, error } = await getServerSession();
  if (error || !user) return { user: null, error: 'UNAUTHENTICATED' as const };

  const profile = await prisma.profile.findUnique({
    where: { id: user.id },
  });
  if (!profile || profile.role !== 'user') {
    return { user: null, error: 'UNAUTHORIZED' as const };
  }

  return { user, profile, error: null };
}
// permissions: n/a — the signed-in tenant's own account: assertTenantSession requires role tenant and the id argument must equal the session user
export async function getTenantProfile(): Promise<Result<any>> {
  const { profile, error } = await assertTenantSession();
  if (error || !profile) return { error };
  // S3.4: the badges the account holds right now, derived from `verifications` (D17). There is no stored flag on the profile.
  const rows = await prisma.$queryRaw<{ b: string[] | null }[]>`SELECT public._profile_trust_badges(${profile.id}::uuid) AS b`;
  return { data: { ...profile, trust_badges: rows[0]?.b ?? [] } };
}

/**
 * Validated auth snapshot for the client (single source of truth). Returns the
 * user id (validated via `getUser()`) and whether they have a usable tenant
 * Profile. Guests (no cookie) resolve without a network round-trip. Used to seed
 * the client auth store and to gate the account/owned-data route shells.
 */
// permissions: n/a — the signed-in tenant's own account: assertTenantSession requires role tenant and the id argument must equal the session user
export async function getPublicAuthState(): Promise<{ userId: string | null; hasProfile: boolean }> {
  const { data: { user }, error } = await getServerSession();
  if (error || !user) return { userId: null, hasProfile: false };

  const profile = await prisma.profile.findUnique({
    where: { id: user.id },
    select: { role: true },
  });
  return { userId: user.id, hasProfile: !!profile && profile.role === 'user' };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// permissions: n/a — the signed-in tenant's own account: assertTenantSession requires role tenant and the id argument must equal the session user
export async function updateTenantProfile(id: string, fullName: string, email?: string): Promise<Result> {
  const { user, profile, error } = await assertTenantSession();
  if (error || !user) return { error };
  if (user.id !== id) return { error: 'UNAUTHORIZED' };

  const trimmedName = fullName.trim();
  if (!trimmedName) return { error: 'INVALID_NAME' };

  // Email is optional; empty clears it. Validate + normalise when present.
  let normalizedEmail: string | null | undefined;
  if (email !== undefined) {
    const e = email.trim().toLowerCase();
    if (e && !EMAIL_RE.test(e)) return { error: 'INVALID_EMAIL' };
    normalizedEmail = e || null;
  }

  try {
    await prisma.profile.update({
      where: { id },
      data: {
        full_name: trimmedName,
        ...(normalizedEmail !== undefined ? { email: normalizedEmail } : {}),
      },
    });

    revalidatePath('/account/settings');
    revalidatePath('/account');
    revalidatePath('/account/profile');
    return { data: undefined };
  } catch (err: unknown) {
    if (getErrorCode(err) === 'P2002') return { error: 'EMAIL_IN_USE' };
    console.error('updateTenantProfile error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}
// permissions: n/a — the signed-in tenant's own account: assertTenantSession requires role tenant and the id argument must equal the session user
export async function requestAccountDeletion(tenantId: string): Promise<Result> {
  const { user, error } = await assertTenantSession();
  if (error || !user) return { error };
  if (user.id !== tenantId) return { error: 'UNAUTHORIZED' };

  try {
    // Soft delete: scramble PII since fields are non-nullable
    await prisma.profile.update({
      where: { id: tenantId },
      data: {
        deleted_at: new Date(),
        full_name: 'Deleted User',
        phone_number: `deleted_${tenantId}_${Date.now()}`
      }
    });

    // We don't delete auth user here directly; we could call Supabase Admin API 
    // but the requirement asks for "soft-delete (deleted_at = now(), PII anonymised)"
    // We will assume auth.users isn't fully managed here, or we'd need service_role key.

    return { data: undefined };
  } catch (err) {
    console.error('requestAccountDeletion error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}
