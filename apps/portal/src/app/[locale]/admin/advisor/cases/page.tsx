import { redirect } from 'next/navigation';
import { getMyProfile, getLeads } from '@Gezalink/api';
import { AdvisorCasesTable } from '@/components/advisor/AdvisorCasesTable';

export const metadata = { title: 'My Cases | Gezalink Portal' };

/**
 * docs/advisor/sep_25_implementationplan.md Phase 2, §2.2 / §4 Phase 2 step 3.
 * Same getLeads() action as /admin/leads — already scopes an `advisor` actor
 * to `owning_advisor_id = actor.id` (plan §0) — rendered with the advisor's
 * own columns instead of the admin oversight table's. Advisor-only, matching
 * the dashboard page's pattern: an oversight admin has no "my cases" to view.
 */
export default async function AdvisorCasesPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || actor.role !== 'advisor') redirect('/admin');

  const { data: leads, error } = await getLeads();
  if (error || !leads) {
    return <div className="p-6 text-destructive">Failed to load your cases: {error?.message}</div>;
  }

  return (
    <div className="max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2 space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">My Cases</h1>
        <p className="text-sm text-muted-foreground">Every case you own, across every property.</p>
      </div>
      <AdvisorCasesTable leads={leads} />
    </div>
  );
}
