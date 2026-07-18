'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { recordOffer, recordCounterOffer, acceptOffer, rejectOffer } from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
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
  offer: { label: 'Offer', className: 'bg-indigo-500/10 text-indigo-600 border-indigo-500/20 dark:text-indigo-400' },
  counter_offer: { label: 'Counter', className: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400' },
  acceptance: { label: 'Accepted', className: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400' },
  rejection: { label: 'Rejected', className: 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400' },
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
    <Card className="shadow-none">
      <CardHeader>
        <div className="flex items-center gap-2 flex-wrap">
          <CardTitle className="text-base font-medium text-foreground flex items-center gap-2">
            <Handshake className="h-4 w-4 text-muted-foreground" /> Negotiation
          </CardTitle>
          {status === 'agreement_reached' && (
            <Badge variant="outline" className="font-medium bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400">
              Agreement reached — ready to close
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* Offer history — vertical timeline */}
        {initialOffers.length > 0 ? (
          <div className="relative">
            <div className="absolute left-3.5 top-0 bottom-0 w-px bg-border" />
            <div className="space-y-5">
              {initialOffers.map((o) => {
                const meta = TYPE_META[o.offer_type] ?? { label: o.offer_type, className: 'bg-muted text-muted-foreground border-border' };
                return (
                  <div key={o.id} className="flex gap-4 relative">
                    <div className="h-7 w-7 rounded-full ring-1 ring-border bg-muted flex items-center justify-center shrink-0 z-10">
                      <Handshake className="h-3 w-3 text-muted-foreground" />
                    </div>
                    <div className="flex-1 min-w-0 pb-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge variant="outline" className={`${meta.className} text-xs shrink-0`}>{meta.label}</Badge>
                        <span className="text-sm font-semibold text-foreground">{o.amount ? formatETB(o.amount) : '—'}</span>
                        <span className="text-xs text-muted-foreground">· {o.actor_name}</span>
                      </div>
                      {o.note && <p className="text-xs text-muted-foreground mt-1">{o.note}</p>}
                      <p className="text-[11px] text-muted-foreground/70 mt-0.5">{new Date(o.created_at).toLocaleString()}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="text-center py-8 text-muted-foreground text-sm">No offers recorded yet.</div>
        )}

        {error && (
          <p className="text-sm text-red-600 dark:text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg p-2.5">{error}</p>
        )}

        {concluded ? (
          <p className="rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
            Negotiation is {status === 'archived' ? 'closed' : 'concluded'}. No further offers can be recorded.
          </p>
        ) : (
          <div className="space-y-3 border-t border-border pt-6">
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
              >
                <Handshake className="h-4 w-4" /> Record Offer
              </Button>
              <Button
                onClick={() => run(() => recordCounterOffer(leadId, { amount, note: note || undefined }))}
                disabled={isPending || !canNegotiate || !amount.trim()}
                variant="outline"
                className="text-amber-600 hover:text-amber-600 hover:bg-amber-500/10 dark:text-amber-400 border-amber-500/20"
              >
                <ArrowLeftRight className="h-4 w-4" /> Counter
              </Button>
              <Button
                onClick={() => run(() => acceptOffer(leadId, { amount: amount || undefined, note: note || undefined }))}
                disabled={isPending || !canNegotiate}
                variant="outline"
                className="text-emerald-600 hover:text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400 border-emerald-500/20"
              >
                <CheckCircle className="h-4 w-4" /> Accept
              </Button>
              <Button
                onClick={() => run(() => rejectOffer(leadId, { note: note || undefined }))}
                disabled={isPending || !canNegotiate}
                variant="outline"
                className="text-red-600 hover:text-red-600 hover:bg-red-500/10 dark:text-red-400 border-red-500/20"
              >
                <XCircle className="h-4 w-4" /> Reject
              </Button>
            </div>
            {!canOffer && (
              <p className="text-xs text-muted-foreground">
                Negotiation opens once a showing outcome is marked &ldquo;Interested&rdquo;.
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
