import { listBrokers, getBrokerStats, getMyProfile } from '@Gezalink/api';
import { prisma } from '@Gezalink/database';
import { BrokersTable } from '@/components/brokers/BrokersTable';
import { redirect } from 'next/navigation';

export const metadata = { title: 'Brokers | Gezalink Portal' };

interface PageProps {
  searchParams: {
    search?: string;
    tier?: string;
    sub_city_id?: string;
    status?: string;
    flagged?: string;
    page?: string;
    pageSize?: string;
  };
}

export default async function BrokersPage({ searchParams }: PageProps) {
  const { data: actor } = await getMyProfile();
  if (!actor) redirect('/auth/login');
  if (!['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
    redirect('/dashboard');
  }

  const resolved = await searchParams;

  const [{ data: brokers, error, total }, { data: stats }, subCities] = await Promise.all([
    listBrokers({
      search: resolved.search,
      tier: resolved.tier as any,
      sub_city_id: resolved.sub_city_id,
      status: resolved.status as 'active' | 'inactive' | 'all' | undefined,
      flagged: resolved.flagged === 'true' ? true : undefined,
      page: resolved.page ? parseInt(resolved.page) : 1,
      pageSize: resolved.pageSize ? parseInt(resolved.pageSize) : 20,
    }),
    getBrokerStats(),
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
    return <div className="p-6 text-destructive">Failed to load brokers: {typeof error === 'object' ? JSON.stringify(error) : error}</div>;
  }

  return (
    <div className="max-w-7xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <BrokersTable
        initialBrokers={brokers}
        total={total}
        stats={stats ?? { total: 0, active: 0, inactive: 0, premium: 0, flagged: 0 }}
        subCities={subCities}
        actorRole={actor.role}
      />
    </div>
  );
}
