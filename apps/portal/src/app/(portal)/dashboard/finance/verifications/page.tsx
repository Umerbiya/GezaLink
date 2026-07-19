import { redirect } from 'next/navigation';
import { getMyProfile, getPendingVerifications, getVerificationStats, type VerificationAgingBucket } from '@Gezalink/api';
import { VerificationsTable } from '@/components/finance/VerificationsTable';

export const metadata = { title: 'Financial Verification | Gezalink Portal' };

interface PageProps {
  searchParams: Promise<{
    search?: string;
    aging?: string;
    page?: string;
    pageSize?: string;
  }>;
}

export default async function VerificationsPage({ searchParams }: PageProps) {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_finance', 'city_admin'].includes(actor.role)) redirect('/dashboard');

  const resolved = await searchParams;
  const aging = ['fresh', 'watching', 'overdue'].includes(resolved.aging ?? '') ? (resolved.aging as VerificationAgingBucket) : undefined;

  const [{ data: rows, total, error }, { data: stats }] = await Promise.all([
    getPendingVerifications({
      search: resolved.search,
      aging,
      page: resolved.page ? parseInt(resolved.page) : 1,
      pageSize: resolved.pageSize ? parseInt(resolved.pageSize) : 20,
    }),
    getVerificationStats(),
  ]);

  if (error || !rows) return <div className="p-6 text-destructive">Failed to load: {error?.message}</div>;

  return (
    <div className="max-w-7xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <VerificationsTable
        initialRows={rows}
        total={total}
        stats={stats ?? { total: 0, fresh: 0, watching: 0, overdue: 0 }}
        canVerify={actor.role === 'city_finance'}
      />
    </div>
  );
}
