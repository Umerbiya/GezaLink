'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import {
  logGhostCallAttempt,
  respondToOfferOnBehalf,
  resolveGhostOffPlatform,
  type GhostOfferRow,
} from '@Gezalink/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Ghost, PhoneOff } from 'lucide-react';

type Mode = 'attempt' | 'on_behalf' | 'off_platform' | null;

function fmt(iso: string | null) {
  return iso ? new Date(iso).toLocaleString() : '—';
}

function GhostRow({ r, onDone }: { r: GhostOfferRow; onDone: () => void }) {
  const [mode, setMode] = useState<Mode>(null);
  const [note, setNote] = useState('');
  const [consent, setConsent] = useState('');
  const [counter, setCounter] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [pending, start] = useTransition();

  const reset = () => { setMode(null); setNote(''); setConsent(''); setCounter(''); setError(undefined); };
  const fail = (m: string) => setError(m);

  const doAttempt = (outcome: 'reached_continuing' | 'unreachable_documented') => {
    if (!note.trim()) return fail('A call-disposition note is required.');
    start(async () => {
      const res = await logGhostCallAttempt(r.id, outcome, note.trim());
      if (res.error) return fail(res.error.message);
      onDone();
    });
  };

  const doOnBehalf = (action: 'accept' | 'decline' | 'counter') => {
    if (!consent.trim()) return fail('A verbal-consent note is required.');
    if (action === 'counter' && !/^\d+(\.\d{1,2})?$/.test(counter)) return fail('Enter a valid counter amount.');
    start(async () => {
      const res = await respondToOfferOnBehalf({
        offerId: r.id,
        onBehalfOf: r.awaiting,
        action,
        callOutcome: action === 'decline' ? 'reached_declined' : 'reached_continuing',
        verbalConsent: consent.trim(),
        counterAmount: action === 'counter' ? counter : undefined,
      });
      if (res.error) return fail(res.error.message);
      onDone();
    });
  };

  const doOffPlatform = (kind: 'organic' | 'matched') => {
    if (!note.trim()) return fail('A resolution note is required.');
    start(async () => {
      const res = await resolveGhostOffPlatform(r.id, kind, note.trim());
      if (res.error) return fail(res.error.message);
      onDone();
    });
  };

  return (
    <Card className="bg-card border-border shadow-none">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <Link href={`/admin/listings/${r.listing.id}`} className="text-sm font-medium hover:underline truncate">
            {r.listing.title}
          </Link>
          <Badge variant="secondary" className="shrink-0">Awaiting {r.awaiting}</Badge>
        </div>
        <div className="text-xs text-muted-foreground grid grid-cols-2 gap-1">
          <span>Buyer: {r.tenant_name}</span>
          <span>{Number(r.current_amount).toLocaleString()} ETB</span>
          <span>Ghosted {fmt(r.ghost_at)}</span>
          <span>Attempts: {r.call_attempts} ({r.attempts_remaining} left)</span>
        </div>

        {mode === null ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={pending} onClick={() => { reset(); setMode('attempt'); }}>Log call attempt</Button>
            <Button size="sm" variant="outline" disabled={pending} onClick={() => { reset(); setMode('on_behalf'); }}>Resolve on behalf</Button>
            <Button size="sm" variant="outline" disabled={pending} onClick={() => { reset(); setMode('off_platform'); }}>Off-platform close</Button>
          </div>
        ) : null}

        {mode === 'attempt' ? (
          <div className="space-y-2">
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Call disposition (required) — e.g. no answer, left voicemail, advised to update app" className="bg-background" />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={pending} onClick={() => doAttempt('unreachable_documented')}>Log — unreachable</Button>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => doAttempt('reached_continuing')}>Log — reached, continuing</Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={reset}>Cancel</Button>
            </div>
          </div>
        ) : null}

        {mode === 'on_behalf' ? (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">Acting for the <strong>{r.awaiting}</strong>. Verbal consent is mandatory and audited.</p>
            <Textarea value={consent} onChange={(e) => setConsent(e.target.value)} placeholder="Verbal-consent note (required)" className="bg-background" />
            <Input value={counter} onChange={(e) => setCounter(e.target.value)} placeholder="Counter amount (ETB) — only for counter" className="bg-background" />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={pending} onClick={() => doOnBehalf('accept')}>Accept</Button>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => doOnBehalf('counter')}>Counter</Button>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => doOnBehalf('decline')}>Decline</Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={reset}>Cancel</Button>
            </div>
          </div>
        ) : null}

        {mode === 'off_platform' ? (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">Lister closed off-platform. <strong>Matched</strong> = the incoming tenant matches an on-platform offer/lead here (leakage review). <strong>Organic</strong> = no match.</p>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Resolution note (required)" className="bg-background" />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={pending} onClick={() => doOffPlatform('organic')}>Organic (no flag)</Button>
              <Button size="sm" disabled={pending} onClick={() => doOffPlatform('matched')} className="bg-amber-600 hover:bg-amber-700 text-white">Matched — flag leakage</Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={reset}>Cancel</Button>
            </div>
          </div>
        ) : null}

        {error ? <p className="text-xs text-destructive">{error}</p> : null}
      </CardContent>
    </Card>
  );
}

export function GhostQueuePanel({ rows }: { rows: GhostOfferRow[] }) {
  const [, start] = useTransition();
  const refresh = () => start(() => window.location.reload());

  if (rows.length === 0) {
    return (
      <Card className="bg-card border-border shadow-none">
        <CardContent className="py-10 text-center text-muted-foreground flex flex-col items-center gap-2">
          <Ghost className="h-8 w-8 opacity-50" /> No ghosted offers right now.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <PhoneOff className="h-4 w-4" /> {rows.length} ghosted offer{rows.length === 1 ? '' : 's'}
      </div>
      {rows.map((r) => <GhostRow key={r.id} r={r} onDone={refresh} />)}
    </div>
  );
}
