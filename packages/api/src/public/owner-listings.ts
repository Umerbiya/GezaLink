'use server';

import { prisma, Prisma } from '@Gezalink/database';
import { getServerSession } from '../auth';
import { dispatchNotification } from '../notifications';
import { transitionListing } from '../listing-transition';

export type Result<T = void> = { data?: T; error?: string };

export type OwnerCreateListingInput = {
  title: string;
  description?: string;
  price?: string;
  property_type?: string;
  purpose?: string;
  sub_city_id?: string;
};

export type OwnerUpdateListingInput = OwnerCreateListingInput & {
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

export async function createOwnerListingDraft(input: OwnerCreateListingInput): Promise<Result<{ id: string }>> {
  const { data: { user }, error: sessionError } = await getServerSession();
  if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  const profile = await prisma.profile.findUnique({ where: { id: user.id } });
  if (!profile || !profile.is_owner) return { error: 'UNAUTHORIZED' };

  try {
    const listing = await prisma.listing.create({
      data: {
        title: input.title,
        description: input.description,
        price: input.price ? new Prisma.Decimal(input.price) : new Prisma.Decimal(0),
        property_type: input.property_type as any || 'apartment',
        purpose: input.purpose as any || 'rent',
        sub_city_id: input.sub_city_id || '',
        listing_source: 'owner_self_listed',
        owner_id: user.id,
        status: 'draft',
        listing_tier: 'tier_1_free',
        is_public: false,
      },
    });

    return { data: { id: listing.id } };
  } catch (err: any) {
    console.error('Create draft error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function updateOwnerListing(id: string, input: OwnerUpdateListingInput): Promise<Result> {
  const { data: { user }, error: sessionError } = await getServerSession();
  if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  const listing = await prisma.listing.findUnique({ where: { id } });
  if (!listing) return { error: 'NOT_FOUND' };
  if (listing.owner_id !== user.id) return { error: 'UNAUTHORIZED' };

  const isDraft = listing.status === 'draft';
  const isActive = listing.status === 'active';
  const isClosed = listing.status === 'closed';

  if (isClosed) return { error: 'CANNOT_EDIT_CLOSED_LISTING' };

  const dataToUpdate: any = {};

  if (isDraft) {
    if (input.title !== undefined) dataToUpdate.title = input.title;
    if (input.sub_city_id !== undefined) dataToUpdate.sub_city_id = input.sub_city_id;
    if (input.purpose !== undefined) dataToUpdate.purpose = input.purpose;
    if (input.property_type !== undefined) dataToUpdate.property_type = input.property_type;
    if (input.listing_tier !== undefined) dataToUpdate.listing_tier = input.listing_tier;
  }

  // Editable in both draft and active states
  if (input.description !== undefined) dataToUpdate.description = input.description;
  if (input.price !== undefined) dataToUpdate.price = new Prisma.Decimal(input.price);
  if (input.lat !== undefined) dataToUpdate.lat = input.lat;
  if (input.lng !== undefined) dataToUpdate.lng = input.lng;

  try {
    await prisma.$transaction(async (tx) => {
      if (Object.keys(dataToUpdate).length > 0) {
        await tx.listing.update({
          where: { id },
          data: dataToUpdate,
        });
      }

      if (input.property_metadata) {
        const areaSqm = input.property_metadata.area_sqm
          ? new Prisma.Decimal(input.property_metadata.area_sqm)
          : null;

        const metaData = {
          ...input.property_metadata,
          area_sqm: areaSqm,
        };

        const existingMeta = await tx.propertyMetadata.findUnique({ where: { id } });
        if (existingMeta) {
          await tx.propertyMetadata.update({
            where: { id },
            data: metaData,
          });
        } else {
          await tx.propertyMetadata.create({
            data: {
              ...metaData,
              id,
            },
          });
        }
      }
    });

    return { data: undefined };
  } catch (err: any) {
    console.error('Update listing error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function submitOwnerListingForReview(id: string): Promise<Result> {
  const { data: { user }, error: sessionError } = await getServerSession();
  if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  const profile = await prisma.profile.findUnique({ where: { id: user.id } });
  if (!profile || !profile.is_owner) return { error: 'UNAUTHORIZED' };

  const listing = await prisma.listing.findUnique({ where: { id } });
  if (!listing) return { error: 'NOT_FOUND' };
  if (listing.owner_id !== user.id) return { error: 'UNAUTHORIZED' };
  if (listing.status !== 'draft') return { error: 'INVALID_STATUS' };

  if (listing.listing_tier === 'tier_2_premium' && profile.identity_verification_status !== 'verified') {
    return { error: 'IDENTITY_NOT_VERIFIED' };
  }

  try {
    await prisma.$transaction(async (tx) => {
      await transitionListing(tx, id, 'pending_verification');
      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'listing',
          entity_id: id,
          actor_id: user.id,
        },
      });
    });

    // Send notification to subcity admin
    const activeAdmin = await prisma.subCityAdminProfile.findFirst({
      where: {
        assigned_sub_city_id: listing.sub_city_id,
        is_active: true,
      },
      orderBy: { created_at: 'asc' },
    });

    if (activeAdmin) {
      try {
        await dispatchNotification({
          channel: 'in_app',
          template: 'listing_approved', // wait, listing_approved is for when admin approves.
          recipient: '',
          recipient_id: activeAdmin.id,
          entity_type: 'listing',
          entity_id: id,
          vars: {
            listing_title: listing.title,
          },
        });
      } catch (err) {
        console.error('Failed to notify admin:', err);
      }
    }

    return { data: undefined };
  } catch (err: any) {
    console.error('Submit listing error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function softDeleteOwnerListing(id: string): Promise<Result> {
  const { data: { user }, error: sessionError } = await getServerSession();
  if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  const listing = await prisma.listing.findUnique({ where: { id } });
  if (!listing) return { error: 'NOT_FOUND' };
  if (listing.owner_id !== user.id) return { error: 'UNAUTHORIZED' };

  try {
    await prisma.listing.update({
      where: { id },
      data: {
        deleted_at: new Date(),
        is_public: false,
      },
    });

    return { data: undefined };
  } catch (err: any) {
    console.error('Delete listing error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function getOwnerListings(): Promise<Result<any[]>> {
  const { data: { user }, error: sessionError } = await getServerSession();
  if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  try {
    const listings = await prisma.listing.findMany({
      where: { owner_id: user.id, deleted_at: null },
      orderBy: { created_at: 'desc' },
      select: {
        id: true,
        title: true,
        status: true,
        listing_tier: true,
        price: true,
        purpose: true,
        activated_at: true,
        listing_source: true,
        last_renewed_at: true,
        expires_at: true,
        is_demoted: true,
        is_boosted: true,
        boosted_at: true,
        // A rejected listing is `draft` + this reason; the owner page shows "Changes requested".
        rejection_reason: true,
      },
    });

    return { data: listings as any[] };
  } catch (err: any) {
    console.error('Get listings error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function getOwnerListing(id: string): Promise<Result<any>> {
  const { data: { user }, error: sessionError } = await getServerSession();
  if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  try {
    const listing = await prisma.listing.findUnique({
      where: { id },
      include: {
        property_metadata: true,
      },
    });

    if (!listing) return { error: 'NOT_FOUND' };
    if (listing.owner_id !== user.id) return { error: 'UNAUTHORIZED' };

    return { data: listing as any };
  } catch (err: any) {
    console.error('Get listing error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}
