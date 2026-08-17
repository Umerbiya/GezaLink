'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { submitOfferOnBehalf, type LeadForQualification } from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Tag, Loader2, CheckCircle2 } from 'lucide-react';

/** yyyy-mm-dd for an <input type="date">, or '' when absent. */
function toDateInput(d: Date | string | null): string {
  if (!d) return '';
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? '' : dt.toISOString().slice(0, 10);
}

/**
 * §3 Path A fallback (Phase 6) — the tenant visited (showing completed) but never
 * submitted an offer. The agent creates one on their behalf via the §11 on-behalf
 * mechanism (verbal consent → audited call record). Attaches to THIS lead, so no
 * second lead forks. Only rendered once a showing has completed; the RPC self-guards
 * the rest (an existing live offer, a closed lead, an unregistered tenant).
 */
export function OfferOnBehalfPanel({ lead }: { lead: LeadForQualification }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();

  const [amount, setAmount] = useState('');
  const [occupantCount, setOccupantCount] = useState(String(lead.occupant_count ?? 1));
  const [moveInDate, setMoveInDate] = useState(toDateInput(lead.desired_move_in_date));
  const [leaseMonths, setLeaseMonths] = useState('');
  const [consent, setConsent] = useState('');
  const [callRef, setCallRef] = useState('');

  const submit = () => {
    setError(null);
    if (!amount.trim()) { setError('Enter the offer amount.'); return; }
    if (!moveInDate) { setError('Enter the desired move-in date.'); return; }
    if (!consent.trim()) { setError('A verbal-consent note is required to act on the tenant’s behalf.'); return; }
    const occupants = Number.parseInt(occupantCount, 10);
    if (!Number.isFinite(occupants) || occupants < 1) { setError('Enter a valid occupant count.'); return; }
    const months = leaseMonths.trim() ? Number.parseInt(leaseMonths, 10) : undefined;

    startTransition(async () => {
      const res = await submitOfferOnBehalf({
        leadId: lead.id,
        amount: amount.trim(),
        occupantCount: occupants,
        moveInDate,
        verbalConsent: consent.trim(),
        leaseDurationMonths: months,
        callReference: callRef.trim() || undefined,
      });
      if (res.error) { setError(res.error.message); return; }
      setDone(true);
      setOpen(false);
      router.refresh();
    });
  };

  return (
    <Card className="border-amber-500/30 bg-amber-500/5 shadow-none max-w-2xl">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base text-amber-600 dark:text-amber-400">
          <Tag className="h-4 w-4" /> Tenant hasn&rsquo;t submitted an offer
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {done ? (
          <p className="flex items-center gap-2 text-sm text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="h-4 w-4" /> Offer submitted on the tenant&rsquo;s behalf.
          </p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              The showing is complete but no offer exists. If the tenant wants to proceed but can&rsquo;t submit
              in-app, create the offer on their behalf — with their verbal consent on the call.
            </p>
            <Button onClick={() => { setError(null); setOpen(true); }} className="bg-amber-600 text-white hover:bg-amber-700">
              <Tag className="h-4 w-4" /> Create offer on tenant&rsquo;s behalf
            </Button>
          </>
        )}

        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className="bg-background border-border text-foreground">
            <DialogHeader>
              <DialogTitle>Offer on tenant&rsquo;s behalf</DialogTitle>
              <DialogDescription>
                Records an audited on-behalf offer for {lead.prospect_name} on “{lead.listing.title}”. Verbal consent is required.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-1">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-muted-foreground">Offer amount (ETB) <span className="text-destructive">*</span></label>
                  <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="e.g. 25000" className="bg-card border-border" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-muted-foreground">Occupants <span className="text-destructive">*</span></label>
                  <Input inputMode="numeric" value={occupantCount} onChange={(e) => setOccupantCount(e.target.value)} className="bg-card border-border" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-muted-foreground">Move-in date <span className="text-destructive">*</span></label>
                  <Input type="date" value={moveInDate} onChange={(e) => setMoveInDate(e.target.value)} className="bg-card border-border" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-muted-foreground">Lease months (optional)</label>
                  <Input inputMode="numeric" value={leaseMonths} onChange={(e) => setLeaseMonths(e.target.value)} placeholder="e.g. 12" className="bg-card border-border" />
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-muted-foreground">Verbal-consent note <span className="text-destructive">*</span></label>
                <Textarea value={consent} onChange={(e) => setConsent(e.target.value)} rows={3}
                  placeholder="e.g. Called the tenant after the showing; they agreed to offer this amount and consented to us submitting it." />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-muted-foreground">Call reference (optional)</label>
                <Input value={callRef} onChange={(e) => setCallRef(e.target.value)} placeholder="Call log / ticket ref" className="bg-card border-border" />
              </div>
              {error && <p className="text-sm text-destructive">{error}</p>}
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setOpen(false)} className="text-muted-foreground" disabled={pending}>Cancel</Button>
              <Button onClick={submit} disabled={pending} className="bg-amber-600 text-white hover:bg-amber-700">
                {pending && <Loader2 className="h-4 w-4 animate-spin" />} Submit offer
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {error && !open && <p className="text-sm text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}
