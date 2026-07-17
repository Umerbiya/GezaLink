import { redirect } from 'next/navigation';
import { getMyProfile, getBoostRequests, getBoostRequestStats } from '@Gezalink/api';
import { BoostRequestsQueue } from '@/components/listings/BoostRequestsQueue';

export const metadata = {
  title: 'Boost Requests | Gezalink Portal',
};

interface PageProps {
  searchParams: {
    status?: string;
    search?: string;
    page?: string;
    pageSize?: string;
  };
}

export default async function BoostRequestsPage({ searchParams }: PageProps) {
  const resolved = await searchParams;
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
    redirect('/dashboard');
  }

  const [res, statsRes] = await Promise.all([
    getBoostRequests({
      status: resolved.status,
      search: resolved.search,
      page: resolved.page ? parseInt(resolved.page) : 1,
      pageSize: resolved.pageSize ? parseInt(resolved.pageSize) : 20,
    }),
    getBoostRequestStats(),
  ]);

  if (res.error) {
    return <div className="p-6 text-red-400">Failed to load boost requests: {res.error.message}</div>;
  }

  return (
    <div className="max-w-7xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <BoostRequestsQueue
        initialRows={res.data ?? []}
        total={res.total ?? 0}
        stats={statsRes.data ?? { total: 0, pending: 0, confirmed: 0, rejected: 0 }}
        canReview={res.canReview ?? false}
      />
    </div>
  );
}
