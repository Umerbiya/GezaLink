'use client';

import React, { useState, useTransition } from 'react';
import {
  CALL_DISPOSITIONS,
  CALL_DISPOSITION_LABELS,
  type CallDisposition,
} from '@Gezalink/api/call-disposition';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Phone, PhoneOff, Voicemail, PhoneMissed, Loader2, Check } from 'lucide-react';

/**
 * Dial + log, in one place (Phase 6 — first audit C5.2; Sep-22 audit §D.2).
 *
 * Every phone number an operator works from used to be a bare `tel:` anchor: the
 * call left the system the moment it was placed, so the only record of a dial was
 * whatever the agent typed afterwards into a free-text box — on the two screens
 * that had one. This puts the number and its four outcomes together, which is the
 * whole feature: the agent taps to dial, then taps how it went.
 *
 * The note is required only for `connected` — see call-disposition.ts for why the
 * other three describe themselves. The caller owns what the outcome MEANS (a ghost
 * attempt counts against the ladder; an availability call opens a chase); this
 * component owns only the interaction.
 */

const ICONS: Record<CallDisposition, React.ComponentType<{ className?: string }>> = {
  connected: Phone,
  no_answer: PhoneMissed,
  busy: PhoneOff,
  voicemail: Voicemail,
};

export function CallOutcomeBar({
  phone,
  name,
  label = 'Contact',
  notePlaceholder = 'What was agreed on the call',
  onLog,
  disabled,
}: {
  phone: string | null;
  name: string;
  /** What this party is to the case — "Lister", "Owner", "Buyer". */
  label?: string;
  notePlaceholder?: string;
  onLog: (disposition: CallDisposition, note: string) => Promise<{ error?: string | null } | void>;
  disabled?: boolean;
}) {
  const [picked, setPicked] = useState<CallDisposition | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [logged, setLogged] = useState<CallDisposition | null>(null);
  const [pending, start] = useTransition();

  const submit = (disposition: CallDisposition) => {
    setError(null);
    start(async () => {
      const res = await onLog(disposition, note.trim());
      if (res && 'error' in res && res.error) { setError(res.error); return; }
      setLogged(disposition);
      setPicked(null);
      setNote('');
    });
  };

  const pick = (d: CallDisposition) => {
    setError(null);
    setLogged(null);
    // A connected call needs the agent to say what was agreed before it can be
    // logged; the other three are complete on their own, so they log immediately —
    // one tap, which is the point of the bar.
    if (d === 'connected') { setPicked('connected'); return; }
    setPicked(d);
    submit(d);
  };

  return (
    <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
          <p className="mt-0.5 truncate text-base font-semibold text-foreground">{name}</p>
        </div>
        {phone ? (
          <a
            href={`tel:${phone}`}
            className="flex shrink-0 items-center gap-2 rounded-lg bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90"
          >
            <Phone className="h-4 w-4" /> {phone}
          </a>
        ) : (
          <span className="shrink-0 text-sm text-muted-foreground">No number on file</span>
        )}
      </div>

      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">How did the call go?</p>
        <div className="flex flex-wrap gap-2">
          {CALL_DISPOSITIONS.map((d) => {
            const Icon = ICONS[d];
            const active = picked === d || logged === d;
            return (
              <Button
                key={d}
                type="button"
                size="sm"
                variant={active ? 'default' : 'outline'}
                disabled={disabled || pending}
                onClick={() => pick(d)}
              >
                {pending && picked === d ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icon className="h-3.5 w-3.5" />}
                {CALL_DISPOSITION_LABELS[d]}
              </Button>
            );
          })}
        </div>

        {picked === 'connected' && (
          <div className="space-y-2">
            <Textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={notePlaceholder}
              className="bg-background"
            />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={disabled || pending || !note.trim()} onClick={() => submit('connected')}>
                {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Log call
              </Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => { setPicked(null); setNote(''); }}>
                Cancel
              </Button>
            </div>
          </div>
        )}

        {logged && (
          <p className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
            <Check className="h-3.5 w-3.5" /> Logged — {CALL_DISPOSITION_LABELS[logged].toLowerCase()}.
          </p>
        )}
        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>
    </div>
  );
}
