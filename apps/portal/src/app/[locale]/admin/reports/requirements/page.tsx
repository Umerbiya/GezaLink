import { redirect } from 'next/navigation';
import { getMyProfile, listCities } from '@Gezalink/api';
import { getRequirementsFunnelReport } from '@Gezalink/api/actions/oversight';
import type { RequirementFunnel } from '@Gezalink/api/domain/requirement-reports';
import { RequirementsFunnelView } from '@/components/reports/RequirementsFunnelView';

export const metadata = { title: 'Requirements Funnel | Gezalink Portal' };

const EMPTY: RequirementFunnel = { steps: [], exits: [], stillOpen: 0 };

export default async function RequirementsFunnelPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_admin'].includes(actor.role)) redirect('/admin');
  const isSuperAdmin = actor.role === 'super_admin';

  const [res, citiesRes] = await Promise.all([
    getRequirementsFunnelReport(),
    isSuperAdmin ? listCities() : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);

  return (
    <div className="mx-auto max-w-4xl py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <RequirementsFunnelView
        initialData={res.data ?? EMPTY}
        cities={(citiesRes.data ?? []).map((c) => ({ id: c.id, name: c.name }))}
        isSuperAdmin={isSuperAdmin}
      />
    </div>
  );
}
