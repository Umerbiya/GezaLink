'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { draftOfferForGuest, sendGuestOfferOtp, verifyGuestOfferOtp } from '@Gezalink/api/actions/guest-offers';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { describeError } from '@/components/intake/intake-meta';
import { Loader2, PhoneCall } from 'lucide-react';
import type { OfferListingChoice } from '@/components/offers/NewOfferPanel';

type Step = 'code' | 'verify' | 'offer' | 'done';

const OTP_REASONS: Record<string, string> = {
  otp_invalid: 'That code is not right.',
  otp_expired: 'That code has expired. Send a new one.',
  otp_attempts_exceeded: 'Too many wrong attempts. Send a new code.',
  otp_not_requested: 'No code has been sent yet. Send one first.',
};

/**
 * Offer for a customer with NO app account (P3.3). Three steps, all recorded in `on_behalf_actions`:
 * 1. text a one-time code to the customer's phone; 2. type what the customer reads back on the
 * call (that is the proof of consent); 3. draft the offer, which texts the customer a one-time
 * link to confirm it. Nothing reaches the property side until they open the link and confirm.
 * The code is never shown here: only the customer's phone has it.
 */
export function GuestOfferPanel({
  requirementId, listings, defaults,
}: {
  requirementId: string;
  listings: OfferListingChoice[];
  defaults: { occupantCount: number | null; moveInFrom: string | null; amount: string | null };
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>('code');
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [listingId, setListingId] = useState('');
  const [amount, setAmount] = useState(defaults.amount ?? '');
  const [occupants, setOccupants] = useState(String(defaults.occupantCount ?? 1));
  const [moveIn, setMoveIn] = useState(defaults.moveInFrom ?? '');
  const [months, setMonths] = useState('');
  const [consent, setConsent] = useState('');
  const [callRef, setCallRef] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const send = () => {
    setError(null);
    start(async () => {
      const res = await sendGuestOfferOtp(requirementId);
      if (res.error) { setError(describeError(res.error)); return; }
      setSentTo(res.data.sentTo);
      setCode('');
      setStep('verify');
    });
  };

  const verify = () => {
    setError(null);
    if (!/^\d{6}$/.test(code.trim())) { setError('Enter the 6-digit code the customer read to you.'); return; }
    start(async () => {
      const res = await verifyGuestOfferOtp(requirementId, code.trim());
      if (res.error) { setError(describeError(res.error)); return; }
      if (!res.data.verified) { setError(OTP_REASONS[res.data.reason] ?? 'The code could not be verified.'); return; }
      setStep('offer');
    });
  };

  const draft = () => {
    setError(null);
    const occ = Number.parseInt(occupants, 10);
    if (!listingId) { setError('Choose the listing.'); return; }
    if (!amount.trim()) { setError('Enter the offer amount.'); return; }
    if (!moveIn) { setError('Enter the move-in date.'); return; }
    if (!Number.isFinite(occ) || occ < 1) { setError('Enter a valid occupant count.'); return; }
    if (!consent.trim()) { setError('A verbal-consent note is required.'); return; }
    start(async () => {
      const res = await draftOfferForGuest({
        requirementId, listingId, amount: amount.trim(), occupantCount: occ, moveInDate: moveIn,
        leaseDurationMonths: months.trim() ? Number.parseInt(months, 10) : null,
        verbalConsent: consent.trim(), callReference: callRef.trim() || null,
      });
      if (res.error) {
        setError(res.error.message === 'customer_phone_unverified'
          ? 'The phone is not verified (or the verification is older than 30 minutes). Start again from the code.'
          : describeError(res.error));
        if (res.error.message === 'customer_phone_unverified') setStep('code');
        return;
      }
      setNote(res.data.linkSent
        ? 'Draft saved. The customer was texted a link to confirm it (valid 24 hours).'
        : 'Draft saved, but the confirmation SMS could not be sent. Resend it from the offer page.');
      setStep('done');
      router.refresh();
    });
  };

  const reset = (v: boolean) => {
    setOpen(v);
    if (!v) { setStep('code'); setError(null); setNote(null); setConsent(''); setCode(''); }
  };

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><PhoneCall className="h-3.5 w-3.5" /> Offer for customer without an account</Button>
      <Dialog open={open} onOpenChange={reset}>
        <DialogContent className="border-border bg-background text-foreground">
          <DialogHeader>
            <DialogTitle>Offer for a customer without an account</DialogTitle>
            <DialogDescription>
              {step === 'code' && 'We text a one-time code to the customer. They read it to you on the call: that is their consent.'}
              {step === 'verify' && `A code was sent to ${sentTo}. Type what the customer reads to you.`}
              {step === 'offer' && 'Phone verified. Prepare the offer: the customer confirms it from a link we text them.'}
              {step === 'done' && 'Done.'}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            {step === 'verify' && (
              <Input inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} placeholder="6-digit code" className="bg-card border-border" />
            )}
            {step === 'offer' && (
              <>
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
                <Textarea value={consent} onChange={(e) => setConsent(e.target.value)} rows={3} className="bg-card border-border"
                  placeholder="Verbal consent: when you spoke, and that they agreed to this offer (required)" />
                <Input value={callRef} onChange={(e) => setCallRef(e.target.value)} placeholder="Call reference (optional)" className="bg-card border-border" />
              </>
            )}
            {step === 'done' && note && <p className="text-sm text-foreground">{note}</p>}
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => reset(false)} disabled={pending}>{step === 'done' ? 'Close' : 'Cancel'}</Button>
            {step === 'code' && <Button onClick={send} disabled={pending}>{pending && <Loader2 className="h-4 w-4 animate-spin" />} Text the code</Button>}
            {step === 'verify' && (
              <>
                <Button variant="outline" onClick={send} disabled={pending}>Send a new code</Button>
                <Button onClick={verify} disabled={pending}>{pending && <Loader2 className="h-4 w-4 animate-spin" />} Verify</Button>
              </>
            )}
            {step === 'offer' && <Button onClick={draft} disabled={pending}>{pending && <Loader2 className="h-4 w-4 animate-spin" />} Draft and text the link</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
