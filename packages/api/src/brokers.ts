'use server';
import { err, appError, maybeErrorMessage } from './errors';

import {
  createAuthUser,
  deleteAuthUser,
  findAuthUserByEmail,
  getAuthUserById,
  inviteAuthUser,
  revokeAllSessions,
} from '@Gezalink/auth/admin';
import { markRevoked } from '@Gezalink/auth/revocation';
import { prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { portalOrigin, sendInviteEmail } from './email';
import { notifyInApp } from './notify-core';
import { revalidatePath } from 'next/cache';
import { BrokerTier } from '@Gezalink/database';
import { blockedWriteError } from './write-guard';
import { authorizeFor } from './domain/authorize';
import { logger } from './logger';

/** Ordered broker tiers — used to tell an upgrade from a downgrade. */
const TIER_RANK: Record<string, number> = { standard: 0, verified: 1, premium: 2 };
const TIER_LABEL: Record<string, string> = {
  standard: 'Standard Broker',
  verified: 'Verified Broker',
  premium: 'Premium Broker',
};

// ---------------------------------------------------------------------------
// Identity operations
// ---------------------------------------------------------------------------
// Phase 2 (docs/api/migration-to-rest-api.md §2.7): the service-role Supabase
// client that used to live here is gone. All five `auth.admin.*` calls in this
// file now go through `@Gezalink/auth/admin`, which reaches the same database
// through Prisma. Read that module's header for the two places where the
// replacement is better than what it replaces rather than equivalent — most
// relevant here, `findAuthUserByEmail()` replaces a `listUsers()` call whose
// 50-user first page the duplicate-email check below was silently searching.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Scoping helpers
// ---------------------------------------------------------------------------
async function ensureCanManageBrokers() {
  const { data: profile, error } = await getMyProfile();
  if (error || !profile) throw new Error('Unauthorized');
  if (!['super_admin', 'city_admin', 'subcity_admin'].includes(profile.role)) {
    throw new Error('Forbidden: insufficient role to manage brokers');
  }
  return profile;
}

// Jurisdiction scoping shared between listBrokers and getBrokerStats so a
// stat tile's count always matches exactly what clicking it filters to.
async function resolveBrokerJurisdiction(actor: { id: string; role: string }) {
  let subCityScope: string | undefined;
  let cityScope: string | undefined;

  if (actor.role === 'subcity_admin') {
    const ap = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
    subCityScope = ap?.assigned_sub_city_id;
  } else if (actor.role === 'city_admin') {
    const ap = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
    cityScope = ap?.assigned_city_id;
  }

  return { subCityScope, cityScope };
}

// ---------------------------------------------------------------------------
// List Brokers
// ---------------------------------------------------------------------------
export interface BrokerListItem {
  id: string;
  full_name: string;
  phone_number: string;
  primary_sub_city: { name: string; city: { name: string } };
  tier: BrokerTier;
  performance_rating: string;
  is_active: boolean;
  compliance_flag: boolean;
  listing_count: number;
  created_at: Date;
}

export async function listBrokers(filters?: {
  search?: string;
  tier?: BrokerTier;
  sub_city_id?: string;
  status?: 'active' | 'inactive' | 'all';
  flagged?: boolean;
  page?: number;
  pageSize?: number;
}) {
  const actor = await ensureCanManageBrokers().catch(() => null);
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized'), total: 0 };

  const page = filters?.page ?? 1;
  const pageSize = filters?.pageSize ?? 20;
  const skip = (page - 1) * pageSize;
  const status = filters?.status ?? 'active';

  const { subCityScope, cityScope } = await resolveBrokerJurisdiction(actor);

  try {
    const where: any = {
      // Soft-deleted brokers (staff_assignments.status = revoked) are hidden from the roster.
      profile: { staff_assignments: { none: { role: 'local_broker', status: 'revoked' } } },
      ...(filters?.tier && { tier: filters.tier }),
      ...(filters?.sub_city_id && { primary_sub_city_id: filters.sub_city_id }),
      ...(subCityScope && { primary_sub_city_id: subCityScope }),
      ...(cityScope && { primary_sub_city: { city_id: cityScope } }),
      ...(status === 'active' && { is_active: true }),
      ...(status === 'inactive' && { is_active: false }),
      ...(filters?.flagged !== undefined && { compliance_flag: filters.flagged }),
      ...(filters?.search && {
        profile: {
          OR: [
            { full_name: { contains: filters.search, mode: 'insensitive' } },
            { phone_number: { contains: filters.search } },
          ],
        },
      }),
    };

    const [brokers, total] = await Promise.all([
      prisma.localBrokerProfile.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: { created_at: 'desc' },
        include: {
          profile: { select: { full_name: true, phone_number: true } },
          primary_sub_city: { select: { name: true, city: { select: { name: true } } } },
          _count: { select: { listings: { where: { status: 'active', deleted_at: null } } } },
        },
      }),
      prisma.localBrokerProfile.count({ where }),
    ]);

    const serialized = brokers.map((b: any) => ({
      id: b.id,
      full_name: b.profile.full_name,
      phone_number: b.profile.phone_number,
      primary_sub_city: b.primary_sub_city,
      tier: b.tier,
      performance_rating: b.performance_rating.toString(),
      is_active: b.is_active,
      compliance_flag: b.compliance_flag,
      listing_count: b._count?.listings ?? 0,
      created_at: b.created_at,
    }));

    return { data: serialized as BrokerListItem[], error: null, total };
  } catch (e: unknown) {
    logger.error({ err: e }, '[brokers.listBrokers] failed');
    return { data: null, error: appError('INTERNAL', 'An unexpected error occurred'), total: 0 };
  }
}

// ---------------------------------------------------------------------------
// Broker Stats — jurisdiction-scoped counts for the stat-tile filters.
// Shares resolveBrokerJurisdiction with listBrokers so a tile's number always
// matches exactly what clicking it filters the table to.
// ---------------------------------------------------------------------------
export interface BrokerStats {
  total: number;
  active: number;
  inactive: number;
  premium: number;
  flagged: number;
}

export async function getBrokerStats() {
  const actor = await ensureCanManageBrokers().catch(() => null);
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

  try {
    const { subCityScope, cityScope } = await resolveBrokerJurisdiction(actor);
    const base: any = {
      profile: { staff_assignments: { none: { role: 'local_broker', status: 'revoked' } } },
      ...(subCityScope && { primary_sub_city_id: subCityScope }),
      ...(cityScope && { primary_sub_city: { city_id: cityScope } }),
    };

    const [total, inactive, premium, flagged] = await Promise.all([
      prisma.localBrokerProfile.count({ where: base }),
      prisma.localBrokerProfile.count({ where: { ...base, is_active: false } }),
      prisma.localBrokerProfile.count({ where: { ...base, tier: 'premium' } }),
      prisma.localBrokerProfile.count({ where: { ...base, compliance_flag: true } }),
    ]);

    const stats: BrokerStats = { total, active: total - inactive, inactive, premium, flagged };
    return { data: stats, error: null };
  } catch (e: unknown) {
    logger.error({ err: e }, '[brokers.getBrokerStats] failed');
    return { data: null, error: appError('INTERNAL', 'An unexpected error occurred') };
  }
}

// ---------------------------------------------------------------------------
// Get Single Broker
// ---------------------------------------------------------------------------
export async function getBrokerDetail(brokerId: string) {
  const actor = await ensureCanManageBrokers().catch(() => null);
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

  try {
    const broker = await prisma.localBrokerProfile.findUnique({
      where: { id: brokerId },
      include: {
        profile: true,
        primary_sub_city: { include: { city: true } },
        managed_by_subcity_admin: { include: { profile: true } },
        _count: {
          select: { listings: true },
        },
      },
    });

    if (!broker) return { data: null, error: appError('NOT_FOUND', 'Broker not found') };

    // Deal history (transactions executed by this broker)
    const [dealHistory, auditLogs] = await Promise.all([
      prisma.listingTransaction.findMany({
        where: { executed_by_id: brokerId },
        orderBy: { closed_at: 'desc' },
        take: 10,
        include: {
          listing: { select: { title: true } },
        },
      }),
      prisma.auditLog.findMany({
        where: { entity_type: 'local_broker', entity_id: brokerId },
        orderBy: { created_at: 'desc' },
        take: 20,
      }),
    ]);

    // Email lives on the auth user, not public.profiles.
    let email: string | null = null;
    try {
      // `.email` is null for a phone-only account's synthetic address, which is
      // what we want here: this value is rendered in the admin UI.
      email = (await getAuthUserById(brokerId))?.email ?? null;
    } catch {
      // Non-fatal — just leave email null
    }

    const serialized = {
      ...broker,
      performance_rating: broker.performance_rating.toString(),
      profile: { ...broker.profile, email },
      dealHistory: dealHistory.map((d) => ({
        id: d.id,
        listing_title: d.listing.title,
        closing_price: d.closing_price.toString(),
        closed_at: d.closed_at,
      })),
      auditLogs,
    };

    return { data: serialized, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Create Broker
// ---------------------------------------------------------------------------
export interface CreateBrokerInput {
  full_name: string;
  phone_number: string;
  email: string;
  temp_password?: string;
  primary_sub_city_id?: string; // Optional for subcity_admin (inferred), required for city_admin
}

export async function createBroker(input: CreateBrokerInput) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeFor('broker.manage');
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    if (actor.role === 'super_admin' || actor.role === 'city_admin') {
      if (!input.primary_sub_city_id) {
        return { data: null, error: appError('VALIDATION_ERROR', 'Primary sub-city must be specified.') };
      }
    }

    let assignedSubCityId = input.primary_sub_city_id;
    let managingAdminId = actor.id;

    if (actor.role === 'subcity_admin') {
      const ap = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
      if (!ap) return { data: null, error: appError('NOT_FOUND', 'Admin profile not found.') };
      assignedSubCityId = ap.assigned_sub_city_id;
      managingAdminId = actor.id;
    } else {
      // If a City Admin creates, we need to find a default SubCity Admin in that subcity to assign them to
      const ap = await prisma.subCityAdminProfile.findFirst({
        where: { assigned_sub_city_id: assignedSubCityId, is_active: true },
      });
      if (!ap) return { data: null, error: appError('VALIDATION_ERROR', 'No active SubCity Admin found in the selected sub-city to manage this broker.') };
      managingAdminId = ap.id;
    }
    if (!assignedSubCityId) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Primary sub-city must be specified.') };
    }

    // Check duplicate phone
    const existing = await prisma.profile.findUnique({ where: { phone_number: input.phone_number } });
    if (existing) return { data: null, error: appError('CONFLICT', 'A user with this phone number already exists.') };

    let authUserId: string;
    let isOrphan = false;

    // Check if an orphaned auth user already exists for this email (from a previous failed
    // attempt). Reuse it ONLY if nobody has ever signed into it — matching by email alone
    // isn't safe, since a real tenant/owner/admin account could legitimately share that
    // email; overwriting their profile via upsert below would hijack their account.
    //
    // `lastSignInAt` is the replacement for Supabase's `last_sign_in_at`; it is a
    // real column on ba_user maintained by the session-create hook, precisely so
    // this check keeps working. And this is an indexed single-row lookup rather
    // than a scan of `listUsers()`'s first page, so it no longer stops being
    // correct once the project passes 50 auth users.
    const matchedUser = await findAuthUserByEmail(input.email);
    if (matchedUser?.lastSignInAt) {
      return { data: null, error: appError('CONFLICT', 'A user with this email address is already registered and active.') };
    }
    const orphanedUser = matchedUser && !matchedUser.lastSignInAt ? matchedUser : undefined;

    if (orphanedUser) {
      authUserId = orphanedUser.id;
      isOrphan = true;
      console.warn('[createBroker] Found orphaned auth user for email, reusing:', authUserId);
    } else if (input.temp_password) {
      try {
        const created = await createAuthUser({
          email: input.email,
          password: input.temp_password,
          name: input.full_name,
          // Mirrors the old `email_confirm: true` — an admin vouching for the
          // address is the verification.
          emailVerified: true,
        });
        authUserId = created.id;
      } catch (authError: unknown) {
        console.error('[createBroker] createAuthUser failed', authError);
        return { data: null, error: appError('INTERNAL', `Auth creation failed: ${maybeErrorMessage(authError) ?? 'unknown error'}`) };
      }
    } else {
      try {
        // Replaces `auth.admin.inviteUserByEmail`: creates the user with NO
        // credential and emails a one-time password-reset link, so an invite that
        // is never accepted leaves an account that cannot be signed into.
        const { user, url } = await inviteAuthUser({
          email: input.email,
          name: input.full_name,
          origin: portalOrigin(),
        });
        authUserId = user.id;
        await sendInviteEmail(input.email, url, { fullName: input.full_name, invitedByRole: actor.role });
      } catch (inviteError: unknown) {
        console.error('[createBroker] invite failed', inviteError);
        return { data: null, error: appError('INTERNAL', `Invite failed: ${maybeErrorMessage(inviteError) ?? 'unknown error'}`) };
      }
    }

    // Create profile + broker sub-profile in one transaction. If this fails, delete the
    // freshly-created auth user so the admin can retry with the same email.
    try {
      await prisma.$transaction(async (tx) => {
        // The Supabase trigger `handle_new_user` auto-creates a placeholder tenant profile
        // row on auth signup — upsert overwrites it with the actual role/phone instead of
        // hitting a unique-constraint violation on a plain `create`.
        await tx.profile.upsert({
          where: { id: authUserId },
          create: {
            id: authUserId,
            full_name: input.full_name,
            phone_number: input.phone_number,
            role: 'local_broker',
          },
          update: {
            full_name: input.full_name,
            phone_number: input.phone_number,
            role: 'local_broker',
          },
        });

        await tx.localBrokerProfile.upsert({
          where: { id: authUserId },
          create: {
            id: authUserId,
            primary_sub_city_id: assignedSubCityId,
            managed_by_subcity_admin_id: managingAdminId,
            tier: 'standard',
          },
          update: {
            primary_sub_city_id: assignedSubCityId,
            managed_by_subcity_admin_id: managingAdminId,
          },
        });

        await tx.auditLog.create({
          data: {
            action: 'admin_override',
            entity_type: 'local_broker',
            entity_id: authUserId,
            actor_id: actor.id,
            note: `Broker created and assigned to admin ${managingAdminId}`,
          },
        });
      });
    } catch (txError: unknown) {
      if (!isOrphan) {
        console.error('[createBroker] Prisma transaction failed, cleaning up auth user', authUserId);
        // deleteAuthUser logs and swallows, matching the .catch() this replaces.
        await deleteAuthUser(authUserId);
      }
      console.error('[createBroker] Transaction error:', txError);
      return { data: null, error: appError('INTERNAL', `Failed to create broker profile: ${maybeErrorMessage(txError) ?? 'unknown error'}`) };
    }

    revalidatePath('/admin/brokers');
    return { data: { id: authUserId }, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Update Tier
// ---------------------------------------------------------------------------
export async function updateBrokerTier(brokerId: string, newTier: BrokerTier) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeFor('broker.set_tier');
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;
    const updated = await prisma.$transaction(async (tx) => {
      const old = await tx.localBrokerProfile.findUniqueOrThrow({ where: { id: brokerId } });
      const result = await tx.localBrokerProfile.update({
        where: { id: brokerId },
        data: { tier: newTier },
      });

      await tx.auditLog.create({
        data: {
          action: 'broker_tier_changed',
          entity_type: 'local_broker',
          entity_id: brokerId,
          actor_id: actor.id,
          old_value: { tier: old.tier },
          new_value: { tier: newTier },
          note: `Tier changed from ${old.tier} to ${newTier}`,
        },
      });
      return { result, oldTier: old.tier as string };
    });

    // Notify the broker on their mobile app (in-app center + Expo push).
    // Best-effort, fired after commit (pr-broker Part 12 — Account Events).
    const isUpgrade = (TIER_RANK[newTier] ?? 0) > (TIER_RANK[updated.oldTier] ?? 0);
    await notifyInApp({
      recipientId: brokerId,
      template: 'broker_tier_changed',
      title: isUpgrade ? 'Tier Upgraded' : 'Tier Updated',
      body: isUpgrade
        ? `Congratulations — you are now a ${TIER_LABEL[newTier] ?? newTier}. New capabilities are available in the app.`
        : `Your broker tier is now ${TIER_LABEL[newTier] ?? newTier}.`,
      deepLink: '/(tabs)/profile',
      entityType: 'local_broker',
      entityId: brokerId,
      payload: { tier: newTier, previous_tier: updated.oldTier },
    });

    revalidatePath('/admin/brokers');
    revalidatePath(`/admin/brokers/${brokerId}`);
    return { data: updated.result, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Toggles
// ---------------------------------------------------------------------------
export async function toggleBrokerStatus(brokerId: string, isActive: boolean) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeFor('broker.manage');
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    if (!isActive) {
      const activeListings = await prisma.listing.count({
        where: { local_broker_id: brokerId, status: 'active', deleted_at: null }
      });
      if (activeListings > 0) {
        return { data: null, error: `Cannot deactivate broker with ${activeListings} active listing(s).` };
      }
    }

    await prisma.$transaction(async (tx) => {
      await tx.localBrokerProfile.update({
        where: { id: brokerId },
        data: { is_active: isActive },
      });
      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'local_broker',
          entity_id: brokerId,
          actor_id: actor.id,
          new_value: { is_active: isActive },
          note: isActive ? 'Broker activated' : 'Broker deactivated',
        },
      });
    });
    revalidatePath('/admin/brokers');
    revalidatePath(`/admin/brokers/${brokerId}`);
    return { data: true, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Delete Broker (soft when they carry transaction history, hard otherwise)
// ---------------------------------------------------------------------------
/**
 * Confirm the actor is allowed to act on this broker and return the broker's
 * city/sub-city for scoping. Throws on out-of-scope access.
 */
async function assertBrokerInScope(
  actor: { id: string; role: string },
  brokerId: string,
) {
  const broker = await prisma.localBrokerProfile.findUnique({
    where: { id: brokerId },
    select: {
      id: true,
      primary_sub_city_id: true,
      primary_sub_city: { select: { city_id: true } },
    },
  });
  if (!broker) return null;

  if (actor.role === 'super_admin') return broker;
  if (actor.role === 'city_admin') {
    const ca = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
    if (!ca || ca.assigned_city_id !== broker.primary_sub_city.city_id) {
      throw new Error('FORBIDDEN');
    }
    return broker;
  }
  if (actor.role === 'subcity_admin') {
    const sa = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
    if (!sa || sa.assigned_sub_city_id !== broker.primary_sub_city_id) {
      throw new Error('FORBIDDEN');
    }
    return broker;
  }
  throw new Error('FORBIDDEN');
}

export async function deleteBroker(brokerId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeFor('broker.manage');
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    let broker;
    try {
      broker = await assertBrokerInScope(actor, brokerId);
    } catch {
      return { data: null, error: appError('FORBIDDEN', 'You cannot delete a broker outside your jurisdiction.') };
    }
    if (!broker) return { data: null, error: appError('NOT_FOUND', 'Broker not found.') };

    // A broker tied to any closed deal (as the listing broker or the executor)
    // is archived rather than destroyed, so financial history stays intact.
    const transactionCount = await prisma.listingTransaction.count({
      where: {
        OR: [
          { listing: { local_broker_id: brokerId } },
          { executed_by_id: brokerId },
        ],
      },
    });

    if (transactionCount > 0) {
      // Soft delete: mark the profile revoked (terminal) and inactive. The row —
      // and its links to historical transactions — is preserved.
      await prisma.$transaction(async (tx) => {
        // The revocation lives on staff_assignments (a trigger carries it to the profile mirror).
        await tx.staffAssignment.updateMany({
          where: { profile_id: brokerId, role: 'local_broker' },
          data: {
            status: 'revoked',
            blocked_by_id: actor.id,
            blocked_at: new Date(),
            block_reason: 'Broker deleted by admin (archived — has transaction history).',
          },
        });
        await tx.localBrokerProfile.update({
          where: { id: brokerId },
          data: { is_active: false },
        });
        await tx.auditLog.create({
          data: {
            action: 'admin_override',
            entity_type: 'local_broker',
            entity_id: brokerId,
            actor_id: actor.id,
            note: `Broker soft-deleted (archived) — ${transactionCount} transaction(s) on record.`,
          },
        });
      });

      // Same propagation as role-assignment.ts's setAssignment: a broker archived
      // as `revoked` must lose portal access on their next request, not whenever
      // their session cache happens to expire. Logged, never fatal — the archive
      // itself has already committed.
      try {
        await markRevoked(brokerId);
        await revokeAllSessions(brokerId);
      } catch (propagationError) {
        console.error(
          `[deleteBroker] broker ${brokerId} is revoked in the database but propagating it to ` +
            'the deny-list failed; middleware may lag by up to one session-cache window.',
          propagationError,
        );
      }

      revalidatePath('/admin/brokers');
      return { data: { soft: true }, error: null };
    }

    // Hard delete: remove the broker profile and demote the account back to a
    // plain tenant. Listings / showings fall to NULL via their SetNull FKs.
    await prisma.$transaction(async (tx) => {
      await tx.localBrokerProfile.delete({ where: { id: brokerId } });
      await tx.profile.update({ where: { id: brokerId }, data: { role: 'tenant' } });
      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'local_broker',
          entity_id: brokerId,
          actor_id: actor.id,
          note: 'Broker hard-deleted (no transaction history); account demoted to tenant.',
        },
      });
    });

    revalidatePath('/admin/brokers');
    return { data: { soft: false }, error: null };
  } catch (e: unknown) {
    console.error('[deleteBroker]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function toggleComplianceFlag(brokerId: string, isFlagged: boolean) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeFor('broker.manage');
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;
    await prisma.$transaction(async (tx) => {
      await tx.localBrokerProfile.update({
        where: { id: brokerId },
        data: { compliance_flag: isFlagged },
      });
      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'local_broker',
          entity_id: brokerId,
          actor_id: actor.id,
          note: `Compliance flag set to ${isFlagged}`,
        },
      });
    });

    // Notify the broker: blocked = restricted from new showing assignments;
    // unblocked = assignments resumed (pr-broker Part 12 — Account Events).
    await notifyInApp({
      recipientId: brokerId,
      template: isFlagged ? 'broker_blocked' : 'broker_unblocked',
      title: isFlagged ? 'Restricted by City Admin' : 'Restriction Lifted',
      body: isFlagged
        ? 'You are currently restricted from new showing assignments by City Admin. Existing showings are unaffected. Contact your SubCity Admin for details.'
        : 'Your restriction has been lifted — you can receive new showing assignments again.',
      deepLink: '/(tabs)/profile',
      entityType: 'local_broker',
      entityId: brokerId,
      payload: { is_blocked: isFlagged },
    });

    revalidatePath('/admin/brokers');
    revalidatePath(`/admin/brokers/${brokerId}`);
    return { data: true, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
