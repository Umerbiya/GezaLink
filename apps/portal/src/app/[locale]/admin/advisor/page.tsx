import { redirect } from 'next/navigation';
import { getMyProfile, getAdvisorDashboard } from '@Gezalink/api';
import { AdvisorDashboard } from '@/components/advisor/AdvisorDashboard';

export const metadata = { title: 'Advisor Dashboard | Gezalink Portal' };

/**
 * docs/advisor/sep_25_implementationplan.md Phase 1, §2.1 + §4. Mounted under
 * /admin/advisor (ROUTE_RULES in middleware.ts admits super_admin, advisor,
 * city_admin, subcity_admin — the last two read-only). This page itself is
 * advisor-only: an oversight admin has no "my cases" to view yet, so it
 * redirects them to the generic dashboard rather than rendering an empty
 * advisor's-eye view of nobody's work.
 */
export default async function AdvisorDashboardPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || actor.role !== 'advisor') redirect('/admin');

  const { data, error } = await getAdvisorDashboard();
  if (error || !data) {
    return <div className="p-6 text-destructive">Failed to load the dashboard: {error?.message}</div>;
  }

  return (
    <div className="max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2 space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">My Dashboard</h1>
        <p className="text-sm text-muted-foreground">
          Welcome back, {actor.full_name}. Here is your case load and what needs you today.
        </p>
      </div>
      <AdvisorDashboard data={data} />
    </div>
  );
}
