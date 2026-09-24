import { listUsers, getUserStats, getMyProfile } from '@Gezalink/api';
import { prisma } from '@Gezalink/database';
import { UserManager } from '@/components/users/UserManager';
import type { PortalRole } from '@Gezalink/api';

export const metadata = {
  title: 'Administrative Users | Gezalink Portal',
};

interface PageProps {
  searchParams: {
    role?: string;
    search?: string;
    status?: string;
    verification?: string;
    page?: string;
    pageSize?: string;
  };
}

export default async function UsersPage({ searchParams }: PageProps) {
  const resolvedParams = await searchParams as any;
  const { data: actor } = await getMyProfile();

  let rolesToFetch: PortalRole[] | undefined = undefined;

  if (resolvedParams.role) {
    rolesToFetch = [resolvedParams.role as PortalRole];
  } else if (actor?.role === 'subcity_admin') {
    // Advisors are the only staff a SubCity Admin provisions or sees here.
    rolesToFetch = ['advisor'];
  } else {
    rolesToFetch = actor?.role === 'super_admin'
      ? ['super_admin', 'city_admin', 'subcity_admin', 'city_finance', 'call_center_agent', 'advisor']
      : ['subcity_admin', 'city_finance', 'call_center_agent', 'advisor'];
  }

  if (actor?.role === 'city_admin') {
    rolesToFetch = rolesToFetch.filter(r => r !== 'city_admin' && r !== 'super_admin');
  }

  const scope = { roles: rolesToFetch };

  const [{ data: users, error, total }, { data: stats }] = await Promise.all([
    listUsers({
      ...scope,
      search: resolvedParams.search,
      status: resolvedParams.status as 'active' | 'deactivated' | 'all' | undefined,
      verification: resolvedParams.verification as 'verified' | 'pending' | 'unverified' | 'rejected' | undefined,
      page: resolvedParams.page ? parseInt(resolvedParams.page) : 1,
      pageSize: resolvedParams.pageSize ? parseInt(resolvedParams.pageSize) : 20,
    }),
    getUserStats(scope),
  ]);

  let cityFilter: string | undefined;
  let subCityFilter: string | undefined;
  if (actor?.role === 'city_admin') {
    const adminProfile = await (prisma as any).cityAdminProfile.findUnique({
      where: { id: actor.id },
    });
    cityFilter = adminProfile?.assigned_city_id;
  } else if (actor?.role === 'subcity_admin') {
    // The create modal may only offer this admin their own sub-city — createUser
    // rejects anything else anyway.
    const adminProfile = await (prisma as any).subCityAdminProfile.findUnique({
      where: { id: actor.id },
    });
    subCityFilter = adminProfile?.assigned_sub_city_id;
  }

  // Fetch sub-cities for the create modal dropdown
  const subCities = await prisma.subCity.findMany({
    where: subCityFilter ? { id: subCityFilter } : cityFilter ? { city_id: cityFilter } : undefined,
    orderBy: [{ city: { name: 'asc' } }, { name: 'asc' }],
    select: {
      id: true,
      name: true,
      city: { select: { name: true } },
    },
  });

  const cities = await prisma.city.findMany({
    where: cityFilter ? { id: cityFilter } : undefined,
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
    },
  });

  if (error || !users) {
    const errMsg = typeof error === 'string' ? error : (error as any)?.message ?? 'Unknown error';
    return (
      <div className="p-6 text-red-400">Failed to load users: {errMsg}</div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <UserManager
        initialUsers={users}
        total={total}
        stats={stats ?? { total: 0, active: 0, deactivated: 0, verified: 0, pending: 0 }}
        actorRole={actor!.role as PortalRole}
        subCities={subCities}
        cities={cities}
        group="administrative"
      />
    </div>
  );
}
