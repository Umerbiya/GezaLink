'use server';
import { z } from 'zod';
import { prisma, Prisma } from '@Gezalink/database';
import { appError } from './errors';
import { getMyProfile } from './profile';

// Sentinel that matches no row, so an admin with no resolvable assignment sees
// nothing rather than everything (same pattern as listing-reports.ts).
const NO_MATCH_UUID = '00000000-0000-0000-0000-000000000000';

// Read-only admin view of tenant offers ("Send Offer") on a listing. Writes all
// happen from the mobile app via SECURITY DEFINER RPCs; the portal only surfaces
// the negotiation thread for oversight on the listing-detail page.
//

export interface OfferEventView {
  id: string;
  actor_role: 'customer' | 'property';
  type: string;
  amount: string | null;
  created_at: string;
}

export interface ListingOfferView {
  id: string;
  tenant_name: string;
  occupant_count: number;
  move_in_date: string;
  move_in_end_date: string | null;
  lease_duration_months: number | null;
  occupant_type: string | null;
  has_pets: boolean;
  initial_amount: string;
  current_amount: string;
  status: string;
  last_actor_role: 'customer' | 'property';
  created_at: string;
  updated_at: string;
  events: OfferEventView[];
}

const ALLOWED_ROLES = ['super_admin', 'city_admin', 'subcity_admin', 'local_broker'];

// A hot listing can accumulate many offers; page them (cursor, never offset) the
// same way the platform reports do (reports.ts).
const OFFERS_PAGE = 20;

interface ListingOffersPage {
  data: ListingOfferView[];
  nextCursor: string | null;
  error: null;
}
type ListingOffersResult =
  | ListingOffersPage
  | { data: null; nextCursor: null; error: ReturnType<typeof appError> };

export async function getListingOffers(listingId: string, cursor?: string): Promise<ListingOffersResult> {
  const { data: actor } = await getMyProfile();
  if (!actor) return { data: null, nextCursor: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
  if (!ALLOWED_ROLES.includes(actor.role)) {
    return { data: null, nextCursor: null, error: appError('FORBIDDEN', 'Forbidden') };
  }
  // Guard against non-UUID route params so the uuid column lookup can't throw.
  if (!z.string().uuid().safeParse(listingId).success) {
    return { data: [], nextCursor: null, error: null };
  }

  // Geo-/assignment-scope the listing the same way the admin layer does
  // elsewhere: without this any allowed role could read every offer (and every
  // tenant name) on any listing by passing an arbitrary id. super_admin sees
  // all; city/subcity admins are bound to their assignment; a broker only sees
  // offers on the listings they manage.
  const where: Prisma.OfferWhereInput = { listing_id: listingId };
  if (actor.role === 'city_admin') {
    const cityAdmin = await prisma.cityAdminProfile.findUnique({
      where: { id: actor.id },
      select: { assigned_city_id: true },
    });
    where.listing = { sub_city: { city_id: cityAdmin?.assigned_city_id ?? NO_MATCH_UUID } };
  } else if (actor.role === 'subcity_admin') {
    const subcityAdmin = await prisma.subCityAdminProfile.findUnique({
      where: { id: actor.id },
      select: { assigned_sub_city_id: true },
    });
    where.listing = { sub_city_id: subcityAdmin?.assigned_sub_city_id ?? NO_MATCH_UUID };
  } else if (actor.role === 'local_broker') {
    where.listing = { local_broker_id: actor.id };
  }

  try {
    const offers = await prisma.offer.findMany({
      where,
      // Keyset order: id is the unique tiebreak so equal updated_at rows page cleanly.
      orderBy: [{ updated_at: 'desc' }, { id: 'desc' }],
      take: OFFERS_PAGE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: {
        customer: { select: { full_name: true } },
        events: { orderBy: { created_at: 'asc' } },
      },
    });

    const data: ListingOfferView[] = offers.map((o) => ({
      id: o.id,
      tenant_name: o.customer.full_name ?? 'Customer',
      occupant_count: o.occupant_count,
      move_in_date: o.move_in_date.toISOString(),
      move_in_end_date: o.move_in_end_date ? o.move_in_end_date.toISOString() : null,
      lease_duration_months: o.lease_duration_months,
      occupant_type: o.occupant_type,
      has_pets: o.has_pets,
      initial_amount: o.initial_amount.toString(),
      current_amount: o.current_amount.toString(),
      status: o.status,
      last_actor_role: o.last_actor_role,
      created_at: o.created_at.toISOString(),
      updated_at: o.updated_at.toISOString(),
      events: o.events.map((e) => ({
        id: e.id,
        actor_role: e.actor_role,
        type: e.type,
        amount: e.amount?.toString() ?? null,
        created_at: e.created_at.toISOString(),
      })),
    }));

    return {
      data,
      nextCursor: offers.length === OFFERS_PAGE ? offers[offers.length - 1].id : null,
      error: null,
    };
  } catch (e) {
    console.error('[Error]', e);
    return { data: null, nextCursor: null, error: appError('INTERNAL', 'An unexpected error occurred') };
  }
}
