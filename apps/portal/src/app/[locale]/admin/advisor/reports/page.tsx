import { redirect } from 'next/navigation';
import { getMyProfile, getAdvisorReport } from '@Gezalink/api';
import { AdvisorReportView } from '@/components/advisor/AdvisorReportView';

export const metadata = { title: 'My Performance | Gezalink Portal' };

/**
 * docs/advisor/sep_25_implementationplan.md Phase 6, §2.18. Self-scoped, like
 * getAdvisorDashboard — NOT a reuse of /admin/reports/call-center, which is
 * intake-shaped and excludes `advisor` entirely (middleware.ts ROUTE_RULES).
 * Advisor-only, matching the dashboard's own posture: an oversight admin has
 * no personal case load to score, so they are sent to the generic reports
 * catalog instead of an empty scorecard.
 */
export default async function AdvisorReportPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || actor.role !== 'advisor') redirect('/admin');

  const { data, error } = await getAdvisorReport();
  if (error || !data) {
    return <div className="p-6 text-destructive">Failed to load your report: {error?.message}</div>;
  }

  return (
    <div className="max-w-6xl mx-auto py-2 space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">My Performance</h1>
        <p className="text-sm text-muted-foreground">Your own case load — leads, showings, offers, deals and follow-ups.</p>
      </div>
      <AdvisorReportView data={data} />
    </div>
  );
}
