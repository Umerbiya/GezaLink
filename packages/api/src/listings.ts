'use server';
import { z } from 'zod';
import { err, appError, maybeErrorMessage } from './errors';

import { prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { getCurrentSystemConfig } from './system-config-core';
import { requireRecentReauth } from './session-security';
import { revalidatePath } from 'next/cache';
import { Prisma } from '@Gezalink/database';
import { notifyInApp } from './notify-core';
import { deleteStorageObjectsForMedia } from './storage';
import { BROKER_TIER_BY_SOURCE, type ConstructionStatusValue } from './types';
import { blockedWriteError } from './write-guard';
import { assertListingWithdrawable, setListingDeal, transitionListing } from './listing-transition';
import { extractPgMessage } from './rpc-error';
import { authorizeFor, authorizeListing } from './domain/authorize';

// Fallback per-subcity Featured cap used only when the SystemConfiguration
// singleton row is missing (unseeded env). Mirrors the schema default.
const DEFAULT_BOOST_CAP = 10;
const LIVE_DEAL_MESSAGE =
  'This listing is reserved or has a deal awaiting verification. Abandon or finish the deal first.';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ListingListItem {
  id: string;
  title: string;
  price: string; // serialized Decimal as string
  status: string;
  listing_tier: string;
  listing_source: string;
  property_type: string;
  purpose: string;
  created_at: Date;
  expires_at: Date | null;
  sub_city: { name: string; city: { name: string } };
  sourcing_admin: { profile: { full_name: string } } | null;
  local_broker: { profile: { full_name: string }; tier: string } | null;
  is_boosted: boolean;
  is_demoted: boolean;
  ownership_verification_status: string;
  // Anti-leakage: exposed so the admin table can reflect/toggle current state.
  show_map: boolean;
  // §4 ghost ladder (Phase 5): set when an offer on this listing ghost-expired, so
  // the admin table can flag it for re-verification. Null = not flagged.
  reverification_flagged_at: Date | null;
}


export interface CreateListingInput {
  // Step 1 — core
  title: string;
  description?: string;
  price: string; // string to avoid float; converted to Decimal in action
  property_type: string;
  purpose: string;
  sub_city_id: string;
  listing_source: string;
  // Time-limited price drop. Must be < price; requires deal_expires_at
  // (future, within 30 days) when set. See clearListingDeal to end one.
  deal_price?: string;
  deal_expires_at?: string; // ISO datetime string
  // Step 2 — metadata
  woreda?: string;
  karta_id?: string;
  bedrooms?: number;
  bathrooms?: number;
  kitchens?: number;
  area_sqm?: string;
  floor_count?: number;
  is_furnished?: boolean;
  construction_status?: ConstructionStatusValue;
  is_negotiable?: boolean;
  has_parking?: boolean;
  has_generator?: boolean;
  has_water_tank?: boolean;
  has_elevator?: boolean;
  has_security_guard?: boolean;
  has_balcony_terrace?: boolean;
  nearby_schools?: string[];
  nearby_hospitals?: string[];
  nearby_markets?: string[];
  utilities_status?: Record<string, boolean>;
  // When false, the listing is a multi-unit building — several tenant offers
  // can coexist instead of accepting one auto-declining the rest.
  is_single_unit?: boolean;
  // Step 3 — location
  lat?: string;
  lng?: string;
  // Step 4 — attribution
  // Broker-sourced listings: the assigned broker (required unless the actor
  // IS the broker). Owner-listed listings: the linked direct-owner profile
  // (required) — a listing is never attributed to the staff member who
  // merely typed it into the portal.
  local_broker_id?: string;
  owner_id?: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export async function ensureListingActor() {
  const { data: profile, error } = await getMyProfile();
  if (error || !profile) throw new Error('Unauthorized');
  if (!['super_admin', 'city_admin', 'subcity_admin', 'local_broker'].includes(profile.role)) {
    throw new Error('Forbidden: insufficient role to manage listings');
  }
  return profile;
}

// Resolve subcity constraint per actor role
async function resolveSubCityConstraint(actorId: string, actorRole: string, requestedSubCityId: string) {
  if (actorRole === 'subcity_admin') {
    // Must use their assigned sub_city
    const adminProfile = await prisma.subCityAdminProfile.findUnique({
      where: { id: actorId },
    });
    if (!adminProfile || adminProfile.assigned_sub_city_id !== requestedSubCityId) {
      throw new Error('SubCity Admin can only create listings in their assigned sub-city.');
    }
  }
  // super_admin and city_admin can set any sub_city_id
}

function tierFromSource(source: string): string {
  if (source === 'premium_broker_sourced') return 'tier_2_premium';
  return 'tier_1_free';
}

const MAX_DEAL_DURATION_MS = 30 * 24 * 60 * 60 * 1000;

// Shared with the mobile owner_update_listing/owner_create_listing RPCs
// (marketplace-app/db/2026-08-06-listing-deals.sql) so a deal set from either
// surface obeys the same rules: price relation, expiry required + in the
// future, capped at 30 days out.
function validateDealPricing(
  priceDecimal: Prisma.Decimal,
  dealPriceInput: string | undefined,
  dealExpiresAtInput: string | undefined,
): { dealPrice: Prisma.Decimal | null; dealExpiresAt: Date | null; error?: ReturnType<typeof appError> } {
  if (!dealPriceInput) {
    return { dealPrice: null, dealExpiresAt: null };
  }
  const dealPrice = new Prisma.Decimal(dealPriceInput);
  if (dealPrice.lessThanOrEqualTo(0) || dealPrice.greaterThanOrEqualTo(priceDecimal)) {
    return { dealPrice: null, dealExpiresAt: null, error: appError('VALIDATION_ERROR', 'The deal price must be lower than the asking price.') };
  }
  if (!dealExpiresAtInput) {
    return { dealPrice: null, dealExpiresAt: null, error: appError('VALIDATION_ERROR', 'Choose how long the deal should run.') };
  }
  const dealExpiresAt = new Date(dealExpiresAtInput);
  const now = Date.now();
  if (Number.isNaN(dealExpiresAt.getTime()) || dealExpiresAt.getTime() <= now) {
    return { dealPrice: null, dealExpiresAt: null, error: appError('VALIDATION_ERROR', 'Pick a deal end time in the future.') };
  }
  if (dealExpiresAt.getTime() > now + MAX_DEAL_DURATION_MS) {
    return { dealPrice: null, dealExpiresAt: null, error: appError('VALIDATION_ERROR', 'A deal can run for at most 30 days.') };
  }
  return { dealPrice, dealExpiresAt };
}

// ---------------------------------------------------------------------------
// Search direct-owner candidates — powers the searchable "link an owner"
// picker on owner-listed submissions. Deliberately NOT the users.ts
// listUsers() action (gated to super_admin/city_admin only); this needs to
// be reachable by subcity_admin and local_broker too, so it's scoped to
// ensureListingActor and returns only the minimal fields needed to link.
// ---------------------------------------------------------------------------
export async function searchOwnerCandidates(query: string) {
  const actor = await ensureListingActor().catch(() => null);
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

  try {
    const q = query.trim();
    const profiles = await prisma.profile.findMany({
      where: {
        role: 'tenant',
        deleted_at: null,
        ...(q && {
          OR: [
            { full_name: { contains: q, mode: 'insensitive' } },
            { phone_number: { contains: q } },
          ],
        }),
      },
      take: 8,
      orderBy: { full_name: 'asc' },
      select: { id: true, full_name: true, phone_number: true, is_owner: true },
    });
    return { data: profiles, error: null };
  } catch (e: unknown) {
    console.error('[searchOwnerCandidates]', e);
    return { data: null, error: appError('INTERNAL', 'An unexpected error occurred') };
  }
}

// ---------------------------------------------------------------------------
// List Listings
// ---------------------------------------------------------------------------

// Jurisdiction scoping shared between listListings and getListingStats so a
// stat tile's count always matches exactly what clicking it filters to.
async function resolveListingScope(actor: { id: string; role: string }) {
  let subCityScope: string | undefined;
  if (actor.role === 'subcity_admin') {
    const ap = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
    subCityScope = ap?.assigned_sub_city_id;
  }
  let brokerScope: string | undefined;
  if (actor.role === 'local_broker') {
    brokerScope = actor.id;
  }
  // city_admin: only listings in their city's sub-cities (§2.6).
  let cityScope: string | undefined;
  let emptyScope = false;
  if (actor.role === 'city_admin') {
    const ca = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
    // A city_admin with no assigned city can see nothing. Signal that rather
    // than injecting a non-UUID sentinel into the city_id filter (which
    // Postgres rejects with "invalid input syntax for type uuid").
    if (!ca?.assigned_city_id) {
      emptyScope = true;
    } else {
      cityScope = ca.assigned_city_id;
    }
  }
  return { subCityScope, brokerScope, cityScope, emptyScope };
}

export async function listListings(filters?: {
  search?: string;
  status?: string;
  sub_city_id?: string;
  listing_tier?: string;
  listing_source?: string;
  expiringSoon?: boolean;
  cursor?: string;
  page?: number;
  pageSize?: number;
}) {
  const actor = await ensureListingActor().catch(() => null);
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized'), total: 0 };

  const cursor = filters?.cursor;
  const page = filters?.page ?? 1;
  const pageSize = filters?.pageSize ?? 20;

  try {
    const { subCityScope, brokerScope, cityScope, emptyScope } = await resolveListingScope(actor);
    if (emptyScope) {
      return { data: [] as ListingListItem[], error: null, total: 0 };
    }

    const where: any = {
      deleted_at: null,
      ...(filters?.status && { status: filters.status as any }),
      ...(filters?.listing_tier && { listing_tier: filters.listing_tier as any }),
      ...(filters?.listing_source && { listing_source: filters.listing_source as any }),
      ...(filters?.sub_city_id && { sub_city_id: filters.sub_city_id }),
      ...(filters?.expiringSoon && {
        expires_at: { not: null, lte: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) },
      }),
      ...(subCityScope && { sub_city_id: subCityScope }),
      ...(brokerScope && { local_broker_id: brokerScope }),
      ...(cityScope && { sub_city: { city_id: cityScope } }),
      ...(filters?.search && { title: { contains: filters.search, mode: 'insensitive' } }),
    };

    const [listings, total] = await Promise.all([
      prisma.listing.findMany({
        where,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : { skip: (page - 1) * pageSize }),
        take: pageSize,
        orderBy: { created_at: 'desc' },
        select: {
          id: true,
          title: true,
          price: true,
          status: true,
          listing_tier: true,
          listing_source: true,
          property_type: true,
          purpose: true,
          created_at: true,
          expires_at: true,
          is_boosted: true,
          is_demoted: true,
          ownership_verification_status: true,
          show_map: true,
          reverification_flagged_at: true,
          sub_city: { select: { name: true, city: { select: { name: true } } } },
          sourcing_admin: { select: { profile: { select: { full_name: true } } } },
          local_broker: { select: { profile: { select: { full_name: true } }, tier: true } },
        },
      }),
      prisma.listing.count({ where }),
    ]);

    // Serialize Decimal → string to safely cross the server→client boundary
    const serialized = listings.map((l) => ({
      ...l,
      price: l.price.toString(),
      is_boosted: l.is_boosted,
      is_demoted: l.is_demoted,
      ownership_verification_status: l.ownership_verification_status,
    }));

    return { data: serialized as ListingListItem[], error: null, total };
  } catch (e: unknown) {
    console.error('[listListings]', e);
    return { data: null, error: appError('INTERNAL', 'An unexpected error occurred'), total: 0 };
  }
}

// ---------------------------------------------------------------------------
// Listing Stats — jurisdiction-scoped counts for the stat-tile filters.
// Shares resolveListingScope with listListings so a tile's number always
// matches exactly what clicking it filters the table to.
// ---------------------------------------------------------------------------
export interface ListingStats {
  total: number;
  active: number;
  pendingVerification: number;
  expiringSoon: number;
}

export async function getListingStats() {
  const actor = await ensureListingActor().catch(() => null);
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

  try {
    const { subCityScope, brokerScope, cityScope, emptyScope } = await resolveListingScope(actor);
    if (emptyScope) {
      return { data: { total: 0, active: 0, pendingVerification: 0, expiringSoon: 0 } as ListingStats, error: null };
    }

    const base: any = {
      deleted_at: null,
      ...(subCityScope && { sub_city_id: subCityScope }),
      ...(brokerScope && { local_broker_id: brokerScope }),
      ...(cityScope && { sub_city: { city_id: cityScope } }),
    };

    const soon = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const [total, active, pendingVerification, expiringSoon] = await Promise.all([
      prisma.listing.count({ where: base }),
      prisma.listing.count({ where: { ...base, status: 'active' } }),
      prisma.listing.count({ where: { ...base, status: 'pending_verification' } }),
      prisma.listing.count({ where: { ...base, status: 'active', expires_at: { not: null, lte: soon } } }),
    ]);

    return { data: { total, active, pendingVerification, expiringSoon } as ListingStats, error: null };
  } catch (e: unknown) {
    console.error('[getListingStats]', e);
    return { data: null, error: appError('INTERNAL', 'An unexpected error occurred') };
  }
}

// ---------------------------------------------------------------------------
// Get Single Listing
// ---------------------------------------------------------------------------

export async function getListing(listingId: string) {
  const actor = await ensureListingActor().catch(() => null);
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

  try {
    const listing = await prisma.listing.findUnique({
      where: { id: listingId },
      include: {
        sub_city: { include: { city: true } },
        property_metadata: true,
        sourcing_admin: { include: { profile: true } },
        local_broker: { include: { profile: true } },
        owner: { select: { id: true, full_name: true, phone_number: true } },
        promotions: { where: { kind: 'deal', cleared_at: null }, take: 1 },
      },
    });

    if (!listing) return { data: null, error: appError('NOT_FOUND', 'Listing not found') };

    const { promotions, ...listingRest } = listing;
    const deal = promotions[0];
    return {
      data: {
        ...listingRest,
        price: listing.price.toString(),
        deal_price: deal?.price.toString() ?? null,
        deal_expires_at: deal?.ends_at ?? null,
        deal_started_at: deal?.starts_at ?? null,
        lat: listing.lat?.toString() ?? null,
        lng: listing.lng?.toString() ?? null,
        property_metadata: listing.property_metadata
          ? {
            ...listing.property_metadata,
            area_sqm: listing.property_metadata.area_sqm?.toString() ?? null,
          }
          : null,
      },
      error: null,
    };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Get Single Listing — full detail page (richer than getListing: media,
// interaction counts, latest boost window, audit trail).
// ---------------------------------------------------------------------------

export async function getListingDetail(listingId: string) {
  const actor = await ensureListingActor().catch(() => null);
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

  // Guard against non-UUID route params (e.g. a stray "*.webp" image request
  // resolving against /admin/listings/[listingId]). Both the id lookup and
  // the entity_id audit filter are uuid columns — a bad value throws P2007.
  if (!z.string().uuid().safeParse(listingId).success) {
    return { data: null, error: appError('NOT_FOUND', 'Listing not found') };
  }

  try {
    const [listing, auditLogs] = await Promise.all([
      prisma.listing.findUnique({
        where: { id: listingId },
        include: {
          sub_city: { include: { city: true } },
          property_metadata: true,
          owner: { select: { id: true, full_name: true, phone_number: true } },
          sourcing_admin: { include: { profile: { select: { full_name: true } } } },
          local_broker: { include: { profile: { select: { full_name: true, phone_number: true } } } },
          media: { where: { media_type: 'image' }, orderBy: [{ sort_order: 'asc' }, { created_at: 'asc' }] },
          boost_records: { orderBy: { created_at: 'desc' }, take: 1 },
          promotions: { where: { kind: 'deal', cleared_at: null }, take: 1 },
          _count: {
            select: {
              requirement_listings: true,
              inquiries: true,
              showing_requests: true,
              lease_contracts: true,
              user_favorites: true,
            },
          },
        },
      }),
      prisma.auditLog.findMany({
        where: { entity_type: 'listing', entity_id: listingId },
        orderBy: { created_at: 'desc' },
        take: 20,
      }),
    ]);

    if (!listing) return { data: null, error: appError('NOT_FOUND', 'Listing not found') };

    // A listing can have more than one deal over its life (Phase 2.8): the latest.
    const transaction = await prisma.listingTransaction.findFirst({
      where: { listing_id: listingId },
      orderBy: { closed_at: 'desc' },
      select: { id: true, closing_price: true, closed_at: true },
    });

    const { promotions: detailPromotions, ...detailRest } = listing;
    const detailDeal = detailPromotions[0];
    return {
      data: {
        ...detailRest,
        price: listing.price.toString(),
        deal_price: detailDeal?.price.toString() ?? null,
        deal_expires_at: detailDeal?.ends_at ?? null,
        deal_started_at: detailDeal?.starts_at ?? null,
        lat: listing.lat?.toString() ?? null,
        lng: listing.lng?.toString() ?? null,
        property_metadata: listing.property_metadata
          ? { ...listing.property_metadata, area_sqm: listing.property_metadata.area_sqm?.toString() ?? null }
          : null,
        boost_records: listing.boost_records.map((b) => ({
          ...b,
          amount: b.amount?.toString() ?? null,
        })),
        transaction: transaction ? { ...transaction, closing_price: transaction.closing_price.toString() } : null,
        auditLogs,
      },
      error: null,
    };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Create (Draft)
// ---------------------------------------------------------------------------

export async function createListing(input: CreateListingInput) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const { data: me } = await getMyProfile();
    // A broker creating a listing is its responder (`local_broker_id = actor`, below); admins
    // create for others. The matrix decides, on `listing.create`.
    const auth = await authorizeFor('listing.create', { listingResponderId: me?.id });
    if (auth.error || !me) return { data: null, error: auth.error ?? appError('UNAUTHORIZED', 'You are not signed in.') };
    const actor = me;
    await resolveSubCityConstraint(actor.id, actor.role, input.sub_city_id);

    // Validate price — no floats, string → Decimal
    const priceDecimal = new Prisma.Decimal(input.price);
    if (priceDecimal.lessThanOrEqualTo(0)) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Price must be greater than 0.') };
    }

    const { dealPrice, dealExpiresAt, error: dealError } = validateDealPricing(priceDecimal, input.deal_price, input.deal_expires_at);
    if (dealError) {
      return { data: null, error: dealError };
    }

    // Resolve attribution IDs
    const sourcingAdminId = actor.role === 'subcity_admin' ? actor.id : undefined;
    const localBrokerId = actor.role === 'local_broker' ? actor.id : input.local_broker_id;

    // Never attribute a listing to the staff member who happened to type it
    // in — it must link to either the assigned broker (broker-sourced) or a
    // real direct-owner profile (owner-listed). Matches the mobile app's own
    // upsert_broker_listing RPC, which sets owner_id = the broker's id.
    let ownerId: string;
    if (input.listing_source === 'owner_self_listed') {
      if (!input.owner_id) {
        return { data: null, error: appError('VALIDATION_ERROR', 'Select the property owner to link this listing to.') };
      }
      const ownerProfile = await prisma.profile.findUnique({ where: { id: input.owner_id }, select: { id: true, role: true, deleted_at: true } });
      if (!ownerProfile || ownerProfile.deleted_at || ownerProfile.role !== 'tenant') {
        return { data: null, error: appError('VALIDATION_ERROR', 'Selected owner is not a valid account.') };
      }
      ownerId = input.owner_id;
    } else if (BROKER_TIER_BY_SOURCE[input.listing_source]) {
      if (!localBrokerId) {
        return { data: null, error: appError('VALIDATION_ERROR', 'Select a broker to assign this listing to.') };
      }
      const broker = await prisma.localBrokerProfile.findUnique({ where: { id: localBrokerId }, select: { tier: true } });
      if (!broker) {
        return { data: null, error: appError('VALIDATION_ERROR', 'Selected broker was not found.') };
      }
      if (broker.tier !== BROKER_TIER_BY_SOURCE[input.listing_source]) {
        return { data: null, error: appError('VALIDATION_ERROR', `Selected broker is not a ${BROKER_TIER_BY_SOURCE[input.listing_source]}-tier broker.`) };
      }
      ownerId = localBrokerId;
    } else {
      // Legacy sources (e.g. subcity_admin_sourced on old clients) — preserve
      // prior behavior rather than hard-failing on a value we still accept.
      ownerId = actor.id;
    }

    const tier = tierFromSource(input.listing_source);

    const listing = await prisma.$transaction(async (tx) => {
      // If we're newly linking a tenant as this listing's owner, promote
      // their is_owner capability flag so they show up as an owner elsewhere too.
      if (input.listing_source === 'owner_self_listed') {
        await tx.profile.updateMany({ where: { id: ownerId, is_owner: false }, data: { is_owner: true } });
      }

      const newListing = await tx.listing.create({
        data: {
          title: input.title,
          description: input.description,
          price: priceDecimal,
          property_type: input.property_type as any,
          purpose: input.purpose as any,
          sub_city_id: input.sub_city_id,
          listing_source: input.listing_source as any,
          listing_tier: tier as any,
          status: 'draft',
          owner_id: ownerId,
          // show_map is intentionally omitted — it stays at its DB default (false)
          // and can only be flipped later by an admin via setListingMapVisibility.
          ...(input.construction_status && { construction_status: input.construction_status as any }),
          is_negotiable: input.is_negotiable ?? false,
          is_single_unit: input.is_single_unit ?? true,
          ...(sourcingAdminId && { sourcing_admin_id: sourcingAdminId }),
          ...(localBrokerId && { local_broker_id: localBrokerId }),
          ...(input.lat && { lat: new Prisma.Decimal(input.lat) }),
          ...(input.lng && { lng: new Prisma.Decimal(input.lng) }),
          property_metadata: {
            create: {
              woreda: input.woreda,
              karta_id: input.karta_id,
              bedrooms: input.bedrooms ?? 0,
              bathrooms: input.bathrooms ?? 0,
              kitchens: input.kitchens,
              area_sqm: input.area_sqm ? new Prisma.Decimal(input.area_sqm) : null,
              floor_count: input.floor_count ?? 0,
              is_furnished: input.is_furnished ?? false,
              has_parking: input.has_parking ?? false,
              has_generator: input.has_generator ?? false,
              has_water_tank: input.has_water_tank ?? false,
              has_elevator: input.has_elevator ?? false,
              has_security_guard: input.has_security_guard ?? false,
              has_balcony_terrace: input.has_balcony_terrace ?? false,
              ...(input.nearby_schools && { nearby_schools: input.nearby_schools }),
              ...(input.nearby_hospitals && { nearby_hospitals: input.nearby_hospitals }),
              ...(input.nearby_markets && { nearby_markets: input.nearby_markets }),
              ...(input.utilities_status && { utilities_status: input.utilities_status }),
            },
          },
        },
      });

      if (dealPrice) await setListingDeal(tx, newListing.id, dealPrice, dealExpiresAt);

      await tx.auditLog.create({
        data: {
          action: 'listing_edit',
          entity_type: 'listing',
          entity_id: newListing.id,
          actor_id: actor.id,
          new_value: { title: input.title, status: 'draft' },
          note: 'Listing created as draft',
        },
      });

      return newListing;
    });

    revalidatePath('/admin/listings');
    return { data: { id: listing.id }, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Update (Draft auto-save)
// ---------------------------------------------------------------------------

export async function updateListing(listingId: string, input: Partial<CreateListingInput>) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeListing('listing.edit', listingId);
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    const existing = await prisma.listing.findUnique({ where: { id: listingId } });
    if (!existing || existing.deleted_at) return { data: null, error: appError('NOT_FOUND', 'Listing not found') };

    // Ownership: only creator/admin can update

    const priceDecimal = input.price ? new Prisma.Decimal(input.price) : undefined;

    // Deal pricing is only re-evaluated when the form actually includes the
    // field (mirrors the is_negotiable/is_single_unit `!== undefined` gate
    // below) — an empty deal_price clears the deal, matching owner_clear_deal.
    let dealChange: { price: Prisma.Decimal | null; expiresAt: Date | null } | null = null;
    if (input.deal_price !== undefined) {
      const { dealPrice, dealExpiresAt, error: dealError } = validateDealPricing(
        priceDecimal ?? existing.price,
        input.deal_price,
        input.deal_expires_at,
      );
      if (dealError) {
        return { data: null, error: dealError };
      }
      // setListingDeal keeps the live promotion (and its clock) when the terms are unchanged.
      dealChange = { price: dealPrice, expiresAt: dealExpiresAt };
    }

    // listing_source is immutable after creation (see the Attribution field's
    // own hint text) — only who it's attributed to within that source can change.
    const effectiveSource = existing.listing_source;
    let ownerIdUpdate: string | undefined;
    let localBrokerIdUpdate: string | undefined;

    if (effectiveSource === 'owner_self_listed' && input.owner_id !== undefined) {
      if (!input.owner_id) {
        return { data: null, error: appError('VALIDATION_ERROR', 'Select the property owner to link this listing to.') };
      }
      const ownerProfile = await prisma.profile.findUnique({ where: { id: input.owner_id }, select: { id: true, role: true, deleted_at: true } });
      if (!ownerProfile || ownerProfile.deleted_at || ownerProfile.role !== 'tenant') {
        return { data: null, error: appError('VALIDATION_ERROR', 'Selected owner is not a valid account.') };
      }
      ownerIdUpdate = input.owner_id;
    } else if (BROKER_TIER_BY_SOURCE[effectiveSource] && actor.role !== 'local_broker' && input.local_broker_id !== undefined) {
      if (!input.local_broker_id) {
        return { data: null, error: appError('VALIDATION_ERROR', 'Select a broker to assign this listing to.') };
      }
      const broker = await prisma.localBrokerProfile.findUnique({ where: { id: input.local_broker_id }, select: { tier: true } });
      if (!broker) {
        return { data: null, error: appError('VALIDATION_ERROR', 'Selected broker was not found.') };
      }
      if (broker.tier !== BROKER_TIER_BY_SOURCE[effectiveSource]) {
        return { data: null, error: appError('VALIDATION_ERROR', `Selected broker is not a ${BROKER_TIER_BY_SOURCE[effectiveSource]}-tier broker.`) };
      }
      // owner_id mirrors the assigned broker, matching createListing and the
      // mobile app's upsert_broker_listing RPC — never a ghost/staff owner.
      localBrokerIdUpdate = input.local_broker_id;
      ownerIdUpdate = input.local_broker_id;
    }

    await prisma.$transaction(async (tx) => {
      if (ownerIdUpdate && effectiveSource === 'owner_self_listed') {
        await tx.profile.updateMany({ where: { id: ownerIdUpdate, is_owner: false }, data: { is_owner: true } });
      }

      await tx.listing.update({
        where: { id: listingId },
        data: {
          ...(input.title && { title: input.title }),
          ...(input.description !== undefined && { description: input.description }),
          ...(priceDecimal && { price: priceDecimal }),
          ...(input.property_type && { property_type: input.property_type as any }),
          ...(input.purpose && { purpose: input.purpose as any }),
          ...(input.construction_status !== undefined && { construction_status: input.construction_status as any }),
          ...(input.is_negotiable !== undefined && { is_negotiable: input.is_negotiable }),
          ...(input.is_single_unit !== undefined && { is_single_unit: input.is_single_unit }),
          ...(input.sub_city_id && { sub_city_id: input.sub_city_id }),
          ...(localBrokerIdUpdate && { local_broker_id: localBrokerIdUpdate }),
          ...(ownerIdUpdate && { owner_id: ownerIdUpdate }),
          ...(input.lat && { lat: new Prisma.Decimal(input.lat) }),
          ...(input.lng && { lng: new Prisma.Decimal(input.lng) }),
        },
      });

      if (dealChange) await setListingDeal(tx, listingId, dealChange.price, dealChange.expiresAt);

      // Field names only (a description can be long); the price is the one value worth keeping.
      await tx.auditLog.create({
        data: {
          action: 'listing_edit',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: actor.id,
          old_value: priceDecimal ? ({ price: existing.price.toString() } as any) : undefined,
          new_value: {
            fields: Object.entries(input).filter(([, v]) => v !== undefined).map(([k]) => k),
            ...(priceDecimal ? { price: priceDecimal.toString() } : {}),
          } as any,
          note: 'listing_updated',
        },
      });

      // Always upsert property_metadata — create if missing, update if present
      await tx.propertyMetadata.upsert({
        where: { id: listingId },
        create: {
          id: listingId,
          woreda: input.woreda,
          karta_id: input.karta_id,
          bedrooms: input.bedrooms ?? 0,
          bathrooms: input.bathrooms ?? 0,
          kitchens: input.kitchens,
          area_sqm: input.area_sqm ? new Prisma.Decimal(input.area_sqm) : null,
          floor_count: input.floor_count ?? 0,
          is_furnished: input.is_furnished ?? false,
          has_parking: input.has_parking ?? false,
          has_generator: input.has_generator ?? false,
          has_water_tank: input.has_water_tank ?? false,
          has_elevator: input.has_elevator ?? false,
          has_security_guard: input.has_security_guard ?? false,
          has_balcony_terrace: input.has_balcony_terrace ?? false,
          ...(input.nearby_schools && { nearby_schools: input.nearby_schools }),
          ...(input.nearby_hospitals && { nearby_hospitals: input.nearby_hospitals }),
          ...(input.nearby_markets && { nearby_markets: input.nearby_markets }),
          ...(input.utilities_status && { utilities_status: input.utilities_status }),
        },
        update: {
          ...(input.woreda !== undefined && { woreda: input.woreda }),
          ...(input.karta_id !== undefined && { karta_id: input.karta_id }),
          ...(input.bedrooms !== undefined && { bedrooms: input.bedrooms }),
          ...(input.bathrooms !== undefined && { bathrooms: input.bathrooms }),
          ...(input.kitchens !== undefined && { kitchens: input.kitchens }),
          ...(input.area_sqm !== undefined && {
            area_sqm: input.area_sqm ? new Prisma.Decimal(input.area_sqm) : null,
          }),
          ...(input.floor_count !== undefined && { floor_count: input.floor_count }),
          ...(input.is_furnished !== undefined && { is_furnished: input.is_furnished }),
          ...(input.has_parking !== undefined && { has_parking: input.has_parking }),
          ...(input.has_generator !== undefined && { has_generator: input.has_generator }),
          ...(input.has_water_tank !== undefined && { has_water_tank: input.has_water_tank }),
          ...(input.has_elevator !== undefined && { has_elevator: input.has_elevator }),
          ...(input.has_security_guard !== undefined && { has_security_guard: input.has_security_guard }),
          ...(input.has_balcony_terrace !== undefined && { has_balcony_terrace: input.has_balcony_terrace }),
          ...(input.nearby_schools !== undefined && { nearby_schools: input.nearby_schools }),
          ...(input.nearby_hospitals !== undefined && { nearby_hospitals: input.nearby_hospitals }),
          ...(input.nearby_markets !== undefined && { nearby_markets: input.nearby_markets }),
          ...(input.utilities_status !== undefined && { utilities_status: input.utilities_status }),
        },
      });
    });

    revalidatePath(`/admin/listings/${listingId}/edit`);
    revalidatePath(`/admin/listings/${listingId}`);
    revalidatePath('/admin/listings');
    return { data: { id: listingId }, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Clear an active/scheduled deal — one-tap equivalent of the mobile
// owner_clear_deal RPC, without resubmitting the whole edit form.
// ---------------------------------------------------------------------------

export async function clearListingDeal(listingId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeListing('listing.edit', listingId);
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    const existing = await prisma.listing.findUnique({ where: { id: listingId } });
    if (!existing || existing.deleted_at) return { data: null, error: appError('NOT_FOUND', 'Listing not found') };

    await prisma.$transaction(async (tx) => {
      await setListingDeal(tx, listingId, null, null);
      await tx.auditLog.create({
        data: {
          action: 'listing_edit',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: actor.id,
          note: 'listing_deal_cleared',
        },
      });
    });

    revalidatePath(`/admin/listings/${listingId}/edit`);
    revalidatePath(`/admin/listings/${listingId}`);
    return { data: { id: listingId }, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Publish — the portal's create form is staff/broker-operated (ensureListingActor
// already gates it to super_admin/city_admin/subcity_admin/local_broker), so
// listings entered here are administrator-curated and go straight to `active`
// with no separate pending_verification review step. (Standard-tier brokers
// submitting from the mobile partner app go through a different code path —
// the `upsert_broker_listing`/`set_broker_listing_status` RPCs — and still land
// in `pending_verification` for review via approveListing/rejectListing.)
// ---------------------------------------------------------------------------

export async function publishListing(listingId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeListing('listing.edit', listingId);
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    const listing = await prisma.listing.findUnique({
      where: { id: listingId },
      include: { local_broker: true },
    });
    if (!listing) return { data: null, error: appError('NOT_FOUND', 'Listing not found') };


    if (listing.status !== 'draft') {
      return { data: null, error: appError('VALIDATION_ERROR', 'Only draft listings can be published.') };
    }

    // Compliance guard
    if (listing.local_broker?.compliance_flag) {
      return {
        data: null,
        error: appError('VALIDATION_ERROR', 'This broker has an active compliance flag. Listing cannot be published until the flag is resolved.'),
        complianceBlocked: true,
      };
    }

    await prisma.$transaction(async (tx) => {
      await transitionListing(tx, listingId, 'active');
      await tx.listing.update({
        where: { id: listingId },
        data: {
          is_public: true,
          activated_at: new Date(),
          last_renewed_at: new Date(),
          expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: actor.id,
          old_value: { status: 'draft' },
          new_value: { status: 'active' },
          note: 'Published directly by portal admin — no review queue for portal-created listings',
        },
      });
    });

    revalidatePath('/admin/listings');
    revalidatePath(`/admin/listings/${listingId}`);
    return { data: { id: listingId }, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Phase 8: Approval Workflow & Lifecycle Actions
// ---------------------------------------------------------------------------

export async function approveListing(listingId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeListing('listing.review', listingId);
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    const notify = await prisma.$transaction(async (tx) => {
      const existing = await tx.listing.findUnique({
        where: { id: listingId },
        include: {
          local_broker: { select: { id: true } },
          owner: { select: { id: true } },
        },
      });
      if (!existing || existing.status !== 'pending_verification') {
        throw new Error('NOT_PENDING');
      }

      await transitionListing(tx, listingId, 'active');
      await tx.listing.update({
        where: { id: listingId },
        data: {
          is_public: true,
          activated_at: new Date(),
          last_renewed_at: new Date(),
          expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
          rejection_reason: null,
        },
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: actor.id,
          old_value: { status: existing.status } as Prisma.InputJsonValue,
          new_value: { status: 'active' } as Prisma.InputJsonValue,
          note: 'verification_approved',
        },
      });

      // Broker profile takes precedence over the owner (broker profile id == its profile id).
      const submitterProfileId = existing.local_broker?.id ?? existing.owner?.id ?? null;
      return { submitterProfileId, title: existing.title };
    });

    // Notify the submitter on their mobile app (in-app center + Expo push).
    // Fired after commit so it only reflects a successful approval; best-effort.
    if (notify.submitterProfileId) {
      await notifyInApp({
        recipientId: notify.submitterProfileId,
        template: 'listing_approved',
        title: 'Listing Approved',
        body: `Your listing "${notify.title}" is now live and visible to prospects.`,
        deepLink: `/listing/${listingId}`,
        entityType: 'listing',
        entityId: listingId,
        payload: { listing_title: notify.title },
      });
    }

    revalidatePath('/admin/listings');
    return { data: { id: listingId }, error: null };
  } catch (e: unknown) {
    if (maybeErrorMessage(e) === 'NOT_PENDING') {
      return err('CONFLICT', 'This listing is no longer pending verification.');
    }
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function rejectListing(listingId: string, reason: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeListing('listing.review', listingId);
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    const notify = await prisma.$transaction(async (tx) => {
      const existing = await tx.listing.findUnique({
        where: { id: listingId },
        include: {
          local_broker: { select: { id: true } },
          owner: { select: { id: true } },
        },
      });
      if (!existing || existing.status !== 'pending_verification') throw new Error('Listing is not pending verification');

      await transitionListing(tx, listingId, 'draft');
      await tx.listing.update({
        where: { id: listingId },
        data: { rejection_reason: reason },
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: actor.id,
          old_value: { status: existing.status } as Prisma.InputJsonValue,
          new_value: { status: 'draft' } as Prisma.InputJsonValue,
          note: `verification_rejected: ${reason}`,
        },
      });

      // Broker profile takes precedence over the owner (broker profile id == its profile id).
      const submitterProfileId = existing.local_broker?.id ?? existing.owner?.id ?? null;
      return { submitterProfileId, title: existing.title };
    });

    // Notify the submitter so they can correct and resubmit from the app.
    if (notify.submitterProfileId) {
      await notifyInApp({
        recipientId: notify.submitterProfileId,
        template: 'listing_rejected',
        title: 'Listing Needs Changes',
        body: `Your listing "${notify.title}" was not approved. Reason: ${reason}. Update it and resubmit.`,
        deepLink: '/owner',
        entityType: 'listing',
        entityId: listingId,
        payload: { listing_title: notify.title, reason },
      });
    }

    revalidatePath('/admin/listings');
    return { data: { id: listingId }, error: null };
  } catch (e: unknown) {
    const msg = maybeErrorMessage(e) ?? '';
    if (msg === 'Listing is not pending verification') {
      return err('CONFLICT', 'This listing is no longer pending verification.');
    }
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function renewListing(listingId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeListing('listing.edit', listingId);
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    await prisma.$transaction(async (tx) => {
      const existing = await tx.listing.findUnique({ where: { id: listingId } });
      if (!existing || existing.status !== 'active') throw new Error('Only active listings can be renewed');

      await tx.listing.update({
        where: { id: listingId },
        data: {
          last_renewed_at: new Date(),
          expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
          is_demoted: false,
        },
      });

      await tx.auditLog.create({
        data: {
          action: 'listing_edit',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: actor.id,
          note: 'listing_renewed',
        },
      });
    });

    revalidatePath('/admin/listings');
    return { data: { id: listingId }, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function boostListing(listingId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  // Resolved before the tx so the cap value is available for the error message.
  let cap = DEFAULT_BOOST_CAP;
  try {
    const auth = await authorizeListing('listing.review', listingId);
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    const config = await getCurrentSystemConfig();
    cap = config?.boost_cap_per_subcity ?? DEFAULT_BOOST_CAP;

    await prisma.$transaction(async (tx) => {
      const existing = await tx.listing.findUnique({
        where: { id: listingId },
        select: { id: true, status: true, is_boosted: true, sub_city_id: true },
      });
      if (!existing || existing.status !== 'active') throw new Error('LISTING_NOT_ACTIVE');
      if (existing.is_boosted) throw new Error('ALREADY_BOOSTED');

      // A paid bank-transfer request is already queued for this listing — resolve
      // it on the Boost Requests page instead of stacking a second, disconnected
      // record (would silently orphan the owner's pending payment).
      const pendingRequest = await tx.listingBoostRecord.findFirst({
        where: { listing_id: listingId, status: 'pending' },
        select: { id: true },
      });
      if (pendingRequest) throw new Error('PENDING_REQUEST_EXISTS');

      // §6.6 Boost governance — per-subcity Featured cap. Serialize concurrent
      // boost activations within the same subcity with a transaction-scoped
      // advisory lock so the count-then-activate check is race-free (two admins
      // boosting different listings in the same subcity can't both slip past cap).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${existing.sub_city_id}::text))`;

      const activeBoosts = await tx.listing.count({
        where: { sub_city_id: existing.sub_city_id, is_boosted: true, status: 'active' },
      });
      if (cap <= 0 || activeBoosts >= cap) throw new Error('BOOST_CAP_REACHED');

      const now = new Date();
      const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

      await tx.listing.update({
        where: { id: listingId },
        data: { is_boosted: true, boosted_at: now },
      });

      await tx.listingBoostRecord.create({
        data: {
          listing_id: listingId,
          requested_by_id: actor.id,
          duration_days: 7,
          status: 'confirmed',
          approved_by_id: actor.id,
          approved_at: now,
          expires_at: expiresAt,
        },
      });

      // Boost activation affects Featured Listings ordering — audit it (§ audit log, project.md).
      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: actor.id,
          old_value: { is_boosted: false } as Prisma.InputJsonValue,
          new_value: { is_boosted: true, boosted_at: now.toISOString() } as Prisma.InputJsonValue,
          note: 'boost_activated',
        },
      });
    });

    revalidatePath('/admin/listings');
    return { data: { id: listingId }, error: null };
  } catch (e: unknown) {
    switch (maybeErrorMessage(e)) {
      case 'LISTING_NOT_ACTIVE':
        return { data: null, error: appError('LISTING_NOT_ACTIVE', 'Only active listings can be boosted.') };
      case 'ALREADY_BOOSTED':
        return { data: null, error: appError('CONFLICT', 'Listing is already boosted.') };
      case 'PENDING_REQUEST_EXISTS':
        return {
          data: null,
          error: appError('CONFLICT', 'This listing has a pending boost payment request. Review it on the Boost Requests page instead.'),
        };
      case 'BOOST_CAP_REACHED':
        return {
          data: null,
          error: appError(
            'BOOST_CAP_REACHED',
            cap <= 0
              ? 'Boosting is currently disabled for all subcities.'
              : `This subcity has reached its Featured Listings cap (${cap}). Unboost another listing or raise the cap in System Configuration.`
          ),
        };
      default:
        console.error('[Error]', e);
        return err('INTERNAL', 'An unexpected error occurred');
    }
  }
}

export async function unboostListing(listingId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeListing('listing.review', listingId);
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    await prisma.$transaction(async (tx) => {
      const existing = await tx.listing.findUnique({
        where: { id: listingId },
        select: { id: true, is_boosted: true },
      });
      if (!existing || !existing.is_boosted) throw new Error('NOT_BOOSTED');

      await tx.listing.update({
        where: { id: listingId },
        data: { is_boosted: false },
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: actor.id,
          old_value: { is_boosted: true } as Prisma.InputJsonValue,
          new_value: { is_boosted: false } as Prisma.InputJsonValue,
          note: 'boost_deactivated',
        },
      });
    });

    revalidatePath('/admin/listings');
    return { data: { id: listingId }, error: null };
  } catch (e: unknown) {
    if (maybeErrorMessage(e) === 'NOT_BOOSTED') {
      return { data: null, error: appError('CONFLICT', 'Listing is not currently boosted.') };
    }
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function closeListing(listingId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeListing('listing.close', listingId);
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    await prisma.$transaction(async (tx) => {
      const existing = await tx.listing.findUnique({ where: { id: listingId } });
      if (!existing) throw new Error('Listing not found');

      await assertListingWithdrawable(tx, listingId);
      await transitionListing(tx, listingId, 'closed');

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: actor.id,
          old_value: { status: existing.status },
          new_value: { status: 'closed' },
          note: 'Listing closed by admin',
        },
      });
    });

    revalidatePath('/admin/listings');
    revalidatePath(`/admin/listings/${listingId}`);
    return { data: { id: listingId }, error: null };
  } catch (e: unknown) {
    if (extractPgMessage(e) === 'listing_has_live_deal') {
      return { data: null, error: appError('CONFLICT', LIVE_DEAL_MESSAGE) };
    }
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// Reverses closeListing — brings a closed listing back to active. Distinct
// from approveListing (which only applies to pending_verification) and
// renewListing (which only applies to already-active listings).
export async function reopenListing(listingId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeListing('listing.close', listingId);
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    await prisma.$transaction(async (tx) => {
      const existing = await tx.listing.findUnique({ where: { id: listingId } });
      if (!existing) throw new Error('Listing not found');
      if (existing.status !== 'closed') throw new Error('NOT_CLOSED');

      await transitionListing(tx, listingId, 'active');
      await tx.listing.update({
        where: { id: listingId },
        data: {
          is_public: true,
          last_renewed_at: new Date(),
          expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: actor.id,
          old_value: { status: 'closed' },
          new_value: { status: 'active' },
          note: 'Listing reactivated by admin',
        },
      });
    });

    revalidatePath('/admin/listings');
    revalidatePath(`/admin/listings/${listingId}`);
    return { data: { id: listingId }, error: null };
  } catch (e: unknown) {
    if (maybeErrorMessage(e) === 'NOT_CLOSED') {
      return { data: null, error: appError('CONFLICT', 'Only closed listings can be reactivated.') };
    }
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Delete — conditional hard/soft delete.
// ---------------------------------------------------------------------------
//
export async function deleteListing(listingId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeListing('listing.edit', listingId);
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    const existing = await prisma.listing.findUnique({
      where: { id: listingId },
      select: { id: true, owner_id: true, status: true, is_public: true, deleted_at: true },
    });
    if (!existing || existing.deleted_at) {
      return { data: null, error: appError('NOT_FOUND', 'Listing not found.') };
    }

    // Ownership: only the creator or a city/super admin can delete.

    const [
      requirementLinkCount, inquiryCount, offerCount,
      showingCount, transactionCount, leaseCount, ownershipDocCount,
    ] =
      await Promise.all([
        prisma.requirementListing.count({ where: { listing_id: listingId } }),
        prisma.inquiry.count({ where: { listing_id: listingId } }),
        prisma.offer.count({ where: { listing_id: listingId } }),
        prisma.showingRequest.count({ where: { listing_id: listingId } }),
        prisma.listingTransaction.count({ where: { listing_id: listingId } }),
        prisma.leaseContract.count({ where: { listing_id: listingId } }),
        prisma.ownershipVerification.count({ where: { listing_id: listingId } }),
      ]);
    const hasInteractions =
      requirementLinkCount + inquiryCount + offerCount +
        showingCount + transactionCount + leaseCount + ownershipDocCount > 0;

    if (hasInteractions) {
      // Soft delete also flips status → closed so the record reads
      // unambiguously (not left showing e.g. "active" with just a hidden
      // deleted_at flag) — same as an explicit Close, just via the delete flow.
      await prisma.$transaction(async (tx) => {
        await assertListingWithdrawable(tx, listingId);
        await transitionListing(tx, listingId, 'closed');
        await tx.listing.update({
          where: { id: listingId },
          data: { deleted_at: new Date(), is_public: false },
        });

        await tx.auditLog.create({
          data: {
            action: 'listing_edit',
            entity_type: 'listing',
            entity_id: listingId,
            actor_id: actor.id,
            old_value: { status: existing.status } as Prisma.InputJsonValue,
            new_value: { status: 'closed', deleted_at: new Date().toISOString() } as Prisma.InputJsonValue,
            note: 'Listing soft-deleted and closed (has interaction history)',
          },
        });
      });
    } else {
      // Snapshot media BEFORE the cascade wipes the listing_media rows — the
      // storage objects themselves live outside Postgres and won't be freed
      // by the DB cascade, so they're deleted separately below.
      const media = await prisma.listingMedia.findMany({
        where: { listing_id: listingId },
        select: { storage_url: true, watermarked_url: true },
      });

      // Hard delete — property_metadata/listing_media/boost_records/user_favorites/
      // legal_documents all cascade; the counted tables above are RESTRICT and are
      // already confirmed empty.
      await prisma.$transaction(async (tx) => {
        await tx.auditLog.create({
          data: {
            action: 'listing_edit',
            entity_type: 'listing',
            entity_id: listingId,
            actor_id: actor.id,
            old_value: { status: existing.status, title: null } as Prisma.InputJsonValue,
            note: 'Listing hard-deleted (no interaction history)',
          },
        });
        await tx.listing.delete({ where: { id: listingId } });
      });

      // Free up storage space now that the DB rows are gone. Best-effort —
      // the delete has already succeeded regardless of storage cleanup outcome.
      await deleteStorageObjectsForMedia(media);
    }

    revalidatePath('/admin/listings');
    return { data: { id: listingId, hardDeleted: !hasInteractions }, error: null };
  } catch (e: unknown) {
    if (extractPgMessage(e) === 'listing_has_live_deal') {
      return { data: null, error: appError('CONFLICT', LIVE_DEAL_MESSAGE) };
    }
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Map Leakage Guard — admin-only exact-location visibility toggle
// ---------------------------------------------------------------------------
//
// `show_map` controls whether the public/mobile clients receive a listing's
// EXACT pin (true) or only a generalized area (false, the default). Because
// exposing an exact location has anti-leakage implications, this switch is
// deliberately excluded from the standard listing form and can only be flipped
// here, by a City Admin or Super Admin.
export async function setListingMapVisibility(listingId: string, showMap: boolean) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeListing('listing.configure', listingId);
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    if (typeof showMap !== 'boolean') {
      return { data: null, error: appError('VALIDATION_ERROR', 'show_map must be a boolean.') };
    }

    const existing = await prisma.listing.findUnique({
      where: { id: listingId },
      select: { id: true, show_map: true, is_public: true },
    });
    if (!existing) return { data: null, error: appError('NOT_FOUND', 'Listing not found.') };

    // No-op guard — avoids a redundant write + audit row when nothing changes.
    if (existing.show_map === showMap) {
      return { data: { id: listingId, show_map: showMap }, error: null };
    }

    await prisma.$transaction(async (tx) => {
      await tx.listing.update({
        where: { id: listingId },
        data: { show_map: showMap },
      });

      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: actor.id,
          old_value: { show_map: existing.show_map } as Prisma.InputJsonValue,
          new_value: { show_map: showMap } as Prisma.InputJsonValue,
          note: showMap ? 'Exact map location enabled by admin' : 'Exact map location hidden by admin',
        },
      });
    });

    revalidatePath('/admin/listings');
    return { data: { id: listingId, show_map: showMap }, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ============================================================================
// RE-CLASSIFY ALL LISTINGS (pr.web-portal §1.3)
// ============================================================================

/**
 * Recompute the FROZEN is_high_value flag for every published listing against the
 * CURRENT anti-leakage threshold. This is the ONLY sanctioned way to change a
 * listing's classification after publication (the publish-time trigger never
 * overrides it). Destructive + rare: Super Admin only, gated by in-session
 * password re-entry (§6.7), and audited per changed listing.
 *
 * BUILD-ONLY: do not run this against production data until the finance phase
 * (P11) has shipped, so the financial impact of any re-classification is fully
 * traceable (see §7). The status_change on active→active listings does not fire
 * the publish trigger, so this UPDATE is authoritative.
 */
export async function reclassifyAllListings(): Promise<{ data: { updated: number; scanned: number } | null; error: ReturnType<typeof appError> | null }> {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  const auth = await authorizeFor('listing.reclassify');
  if (auth.error) return { data: null, error: auth.error };
  const actor = auth.data;
  const reauth = await requireRecentReauth();
  if (reauth.error) return { data: null, error: reauth.error };

  try {
    const config = await getCurrentSystemConfig();
    const threshold = new Prisma.Decimal(config.anti_leakage_threshold_etb.toString());

    const result = await prisma.$transaction(async (tx) => {
      const published = await tx.listing.findMany({
        where: { status: { in: ['active', 'rented', 'sold'] } },
        select: { id: true, price: true, is_high_value: true },
      });

      let updated = 0;
      for (const l of published) {
        const shouldBeHighValue = new Prisma.Decimal(l.price.toString()).gte(threshold);
        if (shouldBeHighValue === l.is_high_value) continue;

        await tx.listing.update({
          where: { id: l.id },
          data: { is_high_value: shouldBeHighValue },
        });
        await tx.auditLog.create({
          data: {
            action: 'admin_override',
            entity_type: 'listing',
            entity_id: l.id,
            actor_id: actor.id,
            old_value: { is_high_value: l.is_high_value } as Prisma.InputJsonValue,
            new_value: { is_high_value: shouldBeHighValue } as Prisma.InputJsonValue,
            note: `Reclassified is_high_value against current threshold ${threshold.toFixed(2)}`,
          },
        });
        updated++;
      }
      return { updated, scanned: published.length };
    });

    revalidatePath('/admin/listings');
    return { data: result, error: null };
  } catch (e: unknown) {
    console.error('[reclassifyAllListings]', e);
    return { data: null, error: appError('INTERNAL', 'Reclassification failed.') };
  }
}
