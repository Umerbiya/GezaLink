import { redirect } from 'next/navigation';
import { getMyProfile, getAdvisorDeals } from '@Gezalink/api';
import { AdvisorDealsView } from '@/components/advisor/AdvisorDealsView';

export const metadata = { title: 'Deals | Gezalink Portal' };

// Same role list as the route-rule prefix (§1) and getAdvisorDeals' own gate —
// this only avoids rendering an error page; the action is authoritative.
const DEALS_ROLES = ['super_admin', 'advisor', 'city_admin', 'subcity_admin'];

/**
 */
export default async function AdvisorDealsPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !DEALS_ROLES.includes(actor.role)) redirect('/admin');

  const { data: deals, error } = await getAdvisorDeals();
  if (error || !deals) {
    return <div className="p-6 text-destructive">Failed to load deals: {error?.message}</div>;
  }

  return (
    <div className="max-w-6xl mx-auto py-2 space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Deals</h1>
        <p className="text-sm text-muted-foreground">
          {actor.role === 'advisor' ? 'Deals closed on your requirements — read-only.' : "Your advisors' closed deals — read-only oversight."}
        </p>
      </div>
      <AdvisorDealsView deals={deals} />
    </div>
  );
}
