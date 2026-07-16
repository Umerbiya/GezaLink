import { listBrokerApplications, getMyProfile } from '@Gezalink/api';
import { prisma } from '@Gezalink/database';
import { BrokerRequestsTable } from '@/components/brokers/BrokerRequestsTable';
import { redirect } from 'next/navigation';

export const metadata = { title: 'Broker Requests | Gezalink Portal' };

interface PageProps {
  searchParams: {
    status?: string;
    sub_city_id?: string;
    page?: string;
  };
}

export default async function BrokerRequestsPage({ searchParams }: PageProps) {
  const { data: actor } = await getMyProfile();
  if (!actor) redirect('/auth/login');
  if (!['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
    redirect('/dashboard');
  }

  const resolved = await searchParams;
  const page = resolved.page ? parseInt(resolved.page) : 1;
  const pageSize = 20;

  // City/Super Admins get a sub-city filter; SubCity Admins are auto-scoped.
  const subCities = (actor.role === 'super_admin' || actor.role === 'city_admin')
    ? await prisma.subCity.findMany({
        ...(actor.role === 'city_admin' && {
          where: { city_id: (await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } }))?.assigned_city_id },
        }),
        orderBy: [{ city: { name: 'asc' } }, { name: 'asc' }],
        select: { id: true, name: true, city: { select: { name: true } } },
      })
    : [];

  const { data: applications, error, total } = await listBrokerApplications({
    status: resolved.status ?? 'pending',
    sub_city_id: resolved.sub_city_id,
    page,
    pageSize,
  });

  if (error || !applications) {
    return (
      <div className="p-6 text-red-500 text-sm">
        Failed to load broker applications: {typeof error === 'object' ? JSON.stringify(error) : error}
      </div>
    );
  }

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
      <BrokerRequestsTable
        applications={applications}
        total={total}
        page={page}
        pageSize={pageSize}
        actorRole={actor.role}
        subCities={subCities}
      />
    </div>
  );
}
