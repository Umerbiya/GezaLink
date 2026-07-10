import { redirect } from 'next/navigation';
import { getMyProfile, getLeadsFunnelReport, listCities } from '@Gezalink/api';
import { LeadsFunnelView } from '@/components/reports/LeadsFunnelView';

export const metadata = { title: 'Leads Funnel | Gezalink Portal' };

export default async function LeadsFunnelPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_admin'].includes(actor.role)) redirect('/dashboard');
  const isSuperAdmin = actor.role === 'super_admin';

  const [{ data }, citiesRes] = await Promise.all([
    getLeadsFunnelReport(),
    isSuperAdmin ? listCities() : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);

  return (
    <div className="max-w-4xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <LeadsFunnelView
        initialData={data ?? []}
        cities={(citiesRes.data ?? []).map((c) => ({ id: c.id, name: c.name }))}
        isSuperAdmin={isSuperAdmin}
      />
    </div>
  );
}
