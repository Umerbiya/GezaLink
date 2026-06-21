import { MetadataRoute } from 'next';
import { getAllActiveListingIds } from '@kiraylink/api/public/listing-detail';

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'https://kiraylink.com';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const listings = await getAllActiveListingIds();

  return [
    { url: BASE_URL, lastModified: new Date(), changeFrequency: 'daily', priority: 1 },
    { url: `${BASE_URL}/listings`, lastModified: new Date(), changeFrequency: 'hourly', priority: 0.9 },
    ...listings.map((l: (typeof listings)[number]) => ({
      url: `${BASE_URL}/en/listings/${l.id}`,
      lastModified: l.updated_at,
      changeFrequency: 'daily' as const,
      priority: l.is_boosted ? 0.9 : 0.7
    }))
  ];
}
