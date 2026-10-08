'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { ShowingWorkspace } from '@Gezalink/api/domain/showings';
import { ShieldAlert } from 'lucide-react';

import { requirementHref } from '@/components/advisor/advisor-meta';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { BookShowingStep } from './BookShowingStep';
import { CancelShowingDialog } from './CancelShowingDialog';
import { FlagBypassDialog } from './FlagBypassDialog';
import {
  formatShowingWhen,
  SHOWING_CANCEL_REASON_LABELS,
  SHOWING_OUTCOME_LABELS,
  ShowingStatusBadge,
} from './showing-meta';
import type { BookMode } from './BookShowingView';

const BEFORE_START = ['requested', 'confirmed'];

type Flow = { mode: BookMode; title: string } | null;

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-border py-2 text-sm last:border-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium text-foreground">{children}</dd>
    </div>
  );
}

/**
 * One showing, read-only (stage-3.md Phase 3.5). The executor's controls — start,
 * code, outcome, no-show — are not here: they are the field screen
 * (`ShowingExecution`), shown only when the viewer *is* the assigned executor. This
 * page is the oversight view, and what it offers beyond reading is what the matrix
 * grants this viewer against this showing (`workspace.can`): change the executor or
 * reschedule before the visit starts, cancel, and flag a suspected bypass.
 *
 * `super_admin` can cancel or reassign — never run the visit — which is why
 * `isExecutor` is the matrix's answer rather than a role check.
 */
export function ShowingDetail({ showing }: { showing: ShowingWorkspace }) {
  const [flow, setFlow] = useState<Flow>(null);
  const [cancelling, setCancelling] = useState(false);
  const [flagging, setFlagging] = useState(false);

  const status = showing.status;
  const beforeStart = !!status && BEFORE_START.includes(status);
  const canMove = beforeStart && !!showing.requirementId && !!showing.executor;
  const executorId = showing.executor?.id ?? null;

  return (
    <div className="space-y-5">
      <Card className="shadow-none">
        <CardHeader className="border-b border-border pb-4">
          <div className="flex items-center justify-between gap-3">
            <CardTitle className="text-lg font-medium">Showing</CardTitle>
            {status ? <ShowingStatusBadge status={status} /> : null}
          </div>
        </CardHeader>
        <CardContent className="pt-4">
          <dl>
            <Row label="Listing">
              <Link href={`/admin/listings/${showing.listing.id}`} className="text-primary hover:underline">{showing.listing.title}</Link>
            </Row>
            <Row label="Customer">
              {showing.requirementId ? (
                <Link href={requirementHref(showing.requirementId, 'showings')} className="text-primary hover:underline">
                  {showing.customer?.name || 'Customer'}
                </Link>
              ) : (
                showing.customer?.name || 'Customer'
              )}
            </Row>
            <Row label="Advisor">{showing.advisor?.name ?? '—'}</Row>
            <Row label="When">{formatShowingWhen(showing.scheduledAt)}</Row>
            <Row label="Executor">{showing.executor?.name ?? '—'}{showing.isExecutor ? <Badge variant="outline" className="ml-1.5">You</Badge> : null}</Row>
            <Row label="Executed by">{showing.executedBy?.name ?? '—'}</Row>
            {showing.startedAt ? <Row label="Started">{new Date(showing.startedAt).toLocaleString()}</Row> : null}
            {showing.outcome ? <Row label="Outcome">{SHOWING_OUTCOME_LABELS[showing.outcome] ?? showing.outcome}</Row> : null}
            {showing.cancelReason ? <Row label="Cancelled because">{SHOWING_CANCEL_REASON_LABELS[showing.cancelReason] ?? showing.cancelReason}</Row> : null}
            {showing.suspiciousLocation ? <Row label="Location"><span className="text-amber-600">Not verified at start</span></Row> : null}
          </dl>
          {showing.bypassFlagged ? (
            <p className="mt-3 flex items-center gap-1.5 text-sm text-destructive">
              <ShieldAlert className="h-4 w-4" /> A suspected bypass has been flagged on this showing.
            </p>
          ) : null}
          {!showing.isExecutor ? (
            <p className="mt-4 rounded border border-border/60 bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
              Only the assigned executor can start, verify or complete a showing — from{' '}
              <Link href={`/admin/schedule/showings/${showing.id}`} className="font-medium text-primary hover:underline">the field screen</Link>.
              This page is oversight.
            </p>
          ) : null}
        </CardContent>
      </Card>

      {(canMove && (showing.can.assignExecutor || showing.can.reschedule)) || showing.can.cancel || (showing.can.flagBypass && !showing.bypassFlagged) ? (
        <Card className="shadow-none">
          <CardHeader className="pb-2"><CardTitle className="text-base">Manage</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {canMove && showing.can.assignExecutor && (
              <Button variant="outline" onClick={() => setFlow({ mode: { kind: 'executor', showingId: showing.id, currentSlotKey: null }, title: 'Change executor' })}>
                Change executor
              </Button>
            )}
            {canMove && showing.can.reschedule && (
              <Button variant="outline" onClick={() => setFlow({ mode: { kind: 'reschedule', showingId: showing.id, currentSlotKey: null }, title: 'Reschedule' })}>
                Reschedule
              </Button>
            )}
            {beforeStart && showing.can.cancel && (
              <Button variant="outline" className="text-destructive" onClick={() => setCancelling(true)}>Cancel showing</Button>
            )}
            {showing.can.flagBypass && !showing.bypassFlagged && (
              <Button variant="outline" className="border-destructive/30 text-destructive hover:bg-destructive/10" onClick={() => setFlagging(true)}>
                <ShieldAlert className="h-4 w-4" /> Flag suspected bypass
              </Button>
            )}
          </CardContent>
        </Card>
      ) : null}

      <Dialog open={flow !== null} onOpenChange={(o) => { if (!o) setFlow(null); }}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto border-border bg-background text-foreground">
          <DialogHeader><DialogTitle>{flow?.title}</DialogTitle></DialogHeader>
          {flow && showing.requirementId && (
            <BookShowingStep
              key={flow.mode.kind}
              mode={flow.mode}
              requirementId={showing.requirementId}
              listingId={showing.listing.id}
              currentExecutorId={executorId}
              onDone={() => setFlow(null)}
            />
          )}
        </DialogContent>
      </Dialog>
      {cancelling && <CancelShowingDialog showingId={showing.id} open onOpenChange={(o) => { if (!o) setCancelling(false); }} />}
      {flagging && <FlagBypassDialog showingId={showing.id} open onOpenChange={(o) => { if (!o) setFlagging(false); }} />}
    </div>
  );
}
