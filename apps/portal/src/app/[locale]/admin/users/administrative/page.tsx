import { listUsers, getUserStats, getMyProfile } from '@Gezalink/api';
import { STAFF_ROLES } from '@Gezalink/core-sdk/roles';
import { UserManager } from '@/components/users/UserManager';
import type { PortalRole } from '@Gezalink/api';

export const metadata = {
  title: 'Staff | Gezalink Portal',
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

  // The three staff roles; a `role` filter narrows it to one (and only to a staff role).
  const requested = STAFF_ROLES.find((r) => r === resolvedParams.role);
  const scope = { roles: requested ? [requested as PortalRole] : [...STAFF_ROLES] as PortalRole[] };

  const [{ data: users, error, total }, { data: stats }] = await Promise.all([
    listUsers({
      ...scope,
      search: resolvedParams.search,
      status: resolvedParams.status as 'active' | 'deactivated' | 'all' | undefined,
      verification: resolvedParams.verification as 'verified' | 'unverified' | undefined,
      page: resolvedParams.page ? parseInt(resolvedParams.page) : 1,
      pageSize: resolvedParams.pageSize ? parseInt(resolvedParams.pageSize) : 20,
    }),
    getUserStats(scope),
  ]);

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
        group="administrative"
      />
    </div>
  );
}
