'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  getSchedulingContext,
  getRescheduleContext,
  type LeadForQualification,
  type SchedulingContext,
} from '@Gezalink/api';
import { SchedulingView } from '@/components/call-center/SchedulingView';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { CalendarCheck, Loader2, RefreshCcw, Lock } from 'lucide-react';

const fmtWhen = (d: Date | string) =>
  new Date(d).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });

/**
 * Embedded 3rd tab of the Lead workflow — booking AND rebooking.
 *
 * Only the `availability_confirmed` window is bookable; before that the tab is
 * locked by the caller. Once a showing exists this renders its summary, and
 * moving it happens right here (Phase 6): rescheduling used to be a separate
 * `/lead/[leadId]/reschedule` route, which meant the operator left the workflow
 * mid-call, and on a lead with no movable showing that route redirected them
 * straight back — a dead end reachable from two different buttons. The route is
 * gone; this is the only way in, and the button that opens it only appears when
 * there is genuinely something to move.
 */
export function ScheduleStep({
  lead,
  onBooked,
}: {
  lead: LeadForQualification;
  onBooked: () => void;
}) {
  const router = useRouter();
  const bookable = lead.status === 'availability_confirmed';
  const scheduled = lead.status === 'showing_scheduled';
  // Stage 7.5.1: a showing can only be moved while it is live and the tenant has
  // not yet been verified on site — the same gate the availability step applies.
  const canReschedule = scheduled && lead.showing_status === 'scheduled' && !lead.showing_code_verified;

  const [context, setContext] = useState<SchedulingContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rescheduling, setRescheduling] = useState<{ showingId: string; currentSlotKey: string | null } | null>(null);
  const [loadingReschedule, startReschedule] = useTransition();
  const loading = bookable && !context && !error;

  useEffect(() => {
    if (!bookable) return;
    let cancelled = false;
    void getSchedulingContext(lead.id).then((res) => {
      if (cancelled) return;
      if (res.error) { setError(res.error.message); return; }
      setContext(res.data);
    });
    return () => { cancelled = true; };
  }, [bookable, lead.id]);

  const openReschedule = () => {
    setError(null);
    startReschedule(async () => {
      const res = await getRescheduleContext(lead.id);
      if (res.error || !res.data) { setError(res.error?.message ?? 'Could not load the calendar.'); return; }
      const data = res.data;
      // The assignee is already fixed to the rep who holds this showing, so it is
      // never a fallback here — the same adaptation the deleted route performed.
      setContext({
        escalate: false,
        reason: null,
        assignee: { name: data.assignee.name, role: data.assignee.role, isFallback: false, fallbackReason: null },
        slots: data.slots,
        lead: data.lead,
      });
      setRescheduling({ showingId: data.showingId, currentSlotKey: data.currentSlotKey });
    });
  };

  if (scheduled && !rescheduling) {
    return (
      <Card className="max-w-2xl border-border bg-card shadow-none">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
              <CalendarCheck className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-medium text-foreground">Showing already booked</p>
              {lead.showing_scheduled_at && (
                <p className="text-sm text-muted-foreground">{fmtWhen(lead.showing_scheduled_at)}</p>
              )}
              {!canReschedule && (
                <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Lock className="h-3 w-3" />
                  {lead.showing_code_verified
                    ? 'The tenant has been verified at this property — it can no longer be moved.'
                    : 'This showing is no longer movable.'}
                </p>
              )}
            </div>
          </div>
          {canReschedule && (
            <Button variant="outline" size="sm" onClick={openReschedule} disabled={loadingReschedule}>
              {loadingReschedule ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCcw className="h-3.5 w-3.5" />}
              Reschedule
            </Button>
          )}
          {error && <p className="w-full text-sm text-destructive">{error}</p>}
        </CardContent>
      </Card>
    );
  }

  if (!bookable && !rescheduling) {
    return (
      <Card className="max-w-2xl border-border bg-card shadow-none">
        <CardContent className="p-6 text-sm text-muted-foreground">
          Nothing to schedule yet — confirm availability first.
        </CardContent>
      </Card>
    );
  }

  if (loading) {
    return (
      <Card className="max-w-2xl border-border bg-card shadow-none">
        <CardContent className="flex items-center justify-center gap-2 p-10 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading the rep&rsquo;s calendar…
        </CardContent>
      </Card>
    );
  }

  if (error || !context) {
    return (
      <Card className="max-w-2xl border-border bg-card shadow-none">
        <CardContent className="p-6 text-sm text-destructive">{error ?? 'Could not load the calendar.'}</CardContent>
      </Card>
    );
  }

  return (
    <SchedulingView
      leadId={lead.id}
      context={context}
      reschedule={rescheduling ?? undefined}
      onBooked={() => {
        setRescheduling(null);
        router.refresh();
        onBooked();
      }}
    />
  );
}
