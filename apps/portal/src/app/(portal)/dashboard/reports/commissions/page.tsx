import { redirect } from 'next/navigation';
import { getMyProfile, getCommissionsReport } from '@Gezalink/api';
import { CommissionsReportView } from '@/components/reports/views';

export const metadata = { title: 'Commissions Report | Gezalink Portal' };

export default async function CommissionsReportPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_admin'].includes(actor.role)) redirect('/dashboard');

  const res = await getCommissionsReport();
  return (
    <div className="max-w-7xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <CommissionsReportView initialRows={res.data ?? []} initialNextCursor={res.nextCursor} />
    </div>
  );
}
