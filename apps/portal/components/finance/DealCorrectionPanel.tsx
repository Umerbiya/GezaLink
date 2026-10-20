'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { resubmitDeal, abandonDeal } from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { AlertTriangle, Loader2 } from 'lucide-react';

/**
 * The correction loop on a deal's page (P3.1). Finance sends a deal back with a reason; the
 * closer fixes the price / reference / remarks and resubmits, or ends the deal. Who may act is
 * decided in SQL (`resubmit_broker_deal`, `abandon_deal`): a refused call surfaces its message
 * here, so showing the buttons to someone who cannot use them is harmless, never a bypass.
 */
export function DealCorrectionPanel({
  dealId,
  status,
  correctionReason,
  abandonReason,
}: {
  dealId: string;
  status: string;
  correctionReason: string | null;
  abandonReason: string | null;
}) {
  const router = useRouter();
  const [price, setPrice] = useState('');
  const [reference, setReference] = useState('');
  const [remarks, setRemarks] = useState('');
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (status === 'abandoned') {
    return (
      <Card className="border-red-500/30 bg-red-500/5 shadow-none">
        <CardContent className="py-3 text-sm text-red-400">
          This deal was abandoned{abandonReason ? `: ${abandonReason}` : '.'} The offer fell through and the listing was reopened.
        </CardContent>
      </Card>
    );
  }
  if (status !== 'correction_requested') return null;

  const resubmit = () => {
    setMsg(null);
    startTransition(async () => {
      const res = await resubmitDeal({
        dealId,
        closingPrice: price.trim() || undefined,
        paymentReference: reference.trim() || undefined,
        remarks: remarks.trim() || undefined,
      });
      if (res.error) return setMsg(res.error.message);
      router.refresh();
    });
  };

  const abandon = () => {
    if (!reason.trim()) return setMsg('A reason is required to end the deal.');
    if (!window.confirm('End this deal? The offer will fall through and the listing will reopen. This cannot be undone.')) return;
    setMsg(null);
    startTransition(async () => {
      const res = await abandonDeal(dealId, reason.trim());
      if (res.error) return setMsg(res.error.message);
      router.refresh();
    });
  };

  return (
    <Card className="border-orange-500/30 bg-orange-500/5 shadow-none">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base text-orange-400">
          <AlertTriangle className="h-4 w-4" /> Finance sent this deal back
        </CardTitle>
        {correctionReason ? <p className="text-sm text-foreground">{correctionReason}</p> : null}
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Corrected closing price (ETB)" inputMode="decimal" />
          <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Payment transaction reference" />
          <Textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} rows={2} placeholder="Remarks" className="sm:col-span-2" />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={resubmit} disabled={pending}>
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Resubmit for verification
          </Button>
        </div>
        <div className="space-y-2 border-t border-border pt-3">
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="Reason for ending the deal" />
          <Button variant="outline" onClick={abandon} disabled={pending} className="border-red-500/40 text-red-400 hover:bg-red-500/10">
            End deal
          </Button>
        </div>
        {msg ? <p className="text-sm text-red-400">{msg}</p> : null}
      </CardContent>
    </Card>
  );
}
