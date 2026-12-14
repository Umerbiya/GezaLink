import { listParkedJobsAction, moveParkedJobsAction } from '@Gezalink/api/modules/admin/actions';

import { BillingPage, BillingUnavailable } from '@/components/billing/BillingPage';
import { Pill } from '@/components/finance/finance-bits';
import { Button } from '@/components/ui/button';
import { when } from '@/lib/finance';

export const metadata = { title: 'Background jobs | Gezalink Portal' };

/** How many parked jobs the page lists; the count in the heading is the true total. */
const LIST_LIMIT = 200;

/**
 * One button press. The id comes from a hidden field the browser could change, so nothing here is trusted: the action asks the matrix
 * (`settings.manage`, Admin only) and SQL checks the role again (`_outbox_replay`). A real failure is thrown so it is never silent; a job
 * another Admin already moved is not a failure (the SQL door skips it).
 */
async function decide(formData: FormData) {
  'use server';
  const id = String(formData.get('id') ?? '');
  const action = formData.get('action') === 'discard' ? 'discard' : 'replay';
  const res = await moveParkedJobsAction({ ids: [id], action });
  if (res.error) throw new Error(res.error.message);
}

export default async function ParkedJobsPage() {
  const res = await listParkedJobsAction({ limit: LIST_LIMIT });
  if (res.error) return <BillingUnavailable what="The parked jobs" code={res.error.code} />;

  const { total, jobs } = res.data;
  return (
    <BillingPage
      title="Background jobs"
      subtitle={
        total === 0
          ? 'Nothing is parked. A job lands here when it keeps failing and the system gives up on it; an alert goes out when one does.'
          : `${total} parked job${total === 1 ? '' : 's'}: each was given up on after its retries, so its work (a notice, an invoice PDF, a review) has not happened. Replay it once the cause is fixed; discard it when the work no longer matters.`
      }
    >
      {jobs.length === 0 ? null : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-3 font-medium">Kind</th>
                <th className="px-4 py-3 font-medium">Attempts</th>
                <th className="px-4 py-3 font-medium">Created</th>
                <th className="px-4 py-3 font-medium">Parked</th>
                <th className="px-4 py-3 font-medium">Last error</th>
                <th className="px-4 py-3 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => (
                <tr key={job.id} className="border-b border-border align-top last:border-0">
                  <td className="px-4 py-3">
                    <span className="font-mono text-xs font-semibold text-foreground">{job.kind}</span>
                    <span className="ml-2 text-xs text-muted-foreground">#{job.id}</span>
                  </td>
                  <td className="px-4 py-3 tabular-nums">{job.attempts}</td>
                  <td className="px-4 py-3 whitespace-nowrap">{when(job.created_at)}</td>
                  <td className="px-4 py-3 whitespace-nowrap">{when(job.parked_at)}</td>
                  <td className="max-w-md px-4 py-3 break-words text-muted-foreground">{job.last_error ?? '—'}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-start gap-2">
                      {job.replayable ? (
                        <form action={decide}>
                          <input type="hidden" name="id" value={job.id} />
                          <input type="hidden" name="action" value="replay" />
                          <Button type="submit" size="sm">
                            Replay
                          </Button>
                        </form>
                      ) : (
                        <Pill tone="neutral" title="No handler is registered for this kind, so running it again would only park it again.">
                          Cannot replay
                        </Pill>
                      )}
                      {/* Discard closes the job for good, so it takes a second step (a <details>, which needs no script). */}
                      <details>
                        <summary className="cursor-pointer rounded-md border border-border px-2.5 py-1 text-sm text-muted-foreground select-none hover:text-foreground">
                          Discard…
                        </summary>
                        <form action={decide} className="mt-2 space-y-2 rounded-md border border-border bg-background p-3">
                          <p className="max-w-56 text-xs text-muted-foreground">The job is closed and never runs. This is recorded in the audit log.</p>
                          <input type="hidden" name="id" value={job.id} />
                          <input type="hidden" name="action" value="discard" />
                          <Button type="submit" size="sm" variant="destructive">
                            Discard job #{job.id}
                          </Button>
                        </form>
                      </details>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {total > jobs.length ? (
        <p className="text-sm text-muted-foreground">
          Showing the {jobs.length} that have been parked longest. Replay or discard some and reload to see the rest.
        </p>
      ) : null}
    </BillingPage>
  );
}
