import { getLeaseDetail } from '@Gezalink/api';
import { LeaseDetail } from '@/components/leases/LeaseDetail';
import { notFound } from 'next/navigation';

export const metadata = { title: 'Lease Detail | Gezalink Portal' };

export default async function LeaseDetailPage({ params }: { params: { leaseId: string } }) {
  const resolved = await params;
  const { data: lease, error } = await getLeaseDetail(resolved.leaseId);

  if (error) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-muted-foreground">Failed to load lease detail: {error as any}</p>
      </div>
    );
  }

  if (!lease) {
    notFound();
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <LeaseDetail lease={lease} />
    </div>
  );
}
