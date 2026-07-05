'use server';
import { err, appError } from './errors';

import { prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import { Prisma } from '@Gezalink/database';
import { storageObjectExists } from './storage';
import { revalidatePublicCache } from './cache-revalidation';
import { PUBLIC_CACHE_TAGS } from './cache-tags';

// Fallback per-subcity Featured cap used only when the SystemConfiguration
// singleton row is missing (unseeded env). Mirrors the schema default.
const DEFAULT_BOOST_CAP = 10;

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
  sub_city: { name: string; city: { name: string } };
  sourcing_admin: { profile: { full_name: string } } | null;
  local_broker: { profile: { full_name: string }; tier: string } | null;
  is_boosted: boolean;
  is_demoted: boolean;
  ownership_verification_status: string;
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
  // Step 2 — metadata
  karta_id?: string;
  woreda?: string;
  bedrooms?: number;
  bathrooms?: number;
  area_sqm?: string;
  floor_count?: number;
  is_furnished?: boolean;
  has_parking?: boolean;
  has_generator?: boolean;
  has_water_tank?: boolean;
  has_elevator?: boolean;
  has_security_guard?: boolean;
  has_balcony_terrace?: boolean;
  // Step 3 — location
  lat?: string;
  lng?: string;
  // Step 4 — attribution
  local_broker_id?: string;
  ownership_document_url?: string;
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
    const adminProfile = await (prisma as any).subCityAdminProfile.findUnique({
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

// ---------------------------------------------------------------------------
// List Listings
// ---------------------------------------------------------------------------

export async function listListings(filters?: {
  status?: string;
  sub_city_id?: string;
  listing_tier?: string;
  listing_source?: string;
  cursor?: string;
  pageSize?: number;
}) {
  const actor = await ensureListingActor().catch(() => null);
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized'), total: 0 };

  const cursor = filters?.cursor;
  const pageSize = filters?.pageSize ?? 20;

  try {
    // Scope for subcity_admin: only their sub-city listings
    let subCityScope: string | undefined;
    if (actor.role === 'subcity_admin') {
      const ap = await (prisma as any).subCityAdminProfile.findUnique({ where: { id: actor.id } });
      subCityScope = ap?.assigned_sub_city_id;
    }
    // local_broker: only their own listings
    let brokerScope: string | undefined;
    if (actor.role === 'local_broker') {
      brokerScope = actor.id;
    }

    const where: any = {
      deleted_at: null,
      ...(filters?.status && { status: filters.status as any }),
      ...(filters?.listing_tier && { listing_tier: filters.listing_tier as any }),
      ...(filters?.listing_source && { listing_source: filters.listing_source as any }),
      ...(filters?.sub_city_id && { sub_city_id: filters.sub_city_id }),
      ...(subCityScope && { sub_city_id: subCityScope }),
      ...(brokerScope && { local_broker_id: brokerScope }),
    };

    const [listings, total] = await Promise.all([
      prisma.listing.findMany({
        where,
        ...(cursor && { cursor: { id: cursor }, skip: 1 }),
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
          is_boosted: true,
          is_demoted: true,
          ownership_verification_status: true,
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
  } catch (e: any) {
    return { data: null, error: appError('INTERNAL', 'An unexpected error occurred'), total: 0 };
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
      },
    });

    if (!listing) return { data: null, error: appError('NOT_FOUND', 'Listing not found') };

    return {
      data: {
        ...listing,
        price: listing.price.toString(),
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
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Create (Draft)
// ---------------------------------------------------------------------------

export async function createListing(input: CreateListingInput) {
  try {
    const actor = await ensureListingActor();
    await resolveSubCityConstraint(actor.id, actor.role, input.sub_city_id);

    // Validate price — no floats, string → Decimal
    const priceDecimal = new Prisma.Decimal(input.price);
    if (priceDecimal.lessThanOrEqualTo(0)) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Price must be greater than 0.') };
    }

    // Resolve attribution IDs
    const sourcingAdminId = actor.role === 'subcity_admin' ? actor.id : undefined;
    const localBrokerId = actor.role === 'local_broker' ? actor.id : input.local_broker_id;

    const tier = tierFromSource(input.listing_source);

    const listing = await prisma.$transaction(async (tx) => {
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
          owner_id: actor.id,
          ...(sourcingAdminId && { sourcing_admin_id: sourcingAdminId }),
          ...(localBrokerId && { local_broker_id: localBrokerId }),
          ...(input.lat && { lat: new Prisma.Decimal(input.lat) }),
          ...(input.lng && { lng: new Prisma.Decimal(input.lng) }),
          property_metadata: {
            create: {
              karta_id: input.karta_id,
              woreda: input.woreda,
              bedrooms: input.bedrooms ?? 0,
              bathrooms: input.bathrooms ?? 0,
              area_sqm: input.area_sqm ? new Prisma.Decimal(input.area_sqm) : null,
              floor_count: input.floor_count ?? 0,
              is_furnished: input.is_furnished ?? false,
              has_parking: input.has_parking ?? false,
              has_generator: input.has_generator ?? false,
              has_water_tank: input.has_water_tank ?? false,
              has_elevator: input.has_elevator ?? false,
              has_security_guard: input.has_security_guard ?? false,
              has_balcony_terrace: input.has_balcony_terrace ?? false,
            },
          },
          ...(input.ownership_document_url && {
            ownership_documents: {
              create: { document_url: input.ownership_document_url }
            }
          }),
        },
      });

      await tx.auditLog.create({
        data: {
          action: 'listing_edit',
          entity_type: 'listing',
          entity_id: newListing.id,
          actor_id: actor.id,
          new_value: { title: input.title, status: 'draft' } as any,
          note: 'Listing created as draft',
        },
      });

      return newListing;
    });

    revalidatePath('/dashboard/listings');
    return { data: { id: listing.id }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Update (Draft auto-save)
// ---------------------------------------------------------------------------

export async function updateListing(listingId: string, input: Partial<CreateListingInput>) {
  try {
    const actor = await ensureListingActor();

    const existing = await prisma.listing.findUnique({ where: { id: listingId } });
    if (!existing) return { data: null, error: appError('NOT_FOUND', 'Listing not found') };

    // Ownership: only creator/admin can update
    if (
      existing.owner_id !== actor.id &&
      !['super_admin', 'city_admin'].includes(actor.role)
    ) {
      return { data: null, error: appError('UNAUTHORIZED', 'Not authorized to edit this listing.') };
    }

    // Can only edit drafts (or pending_verification)
    if (!['draft', 'pending_verification'].includes(existing.status)) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Only draft listings can be edited.') };
    }

    const priceDecimal = input.price ? new Prisma.Decimal(input.price) : undefined;

    await prisma.$transaction(async (tx) => {
      await tx.listing.update({
        where: { id: listingId },
        data: {
          ...(input.title && { title: input.title }),
          ...(input.description !== undefined && { description: input.description }),
          ...(priceDecimal && { price: priceDecimal }),
          ...(input.property_type && { property_type: input.property_type as any }),
          ...(input.purpose && { purpose: input.purpose as any }),
          ...(input.sub_city_id && { sub_city_id: input.sub_city_id }),
          // Broker reassignment (admins only — a local_broker owns their own listings).
          ...(actor.role !== 'local_broker' && input.local_broker_id !== undefined && {
            local_broker_id: input.local_broker_id || null,
          }),
          ...(input.lat && { lat: new Prisma.Decimal(input.lat) }),
          ...(input.lng && { lng: new Prisma.Decimal(input.lng) }),
        },
      });

      // Always upsert property_metadata — create if missing, update if present
      await tx.propertyMetadata.upsert({
        where: { id: listingId },
        create: {
          id: listingId,
          karta_id: input.karta_id,
          woreda: input.woreda,
          bedrooms: input.bedrooms ?? 0,
          bathrooms: input.bathrooms ?? 0,
          area_sqm: input.area_sqm ? new Prisma.Decimal(input.area_sqm) : null,
          floor_count: input.floor_count ?? 0,
          is_furnished: input.is_furnished ?? false,
          has_parking: input.has_parking ?? false,
          has_generator: input.has_generator ?? false,
          has_water_tank: input.has_water_tank ?? false,
          has_elevator: input.has_elevator ?? false,
          has_security_guard: input.has_security_guard ?? false,
          has_balcony_terrace: input.has_balcony_terrace ?? false,
        },
        update: {
          ...(input.karta_id !== undefined && { karta_id: input.karta_id }),
          ...(input.woreda !== undefined && { woreda: input.woreda }),
          ...(input.bedrooms !== undefined && { bedrooms: input.bedrooms }),
          ...(input.bathrooms !== undefined && { bathrooms: input.bathrooms }),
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
        },
      });

      if (input.ownership_document_url) {
        const existingDoc = await tx.ownershipVerification.findFirst({ where: { listing_id: listingId } });
        if (!existingDoc) {
          await tx.ownershipVerification.create({
            data: { listing_id: listingId, document_url: input.ownership_document_url }
          });
        } else if (existingDoc.document_url !== input.ownership_document_url) {
          await tx.ownershipVerification.update({
            where: { id: existingDoc.id },
            data: { document_url: input.ownership_document_url }
          });
        }
      }
    });

    revalidatePath(`/dashboard/listings/${listingId}/edit`);
    revalidatePath('/dashboard/listings');
    return { data: { id: listingId }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Submit for Review
// ---------------------------------------------------------------------------

export async function submitListingForReview(listingId: string) {
  try {
    const actor = await ensureListingActor();

    const listing = await prisma.listing.findUnique({
      where: { id: listingId },
      include: { local_broker: true },
    });
    if (!listing) return { data: null, error: appError('NOT_FOUND', 'Listing not found') };

    if (listing.owner_id !== actor.id && !['super_admin', 'city_admin'].includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Not authorized.') };
    }

    if (listing.status !== 'draft') {
      return { data: null, error: appError('VALIDATION_ERROR', 'Only draft listings can be submitted for review.') };
    }

    // Compliance guard
    if (listing.local_broker?.compliance_flag) {
      return {
        data: null,
        error: appError('VALIDATION_ERROR', 'This broker has an active compliance flag. Listing cannot be submitted until the flag is resolved.'),
        complianceBlocked: true,
      };
    }

    let finalStatus = 'pending_verification';
    if (listing.local_broker && ['verified', 'premium'].includes(listing.local_broker.tier)) {
      if (listing.listing_tier === 'tier_2_premium' && listing.ownership_verification_status !== 'verified') {
        // Fallback to queue if missing verification for Tier 2
        finalStatus = 'pending_verification';
      } else {
        finalStatus = 'active';
      }
    }

    await prisma.$transaction(async (tx) => {
      await tx.listing.update({
        where: { id: listingId },
        data: {
          status: finalStatus as any,
          ...(finalStatus === 'active' && {
            is_public: true,
            activated_at: new Date(),
            last_renewed_at: new Date(),
            expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
          })
        },
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: actor.id,
          old_value: { status: 'draft' } as any,
          new_value: { status: finalStatus } as any,
          note: finalStatus === 'active' ? 'Auto-approved due to broker tier/status' : 'Submitted for review by creator',
        },
      });
    });

    revalidatePath('/dashboard/listings');
    revalidatePath(`/dashboard/listings/${listingId}/edit`);
    return { data: { id: listingId }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Phase 8: Approval Workflow & Lifecycle Actions
// ---------------------------------------------------------------------------

export async function approveListing(listingId: string) {
  try {
    const actor = await ensureListingActor();
    if (!['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Not authorized.') };
    }

    // §6.4 — final media-integrity gate. For premium listings, re-confirm the
    // approved ownership document is still physically present in storage before
    // going live. `approveOwnership` checks this at verification time, but the
    // file can be deleted between then and final approval; a live listing whose
    // ownership proof can't be produced is a legal liability. Done before the
    // tx so a fail-closed storage check never holds a DB transaction open.
    const preCheck = await prisma.listing.findUnique({
      where: { id: listingId },
      select: {
        listing_tier: true,
        ownership_documents: {
          where: { status: 'verified' },
          orderBy: { reviewed_at: 'desc' },
          take: 1,
          select: { document_url: true },
        },
      },
    });
    if (preCheck?.listing_tier === 'tier_2_premium') {
      const doc = preCheck.ownership_documents[0];
      if (!doc || !(await storageObjectExists(doc.document_url))) {
        return {
          data: null,
          error: appError(
            'OWNERSHIP_NOT_VERIFIED',
            'Ownership document is missing from storage. Re-verify ownership before approving this listing.'
          ),
        };
      }
    }

    await prisma.$transaction(async (tx) => {
      const existing = await tx.listing.findUnique({
        where: { id: listingId },
        include: {
          owner: true,
          local_broker: { select: { profile: { select: { phone_number: true } } } },
        },
      });
      if (!existing || existing.status !== 'pending_verification') throw new Error('Listing is not pending verification');

      // Broker phone takes precedence; fallback to owner phone
      const submitterPhone =
        existing.local_broker?.profile?.phone_number ?? existing.owner?.phone_number ?? '';

      if (existing.listing_tier === 'tier_2_premium') {
        if (existing.ownership_verification_status !== 'verified') {
          throw new Error('OWNERSHIP_NOT_VERIFIED');
        }
        if (existing.listing_source === 'owner_self_listed' && existing.owner.identity_verification_status !== 'verified') {
          throw new Error('IDENTITY_NOT_VERIFIED');
        }
      }

      await tx.listing.update({
        where: { id: listingId },
        data: {
          status: 'active',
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
          old_value: { status: existing.status } as Prisma.InputJsonValue,
          new_value: { status: 'active' } as Prisma.InputJsonValue,
          note: 'verification_approved',
        },
      });

      if (submitterPhone) {
        await tx.notificationLog.create({
          data: {
            channel: 'in_app',
            status: 'queued',
            recipient: submitterPhone,
            template: 'listing_approved',
            entity_type: 'listing',
            entity_id: listingId,
            payload: {
              listing_title: existing.title,
            } as Prisma.InputJsonValue,
          },
        });
      }
    });

    revalidatePath('/dashboard/listings');
    await revalidatePublicCache([PUBLIC_CACHE_TAGS.listings]); // §5.7 — approval makes it public
    return { data: { id: listingId }, error: null };
  } catch (e: any) {
    // Surface the domain errors thrown inside the transaction with their real codes
    // so the portal can show a meaningful reason instead of a generic failure.
    const msg = e?.message ?? '';
    if (msg === 'OWNERSHIP_NOT_VERIFIED') {
      return err('OWNERSHIP_NOT_VERIFIED', 'Ownership document must be verified before approving this Tier 2 listing.');
    }
    if (msg === 'IDENTITY_NOT_VERIFIED') {
      return err('IDENTITY_NOT_VERIFIED', 'Owner identity must be verified before approving this Tier 2 listing.');
    }
    if (msg === 'Listing is not pending verification') {
      return err('CONFLICT', 'This listing is no longer pending verification.');
    }
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function rejectListing(listingId: string, reason: string) {
  try {
    const actor = await ensureListingActor();
    if (!['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Not authorized.') };
    }

    await prisma.$transaction(async (tx) => {
      const existing = await tx.listing.findUnique({
        where: { id: listingId },
        include: {
          local_broker: { select: { profile: { select: { phone_number: true } } } },
          owner: { select: { phone_number: true } },
        },
      });
      if (!existing || existing.status !== 'pending_verification') throw new Error('Listing is not pending verification');

      // Broker phone takes precedence; fallback to owner phone
      const submitterPhone =
        existing.local_broker?.profile?.phone_number ?? existing.owner?.phone_number ?? '';

      await tx.listing.update({
        where: { id: listingId },
        data: { status: 'draft' },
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

      if (submitterPhone) {
        await tx.notificationLog.create({
          data: {
            channel: 'in_app',
            status: 'queued',
            recipient: submitterPhone,
            template: 'listing_rejected',
            entity_type: 'listing',
            entity_id: listingId,
            payload: {
              listing_title: existing.title,
              reason,
            } as Prisma.InputJsonValue,
          },
        });
      }
    });

    revalidatePath('/dashboard/listings');
    await revalidatePublicCache([PUBLIC_CACHE_TAGS.listings]); // §5.7 — rejection removes it from public
    return { data: { id: listingId }, error: null };
  } catch (e: any) {
    const msg = e?.message ?? '';
    if (msg === 'Listing is not pending verification') {
      return err('CONFLICT', 'This listing is no longer pending verification.');
    }
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function renewListing(listingId: string) {
  try {
    const actor = await ensureListingActor();

    await prisma.$transaction(async (tx) => {
      const existing = await tx.listing.findUnique({ where: { id: listingId } });
      if (!existing || existing.status !== 'active') throw new Error('Only active listings can be renewed');
      if (existing.owner_id !== actor.id && !['super_admin', 'city_admin'].includes(actor.role)) {
        throw new Error('Not authorized to renew this listing');
      }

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

    revalidatePath('/dashboard/listings');
    await revalidatePublicCache([PUBLIC_CACHE_TAGS.listings]); // §5.7 — renewal clears demotion, reorders
    return { data: { id: listingId }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function boostListing(listingId: string) {
  // Resolved before the tx so the cap value is available for the error message.
  let cap = DEFAULT_BOOST_CAP;
  try {
    const actor = await ensureListingActor();
    if (!['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Not authorized.') };
    }

    const config = await prisma.systemConfiguration.findUnique({
      where: { id: 'GLOBAL_SETTINGS' },
      select: { boost_cap_per_subcity: true },
    });
    cap = config?.boost_cap_per_subcity ?? DEFAULT_BOOST_CAP;

    await prisma.$transaction(async (tx) => {
      const existing = await tx.listing.findUnique({
        where: { id: listingId },
        select: { id: true, status: true, is_boosted: true, sub_city_id: true },
      });
      if (!existing || existing.status !== 'active') throw new Error('LISTING_NOT_ACTIVE');
      if (existing.is_boosted) throw new Error('ALREADY_BOOSTED');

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

    revalidatePath('/dashboard/listings');
    await revalidatePublicCache([PUBLIC_CACHE_TAGS.listings, PUBLIC_CACHE_TAGS.featured]); // §5.7 — boost changes Featured
    return { data: { id: listingId }, error: null };
  } catch (e: any) {
    switch (e?.message) {
      case 'LISTING_NOT_ACTIVE':
        return { data: null, error: appError('LISTING_NOT_ACTIVE', 'Only active listings can be boosted.') };
      case 'ALREADY_BOOSTED':
        return { data: null, error: appError('CONFLICT', 'Listing is already boosted.') };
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

export async function closeListing(listingId: string) {
  try {
    const actor = await ensureListingActor();

    await prisma.$transaction(async (tx) => {
      const existing = await tx.listing.findUnique({ where: { id: listingId } });
      if (!existing) throw new Error('Listing not found');
      if (existing.owner_id !== actor.id && !['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
        throw new Error('Not authorized');
      }

      await tx.listing.update({
        where: { id: listingId },
        data: { status: 'closed' },
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: actor.id,
          old_value: { status: existing.status } as any,
          new_value: { status: 'closed' } as any,
          note: 'Listing permanently closed',
        },
      });
    });

    revalidatePath('/dashboard/listings');
    await revalidatePublicCache([PUBLIC_CACHE_TAGS.listings]); // §5.7 — closed leaves public view
    return { data: { id: listingId }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Delete (soft) — the "D" in CRUD.
// ---------------------------------------------------------------------------
//
// Listings are never hard-deleted: transactions, leads, showings and audit rows
// reference them, and `listListings` already scopes on `deleted_at: null`. We
// stamp `deleted_at` so the row leaves every listing view while its history and
// foreign-key relationships stay intact.
export async function deleteListing(listingId: string) {
  try {
    const actor = await ensureListingActor();

    const existing = await prisma.listing.findUnique({
      where: { id: listingId },
      select: { id: true, owner_id: true, status: true, is_public: true, deleted_at: true },
    });
    if (!existing || existing.deleted_at) {
      return { data: null, error: appError('NOT_FOUND', 'Listing not found.') };
    }

    // Ownership: only the creator or a city/super admin can delete.
    if (existing.owner_id !== actor.id && !['super_admin', 'city_admin'].includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Not authorized to delete this listing.') };
    }

    // A live public listing must be closed first, so it isn't yanked out from
    // under seekers with active interest.
    if (existing.status === 'active' || existing.status === 'pending_verification') {
      return {
        data: null,
        error: appError('VALIDATION_ERROR', 'Close or reject this listing before deleting it.'),
      };
    }

    await prisma.$transaction(async (tx) => {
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
          new_value: { deleted_at: new Date().toISOString() } as Prisma.InputJsonValue,
          note: 'Listing soft-deleted',
        },
      });
    });

    revalidatePath('/dashboard/listings');
    if (existing.is_public) {
      await revalidatePublicCache([PUBLIC_CACHE_TAGS.listings]); // §5.7 — removed from public view
    }
    return { data: { id: listingId }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
