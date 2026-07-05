import { listListings, getMyProfile } from '@Gezalink/api';
import { prisma } from '@Gezalink/database';
import { ListingsTable } from '@/components/listings/ListingsTable';

export const metadata = { title: 'Listings | Gezalink Portal' };

interface PageProps {
  searchParams: {
    status?: string;
    sub_city_id?: string;
    listing_tier?: string;
    listing_source?: string;
    page?: string;
    tier?: string;
    cursor?: string;
  };
}

export default async function ListingsPage({ searchParams }: PageProps) {
  const resolved = await searchParams;

  const [{ data: listings, error, total }, subCities, { data: actor }] = await Promise.all([
    listListings({
      status: resolved.status,
      sub_city_id: resolved.sub_city_id,
      listing_tier: resolved.tier,
      cursor: resolved.cursor,
    }),
    (prisma as any).subCity.findMany({
      orderBy: [{ city: { name: 'asc' } }, { name: 'asc' }],
      select: { id: true, name: true, city: { select: { name: true } } },
    }),
    getMyProfile(),
  ]);

  if (error || !listings || !actor) {
    return <div className="p-6 text-red-400">Failed to load listings: {error?.message ?? 'Unknown error'}</div>;
  }

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
      <ListingsTable initialListings={listings} total={total} subCities={subCities} actorRole={actor.role} />
    </div>
  );
}
