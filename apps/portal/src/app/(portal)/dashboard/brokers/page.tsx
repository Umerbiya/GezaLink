import { listBrokers, getMyProfile } from '@Gezalink/api';
import { prisma } from '@Gezalink/database';
import { BrokersTable } from '@/components/brokers/BrokersTable';
import { redirect } from 'next/navigation';

export const metadata = { title: 'Brokers | Gezalink Portal' };

interface PageProps {
  searchParams: {
    search?: string;
    tier?: string;
    sub_city_id?: string;
    page?: string;
  };
}

export default async function BrokersPage({ searchParams }: PageProps) {
  const { data: actor } = await getMyProfile();
  if (!actor) redirect('/auth/login');
  if (!['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
    redirect('/dashboard');
  }

  const resolved = await searchParams;

  const [{ data: brokers, error, total }, subCities] = await Promise.all([
    listBrokers({
      search: resolved.search,
      tier: resolved.tier as any,
      sub_city_id: resolved.sub_city_id,
      page: resolved.page ? parseInt(resolved.page) : 1,
    }),
    (actor.role === 'super_admin' || actor.role === 'city_admin')
      ? prisma.subCity.findMany({
        ...(actor.role === 'city_admin' && {
          where: { city_id: (await (prisma as any).cityAdminProfile.findUnique({ where: { id: actor.id } }))?.assigned_city_id }
        }),
        orderBy: [{ city: { name: 'asc' } }, { name: 'asc' }],
        select: { id: true, name: true, city: { select: { name: true } } },
      })
      : Promise.resolve([]),
  ]);

  if (error || !brokers) {
    return <div className="p-6 text-red-400">Failed to load brokers: {typeof error === 'object' ? JSON.stringify(error) : error}</div>;
  }

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
      <BrokersTable initialBrokers={brokers} total={total} subCities={subCities} actorRole={actor.role} />
    </div>
  );
}
