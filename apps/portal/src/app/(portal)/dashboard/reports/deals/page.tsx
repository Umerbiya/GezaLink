import { redirect } from 'next/navigation';
import { getMyProfile, getDealsReport } from '@Gezalink/api';
import { DealsReportView } from '@/components/reports/views';

export const metadata = { title: 'Deals Report | Gezalink Portal' };

export default async function DealsReportPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_admin'].includes(actor.role)) redirect('/dashboard');

  const res = await getDealsReport();
  return (
    <div className="max-w-7xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <DealsReportView initialRows={res.data ?? []} initialNextCursor={res.nextCursor} />
    </div>
  );
}
