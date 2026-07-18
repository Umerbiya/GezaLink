'use server';
import { prisma } from '@Gezalink/database';
import { resolveMediaUrl } from '@Gezalink/api/media-url';

export async function getSavedListings(ids: string[]) {
  if (!ids || ids.length === 0) return [];

  const listings = await prisma.listing.findMany({
    where: {
      id: { in: ids },
      status: 'active',
      is_public: true,
      deleted_at: null,
    },
    select: {
      id: true,
      title: true,
      price: true,
      property_type: true,
      purpose: true,
      listing_tier: true,
      is_boosted: true,
      sub_city: { select: { name: true } },
      media: {
        select: { watermarked_url: true },
        orderBy: { created_at: 'asc' },
        take: 1,
      },
      property_metadata: {
        select: {
          bedrooms: true,
          bathrooms: true,
          area_sqm: true,
        }
      }
    }
  });

  return listings.map((row: any) => ({
    id: row.id,
    title: row.title,
    price: row.price.toString(),
    property_type: row.property_type,
    purpose: row.purpose,
    listing_tier: row.listing_tier,
    is_boosted: row.is_boosted,
    sub_city_name: row.sub_city.name,
    primary_image_url: resolveMediaUrl(row.media[0]?.watermarked_url),
    bedrooms: row.property_metadata?.bedrooms ?? 0,
    bathrooms: row.property_metadata?.bathrooms ?? 0,
    area_sqm: row.property_metadata?.area_sqm?.toString() ?? null,
  }));
}
