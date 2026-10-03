'use server';
import { err, appError } from './errors';

import { prisma, Prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import { assertActiveAssignment } from './session-security';
import { resolveActor } from './domain/actor';
import { domainFailure } from './domain/errors';
import { cancelShowing as cancelShowingDomain, flagBypass as flagBypassDomain } from './domain/showings';

const SHOWING_LIST_INCLUDE = {
  listing: { select: { title: true, price: true, sub_city: { select: { name: true } } } },
  client: { select: { full_name: true, phone_number: true } },
  assigned_subcity_admin: { select: { profile: { select: { full_name: true } } } },
} satisfies Prisma.ShowingRequestInclude;

type SerializedListing<T extends { price: Prisma.Decimal }> = Omit<T, 'price'> & { price: string };

export type ShowingListItem = Omit<
  Prisma.ShowingRequestGetPayload<{ include: typeof SHOWING_LIST_INCLUDE }>,
  'listing'
> & {
  listing: SerializedListing<Prisma.ShowingRequestGetPayload<{ include: typeof SHOWING_LIST_INCLUDE }>['listing']>;
};

/**
 * Roles permitted to view the legacy showings oversight screen. Writes no longer
 * live here: booking, reassignment, execution, cancel and bypass are
 * `domain/showings.ts`, authorized by the matrix. Stage 3 replaces this screen
 * and this read with `getShowings(actor)` from that module.
 */
const SHOWINGS_ROLES = ['subcity_admin', 'city_admin', 'super_admin', 'advisor'] as const;

export async function getShowings(filters?: { status?: string; subcityAdminId?: string }): Promise<{ data: ShowingListItem[] | null; error: ReturnType<typeof appError> | null }> {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    if (!SHOWINGS_ROLES.includes(actor.role as (typeof SHOWINGS_ROLES)[number])) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const where: Prisma.ShowingRequestWhereInput = {};

    if (actor.role === 'subcity_admin') {
      // SubCity admins only see showings assigned to them OR in their subcity
      const adminProfile = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
      if (adminProfile) {
        where.OR = [
          { assigned_subcity_admin_id: actor.id },
          { sub_city_id: adminProfile.assigned_sub_city_id }, // denormalized (P0)
        ];
      }
    } else if (actor.role === 'city_admin') {
      // City admins see all showings in their city
      const actorProfile = await prisma.cityAdminProfile.findUnique({
        where: { id: actor.id },
        select: { assigned_city_id: true },
      });
      if (actorProfile) {
        // Denormalized city_id (P0) replaces the listing→sub_city join.
        where.city_id = actorProfile.assigned_city_id;
      }
      // If filtering by a specific subcity admin, add that filter
      if (filters?.subcityAdminId) {
        where.assigned_subcity_admin_id = filters.subcityAdminId;
      }
    } else if (actor.role === 'super_admin') {
      // Super admins see everything, optional subcityAdminId filter
      if (filters?.subcityAdminId) {
        where.assigned_subcity_admin_id = filters.subcityAdminId;
      }
    } else if (actor.role === 'advisor') {
      // The advisor's own work: showings of requirements they currently own, plus
      // any they conduct themselves (execution is an assignment — Phase 2.6).
      // The pre-rewrite lead path stays until Stage 5.3 drops `leads`.
      where.OR = [
        { requirement: { current_advisor_id: actor.id } },
        { assigned_rep_id: actor.id },
        { lead: { owning_advisor_id: actor.id } },
      ];
    }

    if (filters?.status && filters.status !== '__all__') {
      where.status = filters.status as Prisma.ShowingRequestWhereInput['status'];
    }

    const showings = await prisma.showingRequest.findMany({
      where,
      include: SHOWING_LIST_INCLUDE,
      orderBy: { created_at: 'desc' },
    });

    const serialized: ShowingListItem[] = showings.map((s) => ({
      ...s,
      listing: {
        ...s.listing,
        price: s.listing.price.toString(),
      },
    }));

    return { data: serialized, error: null };
  } catch (e) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

const SHOWING_DETAIL_INCLUDE = {
  listing: {
    select: {
      title: true, price: true,
      sub_city: { select: { name: true, city: { select: { name: true } } } },
      owner: { select: { full_name: true, phone_number: true } },
    },
  },
  client: { select: { full_name: true, phone_number: true } },
  assigned_subcity_admin: { select: { profile: { select: { full_name: true } } } },
} satisfies Prisma.ShowingRequestInclude;

export type ShowingDetailItem = Omit<
  Prisma.ShowingRequestGetPayload<{ include: typeof SHOWING_DETAIL_INCLUDE }>,
  'listing'
> & {
  listing: SerializedListing<Prisma.ShowingRequestGetPayload<{ include: typeof SHOWING_DETAIL_INCLUDE }>['listing']>;
};

export async function getShowingDetail(showingId: string): Promise<{ data: ShowingDetailItem | null; error: ReturnType<typeof appError> | null }> {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    if (!SHOWINGS_ROLES.includes(actor.role as (typeof SHOWINGS_ROLES)[number])) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const showing = await prisma.showingRequest.findUnique({
      where: { id: showingId },
      include: SHOWING_DETAIL_INCLUDE,
    });

    if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing not found.') };

    // Scope checks — mirror getShowings so a role can't view a showing outside
    // its territory just by guessing an id.
    if (actor.role === 'subcity_admin') {
      const adminProfile = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
      const inScope = showing.assigned_subcity_admin_id === actor.id || showing.sub_city_id === adminProfile?.assigned_sub_city_id;
      if (!inScope) return { data: null, error: appError('NOT_FOUND', 'Showing not found.') };
    } else if (actor.role === 'city_admin') {
      const actorProfile = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_city_id: true } });
      if (showing.city_id !== actorProfile?.assigned_city_id) return { data: null, error: appError('NOT_FOUND', 'Showing not found.') };
    } else if (actor.role === 'advisor') {
      const lead = showing.lead_id
        ? await prisma.lead.findUnique({ where: { id: showing.lead_id }, select: { owning_advisor_id: true } })
        : null;
      const requirement = showing.requirement_id
        ? await prisma.propertyRequirement.findUnique({ where: { id: showing.requirement_id }, select: { current_advisor_id: true } })
        : null;
      const mine =
        showing.assigned_rep_id === actor.id ||
        requirement?.current_advisor_id === actor.id ||
        lead?.owning_advisor_id === actor.id;
      if (!mine) return { data: null, error: appError('NOT_FOUND', 'Showing not found.') };
    }

    const serialized: ShowingDetailItem = {
      ...showing,
      listing: {
        ...showing.listing,
        price: showing.listing.price.toString(),
      },
    };

    return { data: serialized, error: null };
  } catch (e) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

/**
 * Cancel a showing (legacy screen signature). The rule lives in
 * `domain/showings.ts#cancelShowing`; this keeps `ShowingDetail` /
 * `ShowingsManager` working until Stage 3 replaces them. The reason is
 * `executor_unavailable` unless the actor is the customer.
 */
export async function cancelShowing(showingId: string, note?: string) {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  try {
    await cancelShowingDomain(showingId, 'executor_unavailable', note, actor);
    revalidatePath('/admin/showings');
    revalidatePath(`/admin/showings/${showingId}`);
    return { data: { success: true }, error: null };
  } catch (e) {
    return domainFailure(e, 'cancelShowing');
  }
}

/** Flag a bypass (legacy screen signature). See `domain/showings.ts#flagBypass`. */
export async function flagBypass(showingId: string, note: string) {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  try {
    await flagBypassDomain(showingId, note, actor);
    revalidatePath('/admin/showings');
    revalidatePath(`/admin/showings/${showingId}`);
    return { data: { success: true }, error: null };
  } catch (e) {
    return domainFailure(e, 'flagBypass');
  }
}

export async function getCompletedShowings(listingId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const showings = await prisma.showingRequest.findMany({
      where: {
        listing_id: listingId,
        status: 'completed',
        listing_transaction_id: null,
      },
      include: {
        client: { select: { full_name: true } },
      },
      orderBy: { created_at: 'desc' }
    });

    return { data: showings, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Get subcity admins for city admin's city (for assignment dropdown)
// ---------------------------------------------------------------------------
const SUBCITY_ADMIN_OPTION_SELECT = {
  id: true,
  is_active: true,
  assigned_sub_city: { select: { id: true, name: true, city: { select: { name: true } } } },
  profile: { select: { id: true, full_name: true, phone_number: true } },
} satisfies Prisma.SubCityAdminProfileSelect;

export type SubcityAdminOption = Prisma.SubCityAdminProfileGetPayload<{ select: typeof SUBCITY_ADMIN_OPTION_SELECT }>;

export async function getSubcityAdminsForCity(): Promise<{ data: SubcityAdminOption[] | null; error: ReturnType<typeof appError> | null }> {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const where: Prisma.SubCityAdminProfileWhereInput = { is_active: true };

    if (actor.role === 'city_admin') {
      const actorProfile = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
      if (!actorProfile) return { data: [], error: null };
      where.assigned_sub_city = { city_id: actorProfile.assigned_city_id };
    } else if (actor.role !== 'super_admin') {
      return { data: null, error: appError('FORBIDDEN', 'Insufficient role') };
    }

    const admins = await prisma.subCityAdminProfile.findMany({
      where,
      select: SUBCITY_ADMIN_OPTION_SELECT,
      orderBy: { assigned_sub_city: { name: 'asc' } },
    });

    return { data: admins, error: null };
  } catch (e) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

