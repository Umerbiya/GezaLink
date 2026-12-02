import { getModerationCountsAction, listModerationQueueAction } from '@Gezalink/api/modules/listings/actions';
import { ModerationQueueView } from '@/components/moderation/ModerationQueueView';
import { parsePage, parseTab } from '@/lib/moderation';

export const metadata = { title: 'Listing moderation | Gezalink Portal' };

export default async function ModerationListingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; page?: string }>;
}) {
  const sp = await searchParams;
  const tab = parseTab(sp.tab);
  const page = parsePage(sp.page);

  const [queue, counts] = await Promise.all([listModerationQueueAction({ tab, page }), getModerationCountsAction()]);

  if (queue.error || counts.error) {
    const code = (queue.error ?? counts.error)?.code;
    return (
      <div className="mx-auto max-w-3xl py-10 text-center">
        <p className="text-sm font-medium text-foreground">The moderation queue could not be loaded.</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {code === 'FORBIDDEN' || code === 'ASSIGNMENT_BLOCKED'
            ? 'Your account cannot moderate listings right now.'
            : 'Try again in a moment.'}
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl animate-in fade-in slide-in-from-bottom-4 py-2 duration-500">
      <ModerationQueueView queue={queue.data} counts={counts.data} tab={tab} />
    </div>
  );
}
