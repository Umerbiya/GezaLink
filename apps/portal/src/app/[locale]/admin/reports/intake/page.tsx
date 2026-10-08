import { redirect } from 'next/navigation';
import { getMyProfile, listCities } from '@Gezalink/api';
import { getIntakeReport } from '@Gezalink/api/actions/oversight';
import type { IntakeReport } from '@Gezalink/api/domain/requirement-reports';
import { IntakeReportView } from '@/components/reports/IntakeReportView';

export const metadata = { title: 'Intake Performance | Gezalink Portal' };

const EMPTY: IntakeReport = {
  totals: { received: 0, handled: 0, systemClosed: 0, open: 0, linked: 0, unreachable: 0, spam: 0, unreachableRate: 0 },
  avgHandleMinutes: null,
  requirements: { created: 0, qualified: 0, qualificationRate: 0 },
  perAgent: [],
  selfScoped: false,
  backlog: null,
};

// Management sees the team; an intake agent sees only their own numbers — the
// domain function enforces the self-scoping, this list is only the coarse door.
const ROLES = ['super_admin', 'city_admin', 'intake_agent'];

export default async function IntakeReportPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !ROLES.includes(actor.role)) redirect('/admin');
  const isSuperAdmin = actor.role === 'super_admin';

  const [res, citiesRes] = await Promise.all([
    getIntakeReport(),
    isSuperAdmin ? listCities() : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);

  return (
    <div className="mx-auto max-w-5xl py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <IntakeReportView
        initialData={res.data ?? EMPTY}
        cities={(citiesRes.data ?? []).map((c) => ({ id: c.id, name: c.name }))}
        isSuperAdmin={isSuperAdmin}
      />
    </div>
  );
}
