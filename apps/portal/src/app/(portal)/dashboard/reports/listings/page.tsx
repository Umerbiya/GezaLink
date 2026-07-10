import { redirect } from 'next/navigation';
import { getMyProfile, getListingsReport } from '@Gezalink/api';
import { ListingsReportView } from '@/components/reports/views';

export const metadata = { title: 'Listings Report | Gezalink Portal' };

export default async function ListingsReportPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_admin'].includes(actor.role)) redirect('/dashboard');

  const res = await getListingsReport();
  return (
    <div className="max-w-7xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <ListingsReportView initialRows={res.data ?? []} initialNextCursor={res.nextCursor} />
    </div>
  );
}
