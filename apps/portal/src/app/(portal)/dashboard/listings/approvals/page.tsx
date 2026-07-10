import { listListings, getMyProfile } from '@Gezalink/api';
import { redirect } from 'next/navigation';
import { ApprovalQueuePanel } from '@/components/listings/ApprovalQueuePanel';
import { ClipboardCheck } from 'lucide-react';

export const metadata = { title: 'Listing Approvals | Gezalink Portal' };

export default async function ListingApprovalsPage() {
  const { data: actor } = await getMyProfile();

  if (!actor || !['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
    redirect('/dashboard');
  }

  const { data: listings } = await listListings({ status: 'pending_verification' });

  const pendingListings = listings ?? [];

  return (
    <div className="max-w-7xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      {/* Page header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <ClipboardCheck className="h-6 w-6 text-indigo-400" />
            Listing Approval Queue
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Review and approve or reject listings submitted for verification in your subcity.
          </p>
        </div>
        <div className="text-right shrink-0">
          <div className="text-2xl font-bold text-indigo-400">{pendingListings.length}</div>
          <div className="text-xs text-muted-foreground">
            {pendingListings.length === 1 ? 'listing awaiting approval' : 'listings awaiting approval'}
          </div>
        </div>
      </div>

      <ApprovalQueuePanel listings={pendingListings as any} />
    </div>
  );
}
