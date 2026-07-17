'use client';

import React, { useState, useEffect, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  markAvailabilityConfirmed,
  markAvailabilityUnavailable,
  getSimilarListings,
  reengageLead,
  type LeadForQualification,
  type SimilarListing,
  type UnavailableReason,
} from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { CheckCircle2, XCircle, CalendarPlus, Loader2, ExternalLink, RefreshCcw, Phone } from 'lucide-react';

// Non-closing showing outcomes that keep the lead alive for re-engagement (§7.5).
const REENGAGE_OUTCOMES = ['not_interested', 'needs_follow_up', 'tenant_did_not_attend', 'owner_cancelled'];
const NEGOTIATION_STATUSES = ['negotiating', 'offer_submitted', 'counter_offer', 'agreement_reached', 'converted'];

const REASONS: { value: UnavailableReason; label: string }[] = [
  { value: 'already_rented', label: 'Already Rented' },
  { value: 'already_sold', label: 'Already Sold' },
  { value: 'owner_changed_mind', label: 'Owner Changed Mind' },
  { value: 'price_changed', label: 'Price Changed' },
  { value: 'temporarily_unavailable', label: 'Temporarily Unavailable' },
];

export function AvailabilityStep({ lead }: { lead: LeadForQualification }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const [unavailOpen, setUnavailOpen] = useState(false);
  const [reason, setReason] = useState<UnavailableReason>('already_rented');
  const [newPrice, setNewPrice] = useState('');
  const [returnDate, setReturnDate] = useState('');
  const [similar, setSimilar] = useState<SimilarListing[]>([]);

  const confirmed = lead.status === 'availability_confirmed';
  const canVerify = lead.status === 'qualified';

  // Re-engagement (§7.5): the current listing had a non-closing showing outcome and
  // the lead is not already negotiating/closed → offer to schedule another property.
  const reengageable =
    REENGAGE_OUTCOMES.includes(lead.showing_outcome ?? '') &&
    !NEGOTIATION_STATUSES.includes(lead.status);
  const closed = lead.status === 'archived' && !reengageable;
  const scheduled = lead.status === 'showing_scheduled' && !reengageable;

  // Load similar listings for the closed-recommendation or re-engage picker.
  useEffect(() => {
    if (closed || reengageable) {
      void getSimilarListings(lead.listing.id).then((r) => { if (r.data) setSimilar(r.data); });
    }
  }, [closed, reengageable, lead.listing.id]);

  const reengage = (listingId: string) => {
    setError(null);
    startTransition(async () => {
      const res = await reengageLead(lead.id, listingId);
      if (res.error) { setError(res.error.message); return; }
      router.refresh();
    });
  };

  const confirmAvailable = () => {
    setError(null);
    startTransition(async () => {
      const res = await markAvailabilityConfirmed(lead.id);
      if (res.error) { setError(res.error.message); return; }
      router.refresh();
    });
  };

  const submitUnavailable = () => {
    setError(null);
    startTransition(async () => {
      const res = await markAvailabilityUnavailable(lead.id, {
        reason,
        new_price: reason === 'price_changed' ? newPrice : undefined,
        return_date: reason === 'temporarily_unavailable' ? returnDate || undefined : undefined,
      });
      if (res.error) { setError(res.error.message); return; }
      setUnavailOpen(false);
      const sim = await getSimilarListings(lead.listing.id);
      if (sim.data) setSimilar(sim.data);
      router.refresh();
    });
  };

  if (lead.status === 'new' || lead.status === 'unlocked' || lead.status === 'contacted') {
    return null; // must qualify first
  }

  return (
    <Card className="bg-card border-border shadow-none max-w-2xl">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          Availability (Stage 5)
          {reengageable && <Badge variant="secondary" className="text-amber-500">Re-engage</Badge>}
          {confirmed && <Badge variant="secondary" className="text-emerald-500">Available</Badge>}
          {scheduled && <Badge variant="secondary" className="text-indigo-400">Showing scheduled</Badge>}
          {closed && <Badge variant="secondary" className="text-red-400">Closed — unavailable</Badge>}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Who to call — the broker for broker-sourced listings, else the owner directly. */}
        <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-3 py-2.5">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">
              {lead.listing.broker ? `${lead.listing.broker.tier} broker` : 'Property owner'}
            </p>
            <p className="truncate text-sm font-medium text-foreground">
              {lead.listing.broker ? lead.listing.broker.full_name : lead.listing.owner.full_name}
            </p>
          </div>
          <a
            href={`tel:${lead.listing.broker ? lead.listing.broker.phone_number : lead.listing.owner.phone_number}`}
            className="flex shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/80"
          >
            <Phone className="h-3.5 w-3.5" />
            {lead.listing.broker ? lead.listing.broker.phone_number : lead.listing.owner.phone_number}
          </a>
        </div>

        {/* Re-engagement — schedule another property on the same lead (§7.5) */}
        {reengageable && (
          <div className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
            <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
              <RefreshCcw className="h-4 w-4" />
              <span className="text-sm font-semibold">Schedule another property</span>
            </div>
            <p className="text-sm text-muted-foreground">
              The last showing ended as “{(lead.showing_outcome ?? '').replace(/_/g, ' ')}”. Keep this tenant&rsquo;s
              lead alive by pointing it at another property — you&rsquo;ll re-confirm availability, then schedule.
            </p>
            {similar.length === 0 ? (
              <p className="text-sm text-muted-foreground">No similar active listings to suggest.</p>
            ) : (
              <div className="space-y-2">
                {similar.map((s) => (
                  <div key={s.id} className="flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2">
                    {s.thumbnail ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={s.thumbnail} alt="" className="h-10 w-10 rounded object-cover" />
                    ) : <div className="h-10 w-10 rounded bg-muted" />}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-foreground">{s.title}</div>
                      <div className="text-xs text-muted-foreground">
                        {s.sub_city} · {formatETB(s.price)}{s.bedrooms != null ? ` · ${s.bedrooms} bd` : ''}
                      </div>
                    </div>
                    <Button size="sm" disabled={pending} onClick={() => reengage(s.id)} className="bg-amber-600 text-white hover:bg-amber-700">
                      {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Use this'}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {canVerify && (
          <>
            <p className="text-sm text-muted-foreground">
              Confirm availability with the owner/broker by phone, then record the outcome.
            </p>
            <div className="flex gap-3">
              <Button onClick={confirmAvailable} disabled={pending} className="bg-emerald-600 hover:bg-emerald-700 text-white">
                {pending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <CheckCircle2 className="h-4 w-4 mr-2" />}
                Available (Proceed)
              </Button>
              <Button onClick={() => { setError(null); setUnavailOpen(true); }} variant="outline" className="border-red-500/40 text-red-400 hover:bg-red-500/10">
                <XCircle className="h-4 w-4 mr-2" /> Unavailable (Handle & Close)
              </Button>
            </div>
          </>
        )}

        {confirmed && (
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">Availability confirmed. Book a showing on the rep&rsquo;s calendar.</p>
            <Link
              href={`/dashboard/call-center/lead/${lead.id}/schedule`}
              className="flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
            >
              <CalendarPlus className="h-4 w-4" /> Schedule a showing
            </Link>
          </div>
        )}

        {scheduled && <p className="text-sm text-muted-foreground">A showing has been scheduled for this lead.</p>}

        {error && <p className="text-sm text-red-400">{error}</p>}

        {/* Similar-listing recommendations (§4.7) */}
        {closed && (
          <div className="space-y-2">
            <div className="text-sm font-medium text-foreground">Recommend similar listings</div>
            {similar.length === 0 ? (
              <p className="text-sm text-muted-foreground">No similar active listings found.</p>
            ) : (
              <div className="space-y-2">
                {similar.map((s) => (
                  <div key={s.id} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2">
                    {s.thumbnail ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={s.thumbnail} alt="" className="h-10 w-10 rounded object-cover" />
                    ) : <div className="h-10 w-10 rounded bg-muted" />}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-foreground">{s.title}</div>
                      <div className="text-xs text-muted-foreground">{s.sub_city} · {formatETB(s.price)}{s.bedrooms != null ? ` · ${s.bedrooms} bd` : ''}</div>
                    </div>
                    <a href={`/listings/${s.id}`} target="_blank" rel="noopener noreferrer" className="text-muted-foreground hover:text-indigo-400" title="Open public listing">
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>

      {/* Unavailable reason dialog */}
      <Dialog open={unavailOpen} onOpenChange={setUnavailOpen}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle className="text-red-400">Mark unavailable</DialogTitle>
            <DialogDescription>Records the reason, updates the listing status, and closes the lead.</DialogDescription>
          </DialogHeader>
          <div className="py-2 space-y-3">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Reason</label>
              <Select value={reason} onValueChange={(v) => setReason((v as UnavailableReason) ?? 'already_rented')}>
                <SelectTrigger className="bg-card border-border"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {REASONS.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {reason === 'price_changed' && (
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-muted-foreground">New price (ETB)</label>
                <Input inputMode="decimal" value={newPrice} onChange={(e) => setNewPrice(e.target.value)} className="bg-card border-border" />
                <p className="text-xs text-muted-foreground">Flagged for owner review — not auto-applied.</p>
              </div>
            )}
            {reason === 'temporarily_unavailable' && (
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-muted-foreground">Return date (optional)</label>
                <Input type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} className="bg-card border-border" />
              </div>
            )}
            {error && <p className="text-sm text-red-400">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setUnavailOpen(false)} className="text-muted-foreground">Cancel</Button>
            <Button onClick={submitUnavailable} disabled={pending} className="bg-red-600 hover:bg-red-700 text-white">
              {pending && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Confirm &amp; Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
