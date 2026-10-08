import { redirect } from 'next/navigation';
import { getFollowUpQueue } from '@Gezalink/api/actions/advisor';
import { FollowUpQueuePanel } from '@/components/follow-ups/FollowUpQueuePanel';

export const metadata = { title: 'Follow-ups | Gezalink Portal' };

/**
 *
 * Access is the action's: `getFollowUpQueue` asks the permission matrix, and
 * `route-rules.ts` is only the coarse door in front.
 */
export default async function FollowUpsPage() {
  const [overdue, dueNow, today, upcoming] = await Promise.all([
    getFollowUpQueue('overdue'),
    getFollowUpQueue('due_now'),
    getFollowUpQueue('today'),
    getFollowUpQueue('upcoming'),
  ]);

  if ([overdue, dueNow, today, upcoming].some((r) => r.error?.code === 'FORBIDDEN')) redirect('/admin');
  const failed = [overdue, dueNow, today, upcoming].find((r) => r.error || !r.data);
  if (failed) {
    return <div className="p-6 text-destructive">Failed to load your follow-ups: {failed.error?.message}</div>;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Follow-ups</h1>
        <p className="text-sm text-muted-foreground">Every call you promised to make, across every requirement.</p>
      </div>
      <FollowUpQueuePanel
        queue={{
          overdue: overdue.data!,
          dueNow: dueNow.data!,
          today: today.data!,
          upcoming: upcoming.data!,
        }}
      />
    </div>
  );
}
