import { redirect } from 'next/navigation';
import { getMyProfile, getGhostOfferQueue, getCallCenterWorkstation } from '@Gezalink/api';
import { GhostQueuePanel } from '@/components/call-center/GhostQueuePanel';
import { CallCenterHub } from '@/components/call-center/CallCenterHub';

export const metadata = { title: 'Ghost Queue | Gezalink Portal' };

export default async function GhostQueuePage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'call_center_agent'].includes(actor.role)) redirect('/admin');

  const [{ data: rows, error }, hubRes] = await Promise.all([
    getGhostOfferQueue(),
    getCallCenterWorkstation(),
  ]);
  if (error || !rows) {
    return <div className="p-6 text-destructive">Failed to load the ghost queue: {error?.message}</div>;
  }

  return (
    <div className="max-w-5xl mx-auto py-2 space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <CallCenterHub summary={hubRes.data} role={actor.role} />
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Ghost queue</h1>
        <p className="text-sm text-muted-foreground mt-1">
          §4 offers idle ≥48h with no response. Dial the party we’re awaiting, then log the call —
          resolve on their behalf, record an off-platform close, or log an attempt. 3 attempts or 5
          days closes the offer and flags the listing for re-verification.
        </p>
      </div>
      <GhostQueuePanel rows={rows} />
    </div>
  );
}
