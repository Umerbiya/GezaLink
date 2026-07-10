import { redirect } from 'next/navigation';
import { getMyProfile, getPendingVerifications } from '@Gezalink/api';
import { VerificationQueue } from '@/components/finance/VerificationQueue';

export const metadata = { title: 'Financial Verification | Gezalink Portal' };

export default async function VerificationsPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_finance', 'city_admin'].includes(actor.role)) redirect('/dashboard');

  const res = await getPendingVerifications();
  if (res.error) return <div className="p-6 text-red-400">Failed to load: {res.error.message}</div>;

  return (
    <div className="max-w-6xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <VerificationQueue initialRows={res.data ?? []} initialNextCursor={res.nextCursor} />
    </div>
  );
}
