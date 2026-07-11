import { redirect } from 'next/navigation';
import { getMyProfile, getCommissionQueue } from '@Gezalink/api';
import { CommissionSettlement } from '@/components/finance/CommissionSettlement';

export const metadata = { title: 'Commission Settlement | Gezalink Portal' };

export default async function CommissionsPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_finance', 'city_admin'].includes(actor.role)) redirect('/dashboard');

  const res = await getCommissionQueue();

  // city_admin without a city assignment has no commissions to oversee.
  // Redirect them to the dashboard instead of showing a confusing error.
  if (res.error?.code === 'NO_CITY_ASSIGNMENT') redirect('/dashboard');

  if (res.error) return <div className="p-6 text-red-400">Failed to load: {res.error.message}</div>;

  return (
    <div className="max-w-6xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <CommissionSettlement initialRows={res.data ?? []} initialNextCursor={res.nextCursor} canSettle={actor.role === 'city_finance'} />
    </div>
  );
}
