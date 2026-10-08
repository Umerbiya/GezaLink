import { redirect } from 'next/navigation';
import { getMyProfile } from '@Gezalink/api';
import { getAdvisorDashboard } from '@Gezalink/api/actions/advisor';
import { getMyAgreementForms } from '@Gezalink/api/actions/agreements';
import { AdvisorDashboard } from '@/components/advisor/AdvisorDashboard';
import { MyAgreementFormsPanel } from '@/components/agreements/MyAgreementFormsPanel';

export const metadata = { title: 'Advisor Dashboard | Gezalink Portal' };

/**
 * stage-3.md Phase 3.3. Mounted under /admin/advisor (ROUTE_RULES admits the
 * advisor, and the three management roles read-only). This page itself is
 * advisor-only: an oversight admin has no requirements of their own to work, so
 * they are sent to the generic dashboard rather than shown an empty advisor's-eye
 * view of nobody's work. Their oversight screen is /admin/requirements (3.6).
 */
export default async function AdvisorDashboardPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || actor.role !== 'advisor') redirect('/admin');

  const [{ data, error }, { data: forms }] = await Promise.all([getAdvisorDashboard(), getMyAgreementForms()]);
  if (error?.code === 'FORBIDDEN') redirect('/admin');
  if (error || !data) {
    return <div className="p-6 text-destructive">Failed to load the dashboard: {error?.message}</div>;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">My Dashboard</h1>
        <p className="text-sm text-muted-foreground">
          Welcome back, {actor.full_name}. Who needs help, and what is next.
        </p>
      </div>
      <AdvisorDashboard data={data} />
      {forms && forms.rows.length > 0 ? (
        <div className="max-w-2xl"><MyAgreementFormsPanel forms={forms} /></div>
      ) : null}
    </div>
  );
}
