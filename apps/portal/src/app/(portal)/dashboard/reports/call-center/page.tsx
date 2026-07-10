import { redirect } from 'next/navigation';
import { getMyProfile, getCallCenterReport, listCities } from '@Gezalink/api';
import { CallCenterView } from '@/components/reports/CallCenterView';

export const metadata = { title: 'Call Center Performance | Gezalink Portal' };

export default async function CallCenterReportPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_admin'].includes(actor.role)) redirect('/dashboard');
  const isSuperAdmin = actor.role === 'super_admin';

  const [{ data }, citiesRes] = await Promise.all([
    getCallCenterReport(),
    isSuperAdmin ? listCities() : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);

  const empty = { totals: { received: 0, converted: 0, expired: 0 }, avgTimeToConvertMinutes: null, perAgent: [] };

  return (
    <div className="max-w-4xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <CallCenterView
        initialData={data ?? empty}
        cities={(citiesRes.data ?? []).map((c) => ({ id: c.id, name: c.name }))}
        isSuperAdmin={isSuperAdmin}
      />
    </div>
  );
}
