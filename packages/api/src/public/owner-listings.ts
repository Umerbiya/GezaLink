'use server';

import { prisma, Prisma } from '@Gezalink/database';
import { getServerSession } from '../auth';
import { authorizeFor } from '../domain/authorize';
import { transitionListing } from '../listing-transition';
import { authorizeOwnerListing } from './owner-authz';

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

  // `listing.create`: any active user may list (spec §2); the owner flag is no longer a gate.
  const auth = await authorizeFor('listing.create');
  if (auth.error) return { error: 'UNAUTHORIZED' };

  try {
    const listing = await prisma.listing.create({
      data: {
        title: input.title,
        description: input.description,
        price: input.price ? new Prisma.Decimal(input.price) : new Prisma.Decimal(0),
        property_type: input.property_type as any || 'apartment',
        purpose: input.purpose as any || 'rent',
        sub_city_id: input.sub_city_id || '',
        owner_id: user.id,
        status: 'draft',
      },
    });
    // The account type stays null until the first listing (roles-and-permissions §1).
    await prisma.profile.updateMany({ where: { id: user.id, account_type: null }, data: { account_type: 'individual' } });

    return { data: { id: listing.id } };
  } catch (err: unknown) {
    console.error('Create draft error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function updateOwnerListing(id: string, input: OwnerUpdateListingInput): Promise<Result> {
  const { listing, error: authError } = await authorizeOwnerListing('listing.update', id, { ownerOnly: true });
  if (authError) return { error: authError };

  const isDraft = listing.status === 'draft' || listing.status === 'rejected';
  const isClosed = ['rented', 'sold', 'removed', 'archived'].includes(listing.status);

  if (isClosed) return { error: 'CANNOT_EDIT_CLOSED_LISTING' };

  const dataToUpdate: any = {};

  if (isDraft) {
    if (input.title !== undefined) dataToUpdate.title = input.title;
    if (input.sub_city_id !== undefined) dataToUpdate.sub_city_id = input.sub_city_id;
    if (input.purpose !== undefined) dataToUpdate.purpose = input.purpose;
    if (input.property_type !== undefined) dataToUpdate.property_type = input.property_type;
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
  } catch (err: unknown) {
    console.error('Update listing error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function submitOwnerListingForReview(id: string): Promise<Result> {
  const { user, listing, error: authError } = await authorizeOwnerListing('listing.submit', id, { ownerOnly: true });
  if (authError) return { error: authError };

  // draft -> pending_review, or rejected -> pending_review (a resubmission): both are edges of the v2 graph.
  if (listing.status !== 'draft' && listing.status !== 'rejected') return { error: 'INVALID_STATUS' };

  try {
    await prisma.$transaction(async (tx) => {
      await transitionListing(tx, id, 'pending_review', listing.status);
      await tx.auditLog.create({
        data: {
          action: 'listing_submitted',
          entity_type: 'listing',
          entity_id: id,
          actor_id: user.id,
          old_value: { status: listing.status },
          new_value: { status: 'pending_review' },
        },
      });
    });
    // The moderator queue is the pending_review count (admin dashboard); there is no per-moderator routing in v2.
    return { data: undefined };
  } catch (err: unknown) {
    console.error('Submit listing error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function softDeleteOwnerListing(id: string): Promise<Result> {
  const { listing, error: authError } = await authorizeOwnerListing('listing.archive', id, { ownerOnly: true });
  if (authError) return { error: authError };

  try {
    await prisma.$transaction(async (tx) => {
      // A terminal listing (rented, sold, removed, archived) has no way out, so it is only soft-deleted.
      if (!['rented', 'sold', 'removed', 'archived'].includes(listing.status)) {
        await transitionListing(tx, id, 'archived', listing.status);
      }
      await tx.listing.update({ where: { id }, data: { deleted_at: new Date() } });
    });

    return { data: undefined };
  } catch (err: unknown) {
    console.error('Delete listing error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}
// permissions: n/a — confined to the signed-in user's own rows: the session user id is the only key the query uses (owner_id = session user, reads only)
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
        price: true,
        purpose: true,
        activated_at: true,
        published_at: true,
        ranked_at: true,
        last_renewed_at: true,
        expires_at: true,
        // A rejected listing carries this reason; the owner page shows "Changes requested".
        rejection_reason: true,
      },
    });

    return { data: listings as any[] };
  } catch (err: unknown) {
    console.error('Get listings error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function getOwnerListing(id: string): Promise<Result<any>> {
  const { listing, error: authError } = await authorizeOwnerListing('listing.update', id, { ownerOnly: true });
  if (authError) return { error: authError };

  try {
    const property_metadata = await prisma.propertyMetadata.findUnique({ where: { id } });

    return { data: { ...listing, property_metadata } as any };
  } catch (err: unknown) {
    console.error('Get listing error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}
