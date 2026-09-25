'use client';

import { useState, useTransition } from 'react';
import { scheduleCallback } from '@Gezalink/api';
import {
  CALLBACK_REASONS,
  CALLBACK_REASON_LABELS,
  type CallbackReason,
} from '@Gezalink/api/callback-reason';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { CalendarClock, Loader2, Check } from 'lucide-react';

/**
 * "Schedule a callback" (Phase 4 — docs/callcenter/sep_25_implementationplan.md
 * §5 Phase 4). One form, embedded on every intake screen that has a natural
 * callback context: the attempt-detail screen (contact_attempt), the lead
 * workflow cockpit (lead) and the find-me brief detail (property_request).
 * `listing`-context scheduling has no screen of its own in this phase — see
 * callbacks.ts's own comment on why that context still exists in the schema.
 *
 * Mirrors CloseCasePanel's collapsed-button → expanded-form shape in `panel`
 * mode (a Card of its own, for the three detail screens); `compact` mode drops
 * the Card for the unified-inbox row action, matching UnreachableAction's bare
 * Textarea+Button styling there.
 */

export type CallbackContext =
  | { kind: 'contact_attempt'; contactAttemptId: string }
  | { kind: 'lead'; leadId: string }
  | { kind: 'property_request'; propertyRequestId: string };

function toDueAtField(ctx: CallbackContext) {
  switch (ctx.kind) {
    case 'contact_attempt': return { contactAttemptId: ctx.contactAttemptId };
    case 'lead': return { leadId: ctx.leadId };
    case 'property_request': return { propertyRequestId: ctx.propertyRequestId };
  }
}

/** Default due time: one hour from now, rounded to the next 5 minutes. */
function defaultDueAt(): string {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function ScheduleCallbackPanel({
  context,
  variant = 'panel',
  onScheduled,
}: {
  context: CallbackContext;
  variant?: 'panel' | 'compact';
  onScheduled?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<CallbackReason>('customer_requested');
  const [dueAt, setDueAt] = useState(defaultDueAt);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();

  const submit = () => {
    setError(null);
    // `dueAt` is a bare "YYYY-MM-DDTHH:mm" from the datetime-local input, which
    // `new Date()` parses as the BROWSER's local time — exactly what the agent
    // typed. Converted to an absolute ISO string here, in the browser, so the
    // portal's own runtime timezone (Cloudflare Workers, not Addis Ababa) never
    // gets a chance to reinterpret it.
    const parsed = new Date(dueAt);
    if (Number.isNaN(parsed.getTime())) { setError('Choose a valid date and time.'); return; }
    start(async () => {
      const res = await scheduleCallback({ reason, note, dueAt: parsed.toISOString(), ...toDueAtField(context) });
      if (res.error) { setError(res.error.message); return; }
      setDone(true);
      setOpen(false);
      setNote('');
      onScheduled?.();
    });
  };

  const form = (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <label className="text-sm font-medium text-foreground">Why?</label>
        <Select value={reason} onValueChange={(v) => setReason(v as CallbackReason)}>
          <SelectTrigger className="bg-card border-border"><SelectValue /></SelectTrigger>
          <SelectContent>
            {CALLBACK_REASONS.map((r) => (
              <SelectItem key={r} value={r}>{CALLBACK_REASON_LABELS[r]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <label className="text-sm font-medium text-foreground">Call back at</label>
        <Input type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} className="bg-card border-border" />
      </div>
      <div className="space-y-1.5">
        <label className="text-sm font-medium text-foreground">
          Note {reason === 'other' ? <span className="text-destructive">(required)</span> : <span className="text-muted-foreground">(optional)</span>}
        </label>
        <Textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          placeholder={reason === 'other' ? 'Say why.' : 'Anything the next person should know.'}
          className="bg-background"
        />
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button size="sm" onClick={submit} disabled={pending || (reason === 'other' && !note.trim()) || !dueAt}>
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CalendarClock className="h-3.5 w-3.5" />} Schedule
        </Button>
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => { setOpen(false); setError(null); }}>
          Cancel
        </Button>
      </div>
    </div>
  );

  if (variant === 'compact') {
    if (done) return <p className="text-xs text-muted-foreground flex items-center gap-1"><Check className="h-3.5 w-3.5 text-emerald-500" /> Callback scheduled.</p>;
    if (!open) {
      return (
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          <CalendarClock className="h-3.5 w-3.5" /> Schedule callback
        </Button>
      );
    }
    return <div className="max-w-sm">{form}</div>;
  }

  return (
    <Card className="max-w-2xl shadow-none">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2"><CalendarClock className="h-4 w-4" /> Callback</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {done && !open ? (
          <p className="text-sm text-muted-foreground flex items-center gap-1.5"><Check className="h-4 w-4 text-emerald-500" /> Callback scheduled — it will show up on the Callbacks queue.</p>
        ) : null}
        {!open ? (
          <Button variant="outline" size="sm" onClick={() => { setDone(false); setOpen(true); }}>
            <CalendarClock className="h-3.5 w-3.5" /> Schedule a callback
          </Button>
        ) : form}
      </CardContent>
    </Card>
  );
}
