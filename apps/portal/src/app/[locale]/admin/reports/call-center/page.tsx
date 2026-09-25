import { redirect } from 'next/navigation';
import { getMyProfile, getCallCenterReport, listCities, type CallCenterReport } from '@Gezalink/api';
import { CallCenterView } from '@/components/reports/CallCenterView';

// Mirrors the shape of reports.ts's own (module-private) empty report — that
// file has 'use server' and cannot export a plain const alongside its
// actions, so this is a second, deliberately-parallel declaration.
const EMPTY_REPORT: CallCenterReport = {
  totals: { received: 0, converted: 0, expired: 0, unreachable: 0 },
  avgTimeToConvertMinutes: null,
  perAgent: [],
  selfScoped: false,
  findMe: { received: 0, matched: 0, closed: 0 },
  callbacks: { scheduled: 0, completed: 0, missed: 0, cancelled: 0 },
  leads: { total: 0, qualified: 0 },
  closureReasons: [],
  advisorHandoffs: [],
  slaSnapshot: [],
};

export const metadata = { title: 'Call Center Performance | Gezalink Portal' };

// Phase 7 (call center) — docs/callcenter/sep_25_implementationplan.md §5
// Phase 7 item 3: agents get their OWN self-scoped numbers here now, never
// the team comparison (getCallCenterReport enforces the self-scoping).
const ROLES = ['super_admin', 'city_admin', 'call_center_agent'];

export default async function CallCenterReportPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !ROLES.includes(actor.role)) redirect('/admin');
  const isSuperAdmin = actor.role === 'super_admin';

  const [{ data }, citiesRes] = await Promise.all([
    getCallCenterReport(),
    isSuperAdmin ? listCities() : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);

  return (
    <div className="max-w-4xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <CallCenterView
        initialData={data ?? EMPTY_REPORT}
        cities={(citiesRes.data ?? []).map((c) => ({ id: c.id, name: c.name }))}
        isSuperAdmin={isSuperAdmin}
      />
    </div>
  );
}
