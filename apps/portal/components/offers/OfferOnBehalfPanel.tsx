'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { respondOnBehalf } from '@Gezalink/api/actions/offers';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { describeError } from '@/components/intake/intake-meta';
import { Loader2 } from 'lucide-react';

export type OnBehalfParty = 'tenant' | 'owner';
type Action = 'accept' | 'decline' | 'counter';
type CallOutcome = 'reached_declined' | 'reached_continuing' | 'unreachable_documented';

const PARTY_COPY: Record<OnBehalfParty, { button: string; title: string; who: string }> = {
  tenant: { button: 'Respond for the customer', title: 'Respond for the customer', who: 'the customer' },
  owner: { button: 'Respond for the property side', title: 'Respond for the owner / broker', who: 'the owner or broker' },
};

const OUTCOME_LABEL: Record<CallOutcome, string> = {
  reached_continuing: 'Reached them — they decided on this call',
  reached_declined: 'Reached them — they declined to continue',
  unreachable_documented: 'Could not reach them — documented attempt',
};

/**
 * Answer an offer for a party who could not, on a recorded call (stage-3.md
 * Phase 3.4; diagnosis D4). One dialog for both sides:
 *
 * - `tenant` — the requirement's **current advisor**, for the customer;
 * - `owner` — an **intake agent or SubCity admin**, for the property side.
 *   **Never the advisor**: the matrix and the domain both refuse it
 *   (`advisor_cannot_act_for_property_side`), and the page does not show the
 *   button to one.
 *
 * The verbal-consent note is mandatory because this writes a legal consent record
 * (`OnBehalfAction`) that the offer's event thread points at.
 */
export function RespondOnBehalfPanel({
  offerId, party, currentAmount,
}: { offerId: string; party: OnBehalfParty; currentAmount: string }) {
  const router = useRouter();
  const copy = PARTY_COPY[party];
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<Action>('accept');
  const [counter, setCounter] = useState('');
  const [outcome, setOutcome] = useState<CallOutcome>('reached_continuing');
  const [consent, setConsent] = useState('');
  const [callRef, setCallRef] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = () => {
    setError(null);
    start(async () => {
      const res = await respondOnBehalf({
        offerId,
        onBehalfOf: party,
        action,
        callOutcome: outcome,
        verbalConsent: consent.trim(),
        counterAmount: action === 'counter' ? counter.trim() : null,
        callReference: callRef.trim() || null,
      });
      if (res.error) { setError(describeError(res.error)); return; }
      setOpen(false);
      setConsent('');
      router.refresh();
    });
  };

  const canSubmit = !pending && consent.trim().length > 0 && (action !== 'counter' || counter.trim().length > 0);

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => { setError(null); setOpen(true); }}>{copy.button}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="border-border bg-background text-foreground">
          <DialogHeader>
            <DialogTitle>{copy.title}</DialogTitle>
            <DialogDescription>
              Records an audited answer for {copy.who}. The offer is at {Number(currentAmount).toLocaleString('en-US')} ETB. Verbal consent is required.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="flex gap-2">
              {(['accept', 'decline', 'counter'] as const).map((a) => (
                <Button key={a} size="sm" variant={action === a ? 'default' : 'outline'} onClick={() => setAction(a)} className="capitalize">{a}</Button>
              ))}
            </div>
            {action === 'counter' && (
              <Input inputMode="decimal" value={counter} onChange={(e) => setCounter(e.target.value)} placeholder="Counter amount (ETB)" className="bg-card border-border" />
            )}
            <select value={outcome} onChange={(e) => setOutcome(e.target.value as CallOutcome)} className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm text-foreground">
              {(Object.keys(OUTCOME_LABEL) as CallOutcome[]).map((o) => <option key={o} value={o}>{OUTCOME_LABEL[o]}</option>)}
            </select>
            <Textarea value={consent} onChange={(e) => setConsent(e.target.value)} rows={3} className="bg-card border-border"
              placeholder="Verbal consent: who you spoke to, and what they agreed to (required)" />
            <Input value={callRef} onChange={(e) => setCallRef(e.target.value)} placeholder="Call reference (optional)" className="bg-card border-border" />
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
            <Button onClick={submit} disabled={!canSubmit}>{pending && <Loader2 className="h-4 w-4 animate-spin" />} Record answer</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
