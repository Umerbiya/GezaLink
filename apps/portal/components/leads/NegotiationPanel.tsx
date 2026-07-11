'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { recordOffer, recordCounterOffer, acceptOffer, rejectOffer } from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Handshake, ArrowLeftRight, CheckCircle, XCircle } from 'lucide-react';

interface OfferRow {
  id: string;
  offer_type: string;
  amount: string | null;
  note: string | null;
  actor_name: string;
  created_at: string | Date;
}

const ENTRY = ['qualified', 'availability_confirmed', 'showing_scheduled'];
const ACTIVE = ['negotiating', 'offer_submitted', 'counter_offer'];

const TYPE_META: Record<string, { label: string; className: string }> = {
  offer: { label: 'Offer', className: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20' },
  counter_offer: { label: 'Counter', className: 'bg-amber-500/10 text-amber-400 border-amber-500/20' },
  acceptance: { label: 'Accepted', className: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' },
  rejection: { label: 'Rejected', className: 'bg-red-500/10 text-red-400 border-red-500/20' },
};

export function NegotiationPanel({
  leadId,
  status,
  initialOffers,
}: {
  leadId: string;
  status: string;
  initialOffers: OfferRow[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const canOffer = [...ENTRY, ...ACTIVE].includes(status);
  const canNegotiate = ACTIVE.includes(status);
  const concluded = status === 'agreement_reached' || status === 'archived';

  const run = (fn: () => Promise<{ error: unknown } | null | undefined | { error: null }>) => {
    setError(null);
    startTransition(async () => {
      const res: any = await fn();
      if (res?.error) {
        setError(typeof res.error === 'string' ? res.error : res.error.message ?? 'Action failed');
        return;
      }
      setAmount('');
      setNote('');
      router.refresh();
    });
  };

  return (
    <Card className="bg-card border-border shadow-none">
      <CardHeader className="border-b border-border pb-4">
        <div className="flex items-center gap-2">
          <Handshake className="h-4 w-4 text-muted-foreground" />
          <CardTitle className="text-lg font-medium text-foreground">Negotiation</CardTitle>
          {status === 'agreement_reached' && (
            <Badge variant="outline" className="bg-emerald-500/10 text-emerald-400 border-emerald-500/20 text-xs">
              Agreement Reached — ready to close
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="pt-6 space-y-6">
        {/* Offer history */}
        {initialOffers.length > 0 ? (
          <ol className="space-y-3">
            {initialOffers.map((o) => {
              const meta = TYPE_META[o.offer_type] ?? { label: o.offer_type, className: 'bg-muted text-muted-foreground border-border' };
              return (
                <li key={o.id} className="flex items-start gap-3 text-sm">
                  <Badge variant="outline" className={`${meta.className} text-xs shrink-0`}>{meta.label}</Badge>
                  <div className="min-w-0">
                    <p className="text-foreground">
                      {o.amount ? formatETB(o.amount) : '—'}
                      <span className="text-muted-foreground"> · {o.actor_name}</span>
                    </p>
                    {o.note && <p className="text-xs text-muted-foreground mt-0.5">{o.note}</p>}
                    <p className="text-[11px] text-muted-foreground/70 mt-0.5">{new Date(o.created_at).toLocaleString()}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="text-sm text-muted-foreground">No offers recorded yet.</p>
        )}

        {error && (
          <p className="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded p-2">{error}</p>
        )}

        {concluded ? (
          <p className="text-xs text-muted-foreground">
            Negotiation is {status === 'archived' ? 'closed' : 'concluded'}. No further offers can be recorded.
          </p>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                type="text"
                inputMode="decimal"
                placeholder="Offer amount (ETB)"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                disabled={isPending || !canOffer}
              />
              <Input
                type="text"
                placeholder="Note (optional)"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                disabled={isPending || !canOffer}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => run(() => recordOffer(leadId, { amount, note: note || undefined }))}
                disabled={isPending || !canOffer || !amount.trim()}
                className="bg-indigo-600 hover:bg-indigo-700 text-white"
              >
                <Handshake className="h-4 w-4 mr-1" /> Record Offer
              </Button>
              <Button
                onClick={() => run(() => recordCounterOffer(leadId, { amount, note: note || undefined }))}
                disabled={isPending || !canNegotiate || !amount.trim()}
                variant="outline"
                className="border-amber-500/50 text-amber-500 hover:bg-amber-500/10"
              >
                <ArrowLeftRight className="h-4 w-4 mr-1" /> Counter
              </Button>
              <Button
                onClick={() => run(() => acceptOffer(leadId, { amount: amount || undefined, note: note || undefined }))}
                disabled={isPending || !canNegotiate}
                variant="outline"
                className="border-emerald-500/50 text-emerald-500 hover:bg-emerald-500/10"
              >
                <CheckCircle className="h-4 w-4 mr-1" /> Accept
              </Button>
              <Button
                onClick={() => run(() => rejectOffer(leadId, { note: note || undefined }))}
                disabled={isPending || !canNegotiate}
                variant="outline"
                className="border-red-500/50 text-red-500 hover:bg-red-500/10"
              >
                <XCircle className="h-4 w-4 mr-1" /> Reject
              </Button>
            </div>
            {!canOffer && (
              <p className="text-xs text-muted-foreground">
                Negotiation opens once a showing outcome is marked "Interested".
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
