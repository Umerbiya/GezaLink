'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getBookingContext, getExecutorCandidates } from '@Gezalink/api/actions/showings';
import type { BookingContext, ExecutorCandidate } from '@Gezalink/api/domain/showings';
import { BookShowingView, type BookMode } from '@/components/showings/BookShowingView';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { describeError } from '@/components/intake/intake-meta';
import { Loader2 } from 'lucide-react';
import { EXECUTOR_KIND_LABEL, sortExecutors } from './showing-flow';

/**
 * The two-step booking flow (stage-3.md Phase 3.4, D6):
 *
 *   1. **Choose the executor** from `getExecutorCandidates` — "I'll attend" (the
 *      current advisor, when that is the viewer), the cascade's default delegate
 *      with its fallback chip, other eligible delegates, cover advisors.
 *   2. **Pick a slot on that executor's calendar** (`BookShowingView`).
 *
 * Rescheduling skips step 1 — the executor is already fixed, so it goes straight
 * to their calendar. "Change executor" runs both steps and moves the slot too.
 *
 * Nothing here decides who is *allowed* to be executor: `getExecutorCandidates`
 * is the pool, `getBookingContext` re-checks the pick, and `bookShowing` /
 * `reassignShowingExecutor` re-validate inside the write transaction.
 */
export function BookShowingStep({
  mode, requirementId, listingId, currentExecutorId, onDone,
}: {
  mode: BookMode;
  requirementId: string;
  listingId: string;
  /** For `reschedule`: the executor whose calendar to show. */
  currentExecutorId?: string | null;
  onDone: () => void;
}) {
  const router = useRouter();
  const [candidates, setCandidates] = useState<ExecutorCandidate[] | null>(null);
  const [executorId, setExecutorId] = useState<string | null>(mode.kind === 'reschedule' ? currentExecutorId ?? null : null);
  const [context, setContext] = useState<BookingContext | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Step 1: the pool (not needed when rescheduling).
  useEffect(() => {
    if (mode.kind === 'reschedule') return;
    let cancelled = false;
    void getExecutorCandidates(requirementId, listingId).then((res) => {
      if (cancelled) return;
      if (res.error || !res.data) { setError(describeError(res.error)); return; }
      setCandidates(sortExecutors(res.data));
    });
    return () => { cancelled = true; };
  }, [mode.kind, requirementId, listingId]);

  // Step 2: the chosen executor's calendar.
  useEffect(() => {
    if (!executorId) return;
    let cancelled = false;
    void getBookingContext(requirementId, listingId, executorId).then((res) => {
      if (cancelled) return;
      if (res.error || !res.data) { setError(describeError(res.error)); return; }
      setContext(res.data);
    });
    return () => { cancelled = true; };
  }, [executorId, requirementId, listingId]);

  if (error) {
    return <p className="p-4 text-sm text-destructive">{error}</p>;
  }

  if (!executorId) {
    if (!candidates) {
      return <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading who can conduct it…</p>;
    }
    if (candidates.length === 0) {
      return <p className="p-4 text-sm text-muted-foreground">Nobody is eligible to conduct a showing here right now. Ask a City Admin to resolve the routing for this listing.</p>;
    }
    return (
      <div className="space-y-3">
        <p className="text-sm font-medium text-foreground">Who will conduct the showing?</p>
        <ul className="space-y-2">
          {candidates.map((c) => (
            <li key={c.profileId}>
              <Card className="shadow-none">
                <CardContent className="flex flex-wrap items-center justify-between gap-3 p-3">
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">{c.isSelf ? "I'll attend" : c.name}{c.isSelf ? <span className="ml-2 text-sm font-normal text-muted-foreground">{c.name}</span> : null}</p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      <Badge variant="outline">{EXECUTOR_KIND_LABEL[c.kind] ?? c.kind}</Badge>
                      {c.isDefault && <Badge variant="secondary">Default delegate</Badge>}
                      {c.fallbackReason && <Badge variant="secondary" className="text-amber-700 dark:text-amber-400">{c.fallbackReason}</Badge>}
                    </div>
                  </div>
                  <Button size="sm" onClick={() => { setContext(null); setExecutorId(c.profileId); }}>Choose</Button>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  if (!context) {
    return <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading the calendar…</p>;
  }

  return (
    <div className="space-y-3">
      {mode.kind !== 'reschedule' && (
        <button type="button" className="text-xs text-primary hover:underline" onClick={() => { setExecutorId(null); setContext(null); }}>
          ← Choose someone else
        </button>
      )}
      <BookShowingView
        mode={mode}
        context={context}
        onBooked={() => { router.refresh(); onDone(); }}
      />
    </div>
  );
}
