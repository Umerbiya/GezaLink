'use client';

import React, { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createShowing, type SchedulingContext } from '@Gezalink/api';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { ArrowLeft, AlertTriangle, CheckCircle2, Loader2, Lock, UserRound, ShieldAlert } from 'lucide-react';

type Slot = Exclude<SchedulingContext, { escalate: true }>['slots'][number];
type SlotState = Slot['state'];

const fmtDayFull = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
const fmtTime = (d: Date) =>
  new Date(d).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });

const SLOT_META: Record<SlotState, { label: string; dot: string; chip: string }> = {
  available: { label: 'Available', dot: 'bg-emerald-500', chip: 'text-emerald-600 dark:text-emerald-400' },
  showing_scheduled: { label: 'Showing booked', dot: 'bg-rose-500', chip: 'text-rose-600 dark:text-rose-400' },
  personal_time: { label: 'Personal time', dot: 'bg-amber-500', chip: 'text-amber-600 dark:text-amber-400' },
  company_activity: { label: 'Company activity', dot: 'bg-sky-500', chip: 'text-sky-600 dark:text-sky-400' },
};

const roleLabel = (r: string) => r.replace(/_/g, ' ');

export function SchedulingView({ leadId, context }: { leadId: string; context: SchedulingContext }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Slot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();

  const byDay = useMemo(() => {
    if (context.escalate) return [] as Array<[string, Slot[]]>;
    const groups = new Map<string, Slot[]>();
    for (const s of context.slots) {
      const arr = groups.get(s.date) ?? [];
      arr.push(s);
      groups.set(s.date, arr);
    }
    return [...groups.entries()];
  }, [context]);

  const totalAvailable = context.escalate ? 0 : context.slots.filter((s) => s.schedulable).length;

  const book = () => {
    if (!selected) return;
    setError(null);
    startTransition(async () => {
      const res = await createShowing(leadId, selected.key);
      if (res.error) {
        setError(res.error.message);
        setSelected(null);
        return;
      }
      setDone(true);
      setSelected(null);
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Link href={`/dashboard/call-center/lead/${leadId}`}>
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-5 w-5" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Schedule a showing</h1>
          <p className="text-sm text-muted-foreground">{context.lead.listing_title}</p>
        </div>
      </div>

      {done ? (
        <Card className="max-w-lg border-emerald-500/30 bg-emerald-500/5 shadow-none">
          <CardContent className="space-y-3 p-6 text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
            <h2 className="text-lg font-semibold text-foreground">Showing scheduled</h2>
            <p className="text-sm text-muted-foreground">
              The assigned rep was notified by push, SMS &amp; in-app. The tenant received the appointment
              details and a 6-digit showing code by SMS.
            </p>
            <Button
              onClick={() => router.push(`/dashboard/call-center/lead/${leadId}`)}
              className="bg-indigo-600 text-white hover:bg-indigo-700"
            >
              Back to lead
            </Button>
          </CardContent>
        </Card>
      ) : context.escalate ? (
        <Card className="max-w-lg border-red-500/30 bg-red-500/5 shadow-none">
          <CardContent className="space-y-2 p-6">
            <div className="flex items-center gap-2 text-red-500">
              <AlertTriangle className="h-5 w-5" />
              <span className="font-semibold">No available rep</span>
            </div>
            <p className="text-sm text-muted-foreground">{context.reason} Escalate to Super Admin to resolve routing for this listing.</p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Whose calendar + fallback */}
          <Card className="border-border bg-card shadow-none">
            <CardContent className="flex flex-wrap items-center gap-3 p-4">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-500/10 text-indigo-500">
                <UserRound className="h-5 w-5" />
              </div>
              <div className="mr-auto">
                <div className="text-xs text-muted-foreground">Showing calendar of</div>
                <div className="font-medium capitalize text-foreground">
                  {context.assignee.name} · {roleLabel(context.assignee.role)}
                </div>
              </div>
              {context.assignee.isFallback && (
                <Badge variant="secondary" className="gap-1 text-amber-600 dark:text-amber-400">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Fallback — {context.assignee.fallbackReason}
                </Badge>
              )}
            </CardContent>
          </Card>

          {error && <p className="text-sm text-red-500">{error}</p>}

          {totalAvailable === 0 ? (
            <Card className="border-border bg-card shadow-none">
              <CardContent className="py-12 text-center text-muted-foreground">
                No available (green) slots on this calendar over the next 14 days.
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {byDay.map(([day, slots]) => (
                <Card key={day} className="overflow-hidden border-border bg-card shadow-none">
                  <div className="border-b border-border bg-muted/40 px-4 py-2.5 text-sm font-semibold text-foreground">
                    {fmtDayFull(day)}
                  </div>
                  <div className="divide-y divide-border">
                    {slots.map((s) => {
                      const meta = SLOT_META[s.state];
                      return (
                        <div key={s.key} className="flex items-center gap-3 px-4 py-3">
                          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${meta.dot}`} />
                          <span className="w-28 shrink-0 font-medium tabular-nums text-foreground">
                            {fmtTime(s.start_at)}–{fmtTime(s.end_at)}
                          </span>
                          <span className={`text-sm font-medium ${meta.chip}`}>{meta.label}</span>
                          <div className="ml-auto">
                            {s.schedulable ? (
                              <Button
                                size="sm"
                                onClick={() => {
                                  setError(null);
                                  setSelected(s);
                                }}
                                className="bg-emerald-600 text-white hover:bg-emerald-700"
                              >
                                Select
                              </Button>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                                <Lock className="h-3 w-3" /> Unavailable
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </Card>
              ))}
            </div>
          )}
        </>
      )}

      {/* Confirm slot */}
      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="border-border bg-background text-foreground">
          <DialogHeader>
            <DialogTitle>Create showing</DialogTitle>
            <DialogDescription>
              {selected && `${fmtDayFull(selected.date)} · ${fmtTime(selected.start_at)}–${fmtTime(selected.end_at)}`}
            </DialogDescription>
          </DialogHeader>
          <p className="py-2 text-sm text-muted-foreground">
            Books this slot for <span className="font-medium capitalize text-foreground">{!context.escalate && context.assignee.name}</span>,
            notifies the rep (push · SMS · in-app), and sends the tenant a 6-digit showing code with the
            appointment details by SMS.
          </p>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setSelected(null)} className="text-muted-foreground">
              Cancel
            </Button>
            <Button onClick={book} disabled={pending} className="bg-indigo-600 text-white hover:bg-indigo-700">
              {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Create showing
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
