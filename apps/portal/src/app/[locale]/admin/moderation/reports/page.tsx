import { getListingReports } from '@Gezalink/api';
import { listReportedConversationsAction } from '@Gezalink/api/modules/engagement/actions';
import { ConversationReportsQueue, ReportKindNav } from '@/components/moderation/ConversationReportsQueue';
import { ReportsQueue } from '@/components/moderation/ReportsQueue';
import { countReports, parseReportKind, parseReportTab } from '@/lib/reports';

export const metadata = { title: 'Reports | Gezalink Portal' };

export default async function ModerationReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; kind?: string; cursor?: string }>;
}) {
  const sp = await searchParams;
  const kind = parseReportKind(sp.kind);

  if (kind === 'chat') {
    const { data, error } = await listReportedConversationsAction();
    return (
      <div className="mx-auto max-w-5xl animate-in fade-in slide-in-from-bottom-4 space-y-6 py-2 duration-500">
        <ReportKindNav kind="chat" chatCount={data ? data.items.length : null} />
        {error || !data ? (
          <div className="py-10 text-center">
            <p className="text-sm font-medium text-foreground">The reported conversations could not be loaded.</p>
            <p className="mt-1 text-sm text-muted-foreground">Try again in a moment.</p>
          </div>
        ) : (
          <ConversationReportsQueue items={data.items} />
        )}
      </div>
    );
  }

  const tab = parseReportTab(sp.status);
  const cursor = typeof sp.cursor === 'string' && sp.cursor ? sp.cursor : undefined;
  const [{ data: reports, nextCursor, counts, error }, chat] = await Promise.all([
    getListingReports({ status: tab, cursor }),
    listReportedConversationsAction(),
  ]);

  if (error || !reports) {
    return (
      <div className="mx-auto max-w-3xl py-10 text-center">
        <p className="text-sm font-medium text-foreground">The reports could not be loaded.</p>
        <p className="mt-1 text-sm text-muted-foreground">Try again in a moment.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl animate-in fade-in slide-in-from-bottom-4 space-y-6 py-2 duration-500">
      <ReportKindNav kind="listings" chatCount={chat.data ? chat.data.items.length : null} />
      <ReportsQueue reports={reports} counts={countReports(counts)} tab={tab} nextCursor={nextCursor} paged={Boolean(cursor)} />
    </div>
  );
}
