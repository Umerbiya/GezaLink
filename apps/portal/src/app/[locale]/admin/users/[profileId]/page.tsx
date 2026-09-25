import { getUserDetail, getMyProfile } from '@Gezalink/api';
import { prisma } from '@Gezalink/database';
import { UserDetail } from '@/components/users/UserDetail';
import { notFound } from 'next/navigation';
import type { PortalRole } from '@Gezalink/api';

interface PageProps {
  params: {
    profileId: string;
  };
}

export async function generateMetadata({ params }: PageProps) {
  const resolvedParams = await params;
  return { title: `User Profile | Gezalink Portal` };
}

export default async function UserProfilePage({ params }: PageProps) {
  const resolvedParams = await params;
  const [{ data: detail, error }, { data: actor }] = await Promise.all([
    getUserDetail(resolvedParams.profileId),
    getMyProfile(),
  ]);

  if (error || !detail) {
    notFound();
  }

  // Sub-cities the actor may assign an advisor to via the Role Assignment card —
  // mirrors the scoping in administrative/page.tsx's create-user modal.
  let subCityFilter: string | undefined;
  let cityFilter: string | undefined;
  if (actor?.role === 'city_admin') {
    const adminProfile = await (prisma as any).cityAdminProfile.findUnique({ where: { id: actor.id } });
    cityFilter = adminProfile?.assigned_city_id;
  } else if (actor?.role === 'subcity_admin') {
    const adminProfile = await (prisma as any).subCityAdminProfile.findUnique({ where: { id: actor.id } });
    subCityFilter = adminProfile?.assigned_sub_city_id;
  }
  const subCities = await prisma.subCity.findMany({
    where: subCityFilter ? { id: subCityFilter } : cityFilter ? { city_id: cityFilter } : undefined,
    orderBy: [{ city: { name: 'asc' } }, { name: 'asc' }],
    select: { id: true, name: true, city: { select: { name: true } } },
  });

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <UserDetail
        profile={detail.profile as any}
        auditLogs={detail.auditLogs as any}
        actorRole={actor!.role as PortalRole}
        subCities={subCities}
      />
    </div>
  );
}
