import { getShowingDetail, getMyProfile } from '@Gezalink/api';
import { notFound, redirect } from 'next/navigation';
import { ShowingDetail } from '@/components/showings/ShowingDetail';

interface PageProps {
  params: { showingId: string };
}

export async function generateMetadata() {
  return { title: `Showing Detail | Gezalink Portal` };
}

export default async function ShowingDetailPage({ params }: PageProps) {
  const resolved = await params;
  const { data: actor } = await getMyProfile();
  if (!actor) redirect('/auth/login');
  if (!['super_admin', 'city_admin', 'subcity_admin', 'call_center_agent', 'advisor'].includes(actor.role)) {
    redirect('/admin');
  }

  const { data: showing, error } = await getShowingDetail(resolved.showingId);

  if (error || !showing) {
    notFound();
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <ShowingDetail showing={showing} canWrite={actor.role !== 'advisor'} />
    </div>
  );
}
