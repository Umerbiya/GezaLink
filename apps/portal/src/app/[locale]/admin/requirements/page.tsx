import { redirect } from 'next/navigation';
import { getMyProfile } from '@Gezalink/api';
import { listCities } from '@Gezalink/api';
import { getMyRequirements } from '@Gezalink/api/actions/advisor';
import { getIntakeSubCities } from '@Gezalink/api/actions/intake';
import { getRequirementsOversight, getScopeAdvisors } from '@Gezalink/api/actions/oversight';
import { MyRequirementsTable } from '@/components/advisor/MyRequirementsTable';
import { isRequirementBucket } from '@/components/advisor/advisor-meta';
import { RequirementsOversight } from '@/components/requirements/RequirementsOversight';
import { parseOversightParams } from '@/components/requirements/oversight-meta';

export const metadata = { title: 'Requirements | Gezalink Portal' };

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** The roles whose `requirement.reassign` grant is unconditional, so the bulk bar is theirs. */
const BULK_ROLES = ['super_admin', 'city_admin', 'subcity_admin'];

/**
 * `/admin/requirements` (stage-3.md route table) — one route, three audiences:
 *
 * - **advisor**: "My Requirements", every brief they own, most urgent first
 *   (Phase 3.3). `?bucket=` is a dashboard bucket's "see all" link, validated
 *   against the bucket list so an unknown value is the whole list.
 * - **intake**: the `new` / `qualifying` briefs in their cities — the ones that
 *   still need them. Pinned server-side; the status filter is not offered.
 * - **management** (`super_admin`, `city_admin`, `subcity_admin`): everything in
 *   scope, with advisor / sub-city / age filters, a "needs reassignment" view and
 *   bulk reassign (Phase 3.6).
 *
 * The filters are the URL's. Scope is the domain function's (`requirementScopeWhere`
 * inside the query), so a hand-edited `?city=` can only narrow what the viewer's
 * role already reaches.
 */
export default async function RequirementsPage({ searchParams }: PageProps) {
  const { data: actor } = await getMyProfile();
  if (!actor) redirect('/admin');
  const params = await searchParams;

  if (actor.role === 'advisor') {
    const raw = params.bucket;
    const bucket = Array.isArray(raw) ? raw[0] : raw;
    const { data, error } = await getMyRequirements();
    if (error?.code === 'FORBIDDEN') redirect('/admin');
    if (error || !data) {
      return <div className="p-6 text-destructive">Failed to load your requirements: {error?.message}</div>;
    }
    return (
      <div className="mx-auto max-w-6xl space-y-6 py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">My Requirements</h1>
          <p className="text-sm text-muted-foreground">Every requirement you own, most urgent first.</p>
        </div>
        <MyRequirementsTable
          requirements={data}
          advisorId={actor.id}
          initialBucket={isRequirementBucket(bucket) ? bucket : null}
        />
      </div>
    );
  }

  const intakeView = actor.role === 'intake_agent';
  const canBulk = BULK_ROLES.includes(actor.role);
  const filters = parseOversightParams(params);

  const [oversight, advisorsRes, subCitiesRes, citiesRes] = await Promise.all([
    getRequirementsOversight(filters),
    // The picker for the advisor filter and the bulk target. Intake's cell is
    // conditional, so they get no roster and no advisor filter.
    canBulk ? getScopeAdvisors() : Promise.resolve({ data: [], error: null }),
    getIntakeSubCities(),
    actor.role === 'super_admin' ? listCities() : Promise.resolve({ data: [], error: null }),
  ]);

  if (oversight.error?.code === 'FORBIDDEN') redirect('/admin');
  if (oversight.error || !oversight.data) {
    return <div className="p-6 text-destructive">Failed to load requirements: {oversight.error?.message}</div>;
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Requirements</h1>
        <p className="text-sm text-muted-foreground">
          {intakeView
            ? 'Requirements in your cities that are still with intake.'
            : 'Every requirement in your scope, stalest first.'}
        </p>
      </div>
      <RequirementsOversight
        rows={oversight.data.rows}
        truncated={oversight.data.truncated}
        filters={{
          status: filters.status ?? 'open',
          cityId: filters.cityId ?? '',
          subCityId: filters.subCityId ?? '',
          advisorId: filters.advisorId ?? '',
          minAgeDays: filters.minAgeDays ?? null,
          needsReassignment: filters.needsReassignment ?? false,
        }}
        advisors={advisorsRes.data ?? []}
        cities={(citiesRes.data ?? []).map((c: { id: string; name: string }) => ({ id: c.id, name: c.name }))}
        subCities={subCitiesRes.data ?? []}
        canBulk={canBulk}
        intakeView={intakeView}
      />
    </div>
  );
}
