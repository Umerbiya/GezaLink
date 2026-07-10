import { getDisputeDetail } from '@Gezalink/api';
import { DisputeDetail } from '@/components/disputes/DisputeDetail';
import { notFound } from 'next/navigation';

export const metadata = { title: 'Resolve Dispute | Gezalink Portal' };

export default async function DisputeDetailPage({ params }: { params: { disputeId: string } }) {
  const resolved = await params;
  const { data: dispute, error } = await getDisputeDetail(resolved.disputeId);

  if (error) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-muted-foreground">Failed to load dispute detail: {error as any}</p>
      </div>
    );
  }

  if (!dispute) {
    notFound();
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <DisputeDetail dispute={dispute} />
    </div>
  );
}
