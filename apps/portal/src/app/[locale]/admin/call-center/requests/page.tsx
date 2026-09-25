import { redirect } from 'next/navigation';
import {
  getMyProfile, getPendingPropertyRequests, getPropertyRequestStats,
  getCallCenterWorkstation, getCallCenterSubCities,
} from '@Gezalink/api';
import { PropertyRequestQueue } from '@/components/call-center/PropertyRequestQueue';
import { CallCenterHub } from '@/components/call-center/CallCenterHub';

export const metadata = { title: 'Property Requests | Gezalink Portal' };

export default async function PropertyRequestsPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'call_center_agent'].includes(actor.role)) redirect('/admin');

  const [res, statsRes, hubRes, subCityRes] = await Promise.all([
    getPendingPropertyRequests(),
    getPropertyRequestStats(),
    getCallCenterWorkstation(),
    getCallCenterSubCities(),
  ]);
  if (res.error) {
    return <div className="p-6 text-destructive">Failed to load the queue: {res.error.message}</div>;
  }

  const stats = statsRes.data ?? { pending: 0, agingOver24h: 0, matchedToday: 0 };

  return (
    <div className="max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2 space-y-6">
      <CallCenterHub summary={hubRes.data} role={actor.role} />
      <PropertyRequestQueue
        initialRows={res.data ?? []}
        initialNextCursor={res.nextCursor}
        stats={stats}
        subCities={subCityRes.data ?? []}
      />
    </div>
  );
}
