'use server';

import { z } from 'zod';
import prisma from '@kiraylink/database/client';
import type { MediaUploadSource } from '@kiraylink/database';
import { Prisma } from '@kiraylink/database';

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
        update: { full_name: data.ownerName },
        create: {
          id: crypto.randomUUID(),
          phone_number: data.ownerPhone,
          full_name: data.ownerName,
          role: 'direct_owner', // Owner acts as direct owner when self-listing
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
          property_type: 'house',       // Default; form will pass this in Phase 5
          purpose: 'sale',              // Default; form will pass this in Phase 5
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
          floor_count: data.floorCount || 0,
          is_furnished: data.isFurnished || false,
          // Assuming default unmapped specifics as per prompt requirements
        },
      });

      // 4. Attach Media
      if (data.mediaUrls.length > 0) {
        const mediaRecords = data.mediaUrls.map((url, idx) => ({
          listing_id: listing.id,
          storage_url: url,
          is_primary: idx === 0,
          upload_source: 'owner_upload' as MediaUploadSource,
          uploaded_by_id: owner.id,
          created_at: new Date(),
          updated_at: new Date(),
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

// ============================================================================
// MOCK PRESIGNED URL GENERATION FOR MEDIA UPLOAD
// ============================================================================

export async function generatePresignedUrl(filename: string, contentType: string) {
  // In production, this would use @aws-sdk/client-s3 to generate a PutObject command
  // For now, we mock the pre-signed URL response to simulate direct-to-S3 uploads
  const mockKey = `uploads/${crypto.randomUUID()}-${filename.replace(/\s+/g, '-')}`;
  
  // Return a mock URL that the client will "upload" to
  return {
    success: true,
    uploadUrl: `https://mock-s3-bucket.kiraylink.com/${mockKey}?signature=mock`,
    publicUrl: `https://cdn.kiraylink.com/${mockKey}`,
  };
}
