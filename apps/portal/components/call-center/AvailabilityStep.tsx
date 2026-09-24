'use client';

import React, { useState, useEffect, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { ListingStatus } from '@Gezalink/database';
import {
  markAvailabilityConfirmed,
  markAvailabilityUnavailable,
  logListerCall,
  getSimilarListings,
  swapLeadProperty,
  type LeadForQualification,
  type SimilarListing,
  type UnavailableReason,
} from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { CLOSURE_REASON_LABELS } from '@Gezalink/api/lead-closure';
import type { CallDisposition } from '@Gezalink/api/call-disposition';
import { CallOutcomeBar } from '@/components/call-center/CallOutcomeBar';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { CheckCircle2, XCircle, CalendarPlus, Loader2, ExternalLink, CalendarCheck, CalendarClock, Repeat, Lock } from 'lucide-react';

// Non-closing showing outcomes that keep the lead alive for re-engagement (§7.5).
const REENGAGE_OUTCOMES = ['not_interested', 'needs_follow_up', 'tenant_did_not_attend', 'owner_cancelled'];
const NEGOTIATION_STATUSES = ['negotiating', 'converted'];

const fmtWhen = (d: Date | string) =>
  new Date(d).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });

const REASONS: { value: UnavailableReason; label: string }[] = [
  { value: 'already_rented', label: 'Already Rented' },
  { value: 'already_sold', label: 'Already Sold' },
  { value: 'owner_changed_mind', label: 'Owner Changed Mind' },
  { value: 'price_changed', label: 'Price Changed' },
  { value: 'temporarily_unavailable', label: 'Temporarily Unavailable' },
];

const DEFAULT_LISTING_STATUS_BY_REASON: Record<UnavailableReason, ListingStatus> = {
  already_rented: 'rented_outside_platform',
  already_sold: 'sold_outside_platform',
  owner_changed_mind: 'unavailable',
  price_changed: 'active',
  temporarily_unavailable: 'temporarily_closed',
};

const LISTING_STATUS_OPTIONS: { value: ListingStatus; label: string }[] = [
  { value: 'rented_outside_platform', label: 'Rented Outside Platform' },
  { value: 'rented', label: 'Rented (Platform)' },
  { value: 'sold_outside_platform', label: 'Sold Outside Platform' },
  { value: 'sold', label: 'Sold (Platform)' },
  { value: 'unavailable', label: 'Unavailable / Owner Changed Mind' },
  { value: 'temporarily_closed', label: 'Temporarily Closed' },
  { value: 'closed', label: 'Closed' },
  { value: 'expired', label: 'Expired' },
];

/**
 * Stage 5 — availability verification. `onScheduleClick` switches the workflow to
 * its Schedule tab; it is no longer optional, because the standalone
 * /lead/[leadId]/schedule route this component used to link to as a fallback was
 * deleted in Phase 6 (the tab is the only scheduling surface now).
 */
export function AvailabilityStep({ lead, onScheduleClick }: { lead: LeadForQualification; onScheduleClick: () => void }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const [unavailOpen, setUnavailOpen] = useState(false);
  const [reason, setReason] = useState<UnavailableReason>('already_rented');
  const [selectedListingStatus, setSelectedListingStatus] = useState<ListingStatus>('rented_outside_platform');
  const [newPrice, setNewPrice] = useState('');
  const [returnDate, setReturnDate] = useState('');
  const [similar, setSimilar] = useState<SimilarListing[]>([]);

  const confirmed = lead.status === 'availability_confirmed';
  const canVerify = lead.status === 'qualified';

  // Re-engagement (§7.5.2): the current listing had a non-closing showing outcome
  // and the lead is not already negotiating/closed → offer to swap to another property.
  const reengageable =
    REENGAGE_OUTCOMES.includes(lead.showing_outcome ?? '') &&
    !NEGOTIATION_STATUSES.includes(lead.status);
  const closed = lead.status === 'archived' && !reengageable;
  const scheduled = lead.status === 'showing_scheduled' && !reengageable;

  // Stage 7.5 gate: once the tenant is verified at the property, the live showing
  // can no longer be rescheduled or swapped.
  const liveVerified = scheduled && lead.showing_code_verified;
  // Reschedule only a live, not-yet-started showing (§7.5.1).
  const canReschedule = scheduled && lead.showing_status === 'scheduled' && !liveVerified;
  // Swap is offered after a non-closing outcome, or while a live showing hasn't
  // been verified yet (§7.5.2).
  const showSwap = reengageable || (scheduled && !liveVerified);

  // Load similar listings for the closed-recommendation or swap picker.
  useEffect(() => {
    if (closed || showSwap) {
      void getSimilarListings(lead.listing.id).then((r) => { if (r.data) setSimilar(r.data); });
    }
  }, [closed, showSwap, lead.listing.id]);

  const handleReasonChange = (newReason: UnavailableReason) => {
    setReason(newReason);
    const defaultStatus = DEFAULT_LISTING_STATUS_BY_REASON[newReason];
    if (defaultStatus) {
      setSelectedListingStatus(defaultStatus);
    }
  };

  const swap = (listingId: string) => {
    setError(null);
    startTransition(async () => {
      const res = await swapLeadProperty(lead.id, listingId);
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
      onScheduleClick();
    });
  };

  /**
   * Log the dial the agent just placed (Phase 6, C5.2). Scenario C (§3 Obj 4) —
   * the lister couldn't be reached — is now one of the four outcomes rather than
   * its own button: any unreachable outcome opens (or counts another attempt on)
   * the Lister Verification Task, leaving the lead where it is, and `connected`
   * simply records that the conversation happened before the agent presses
   * Available or Not available below.
   */
  const logCall = async (disposition: CallDisposition, note: string) => {
    const res = await logListerCall(lead.id, disposition, note);
    if (res.error) return { error: res.error.message };
    router.refresh();
    return { error: null };
  };

  const submitUnavailable = () => {
    setError(null);
    startTransition(async () => {
      const res = await markAvailabilityUnavailable(lead.id, {
        reason,
        listing_status: reason === 'price_changed' ? undefined : selectedListingStatus,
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
          Availability Verification (Stage 5)
          {reengageable && <Badge variant="outline" className="font-medium bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400">Re-engage</Badge>}
          {confirmed && <Badge variant="outline" className="font-medium bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400">Available</Badge>}
          {scheduled && <Badge variant="outline" className="font-medium bg-primary/10 text-primary border-primary/20">Showing scheduled</Badge>}
          {/* Phase 5 — an archived lead is no longer necessarily an unavailable
              PROPERTY: it may have been closed for a customer-side reason. Say
              which, and fall back to the bare "Closed" for the pre-Phase-5 rows
              that carry no reason rather than asserting one. */}
          {closed && (
            <Badge variant="outline" className="font-medium bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400">
              {lead.closure_reason ? `Closed — ${CLOSURE_REASON_LABELS[lead.closure_reason].toLowerCase()}` : 'Closed'}
            </Badge>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Who to call — the broker for broker-sourced listings, else the owner
            directly — and how the call went, in one place (Phase 6, C5.2). */}
        <CallOutcomeBar
          name={lead.listing.broker ? lead.listing.broker.full_name : lead.listing.owner.full_name}
          phone={lead.listing.broker ? lead.listing.broker.phone_number : lead.listing.owner.phone_number}
          label={`Lister contact: ${lead.listing.broker ? `${lead.listing.broker.tier} broker` : 'property owner'}`}
          notePlaceholder="What the lister said about availability"
          onLog={logCall}
          disabled={pending}
        />

        {/* Swap property — re-point the lead onto another listing (§7.5.2). Shown
            after a non-closing outcome (re-engagement) or while a live showing is
            not yet verified. */}
        {showSwap && (
          <div className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
            <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
              <Repeat className="h-4 w-4" />
              <span className="text-sm font-semibold">Swap to another property</span>
            </div>
            <p className="text-sm text-muted-foreground">
              {reengageable ? (
                <>The last showing ended as “{(lead.showing_outcome ?? '').replace(/_/g, ' ')}”. Keep this tenant&rsquo;s
                lead alive by pointing it at another property — you&rsquo;ll re-confirm availability, then schedule.</>
              ) : (
                <>The tenant doesn&rsquo;t want this property. Point their lead at another one — the current
                showing is cancelled and its slot freed, then you re-confirm availability and schedule afresh.</>
              )}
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
                    <Button size="sm" disabled={pending} onClick={() => swap(s.id)} className="bg-amber-600 text-white hover:bg-amber-700">
                      {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Use this'}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {canVerify && (
          <div className="space-y-3 rounded-lg border border-border bg-card p-4">
            <div>
              <p className="text-sm font-medium text-foreground">Record Availability Verification</p>
              <p className="text-xs text-muted-foreground">
                Call the lister above and log how it went. If they confirmed the property is available, proceed
                straight to scheduling; if it&rsquo;s gone, update the listing status. An unanswered call already
                opened the chase — nothing more to record here.
              </p>
            </div>
            <div className="flex flex-wrap gap-3 pt-1">
              <Button onClick={confirmAvailable} disabled={pending} className="bg-emerald-600 text-white hover:bg-emerald-700 font-medium">
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                Available (Proceed to Schedule)
              </Button>
              <Button onClick={() => { setError(null); setUnavailOpen(true); }} variant="outline" className="border-destructive/30 text-destructive hover:bg-destructive/10 font-medium">
                <XCircle className="h-4 w-4" /> Not Available (Change Listing Status)
              </Button>
            </div>
          </div>
        )}

        {confirmed && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-4">
            <div>
              <p className="text-sm font-medium text-foreground">Availability Confirmed</p>
              <p className="text-xs text-muted-foreground">Book a showing slot on the field rep&rsquo;s calendar.</p>
            </div>
            <Button onClick={onScheduleClick} className="shrink-0 bg-emerald-600 text-white hover:bg-emerald-700">
              <CalendarPlus className="h-4 w-4" /> Continue to Schedule Setup
            </Button>
          </div>
        )}

        {scheduled && (
          <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm text-foreground">
                <CalendarClock className="h-4 w-4 text-muted-foreground" />
                <span>
                  Showing scheduled
                  {lead.showing_scheduled_at ? <span className="text-muted-foreground"> · {fmtWhen(lead.showing_scheduled_at)}</span> : null}
                </span>
              </div>
              {/* Phase 6: one way to move a showing, not three. Rescheduling lives
                  on the Schedule tab (which owns the rep's calendar); this sends
                  the operator there rather than being a second entry point into
                  the route that used to exist. */}
              {canReschedule && (
                <Button variant="outline" size="sm" onClick={onScheduleClick}>
                  <CalendarCheck className="h-3.5 w-3.5" /> Manage showing
                </Button>
              )}
            </div>
            {liveVerified && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Lock className="h-3 w-3" />
                The tenant has been verified at this property — it can no longer be rescheduled or swapped.
              </p>
            )}
          </div>
        )}

        {error && <p className="text-sm text-destructive">{error}</p>}

        {/* Similar-listing recommendations (§4.7) */}
        {closed && (
          <div className="space-y-2 pt-2">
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
                    <a href={`/listings/${s.id}`} target="_blank" rel="noopener noreferrer" className="text-muted-foreground hover:text-primary" title="Open public listing">
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>

      {/* Unavailable & Listing Status Dialog */}
      <Dialog open={unavailOpen} onOpenChange={setUnavailOpen}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <XCircle className="h-4 w-4" /> Mark Not Available &amp; Update Listing
            </DialogTitle>
            <DialogDescription>
              Record why the property is not available, set the new listing status, and archive this lead.
            </DialogDescription>
          </DialogHeader>
          <div className="py-2 space-y-4">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-foreground">Reason</label>
              <Select value={reason} onValueChange={(v) => handleReasonChange(v as UnavailableReason)}>
                <SelectTrigger className="bg-card border-border"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {REASONS.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            {reason !== 'price_changed' && (
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-foreground">Update Listing Status To</label>
                <Select value={selectedListingStatus} onValueChange={(v) => setSelectedListingStatus(v as ListingStatus)}>
                  <SelectTrigger className="bg-card border-border"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {LISTING_STATUS_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">This updates the property&rsquo;s status in the database.</p>
              </div>
            )}

            {reason === 'price_changed' && (
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-foreground">New price (ETB)</label>
                <Input inputMode="decimal" value={newPrice} onChange={(e) => setNewPrice(e.target.value)} className="bg-card border-border" />
                <p className="text-xs text-muted-foreground">Flagged for owner review — listing stays active.</p>
              </div>
            )}

            {reason === 'temporarily_unavailable' && (
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-foreground">Expected Return Date (optional)</label>
                <Input type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} className="bg-card border-border" />
              </div>
            )}
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setUnavailOpen(false)} className="text-muted-foreground">Cancel</Button>
            <Button variant="destructive" onClick={submitUnavailable} disabled={pending}>
              {pending && <Loader2 className="h-4 w-4 animate-spin" />} Update Listing &amp; Close Lead
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
