import { redirect } from 'next/navigation';
import { getIntakeDashboard, getIntakeInbox, getIntakeSubCities } from '@Gezalink/api/actions/intake';
import { IntakeDashboard } from '@/components/intake/IntakeDashboard';
import { IntakeInbox } from '@/components/intake/IntakeInbox';
import { LogInboundInquiryDialog } from '@/components/intake/LogInboundInquiryDialog';
import { filtersForView, parseInboxView } from '@/components/intake/intake-meta';

export const metadata = { title: 'Intake | Gezalink Portal' };

interface PageProps {
  searchParams: Promise<{ view?: string | string[] }>;
}

/**
 * The intake home (stage-3.md Phase 3.2): count tiles over the inbox they filter.
 *
 * Access is the action's, not this page's — `getIntakeDashboard` is gated on the
 * one permission matrix, and `route-rules.ts` is only the coarse door in front.
 * A role the matrix refuses lands back on `/admin` rather than on an error, the
 * way every other role-gated admin page does.
 *
 * `?view=` is the tile that was clicked. It is read server-side (Next's async
 * `searchParams`) so a tile is a plain, linkable, refreshable URL and the inbox
 * never needs `useSearchParams` — which would force a Suspense boundary onto the
 * page.
 */
export default async function IntakePage({ searchParams }: PageProps) {
  const { view: rawView } = await searchParams;
  const view = parseInboxView(rawView);

  const [dashboardRes, inboxRes, subCitiesRes] = await Promise.all([
    getIntakeDashboard(),
    getIntakeInbox(filtersForView(view)),
    getIntakeSubCities(),
  ]);

  if (dashboardRes.error?.code === 'FORBIDDEN') redirect('/admin');
  if (dashboardRes.error || !dashboardRes.data) {
    return <div className="p-6 text-destructive">Failed to load intake: {dashboardRes.error?.message}</div>;
  }
  if (inboxRes.error || !inboxRes.data) {
    return <div className="p-6 text-destructive">Failed to load the inbox: {inboxRes.error?.message}</div>;
  }
  const subCities = subCitiesRes.data ?? [];

  return (
    <div className="mx-auto max-w-6xl space-y-6 py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Intake</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Everyone waiting on us — new contacts to identify and requirements to qualify, most overdue first.
          </p>
        </div>
        <LogInboundInquiryDialog subCities={subCities} />
      </div>

      <IntakeDashboard dashboard={dashboardRes.data} activeView={view} />

      {/* Keyed on the view so choosing a tile resets the narrowers underneath it. */}
      <IntakeInbox
        key={view}
        view={view}
        initialRows={inboxRes.data.rows}
        initialNextCursor={inboxRes.data.nextCursor}
        initialTotal={inboxRes.data.total}
        subCities={subCities}
      />
    </div>
  );
}
