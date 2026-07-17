'use server';
import { err, appError } from './errors';

import { createServerClient } from '@supabase/ssr';
import { prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import type { PortalRole } from './types';

// ---------------------------------------------------------------------------
// Service-role Supabase client (server-only, never exposed to client)
// ---------------------------------------------------------------------------
function createServiceClient() {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      cookies: { getAll: () => [], setAll: () => { } },
    }
  );
}

// ---------------------------------------------------------------------------
// Scoping helpers
// ---------------------------------------------------------------------------

// Roles a given actor is allowed to create.
// Note (pr.web-portal §2.3–§2.4): city_finance and call_center_agent staff are
// owned by the City Admin of their city — Super Admin does NOT provision them
// directly. Super Admin still manages super_admin/city_admin/subcity_admin
// globally, and end-user roles (owner/tenant) for platform-wide fixes.
const CREATABLE_ROLES: Record<string, PortalRole[]> = {
  super_admin: ['super_admin', 'city_admin', 'subcity_admin', 'direct_owner', 'tenant'],
  city_admin: ['subcity_admin', 'city_finance', 'call_center_agent', 'direct_owner', 'tenant'],
};

async function ensureCanManageUsers() {
  const { data: profile, error } = await getMyProfile();
  if (error || !profile) throw new Error('Unauthorized');
  if (!['super_admin', 'city_admin'].includes(profile.role)) {
    throw new Error('Forbidden: insufficient role');
  }
  return profile;
}

// ---------------------------------------------------------------------------
// List users
// ---------------------------------------------------------------------------

export interface UserListItem {
  id: string;
  full_name: string;
  phone_number: string;
  role: PortalRole;
  is_owner: boolean;
  identity_verification_status: string;
  identity_verified_at: Date | null;
  deleted_at: Date | null;
  created_at: Date;
  subcity_admin?: {
    is_active: boolean;
    assigned_sub_city: { name: string; city: { name: string } };
  } | null;
  city_admin?: {
    is_active: boolean;
    assigned_city: { name: string };
  } | null;
  city_finance?: {
    is_active: boolean;
    assigned_city: { name: string };
  } | null;
}

export interface UserScopeFilters {
  role?: PortalRole;
  roles?: PortalRole[];
  is_owner?: boolean;
}

// Shared by listUsers/getUserStats — resolves the actor's jurisdiction (if any)
// and builds the base `where` clause every query in this scope must apply.
async function buildScopedWhere(actor: { id: string; role: string }, filters?: UserScopeFilters) {
  let cityFilter: string | undefined;
  let callCenterAgentIds: string[] = [];
  if (actor.role === 'city_admin') {
    const adminProfile = await (prisma as any).cityAdminProfile.findUnique({
      where: { id: actor.id },
      select: { assigned_city_id: true },
    });
    cityFilter = adminProfile?.assigned_city_id;
    if (cityFilter) {
      const assignments = await (prisma as any).callCenterAssignment.findMany({
        where: { city_id: cityFilter },
        select: { profile_id: true },
      });
      callCenterAgentIds = assignments.map((a: any) => a.profile_id);
    }
  }

  const where: any = {
    ...(filters?.role && { role: filters.role }),
    ...(filters?.roles && { role: { in: filters.roles } }),
    ...(filters?.is_owner !== undefined && { is_owner: filters.is_owner }),
    // For city_admin scoping — apply city filter to roles that are city-bound
    ...(cityFilter && {
      OR: [
        { subcity_admin: { assigned_sub_city: { city_id: cityFilter } } },
        { local_broker: { primary_sub_city: { city_id: cityFilter } } },
        { city_finance: { assigned_city_id: cityFilter } },
        { id: { in: callCenterAgentIds } },
        { role: { notIn: ['subcity_admin', 'local_broker', 'city_finance', 'call_center_agent', 'city_admin'] } },
      ],
    }),
  };

  return where;
}

export async function listUsers(filters?: UserScopeFilters & {
  search?: string;
  /** Defaults to 'active' — matches the historical behavior of hiding deactivated accounts. */
  status?: 'active' | 'deactivated' | 'all';
  verification?: 'verified' | 'pending' | 'unverified' | 'rejected';
  page?: number;
  pageSize?: number;
}) {
  const actor = await ensureCanManageUsers().catch(() => null);
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized'), total: 0 };

  const page = filters?.page ?? 1;
  const pageSize = filters?.pageSize ?? 20;
  const skip = (page - 1) * pageSize;

  try {
    const scoped = await buildScopedWhere(actor, filters);
    const status = filters?.status ?? 'active';
    const where: any = {
      ...scoped,
      ...(status === 'active' && { deleted_at: null }),
      ...(status === 'deactivated' && { deleted_at: { not: null } }),
      ...(filters?.verification && { identity_verification_status: filters.verification }),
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
          is_owner: true,
          identity_verification_status: true,
          identity_verified_at: true,
          deleted_at: true,
          created_at: true,
          subcity_admin: {
            select: {
              is_active: true,
              assigned_sub_city: {
                select: { name: true, city: { select: { name: true } } },
              },
            },
          },
          city_admin: {
            select: {
              is_active: true,
              assigned_city: {
                select: { name: true },
              },
            },
          },
          city_finance: {
            select: {
              is_active: true,
              assigned_city: {
                select: { name: true },
              },
            },
          },
        },
      }),
      prisma.profile.count({ where }),
    ]);

    return { data: users as UserListItem[], error: null, total };
  } catch (e: any) {
    return { data: null, error: appError('INTERNAL', 'An unexpected error occurred'), total: 0 };
  }
}

// ---------------------------------------------------------------------------
// Aggregate counts for the list page's stat tiles — reflects the same role/
// jurisdiction scope as listUsers but ignores search/status/verification so
// each tile is a stable, one-click filter regardless of the current filter.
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
    const scoped = await buildScopedWhere(actor, filters);
    const [total, deactivated, verified, pending] = await Promise.all([
      prisma.profile.count({ where: scoped }),
      prisma.profile.count({ where: { ...scoped, deleted_at: { not: null } } }),
      prisma.profile.count({ where: { ...scoped, identity_verification_status: 'verified' } }),
      prisma.profile.count({ where: { ...scoped, identity_verification_status: 'pending' } }),
    ]);

    const stats: UserStats = { total, active: total - deactivated, deactivated, verified, pending };
    return { data: stats, error: null };
  } catch (e: any) {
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
          is_owner: true,
          assignment_status: true,
          identity_verification_status: true,
          identity_verified_at: true,
          deleted_at: true,
          created_at: true,
          updated_at: true,
          subcity_admin: {
            select: {
              is_active: true,
              assignment_status: true,
              block_reason: true,
              blocked_at: true,
              subcity_phone_number: true,
              assigned_sub_city: {
                select: { id: true, name: true, city: { select: { id: true, name: true } } },
              },
            },
          },
          city_admin: {
            select: {
              is_active: true,
              assignment_status: true,
              block_reason: true,
              blocked_at: true,
              assigned_city: {
                select: { id: true, name: true },
              },
            },
          },
        },
      }),
      prisma.auditLog.findMany({
        where: { actor_id: profileId },
        orderBy: { created_at: 'desc' },
        take: 20,
      }),
    ]);

    if (!profile) return { data: null, error: appError('NOT_FOUND', 'Profile not found') };

    // Fetch email from Supabase Auth (stored there, not in public.profiles)
    let email: string | null = null;
    try {
      const supabase = createServiceClient();
      const { data: authUser } = await supabase.auth.admin.getUserById(profileId);
      email = authUser?.user?.email ?? null;
    } catch {
      // Non-fatal — just leave email null
    }

    return { data: { profile: { ...profile, email }, auditLogs }, error: null };
  } catch (e: any) {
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
  role: PortalRole;
  /** Required when role = subcity_admin */
  sub_city_id?: string;
  /** Required when role = city_admin */
  city_id?: string;
  /** Optional temporary password — if provided, sets password directly */
  temp_password?: string;
}

export async function createUser(input: CreateUserInput) {
  try {
    const actor = await ensureCanManageUsers();

    // Enforce scoping rules
    const allowed = CREATABLE_ROLES[actor.role] ?? [];
    if (!allowed.includes(input.role)) {
      return { data: null, error: `Your role cannot create a ${input.role} user.` };
    }

    if (input.role === 'subcity_admin' && !input.sub_city_id) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Sub-city assignment is required for subcity_admin.') };
    }

    if (input.role === 'subcity_admin' && input.sub_city_id && actor.role === 'city_admin') {
      const adminProfile = await (prisma as any).cityAdminProfile.findUnique({ where: { id: actor.id } });
      const targetSubCity = await prisma.subCity.findUnique({ where: { id: input.sub_city_id } });
      if (!adminProfile || !targetSubCity || targetSubCity.city_id !== adminProfile.assigned_city_id) {
        return { data: null, error: appError('FORBIDDEN', 'You can only assign sub-cities within your assigned city.') };
      }
    }

    const requiresCity = ['city_admin', 'city_finance', 'call_center_agent'].includes(input.role);
    if (requiresCity && !input.city_id) {
      return { data: null, error: appError('VALIDATION_ERROR', `City assignment is required for ${input.role}.`) };
    }

    if (requiresCity && input.city_id && actor.role === 'city_admin') {
      const adminProfile = await (prisma as any).cityAdminProfile.findUnique({ where: { id: actor.id } });
      if (!adminProfile || input.city_id !== adminProfile.assigned_city_id) {
        return { data: null, error: appError('FORBIDDEN', 'You can only assign users to your assigned city.') };
      }
    }

    // Duplicate phone check
    const existing = await prisma.profile.findUnique({
      where: { phone_number: input.phone_number },
    });
    if (existing) {
      return { data: null, error: appError('CONFLICT', 'A user with this phone number already exists.') };
    }

    const supabase = createServiceClient();

    // Check if an orphaned auth user already exists for this email (from a previous failed
    // attempt). Reuse it ONLY if nobody has ever signed into it (last_sign_in_at is null) —
    // matching by email alone isn't safe, since a real tenant/broker/owner account could
    // legitimately share that email; overwriting their profile via upsert below would hijack
    // their account and role. An untouched auth row with no sign-in is unambiguously a leftover
    // from a prior failed admin-creation attempt, never a live account.
    let authUserId: string;
    let isOrphan = false;

    const { data: existingAuthList } = await supabase.auth.admin.listUsers();
    const matchedUser = existingAuthList?.users?.find(
      (u) => u.email?.toLowerCase() === input.email.toLowerCase()
    );
    if (matchedUser && matchedUser.last_sign_in_at) {
      return { data: null, error: appError('CONFLICT', 'A user with this email address is already registered and active.') };
    }
    const orphanedUser = matchedUser && !matchedUser.last_sign_in_at ? matchedUser : undefined;

    if (orphanedUser) {
      // Reuse the orphaned auth user instead of failing with "already registered"
      authUserId = orphanedUser.id;
      isOrphan = true;
      console.warn('[createUser] Found orphaned auth user for email, reusing:', authUserId);
    } else if (input.temp_password) {
      const { data, error } = await supabase.auth.admin.createUser({
        email: input.email,
        password: input.temp_password,
        email_confirm: true,
        user_metadata: { full_name: input.full_name },
      });
      if (error || !data.user) {
        console.error('[createUser] Supabase auth.admin.createUser failed', error);
        return { data: null, error: appError('INTERNAL', `Auth creation failed: ${error?.message ?? 'unknown error'}`) };
      }
      authUserId = data.user.id;
    } else {
      const { data, error } = await supabase.auth.admin.inviteUserByEmail(input.email, {
        data: { full_name: input.full_name },
      });
      if (error || !data.user) {
        console.error('[createUser] Supabase auth.admin.inviteUserByEmail failed', error);
        return { data: null, error: appError('INTERNAL', `Invite failed: ${error?.message ?? 'unknown error'}`) };
      }
      authUserId = data.user.id;
    }

    // "Direct Owner" is a capability layered on top of `tenant`, not a distinct role —
    // translate the picker's selection into the underlying role + flag.
    const effectiveRole = input.role === 'direct_owner' ? 'tenant' : input.role;
    const effectiveIsOwner = input.role === 'direct_owner';

    // Create profile + optional sub-profile in one transaction.
    // If this fails, we delete the auth user to prevent orphan accumulation.
    try {
      await prisma.$transaction(async (tx) => {
        // The Supabase trigger `handle_new_user` auto-creates a tenant profile row on auth signup.
        // We use upsert to overwrite that placeholder with the actual role and phone number.
        await tx.profile.upsert({
          where: { id: authUserId },
          create: {
            id: authUserId,
            full_name: input.full_name,
            phone_number: input.phone_number,
            role: effectiveRole as any,
            is_owner: effectiveIsOwner,
          },
          update: {
            full_name: input.full_name,
            phone_number: input.phone_number,
            role: effectiveRole as any,
            is_owner: effectiveIsOwner,
          },
        });

        if (input.role === 'subcity_admin' && input.sub_city_id) {
          await (tx as any).subCityAdminProfile.upsert({
            where: { id: authUserId },
            create: { id: authUserId, assigned_sub_city_id: input.sub_city_id },
            update: { assigned_sub_city_id: input.sub_city_id },
          });
        }

        if (input.role === 'city_admin' && input.city_id) {
          await (tx as any).cityAdminProfile.upsert({
            where: { id: authUserId },
            create: { id: authUserId, assigned_city_id: input.city_id },
            update: { assigned_city_id: input.city_id },
          });
        }

        if (input.role === 'city_finance' && input.city_id) {
          await (tx as any).cityFinanceProfile.upsert({
            where: { id: authUserId },
            create: { id: authUserId, assigned_city_id: input.city_id },
            update: { assigned_city_id: input.city_id },
          });
        }

        if (input.role === 'call_center_agent' && input.city_id) {
          // callCenterAssignment has a unique([profile_id, city_id]) constraint — use upsert
          await (tx as any).callCenterAssignment.upsert({
            where: { profile_id_city_id: { profile_id: authUserId, city_id: input.city_id } },
            create: { profile_id: authUserId, city_id: input.city_id },
            update: {},
          });
        }

        await tx.auditLog.create({
          data: {
            action: 'admin_override',
            entity_type: 'profile',
            entity_id: authUserId,
            actor_id: actor.id,
            new_value: { role: input.role, full_name: input.full_name } as any,
            note: `User created with role ${input.role} by ${actor.role}`,
          },
        });
      });
    } catch (txError: any) {
      // Prisma transaction failed — if we just created a fresh auth user, delete it
      // so the admin can retry with the same email without getting "already registered".
      if (!isOrphan) {
        console.error('[createUser] Prisma transaction failed, cleaning up auth user', authUserId);
        await supabase.auth.admin.deleteUser(authUserId).catch((cleanupErr) => {
          console.error('[createUser] Failed to cleanup orphaned auth user', cleanupErr);
        });
      }
      console.error('[createUser] Transaction error:', txError);
      return { data: null, error: appError('INTERNAL', `Failed to create user profile: ${txError?.message ?? 'unknown error'}`) };
    }

    revalidatePath('/dashboard/users');
    return { data: { id: authUserId }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Update role
// ---------------------------------------------------------------------------

export async function updateUserRole(profileId: string, newRole: PortalRole) {
  try {
    const actor = await ensureCanManageUsers();
    const allowed = CREATABLE_ROLES[actor.role] ?? [];
    if (!allowed.includes(newRole)) {
      return { data: null, error: `Your role cannot assign the role: ${newRole}` };
    }

    // "Direct Owner" is a capability layered on top of `tenant`, not a distinct role —
    // translate the picker's selection into the underlying role + flag.
    const effectiveRole = newRole === 'direct_owner' ? 'tenant' : newRole;

    const updated = await prisma.$transaction(async (tx) => {
      const old = await tx.profile.findUniqueOrThrow({ where: { id: profileId } });
      const result = await tx.profile.update({
        where: { id: profileId },
        data: {
          role: effectiveRole as any,
          ...(newRole === 'direct_owner' && { is_owner: true }),
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'profile',
          entity_id: profileId,
          actor_id: actor.id,
          old_value: { role: old.role } as any,
          new_value: { role: newRole } as any,
          note: `Role changed from ${old.role} to ${newRole}`,
        },
      });
      return result;
    });

    revalidatePath('/dashboard/users');
    revalidatePath(`/dashboard/users/${profileId}`);
    return { data: updated, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Deactivate / reactivate
// ---------------------------------------------------------------------------

export async function deactivateUser(profileId: string) {
  try {
    const actor = await ensureCanManageUsers();

    await prisma.$transaction(async (tx) => {
      await tx.profile.update({
        where: { id: profileId },
        data: { deleted_at: new Date() },
      });
      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'profile',
          entity_id: profileId,
          actor_id: actor.id,
          note: 'User deactivated (soft delete)',
        },
      });
    });

    revalidatePath('/dashboard/users');
    revalidatePath(`/dashboard/users/${profileId}`);
    return { data: true, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function reactivateUser(profileId: string) {
  try {
    const actor = await ensureCanManageUsers();

    await prisma.$transaction(async (tx) => {
      await tx.profile.update({
        where: { id: profileId },
        data: { deleted_at: null },
      });
      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'profile',
          entity_id: profileId,
          actor_id: actor.id,
          note: 'User reactivated',
        },
      });
    });

    revalidatePath('/dashboard/users');
    revalidatePath(`/dashboard/users/${profileId}`);
    return { data: true, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Edit Profile
// ---------------------------------------------------------------------------

export async function updateUserProfile(profileId: string, data: { full_name: string; phone_number: string }) {
  try {
    const actor = await ensureCanManageUsers();
    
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

    revalidatePath('/dashboard/users');
    revalidatePath(`/dashboard/users/${profileId}`);
    return { data: updated, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Delete Profile
// ---------------------------------------------------------------------------

export async function deleteUserProfile(profileId: string) {
  try {
    const actor = await ensureCanManageUsers();
    
    // Check if there are related records that prevent hard deletion
    const [listingsCount, showingsCount] = await Promise.all([
      prisma.listing.count({ where: { owner_id: profileId } }),
      (prisma as any).showingRequest?.count({ where: { client_id: profileId } }).catch(() => 0),
    ]);

    const hasRelatedRecords = listingsCount > 0 || (showingsCount && showingsCount > 0);

    await prisma.$transaction(async (tx) => {
      if (hasRelatedRecords) {
        // Soft delete
        await tx.profile.update({
          where: { id: profileId },
          data: { deleted_at: new Date() },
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
        } catch (delErr: any) {
          // Fallback to soft delete if FK constraint fails
          if (delErr.code === 'P2003') {
            await tx.profile.update({
              where: { id: profileId },
              data: { deleted_at: new Date() },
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
      // Also delete auth user if it was hard deleted
      const supabase = createServiceClient();
      await supabase.auth.admin.deleteUser(profileId).catch((err) => {
        console.error('[deleteUserProfile] Failed to delete auth user:', err);
      });
    }

    revalidatePath('/dashboard/users');
    return { data: true, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred during deletion');
  }
}
