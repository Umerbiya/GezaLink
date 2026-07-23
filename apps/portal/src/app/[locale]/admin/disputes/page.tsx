import { getDisputes } from '@Gezalink/api';
import { DisputesTable } from '@/components/disputes/DisputesTable';

export const metadata = { title: 'Dispute Management | Gezalink Portal' };

export default async function DisputesPage({ searchParams }: { searchParams: { status?: string } }) {
  const resolved = await searchParams;
  const { data: disputes, error } = await getDisputes({ status: resolved.status });

  if (error || !disputes) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-muted-foreground">Failed to load disputes: {error as any}</p>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <DisputesTable disputes={disputes} />
    </div>
  );
}
