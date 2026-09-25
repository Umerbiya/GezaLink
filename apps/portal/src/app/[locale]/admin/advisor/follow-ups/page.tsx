import { redirect } from 'next/navigation';
import { getMyProfile, getCallbackQueue } from '@Gezalink/api';
import { CallbackQueuePanel } from '@/components/call-center/CallbackQueuePanel';

export const metadata = { title: 'Follow-ups | Gezalink Portal' };

/**
 * docs/advisor/sep_25_implementationplan.md Phase 3, §2.11 / §4 Phase 3. Not a
 * role branch on the call-center "My Tasks" screen (call-center-tasks.ts is
 * deliberately agent-and-super_admin only — an advisor worklist belongs on the
 * advisor surface, not inside call-center hub chrome an advisor cannot render).
 * Instead this reuses getCallbackQueue() outright — already scoped to
 * `assigned_to_id = me` for a non-super_admin actor and already admits
 * `advisor` (Phase 2) — and the same CallbackQueuePanel the call-center
 * callbacks page uses, minus the hub chrome. `Callback` is "assigned, not
 * pooled" by design, which is exactly the advisor's own follow-up semantics.
 */
export default async function AdvisorFollowUpsPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || actor.role !== 'advisor') redirect('/admin');

  const { data: queue, error } = await getCallbackQueue();
  if (error || !queue) {
    return <div className="p-6 text-destructive">Failed to load your follow-ups: {error?.message}</div>;
  }

  return (
    <div className="max-w-6xl mx-auto py-2 space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Follow-ups</h1>
        <p className="text-sm text-muted-foreground">Every callback you own, across every case.</p>
      </div>
      <CallbackQueuePanel queue={queue} />
    </div>
  );
}
