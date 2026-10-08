'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { logActivity } from '@Gezalink/api/actions/advisor';
import type { ActivityRow } from '@Gezalink/api/domain/activities';
import { CALL_DISPOSITIONS, CALL_DISPOSITION_LABELS, type CallDisposition } from '@Gezalink/api/call-disposition';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ActivityTimeline } from '@/components/activity/ActivityTimeline';
import { buildTimeline } from '@/components/activity/timeline';
import { describeError } from '@/components/intake/intake-meta';
import { Loader2 } from 'lucide-react';

type Kind = 'call' | 'message' | 'note';

/**
 * Activity tab: log a call, a message or a note against this requirement, and
 * read the timeline. Intake may log (an inbound call on an active brief, which
 * notifies the advisor) but the form is the same one — the matrix decides who is
 * shown it (`can.logActivity`).
 */
export function ActivityTab({
  requirementId, customerId, activities, canLog,
}: { requirementId: string; customerId: string; activities: ActivityRow[]; canLog: boolean }) {
  const router = useRouter();
  const [kind, setKind] = useState<Kind>('call');
  const [direction, setDirection] = useState<'inbound' | 'outbound'>('outbound');
  const [disposition, setDisposition] = useState<CallDisposition>('connected');
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const needsBody = kind !== 'call' || disposition === 'connected';
  const canSubmit = !pending && (!needsBody || body.trim().length > 0);

  const submit = () => {
    setError(null);
    start(async () => {
      const res = await logActivity({
        type: kind,
        direction: kind === 'note' ? null : direction,
        disposition: kind === 'call' ? disposition : null,
        body: body.trim() || null,
        customerId,
        requirementId,
      });
      if (res.error) { setError(describeError(res.error)); return; }
      setBody('');
      router.refresh();
    });
  };

  const entries = buildTimeline({
    activities: activities.map((a) => ({
      id: a.id, type: a.type, direction: a.direction, disposition: a.disposition,
      body: a.body, actorName: a.actor?.full_name ?? null, at: a.createdAt,
    })),
  });

  return (
    <div className="grid gap-5 lg:grid-cols-5">
      {canLog && (
        <Card className="shadow-none lg:col-span-2">
          <CardHeader className="pb-2"><CardTitle className="text-base">Log something</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="flex gap-2">
              {(['call', 'message', 'note'] as const).map((k) => (
                <Button key={k} size="sm" variant={kind === k ? 'default' : 'outline'} onClick={() => setKind(k)} className="capitalize">{k}</Button>
              ))}
            </div>
            {kind !== 'note' && (
              <select value={direction} onChange={(e) => setDirection(e.target.value as typeof direction)} className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm text-foreground">
                <option value="outbound">We reached out</option>
                <option value="inbound">They contacted us</option>
              </select>
            )}
            {kind === 'call' && (
              <select value={disposition} onChange={(e) => setDisposition(e.target.value as CallDisposition)} className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm text-foreground">
                {CALL_DISPOSITIONS.map((d) => <option key={d} value={d}>{CALL_DISPOSITION_LABELS[d]}</option>)}
              </select>
            )}
            <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} className="bg-card border-border"
              placeholder={kind === 'call' ? (disposition === 'connected' ? 'What was agreed?' : 'Anything worth noting (optional)') : kind === 'message' ? 'What was said?' : 'Your note (staff only)'} />
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button size="sm" onClick={submit} disabled={!canSubmit}>{pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Log it</Button>
          </CardContent>
        </Card>
      )}
      <Card className={`shadow-none ${canLog ? 'lg:col-span-3' : 'lg:col-span-5'}`}>
        <CardHeader className="pb-2"><CardTitle className="text-base">Timeline</CardTitle></CardHeader>
        <CardContent><ActivityTimeline entries={entries} empty="No calls, messages or notes yet." /></CardContent>
      </Card>
    </div>
  );
}
