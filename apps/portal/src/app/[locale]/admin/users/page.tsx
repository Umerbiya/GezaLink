import { searchUsersAction } from '@Gezalink/api/modules/identity/actions';
import { cleanUserSearch } from '@Gezalink/api/modules/identity';

import { BillingPage, BillingUnavailable } from '@/components/billing/BillingPage';
import { UsersListView } from '@/components/users/UsersListView';

export const metadata = { title: 'Users | Gezalink Portal' };

export default async function UsersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const filters = cleanUserSearch({
    q: first(raw.q),
    role: first(raw.role),
    account_type: first(raw.account_type),
    status: first(raw.status),
    badge: first(raw.badge),
    plan: first(raw.plan),
    page: first(raw.page),
  });
  const res = await searchUsersAction(filters);
  if (res.error) return <BillingUnavailable what="The users" code={res.error.code} />;

  return (
    <BillingPage title="Users" subtitle="Members and staff. Open a person to see their listings, orders and plan, to suspend them, or to grant stock.">
      <UsersListView
        result={res.data}
        filters={{ q: filters.q, role: filters.role, account_type: filters.account_type, status: filters.status, badge: filters.badge, plan: filters.plan }}
      />
    </BillingPage>
  );
}
