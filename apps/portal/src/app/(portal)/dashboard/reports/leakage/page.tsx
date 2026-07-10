import { redirect } from 'next/navigation';
import { getMyProfile, getLeakageReport } from '@Gezalink/api';
import { LeakageReportView } from '@/components/reports/views';

export const metadata = { title: 'Leakage Indicators | Gezalink Portal' };

export default async function LeakageReportPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_admin'].includes(actor.role)) redirect('/dashboard');

  const res = await getLeakageReport();
  return (
    <div className="max-w-7xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <LeakageReportView initialRows={res.data ?? []} initialNextCursor={res.nextCursor} />
    </div>
  );
}
