import { getShowings, getMyProfile, getSubcityAdminsForCity } from '@Gezalink/api';
import { ShowingsManager } from '@/components/showings/ShowingsManager';
import type { PortalRole } from '@Gezalink/api';

export const metadata = { title: 'Showing Requests | Gezalink Portal' };

interface PageProps {
  searchParams: {
    status?: string;
    admin?: string;
  };
}

export default async function ShowingsPage({ searchParams }: PageProps) {
  const resolved = await searchParams as any;

  const [{ data: showings, error }, { data: actor }, { data: subcityAdmins }] = await Promise.all([
    getShowings({ status: resolved.status, subcityAdminId: resolved.admin }),
    getMyProfile(),
    getSubcityAdminsForCity(),
  ]);

  if (error || !showings) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-muted-foreground">Failed to load showings: {error as any}</p>
      </div>
    );
  }

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <ShowingsManager
        showings={showings as any}
        actorRole={actor?.role as PortalRole}
        subcityAdmins={(subcityAdmins ?? []) as any}
        selectedAdminId={resolved.admin ?? null}
      />
    </div>
  );
}
