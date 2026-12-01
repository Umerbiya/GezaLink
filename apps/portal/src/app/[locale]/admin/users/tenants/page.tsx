import { listUsers, getUserStats, getMyProfile } from '@Gezalink/api';
import { UserManager } from '@/components/users/UserManager';
import type { PortalRole } from '@Gezalink/api';

export const metadata = {
  title: 'Users | Gezalink Portal',
};

interface PageProps {
  searchParams: {
    account_type?: string;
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

  // Everyone who is not staff: role `user`. An account type (individual or agency) is lister presentation, a filter here.
  const accountType = resolvedParams.account_type === 'individual' || resolvedParams.account_type === 'agency'
    ? (resolvedParams.account_type as 'individual' | 'agency')
    : undefined;
  const scope = { role: 'user' as PortalRole, account_type: accountType };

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
        group="tenants"
      />
    </div>
  );
}
