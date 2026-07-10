import { redirect } from 'next/navigation';
import { getMyProfile, getPendingContactAttempts } from '@Gezalink/api';
import { ContactAttemptQueue } from '@/components/call-center/ContactAttemptQueue';

export const metadata = { title: 'Call Center | Gezalink Portal' };

export default async function CallCenterPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'call_center_agent'].includes(actor.role)) redirect('/dashboard');

  const res = await getPendingContactAttempts({ sort: 'newest' });
  if (res.error) {
    return <div className="p-6 text-red-400">Failed to load the queue: {res.error.message}</div>;
  }

  return (
    <div className="max-w-4xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <ContactAttemptQueue initialRows={res.data ?? []} initialNextCursor={res.nextCursor} />
    </div>
  );
}
