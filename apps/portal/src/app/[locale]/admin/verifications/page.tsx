import { getVerificationCountsAction, listVerificationQueueAction } from '@Gezalink/api/modules/identity/actions';
import { VerificationQueueView } from '@/components/verifications/VerificationQueueView';
import { parsePage } from '@/lib/moderation';
import { parseKind, parseVerificationTab } from '@/lib/verifications';

export const metadata = { title: 'Verifications | Gezalink Portal' };

export default async function VerificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; kind?: string; page?: string }>;
}) {
  const sp = await searchParams;
  const tab = parseVerificationTab(sp.tab);
  const kind = parseKind(sp.kind);
  const page = parsePage(sp.page);

  const [queue, counts] = await Promise.all([listVerificationQueueAction({ tab, kind, page }), getVerificationCountsAction()]);

  if (queue.error || counts.error) {
    const code = (queue.error ?? counts.error)?.code;
    return (
      <div className="mx-auto max-w-3xl py-10 text-center">
        <p className="text-sm font-medium text-foreground">The verification queue could not be loaded.</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {code === 'FORBIDDEN' || code === 'ASSIGNMENT_BLOCKED' ? 'Your account cannot review verifications right now.' : 'Try again in a moment.'}
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl animate-in fade-in slide-in-from-bottom-4 py-2 duration-500">
      <VerificationQueueView queue={queue.data} counts={counts.data} tab={tab} kind={kind} />
    </div>
  );
}
