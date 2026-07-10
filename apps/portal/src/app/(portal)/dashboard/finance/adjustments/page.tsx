import { redirect } from 'next/navigation';
import { getMyProfile, getAdjustments } from '@Gezalink/api';
import { AdjustmentsView } from '@/components/finance/AdjustmentsView';

export const metadata = { title: 'Adjustments & Reversals | Gezalink Portal' };

export default async function AdjustmentsPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_finance', 'city_admin'].includes(actor.role)) redirect('/dashboard');

  const res = await getAdjustments();
  if (res.error) return <div className="p-6 text-red-400">Failed to load: {res.error.message}</div>;

  return (
    <div className="max-w-6xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <AdjustmentsView
        initialRows={res.data ?? []}
        initialNextCursor={res.nextCursor}
        canRequest={actor.role === 'city_finance'}
        canApprove={actor.role === 'super_admin'}
      />
    </div>
  );
}
