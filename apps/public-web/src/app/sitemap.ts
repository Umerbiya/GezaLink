import { MetadataRoute } from 'next';
import { getAllActiveListingIds } from '@Gezalink/api/public/listing-detail';

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'https://Gezalink.com';

// Regenerate the sitemap hourly (ISR) rather than freezing it at build time,
// so newly-published listings appear without a redeploy.
export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base: MetadataRoute.Sitemap = [
    { url: BASE_URL, lastModified: new Date(), changeFrequency: 'daily', priority: 1 },
    { url: `${BASE_URL}/listings`, lastModified: new Date(), changeFrequency: 'hourly', priority: 0.9 },
  ];

  // The listing set comes from the DB. If it's unreachable (e.g. during a CI
  // build with no database), serve the static base sitemap instead of failing
  // the whole build — ISR will backfill the listing URLs once the DB is reachable.
  try {
    const listings = await getAllActiveListingIds();
    return [
      ...base,
      ...listings.map((l: (typeof listings)[number]) => ({
        url: `${BASE_URL}/en/listings/${l.id}`,
        lastModified: l.updated_at,
        changeFrequency: 'daily' as const,
        priority: l.is_boosted ? 0.9 : 0.7,
      })),
    ];
  } catch (err) {
    console.error('[sitemap] failed to load listings; serving base sitemap:', err);
    return base;
  }
}
