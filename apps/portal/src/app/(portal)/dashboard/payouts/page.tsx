import { redirect } from 'next/navigation';
import { getPayouts, getPayoutStats, getMyProfile } from '@Gezalink/api';
import { PayoutsTable } from '@/components/finance/PayoutsTable';

export const metadata = { title: 'Payout Management | Gezalink Portal' };

interface PageProps {
  searchParams: Promise<{
    search?: string;
    status?: string;
    payoutType?: string;
    page?: string;
    pageSize?: string;
  }>;
}

export default async function PayoutsPage({ searchParams }: PageProps) {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_finance'].includes(actor.role)) redirect('/dashboard');

  const resolved = await searchParams;

  const [{ data: payouts, total, error }, { data: stats }] = await Promise.all([
    getPayouts({
      search: resolved.search,
      status: resolved.status,
      payoutType: resolved.payoutType,
      page: resolved.page ? parseInt(resolved.page) : 1,
      pageSize: resolved.pageSize ? parseInt(resolved.pageSize) : 20,
    }),
    getPayoutStats(),
  ]);

  if (error || !payouts) return <div className="p-6 text-destructive">Failed to load payouts: {error?.message}</div>;

  return (
    <div className="max-w-7xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <PayoutsTable
        initialPayouts={payouts}
        total={total}
        stats={stats ?? { total: 0, pending: 0, approved: 0, settled: 0, rejected: 0 }}
        myId={actor.id}
      />
    </div>
  );
}
