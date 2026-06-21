import { Suspense } from 'react';
import { prisma } from '@kiraylink/database';
import { buildWhere, getPublicSubCities } from '@kiraylink/api/public/search';
import { parseSearchParams } from '@kiraylink/ui-web/web/search-params';
import { MapPageClient } from './MapPageClient';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Interactive Property Map | KirayLink',
  description: 'Explore verified properties across Addis Ababa using our interactive map.',
};

export default async function MapPage(props: {
  searchParams: Promise<Record<string, string | string[]>>;
}) {
  const sp = await props.searchParams;
  
  // Create a URLSearchParams object from the generic parsed Record
  const urlParams = new URLSearchParams();
  Object.entries(sp).forEach(([key, value]) => {
    if (Array.isArray(value)) {
      value.forEach((v) => urlParams.append(key, v));
    } else if (value !== undefined) {
      urlParams.append(key, value);
    }
  });

  const filters = parseSearchParams(urlParams);
  
  // Count listings without coordinates matching current filters
  const baseWhere = buildWhere(filters, true);
  
  const [noCoordsCount, subCities] = await Promise.all([
    prisma.listing.count({
      where: {
        ...baseWhere,
        OR: [
          { lat: null },
          { lng: null }
        ]
      }
    }),
    getPublicSubCities()
  ]);

  return (
    <Suspense fallback={
      <div className="flex h-[calc(100vh-64px)] w-full items-center justify-center bg-slate-50">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-indigo-600 border-t-transparent"></div>
      </div>
    }>
      <MapPageClient initialNoCoordsCount={noCoordsCount} subCities={subCities} />
    </Suspense>
  );
}
