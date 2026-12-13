'use server';

import { prisma } from '@Gezalink/database';
import { getServerSession } from '../auth';
import { assertCan } from '../core/permissions';
import { requireActiveUser } from '../core/require-active-user';
import { revalidatePath } from 'next/cache';
import { getErrorCode } from '../errors';

export type Result<T = void> = { data?: T; error?: string };

/**
 * The member area is for the role `user`. R2.4 (AUD-011): `requireActiveUser` also applies the account status, so a deleted profile gets
 * nothing and a suspended one reads but cannot write (`account_suspended`).
 */
async function assertMemberSession(opts: { write: boolean }) {
  const gate = await requireActiveUser(opts);
  if (!gate.ok) return { actor: null, error: gate.error };
  if (gate.actor.role !== 'user') return { actor: null, error: 'UNAUTHORIZED' as const };
  return { actor: gate.actor, error: null };
}

export async function getMemberProfile(): Promise<Result<any>> {
  const auth = await assertMemberSession({ write: false });
  if (auth.error) return { error: auth.error };
  assertCan(auth.actor, 'account.own_data', { ownerId: auth.actor.id });
  const profile = await prisma.profile.findUnique({ where: { id: auth.actor.id } });
  if (!profile) return { error: 'UNAUTHORIZED' };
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

export async function getPublicAuthState(): Promise<{ userId: string | null; hasProfile: boolean }> {
  const { data: { user }, error } = await getServerSession();
  if (error || !user) return { userId: null, hasProfile: false };

  // A deleted profile (or one soft-deleted) has no member area: `hasProfile: false` closes it. A suspended one keeps its reads.
  const gate = await requireActiveUser({ write: false });
  if (gate.ok) assertCan(gate.actor, 'account.own_data', { ownerId: gate.actor.id });
  return { userId: user.id, hasProfile: gate.ok && gate.actor.role === 'user' };
}


const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function updateMemberProfile(id: string, fullName: string, email?: string): Promise<Result> {
  const auth = await assertMemberSession({ write: true });
  if (auth.error) return { error: auth.error };
  assertCan(auth.actor, 'account.own_data', { ownerId: auth.actor.id });
  if (auth.actor.id !== id) return { error: 'UNAUTHORIZED' };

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
    console.error('updateMemberProfile error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function requestAccountDeletion(tenantId: string): Promise<Result> {
  const auth = await assertMemberSession({ write: true });
  if (auth.error) return { error: auth.error };
  assertCan(auth.actor, 'account.own_data', { ownerId: auth.actor.id });
  if (auth.actor.id !== tenantId) return { error: 'UNAUTHORIZED' };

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
