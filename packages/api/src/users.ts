'use server';
import { err, appError, getErrorCode, maybeErrorMessage } from './errors';

import {
  createAuthUser,
  deleteAuthUser,
  findAuthUserByEmail,
  getAuthUserById,
  inviteAuthUser,
  syncSessionClaims,
  updateAuthUser,
} from '@Gezalink/auth/admin';
import { prisma, Prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { portalOrigin, sendInviteEmail } from './email';
import { revalidatePath } from 'next/cache';
import type { AdminRolePickerValue, PortalRole } from './types';
import { blockedWriteError } from './write-guard';
import { actorFromProfile, can, type Action, type ActorRole } from './domain/permissions';
import { isStaffRole, V2_ROLES } from '@Gezalink/core-sdk/roles';
import { reinstateUser, suspendUser } from './role-assignment';
import { authorizeCould } from './domain/authorize';
import { logger } from './logger';

// ---------------------------------------------------------------------------
// Identity operations
// ---------------------------------------------------------------------------
// Phase 2 (docs/api/migration-to-rest-api.md §2.7): the service-role Supabase
// client is gone; the nine `auth.admin.*` calls in this file go through
// `@Gezalink/auth/admin` instead. `session-security.ts` has the rest.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Scoping helpers
// ---------------------------------------------------------------------------

// The roles a given actor may create or assign. Only an admin provisions accounts (`staff.manage`): the three staff
// roles, or a plain user. A moderator and finance read the users surface; a moderator also suspends plain users.
const CREATABLE_ROLES: Record<string, readonly AdminRolePickerValue[]> = {
  admin: ['admin', 'moderator', 'finance'],
};
const ALL_ROLES: readonly string[] = V2_ROLES;

async function ensureCanManageUsers() {
  const { data: profile, error } = await getMyProfile();
  if (error || !profile) throw new Error('Unauthorized');
  // The three v2 staff roles reach the users surface (route table §4: admin and moderator
  // write, finance read). What each may DO is the matrix's call, in `ensureCanWriteUsers`.
  if (!isStaffRole(profile.role)) {
    throw new Error('Forbidden: insufficient role');
  }
  return profile;
}

/**
 * Gate for the MUTATING user actions: the same actor as `ensureCanManageUsers`, but the decision comes
 * from `PERMISSION_MATRIX`: `staff.manage` (grant, revoke or edit staff and accounts: Admin only),
 * `user.suspend` / `user.reinstate` (Moderator on plain users, Admin on anyone). Reads keep
 * `ensureCanManageUsers`. `target` is the profile being acted on, so the matrix can refuse a moderator
 * who points `user.suspend` at staff and a staff member who points anything at themselves.
 */
async function ensureCanWriteUsers(action: Action = 'staff.manage', target?: { id: string; role: string } | null) {
  const { data: profile, error } = await getMyProfile();
  if (error || !profile) throw new Error('Unauthorized');
  const allowed = can(actorFromProfile(profile), action, {
    ownerId: target?.id ?? null,
    targetRole: (target ? target.role : null) as ActorRole | null,
  });
  if (!allowed) throw new Error('Forbidden: insufficient role');
  return profile;
}

async function loadTarget(profileId: string) {
  return prisma.profile.findUnique({ where: { id: profileId }, select: { id: true, role: true } });
}

// ---------------------------------------------------------------------------
// List users
// ---------------------------------------------------------------------------

export interface UserListItem {
  id: string;
  full_name: string;
  phone_number: string;
  role: PortalRole;
  account_type: string | null;
  status: string;
  /** True when the account holds a Verified Owner or Verified Agency badge today (derived, never stored on the profile). */
  identity_verified: boolean;
  deleted_at: Date | null;
  created_at: Date;
}

export interface UserScopeFilters {
  role?: PortalRole;
  roles?: PortalRole[];
  account_type?: 'individual' | 'agency';
}

// Shared by listUsers/getUserStats: builds the base `where` clause every query in this scope applies.
function buildScopedWhere(filters?: UserScopeFilters): Prisma.ProfileWhereInput {
  // v2 roles carry no geographic scope (R8): every staff role that reaches this surface sees every profile.
  return {
    ...(filters?.role && { role: filters.role }),
    ...(filters?.roles && { role: { in: filters.roles } }),
    ...(filters?.account_type && { account_type: filters.account_type }),
  };
}

/**
 * "Holds a document badge today" (D17, S3.4): an approved ID or business licence that has not passed its end date. The same
 * predicate as the SQL `_profile_trust_badges` (which is the one derivation); written as a Prisma filter only because a list
 * query filters and counts rows and cannot call a per-profile function. The phone badge is not a document check and does not count.
 */
const documentBadgeWhere = (): Prisma.VerificationWhereInput => ({
  kind: { in: ['identity', 'business_license'] },
  status: 'approved',
  OR: [{ expires_on: null }, { expires_on: { gte: new Date(new Date().toISOString().slice(0, 10)) } }],
});
const IDENTITY_APPROVED = () => ({ some: documentBadgeWhere() }) satisfies Prisma.VerificationListRelationFilter;

export async function listUsers(filters?: UserScopeFilters & {
  search?: string;
  /** Defaults to 'active' — matches the historical behavior of hiding suspended and deleted accounts. */
  status?: 'active' | 'deactivated' | 'all';
  verification?: 'verified' | 'unverified';
  page?: number;
  pageSize?: number;
}) {
  const actor = await ensureCanManageUsers().catch(() => null);
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized'), total: 0 };

  const page = filters?.page ?? 1;
  const pageSize = filters?.pageSize ?? 20;
  const skip = (page - 1) * pageSize;

  try {
    const status = filters?.status ?? 'active';
    const where: Prisma.ProfileWhereInput = {
      ...buildScopedWhere(filters),
      ...(status === 'active' && { status: 'active' }),
      ...(status === 'deactivated' && { status: { in: ['suspended', 'deleted'] } }),
      ...(filters?.verification === 'verified' && { verifications: IDENTITY_APPROVED() }),
      ...(filters?.verification === 'unverified' && { verifications: { none: documentBadgeWhere() } }),
      ...(filters?.search && {
        AND: [
          {
            OR: [
              { full_name: { contains: filters.search, mode: 'insensitive' } },
              { phone_number: { contains: filters.search } },
            ],
          },
        ],
      }),
    };

    const [users, total] = await Promise.all([
      prisma.profile.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: { created_at: 'desc' },
        select: {
          id: true,
          full_name: true,
          phone_number: true,
          role: true,
          account_type: true,
          status: true,
          deleted_at: true,
          created_at: true,
          verifications: { where: documentBadgeWhere(), select: { id: true }, take: 1 },
        },
      }),
      prisma.profile.count({ where }),
    ]);

    const items = users.map(({ verifications, ...u }) => ({ ...u, identity_verified: verifications.length > 0 }));
    return { data: items as UserListItem[], error: null, total };
  } catch (e: unknown) {
    logger.error({ err: e }, '[users.listUsers] failed');
    return { data: null, error: appError('INTERNAL', 'An unexpected error occurred'), total: 0 };
  }
}

// ---------------------------------------------------------------------------
// Aggregate counts for the list page's stat tiles — the same role scope as listUsers but ignoring
// search/status/verification, so each tile is a stable, one-click filter regardless of the current filter.
// ---------------------------------------------------------------------------

export interface UserStats {
  /** All profiles in scope, active + deactivated. */
  total: number;
  active: number;
  deactivated: number;
  verified: number;
  pending: number;
}

export async function getUserStats(filters?: UserScopeFilters) {
  const actor = await ensureCanManageUsers().catch(() => null);
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

  try {
    const scoped = buildScopedWhere(filters);
    const [total, deactivated, verified, pending] = await Promise.all([
      prisma.profile.count({ where: scoped }),
      prisma.profile.count({ where: { ...scoped, status: { in: ['suspended', 'deleted'] } } }),
      prisma.profile.count({ where: { ...scoped, verifications: IDENTITY_APPROVED() } }),
      prisma.profile.count({ where: { ...scoped, verifications: { some: { kind: { in: ['identity', 'business_license'] }, status: 'submitted' } } } }),
    ]);

    const stats: UserStats = { total, active: total - deactivated, deactivated, verified, pending };
    return { data: stats, error: null };
  } catch (e: unknown) {
    logger.error({ err: e }, '[users.getUserStats] failed');
    return { data: null, error: appError('INTERNAL', 'An unexpected error occurred') };
  }
}

// ---------------------------------------------------------------------------
// Get single profile with audit trail
// ---------------------------------------------------------------------------

export async function getUserDetail(profileId: string) {
  await ensureCanManageUsers();

  try {
    const [profile, auditLogs] = await Promise.all([
      prisma.profile.findUnique({
        where: { id: profileId },
        select: {
          id: true,
          full_name: true,
          phone_number: true,
          role: true,
          account_type: true,
          status: true,
          deleted_at: true,
          created_at: true,
          updated_at: true,
          agency_profile: { select: { business_name: true, slug: true, license_number: true } },
          verifications: {
            select: { id: true, kind: true, status: true, reviewed_at: true, created_at: true },
            orderBy: { created_at: 'desc' },
          },
        },
      }),
      prisma.auditLog.findMany({
        where: { OR: [{ actor_id: profileId }, { entity_type: 'profile', entity_id: profileId }] },
        orderBy: { created_at: 'desc' },
        take: 20,
      }),
    ]);

    if (!profile) return { data: null, error: appError('NOT_FOUND', 'Profile not found') };

    // Email lives on the auth user, not public.profiles.
    let email: string | null = null;
    try {
      // Null for a phone-only account's synthetic address — this value is
      // rendered in the admin UI and must never show `<msisdn>@phone.…invalid`.
      email = (await getAuthUserById(profileId))?.email ?? null;
    } catch {
      // Non-fatal — just leave email null
    }

    // D17 (S3.4): the badges this account holds now, from the one SQL derivation, never worked out again from the rows here.
    const badgeRows = await prisma.$queryRaw<{ b: string[] | null }[]>`SELECT public._profile_trust_badges(${profileId}::uuid) AS b`;

    return { data: { profile: { ...profile, email, trust_badges: badgeRows[0]?.b ?? [] }, auditLogs }, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Create user — invite flow (service role, server-only)
// ---------------------------------------------------------------------------

export interface CreateUserInput {
  full_name: string;
  phone_number: string;
  email: string;
  role: AdminRolePickerValue;
  /** Optional temporary password — if provided, sets password directly */
  temp_password?: string;
}

export async function createUser(input: CreateUserInput) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const actor = await ensureCanWriteUsers();

    // Enforce scoping rules
    const allowed = CREATABLE_ROLES[actor.role] ?? [];
    if (!ALL_ROLES.includes(input.role) || !allowed.includes(input.role)) {
      return { data: null, error: appError('FORBIDDEN', `Your role cannot create a ${input.role} user.`) };
    }

    // Duplicate phone check
    const existing = await prisma.profile.findUnique({
      where: { phone_number: input.phone_number },
    });
    if (existing) {
      return { data: null, error: appError('CONFLICT', 'A user with this phone number already exists.') };
    }

    // Check if an orphaned auth user already exists for this email (from a previous failed
    // attempt). Reuse it ONLY if nobody has ever signed into it (lastSignInAt is null) —
    // matching by email alone isn't safe, since a real tenant/broker/owner account could
    // legitimately share that email; overwriting their profile via upsert below would hijack
    // their account and role. An untouched auth row with no sign-in is unambiguously a leftover
    // from a prior failed admin-creation attempt, never a live account.
    //
    // `lastSignInAt` exists on ba_user specifically so this check survives the
    // migration; it is maintained by the session-create hook. And the lookup is a
    // single indexed row rather than `listUsers()`'s paginated first page, so it
    // keeps working past 50 auth users — which the old code did not.
    let authUserId: string;
    let isOrphan = false;

    const matchedUser = await findAuthUserByEmail(input.email);
    if (matchedUser?.lastSignInAt) {
      return { data: null, error: appError('CONFLICT', 'A user with this email address is already registered and active.') };
    }
    const orphanedUser = matchedUser && !matchedUser.lastSignInAt ? matchedUser : undefined;

    if (orphanedUser) {
      // Reuse the orphaned auth user instead of failing with "already registered"
      authUserId = orphanedUser.id;
      isOrphan = true;
      console.warn('[createUser] Found orphaned auth user for email, reusing:', authUserId);
    } else if (input.temp_password) {
      try {
        const created = await createAuthUser({
          email: input.email,
          password: input.temp_password,
          name: input.full_name,
          // Mirrors `email_confirm: true`.
          emailVerified: true,
        });
        authUserId = created.id;
      } catch (authError: unknown) {
        console.error('[createUser] createAuthUser failed', authError);
        return { data: null, error: appError('INTERNAL', `Auth creation failed: ${maybeErrorMessage(authError) ?? 'unknown error'}`) };
      }
    } else {
      try {
        // An admin vouching for this account is sufficient proof of the email —
        // don't additionally require the invited user to "verify" it. They still
        // set their own password via the invite link; this only removes the
        // separate confirmation gate. `inviteAuthUser` sets emailVerified itself,
        // so the separate pre-confirm call the old code needed is gone.
        const { user, url } = await inviteAuthUser({
          email: input.email,
          name: input.full_name,
          origin: portalOrigin(),
        });
        authUserId = user.id;
        await sendInviteEmail(input.email, url, { fullName: input.full_name, invitedByRole: actor.role });
      } catch (inviteError: unknown) {
        console.error('[createUser] invite failed', inviteError);
        return { data: null, error: appError('INTERNAL', `Invite failed: ${maybeErrorMessage(inviteError) ?? 'unknown error'}`) };
      }
    }

    // Create the profile in one transaction. If this fails, we delete the auth user to prevent orphan accumulation.
    try {
      await prisma.$transaction(async (tx) => {
        // `profiles` rows are created in TypeScript (packages/auth identity.ts); upsert so an orphan from a failed attempt is reused.
        await tx.profile.upsert({
          where: { id: authUserId },
          create: { id: authUserId, full_name: input.full_name, phone_number: input.phone_number, role: input.role, status: 'active' },
          update: { full_name: input.full_name, phone_number: input.phone_number, role: input.role },
        });

        await tx.auditLog.create({
          data: {
            action: 'staff_role_granted',
            entity_type: 'profile',
            entity_id: authUserId,
            actor_id: actor.id,
            new_value: { role: input.role, full_name: input.full_name },
            note: `User created with role ${input.role} by ${actor.role}`,
          },
        });
      });
    } catch (txError: unknown) {
      // Prisma transaction failed — if we just created a fresh auth user, delete it
      // so the admin can retry with the same email without getting "already registered".
      if (!isOrphan) {
        console.error('[createUser] Prisma transaction failed, cleaning up auth user', authUserId);
        // deleteAuthUser logs and swallows, matching the .catch() this replaces.
        await deleteAuthUser(authUserId);
      }
      console.error('[createUser] Transaction error:', txError);
      return { data: null, error: appError('INTERNAL', `Failed to create user profile: ${maybeErrorMessage(txError) ?? 'unknown error'}`) };
    }

    revalidatePath('/admin/users');
    return { data: { id: authUserId }, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Update role (grant or revoke a staff role: `staff.manage`, admin only)
// ---------------------------------------------------------------------------

export async function updateUserRole(profileId: string, newRole: AdminRolePickerValue | 'user') {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const actor = await ensureCanWriteUsers('staff.manage', await loadTarget(profileId));

    if (!ALL_ROLES.includes(newRole)) {
      return { data: null, error: appError('VALIDATION_ERROR', `Unknown role: ${newRole}`) };
    }

    const updated = await prisma.$transaction(async (tx) => {
      const old = await tx.profile.findUniqueOrThrow({ where: { id: profileId } });
      // Staff cannot list (profiles_account_type_users_only), so a promotion also clears the lister presentation.
      const result = await tx.profile.update({
        where: { id: profileId },
        data: { role: newRole, ...(newRole !== 'user' && { account_type: null }) },
      });
      await tx.auditLog.create({
        data: {
          action: newRole === 'user' ? 'staff_role_revoked' : 'staff_role_granted',
          entity_type: 'profile',
          entity_id: profileId,
          actor_id: actor.id,
          old_value: { role: old.role },
          new_value: { role: newRole },
          note: `Role changed from ${old.role} to ${newRole}`,
        },
      });
      return result;
    });

    /**
     * Re-stamp the new role onto the user's live sessions. The portal middleware authorizes `/admin/*` from `portalRole`
     * carried in a signed session cookie (migration plan §2.6), written once when the session is created. Without this a
     * role change would not reach the middleware until the user's next sign-in; with it the exposure is bounded by the
     * 5-minute cookie-cache window. Not a security boundary on its own: every action re-checks the role server-side.
     */
    await syncSessionClaims(profileId).catch((syncError) =>
      console.error(`[updateUserRole] failed to re-stamp session claims for ${profileId}`, syncError),
    );

    revalidatePath('/admin/users');
    revalidatePath(`/admin/users/${profileId}`);
    return { data: updated, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Deactivate / reactivate
// ---------------------------------------------------------------------------

/** Suspend an account from the users page. The status door (`role-assignment.ts`) applies `user.suspend`, the deny-list and the audit row. */
export async function deactivateUser(profileId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;
  const gate = await authorizeCould('user.suspend');
  if (gate.error) return { data: null, error: gate.error };
  const res = await suspendUser(profileId, 'Deactivated from the users page');
  return res.error ? { data: null, error: res.error } : { data: true, error: null };
}

/** Reinstate a suspended account (`user.reinstate`). */
export async function reactivateUser(profileId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;
  const gate = await authorizeCould('user.reinstate');
  if (gate.error) return { data: null, error: gate.error };
  const res = await reinstateUser(profileId);
  return res.error ? { data: null, error: res.error } : { data: true, error: null };
}

// ---------------------------------------------------------------------------
// Edit Profile
// ---------------------------------------------------------------------------

export async function updateUserProfile(profileId: string, data: { full_name: string; phone_number: string }) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const actor = await ensureCanWriteUsers();

    // Check for phone duplicate
    if (data.phone_number) {
      const existing = await prisma.profile.findUnique({ where: { phone_number: data.phone_number } });
      if (existing && existing.id !== profileId) {
        return { data: null, error: appError('CONFLICT', 'Phone number is already in use by another user.') };
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.profile.update({
        where: { id: profileId },
        data: {
          full_name: data.full_name,
          phone_number: data.phone_number,
        },
      });

      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'profile',
          entity_id: profileId,
          actor_id: actor.id,
          note: `Profile updated by admin`,
        },
      });

      return result;
    });

    revalidatePath('/admin/users');
    revalidatePath(`/admin/users/${profileId}`);
    return { data: updated, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Update email / password (admin override — service role)
// ---------------------------------------------------------------------------

export async function updateUserCredentials(
  profileId: string,
  data: { email?: string; password?: string }
) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const actor = await ensureCanWriteUsers();

    const email = data.email?.trim();
    const password = data.password;

    if (!email && !password) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Provide an email or password to update.') };
    }
    if (password && password.length < 8) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Password must be at least 8 characters.') };
    }

    if (email) {
      const matchedUser = await findAuthUserByEmail(email);
      if (matchedUser && matchedUser.id !== profileId) {
        return { data: null, error: appError('CONFLICT', 'A user with this email address is already in use.') };
      }
    }

    try {
      await updateAuthUser(profileId, {
        // Admin-set email changes don't need re-verification either — same
        // rationale as the invite path in createUser above.
        ...(email ? { email, emailVerified: true } : {}),
        ...(password ? { password } : {}),
      });
    } catch (updateError: unknown) {
      console.error('[updateUserCredentials] updateAuthUser failed', updateError);
      return { data: null, error: appError('INTERNAL', `Failed to update credentials: ${maybeErrorMessage(updateError) ?? 'unknown error'}`) };
    }

    await prisma.auditLog.create({
      data: {
        action: 'admin_override',
        entity_type: 'profile',
        entity_id: profileId,
        actor_id: actor.id,
        note: `Admin updated ${[email && 'email', password && 'password'].filter(Boolean).join(' & ')}`,
      },
    });

    revalidatePath('/admin/users');
    revalidatePath(`/admin/users/${profileId}`);
    return { data: true, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Delete Profile
// ---------------------------------------------------------------------------

export async function deleteUserProfile(profileId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const actor = await ensureCanWriteUsers();

    // Check if there are related records that prevent hard deletion
    // A profile with listings is only soft-deleted (listings.owner_id is ON DELETE RESTRICT); the FK fallback below catches the rest.
    const listingsCount = await prisma.listing.count({ where: { owner_id: profileId } });
    const hasRelatedRecords = listingsCount > 0;

    await prisma.$transaction(async (tx) => {
      if (hasRelatedRecords) {
        // Soft delete
        await tx.profile.update({
          where: { id: profileId },
          data: { deleted_at: new Date(), status: 'deleted' },
        });
        await tx.auditLog.create({
          data: {
            action: 'admin_override',
            entity_type: 'profile',
            entity_id: profileId,
            actor_id: actor.id,
            note: 'User soft-deleted due to existing related records',
          },
        });
      } else {
        // Try to hard delete
        try {
          await tx.profile.delete({
            where: { id: profileId },
          });
          await tx.auditLog.create({
            data: {
              action: 'admin_override',
              entity_type: 'profile',
              entity_id: profileId,
              actor_id: actor.id,
              note: 'User hard-deleted',
            },
          });
        } catch (delErr: unknown) {
          // Fallback to soft delete if FK constraint fails
          if (getErrorCode(delErr) === 'P2003') {
            await tx.profile.update({
              where: { id: profileId },
              data: { deleted_at: new Date(), status: 'deleted' },
            });
            await tx.auditLog.create({
              data: {
                action: 'admin_override',
                entity_type: 'profile',
                entity_id: profileId,
                actor_id: actor.id,
                note: 'User soft-deleted (fallback from FK constraint)',
              },
            });
          } else {
            throw delErr;
          }
        }
      }
    });

    if (!hasRelatedRecords) {
      // Also delete auth user if it was hard deleted. deleteAuthUser logs and
      // swallows, matching the .catch() this replaces — a failed auth cleanup must
      // not roll back a completed profile deletion.
      await deleteAuthUser(profileId);
    }

    revalidatePath('/admin/users');
    return { data: true, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred during deletion');
  }
}
