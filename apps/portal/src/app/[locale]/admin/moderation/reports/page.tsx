import { getListingReports } from '@Gezalink/api';
import { ReportsQueue } from '@/components/moderation/ReportsQueue';
import { countReports, parseReportTab } from '@/lib/reports';

export const metadata = { title: 'Listing reports | Gezalink Portal' };

export default async function ModerationReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const sp = await searchParams;
  const tab = parseReportTab(sp.status);
  const { data: reports, error } = await getListingReports();

  if (error || !reports) {
    return (
      <div className="mx-auto max-w-3xl py-10 text-center">
        <p className="text-sm font-medium text-foreground">The reports could not be loaded.</p>
        <p className="mt-1 text-sm text-muted-foreground">Try again in a moment.</p>
      </div>
    );
  }

  const shown = tab === 'all' ? reports : reports.filter((r) => r.status === tab);
  return (
    <div className="mx-auto max-w-5xl animate-in fade-in slide-in-from-bottom-4 py-2 duration-500">
      <ReportsQueue reports={shown} counts={countReports(reports)} tab={tab} />
    </div>
  );
}
