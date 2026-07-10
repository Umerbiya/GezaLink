import { getPayouts, getMyProfile } from '@Gezalink/api';
import { PayoutsTable } from '@/components/finance/PayoutsTable';

export const metadata = { title: 'Payout Management | Gezalink Portal' };

export default async function PayoutsPage({ searchParams }: { searchParams: { status?: string } }) {
  const resolved = await searchParams;
  const { data: actor } = await getMyProfile();
  const { data: payouts, error } = await getPayouts({ status: resolved.status });

  if (error || !payouts || !actor) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-muted-foreground">Failed to load payouts: {error as any}</p>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <PayoutsTable payouts={payouts} myId={actor.id} />
    </div>
  );
}
