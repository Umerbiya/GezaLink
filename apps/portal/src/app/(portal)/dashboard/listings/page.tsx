import { listListings, getMyProfile } from '@Gezalink/api';
import { prisma } from '@Gezalink/database';
import { ListingsTable } from '@/components/listings/ListingsTable';

export const metadata = { title: 'Listings | Gezalink Portal' };

interface PageProps {
  searchParams: {
    tier?: string;
    status?: string;
  };
}

export default async function ListingsPage({ searchParams }: PageProps) {
  const resolved = await searchParams;
  
  const [{ data: listings, error, total }, subCities, { data: actor }] = await Promise.all([
    listListings({ 
      pageSize: 200,
      listing_tier: resolved.tier,
      status: resolved.status,
    }),
    (prisma as any).subCity.findMany({
      orderBy: [{ city: { name: 'asc' } }, { name: 'asc' }],
      select: { id: true, name: true, city: { select: { name: true } } },
    }),
    getMyProfile(),
  ]);

  if (error || !listings || !actor) {
    return <div className="p-6 text-destructive">Failed to load listings: {error?.message ?? 'Unknown error'}</div>;
  }

  return (
    <div className="max-w-7xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <ListingsTable initialListings={listings} total={total} subCities={subCities} actorRole={actor.role} />
    </div>
  );
}
