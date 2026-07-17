import { redirect } from 'next/navigation';
import { getMyProfile, getPendingContactAttempts, getContactAttemptStats } from '@Gezalink/api';
import { ContactAttemptQueue } from '@/components/call-center/ContactAttemptQueue';

export const metadata = { title: 'Call Center | Gezalink Portal' };

export default async function CallCenterPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'call_center_agent'].includes(actor.role)) redirect('/dashboard');

  const [res, statsRes] = await Promise.all([
    getPendingContactAttempts({ sort: 'newest' }),
    getContactAttemptStats(),
  ]);
  if (res.error) {
    return <div className="p-6 text-destructive">Failed to load the queue: {res.error.message}</div>;
  }

  return (
    <div className="max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <ContactAttemptQueue
        initialRows={res.data ?? []}
        initialNextCursor={res.nextCursor}
        stats={statsRes.data ?? { pending: 0, expiringSoon: 0, highValue: 0 }}
      />
    </div>
  );
}
