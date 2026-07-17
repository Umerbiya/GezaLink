import { redirect } from 'next/navigation';
import { getMyProfile, getBoostRequests } from '@Gezalink/api';
import { BoostRequestsQueue } from '@/components/listings/BoostRequestsQueue';

export const metadata = {
  title: 'Boost Requests | Gezalink Portal',
};

interface PageProps {
  searchParams: {
    status?: string;
  };
}

export default async function BoostRequestsPage({ searchParams }: PageProps) {
  const resolved = await searchParams;
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
    redirect('/dashboard');
  }

  const status = resolved.status ?? '';
  const res = await getBoostRequests(status ? { status } : undefined);

  if (res.error) {
    return <div className="p-6 text-red-400">Failed to load boost requests: {res.error.message}</div>;
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <BoostRequestsQueue rows={res.data ?? []} canReview={res.canReview ?? false} activeStatus={status} />
    </div>
  );
}
