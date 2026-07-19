import { redirect } from 'next/navigation';
import { getMyProfile, getAdjustments, getAdjustmentStats } from '@Gezalink/api';
import { AdjustmentsTable } from '@/components/finance/AdjustmentsTable';

export const metadata = { title: 'Adjustments & Reversals | Gezalink Portal' };

interface PageProps {
  searchParams: Promise<{
    search?: string;
    status?: string;
    kind?: string;
    page?: string;
    pageSize?: string;
  }>;
}

export default async function AdjustmentsPage({ searchParams }: PageProps) {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_finance', 'city_admin'].includes(actor.role)) redirect('/dashboard');

  const resolved = await searchParams;

  const [{ data: rows, total, error }, { data: stats }] = await Promise.all([
    getAdjustments({
      search: resolved.search,
      status: resolved.status,
      kind: resolved.kind,
      page: resolved.page ? parseInt(resolved.page) : 1,
      pageSize: resolved.pageSize ? parseInt(resolved.pageSize) : 20,
    }),
    getAdjustmentStats(),
  ]);

  if (error || !rows) return <div className="p-6 text-destructive">Failed to load: {error?.message}</div>;

  return (
    <div className="max-w-7xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <AdjustmentsTable
        initialRows={rows}
        total={total}
        stats={stats ?? { total: 0, pending: 0, approved: 0, rejected: 0 }}
        canRequest={actor.role === 'city_finance'}
        canApprove={actor.role === 'super_admin'}
      />
    </div>
  );
}
