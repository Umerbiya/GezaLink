import type { MetadataRoute } from 'next';
import { getAllActiveListingIds } from '@Gezalink/api/public/listing-detail';
import { routing } from '@/i18n/routing';

const BASE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://gezalink.et';

type Entry = MetadataRoute.Sitemap[number];

/** One entry per path, with hreflang alternates for every locale. */
function localized(
  path: string,
  opts?: { lastModified?: Date | string; changeFrequency?: Entry['changeFrequency']; priority?: number },
): Entry {
  const languages: Record<string, string> = {};
  for (const locale of routing.locales) languages[locale] = `${BASE}/${locale}${path}`;
  return {
    url: `${BASE}/${routing.defaultLocale}${path}`,
    lastModified: opts?.lastModified ?? new Date(),
    changeFrequency: opts?.changeFrequency,
    priority: opts?.priority,
    alternates: { languages },
  };
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticPaths: Array<[string, number]> = [
    ['', 1],
    ['/listings', 0.9],
    ['/map', 0.7],
    ['/pricing', 0.6],
    ['/agencies', 0.6],
    ['/help', 0.5],
    ['/help/posting', 0.4],
    ['/help/payments', 0.4],
    ['/help/safety', 0.4],
    ['/help/badges', 0.4],
    ['/company/about', 0.5],
    ['/company/contact', 0.5],
    ['/company/faq', 0.5],
    ['/company/terms', 0.3],
    ['/company/privacy', 0.3],
  ];
  const staticEntries = staticPaths.map(([path, priority]) =>
    localized(path, { changeFrequency: path === '' ? 'daily' : 'weekly', priority }),
  );

  let listingEntries: MetadataRoute.Sitemap = [];
  try {
    const ids = await getAllActiveListingIds();
    listingEntries = ids.map((l) =>
      localized(`/listings/${l.id}`, {
        lastModified: l.updated_at,
        changeFrequency: 'weekly',
        priority: 0.6,
      }),
    );
  } catch {
    // DB unavailable at build — ship the static entries; listings appear on next revalidate.
  }

  return [...staticEntries, ...listingEntries];
}
