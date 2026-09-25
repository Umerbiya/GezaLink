import { redirect } from 'next/navigation';
import { getMyProfile, getAdvisorAvailabilityQueue } from '@Gezalink/api';
import { AdvisorAvailabilityQueue } from '@/components/advisor/AdvisorAvailabilityQueue';

export const metadata = { title: 'Availability | Gezalink Portal' };

/**
 * docs/advisor/sep_25_implementationplan.md Phase 3, §2.5 / §4 Phase 3. Union
 * of qualified cases with no open chase ("pending verification") and open
 * lister-verification tasks on those cases' listings ("checking" /
 * "unresponsive lister") — both already scoped to this advisor by
 * getAdvisorAvailabilityQueue. Advisor-only, matching the dashboard's pattern.
 */
export default async function AdvisorAvailabilityPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || actor.role !== 'advisor') redirect('/admin');

  const { data: rows, error } = await getAdvisorAvailabilityQueue();
  if (error || !rows) {
    return <div className="p-6 text-destructive">Failed to load the availability queue: {error?.message}</div>;
  }

  return (
    <div className="max-w-5xl mx-auto py-2 space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Availability</h1>
        <p className="text-sm text-muted-foreground">
          Cases waiting on a lister to confirm the property is still available.
        </p>
      </div>
      <AdvisorAvailabilityQueue rows={rows} />
    </div>
  );
}
