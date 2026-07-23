import { listListings, getListingStats, getMyProfile } from '@Gezalink/api';
import { prisma } from '@Gezalink/database';
import { ListingsTable } from '@/components/listings/ListingsTable';

export const metadata = { title: 'Listings | Gezalink Portal' };

interface PageProps {
  searchParams: {
    search?: string;
    tier?: string;
    status?: string;
    sub_city_id?: string;
    expiring?: string;
    page?: string;
    pageSize?: string;
  };
}

export default async function ListingsPage({ searchParams }: PageProps) {
  const resolved = await searchParams;

  const [{ data: listings, error, total }, { data: stats }, subCities, { data: actor }] = await Promise.all([
    listListings({
      search: resolved.search,
      listing_tier: resolved.tier,
      status: resolved.status,
      sub_city_id: resolved.sub_city_id,
      expiringSoon: resolved.expiring === 'true',
      page: resolved.page ? parseInt(resolved.page) : 1,
      pageSize: resolved.pageSize ? parseInt(resolved.pageSize) : 20,
    }),
    getListingStats(),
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
      <ListingsTable
        initialListings={listings}
        total={total}
        stats={stats ?? { total: 0, active: 0, pendingVerification: 0, expiringSoon: 0 }}
        subCities={subCities}
        actorRole={actor.role}
      />
    </div>
  );
}
