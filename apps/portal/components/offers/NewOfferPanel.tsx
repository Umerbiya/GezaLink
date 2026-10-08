'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { draftOffer, submitOfferOnBehalf } from '@Gezalink/api/actions/offers';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { describeError } from '@/components/intake/intake-meta';
import { Loader2, Tag } from 'lucide-react';

export interface OfferListingChoice {
  listingId: string;
  title: string;
}

type Mode = 'draft' | 'submit';

/**
 * Start an offer for the customer from the requirement workspace (stage-3.md
 * Phase 3.4: "Draft offer", "Submit on behalf"). The advisor's two ways in:
 *
 * - **Draft** — prepared for the customer, who confirms it in the app; the
 *   property side hears nothing until then. No consent needed, nothing is sent.
 * - **Submit on their behalf** — sent now, on a recorded call, with the customer's
 *   verbal consent (a mandatory note: it becomes the `OnBehalfAction` record).
 *
 */
export function NewOfferPanel({
  requirementId, listings, defaults, canDraft, canSubmit,
}: {
  requirementId: string;
  listings: OfferListingChoice[];
  defaults: { occupantCount: number | null; moveInFrom: string | null; amount: string | null };
  canDraft: boolean;
  canSubmit: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>(canDraft ? 'draft' : 'submit');
  const [listingId, setListingId] = useState('');
  const [amount, setAmount] = useState(defaults.amount ?? '');
  const [occupants, setOccupants] = useState(String(defaults.occupantCount ?? 1));
  const [moveIn, setMoveIn] = useState(defaults.moveInFrom ?? '');
  const [months, setMonths] = useState('');
  const [consent, setConsent] = useState('');
  const [callRef, setCallRef] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!canDraft && !canSubmit) return null;

  const submit = () => {
    setError(null);
    const occ = Number.parseInt(occupants, 10);
    if (!listingId) { setError('Choose the listing.'); return; }
    if (!amount.trim()) { setError('Enter the offer amount.'); return; }
    if (!moveIn) { setError('Enter the move-in date.'); return; }
    if (!Number.isFinite(occ) || occ < 1) { setError('Enter a valid occupant count.'); return; }
    if (mode === 'submit' && !consent.trim()) { setError('A verbal-consent note is required to act on the customer’s behalf.'); return; }
    const terms = {
      requirementId, listingId, amount: amount.trim(), occupantCount: occ, moveInDate: moveIn,
      leaseDurationMonths: months.trim() ? Number.parseInt(months, 10) : null,
    };
    start(async () => {
      const res = mode === 'draft'
        ? await draftOffer(terms)
        : await submitOfferOnBehalf({ ...terms, verbalConsent: consent.trim(), callReference: callRef.trim() || null });
      if (res.error) { setError(describeError(res.error)); return; }
      setOpen(false);
      setConsent('');
      router.refresh();
    });
  };

  return (
    <>
      <Button size="sm" onClick={() => { setError(null); setOpen(true); }}><Tag className="h-3.5 w-3.5" /> New offer</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="border-border bg-background text-foreground">
          <DialogHeader>
            <DialogTitle>New offer for the customer</DialogTitle>
            <DialogDescription>
              {mode === 'draft'
                ? 'The customer confirms the draft in the app before anything reaches the property side.'
                : 'Sent to the property side now, with the customer’s verbal consent on a recorded call.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            {canDraft && canSubmit && (
              <div className="flex gap-2">
                <Button size="sm" variant={mode === 'draft' ? 'default' : 'outline'} onClick={() => setMode('draft')}>Draft for the customer</Button>
                <Button size="sm" variant={mode === 'submit' ? 'default' : 'outline'} onClick={() => setMode('submit')}>Submit on their behalf</Button>
              </div>
            )}
            <select value={listingId} onChange={(e) => setListingId(e.target.value)} className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm text-foreground">
              <option value="">Which listing?</option>
              {listings.map((l) => <option key={l.listingId} value={l.listingId}>{l.title}</option>)}
            </select>
            <div className="grid grid-cols-2 gap-3">
              <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Amount (ETB)" className="bg-card border-border" />
              <Input inputMode="numeric" value={occupants} onChange={(e) => setOccupants(e.target.value)} placeholder="Occupants" className="bg-card border-border" />
              <Input type="date" value={moveIn} onChange={(e) => setMoveIn(e.target.value)} className="bg-card border-border" />
              <Input inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} placeholder="Lease months (optional)" className="bg-card border-border" />
            </div>
            {mode === 'submit' && (
              <>
                <Textarea value={consent} onChange={(e) => setConsent(e.target.value)} rows={3} className="bg-card border-border"
                  placeholder="Verbal consent: when you spoke, and that they agreed to this amount being submitted (required)" />
                <Input value={callRef} onChange={(e) => setCallRef(e.target.value)} placeholder="Call reference (optional)" className="bg-card border-border" />
              </>
            )}
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
            <Button onClick={submit} disabled={pending}>{pending && <Loader2 className="h-4 w-4 animate-spin" />} {mode === 'draft' ? 'Save draft' : 'Submit offer'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
