import { redirect } from 'next/navigation';
import {
  getMyProfile, getPendingContactAttempts, getContactAttemptStats,
  getCallCenterWorkstation, getCallCenterSubCities, getUnifiedInboxRows,
} from '@Gezalink/api';
import { ContactAttemptQueue } from '@/components/call-center/ContactAttemptQueue';
import { UnifiedInboxQueue } from '@/components/call-center/UnifiedInboxQueue';
import { CallCenterHub } from '@/components/call-center/CallCenterHub';

export const metadata = { title: 'Call Center | Gezalink Portal' };

/**
 * `?tab=all` (Phase 2 — docs/callcenter/sep_25_implementationplan.md §5 Phase 2)
 * switches this SAME route from the Call Requests queue to the unified inbox,
 * rather than minting `/admin/call-center/inbox` — see CallCenterHub's own
 * header comment for why. Read server-side, Next's async `searchParams` prop,
 * so the tab is linkable/refreshable and so CallCenterHub never has to call
 * `useSearchParams` itself (which would force a Suspense boundary onto all nine
 * pages that render that chrome).
 */
interface PageProps {
  searchParams: Promise<{ tab?: string | string[] }>;
}

export default async function CallCenterPage({ searchParams }: PageProps) {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'call_center_agent'].includes(actor.role)) redirect('/admin');

  const { tab } = await searchParams;
  const isAll = (Array.isArray(tab) ? tab[0] : tab) === 'all';

  const [hubRes, subCityRes] = await Promise.all([
    // One call behind the banner and all five tab counts (Phase 6) — the four
    // other queues no longer each need their own stats fetch here.
    getCallCenterWorkstation(),
    getCallCenterSubCities(),
  ]);

  if (isAll) {
    const inboxRes = await getUnifiedInboxRows({ sort: 'newest' });
    if (inboxRes.error) {
      return <div className="p-6 text-destructive">Failed to load the inbox: {inboxRes.error.message}</div>;
    }
    return (
      <div className="max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2 space-y-6">
        <CallCenterHub summary={hubRes.data} activeTab="all" role={actor.role} />
        <UnifiedInboxQueue
          initialRows={inboxRes.data ?? []}
          initialNextCursor={inboxRes.nextCursor}
          subCities={subCityRes.data ?? []}
        />
      </div>
    );
  }

  const [res, statsRes] = await Promise.all([
    getPendingContactAttempts({ sort: 'newest' }),
    getContactAttemptStats(),
  ]);
  if (res.error) {
    return <div className="p-6 text-destructive">Failed to load the queue: {res.error.message}</div>;
  }

  return (
    <div className="max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2 space-y-6">
      <CallCenterHub summary={hubRes.data} role={actor.role} />
      <ContactAttemptQueue
        initialRows={res.data ?? []}
        initialNextCursor={res.nextCursor}
        stats={statsRes.data ?? { pending: 0, expiringSoon: 0, highValue: 0 }}
        subCities={subCityRes.data ?? []}
      />
    </div>
  );
}
