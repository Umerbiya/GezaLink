import { redirect } from 'next/navigation';
import { getMyProfile, getCallbackQueue, getCallCenterWorkstation } from '@Gezalink/api';
import { CallbackQueuePanel } from '@/components/call-center/CallbackQueuePanel';
import { CallCenterHub } from '@/components/call-center/CallCenterHub';

export const metadata = { title: 'Callbacks | Gezalink Portal' };

export default async function CallbacksPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'call_center_agent'].includes(actor.role)) redirect('/admin');

  const [res, hubRes] = await Promise.all([
    getCallbackQueue(),
    getCallCenterWorkstation(),
  ]);
  if (res.error) {
    return <div className="p-6 text-destructive">Failed to load the callback queue: {res.error.message}</div>;
  }

  return (
    <div className="max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2 space-y-6">
      <CallCenterHub summary={hubRes.data} role={actor.role} />
      <CallbackQueuePanel queue={res.data!} />
    </div>
  );
}
