import { redirect } from 'next/navigation';
import { getShowings, getMyProfile, getSubcityAdminsForCity } from '@Gezalink/api';
import { ShowingsManager } from '@/components/showings/ShowingsManager';

export const metadata = { title: 'Showing Requests | Gezalink Portal' };

interface PageProps {
  searchParams: {
    status?: string;
    admin?: string;
  };
}

export default async function ShowingsPage({ searchParams }: PageProps) {
  const resolved = await searchParams;

  const { data: actor } = await getMyProfile();
  if (!actor) redirect('/auth/login');
  if (!['super_admin', 'city_admin', 'subcity_admin', 'call_center_agent', 'advisor'].includes(actor.role)) {
    redirect('/admin');
  }

  const [{ data: showings, error }, { data: subcityAdmins }] = await Promise.all([
    getShowings({ status: resolved.status, subcityAdminId: resolved.admin }),
    getSubcityAdminsForCity(),
  ]);

  if (error || !showings) {
    return <div className="p-6 text-destructive">Failed to load showings: {error?.message}</div>;
  }

  return (
    <div className="max-w-7xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <ShowingsManager
        showings={showings}
        actorRole={actor.role}
        subcityAdmins={subcityAdmins ?? []}
        selectedAdminId={resolved.admin ?? null}
      />
    </div>
  );
}
