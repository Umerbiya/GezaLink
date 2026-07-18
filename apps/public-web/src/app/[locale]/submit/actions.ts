'use server';

import { z } from 'zod';
import prisma from '@Gezalink/database/client';
import type { MediaUploadSource } from '@Gezalink/database';
import { Prisma } from '@Gezalink/database';
import { mirrorSupabaseObjectToR2 } from '@Gezalink/api/storage/mirror';

import { publicListingSchema, PublicListingPayload } from './schema';

export async function submitPublicListing(payload: PublicListingPayload) {
  const validation = publicListingSchema.safeParse(payload);

  if (!validation.success) {
    return {
      success: false,
      errors: validation.error.flatten().fieldErrors,
    };
  }

  const data = validation.data;

  try {
    const result = await prisma.$transaction(async (tx) => {
      // 1. Upsert Profile
      const owner = await tx.profile.upsert({
        where: { phone_number: data.ownerPhone },
        update: { full_name: data.ownerName, is_owner: true },
        create: {
          id: crypto.randomUUID(),
          phone_number: data.ownerPhone,
          full_name: data.ownerName,
          role: 'tenant',
          is_owner: true, // Owner acts as direct owner when self-listing
        },
      });

      // 2. Resolve sub-city ID (schema field is UUID FK, not name)
      const subCity = await tx.subCity.findFirst({
        where: {
          OR: [
            { id: data.subCity },
            { name: { equals: data.subCity, mode: 'insensitive' } },
          ],
        },
        select: { id: true },
      });
      if (!subCity) throw new Error(`Sub-city not found: ${data.subCity}`);

      // 3. Create Listing
      const listing = await tx.listing.create({
        data: {
          title: data.title,
          description: data.description,
          price: data.price,
          property_type: data.propertyType,
          purpose: data.purpose,
          sub_city_id: subCity.id,
          owner_id: owner.id,
          listing_source: 'owner_self_listed',
        },
      });

      // 3. Create Specific Metadata
      await tx.propertyMetadata.create({
        data: {
          id: listing.id,
          karta_id: data.kartaId,
          woreda: data.woreda,
          bedrooms: data.bedrooms ?? 0,
          bathrooms: data.bathrooms ?? 0,
          floor_count: data.floorCount ?? 0,
          is_furnished: data.isFurnished ?? false,
          has_parking: data.hasParking ?? false,
          has_generator: data.hasGenerator ?? false,
          has_water_tank: data.hasWaterTank ?? false,
          has_elevator: data.hasElevator ?? false,
          has_security_guard: data.hasSecurityGuard ?? false,
          has_balcony_terrace: data.hasBalconyTerrace ?? false,
        },
      });

      // 4. Attach Media — storage_url holds the Supabase Storage object path.
      // watermark_status defaults to `pending` so the watermark pipeline picks it up.
      if (data.mediaUrls.length > 0) {
        const mediaRecords = data.mediaUrls.map((storagePath, idx) => ({
          listing_id: listing.id,
          storage_url: storagePath,
          is_primary: idx === 0,
          upload_source: 'owner_upload' as MediaUploadSource,
          uploaded_by_id: owner.id,
        }));
        await tx.listingMedia.createMany({
          data: mediaRecords,
        });
      }

      // 5. Attach Verification Document (Using OwnershipVerification)
      if (data.documentUrls.length > 0) {
        await tx.ownershipVerification.create({
          data: {
            listing_id: listing.id,
            document_url: data.documentUrls[0],
            status: 'pending',
          },
        });
      }

      return listing.id;
    });

    // Dual-write mirror: the guest client already uploaded photos to Supabase
    // Storage before calling this action. Mirror those keys to R2 so reads can
    // be flipped later without a bulk backfill. Best-effort; the mirror cron
    // sweeps stragglers.
    await Promise.allSettled(data.mediaUrls.map((key) => mirrorSupabaseObjectToR2(key)));

    return {
      success: true,
      listingId: result,
    };
  } catch (error: any) {
    console.error('Submission error:', error);
    return {
      success: false,
      message: error.message || 'An unexpected error occurred during submission.',
    };
  }
}
