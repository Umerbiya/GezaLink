import 'server-only';
import { prisma } from '@Gezalink/database';
import { Prisma } from '@Gezalink/database';
import type { SearchFilters } from './search';
import { buildWhere } from './search';
import { jitterCoord } from '../geo-obfuscation';

export type LatLng = { lat: number; lng: number };

export type MapPin = {
  id: string;
  lat: number;
  lng: number;
  price: string;
  purpose: string;
  property_type: string;
  listing_tier: string;
  is_boosted: boolean;
  title: string;
  primary_image_url: string | null;
  // When false, `lat`/`lng` are deterministically jittered (never the true pin)
  // and the client must draw a generalized-area circle instead of an exact marker.
  show_map: boolean;
};

export async function getListingsInBounds(
  bounds: { sw: LatLng; ne: LatLng },
  filters: SearchFilters
): Promise<MapPin[]> {
  // Reuse the core filters (we include demoted to show on map if they match filters)
  const baseWhere = buildWhere(filters, true);

  // Add bounding box
  const where: Prisma.ListingWhereInput = {
    ...baseWhere,
    lat: {
      gte: bounds.sw.lat,
      lte: bounds.ne.lat,
    },
    lng: {
      gte: bounds.sw.lng,
      lte: bounds.ne.lng,
    },
  };

  const rows = await prisma.listing.findMany({
    where,
    select: {
      id: true,
      lat: true,
      lng: true,
      price: true,
      purpose: true,
      property_type: true,
      listing_tier: true,
      is_boosted: true,
      title: true,
      show_map: true,
      media: {
        where: { media_type: 'image' }, // cover thumbnail — never a video row
        select: { watermarked_url: true },
        orderBy: { created_at: 'asc' },
        take: 1,
      },
    },
    take: 200,
  });

  return rows.map((row) => {
    const exactLat = Number(row.lat!.toString()); // Parse Decimal safely
    const exactLng = Number(row.lng!.toString());
    // ANTI-LEAKAGE: the true pin only leaves the server when show_map = true.
    // Otherwise emit a deterministically-jittered center (the client draws a
    // generalized-area circle), so the exact coordinate is never derivable.
    const { lat, lng } = row.show_map
      ? { lat: exactLat, lng: exactLng }
      : jitterCoord(row.id, exactLat, exactLng);

    return {
      id: row.id,
      lat,
      lng,
      price: row.price.toString(),
      purpose: row.purpose,
      property_type: row.property_type,
      listing_tier: row.listing_tier,
      is_boosted: row.is_boosted,
      title: row.title,
      primary_image_url: row.media[0]?.watermarked_url ?? null,
      show_map: row.show_map,
    };
  });
}
