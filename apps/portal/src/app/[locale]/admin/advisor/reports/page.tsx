import { redirect } from 'next/navigation';
import { getMyProfile } from '@Gezalink/api';
import { getAdvisorReport } from '@Gezalink/api/actions/advisor';
import { AdvisorReportView } from '@/components/advisor/AdvisorReportView';

export const metadata = { title: 'My Performance | Gezalink Portal' };

/**
 * stage-3.md Phase 3.3. Self-scoped — a personal scorecard over the requirements
 * the advisor owns, not an oversight report (the management view is
 * /admin/reports/requirements). Advisor-only, matching the dashboard: an
 * oversight admin has no requirements of their own to score, so they are sent
 * to the generic dashboard instead of an empty scorecard.
 */
export default async function AdvisorReportPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || actor.role !== 'advisor') redirect('/admin');

  const { data, error } = await getAdvisorReport();
  if (error?.code === 'FORBIDDEN') redirect('/admin');
  if (error || !data) {
    return <div className="p-6 text-destructive">Failed to load your report: {error?.message}</div>;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">My Performance</h1>
        <p className="text-sm text-muted-foreground">
          Your requirements, showings, offers, deals and follow-ups.
        </p>
      </div>
      <AdvisorReportView data={data} />
    </div>
  );
}
