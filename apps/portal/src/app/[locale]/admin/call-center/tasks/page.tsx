import { redirect } from 'next/navigation';
import { getMyProfile, getMyCallCenterTasks, getCallCenterWorkstation } from '@Gezalink/api';
import { CallCenterHub } from '@/components/call-center/CallCenterHub';
import { MyTasksPanel } from '@/components/call-center/MyTasksPanel';

export const metadata = { title: 'My Tasks | Gezalink Portal' };

/**
 * My Tasks (Phase 6 — docs/callcenter/sep_25_implementationplan.md §5 Phase 6,
 * scope item 2). Mirrors HUB_ROLES in call-center-hub.ts and ROLES in
 * call-center-tasks.ts — advisors deliberately excluded (§8.2 0.6: "an advisor
 * worklist belongs on the advisor surface, not inside call-center hub chrome
 * they cannot render").
 */
const ROLES = ['super_admin', 'call_center_agent'];

export default async function MyTasksPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !ROLES.includes(actor.role)) redirect('/admin');

  const [tasksRes, hubRes] = await Promise.all([
    getMyCallCenterTasks(),
    getCallCenterWorkstation(),
  ]);
  if (tasksRes.error) {
    return <div className="p-6 text-destructive">Failed to load your tasks: {tasksRes.error.message}</div>;
  }

  return (
    <div className="max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2 space-y-6">
      <CallCenterHub summary={hubRes.data} role={actor.role} />
      <MyTasksPanel summary={tasksRes.data!} />
    </div>
  );
}
