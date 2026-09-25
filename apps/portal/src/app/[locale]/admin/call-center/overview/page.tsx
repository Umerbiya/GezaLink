import { redirect } from 'next/navigation';
import {
  getMyProfile, getCallCenterWorkstation, getCallCenterSlaMatrix,
  getMyActiveIntake, getCallCenterRecentActivity,
} from '@Gezalink/api';
import { CallCenterHub } from '@/components/call-center/CallCenterHub';
import { CallCenterOverview } from '@/components/call-center/CallCenterOverview';

export const metadata = { title: 'Call Center Dashboard | Gezalink Portal' };

/**
 * Phase 5 — docs/callcenter/sep_25_implementationplan.md §5 Phase 5 / §4's
 * corrected IA. No ROUTE_RULES entry needed (§8.2 0.6): this path already
 * matches the generic `/admin/call-center` prefix rule, same roles as every
 * other hub page.
 */
export default async function CallCenterOverviewPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'call_center_agent'].includes(actor.role)) redirect('/admin');

  const [hubRes, matrixRes, intakeRes, activityRes] = await Promise.all([
    getCallCenterWorkstation(),
    getCallCenterSlaMatrix(),
    getMyActiveIntake(),
    getCallCenterRecentActivity(),
  ]);

  if (hubRes.error || !hubRes.data) {
    return <div className="p-6 text-destructive">Failed to load the dashboard: {hubRes.error?.message}</div>;
  }

  return (
    <div className="max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2 space-y-6">
      <CallCenterHub summary={hubRes.data} role={actor.role} />
      <CallCenterOverview
        workstation={hubRes.data}
        matrix={matrixRes.data ?? []}
        myIntake={intakeRes.data ?? []}
        recentActivity={activityRes.data ?? []}
      />
    </div>
  );
}
