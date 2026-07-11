'use client';

import React, { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createShowing, type SchedulingContext } from '@Gezalink/api';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { ArrowLeft, AlertTriangle, Clock, CheckCircle2, Loader2 } from 'lucide-react';

const fmtDay = (d: Date) => new Date(d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const fmtTime = (d: Date) => new Date(d).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

export function SchedulingView({ leadId, context }: { leadId: string; context: SchedulingContext }) {
  const router = useRouter();
  const [selected, setSelected] = useState<{ key: string; start_at: Date; end_at: Date } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showingCode, setShowingCode] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const byDay = useMemo(() => {
    if (context.escalate) return [];
    const groups = new Map<string, typeof context.slots>();
    for (const s of context.slots) {
      const key = new Date(s.start_at).toDateString();
      const arr = groups.get(key) ?? [];
      arr.push(s);
      groups.set(key, arr);
    }
    return [...groups.entries()];
  }, [context]);

  const book = () => {
    if (!selected) return;
    setError(null);
    startTransition(async () => {
      const res = await createShowing(leadId, selected.key);
      if (res.error) { setError(res.error.message); setSelected(null); return; }
      setShowingCode('scheduled');
      setSelected(null);
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Link href={`/dashboard/call-center/lead/${leadId}`}>
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground"><ArrowLeft className="h-5 w-5" /></Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Schedule a showing</h1>
          <p className="text-sm text-muted-foreground">{context.lead.listing_title}</p>
        </div>
      </div>

      {showingCode ? (
        <Card className="bg-card border-border shadow-none max-w-lg">
          <CardContent className="p-6 space-y-3 text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
            <h2 className="text-lg font-semibold text-foreground">Showing scheduled</h2>
            <p className="text-sm text-muted-foreground">
              The assigned rep and the tenant have been notified. The tenant received a 6-digit showing code by SMS.
            </p>
            <Button onClick={() => router.push(`/dashboard/call-center/lead/${leadId}`)} className="bg-indigo-600 hover:bg-indigo-700 text-white">
              Back to lead
            </Button>
          </CardContent>
        </Card>
      ) : context.escalate ? (
        <Card className="bg-red-500/5 border-red-500/30 shadow-none max-w-lg">
          <CardContent className="p-6 space-y-2">
            <div className="flex items-center gap-2 text-red-400"><AlertTriangle className="h-5 w-5" /><span className="font-semibold">No available rep</span></div>
            <p className="text-sm text-muted-foreground">{context.reason} Escalate to Super Admin to resolve routing for this listing.</p>
          </CardContent>
        </Card>
      ) : (
        <>
          <Card className="bg-card border-border shadow-none">
            <CardContent className="p-4 flex flex-wrap items-center gap-3">
              <div>
                <div className="text-xs text-muted-foreground">Showing calendar of</div>
                <div className="font-medium text-foreground capitalize">
                  {context.assignee.name} · {context.assignee.role.replace(/_/g, ' ')}
                </div>
              </div>
              {context.assignee.isFallback && (
                <Badge variant="secondary" className="text-amber-500">Fallback — {context.assignee.fallbackReason}</Badge>
              )}
            </CardContent>
          </Card>

          {error && <p className="text-sm text-red-400">{error}</p>}

          {byDay.length === 0 ? (
            <Card className="bg-card border-border shadow-none"><CardContent className="py-12 text-center text-muted-foreground">No available (green) slots on this calendar.</CardContent></Card>
          ) : (
            <div className="space-y-4">
              {byDay.map(([day, slots]) => (
                <div key={day}>
                  <div className="mb-2 text-sm font-medium text-muted-foreground">{fmtDay(new Date(day))}</div>
                  <div className="flex flex-wrap gap-2">
                    {slots.map((s) => (
                      <button
                        key={s.key}
                        onClick={() => { setError(null); setSelected(s); }}
                        className="flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-400 hover:bg-emerald-500/20"
                      >
                        <Clock className="h-3.5 w-3.5" /> {fmtTime(s.start_at)}–{fmtTime(s.end_at)}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* Confirm slot */}
      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle>Create showing</DialogTitle>
            <DialogDescription>
              {selected && `${fmtDay(selected.start_at)} · ${fmtTime(selected.start_at)}–${fmtTime(selected.end_at)}`}
            </DialogDescription>
          </DialogHeader>
          <p className="py-2 text-sm text-muted-foreground">
            Books this slot, notifies the rep, and texts the tenant a 6-digit showing code.
          </p>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setSelected(null)} className="text-muted-foreground">Cancel</Button>
            <Button onClick={book} disabled={pending} className="bg-indigo-600 hover:bg-indigo-700 text-white">
              {pending && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Create showing
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
