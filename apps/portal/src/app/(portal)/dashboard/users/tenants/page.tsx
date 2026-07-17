import { listUsers, getUserStats, getMyProfile } from '@Gezalink/api';
import { prisma } from '@Gezalink/database';
import { UserManager } from '@/components/users/UserManager';
import type { PortalRole } from '@Gezalink/api';

export const metadata = {
  title: 'Tenants & Owners | Gezalink Portal',
};

interface PageProps {
  searchParams: {
    owners?: string;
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

  // "Owning/listing" is a capability (`is_owner`) layered on top of `tenant`, not a
  // distinct role — the "Owner"/"Tenants" tabs filter on that flag instead of role.
  let isOwnerFilter: boolean | undefined;
  if (resolvedParams.owners === 'true') isOwnerFilter = true;
  else if (resolvedParams.owners === 'false') isOwnerFilter = false;

  const scope = { role: 'tenant' as PortalRole, is_owner: isOwnerFilter };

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
  if (actor?.role === 'city_admin') {
    const adminProfile = await (prisma as any).cityAdminProfile.findUnique({
      where: { id: actor.id },
    });
    cityFilter = adminProfile?.assigned_city_id;
  }

  // Fetch sub-cities for the create modal dropdown
  const subCities = await prisma.subCity.findMany({
    where: cityFilter ? { city_id: cityFilter } : undefined,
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
    return (
      <div className="p-6 text-red-400">Failed to load users: {error as any}</div>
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
        group="tenants"
      />
    </div>
  );
}
