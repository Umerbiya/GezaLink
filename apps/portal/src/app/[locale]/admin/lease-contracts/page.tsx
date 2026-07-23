import { getLeaseContracts } from '@Gezalink/api';
import { LeasesTable } from '@/components/leases/LeasesTable';

export const metadata = { title: 'Lease Contracts | Gezalink Portal' };

export default async function LeaseContractsPage({ searchParams }: { searchParams: { status?: string } }) {
  const resolved = await searchParams;
  const { data: leases, error } = await getLeaseContracts({ status: resolved.status });

  if (error || !leases) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-muted-foreground">Failed to load leases: {error as any}</p>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <LeasesTable leases={leases} />
    </div>
  );
}
