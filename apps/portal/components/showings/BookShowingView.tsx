'use client';

import React, { useMemo, useState, useTransition } from 'react';
import { bookShowing, reassignShowingExecutor, rescheduleShowing } from '@Gezalink/api/actions/showings';
import type { BookingContext } from '@Gezalink/api/domain/showings';
import { describeError } from '@/components/intake/intake-meta';
import { cn } from '@/lib/utils';
import { SLOT_META } from '@/components/schedule/field-ui';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { CheckCircle2, Loader2, Lock, UserRound, ShieldAlert } from 'lucide-react';

type Slot = BookingContext['slots'][number];

/** What picking a slot does. The calendar is the same in all three. */
export type BookMode =
  | { kind: 'book'; requirementId: string; listingId: string }
  | { kind: 'reschedule'; showingId: string; currentSlotKey: string | null }
  | { kind: 'executor'; showingId: string; currentSlotKey: string | null };

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const fmtDayFull = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
const fmtTime = (d: Date | string) =>
  new Date(d).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });

const roleLabel = (r: string) => r.replace(/_/g, ' ');

/**
 */
export function BookShowingView({
  mode,
  context,
  onBooked,
}: {
  mode: BookMode;
  context: BookingContext;
  /** Hand control back to the workspace once the showing is booked or moved. */
  onBooked: () => void;
}) {
  const isReschedule = mode.kind === 'reschedule';
  const isExecutorChange = mode.kind === 'executor';
  const currentSlotKey = mode.kind === 'book' ? null : mode.currentSlotKey;
  const [selected, setSelected] = useState<Slot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();

  const byDay = useMemo(() => {
    const map = new Map<string, Slot[]>();
    for (const s of context.slots) {
      const arr = map.get(s.date) ?? [];
      arr.push(s);
      map.set(s.date, arr);
    }
    return map;
  }, [context]);

  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const days = useMemo(() => [...byDay.keys()].sort(), [byDay]);

  // Calendar grid: align the rolling 15-day booking horizon into real weekday
  // columns (Mon-first), same visual language as the SubCity/City Admin
  // Schedule and the broker mobile app's calendar (§4.5 / pr-subcity §3).
  const weeks = useMemo(() => {
    if (days.length === 0) return [] as (string | null)[][];
    const firstDow = new Date(`${days[0]}T00:00:00Z`).getUTCDay();
    const offset = (firstDow + 6) % 7;
    const cells: (string | null)[] = [...Array(offset).fill(null), ...days];
    while (cells.length % 7 !== 0) cells.push(null);
    const out: (string | null)[][] = [];
    for (let i = 0; i < cells.length; i += 7) out.push(cells.slice(i, i + 7));
    return out;
  }, [days]);

  const [activeDay, setActiveDay] = useState<string | null>(() => {
    const withAvailable = [...new Set(context.slots.map((s) => s.date))]
      .sort()
      .find((d) => context.slots.some((s) => s.date === d && s.schedulable));
    return withAvailable ?? context.slots[0]?.date ?? null;
  });

  const daySlots = (activeDay ? byDay.get(activeDay) : undefined) ?? [];
  const totalAvailable = context.slots.filter((s) => s.schedulable).length;

  const book = () => {
    if (!selected) return;
    setError(null);
    startTransition(async () => {
      const res =
        mode.kind === 'reschedule' ? await rescheduleShowing(mode.showingId, selected.key)
        : mode.kind === 'executor' ? await reassignShowingExecutor(mode.showingId, context.executor.id, selected.key)
        : await bookShowing(mode.requirementId, mode.listingId, context.executor.id, selected.key);
      if (res.error) {
        setError(describeError(res.error));
        setSelected(null);
        return;
      }
      setDone(true);
      setSelected(null);
    });
  };

  return (
    <div className="space-y-6">
      {done ? (
        <Card className="max-w-lg border-emerald-500/30 bg-emerald-500/5 shadow-none">
          <CardContent className="space-y-3 p-6 text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
            <h2 className="text-lg font-semibold text-foreground">
              {isReschedule ? 'Showing rescheduled' : isExecutorChange ? 'Executor changed' : 'Showing scheduled'}
            </h2>
            <p className="text-sm text-muted-foreground">
              {isReschedule
                ? 'The old slot was freed and the executor and customer were notified of the new time. The showing code stays the same.'
                : isExecutorChange
                  ? `${context.executor.name} now conducts it, and the slot moved to their calendar.`
                  : 'The executor was notified. The customer received the appointment details and a 6-digit showing code by SMS.'}
            </p>
            <Button onClick={onBooked}>Done</Button>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Whose calendar + fallback */}
          <Card className="border-border bg-card shadow-none">
            <CardContent className="flex flex-wrap items-center gap-3 p-4">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
                <UserRound className="h-5 w-5" />
              </div>
              <div className="mr-auto">
                <div className="text-xs text-muted-foreground">Showing calendar of</div>
                <div className="font-medium text-foreground">
                  {context.executor.name} · <span className="capitalize">{roleLabel(context.executor.kind)}</span>
                </div>
              </div>
              {context.executor.fallbackReason && (
                <Badge variant="secondary" className="gap-1 text-amber-600 dark:text-amber-400">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Fallback — {context.executor.fallbackReason}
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
            <div className="space-y-4">
              {/* Calendar grid — same visual language as the Admin Schedule / broker app */}
              <div className="rounded-xl border border-border bg-card p-4">
                <div className="grid grid-cols-7">
                  {WEEKDAYS.map((d) => (
                    <div key={d} className="py-1 text-center text-xs font-semibold text-muted-foreground">
                      {d}
                    </div>
                  ))}
                </div>
                <div className="mt-1 grid grid-cols-7 gap-1.5">
                  {weeks.flat().map((date, i) => {
                    if (date === null) return <div key={`e${i}`} />;
                    const slotsForDay = byDay.get(date) ?? [];
                    const dayNum = Number(date.slice(8, 10));
                    const isToday = date === todayStr;
                    const isActive = date === activeDay;
                    const hasAvailable = slotsForDay.some((s) => s.schedulable);
                    return (
                      <button
                        key={date}
                        type="button"
                        onClick={() => setActiveDay(date)}
                        className={cn(
                          'flex min-h-[56px] flex-col items-center justify-center gap-1.5 rounded-lg border py-1.5 transition-colors',
                          isActive
                            ? 'border-primary bg-primary/10'
                            : isToday
                              ? 'border-primary/50 bg-card'
                              : 'border-border bg-card hover:bg-muted',
                          !hasAvailable && !isActive && 'opacity-60',
                        )}
                      >
                        <span className="text-sm font-medium text-foreground">{dayNum}</span>
                        <span className="flex gap-0.5">
                          {[1, 2, 3, 4].map((idx) => {
                            const slot = slotsForDay.find((s) => s.index === idx);
                            return (
                              <span
                                key={idx}
                                className={cn(
                                  'h-1.5 w-1.5 rounded-full',
                                  slot ? SLOT_META[slot.state].dot : 'bg-muted-foreground/20',
                                )}
                              />
                            );
                          })}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Legend */}
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 border-t border-border pt-3">
                  {(['available', 'showing_scheduled', 'personal_time', 'company_activity'] as const).map((k) => (
                    <span key={k} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span className={cn('h-2.5 w-2.5 rounded-full', SLOT_META[k].dot)} /> {SLOT_META[k].label}
                    </span>
                  ))}
                </div>
              </div>

              {/* Selected day's slots */}
              {activeDay && (
                <Card className="overflow-hidden border-border bg-card shadow-none">
                  <div className="border-b border-border bg-muted/40 px-4 py-2.5 text-sm font-semibold text-foreground">
                    {fmtDayFull(activeDay)}
                  </div>
                  <div className="divide-y divide-border">
                    {daySlots.map((s) => {
                      const meta = SLOT_META[s.state];
                      const isCurrent = currentSlotKey === s.key;
                      return (
                        <div key={s.key} className="flex items-center gap-3 px-4 py-3">
                          <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', meta.dot)} />
                          <span className="w-28 shrink-0 font-medium tabular-nums text-foreground">
                            {fmtTime(s.startAt)}–{fmtTime(s.endAt)}
                          </span>
                          <span className={cn('text-sm font-medium', meta.text)}>{meta.label}</span>
                          <div className="ml-auto">
                            {isCurrent ? (
                              <Badge variant="secondary" className="text-primary">Current slot</Badge>
                            ) : s.schedulable ? (
                              <Button
                                size="sm"
                                onClick={() => {
                                  setError(null);
                                  setSelected(s);
                                }}
                              >
                                {isReschedule || isExecutorChange ? 'Move here' : 'Select'}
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
              )}
            </div>
          )}
        </>
      )}

      {/* Confirm slot */}
      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="border-border bg-background text-foreground">
          <DialogHeader>
            <DialogTitle>{isReschedule ? 'Move showing' : isExecutorChange ? 'Change executor' : 'Book showing'}</DialogTitle>
            <DialogDescription>
              {selected && `${fmtDayFull(selected.date)} · ${fmtTime(selected.startAt)}–${fmtTime(selected.endAt)}`}
            </DialogDescription>
          </DialogHeader>
          <p className="py-2 text-sm text-muted-foreground">
            {isReschedule ? (
              <>
                Moves the showing to this slot for{' '}
                <span className="font-medium capitalize text-foreground">{context.executor.name}</span>,
                frees the old slot, and re-notifies the executor and customer. The showing code stays the same.
              </>
            ) : isExecutorChange ? (
              <>
                <span className="font-medium capitalize text-foreground">{context.executor.name}</span> takes over this showing at
                this time; the previous executor&rsquo;s slot is freed and both are notified. The requirement&rsquo;s advisor does not change.
              </>
            ) : (
              <>
                Books this slot for <span className="font-medium capitalize text-foreground">{context.executor.name}</span>,
                notifies the executor, and sends the customer a 6-digit showing code with the
                appointment details by SMS.
              </>
            )}
          </p>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setSelected(null)} className="text-muted-foreground">
              Cancel
            </Button>
            <Button onClick={book} disabled={pending}>
              {pending && <Loader2 className="h-4 w-4 animate-spin" />} {isReschedule ? 'Move showing' : isExecutorChange ? 'Change executor' : 'Book showing'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
