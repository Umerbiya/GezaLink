import { redirect } from 'next/navigation';
import { getMyProfile, listCities } from '@Gezalink/api';
import { getIntakeSubCities } from '@Gezalink/api/actions/intake';
import { getOffersQueue } from '@Gezalink/api/actions/offers';
import { getScopeAdvisors } from '@Gezalink/api/actions/oversight';
import type { OfferQueueRow } from '@Gezalink/api/domain/offers';
import { OffersQueue } from '@/components/offers/OffersQueue';
import {
  OFFERS_VIEWS, OPEN_VIEW, OPEN_VIEW_FILTERS, parseOffersParams, type OffersView,
} from '@/components/offers/offers-queue-meta';

export const metadata = { title: 'Offers | Gezalink Portal' };

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const MANAGEMENT = ['super_admin', 'city_admin', 'subcity_admin'];

/**
 * `/admin/offers` (stage-3.md route table) — the one offers queue. What it
 * *contains* is the role's: an advisor sees the offers on their requirements,
 * intake the property-side ghosts in their cities, management their scope
 * (`offerScopeWhere`, applied in the query). What this page adds is the view
 * (awaiting customer / property / ghost / accepted / closed) and, for management,
 * a city / sub-city / advisor narrowing.
 *
 * "Open" — the default — is the four views a person still has to act on, read as
 * four scoped queries and merged oldest-first. It is not a fifth domain filter:
 * one query over everything would let the 500-row cap, which keeps the oldest,
 * fill up with closed offers.
 */
export default async function OffersPage({ searchParams }: PageProps) {
  const { data: actor } = await getMyProfile();
  if (!actor) redirect('/admin');

  const intake = actor.role === 'intake_agent';
  const management = MANAGEMENT.includes(actor.role);
  // Intake's queue is the property-side ghosts, so the other views would be empty tabs.
  const views: readonly OffersView[] = intake ? ['ghost'] : OFFERS_VIEWS;
  const params = parseOffersParams(await searchParams, views);
  const scope = management
    ? { cityId: params.cityId, subCityId: params.subCityId, advisorId: params.advisorId }
    : {};

  const fetchView = async (): Promise<{ rows: OfferQueueRow[] | null; error: { code: string; message: string } | null }> => {
    if (params.view !== OPEN_VIEW) {
      const res = await getQueue(params.view);
      return { rows: res.data, error: res.error };
    }
    const results = await Promise.all(OPEN_VIEW_FILTERS.map((f) => getQueue(f)));
    const failed = results.find((r) => r.error);
    if (failed) return { rows: null, error: failed.error };
    const merged = results.flatMap((r) => r.data ?? []).sort((a, b) => new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime());
    return { rows: merged, error: null };
  };
  const getQueue = (v: Exclude<OffersView, 'open'>) => getOffersQueue(v, scope);

  const [{ rows, error }, advisorsRes, subCitiesRes, citiesRes] = await Promise.all([
    fetchView(),
    management ? getScopeAdvisors() : Promise.resolve({ data: [], error: null }),
    management ? getIntakeSubCities() : Promise.resolve({ data: [], error: null }),
    actor.role === 'super_admin' ? listCities() : Promise.resolve({ data: [], error: null }),
  ]);

  if (error?.code === 'FORBIDDEN') redirect('/admin');
  if (error || !rows) return <div className="p-6 text-destructive">Failed to load offers: {error?.message}</div>;

  return (
    <div className="mx-auto max-w-7xl space-y-6 py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Offers</h1>
        <p className="text-sm text-muted-foreground">
          {intake ? 'Offers whose property side has gone quiet in your cities.' : 'Offers in your scope, longest-waiting first.'}
        </p>
      </div>
      <OffersQueue
        rows={rows}
        params={params}
        views={views}
        advisors={advisorsRes.data ?? []}
        subCities={subCitiesRes.data ?? []}
        cities={(citiesRes.data ?? []).map((c: { id: string; name: string }) => ({ id: c.id, name: c.name }))}
        showScope={management}
      />
    </div>
  );
}
