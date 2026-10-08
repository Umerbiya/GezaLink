'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { ShowingRow } from '@Gezalink/api/domain/showings';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { BookShowingStep } from '@/components/showings/BookShowingStep';
import { CancelShowingDialog } from '@/components/showings/CancelShowingDialog';
import type { BookMode } from '@/components/showings/BookShowingView';
import { fieldShowingHref } from '@/components/advisor/advisor-meta';
import { SHOWING_BEFORE_START, SHOWING_STATUS_LABEL } from './requirement-meta';
import type { ShortlistItem } from './MatchingTab';

export interface ShowingsCan {
  book: boolean;
  assignExecutor: boolean;
  reschedule: boolean;
  cancel: boolean;
}

type Flow =
  | { mode: BookMode; title: string; listingId: string; currentExecutorId?: string | null }
  | null;

const fmtWhen = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) : 'Not scheduled';

/**
 * Showings tab (stage-3.md Phase 3.4, D6): the requirement's showings with the
 * **executor** (assigned) and **executed by** (who actually ran it) columns, and
 * the booking actions.
 *
 * "Conduct showing" appears only for the assigned executor — execution is an
 * assignment, not a role, and the advisor does not get it on someone else's
 * showing. Changing the executor, rescheduling and cancelling are offered before
 * the visit starts; the domain refuses them after (`executor_frozen`).
 */
export function ShowingsTab({
  requirementId, showings, shortlist, can, viewerId, closed,
}: {
  requirementId: string;
  showings: ShowingRow[];
  shortlist: ShortlistItem[];
  can: ShowingsCan;
  viewerId: string;
  closed: boolean;
}) {
  const [flow, setFlow] = useState<Flow>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);

  const liveListings = new Set(showings.filter((s) => s.status && !['cancelled', 'no_show'].includes(s.status)).map((s) => s.listing.id));
  const bookable = shortlist.filter((s) => s.status !== 'rejected' && s.status !== 'unavailable' && !liveListings.has(s.listingId));

  return (
    <div className="space-y-5">
      <Card className="shadow-none">
        <CardHeader className="pb-2"><CardTitle className="text-base">Showings <span className="text-sm font-normal text-muted-foreground">{showings.length}</span></CardTitle></CardHeader>
        <CardContent>
          {showings.length === 0 ? <p className="text-sm text-muted-foreground">No showings yet.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Listing</th>
                    <th className="py-2 pr-3 font-medium">When</th>
                    <th className="py-2 pr-3 font-medium">Executor</th>
                    <th className="py-2 pr-3 font-medium">Executed by</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 font-medium" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {showings.map((s) => {
                    const isExecutor = s.executor?.id === viewerId;
                    const beforeStart = !!s.status && SHOWING_BEFORE_START.includes(s.status);
                    const live = s.status === 'confirmed' || s.status === 'in_progress';
                    return (
                      <tr key={s.id} className="align-top">
                        <td className="py-2 pr-3"><Link href={`/admin/listings/${s.listing.id}`} className="font-medium text-primary hover:underline">{s.listing.title}</Link></td>
                        <td className="py-2 pr-3 whitespace-nowrap">{fmtWhen(s.scheduledAt)}</td>
                        <td className="py-2 pr-3">{s.executor?.name ?? '—'}</td>
                        <td className="py-2 pr-3">{s.executedBy?.name ?? '—'}</td>
                        <td className="py-2 pr-3">
                          <Badge variant="outline">{SHOWING_STATUS_LABEL[s.status ?? ''] ?? s.status ?? '—'}</Badge>
                          {s.outcome && <span className="ml-1.5 text-xs capitalize text-muted-foreground">{s.outcome.replace(/_/g, ' ')}</span>}
                        </td>
                        <td className="py-2">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {isExecutor && live && (
                              <Link href={fieldShowingHref(s.id)}><Button size="sm">Conduct showing</Button></Link>
                            )}
                            {!closed && beforeStart && (can.assignExecutor || isExecutor) && (
                              <Button size="sm" variant="outline" onClick={() => setFlow({ mode: { kind: 'executor', showingId: s.id, currentSlotKey: null }, title: 'Change executor', listingId: s.listing.id })}>Change executor</Button>
                            )}
                            {!closed && beforeStart && (can.reschedule || isExecutor) && (
                              <Button size="sm" variant="outline" onClick={() => setFlow({ mode: { kind: 'reschedule', showingId: s.id, currentSlotKey: null }, title: 'Reschedule', listingId: s.listing.id, currentExecutorId: s.executor?.id ?? null })}>Reschedule</Button>
                            )}
                            {!closed && beforeStart && (can.cancel || isExecutor) && (
                              <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setCancelling(s.id)}>Cancel</Button>
                            )}
                            <Link href={`/admin/showings/${s.id}`}><Button size="sm" variant="ghost">Details</Button></Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {can.book && !closed && (
        <Card className="shadow-none">
          <CardHeader className="pb-2"><CardTitle className="text-base">Book a showing</CardTitle></CardHeader>
          <CardContent>
            {bookable.length === 0 ? (
              <p className="text-sm text-muted-foreground">Every shortlisted listing already has a showing, or none is still in play. Suggest more on the Matching tab.</p>
            ) : (
              <ul className="divide-y divide-border">
                {bookable.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span className="min-w-0 truncate font-medium">{s.title}</span>
                    <Button size="sm" variant="outline" onClick={() => setFlow({ mode: { kind: 'book', requirementId, listingId: s.listingId }, title: `Book — ${s.title}`, listingId: s.listingId })}>Book showing</Button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      <Dialog open={flow !== null} onOpenChange={(o) => { if (!o) setFlow(null); }}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto border-border bg-background text-foreground">
          <DialogHeader><DialogTitle>{flow?.title}</DialogTitle></DialogHeader>
          {flow && (
            <BookShowingStep
              key={`${flow.mode.kind}:${flow.listingId}`}
              mode={flow.mode}
              requirementId={requirementId}
              listingId={flow.listingId}
              currentExecutorId={flow.currentExecutorId}
              onDone={() => setFlow(null)}
            />
          )}
        </DialogContent>
      </Dialog>
      {cancelling && <CancelShowingDialog showingId={cancelling} open onOpenChange={(o) => { if (!o) setCancelling(null); }} />}
    </div>
  );
}
