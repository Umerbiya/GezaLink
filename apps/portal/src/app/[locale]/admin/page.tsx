import { getAdminDashboardAction } from '@Gezalink/api/modules/admin/actions';
import { getMyProfile } from '@Gezalink/api';

import { BillingUnavailable } from '@/components/billing/BillingPage';
import { AdminDashboardView } from '@/components/dashboard/AdminDashboardView';

export const metadata = { title: 'Dashboard | Gezalink Portal' };

const WELCOME: Record<string, string> = {
  admin: 'Every queue and the money, in one place.',
  moderator: 'The listings, reports and documents waiting for a decision.',
  finance: 'The receipts waiting for you, and what was confirmed.',
};

export default async function DashboardOverview() {
  const [{ data: profile }, dashboard] = await Promise.all([getMyProfile(), getAdminDashboardAction()]);

  return (
    <div className="mx-auto max-w-7xl animate-in fade-in slide-in-from-bottom-4 space-y-6 py-2 duration-500">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Overview</h1>
        <p className="text-sm text-muted-foreground">
          Welcome back, {profile?.full_name}. {WELCOME[profile?.role ?? ''] ?? ''}
        </p>
      </div>
      {dashboard.error ? <BillingUnavailable what="The dashboard" code={dashboard.error.code} /> : <AdminDashboardView data={dashboard.data} />}
    </div>
  );
}
