'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  getSchedulingContext,
  type LeadForQualification,
  type SchedulingContext,
} from '@Gezalink/api';
import { SchedulingView } from '@/components/call-center/SchedulingView';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { CalendarCheck, Loader2, RefreshCcw } from 'lucide-react';

const fmtWhen = (d: Date | string) =>
  new Date(d).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });

/**
 * Embedded 3rd tab of the Lead workflow. Only the `availability_confirmed`
 * window is bookable — before that, the tab is locked by the caller; after a
 * showing exists, this renders a read-only summary instead of re-fetching a
 * calendar the backend will reject (getSchedulingContext requires the exact
 * `availability_confirmed` status).
 */
export function ScheduleStep({ lead, onBooked }: { lead: LeadForQualification; onBooked: () => void }) {
  const router = useRouter();
  const bookable = lead.status === 'availability_confirmed';
  const [context, setContext] = useState<SchedulingContext | null>(null);
  const [error, setError] = useState<string | null>(null);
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

  if (lead.status === 'showing_scheduled') {
    return (
      <Card className="bg-card border-border shadow-none max-w-2xl">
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
            </div>
          </div>
          <Link href={`/dashboard/call-center/lead/${lead.id}/reschedule`}>
            <Button variant="outline" size="sm"><RefreshCcw className="h-3.5 w-3.5" /> Reschedule</Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  if (!bookable) {
    return (
      <Card className="bg-card border-border shadow-none max-w-2xl">
        <CardContent className="p-6 text-sm text-muted-foreground">
          Nothing to schedule yet — confirm availability first.
        </CardContent>
      </Card>
    );
  }

  if (loading) {
    return (
      <Card className="bg-card border-border shadow-none max-w-2xl">
        <CardContent className="flex items-center justify-center gap-2 p-10 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading the rep&rsquo;s calendar…
        </CardContent>
      </Card>
    );
  }

  if (error || !context) {
    return (
      <Card className="bg-card border-border shadow-none max-w-2xl">
        <CardContent className="p-6 text-sm text-destructive">{error ?? 'Could not load the calendar.'}</CardContent>
      </Card>
    );
  }

  return (
    <SchedulingView
      leadId={lead.id}
      context={context}
      embedded
      onBooked={() => {
        router.refresh();
        onBooked();
      }}
    />
  );
}
