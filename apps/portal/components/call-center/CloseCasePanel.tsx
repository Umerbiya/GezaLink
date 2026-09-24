'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { closeLead, type LeadForQualification } from '@Gezalink/api';
import {
  OPERATOR_CLOSURE_REASONS,
  CLOSURE_REASON_LABELS,
  CLOSURE_REASON_HINTS,
  type OperatorClosureReason,
} from '@Gezalink/api/lead-closure';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { XCircle, Loader2 } from 'lucide-react';
import { formatDate } from '@/components/users/user-meta';

/**
 * Close a case with a reason (Phase 5 — third-order review §17 Phase 5).
 *
 * Deliberately NOT a tab: closing is not a pipeline step, it is the admission that
 * the pipeline stopped. It sits below the steps and is always visible, for the
 * same reason OfferOnBehalfPanel is — an agent on the phone with a customer who
 * has just said "I've taken something else" should not have to hunt for it.
 *
 * The two SYSTEM-stamped reasons (`property_unavailable`, `not_interested`) are
 * absent from the picker on purpose: each belongs to a step that already archives
 * the lead and stamps its own reason, and closing here instead would skip the half
 * of that outcome that matters (the listing's status; the showing's outcome).
 */
export function CloseCasePanel({ lead }: { lead: LeadForQualification }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<OperatorClosureReason>('found_elsewhere');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const closed = lead.status === 'archived';
  const converted = lead.status === 'converted';

  const submit = () => {
    setError(null);
    startTransition(async () => {
      const res = await closeLead(lead.id, { reason, note });
      if (res.error) { setError(res.error.message); return; }
      setOpen(false);
      setNote('');
      router.refresh();
    });
  };

  // A closed case shows what was recorded instead of the form. A pre-Phase-5 lead
  // has no reason on file, and says so rather than silently rendering nothing —
  // "we never asked" and "we asked and they said Other" are different facts.
  if (closed) {
    return (
      <Card className="max-w-2xl border-destructive/30 bg-destructive/5 shadow-none">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <XCircle className="h-4 w-4 text-destructive" /> Case closed
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1">
          {lead.closure_reason ? (
            <>
              <p className="text-sm font-medium text-foreground">
                {CLOSURE_REASON_LABELS[lead.closure_reason]}
              </p>
              {lead.closure_note && (
                <p className="whitespace-pre-wrap text-sm text-muted-foreground">{lead.closure_note}</p>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              No reason on file — closed before closure reasons were recorded.
            </p>
          )}
          {lead.closed_at && (
            <p className="text-xs text-muted-foreground">
              {formatDate(lead.closed_at)}{lead.closed_by_name ? ` · ${lead.closed_by_name}` : ''}
            </p>
          )}
        </CardContent>
      </Card>
    );
  }

  // A converted case is finished the right way — there is nothing to close.
  if (converted) return null;

  return (
    <Card className="max-w-2xl shadow-none">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Close this case</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {!open ? (
          <>
            <p className="text-sm text-muted-foreground">
              The customer is no longer pursuing this — record why and take the case out of the pipeline.
              If the PROPERTY is the problem, use the availability step instead so the listing is updated too.
            </p>
            <Button variant="outline" className="border-destructive/30 text-destructive hover:bg-destructive/10" onClick={() => { setError(null); setOpen(true); }}>
              <XCircle className="h-4 w-4" /> Close case
            </Button>
          </>
        ) : (
          <>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-foreground">Why is this case closing?</label>
              <Select value={reason} onValueChange={(v) => setReason(v as OperatorClosureReason)}>
                <SelectTrigger className="bg-card border-border"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {OPERATOR_CLOSURE_REASONS.map((r) => (
                    <SelectItem key={r} value={r}>{CLOSURE_REASON_LABELS[r]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">{CLOSURE_REASON_HINTS[reason]}</p>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-foreground">
                Note {reason === 'other' ? <span className="text-destructive">(required)</span> : <span className="text-muted-foreground">(optional)</span>}
              </label>
              <Textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                placeholder={reason === 'other' ? 'Say what happened.' : 'Anything the next person should know.'}
              />
            </div>
            {/* A scheduled-but-unvisited showing is cancelled with the case; a
                verified one is refused server-side (the tenant is already there). */}
            {lead.showing_id && !lead.showing_code_verified && (
              <p className="text-xs text-amber-600 dark:text-amber-400">
                The booked showing will be cancelled and its slot freed.
              </p>
            )}
            {error && <p className="text-sm text-destructive">{error}</p>}
            <div className="flex gap-2">
              <Button
                variant="destructive"
                onClick={submit}
                disabled={pending || (reason === 'other' && !note.trim())}
              >
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <XCircle className="h-4 w-4" />}
                Close case
              </Button>
              <Button variant="ghost" onClick={() => { setOpen(false); setNote(''); setError(null); }} disabled={pending}>
                Cancel
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
