import Link from 'next/link';
import type { ShowingRow } from '@Gezalink/api/domain/showings';

import { requirementHref } from '@/components/advisor/advisor-meta';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import {
  formatShowingWhen,
  SHOWING_CANCEL_REASON_LABELS,
  SHOWING_OUTCOME_LABELS,
  SHOWING_STATUS_FILTERS,
  SHOWING_STATUS_LABELS,
  ShowingStatusBadge,
} from './showing-meta';

/**
 * Showing oversight (stage-3.md Phase 3.5): who is running what, and what came of
 * it. Columns are the requirement's customer, the listing, the **executor**
 * (assigned) and **executed by** (who actually ran it — they differ after a
 * reassignment), status and outcome. There are no dispatch buttons: a showing is
 * booked from its requirement and run by its executor; this screen watches.
 */
export function ShowingsOversight({
  showings, status, viewerId,
}: {
  showings: ShowingRow[];
  status: string | undefined;
  viewerId: string;
}) {
  const tab = (value: string | undefined, label: string) => (
    <Link
      key={label}
      href={value ? `/admin/showings?status=${value}` : '/admin/showings'}
      className={cn(
        'rounded-full border px-3 py-1 text-sm',
        status === value ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-muted-foreground hover:bg-muted',
      )}
    >
      {label}
    </Link>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {tab(undefined, 'All')}
        {SHOWING_STATUS_FILTERS.map((s) => tab(s, SHOWING_STATUS_LABELS[s]))}
      </div>

      <Card className="shadow-none">
        <CardContent className="pt-6">
          {showings.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No showings match.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Customer</th>
                    <th className="py-2 pr-3 font-medium">Listing</th>
                    <th className="py-2 pr-3 font-medium">When</th>
                    <th className="py-2 pr-3 font-medium">Executor</th>
                    <th className="py-2 pr-3 font-medium">Executed by</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 font-medium" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {showings.map((s) => (
                    <tr key={s.id} className="align-top">
                      <td className="py-2 pr-3">
                        {s.requirementId ? (
                          <Link href={requirementHref(s.requirementId, 'showings')} className="font-medium text-primary hover:underline">
                            {s.customer?.name || 'Customer'}
                          </Link>
                        ) : (
                          <span className="font-medium">{s.customer?.name || 'Customer'}</span>
                        )}
                        {s.advisor ? <p className="text-xs text-muted-foreground">Advisor {s.advisor.name}</p> : null}
                      </td>
                      <td className="py-2 pr-3">
                        <Link href={`/admin/listings/${s.listing.id}`} className="hover:underline">{s.listing.title}</Link>
                      </td>
                      <td className="whitespace-nowrap py-2 pr-3">{formatShowingWhen(s.scheduledAt)}</td>
                      <td className="py-2 pr-3">
                        {s.executor?.name ?? '—'}
                        {s.executor?.id === viewerId ? <Badge variant="outline" className="ml-1.5">You</Badge> : null}
                      </td>
                      <td className="py-2 pr-3">{s.executedBy?.name ?? '—'}</td>
                      <td className="py-2 pr-3">
                        {s.status ? <ShowingStatusBadge status={s.status} /> : '—'}
                        {s.outcome ? (
                          <p className="mt-1 text-xs text-muted-foreground">{SHOWING_OUTCOME_LABELS[s.outcome] ?? s.outcome}</p>
                        ) : null}
                        {s.status === 'cancelled' && s.cancelReason ? (
                          <p className="mt-1 text-xs text-muted-foreground">{SHOWING_CANCEL_REASON_LABELS[s.cancelReason] ?? s.cancelReason}</p>
                        ) : null}
                        {s.suspiciousLocation ? <p className="mt-1 text-xs text-amber-600">Location not verified</p> : null}
                      </td>
                      <td className="py-2 text-right">
                        <Link href={`/admin/showings/${s.id}`} className="text-sm font-medium text-primary hover:underline">Open</Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
