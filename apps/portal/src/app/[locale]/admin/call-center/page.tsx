import { redirect } from 'next/navigation';
import {
  getMyProfile, getPendingContactAttempts, getContactAttemptStats,
  getCallCenterWorkstation, getCallCenterSubCities,
} from '@Gezalink/api';
import { ContactAttemptQueue } from '@/components/call-center/ContactAttemptQueue';
import { CallCenterHub } from '@/components/call-center/CallCenterHub';

export const metadata = { title: 'Call Center | Gezalink Portal' };

export default async function CallCenterPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'call_center_agent'].includes(actor.role)) redirect('/admin');

  const [res, statsRes, hubRes, subCityRes] = await Promise.all([
    getPendingContactAttempts({ sort: 'newest' }),
    getContactAttemptStats(),
    // One call behind the banner and all five tab counts (Phase 6) — the four
    // other queues no longer each need their own stats fetch here.
    getCallCenterWorkstation(),
    getCallCenterSubCities(),
  ]);
  if (res.error) {
    return <div className="p-6 text-destructive">Failed to load the queue: {res.error.message}</div>;
  }

  return (
    <div className="max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2 space-y-6">
      <CallCenterHub summary={hubRes.data} />
      <ContactAttemptQueue
        initialRows={res.data ?? []}
        initialNextCursor={res.nextCursor}
        stats={statsRes.data ?? { pending: 0, expiringSoon: 0, highValue: 0 }}
        subCities={subCityRes.data ?? []}
      />
    </div>
  );
}
