import { redirect, notFound } from 'next/navigation';
import { getMyProfile, getPropertyRequestDetail } from '@Gezalink/api';
import { PropertyRequestDetail } from '@/components/call-center/PropertyRequestDetail';

export const metadata = { title: 'Property Request | Gezalink Portal' };

export default async function PropertyRequestPage({
  params,
}: {
  params: Promise<{ requestId: string }>;
}) {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'call_center_agent'].includes(actor.role)) redirect('/admin');

  const { requestId } = await params;
  const res = await getPropertyRequestDetail(requestId);
  if (res.error?.code === 'NOT_FOUND') notFound();
  if (res.error || !res.data) {
    return <div className="p-6 text-destructive">Failed to load the request: {res.error?.message}</div>;
  }

  return (
    <div className="max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <PropertyRequestDetail request={res.data} />
    </div>
  );
}
