'use server';

import { createAuthUser } from '@Gezalink/auth/admin';
import { prisma } from '@Gezalink/database';
import { getServerSession } from '../auth';
import { authorizeFor } from '../domain/authorize';
import { dispatchNotification } from '../notify-core';
import { transitionListing } from '../listing-transition';

export type Result<T = void> = { data?: T; error?: string };

// ─────────────────────────────────────────────
// Guards & Helpers
// ─────────────────────────────────────────────

async function assertBrokerSession() {
  const { data: { user }, error } = await getServerSession();
  if (error || !user) return { user: null, broker: null, error: 'UNAUTHENTICATED' as const };

  const profile = await prisma.profile.findUnique({
    where: { id: user.id },
    select: { id: true, role: true },
  });
  if (!profile || profile.role !== 'local_broker') {
    return { user: null, broker: null, error: 'UNAUTHORIZED' as const };
  }

  const broker = await prisma.localBrokerProfile.findUnique({
    where: { id: user.id },
  });
  if (!broker) return { user: null, broker: null, error: 'BROKER_NOT_FOUND' as const };

  return { user, broker, error: null };
}

function assertNotFlagged(complianceFlag: boolean): { error: string } | null {
  if (complianceFlag) return { error: 'COMPLIANCE_FLAGGED' };
  return null;
}

function getListingSourceForBroker(tier: string): string {
  return tier === 'premium' ? 'premium_broker_sourced' : 'standard_broker_sourced';
}

async function resolveOwnerFromPhone(phone: string): Promise<string> {
  const existing = await prisma.profile.findUnique({
    where: { phone_number: phone },
    select: { id: true, is_owner: true },
  });
  if (existing) {
    // Grant owner capability if this profile doesn't have it yet, so they can
    // later manage the listing being attributed to them via the owner-gated
    // public-web/mobile views.
    if (!existing.is_owner) {
      await prisma.profile.update({ where: { id: existing.id }, data: { is_owner: true } });
    }
    return existing.id;
  }

  // Create a stub owner auth user + profile.
  //
  // Phase 2: `auth.admin.createUser({ phone, phone_confirm })` → `createAuthUser`.
  // This is the one path in the codebase that creates a user with **no email at
  // all**, which is exactly why `ba_user.email` being NOT NULL + UNIQUE needed
  // solving rather than working around: `createAuthUser` synthesises the address
  // through `phoneTempEmail()`, the same function `phoneNumber.signUpOnVerification`
  // uses, so when this owner later signs in with their phone they land on THIS
  // account rather than a duplicate. (The two live phone-only users from Supabase
  // are imported under the same synthesised address, for the same reason.)
  let authUser;
  try {
    authUser = await createAuthUser({
      phone,
      name: 'Property Owner',
      // Mirrors `phone_confirm: true` — the broker has the owner on the phone.
      phoneVerified: true,
    });
  } catch (authError) {
    console.error('[ensureOwnerProfile] createAuthUser failed', authError);
    throw new Error('Failed to create stub owner auth user');
  }

  const newProfile = await prisma.profile.create({
    data: {
      id: authUser.id,
      full_name: 'Property Owner',
      phone_number: phone,
      role: 'tenant',
      is_owner: true,
    },
  });
  return newProfile.id;
}

// ─────────────────────────────────────────────
// Dashboard
// ─────────────────────────────────────────────

export type BrokerDashboard = {
  full_name: string;
  tier: string;
  subcity_name: string;
  performance_rating: string;
  compliance_flag: boolean;
  stats: {
    active_listings: number;
    pending_listings: number;
    closed_deals: number;
    total_commission_earned: string;
    pending_payout: string;
  };
};
// permissions: n/a — a broker's own dashboard: assertBrokerSession pins the role to local_broker and every count is filtered by the session broker id (reads only)
export async function getBrokerDashboard(): Promise<Result<BrokerDashboard>> {
  const { user, broker, error } = await assertBrokerSession();
  if (error || !user || !broker) return { error: error || 'UNAUTHORIZED' };

  const brokerFull = await prisma.localBrokerProfile.findUnique({
    where: { id: broker.id },
    include: {
      profile: { select: { full_name: true } },
      primary_sub_city: { select: { name: true } },
    },
  });
  if (!brokerFull) return { error: 'BROKER_NOT_FOUND' };

  const [
    activeCount,
    pendingCount,
    dealCount,
    commissionTotal,
    pendingPayoutTotal,
  ] = await Promise.all([
    prisma.listing.count({
      where: { local_broker_id: broker.id, status: 'active', deleted_at: null },
    }),
    prisma.listing.count({
      where: { local_broker_id: broker.id, status: 'pending_verification', deleted_at: null },
    }),
    prisma.listingTransaction.count({
      where: { listing: { local_broker_id: broker.id } },
    }),
    prisma.transactionLedgerEntry.aggregate({
      where: { recipient_id: broker.id, entry_type: 'commission_credit' },
      _sum: { amount: true },
    }),
    prisma.payoutRequest.aggregate({
      where: {
        payee_id: broker.id,
        payout_type: 'broker',
        status: { in: ['pending', 'approved'] },
      },
      _sum: { amount: true },
    }),
  ]);

  return {
    data: {
      full_name: brokerFull.profile.full_name,
      tier: brokerFull.tier,
      subcity_name: brokerFull.primary_sub_city.name,
      performance_rating: brokerFull.performance_rating.toFixed(2),
      compliance_flag: brokerFull.compliance_flag,
      stats: {
        active_listings: activeCount,
        pending_listings: pendingCount,
        closed_deals: dealCount,
        total_commission_earned: commissionTotal._sum.amount?.toString() ?? '0.00',
        pending_payout: pendingPayoutTotal._sum.amount?.toString() ?? '0.00',
      },
    },
  };
}

// ─────────────────────────────────────────────
// Listings
// ─────────────────────────────────────────────
// permissions: n/a — a broker's own listing list: assertBrokerSession pins the role and the query filters on the session broker id (reads only)
export async function getBrokerListings(): Promise<Result<any[]>> {
  const { user, broker, error } = await assertBrokerSession();
  if (error || !user || !broker) return { error: error || 'UNAUTHORIZED' };

  try {
    const listings = await prisma.listing.findMany({
      where: { local_broker_id: broker.id, deleted_at: null },
      orderBy: { created_at: 'desc' },
      select: {
        id: true,
        title: true,
        status: true,
        listing_tier: true,
        price: true,
        activated_at: true,
        listing_source: true,
        last_renewed_at: true,
        expires_at: true,
        is_demoted: true,
        is_boosted: true,
        boosted_at: true,
      },
    });
    return { data: listings as any[] };
  } catch (err) {
    console.error('getBrokerListings error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

// ─────────────────────────────────────────────
// Create draft
// ─────────────────────────────────────────────

export type BrokerCreateListingInput = {
  title: string;
  description?: string;
  price?: string;
  property_type?: string;
  purpose?: string;
  sub_city_id?: string;
  owner_phone: string; // broker supplies the owner's phone
};

export async function createBrokerListingDraft(
  input: BrokerCreateListingInput,
): Promise<Result<{ id: string }>> {
  const { user, broker, error } = await assertBrokerSession();
  if (error || !user || !broker) return { error: error || 'UNAUTHORIZED' };

  // `listing.create`, a broker creating their own: the draft's `local_broker_id` is the caller.
  const auth = await authorizeFor('listing.create', { listingResponderId: broker.id });
  if (auth.error) return { error: 'UNAUTHORIZED' };

  const flagged = assertNotFlagged(broker.compliance_flag);
  if (flagged) return flagged;

  try {
    const ownerId = await resolveOwnerFromPhone(input.owner_phone);
    const listingSource = getListingSourceForBroker(broker.tier);

    const { Prisma } = await import('@Gezalink/database');
    const listing = await prisma.listing.create({
      data: {
        title: input.title,
        description: input.description,
        price: input.price ? new Prisma.Decimal(input.price) : new Prisma.Decimal(0),
        property_type: (input.property_type as any) || 'apartment',
        purpose: (input.purpose as any) || 'rent',
        sub_city_id: input.sub_city_id || '',
        listing_source: listingSource as any,
        owner_id: ownerId,
        local_broker_id: broker.id,
        status: 'draft',
        listing_tier: 'tier_1_free',
        is_public: false,
      },
    });

    return { data: { id: listing.id } };
  } catch (err: unknown) {
    console.error('createBrokerListingDraft error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

// ─────────────────────────────────────────────
// Update listing
// ─────────────────────────────────────────────

export type BrokerUpdateListingInput = {
  title?: string;
  description?: string;
  price?: string;
  property_type?: string;
  purpose?: string;
  sub_city_id?: string;
  lat?: number;
  lng?: number;
  listing_tier?: string;
  property_metadata?: {
    bedrooms: number;
    bathrooms: number;
    area_sqm: string | null;
    floor_count: number;
    is_furnished: boolean;
    woreda: string | null;
    karta_id: string | null;
    has_parking: boolean;
    has_generator: boolean;
    has_water_tank: boolean;
    has_elevator: boolean;
    has_security_guard: boolean;
    has_balcony_terrace: boolean;
  };
};

export async function updateBrokerListing(
  listingId: string,
  input: BrokerUpdateListingInput,
): Promise<Result> {
  const { user, broker, error } = await assertBrokerSession();
  if (error || !user || !broker) return { error: error || 'UNAUTHORIZED' };

  const flagged = assertNotFlagged(broker.compliance_flag);
  if (flagged) return flagged;

  const listing = await prisma.listing.findUnique({ where: { id: listingId } });
  if (!listing) return { error: 'NOT_FOUND' };
  const auth = await authorizeFor('listing.edit', { listingResponderId: listing.local_broker_id });
  if (auth.error) return { error: 'UNAUTHORIZED' };
  if (listing.status === 'closed') return { error: 'CANNOT_EDIT_CLOSED_LISTING' };

  const isDraft = listing.status === 'draft';

  try {
    const { Prisma } = await import('@Gezalink/database');

    const dataToUpdate: any = {};
    if (isDraft) {
      if (input.title !== undefined) dataToUpdate.title = input.title;
      if (input.sub_city_id !== undefined) dataToUpdate.sub_city_id = input.sub_city_id;
      if (input.purpose !== undefined) dataToUpdate.purpose = input.purpose;
      if (input.property_type !== undefined) dataToUpdate.property_type = input.property_type;
      if (input.listing_tier !== undefined) dataToUpdate.listing_tier = input.listing_tier;
    }
    if (input.description !== undefined) dataToUpdate.description = input.description;
    if (input.price !== undefined) dataToUpdate.price = new Prisma.Decimal(input.price);
    if (input.lat !== undefined) dataToUpdate.lat = input.lat;
    if (input.lng !== undefined) dataToUpdate.lng = input.lng;

    await prisma.$transaction(async (tx) => {
      if (Object.keys(dataToUpdate).length > 0) {
        await tx.listing.update({ where: { id: listingId }, data: dataToUpdate });
      }

      if (input.property_metadata) {
        const areaSqm = input.property_metadata.area_sqm
          ? new Prisma.Decimal(input.property_metadata.area_sqm)
          : null;
        const metaData = { ...input.property_metadata, area_sqm: areaSqm };
        const existing = await tx.propertyMetadata.findUnique({ where: { id: listingId } });
        if (existing) {
          await tx.propertyMetadata.update({ where: { id: listingId }, data: metaData });
        } else {
          await tx.propertyMetadata.create({ data: { ...metaData, id: listingId } });
        }
      }
    });

    return { data: undefined };
  } catch (err) {
    console.error('updateBrokerListing error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

// ─────────────────────────────────────────────
// Submit for review / auto-approve
// ─────────────────────────────────────────────

export async function submitBrokerListingForReview(listingId: string): Promise<Result> {
  const { user, broker, error } = await assertBrokerSession();
  if (error || !user || !broker) return { error: error || 'UNAUTHORIZED' };

  const flagged = assertNotFlagged(broker.compliance_flag);
  if (flagged) return flagged;

  const listing = await prisma.listing.findUnique({ where: { id: listingId } });
  if (!listing) return { error: 'NOT_FOUND' };
  const auth = await authorizeFor('listing.edit', { listingResponderId: listing.local_broker_id });
  if (auth.error) return { error: 'UNAUTHORIZED' };
  if (listing.status !== 'draft') return { error: 'INVALID_STATUS' };

  const autoApprove = broker.tier === 'verified' || broker.tier === 'premium';

  try {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    await prisma.$transaction(async (tx) => {
      await transitionListing(tx, listingId, autoApprove ? 'active' : 'pending_verification');
      if (autoApprove) {
        await tx.listing.update({
          where: { id: listingId },
          data: { is_public: true, activated_at: now, last_renewed_at: now, expires_at: expiresAt },
        });
      }
      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: user.id,
          note: autoApprove ? 'broker_auto_approved' : 'broker_submitted_for_review',
        },
      });
    });

    // Notify subcity admin only for non-auto-approve
    if (!autoApprove) {
      const admin = await prisma.subCityAdminProfile.findFirst({
        where: { assigned_sub_city_id: listing.sub_city_id, is_active: true },
        orderBy: { created_at: 'asc' },
      });
      if (admin) {
        await dispatchNotification({
          channel: 'in_app',
          template: 'listing_approved',
          recipient: '',
          recipient_id: admin.id,
          entity_type: 'listing',
          entity_id: listingId,
          vars: { listing_title: listing.title },
        }).catch((e) => console.error('Notify error:', e));
      }
    }

    return { data: undefined };
  } catch (err) {
    console.error('submitBrokerListingForReview error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function getBrokerListing(listingId: string): Promise<Result<any>> {
  const { user, broker, error } = await assertBrokerSession();
  if (error || !user || !broker) return { error: error || 'UNAUTHORIZED' };

  try {
    const listing = await prisma.listing.findUnique({
      where: { id: listingId },
      include: {
        property_metadata: true,
      },
    });

    if (!listing) return { error: 'NOT_FOUND' };
    const auth = await authorizeFor('owner_listing.read', { listingResponderId: listing.local_broker_id });
    if (auth.error) return { error: 'UNAUTHORIZED' };
    if (listing.deleted_at) return { error: 'NOT_FOUND' };

    return { data: listing };
  } catch (err) {
    console.error('getBrokerListing error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}
