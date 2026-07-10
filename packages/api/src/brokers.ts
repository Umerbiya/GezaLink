'use server';
import { err, appError } from './errors';

import { createServerClient } from '@supabase/ssr';
import { prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import { BrokerTier } from '@Gezalink/database';

// ---------------------------------------------------------------------------
// Service-role Supabase client
// ---------------------------------------------------------------------------
function createServiceClient() {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { cookies: { getAll: () => [], setAll: () => { } } }
  );
}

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
  page?: number;
  pageSize?: number;
}) {
  const actor = await ensureCanManageBrokers().catch(() => null);
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized'), total: 0 };

  const page = filters?.page ?? 1;
  const pageSize = filters?.pageSize ?? 20;
  const skip = (page - 1) * pageSize;

  let subCityScope: string | undefined;
  let cityScope: string | undefined;

  if (actor.role === 'subcity_admin') {
    const ap = await (prisma as any).subCityAdminProfile.findUnique({ where: { id: actor.id } });
    subCityScope = ap?.assigned_sub_city_id;
  } else if (actor.role === 'city_admin') {
    const ap = await (prisma as any).cityAdminProfile.findUnique({ where: { id: actor.id } });
    cityScope = ap?.assigned_city_id;
  }

  try {
    const where: any = {
      ...(filters?.tier && { tier: filters.tier }),
      ...(filters?.sub_city_id && { primary_sub_city_id: filters.sub_city_id }),
      ...(subCityScope && { primary_sub_city_id: subCityScope }),
      ...(cityScope && { primary_sub_city: { city_id: cityScope } }),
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
      (prisma as any).localBrokerProfile.findMany({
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
      (prisma as any).localBrokerProfile.count({ where }),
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
  } catch (e: any) {
    return { data: null, error: appError('INTERNAL', 'An unexpected error occurred'), total: 0 };
  }
}

// ---------------------------------------------------------------------------
// Get Single Broker
// ---------------------------------------------------------------------------
export async function getBrokerDetail(brokerId: string) {
  const actor = await ensureCanManageBrokers().catch(() => null);
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

  try {
    const broker = await (prisma as any).localBrokerProfile.findUnique({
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
    const dealHistory = await prisma.listingTransaction.findMany({
      where: { executed_by_id: brokerId },
      orderBy: { closed_at: 'desc' },
      take: 10,
      include: {
        listing: { select: { title: true } },
      },
    });

    const serialized = {
      ...broker,
      performance_rating: broker.performance_rating.toString(),
      dealHistory: dealHistory.map((d) => ({
        closing_price: d.closing_price.toString(),
      })),
    };

    return { data: serialized, error: null };
  } catch (e: any) {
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
  try {
    const actor = await ensureCanManageBrokers();

    if (actor.role === 'super_admin' || actor.role === 'city_admin') {
      if (!input.primary_sub_city_id) {
        return { data: null, error: appError('VALIDATION_ERROR', 'Primary sub-city must be specified.') };
      }
    }

    let assignedSubCityId = input.primary_sub_city_id;
    let managingAdminId = actor.id;

    if (actor.role === 'subcity_admin') {
      const ap = await (prisma as any).subCityAdminProfile.findUnique({ where: { id: actor.id } });
      if (!ap) return { data: null, error: appError('NOT_FOUND', 'Admin profile not found.') };
      assignedSubCityId = ap.assigned_sub_city_id;
      managingAdminId = actor.id;
    } else {
      // If a City Admin creates, we need to find a default SubCity Admin in that subcity to assign them to
      const ap = await (prisma as any).subCityAdminProfile.findFirst({
        where: { assigned_sub_city_id: assignedSubCityId, is_active: true },
      });
      if (!ap) return { data: null, error: appError('VALIDATION_ERROR', 'No active SubCity Admin found in the selected sub-city to manage this broker.') };
      managingAdminId = ap.id;
    }

    // Check duplicate phone
    const existing = await prisma.profile.findUnique({ where: { phone_number: input.phone_number } });
    if (existing) return { data: null, error: appError('CONFLICT', 'A user with this phone number already exists.') };

    const supabase = createServiceClient();
    let authUserId: string;

    if (input.temp_password) {
      const { data, error } = await supabase.auth.admin.createUser({
        email: input.email,
        password: input.temp_password,
        email_confirm: true,
        user_metadata: { full_name: input.full_name },
      });
      if (error || !data.user) return { data: null, error: appError('INTERNAL', 'Auth creation failed') };
      authUserId = data.user.id;
    } else {
      const { data, error } = await supabase.auth.admin.inviteUserByEmail(input.email, {
        data: { full_name: input.full_name },
      });
      if (error || !data.user) return { data: null, error: appError('INTERNAL', 'Invite failed') };
      authUserId = data.user.id;
    }

    await prisma.$transaction(async (tx) => {
      await tx.profile.create({
        data: {
          id: authUserId,
          full_name: input.full_name,
          phone_number: input.phone_number,
          role: 'local_broker',
        },
      });

      await (tx as any).localBrokerProfile.create({
        data: {
          id: authUserId,
          primary_sub_city_id: assignedSubCityId,
          managed_by_subcity_admin_id: managingAdminId,
          tier: 'standard',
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

    revalidatePath('/dashboard/brokers');
    return { data: { id: authUserId }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Update Tier
// ---------------------------------------------------------------------------
export async function updateBrokerTier(brokerId: string, newTier: BrokerTier) {
  try {
    const actor = await ensureCanManageBrokers();
    if (actor.role === 'subcity_admin') {
      return { data: null, error: appError('FORBIDDEN', 'SubCity Admins cannot upgrade broker tiers.') };
    }

    const updated = await prisma.$transaction(async (tx) => {
      const old = await (tx as any).localBrokerProfile.findUniqueOrThrow({ where: { id: brokerId } });
      const result = await (tx as any).localBrokerProfile.update({
        where: { id: brokerId },
        data: { tier: newTier },
      });

      await tx.auditLog.create({
        data: {
          action: 'broker_tier_changed',
          entity_type: 'local_broker',
          entity_id: brokerId,
          actor_id: actor.id,
          old_value: { tier: old.tier } as any,
          new_value: { tier: newTier } as any,
          note: `Tier changed from ${old.tier} to ${newTier}`,
        },
      });
      return result;
    });

    revalidatePath('/dashboard/brokers');
    revalidatePath(`/dashboard/brokers/${brokerId}`);
    return { data: updated, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Toggles
// ---------------------------------------------------------------------------
export async function toggleBrokerStatus(brokerId: string, isActive: boolean) {
  try {
    const actor = await ensureCanManageBrokers();

    if (!isActive) {
      const activeListings = await prisma.listing.count({
        where: { local_broker_id: brokerId, status: 'active', deleted_at: null }
      });
      if (activeListings > 0) {
        return { data: null, error: `Cannot deactivate broker with ${activeListings} active listing(s).` };
      }
    }

    await (prisma as any).localBrokerProfile.update({
      where: { id: brokerId },
      data: { is_active: isActive },
    });
    revalidatePath('/dashboard/brokers');
    revalidatePath(`/dashboard/brokers/${brokerId}`);
    return { data: true, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function toggleComplianceFlag(brokerId: string, isFlagged: boolean) {
  try {
    const actor = await ensureCanManageBrokers();
    await prisma.$transaction(async (tx) => {
      await (tx as any).localBrokerProfile.update({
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
    revalidatePath('/dashboard/brokers');
    revalidatePath(`/dashboard/brokers/${brokerId}`);
    return { data: true, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
