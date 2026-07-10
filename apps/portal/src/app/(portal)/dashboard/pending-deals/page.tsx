import { getMyProfile, getTransactions } from '@Gezalink/api';
import { redirect } from 'next/navigation';
import { PendingDealsPanel } from '@/components/finance/PendingDealsPanel';
import { AwaitingPayoutsPanel } from '@/components/finance/AwaitingPayoutsPanel';
import { Banknote } from 'lucide-react';

export const metadata = { title: 'Pending Deals | Gezalink Portal' };

export default async function PendingDealsPage() {
  const { data: actor } = await getMyProfile();

  // RBAC: City Admin only
  if (!actor || actor.role !== 'city_admin') {
    redirect('/dashboard');
  }

  // Fetch all transactions in this admin's jurisdiction
  const { data: transactions } = await getTransactions();

  // Filter to deals with at least one pending payout — these are the "awaiting approval" deals
  const pendingDeals = (transactions ?? []).filter((t: any) =>
    t.payout_requests?.some((p: any) => p.status === 'pending')
  );

  // Flatten and filter to find all 'approved' payout requests across all deals
  const approvedPayouts = (transactions ?? [])
    .flatMap((t: any) => t.payout_requests?.map((p: any) => ({ ...p, transaction: t })) ?? [])
    .filter((p: any) => p.status === 'approved');

  return (
    <div className="max-w-7xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <Banknote className="h-6 w-6 text-indigo-400" />
            Financial Clearinghouse
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Confirm bank receipts and approve commission payouts for closed deals in your city.
          </p>
        </div>
        <div className="text-right">
          <div className="text-2xl font-bold text-indigo-400">{pendingDeals.length}</div>
          <div className="text-xs text-muted-foreground">Awaiting approval</div>
        </div>
      </div>

      <PendingDealsPanel deals={pendingDeals as any} />
      <AwaitingPayoutsPanel payouts={approvedPayouts as any} />
    </div>
  );
}
