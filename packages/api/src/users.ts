'use server';
import { assignWaitingRequirements } from './domain/waiting-requirements';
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
import { prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { portalOrigin, sendInviteEmail } from './email';
import { revalidatePath } from 'next/cache';
import type { AdminRolePickerValue, PortalRole } from './types';
import { blockedWriteError } from './write-guard';
import { can } from './domain/permissions';
import { logger } from './logger';

// ---------------------------------------------------------------------------
// Identity operations
// ---------------------------------------------------------------------------
// Phase 2 (docs/api/migration-to-rest-api.md §2.7): the service-role Supabase
// client is gone; the nine `auth.admin.*` calls in this file go through
// `@Gezalink/auth/admin` instead. Note the plan's §2.7 table lists only
// `brokers.ts` for this work — this file has more of it, and `public/broker.ts`
// and `session-security.ts` have the rest.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Scoping helpers
// ---------------------------------------------------------------------------

// Roles a given actor is allowed to create.
// Note (pr.web-portal §2.3–§2.4): city_finance and intake_agent staff are
// owned by the City Admin of their city — Super Admin does NOT provision them
// directly. Super Admin still manages super_admin/city_admin/subcity_admin
// globally, and end-user roles (owner/tenant) for platform-wide fixes.
// Advisors (docs/advisor-role-implementation-plan.md §6.1) are sub-city-scoped and
// provisioned by BOTH the City Admin (anywhere in their city) and the SubCity Admin
// (own sub-city only) — the first role a subcity_admin is permitted to create.
const CREATABLE_ROLES: Record<string, AdminRolePickerValue[]> = {
  // No retired owner role: a property owner is `tenant` + `is_owner`, never a role.
  super_admin: ['super_admin', 'city_admin', 'subcity_admin', 'tenant'],
  city_admin: ['subcity_admin', 'city_finance', 'intake_agent', 'advisor', 'tenant'],
  subcity_admin: ['advisor'],
};

async function ensureCanManageUsers() {
  const { data: profile, error } = await getMyProfile();
  if (error || !profile) throw new Error('Unauthorized');
  if (!['super_admin', 'city_admin', 'subcity_admin'].includes(profile.role)) {
    throw new Error('Forbidden: insufficient role');
  }
  return profile;
}

/**
 * Gate for the MUTATING user actions: the same actor as `ensureCanManageUsers`, but the role
 * decision comes from `PERMISSION_MATRIX` (`user.manage`, permission-matrix.md §2.7). Reads keep
 * `ensureCanManageUsers`. Which profile the actor may act ON stays below (`ensureTargetInScope`
 * and the per-role creation rules): the matrix row only says who may reach the surface.
 */
async function ensureCanWriteUsers() {
  const { data: profile, error } = await getMyProfile();
  if (error || !profile) throw new Error('Unauthorized');
  const allowed = can(
    { id: profile.id, role: profile.role as never, assignmentStatus: profile.assignment_status as never },
    'user.manage',
  );
  if (!allowed) throw new Error('Forbidden: insufficient role');
  return profile;
}

/**
 * Target-level authorization for the by-id actions below.
 *
 * `ensureCanManageUsers` only proves the actor may reach this surface at all — it
 * says nothing about WHICH profile is being acted on. That was tolerable while the
 * surface was super_admin/city_admin-only, but `subcity_admin` is admitted here
 * solely to provision advisors in its own sub-city, so without this guard a
 * subcity_admin could edit, re-role, deactivate or delete ANY profile on the
 * platform — including their own superiors.
 *
 * Only the newly-admitted role is constrained; super_admin/city_admin target
 * scoping is unchanged from before this role split.
 */
async function ensureTargetInScope(actor: { id: string; role: string }, profileId: string) {
  if (actor.role !== 'subcity_admin') return null;

  const target = await prisma.profile.findUnique({
    where: { id: profileId },
    select: { role: true },
  });
  if (!target || target.role !== 'advisor') {
    return appError('FORBIDDEN', 'You can only manage advisors in your sub-city.');
  }

  const [adminProfile, advisorProfile] = await Promise.all([
    prisma.subCityAdminProfile.findUnique({
      where: { id: actor.id },
      select: { assigned_sub_city_id: true },
    }),
    prisma.advisorProfile.findUnique({
      where: { id: profileId },
      select: { assigned_sub_city_id: true },
    }),
  ]);
  if (
    !adminProfile?.assigned_sub_city_id ||
    advisorProfile?.assigned_sub_city_id !== adminProfile.assigned_sub_city_id
  ) {
    return appError('FORBIDDEN', 'You can only manage advisors in your sub-city.');
  }
  return null;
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
  advisor?: {
    is_active: boolean;
    assigned_sub_city: { name: string; city: { name: string } };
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
  let intakeAgentIds: string[] = [];
  if (actor.role === 'city_admin') {
    const adminProfile = await prisma.cityAdminProfile.findUnique({
      where: { id: actor.id },
      select: { assigned_city_id: true },
    });
    cityFilter = adminProfile?.assigned_city_id;
    if (cityFilter) {
      const assignments = await prisma.intakeCityAssignment.findMany({
        where: { city_id: cityFilter },
        select: { profile_id: true },
      });
      intakeAgentIds = assignments.map((a: any) => a.profile_id);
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
        { advisor: { assigned_sub_city: { city_id: cityFilter } } },
        { id: { in: intakeAgentIds } },
        {
          role: {
            notIn: ['subcity_admin', 'local_broker', 'city_finance', 'intake_agent', 'advisor', 'city_admin'],
          },
        },
      ],
    }),
  };

  // A subcity_admin reaches this surface only to manage advisors in their own
  // sub-city — narrow to exactly that set regardless of the requested filters,
  // so no other role or sub-city is ever listed or counted for them.
  if (actor.role === 'subcity_admin') {
    const adminProfile = await prisma.subCityAdminProfile.findUnique({
      where: { id: actor.id },
      select: { assigned_sub_city_id: true },
    });
    const requestedRoles = filters?.role ? [filters.role] : filters?.roles;
    if (!adminProfile?.assigned_sub_city_id || (requestedRoles && !requestedRoles.includes('advisor'))) {
      where.id = { in: [] };
    } else {
      where.role = 'advisor';
      where.advisor = { assigned_sub_city_id: adminProfile.assigned_sub_city_id };
    }
  }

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
          advisor: {
            select: {
              is_active: true,
              assigned_sub_city: {
                select: { name: true, city: { select: { name: true } } },
              },
            },
          },
        },
      }),
      prisma.profile.count({ where }),
    ]);

    return { data: users as UserListItem[], error: null, total };
  } catch (e: unknown) {
    logger.error({ err: e }, '[users.listUsers] failed');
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
  } catch (e: unknown) {
    logger.error({ err: e }, '[users.getUserStats] failed');
    return { data: null, error: appError('INTERNAL', 'An unexpected error occurred') };
  }
}

// ---------------------------------------------------------------------------
// Get single profile with audit trail
// ---------------------------------------------------------------------------

export async function getUserDetail(profileId: string) {
  const actor = await ensureCanManageUsers();
  const scopeError = await ensureTargetInScope(actor, profileId);
  if (scopeError) return { data: null, error: scopeError };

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
          staff_assignments: { select: { role: true, status: true, block_reason: true, blocked_at: true } },
          identity_verification_status: true,
          identity_verified_at: true,
          deleted_at: true,
          created_at: true,
          updated_at: true,
          subcity_admin: {
            select: {
              is_active: true,
              subcity_phone_number: true,
              assigned_sub_city: {
                select: { id: true, name: true, city: { select: { id: true, name: true } } },
              },
            },
          },
          city_admin: {
            select: {
              is_active: true,
              assigned_city: {
                select: { id: true, name: true },
              },
            },
          },
          advisor: {
            select: {
              is_active: true,
              assigned_sub_city: {
                select: { id: true, name: true, city: { select: { id: true, name: true } } },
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

    // Email lives on the auth user, not public.profiles.
    let email: string | null = null;
    try {
      // Null for a phone-only account's synthetic address — this value is
      // rendered in the admin UI and must never show `<msisdn>@phone.…invalid`.
      email = (await getAuthUserById(profileId))?.email ?? null;
    } catch {
      // Non-fatal — just leave email null
    }

    // The block metadata lives on staff_assignments (P2.4); present it on the per-role block the
    // user-detail screen already reads.
    const blockOf = (role: string) => {
      const a = profile.staff_assignments.find((x) => x.role === role);
      return a ? { assignment_status: a.status, block_reason: a.block_reason, blocked_at: a.blocked_at } : {};
    };
    const { staff_assignments: _staff, ...rest } = profile;
    void _staff;
    const withBlock = {
      ...rest,
      subcity_admin: rest.subcity_admin && { ...rest.subcity_admin, ...blockOf('subcity_admin') },
      city_admin: rest.city_admin && { ...rest.city_admin, ...blockOf('city_admin') },
      advisor: rest.advisor && { ...rest.advisor, ...blockOf('advisor') },
    };
    return { data: { profile: { ...withBlock, email }, auditLogs }, error: null };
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
  /** Only meaningful with role = tenant: marks the account as a property owner. */
  is_owner?: boolean;
  /** Required when role = subcity_admin or advisor */
  sub_city_id?: string;
  /** Required when role = city_admin */
  city_id?: string;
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
    if (!allowed.includes(input.role)) {
      return { data: null, error: `Your role cannot create a ${input.role} user.` };
    }

    if (input.role === 'subcity_admin' && !input.sub_city_id) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Sub-city assignment is required for subcity_admin.') };
    }

    if (input.role === 'subcity_admin' && input.sub_city_id && actor.role === 'city_admin') {
      const adminProfile = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
      const targetSubCity = await prisma.subCity.findUnique({ where: { id: input.sub_city_id } });
      if (!adminProfile || !targetSubCity || targetSubCity.city_id !== adminProfile.assigned_city_id) {
        return { data: null, error: appError('FORBIDDEN', 'You can only assign sub-cities within your assigned city.') };
      }
    }

    if (input.role === 'advisor' && !input.sub_city_id) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Sub-city assignment is required for advisor.') };
    }

    // An advisor belongs to exactly one sub-city: a SubCity Admin may only place one
    // in their own, a City Admin anywhere inside their city (§6.2 of the plan).
    if (input.role === 'advisor' && input.sub_city_id) {
      if (actor.role === 'subcity_admin') {
        const adminProfile = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
        if (!adminProfile || input.sub_city_id !== adminProfile.assigned_sub_city_id) {
          return { data: null, error: appError('FORBIDDEN', 'You can only assign advisors to your own sub-city.') };
        }
      } else if (actor.role === 'city_admin') {
        const adminProfile = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
        const targetSubCity = await prisma.subCity.findUnique({ where: { id: input.sub_city_id } });
        if (!adminProfile || !targetSubCity || targetSubCity.city_id !== adminProfile.assigned_city_id) {
          return { data: null, error: appError('FORBIDDEN', 'You can only assign advisors within your assigned city.') };
        }
      }
    }

    const requiresCity = ['city_admin', 'city_finance', 'intake_agent'].includes(input.role);
    if (requiresCity && !input.city_id) {
      return { data: null, error: appError('VALIDATION_ERROR', `City assignment is required for ${input.role}.`) };
    }

    if (requiresCity && input.city_id && actor.role === 'city_admin') {
      const adminProfile = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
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

    // Ownership is a capability layered on top of `tenant`, not a distinct role.
    const effectiveRole = input.role;
    const effectiveIsOwner = input.role === 'tenant' && input.is_owner === true;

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
          await tx.subCityAdminProfile.upsert({
            where: { id: authUserId },
            create: { id: authUserId, assigned_sub_city_id: input.sub_city_id },
            update: { assigned_sub_city_id: input.sub_city_id },
          });
        }

        if (input.role === 'city_admin' && input.city_id) {
          await tx.cityAdminProfile.upsert({
            where: { id: authUserId },
            create: { id: authUserId, assigned_city_id: input.city_id },
            update: { assigned_city_id: input.city_id },
          });
        }

        if (input.role === 'city_finance' && input.city_id) {
          await tx.cityFinanceProfile.upsert({
            where: { id: authUserId },
            create: { id: authUserId, assigned_city_id: input.city_id },
            update: { assigned_city_id: input.city_id },
          });
        }

        if (input.role === 'advisor' && input.sub_city_id) {
          await tx.advisorProfile.upsert({
            where: { id: authUserId },
            create: { id: authUserId, assigned_sub_city_id: input.sub_city_id },
            update: { assigned_sub_city_id: input.sub_city_id },
          });
        }

        if (input.role === 'intake_agent' && input.city_id) {
          // intakeCityAssignment has a unique([profile_id, city_id]) constraint — use upsert
          await tx.intakeCityAssignment.upsert({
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

    // P3.5: a new advisor picks up the requirements that were waiting for one.
    if (input.role === 'advisor' && input.sub_city_id) await assignWaitingRequirements(input.sub_city_id);

    revalidatePath('/admin/users');
    return { data: { id: authUserId }, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Update role
// ---------------------------------------------------------------------------

export async function updateUserRole(profileId: string, newRole: AdminRolePickerValue, subCityId?: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const actor = await ensureCanWriteUsers();
    const scopeError = await ensureTargetInScope(actor, profileId);
    if (scopeError) return { data: null, error: scopeError };

    const allowed = CREATABLE_ROLES[actor.role] ?? [];
    if (!allowed.includes(newRole)) {
      return { data: null, error: `Your role cannot assign the role: ${newRole}` };
    }

    // An advisor is only functional with an AdvisorProfile row behind it (the
    // sub-city the resolver and the block/revoke path both read). If one already
    // exists (this user was previously an advisor) reuse it as-is; otherwise
    // provision a fresh one from `subCityId`, scoped exactly like createUser does.
    let advisorSubCityId: string | undefined;
    if (newRole === 'advisor') {
      const advisorProfile = await prisma.advisorProfile.findUnique({ where: { id: profileId } });
      if (!advisorProfile) {
        if (!subCityId) {
          return { data: null, error: appError('VALIDATION_ERROR', 'Sub-city assignment is required for advisor.') };
        }
        if (actor.role === 'subcity_admin') {
          const adminProfile = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
          if (!adminProfile || subCityId !== adminProfile.assigned_sub_city_id) {
            return { data: null, error: appError('FORBIDDEN', 'You can only assign advisors to your own sub-city.') };
          }
        } else if (actor.role === 'city_admin') {
          const adminProfile = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
          const targetSubCity = await prisma.subCity.findUnique({ where: { id: subCityId } });
          if (!adminProfile || !targetSubCity || targetSubCity.city_id !== adminProfile.assigned_city_id) {
            return { data: null, error: appError('FORBIDDEN', 'You can only assign advisors within your assigned city.') };
          }
        }
        advisorSubCityId = subCityId;
      }
    }

    const effectiveRole = newRole;

    const updated = await prisma.$transaction(async (tx) => {
      const old = await tx.profile.findUniqueOrThrow({ where: { id: profileId } });
      const result = await tx.profile.update({
        where: { id: profileId },
        data: {
          role: effectiveRole as any,
        },
      });
      if (advisorSubCityId) {
        await tx.advisorProfile.upsert({
          where: { id: profileId },
          create: { id: profileId, assigned_sub_city_id: advisorSubCityId },
          update: { assigned_sub_city_id: advisorSubCityId },
        });
      }
      await tx.auditLog.create({
        data: {
          action: 'admin_override',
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
     * Re-stamp the new role onto the user's live sessions.
     *
     * The portal middleware authorizes `/admin/*` from `portalRole` carried in a
     * signed session cookie (migration plan §2.6), which is written once when the
     * session is created. Without this call a role change would not be visible to
     * the middleware until the user's *next sign-in* — up to seven days — so a
     * demoted city_admin would keep reaching city_admin routes. With it, the
     * exposure is bounded by the 5-minute cookie-cache window instead.
     *
     * Not a security boundary on its own: every action in the affected routes
     * re-checks the role server-side. This closes the window on the *routing* gate.
     * A revocation does not rely on this at all — see role-assignment.ts.
     */
    await syncSessionClaims(profileId).catch((syncError) =>
      console.error(`[updateUserRole] failed to re-stamp session claims for ${profileId}`, syncError),
    );

    if (advisorSubCityId) await assignWaitingRequirements(advisorSubCityId);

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

export async function deactivateUser(profileId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const actor = await ensureCanWriteUsers();
    const scopeError = await ensureTargetInScope(actor, profileId);
    if (scopeError) return { data: null, error: scopeError };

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

    revalidatePath('/admin/users');
    revalidatePath(`/admin/users/${profileId}`);
    return { data: true, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function reactivateUser(profileId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const actor = await ensureCanWriteUsers();
    const scopeError = await ensureTargetInScope(actor, profileId);
    if (scopeError) return { data: null, error: scopeError };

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

    // P3.5: a reactivated advisor is available again; backfill every waiting requirement.
    const reactivated = await prisma.profile.findUnique({ where: { id: profileId }, select: { role: true } });
    if (reactivated?.role === 'advisor') await assignWaitingRequirements(null);

    revalidatePath('/admin/users');
    revalidatePath(`/admin/users/${profileId}`);
    return { data: true, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Edit Profile
// ---------------------------------------------------------------------------

export async function updateUserProfile(profileId: string, data: { full_name: string; phone_number: string }) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const actor = await ensureCanWriteUsers();
    const scopeError = await ensureTargetInScope(actor, profileId);
    if (scopeError) return { data: null, error: scopeError };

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
    const scopeError = await ensureTargetInScope(actor, profileId);
    if (scopeError) return { data: null, error: scopeError };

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
    const scopeError = await ensureTargetInScope(actor, profileId);
    if (scopeError) return { data: null, error: scopeError };

    // Check if there are related records that prevent hard deletion
    const [listingsCount, showingsCount] = await Promise.all([
      prisma.listing.count({ where: { owner_id: profileId } }),
      // P4.8: this used `client_id`, which has not been a column since the customer rewrite; the
      // `any` cast and a swallowing `.catch(() => 0)` hid it, so the count was always 0 and a user
      // with showings could be hard-deleted. A showing belongs to a customer (linked to the profile)
      // and may have been run by the profile as executor.
      prisma.showingRequest.count({
        where: { OR: [{ customer: { profile_id: profileId } }, { executor_id: profileId }] },
      }),
    ]);

    const hasRelatedRecords = listingsCount > 0 || showingsCount > 0;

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
        } catch (delErr: unknown) {
          // Fallback to soft delete if FK constraint fails
          if (getErrorCode(delErr) === 'P2003') {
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
