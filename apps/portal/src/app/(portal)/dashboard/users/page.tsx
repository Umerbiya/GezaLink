import { listUsers, getMyProfile } from '@kiraylink/api';
import { prisma } from '@kiraylink/database';
import { UserManager } from '@/components/users/UserManager';
import type { PortalRole } from '@kiraylink/api';

export const metadata = {
  title: 'User Management | KirayLink Portal',
};

interface PageProps {
  searchParams: {
    role?: string;
    search?: string;
    page?: string;
  };
}

export default async function UsersPage({ searchParams }: PageProps) {
  const resolvedParams = await searchParams;
  const { data: actor } = await getMyProfile();

  const { data: users, error, total } = await listUsers({
    role: resolvedParams.role as PortalRole | undefined,
    search: resolvedParams.search,
    page: resolvedParams.page ? parseInt(resolvedParams.page) : 1,
  });

  // Fetch all sub-cities for the create modal dropdown
  const subCities = await prisma.subCity.findMany({
    orderBy: [{ city: { name: 'asc' } }, { name: 'asc' }],
    select: {
      id: true,
      name: true,
      city: { select: { name: true } },
    },
  });

  if (error || !users) {
    return (
      <div className="p-6 text-red-400">Failed to load users: {error as any}</div>
    );
  }

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
      <UserManager
        initialUsers={users}
        total={total}
        actorRole={actor!.role as PortalRole}
        subCities={subCities}
      />
    </div>
  );
}
